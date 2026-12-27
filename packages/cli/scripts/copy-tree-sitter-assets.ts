import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const src = join(root, "assets", "tree-sitter");
const dest = join(root, "bin", "assets", "tree-sitter");

await mkdir(dest, { recursive: true });
await cp(src, dest, { recursive: true });
console.log(`Copied tree-sitter assets → ${dest}`);
