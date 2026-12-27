import { access, readFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { extname, join } from "node:path";

import { contentHash } from "../tools/hash";
import { runShellCommand, type ShellResult } from "../tools/shell";
import { recordMutation, type RecordMutationResult } from "./journal";

export type FormatterKind = "biome" | "prettier";

export type FormatPathResult = {
  formatter: FormatterKind | null;
  changed: string[];
  skipped: boolean;
  reason?: string;
  command?: string;
  ok: boolean;
};

const FORMAT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".css",
  ".md",
  ".mdx",
  ".yml",
  ".yaml",
]);

const FORMAT_TIMEOUT_MS = 15_000;

type FormatShellRunner = (params: {
  command: string;
  cwd: string;
  timeout?: number;
  signal?: AbortSignal;
}) => Promise<ShellResult>;

let shellRunner: FormatShellRunner = runShellCommand;

export function setFormatShellRunnerForTests(
  runner: FormatShellRunner | null,
): void {
  shellRunner = runner ?? runShellCommand;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function detectRunner(cwd: string): Promise<"bun" | "npx"> {
  if (await pathExists(join(cwd, "bun.lock"))) return "bun";
  if (await pathExists(join(cwd, "bun.lockb"))) return "bun";
  return "npx";
}

async function packageHasDependency(
  cwd: string,
  name: string,
): Promise<boolean> {
  try {
    const raw = await Bun.file(join(cwd, "package.json")).text();
    const pkg = JSON.parse(raw) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      prettier?: unknown;
    };
    if (pkg.prettier !== undefined) return true;
    return Boolean(pkg.dependencies?.[name] || pkg.devDependencies?.[name]);
  } catch {
    return false;
  }
}

export async function detectFormatter(
  cwd: string,
): Promise<FormatterKind | null> {
  if (
    (await pathExists(join(cwd, "biome.json"))) ||
    (await pathExists(join(cwd, "biome.jsonc")))
  ) {
    return "biome";
  }

  const prettierConfigs = [
    ".prettierrc",
    ".prettierrc.json",
    ".prettierrc.js",
    ".prettierrc.cjs",
    ".prettierrc.mjs",
    ".prettierrc.yml",
    ".prettierrc.yaml",
    "prettier.config.js",
    "prettier.config.cjs",
    "prettier.config.mjs",
  ];
  for (const name of prettierConfigs) {
    if (await pathExists(join(cwd, name))) return "prettier";
  }

  if (await packageHasDependency(cwd, "prettier")) return "prettier";
  if (await packageHasDependency(cwd, "@biomejs/biome")) return "biome";

  return null;
}

function isFormattablePath(relativePath: string): boolean {
  return FORMAT_EXTENSIONS.has(extname(relativePath).toLowerCase());
}

function buildFormatCommand(
  formatter: FormatterKind,
  runner: "bun" | "npx",
  paths: string[],
): string {
  const quoted = paths.map((p) => `"${p.replace(/"/g, '\\"')}"`).join(" ");
  if (formatter === "biome") {
    const bin =
      runner === "bun"
        ? "bunx --bun biome"
        : "npx --yes @biomejs/biome";
    return `${bin} check --write --files-ignore-unknown=true ${quoted}`;
  }
  const bin = runner === "bun" ? "bunx prettier" : "npx --yes prettier";
  return `${bin} --write ${quoted}`;
}

export async function formatProjectPaths(params: {
  cwd: string;
  paths: string[];
  signal?: AbortSignal;
}): Promise<FormatPathResult> {
  const unique = [
    ...new Set(params.paths.filter((p) => p && isFormattablePath(p))),
  ];
  if (unique.length === 0) {
    return {
      formatter: null,
      changed: [],
      skipped: true,
      reason: "no formattable paths",
      ok: true,
    };
  }

  const formatter = await detectFormatter(params.cwd);
  if (!formatter) {
    return {
      formatter: null,
      changed: [],
      skipped: true,
      reason: "no prettier/biome config",
      ok: true,
    };
  }

  const beforeHashes = new Map<string, string>();
  for (const rel of unique) {
    try {
      const text = await readFile(join(params.cwd, rel), "utf-8");
      beforeHashes.set(rel, contentHash(text));
    } catch {
      // skip missing
    }
  }

  const runner = await detectRunner(params.cwd);
  const command = buildFormatCommand(formatter, runner, unique);

  let shell: ShellResult;
  try {
    shell = await shellRunner({
      command,
      cwd: params.cwd,
      timeout: FORMAT_TIMEOUT_MS,
      signal: params.signal,
    });
  } catch (error) {
    return {
      formatter,
      changed: [],
      skipped: false,
      command,
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }

  if (shell.cancelled || shell.timedOut || (shell.exitCode ?? 1) !== 0) {
    return {
      formatter,
      changed: [],
      skipped: false,
      command,
      ok: false,
      reason: shell.timedOut
        ? "formatter timed out"
        : shell.cancelled
          ? "formatter cancelled"
          : (shell.stderr || shell.stdout || "formatter failed").slice(0, 240),
    };
  }

  const changed: string[] = [];
  for (const rel of unique) {
    try {
      const text = await readFile(join(params.cwd, rel), "utf-8");
      const hash = contentHash(text);
      if (beforeHashes.get(rel) !== hash) changed.push(rel);
    } catch {
      // ignore
    }
  }

  return {
    formatter,
    changed,
    skipped: false,
    command,
    ok: true,
  };
}

type JournalCtx = {
  cwd: string;
  sessionId: string;
  dataRoot?: string;
};

export async function formatAfterMutation(params: {
  ctx: JournalCtx;
  changeSetId: string;
  absolutePath: string;
  relativePath: string;
  
  content: string;
  signal?: AbortSignal;
}): Promise<{
  content: string;
  contentHash: string;
  formatted: boolean;
  formatter: FormatterKind | null;
  formatOperation?: RecordMutationResult;
  formatSkipped?: boolean;
  formatError?: string;
}> {
  const baselineHash = contentHash(params.content);
  const format = await formatProjectPaths({
    cwd: params.ctx.cwd,
    paths: [params.relativePath],
    signal: params.signal,
  });

  if (format.skipped || !format.ok || format.changed.length === 0) {
    return {
      content: params.content,
      contentHash: baselineHash,
      formatted: false,
      formatter: format.formatter,
      formatSkipped: format.skipped,
      formatError: format.ok ? undefined : format.reason,
    };
  }

  let after: string;
  try {
    after = await readFile(params.absolutePath, "utf-8");
  } catch {
    return {
      content: params.content,
      contentHash: baselineHash,
      formatted: false,
      formatter: format.formatter,
      formatError: "could not read file after format",
    };
  }

  if (after === params.content) {
    return {
      content: params.content,
      contentHash: baselineHash,
      formatted: false,
      formatter: format.formatter,
    };
  }

  const formatOperation = await recordMutation({
    ctx: params.ctx,
    changeSetId: params.changeSetId,
    path: params.relativePath,
    operationType: "modify",
    beforeContent: params.content,
    afterContent: after,
    apply: async () => {
      // Formatter already wrote the file.
    },
  });

  return {
    content: after,
    contentHash: formatOperation.contentHash ?? contentHash(after),
    formatted: true,
    formatter: format.formatter,
    formatOperation,
  };
}
