import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Mode } from "@kloud-code/shared";

import { resetAstSymbolsForTests } from "./ast-symbols";
import { executeLocalTool } from "./index";
import { findReferences, goToDefinition } from "./symbol-index";

let projectRoot: string;
let dataRoot: string;

beforeEach(async () => {
  projectRoot = await mkdtemp(join(tmpdir(), "kloud-idx-"));
  dataRoot = await mkdtemp(join(tmpdir(), "kloud-idx-data-"));
  resetAstSymbolsForTests();

  await writeFile(
    join(projectRoot, "lib.py"),
    ["def helper():", "    return 1", "", "def other():", "    return helper()", ""].join(
      "\n",
    ),
    "utf-8",
  );
  await writeFile(
    join(projectRoot, "main.py"),
    ["from lib import helper", "", "def run():", "    return helper()", ""].join("\n"),
    "utf-8",
  );
  await writeFile(
    join(projectRoot, "svc.go"),
    [
      "package main",
      "",
      "func Process() int { return 1 }",
      "",
      "func main() { _ = Process() }",
      "",
    ].join("\n"),
    "utf-8",
  );
  await writeFile(
    join(projectRoot, "lib.rs"),
    [
      "fn compute() -> i32 { 1 }",
      "fn call() -> i32 { compute() }",
      "",
    ].join("\n"),
    "utf-8",
  );
});

afterEach(async () => {
  resetAstSymbolsForTests();
  await rm(projectRoot, { recursive: true, force: true });
  await rm(dataRoot, { recursive: true, force: true });
});

describe("goToDefinition / findReferences", () => {
  test("finds Python definition by name", async () => {
    const result = await goToDefinition({
      cwd: projectRoot,
      name: "helper",
      dataRoot,
    });
    expect(result.definitions.some((d) => d.file === "lib.py")).toBe(true);
    expect(result.definitions[0]?.kind).toBe("function");
  });

  test("finds Python references across files", async () => {
    const result = await findReferences({
      cwd: projectRoot,
      name: "helper",
      dataRoot,
    });
    expect(result.definitions.some((d) => d.file === "lib.py")).toBe(true);
    expect(result.references.some((r) => r.file === "main.py")).toBe(true);
  });

  test("resolves Go definition from position", async () => {
    
    const result = await goToDefinition({
      cwd: projectRoot,
      path: "svc.go",
      line: 5,
      column: 19,
      dataRoot,
    });
    expect(result.resolvedFromPosition).toBe(true);
    expect(result.name).toBe("Process");
    expect(result.definitions.some((d) => d.name === "Process")).toBe(true);
  });

  test("finds Rust definition", async () => {
    const result = await goToDefinition({
      cwd: projectRoot,
      name: "compute",
      include: "**/*.rs",
      dataRoot,
    });
    expect(result.definitions.some((d) => d.file === "lib.rs")).toBe(true);
  });

  test("tools work in PLAN mode", async () => {
    const def = (await executeLocalTool(
      "goToDefinition",
      { name: "helper" },
      { mode: Mode.PLAN, cwd: projectRoot, dataRoot },
    )) as { definitions: unknown[] };
    expect(def.definitions.length).toBeGreaterThan(0);

    const refs = (await executeLocalTool(
      "findReferences",
      { name: "helper" },
      { mode: Mode.PLAN, cwd: projectRoot, dataRoot },
    )) as { references: unknown[] };
    expect(refs.references.length).toBeGreaterThan(0);
  });
});
