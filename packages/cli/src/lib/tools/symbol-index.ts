import { join } from "node:path";

import {
  getCachedAstAnalysis,
  nameAtPosition,
  supportsAstSymbols,
  type AstRef,
  type AstSymbol,
} from "./ast-symbols";
import { createIgnoreMatcher } from "./ignore";
import { MAX_MATCHES } from "./limits";
import { resolveInsideCwd, toProjectRelative } from "./path";
import { readFile } from "node:fs/promises";

export type IndexedSymbol = AstSymbol & { file: string };
export type IndexedRef = AstRef & { file: string };

const DEFAULT_INCLUDE = "**/*.{ts,tsx,js,jsx,mjs,cjs,py,go,rs}";
const MAX_INDEX_FILES = 2_500;

async function* walkProjectFiles(params: {
  cwd: string;
  root: string;
  include?: string;
}): AsyncGenerator<{ absolute: string; relative: string }> {
  const ignore = await createIgnoreMatcher(params.cwd);
  const glob = new Bun.Glob(params.include ?? DEFAULT_INCLUDE);
  let count = 0;

  for await (const match of glob.scan({
    cwd: params.root,
    dot: false,
    onlyFiles: true,
  })) {
    if (count >= MAX_INDEX_FILES) return;
    const absolute = join(params.root, match);
    const relative = toProjectRelative(params.cwd, absolute);
    if (ignore.isIgnored(relative, false)) continue;
    if (!supportsAstSymbols(relative)) continue;
    count += 1;
    yield { absolute, relative };
  }
}

export async function collectProjectDefs(params: {
  cwd: string;
  path?: string;
  include?: string;
  dataRoot?: string;
}): Promise<{ defs: IndexedSymbol[]; filesScanned: number }> {
  const { resolved } = resolveInsideCwd(params.path ?? ".", params.cwd);
  const defs: IndexedSymbol[] = [];
  let filesScanned = 0;

  for await (const file of walkProjectFiles({
    cwd: params.cwd,
    root: resolved,
    include: params.include,
  })) {
    filesScanned += 1;
    const analysis = await getCachedAstAnalysis({
      cwd: params.cwd,
      relativePath: file.relative,
      absolutePath: file.absolute,
      dataRoot: params.dataRoot,
    });
    if (!analysis) continue;
    for (const def of analysis.defs) {
      defs.push({ ...def, file: file.relative });
    }
  }

  return { defs, filesScanned };
}

export async function collectProjectRefs(params: {
  cwd: string;
  name: string;
  path?: string;
  include?: string;
  dataRoot?: string;
  includeDefinitions?: boolean;
  limit?: number;
}): Promise<{
  references: IndexedRef[];
  definitions: IndexedSymbol[];
  truncated: boolean;
  filesScanned: number;
}> {
  const name = params.name.trim();
  const limit = Math.min(params.limit ?? 40, MAX_MATCHES);
  const { resolved } = resolveInsideCwd(params.path ?? ".", params.cwd);
  const references: IndexedRef[] = [];
  const definitions: IndexedSymbol[] = [];
  let truncated = false;
  let filesScanned = 0;

  for await (const file of walkProjectFiles({
    cwd: params.cwd,
    root: resolved,
    include: params.include,
  })) {
    filesScanned += 1;
    const analysis = await getCachedAstAnalysis({
      cwd: params.cwd,
      relativePath: file.relative,
      absolutePath: file.absolute,
      dataRoot: params.dataRoot,
    });
    if (!analysis) continue;

    for (const def of analysis.defs) {
      if (def.name === name) {
        definitions.push({ ...def, file: file.relative });
      }
    }

    for (const ref of analysis.refs) {
      if (ref.name !== name) continue;
      references.push({ ...ref, file: file.relative });
      if (references.length >= limit) {
        truncated = true;
        break;
      }
    }
    if (truncated) break;
  }

  if (params.includeDefinitions) {
    for (const def of definitions) {
      if (references.length >= limit) {
        truncated = true;
        break;
      }
      references.push({
        name: def.name,
        line: def.line,
        column: def.column,
        text: def.text,
        file: def.file,
      });
    }
  }

  references.sort((a, b) => {
    if (a.file !== b.file) return a.file.localeCompare(b.file);
    return a.line - b.line;
  });
  definitions.sort((a, b) => {
    if (a.file !== b.file) return a.file.localeCompare(b.file);
    return a.line - b.line;
  });

  return {
    references: references.slice(0, limit),
    definitions,
    truncated,
    filesScanned,
  };
}

export async function goToDefinition(params: {
  cwd: string;
  name?: string;
  path?: string;
  line?: number;
  column?: number;
  include?: string;
  limit?: number;
  dataRoot?: string;
}): Promise<{
  name: string;
  definitions: IndexedSymbol[];
  truncated: boolean;
  filesScanned: number;
  resolvedFromPosition: boolean;
}> {
  let symbolName = params.name?.trim() ?? "";
  let resolvedFromPosition = false;

  if (!symbolName && params.path && params.line != null) {
    const { resolved } = resolveInsideCwd(params.path, params.cwd);
    const source = await readFile(resolved, "utf-8");
    const at = await nameAtPosition({
      absolutePath: resolved,
      source,
      line: params.line,
      column: params.column,
    });
    if (!at) {
      throw new Error(
        `No identifier at ${params.path}:${params.line}${params.column != null ? `:${params.column}` : ""}`,
      );
    }
    symbolName = at;
    resolvedFromPosition = true;
  }

  if (!symbolName) {
    throw new Error("Provide name, or path+line to resolve the symbol at a position");
  }

  const limit = Math.min(params.limit ?? 40, MAX_MATCHES);
  const { defs, filesScanned } = await collectProjectDefs({
    cwd: params.cwd,
    path: params.name ? params.path : undefined,
    include: params.include,
    dataRoot: params.dataRoot,
  });

  
  let definitions = defs.filter((d) => d.name === symbolName);
  if (definitions.length === 0) {
    const lower = symbolName.toLowerCase();
    definitions = defs.filter((d) => d.name.toLowerCase() === lower);
  }

  definitions.sort((a, b) => {
    if (a.file !== b.file) return a.file.localeCompare(b.file);
    return a.line - b.line;
  });

  const truncated = definitions.length > limit;
  return {
    name: symbolName,
    definitions: definitions.slice(0, limit),
    truncated,
    filesScanned,
    resolvedFromPosition,
  };
}

export async function findReferences(params: {
  cwd: string;
  name?: string;
  path?: string;
  line?: number;
  column?: number;
  include?: string;
  includeDefinitions?: boolean;
  limit?: number;
  dataRoot?: string;
}): Promise<{
  name: string;
  references: IndexedRef[];
  definitions: IndexedSymbol[];
  truncated: boolean;
  filesScanned: number;
  resolvedFromPosition: boolean;
}> {
  let symbolName = params.name?.trim() ?? "";
  let resolvedFromPosition = false;

  if (!symbolName && params.path && params.line != null) {
    const { resolved } = resolveInsideCwd(params.path, params.cwd);
    const source = await readFile(resolved, "utf-8");
    const at = await nameAtPosition({
      absolutePath: resolved,
      source,
      line: params.line,
      column: params.column,
    });
    if (!at) {
      throw new Error(
        `No identifier at ${params.path}:${params.line}${params.column != null ? `:${params.column}` : ""}`,
      );
    }
    symbolName = at;
    resolvedFromPosition = true;
  }

  if (!symbolName) {
    throw new Error("Provide name, or path+line to resolve the symbol at a position");
  }

  const result = await collectProjectRefs({
    cwd: params.cwd,
    name: symbolName,
    path: params.path && !params.line ? params.path : undefined,
    include: params.include,
    dataRoot: params.dataRoot,
    includeDefinitions: params.includeDefinitions === true,
    limit: params.limit,
  });

  return {
    name: symbolName,
    references: result.references,
    definitions: result.definitions,
    truncated: result.truncated,
    filesScanned: result.filesScanned,
    resolvedFromPosition,
  };
}
