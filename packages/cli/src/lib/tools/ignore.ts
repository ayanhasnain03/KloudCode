import { readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

const DEFAULT_IGNORED_DIR_NAMES = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  "dist",
  "build",
  "coverage",
  ".next",
  ".turbo",
  ".cache",
  ".vercel",
  ".output",
  "out",
]);

const DEFAULT_IGNORED_FILE_NAMES = new Set([
  "bun.lock",
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
]);

type IgnoreRule = {
  pattern: string;
  negated: boolean;
  directoryOnly: boolean;
};

function parseGitignore(content: string): IgnoreRule[] {
  const rules: IgnoreRule[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    let negated = false;
    let pattern = line;
    if (pattern.startsWith("!")) {
      negated = true;
      pattern = pattern.slice(1);
    }

    let directoryOnly = false;
    if (pattern.endsWith("/")) {
      directoryOnly = true;
      pattern = pattern.slice(0, -1);
    }

    if (!pattern) {
      continue;
    }

    rules.push({ pattern, negated, directoryOnly });
  }

  return rules;
}

function globToRegExp(pattern: string): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        source += ".*";
        i++;
        if (pattern[i + 1] === "/") {
          source += "/?";
          i++;
        }
      } else {
        source += "[^/]*";
      }
    } else if (ch === "?") {
      source += "[^/]";
    } else if ("+.^${}()|[]\\".includes(ch)) {
      source += `\\${ch}`;
    } else {
      source += ch;
    }
  }

  return new RegExp(`(^|/)${source}(/|$)`);
}

function matchesRule(relativePath: string, isDirectory: boolean, rule: IgnoreRule): boolean {
  const normalized = relativePath.replaceAll("\\", "/");
  const re = globToRegExp(rule.pattern.replaceAll("\\", "/"));

  if (rule.directoryOnly && !isDirectory && !normalized.includes("/")) {
    // directory-only patterns still match nested files under that dir
  }

  if (rule.directoryOnly) {
    return (
      re.test(normalized) ||
      re.test(`${normalized}/`) ||
      normalized.split("/").some((segment) => segment === rule.pattern)
    );
  }

  return re.test(normalized) || normalized === rule.pattern.replace(/^\.\//, "");
}

export type IgnoreMatcher = {
  isIgnored(relativePath: string, isDirectory?: boolean): boolean;
};

export async function createIgnoreMatcher(cwd: string): Promise<IgnoreMatcher> {
  let rules: IgnoreRule[] = [];

  try {
    const content = await readFile(join(cwd, ".gitignore"), "utf-8");
    rules = parseGitignore(content);
  } catch {
    rules = [];
  }

  return {
    isIgnored(relativePath: string, isDirectory = false): boolean {
      const normalized = relativePath.replaceAll("\\", "/").replace(/^\.\//, "");
      if (!normalized || normalized === ".") {
        return false;
      }

      const segments = normalized.split("/");
      for (const segment of segments) {
        if (DEFAULT_IGNORED_DIR_NAMES.has(segment)) {
          return true;
        }
      }

      const base = segments[segments.length - 1] ?? "";
      if (DEFAULT_IGNORED_FILE_NAMES.has(base)) {
        return true;
      }

      let ignored = false;
      for (const rule of rules) {
        if (matchesRule(normalized, isDirectory, rule)) {
          ignored = !rule.negated;
        }
      }

      return ignored;
    },
  };
}

export function isHiddenEntry(name: string): boolean {
  return name.startsWith(".");
}

export function toRelativeFromCwd(cwd: string, absolutePath: string): string {
  return relative(cwd, absolutePath).split(sep).join("/") || ".";
}
