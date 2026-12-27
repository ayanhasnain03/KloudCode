import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Mode } from "@kloud-code/shared";

import { closeChangeDb, openChangeDbForTests } from "../changes/db";
import {
  publishToolOutputEvents,
  resetChangeTurn,
  getChangeTurnState,
} from "../changes/events";
import { executeLocalTool } from "./index";

let fixtureRoot: string;
let dataRoot: string;

beforeEach(async () => {
  fixtureRoot = await mkdtemp(join(tmpdir(), "kloud-intel-"));
  dataRoot = await mkdtemp(join(tmpdir(), "kloud-intel-data-"));
  await openChangeDbForTests(dataRoot);
  await writeFile(
    join(fixtureRoot, "package.json"),
    JSON.stringify({
      name: "demo",
      scripts: { typecheck: "tsc -p .", test: "echo test" },
    }),
    "utf-8",
  );
  await mkdir(join(fixtureRoot, "src"), { recursive: true });
  await writeFile(
    join(fixtureRoot, "src", "widget.ts"),
    [
      "export function renderWidget() {",
      "  return 1;",
      "}",
      "export class WidgetController {",
      "  mountWidget() { return true; }",
      "}",
      "export type WidgetProps = { id: string };",
    ].join("\n"),
    "utf-8",
  );
  await writeFile(
    join(fixtureRoot, "src", "helpers.py"),
    ["def widget_helper():", "    return 1", ""].join("\n"),
    "utf-8",
  );
});

afterEach(async () => {
  closeChangeDb();
  await rm(fixtureRoot, { recursive: true, force: true });
  await rm(dataRoot, { recursive: true, force: true });
});

describe("inspectProject / findSymbols / createFile", () => {
  test("inspectProject summarizes languages and scripts", async () => {
    const result = (await executeLocalTool(
      "inspectProject",
      {},
      { mode: Mode.PLAN, cwd: fixtureRoot },
    )) as {
      packageManager: string | null;
      languages: Array<{ name: string; files: number }>;
      scripts: string[];
    };

    expect(result.scripts).toContain("typecheck");
    expect(result.languages.some((l) => l.name === "TypeScript")).toBe(true);
  });

  test("findSymbols locates function and class definitions", async () => {
    const result = (await executeLocalTool(
      "findSymbols",
      { query: "Widget" },
      { mode: Mode.PLAN, cwd: fixtureRoot, dataRoot },
    )) as {
      symbols: Array<{ name: string; kind: string; file: string }>;
      engine: string;
    };

    expect(result.engine === "tree-sitter" || result.engine === "mixed").toBe(
      true,
    );
    expect(result.symbols.some((s) => s.name === "renderWidget")).toBe(true);
    expect(result.symbols.some((s) => s.name === "WidgetController")).toBe(true);
    expect(result.symbols.some((s) => s.name === "WidgetProps")).toBe(true);
    
    expect(result.symbols.some((s) => s.name === "mountWidget")).toBe(true);
  });

  test("findSymbols uses Tree-sitter for Python", async () => {
    const result = (await executeLocalTool(
      "findSymbols",
      { query: "widget_helper", include: "**/*.py" },
      { mode: Mode.PLAN, cwd: fixtureRoot, dataRoot },
    )) as {
      symbols: Array<{ name: string; kind: string }>;
      engine: string;
    };

    expect(result.engine === "tree-sitter" || result.engine === "mixed").toBe(
      true,
    );
    expect(result.symbols.some((s) => s.name === "widget_helper")).toBe(true);
  });

  test("createFile creates once and refuses overwrite", async () => {
    const created = (await executeLocalTool(
      "createFile",
      { path: "src/new.ts", content: "export const n = 1;\n" },
      {
        mode: Mode.BUILD,
        cwd: fixtureRoot,
        sessionId: "intel",
        dataRoot,
      },
    )) as { created: boolean };

    expect(created.created).toBe(true);
    expect(await readFile(join(fixtureRoot, "src", "new.ts"), "utf-8")).toContain(
      "export const n = 1;",
    );

    await expect(
      executeLocalTool(
        "createFile",
        { path: "src/new.ts", content: "nope\n" },
        {
          mode: Mode.BUILD,
          cwd: fixtureRoot,
          sessionId: "intel",
          dataRoot,
        },
      ),
    ).rejects.toThrow(/already exists/);
  });
});

describe("change event bus", () => {
  test("aggregates file changes for the live strip", () => {
    resetChangeTurn({ sessionId: "s1", changeSetId: "cs1" });
    publishToolOutputEvents({
      sessionId: "s1",
      toolName: "editFile",
      output: {
        changeSetId: "cs1",
        diffSummary: {
          path: "a.ts",
          operation: "modify",
          status: "applied",
          additions: 2,
          deletions: 1,
          preview: "+x",
          truncated: false,
        },
      },
    });

    const state = getChangeTurnState();
    expect(state.changeSetId).toBe("cs1");
    expect(state.files.get("a.ts")?.additions).toBe(2);
  });
});
