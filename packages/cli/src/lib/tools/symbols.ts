import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { getCachedAstSymbols, supportsAstSymbols } from "./ast-symbols";
import { createIgnoreMatcher } from "./ignore";
import { MAX_MATCHES } from "./limits";
import { resolveInsideCwd, toProjectRelative } from "./path";

export type SymbolMatch = {
  name: string;
  kind: string;
  file: string;
  line: number;
  text: string;
};

export type FindSymbolsResult = {
  symbols: SymbolMatch[];
  truncated: boolean;
  engine: "tree-sitter" | "heuristic" | "mixed";
};

const SYMBOL_PATTERNS: Array<{ kind: string; re: RegExp }> = [
  {
    kind: "function",
    re: /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
  },
  {
    kind: "function",
    re: /^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/,
  },
  {
    kind: "class",
    re: /^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
  },
  {
    kind: "type",
    re: /^\s*(?:export\s+)?(?:type|interface)\s+([A-Za-z_$][\w$]*)/,
  },
  {
    kind: "enum",
    re: /^\s*(?:export\s+)?enum\s+([A-Za-z_$][\w$]*)/,
  },
  {
    kind: "function",
    re: /^\s*def\s+([A-Za-z_][\w]*)\s*\(/,
  },
  {
    kind: "class",
    re: /^\s*class\s+([A-Za-z_][\w]*)\s*[:(]/,
  },
  {
    kind: "function",
    re: /^\s*func\s+([A-Za-z_][\w]*)\s*\(/,
  },
  {
    kind: "function",
    re: /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][\w]*)\s*(?:<|\()/,
  },
];

const DEFAULT_INCLUDE = "**/*.{ts,tsx,js,jsx,mjs,cjs,py,go,rs}";

function scanHeuristic(
  content: string,
  relativePath: string,
  queryLower: string,
  limit: number,
  symbols: SymbolMatch[],
): boolean {
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    for (const pattern of SYMBOL_PATTERNS) {
      const m = pattern.re.exec(line);
      if (!m?.[1]) continue;
      const name = m[1];
      if (!name.toLowerCase().includes(queryLower)) continue;

      symbols.push({
        name,
        kind: pattern.kind,
        file: relativePath,
        line: i + 1,
        text: line.trim().slice(0, 160),
      });

      if (symbols.length >= limit) return true;
      break;
    }
  }
  return false;
}

export async function findSymbols(params: {
  cwd: string;
  query: string;
  path?: string;
  include?: string;
  limit?: number;
  dataRoot?: string;
}): Promise<FindSymbolsResult> {
  const query = params.query.trim();
  if (!query) {
    throw new Error("query must not be empty");
  }

  const queryLower = query.toLowerCase();
  const limit = Math.min(params.limit ?? 40, MAX_MATCHES);
  const { resolved } = resolveInsideCwd(params.path ?? ".", params.cwd);
  const ignore = await createIgnoreMatcher(params.cwd);
  const glob = new Bun.Glob(params.include ?? DEFAULT_INCLUDE);
  const symbols: SymbolMatch[] = [];
  let truncated = false;
  let usedAst = false;
  let usedHeuristic = false;

  for await (const match of glob.scan({
    cwd: resolved,
    dot: false,
    onlyFiles: true,
  })) {
    const absolute = join(resolved, match);
    const rel = toProjectRelative(params.cwd, absolute);
    if (ignore.isIgnored(rel, false)) continue;

    if (supportsAstSymbols(rel)) {
      const astSymbols = await getCachedAstSymbols({
        cwd: params.cwd,
        relativePath: rel,
        absolutePath: absolute,
        dataRoot: params.dataRoot,
      });

      if (astSymbols) {
        usedAst = true;
        for (const sym of astSymbols) {
          if (!sym.name.toLowerCase().includes(queryLower)) continue;
          symbols.push({
            name: sym.name,
            kind: sym.kind,
            file: rel,
            line: sym.line,
            text: sym.text,
          });
          if (symbols.length >= limit) {
            truncated = true;
            break;
          }
        }
        if (truncated) break;
        continue;
      }
    }

    let content: string;
    try {
      content = await readFile(absolute, "utf-8");
    } catch {
      continue;
    }

    if (content.includes("\0")) continue;

    usedHeuristic = true;
    truncated = scanHeuristic(content, rel, queryLower, limit, symbols);
    if (truncated) break;
  }

  symbols.sort((a, b) => {
    if (a.file !== b.file) return a.file.localeCompare(b.file);
    return a.line - b.line;
  });

  const engine: FindSymbolsResult["engine"] =
    usedAst && usedHeuristic
      ? "mixed"
      : usedAst
        ? "tree-sitter"
        : "heuristic";

  return { symbols, truncated, engine };
}
