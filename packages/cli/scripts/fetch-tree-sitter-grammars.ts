import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dest = join(root, "assets", "tree-sitter");
const pkg = join(
  root,
  "node_modules",
  "@vscode",
  "tree-sitter-wasm",
  "wasm",
);

const files = [
  "tree-sitter-python.wasm",
  "tree-sitter-go.wasm",
  "tree-sitter-rust.wasm",
];

await mkdir(dest, { recursive: true });

for (const file of files) {
  const from = join(pkg, file);
  const to = join(dest, file);
  try {
    await cp(from, to);
    console.log(`vendored ${file}`);
  } catch {
    console.warn(
      `skip ${file}: install @vscode/tree-sitter-wasm as a devDependency to refresh grammars`,
    );
  }
}
