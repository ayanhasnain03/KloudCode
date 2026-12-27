import { access } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { join } from "node:path";

import { runShellCommand, type ShellResult } from "../tools/shell";

export type VerifyCheckName = "typecheck" | "test" | "lint" | "build";
export type VerifyProfile = "quick" | "standard" | "full";

export type VerifyCheckResult = {
  name: VerifyCheckName;
  command: string;
  exitCode: number | null;
  timedOut: boolean;
  cancelled: boolean;
  stdout: string;
  stderr: string;
};

const SCRIPT_CANDIDATES: Record<VerifyCheckName, string[]> = {
  typecheck: ["typecheck", "type-check", "tsc"],
  test: ["test"],
  lint: ["lint"],
  build: ["build"],
};

const MAX_FAILURE_LINES = 12;

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function detectRunner(cwd: string): Promise<"bun" | "npm"> {
  if (await pathExists(join(cwd, "bun.lock"))) return "bun";
  if (await pathExists(join(cwd, "bun.lockb"))) return "bun";
  return "npm";
}

async function readPackageScripts(
  cwd: string,
): Promise<Record<string, string>> {
  try {
    const raw = await Bun.file(join(cwd, "package.json")).text();
    const pkg = JSON.parse(raw) as { scripts?: Record<string, string> };
    return pkg.scripts ?? {};
  } catch {
    return {};
  }
}

function resolveScript(
  scripts: Record<string, string>,
  check: VerifyCheckName,
): string | null {
  for (const name of SCRIPT_CANDIDATES[check]) {
    if (scripts[name]) return name;
  }
  return null;
}

export async function selectDefaultChecks(
  cwd: string,
): Promise<VerifyCheckName[]> {
  return selectChecksForProfile(cwd, "quick");
}

export async function selectChecksForProfile(
  cwd: string,
  profile: VerifyProfile,
): Promise<VerifyCheckName[]> {
  const scripts = await readPackageScripts(cwd);
  const has = (check: VerifyCheckName) => resolveScript(scripts, check) != null;

  if (profile === "full") {
    return (["typecheck", "test", "lint", "build"] as const).filter(has);
  }

  if (profile === "standard") {
    const checks: VerifyCheckName[] = [];
    if (has("typecheck")) checks.push("typecheck");
    if (has("test")) checks.push("test");
    return checks;
  }

  
  if (has("typecheck")) return ["typecheck"];
  if (has("test")) return ["test"];
  if (has("lint")) return ["lint"];
  return [];
}

export function compactFailureLines(
  results: VerifyCheckResult[],
  maxLines: number = MAX_FAILURE_LINES,
): string[] {
  const lines: string[] = [];
  for (const result of results) {
    const failed =
      result.exitCode !== 0 || result.timedOut || result.cancelled;
    if (!failed) continue;

    lines.push(`[${result.name}] ${result.command}`);
    const blob = [result.stderr, result.stdout].join("\n");
    for (const raw of blob.split(/\r?\n/)) {
      const line = raw.trimEnd();
      if (!line.trim()) continue;
      lines.push(line.slice(0, 240));
      if (lines.length >= maxLines) return lines;
    }
  }
  return lines;
}

function checkFailed(result: VerifyCheckResult): boolean {
  return (
    result.exitCode !== 0 ||
    result.timedOut ||
    result.cancelled ||
    result.exitCode === null
  );
}

export async function runProjectVerification(params: {
  cwd: string;
  checks?: VerifyCheckName[];
  profile?: VerifyProfile;
  failFast?: boolean;
  timeout?: number;
  signal?: AbortSignal;
}): Promise<{
  ok: boolean;
  checks: VerifyCheckResult[];
  message?: string;
  profile: VerifyProfile;
  stoppedEarly: boolean;
  compactFailures: string[];
}> {
  const profile: VerifyProfile = params.profile ?? "quick";
  const failFast = params.failFast !== false;
  const scripts = await readPackageScripts(params.cwd);
  const runner = await detectRunner(params.cwd);
  const requested =
    params.checks && params.checks.length > 0
      ? params.checks
      : await selectChecksForProfile(params.cwd, profile);

  if (requested.length === 0) {
    return {
      ok: false,
      checks: [],
      message:
        "No verifiable package.json scripts found (looked for typecheck/test/lint/build)",
      profile,
      stoppedEarly: false,
      compactFailures: [],
    };
  }

  const timeout = params.timeout ?? 60_000;
  const results: VerifyCheckResult[] = [];
  let stoppedEarly = false;

  for (const check of requested) {
    const scriptName = resolveScript(scripts, check);
    if (!scriptName) {
      results.push({
        name: check,
        command: `(missing script for ${check})`,
        exitCode: null,
        timedOut: false,
        cancelled: false,
        stdout: "",
        stderr: `No package.json script found for ${check}`,
      });
      if (failFast) {
        stoppedEarly = true;
        break;
      }
      continue;
    }

    const command =
      runner === "bun"
        ? `bun run ${scriptName}`
        : `npm run ${scriptName} --silent`;

    const shell: ShellResult = await runShellCommand({
      command,
      cwd: params.cwd,
      timeout,
      signal: params.signal,
    });

    const result: VerifyCheckResult = {
      name: check,
      command,
      exitCode: shell.exitCode,
      timedOut: shell.timedOut,
      cancelled: shell.cancelled,
      stdout: shell.stdout,
      stderr: shell.stderr,
    };
    results.push(result);

    if (failFast && checkFailed(result)) {
      stoppedEarly = true;
      break;
    }
  }

  const ok = results.every((r) => !checkFailed(r));
  const compactFailures = ok ? [] : compactFailureLines(results);

  return {
    ok,
    checks: results,
    profile,
    stoppedEarly,
    compactFailures,
    message: ok
      ? undefined
      : compactFailures.length > 0
        ? compactFailures.slice(0, 4).join(" | ")
        : "Verification failed",
  };
}
