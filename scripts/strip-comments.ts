import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, extname, relative } from "node:path";
import ts from "typescript";

const ROOT = join(import.meta.dir, "..");

const TARGET_DIRS = [
  join(ROOT, "packages", "cli", "src"),
  join(ROOT, "packages", "server", "src"),
  join(ROOT, "packages", "shared", "src"),
  join(ROOT, "packages", "database", "src"),
  join(ROOT, "packages", "cli", "scripts"),
];

const EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mts", ".cts"]);

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      out.push(...(await walk(path)));
    } else if (EXT.has(extname(entry.name))) {
      out.push(path);
    }
  }
  return out;
}

type Range = { pos: number; end: number };

function collectCommentRanges(sourceFile: ts.SourceFile, text: string): Range[] {
  const ranges: Range[] = [];
  const seen = new Set<string>();

  const push = (list: ts.CommentRange[] | undefined) => {
    if (!list) return;
    for (const r of list) {
      const key = `${r.pos}:${r.end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      ranges.push({ pos: r.pos, end: r.end });
    }
  };

  const visit = (node: ts.Node) => {
    push(ts.getLeadingCommentRanges(text, node.pos));
    push(ts.getTrailingCommentRanges(text, node.end));
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  push(ts.getLeadingCommentRanges(text, 0));

  ranges.sort((a, b) => a.pos - b.pos);
  return ranges;
}

function stripComments(source: string, fileName: string): string {
  let shebang = "";
  let body = source;
  if (body.startsWith("#!")) {
    const nl = body.indexOf("\n");
    if (nl === -1) return body;
    shebang = body.slice(0, nl + 1);
    body = body.slice(nl + 1);
  }

  const scriptKind =
    fileName.endsWith(".tsx") || fileName.endsWith(".jsx")
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS;

  const sourceFile = ts.createSourceFile(
    fileName,
    body,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );

  const comments = collectCommentRanges(sourceFile, body);
  if (comments.length === 0) return source;

  let result = "";
  let last = 0;
  for (const c of comments) {
    if (c.pos < last) continue;
    result += body.slice(last, c.pos);

    const before = c.pos > 0 ? body[c.pos - 1]! : "\n";
    let next = c.end;

    if (
      (c.pos === 0 || before === "\n" || before === "\r") &&
      body.slice(c.pos, c.pos + 2) === "//"
    ) {
      if (body[c.end] === "\r" && body[c.end + 1] === "\n") next = c.end + 2;
      else if (body[c.end] === "\n") next = c.end + 1;
    } else {
      const left = result.length > 0 ? result[result.length - 1]! : "";
      const right = body[c.end] ?? "";
      if (/\S/.test(left) && /\S/.test(right)) result += " ";
    }

    last = next;
  }
  result += body.slice(last);
  result = result.replace(/\n{3,}/g, "\n\n");
  return shebang + result;
}

const files: string[] = [];
for (const dir of TARGET_DIRS) {
  files.push(...(await walk(dir)));
}

let changed = 0;
for (const file of files) {
  const original = await readFile(file, "utf-8");
  const next = stripComments(original, file);
  if (next !== original) {
    await writeFile(file, next, "utf-8");
    changed += 1;
    console.log("stripped", relative(ROOT, file));
  }
}

console.log(`Done. ${changed}/${files.length} files updated.`);
