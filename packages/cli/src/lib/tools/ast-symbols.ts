import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { access, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";

import { Parser, Language, Query, Node } from "web-tree-sitter";

import {
  ensureKloudDataDirs,
  getKloudDataPaths,
  projectKeyFromCwd,
} from "../changes/paths";

export type AstSymbol = {
  name: string;
  kind: string;
  line: number;
  column: number;
  text: string;
};

export type AstRef = {
  name: string;
  line: number;
  column: number;
  text: string;
};

export type AstFileAnalysis = {
  defs: AstSymbol[];
  refs: AstRef[];
};

const AST_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
]);

const MAX_AST_FILE_BYTES = 1_500_000;
const MAX_REFS_PER_FILE = 800;

type LangId =
  | "typescript"
  | "javascript"
  | "python"
  | "go"
  | "rust";

const LANG_WASM: Record<LangId, string> = {
  typescript: "tree-sitter-typescript.wasm",
  javascript: "tree-sitter-javascript.wasm",
  python: "tree-sitter-python.wasm",
  go: "tree-sitter-go.wasm",
  rust: "tree-sitter-rust.wasm",
};

const DEF_QUERIES: Record<LangId, string> = {
  typescript: `
(function_declaration name: (identifier) @name) @symbol
(generator_function_declaration name: (identifier) @name) @symbol
(class_declaration name: (type_identifier) @name) @symbol
(abstract_class_declaration name: (type_identifier) @name) @symbol
(type_alias_declaration name: (type_identifier) @name) @symbol
(interface_declaration name: (type_identifier) @name) @symbol
(enum_declaration name: (identifier) @name) @symbol
(method_definition name: (property_identifier) @name) @symbol
(public_field_definition
  name: (property_identifier) @name
  value: [(arrow_function) (function_expression)]) @symbol
(lexical_declaration
  (variable_declarator
    name: (identifier) @name
    value: [(arrow_function) (function_expression)])) @symbol
`,
  javascript: `
(function_declaration name: (identifier) @name) @symbol
(generator_function_declaration name: (identifier) @name) @symbol
(class_declaration name: (identifier) @name) @symbol
(method_definition name: (property_identifier) @name) @symbol
(lexical_declaration
  (variable_declarator
    name: (identifier) @name
    value: [(arrow_function) (function_expression)])) @symbol
`,
  python: `
(function_definition name: (identifier) @name) @symbol
(class_definition name: (identifier) @name) @symbol
`,
  go: `
(function_declaration name: (identifier) @name) @symbol
(method_declaration name: (field_identifier) @name) @symbol
(type_declaration (type_spec name: (type_identifier) @name)) @symbol
`,
  rust: `
(function_item name: (identifier) @name) @symbol
(struct_item name: (type_identifier) @name) @symbol
(enum_item name: (type_identifier) @name) @symbol
(trait_item name: (type_identifier) @name) @symbol
(mod_item name: (identifier) @name) @symbol
(impl_item type: (type_identifier) @name) @symbol
`,
};

const REF_QUERIES: Record<LangId, string> = {
  typescript: `
(identifier) @ref
(type_identifier) @ref
(property_identifier) @ref
`,
  javascript: `
(identifier) @ref
(property_identifier) @ref
`,
  python: `
(identifier) @ref
`,
  go: `
(identifier) @ref
(type_identifier) @ref
(field_identifier) @ref
`,
  rust: `
(identifier) @ref
(type_identifier) @ref
(field_identifier) @ref
`,
};

let initPromise: Promise<void> | null = null;
const languages = new Map<LangId, Language>();
const defQueries = new Map<LangId, Query>();
const refQueries = new Map<LangId, Query>();

async function findAssetsDir(): Promise<string> {
  const candidates = [
    join(import.meta.dir, "../../../assets/tree-sitter"),
    join(import.meta.dir, "../assets/tree-sitter"),
    join(process.cwd(), "assets/tree-sitter"),
    join(process.cwd(), "packages/cli/assets/tree-sitter"),
  ];
  for (const dir of candidates) {
    try {
      await access(join(dir, "web-tree-sitter.wasm"));
      await access(join(dir, "tree-sitter-typescript.wasm"));
      return dir;
    } catch {
      
    }
  }
  throw new Error(
    `Tree-sitter assets not found (looked in ${candidates.join(", ")})`,
  );
}

async function ensureParser(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const assets = await findAssetsDir();
    await Parser.init({
      locateFile(scriptName: string) {
        if (scriptName.endsWith(".wasm")) {
          return join(assets, scriptName);
        }
        try {
          const require = createRequire(import.meta.url);
          return join(dirname(require.resolve("web-tree-sitter")), scriptName);
        } catch {
          return join(assets, scriptName);
        }
      },
    });

    for (const langId of Object.keys(LANG_WASM) as LangId[]) {
      const wasmPath = join(assets, LANG_WASM[langId]);
      try {
        await access(wasmPath);
      } catch {
        continue;
      }
      const lang = await Language.load(wasmPath);
      languages.set(langId, lang);
      defQueries.set(langId, new Query(lang, DEF_QUERIES[langId]));
      refQueries.set(langId, new Query(lang, REF_QUERIES[langId]));
    }
  })().catch((error) => {
    initPromise = null;
    throw error;
  });
  return initPromise;
}

export function supportsAstSymbols(filePath: string): boolean {
  return AST_EXTENSIONS.has(extname(filePath).toLowerCase());
}

function languageForPath(filePath: string): LangId | null {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".ts") return "typescript";
  if (ext === ".py") return "python";
  if (ext === ".go") return "go";
  if (ext === ".rs") return "rust";
  if ([".tsx", ".js", ".jsx", ".mjs", ".cjs"].includes(ext)) {
    return "javascript";
  }
  return null;
}

function kindFromNode(node: Node, langId: LangId): string {
  switch (node.type) {
    case "function_declaration":
    case "generator_function_declaration":
    case "function_definition":
    case "function_item":
      return "function";
    case "method_declaration":
    case "method_definition":
      return "method";
    case "class_declaration":
    case "abstract_class_declaration":
    case "class_definition":
      return "class";
    case "type_alias_declaration":
    case "interface_declaration":
    case "type_declaration":
    case "type_spec":
    case "struct_item":
    case "trait_item":
    case "impl_item":
      return "type";
    case "enum_declaration":
    case "enum_item":
      return "enum";
    case "mod_item":
      return "module";
    case "public_field_definition":
    case "lexical_declaration":
    case "variable_declarator":
    case "export_statement":
      return langId === "python" || langId === "go" || langId === "rust"
        ? "symbol"
        : "function";
    default:
      return "symbol";
  }
}

function lineText(source: string, lineIndex: number): string {
  const lines = source.split(/\r?\n/);
  return (lines[lineIndex] ?? "").trim().slice(0, 160);
}

function parseWithLanguage(
  parser: Parser,
  source: string,
  langId: LangId,
): ReturnType<Parser["parse"]> {
  const language = languages.get(langId);
  if (!language) return null;
  parser.setLanguage(language);
  return parser.parse(source);
}

export async function analyzeAstFile(params: {
  absolutePath: string;
  source: string;
}): Promise<AstFileAnalysis | null> {
  if (!supportsAstSymbols(params.absolutePath)) return null;
  if (params.source.includes("\0")) return null;
  if (Buffer.byteLength(params.source, "utf-8") > MAX_AST_FILE_BYTES) {
    return null;
  }

  let preferred = languageForPath(params.absolutePath);
  if (!preferred) return null;

  try {
    await ensureParser();
  } catch {
    return null;
  }

  if (!languages.has(preferred)) {
    
    if (preferred === "typescript" && languages.has("javascript")) {
      preferred = "javascript";
    } else {
      return null;
    }
  }

  const parser = new Parser();
  let langId = preferred;
  let tree = parseWithLanguage(parser, params.source, langId);
  if (!tree) {
    parser.delete();
    return null;
  }

  if (tree.rootNode.hasError && langId === "typescript") {
    langId = "javascript";
    tree.delete();
    const retried = parseWithLanguage(parser, params.source, langId);
    if (!retried) {
      parser.delete();
      return null;
    }
    tree = retried;
  }

  const defQuery = defQueries.get(langId);
  const refQuery = refQueries.get(langId);
  if (!defQuery || !refQuery) {
    tree.delete();
    parser.delete();
    return null;
  }

  const defs: AstSymbol[] = [];
  const defKeys = new Set<string>();
  const defPositions = new Set<string>();

  try {
    for (const match of defQuery.matches(tree.rootNode)) {
      let nameNode: Node | null = null;
      let symbolNode: Node | null = null;
      for (const capture of match.captures) {
        if (capture.name === "name") nameNode = capture.node;
        if (capture.name === "symbol") symbolNode = capture.node;
      }
      if (!nameNode) continue;

      const name = nameNode.text;
      const line = nameNode.startPosition.row + 1;
      const column = nameNode.startPosition.column + 1;
      const kind = kindFromNode(symbolNode ?? nameNode.parent ?? nameNode, langId);
      const key = `${kind}:${name}:${line}:${column}`;
      if (defKeys.has(key)) continue;
      defKeys.add(key);
      defPositions.add(`${name}:${line}:${column}`);

      defs.push({
        name,
        kind,
        line,
        column,
        text: lineText(params.source, nameNode.startPosition.row),
      });
    }

    const refs: AstRef[] = [];
    const refKeys = new Set<string>();

    for (const match of refQuery.matches(tree.rootNode)) {
      if (refs.length >= MAX_REFS_PER_FILE) break;
      for (const capture of match.captures) {
        if (capture.name !== "ref") continue;
        const node = capture.node;
        const name = node.text;
        if (!name || name.length < 2) continue;
        
        if (
          /^(self|cls|this|super|True|False|None|true|false|null|undefined|ok|err|fmt|std)$/.test(
            name,
          )
        ) {
          continue;
        }
        const line = node.startPosition.row + 1;
        const column = node.startPosition.column + 1;
        const posKey = `${name}:${line}:${column}`;
        if (defPositions.has(posKey)) continue;
        if (refKeys.has(posKey)) continue;
        refKeys.add(posKey);
        refs.push({
          name,
          line,
          column,
          text: lineText(params.source, node.startPosition.row),
        });
      }
    }

    defs.sort((a, b) => a.line - b.line || a.name.localeCompare(b.name));
    refs.sort((a, b) => a.line - b.line || a.name.localeCompare(b.name));
    return { defs, refs };
  } finally {
    tree.delete();
    parser.delete();
  }
}

export async function extractAstSymbols(params: {
  absolutePath: string;
  source: string;
}): Promise<AstSymbol[] | null> {
  const analysis = await analyzeAstFile(params);
  return analysis?.defs ?? null;
}


export async function nameAtPosition(params: {
  absolutePath: string;
  source: string;
  line: number;
  column?: number;
}): Promise<string | null> {
  if (!supportsAstSymbols(params.absolutePath)) return null;
  try {
    await ensureParser();
  } catch {
    return null;
  }

  let langId = languageForPath(params.absolutePath);
  if (!langId || !languages.has(langId)) return null;

  const parser = new Parser();
  let tree = parseWithLanguage(parser, params.source, langId);
  if (!tree) {
    parser.delete();
    return null;
  }

  if (tree.rootNode.hasError && langId === "typescript") {
    langId = "javascript";
    tree.delete();
    const retried = parseWithLanguage(parser, params.source, langId);
    if (!retried) {
      parser.delete();
      return null;
    }
    tree = retried;
  }

  try {
    const row = Math.max(params.line - 1, 0);
    const col = Math.max((params.column ?? 1) - 1, 0);
    let node: Node | null = tree.rootNode.descendantForPosition({
      row,
      column: col,
    });
    while (node) {
      if (
        node.type === "identifier" ||
        node.type === "type_identifier" ||
        node.type === "property_identifier" ||
        node.type === "field_identifier"
      ) {
        return node.text || null;
      }
      node = node.parent;
    }
    return null;
  } finally {
    tree.delete();
    parser.delete();
  }
}

type CacheFile = {
  mtimeMs: number;
  size: number;
  symbols: AstSymbol[];
  refs?: AstRef[];
};

function cachePath(
  cwd: string,
  relativePath: string,
  dataRoot?: string,
): string {
  const paths = getKloudDataPaths(dataRoot);
  const project = projectKeyFromCwd(cwd);
  const digest = createHash("sha256")
    .update(relativePath.replace(/\\/g, "/"))
    .digest("hex")
    .slice(0, 24);
  return join(paths.cache, "symbols", project, `${digest}.json`);
}

export async function getCachedAstAnalysis(params: {
  cwd: string;
  relativePath: string;
  absolutePath: string;
  dataRoot?: string;
}): Promise<AstFileAnalysis | null> {
  if (!supportsAstSymbols(params.relativePath)) return null;

  let st;
  try {
    st = await stat(params.absolutePath);
  } catch {
    return null;
  }

  if (st.size > MAX_AST_FILE_BYTES) return null;

  const file = cachePath(params.cwd, params.relativePath, params.dataRoot);
  try {
    const raw = await readFile(file, "utf-8");
    const parsed = JSON.parse(raw) as CacheFile;
    if (
      parsed.mtimeMs === st.mtimeMs &&
      parsed.size === st.size &&
      Array.isArray(parsed.symbols)
    ) {
      return {
        defs: parsed.symbols,
        refs: Array.isArray(parsed.refs) ? parsed.refs : [],
      };
    }
  } catch {
    // miss
  }

  let source: string;
  try {
    source = await readFile(params.absolutePath, "utf-8");
  } catch {
    return null;
  }

  const analysis = await analyzeAstFile({
    absolutePath: params.absolutePath,
    source,
  });
  if (analysis == null) return null;

  try {
    await ensureKloudDataDirs(getKloudDataPaths(params.dataRoot));
    await mkdir(dirname(file), { recursive: true });
    const payload: CacheFile = {
      mtimeMs: st.mtimeMs,
      size: st.size,
      symbols: analysis.defs,
      refs: analysis.refs,
    };
    await writeFile(file, JSON.stringify(payload), "utf-8");
  } catch {
    // cache write is best-effort
  }

  return analysis;
}

export async function getCachedAstSymbols(params: {
  cwd: string;
  relativePath: string;
  absolutePath: string;
  dataRoot?: string;
}): Promise<AstSymbol[] | null> {
  const analysis = await getCachedAstAnalysis(params);
  return analysis?.defs ?? null;
}


export function resetAstSymbolsForTests(): void {
  initPromise = null;
  languages.clear();
  defQueries.clear();
  refQueries.clear();
}
