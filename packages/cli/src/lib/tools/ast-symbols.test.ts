import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  extractAstSymbols,
  getCachedAstSymbols,
  resetAstSymbolsForTests,
} from "./ast-symbols";

let projectRoot: string;
let dataRoot: string;

beforeEach(async () => {
  projectRoot = await mkdtemp(join(tmpdir(), "kloud-ast-"));
  dataRoot = await mkdtemp(join(tmpdir(), "kloud-ast-data-"));
  resetAstSymbolsForTests();
});

afterEach(async () => {
  resetAstSymbolsForTests();
  await rm(projectRoot, { recursive: true, force: true });
  await rm(dataRoot, { recursive: true, force: true });
});

describe("extractAstSymbols", () => {
  test("extracts TS definitions including class methods", async () => {
    const source = [
      "export function alpha() {}",
      "export class Beta {",
      "  gamma() { return 1; }",
      "}",
      "export type Delta = string;",
      "export interface Epsilon { x: number }",
      "export const zeta = () => 2;",
    ].join("\n");

    const symbols = await extractAstSymbols({
      absolutePath: join(projectRoot, "mod.ts"),
      source,
    });

    expect(symbols).not.toBeNull();
    const names = new Set(symbols!.map((s) => s.name));
    expect(names.has("alpha")).toBe(true);
    expect(names.has("Beta")).toBe(true);
    expect(names.has("gamma")).toBe(true);
    expect(names.has("Delta")).toBe(true);
    expect(names.has("Epsilon")).toBe(true);
    expect(names.has("zeta")).toBe(true);
    expect(symbols!.find((s) => s.name === "gamma")?.kind).toBe("method");
  });

  test("parses JSX via javascript grammar", async () => {
    const source = "export function App() { return <div />; }\n";
    const symbols = await extractAstSymbols({
      absolutePath: join(projectRoot, "App.tsx"),
      source,
    });
    expect(symbols?.some((s) => s.name === "App")).toBe(true);
  });

  test("extracts Python / Go / Rust definitions", async () => {
    const py = await extractAstSymbols({
      absolutePath: join(projectRoot, "m.py"),
      source: "def alpha():\n    pass\nclass Beta:\n    pass\n",
    });
    expect(py?.some((s) => s.name === "alpha")).toBe(true);
    expect(py?.some((s) => s.name === "Beta")).toBe(true);

    const go = await extractAstSymbols({
      absolutePath: join(projectRoot, "m.go"),
      source: "package main\nfunc Gamma() {}\n",
    });
    expect(go?.some((s) => s.name === "Gamma")).toBe(true);

    const rs = await extractAstSymbols({
      absolutePath: join(projectRoot, "m.rs"),
      source: "fn delta() {}\nstruct Epsilon {}\n",
    });
    expect(rs?.some((s) => s.name === "delta")).toBe(true);
    expect(rs?.some((s) => s.name === "Epsilon")).toBe(true);
  });
});

describe("getCachedAstSymbols", () => {
  test("returns cached symbols when mtime and size unchanged", async () => {
    const rel = "cached.ts";
    const abs = join(projectRoot, rel);
    await writeFile(
      abs,
      "export function cachedFn() { return 1; }\n",
      "utf-8",
    );

    const first = await getCachedAstSymbols({
      cwd: projectRoot,
      relativePath: rel,
      absolutePath: abs,
      dataRoot,
    });
    expect(first?.some((s) => s.name === "cachedFn")).toBe(true);

    
    const second = await getCachedAstSymbols({
      cwd: projectRoot,
      relativePath: rel,
      absolutePath: abs,
      dataRoot,
    });
    expect(second).toEqual(first);

    
    await writeFile(
      abs,
      "export function cachedFn() { return 2; }\nexport function otherFn() {}\n",
      "utf-8",
    );
    const now = new Date();
    await utimes(abs, now, now);

    const third = await getCachedAstSymbols({
      cwd: projectRoot,
      relativePath: rel,
      absolutePath: abs,
      dataRoot,
    });
    expect(third?.some((s) => s.name === "otherFn")).toBe(true);
  });
});
