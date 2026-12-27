import { readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";

import { createIgnoreMatcher } from "./ignore";
import { MAX_MATCHES, MAX_RESULTS } from "./limits";
import { resolveInsideCwd } from "./path";

export type GrepMatch = {
  file: string;
  line: number;
  content: string;
  before?: string[];
  after?: string[];
};

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".pdf",
  ".zip",
  ".gz",
  ".tar",
  ".7z",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".wasm",
  ".mp3",
  ".mp4",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
]);

function looksBinary(path: string, sample: string): boolean {
  const lower = path.toLowerCase();
  for (const ext of BINARY_EXTENSIONS) {
    if (lower.endsWith(ext)) {
      return true;
    }
  }
  return sample.includes("\0");
}

function compileRegex(pattern: string, caseInsensitive?: boolean): RegExp {
  return new RegExp(pattern, caseInsensitive ? "i" : "");
}

export async function runGrep(params: {
  pattern: string;
  path: string;
  include?: string;
  caseInsensitive?: boolean;
  context?: number;
  cwd?: string;
}): Promise<{
  matches: GrepMatch[];
  truncated?: boolean;
  totalMatches?: number;
  message?: string;
}> {
  const cwd = params.cwd ?? process.cwd();
  const { resolved } = resolveInsideCwd(params.path, cwd);
  const ignore = await createIgnoreMatcher(cwd);
  const regex = compileRegex(params.pattern, params.caseInsensitive);
  const context = params.context ?? 0;

  const info = await stat(resolved);
  const files: string[] = [];

  if (info.isFile()) {
    files.push(resolved);
  } else {
    const globPattern = params.include ?? "**/*";
    const glob = new Bun.Glob(globPattern);
    for await (const match of glob.scan({
      cwd: resolved,
      dot: false,
      onlyFiles: true,
    })) {
      const absolute = join(resolved, match);
      const rel = relative(cwd, absolute).split("\\").join("/");
      if (ignore.isIgnored(rel, false)) {
        continue;
      }
      files.push(absolute);
      if (files.length >= MAX_RESULTS * 20) {
        break;
      }
    }
  }

  files.sort();

  const matches: GrepMatch[] = [];
  let totalMatches = 0;
  let truncated = false;

  for (const file of files) {
    let content: string;
    try {
      content = await readFile(file, "utf-8");
    } catch {
      continue;
    }

    if (looksBinary(file, content.slice(0, 8_000))) {
      continue;
    }

    const lines = content.split(/\r?\n/);
    const relativeFile = relative(cwd, file).split("\\").join("/");

    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i] ?? "";
      if (!regex.test(lineText)) {
        continue;
      }

      
      regex.lastIndex = 0;
      totalMatches += 1;

      if (matches.length >= MAX_MATCHES) {
        truncated = true;
        continue;
      }

      const match: GrepMatch = {
        file: relativeFile,
        line: i + 1,
        content: lineText,
      };

      if (context > 0) {
        match.before = lines.slice(Math.max(0, i - context), i);
        match.after = lines.slice(i + 1, i + 1 + context);
      }

      matches.push(match);
    }

    if (truncated && matches.length >= MAX_MATCHES) {
      
      break;
    }
  }

  if (matches.length === 0) {
    return {
      matches: [],
      message: "No matches found",
    };
  }

  return {
    matches,
    ...(truncated
      ? {
          truncated: true,
          totalMatches,
        }
      : {}),
  };
}
