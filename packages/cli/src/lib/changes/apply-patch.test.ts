import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Mode } from "@kloud-code/shared";

import { closeChangeDb, openChangeDbForTests } from "./db";
import { applyHunksToContent, parseUnifiedDiff } from "./apply-patch";
import { executeLocalTool } from "../tools";

describe("parseUnifiedDiff", () => {
  test("parses single-file hunk", () => {
    const patch = [
      "--- a/sample.ts",
      "+++ b/sample.ts",
      "@@ -1,3 +1,3 @@",
      " export const a = 1;",
      "-export const b = 2;",
      "+export const b = 42;",
      " export const c = 3;",
      "",
    ].join("\n");

    const files = parseUnifiedDiff(patch);
    expect(files).toHaveLength(1);
    expect(files[0]?.path).toBe("sample.ts");
    expect(files[0]?.hunks).toHaveLength(1);

    const next = applyHunksToContent(
      ["export const a = 1;", "export const b = 2;", "export const c = 3;"].join(
        "\n",
      ) + "\n",
      files[0]!.hunks,
    );
    expect(next).toContain("export const b = 42;");
  });

  test("rejects mismatched context", () => {
    const files = parseUnifiedDiff(
      [
        "--- a/a.ts",
        "+++ b/a.ts",
        "@@ -1,1 +1,1 @@",
        "-missing",
        "+present",
        "",
      ].join("\n"),
    );

    expect(() => applyHunksToContent("other\n", files[0]!.hunks)).toThrow(
      /does not match/,
    );
  });
});

describe("applyPatch tool", () => {
  let fixtureRoot: string;
  let dataRoot: string;

  beforeEach(async () => {
    fixtureRoot = await mkdtemp(join(tmpdir(), "kloud-patch-"));
    dataRoot = await mkdtemp(join(tmpdir(), "kloud-patch-data-"));
    await openChangeDbForTests(dataRoot);
    await writeFile(
      join(fixtureRoot, "sample.ts"),
      "export const a = 1;\nexport const b = 2;\n",
      "utf-8",
    );
  });

  afterEach(async () => {
    closeChangeDb();
    await rm(fixtureRoot, { recursive: true, force: true });
    await rm(dataRoot, { recursive: true, force: true });
  });

  test("applies unified diff and journals change", async () => {
    const patch = [
      "--- a/sample.ts",
      "+++ b/sample.ts",
      "@@ -1,2 +1,2 @@",
      " export const a = 1;",
      "-export const b = 2;",
      "+export const b = 9;",
      "",
    ].join("\n");

    const result = (await executeLocalTool(
      "applyPatch",
      { patch },
      {
        mode: Mode.BUILD,
        cwd: fixtureRoot,
        sessionId: "patch-sess",
        dataRoot,
      },
    )) as unknown as {
      success: boolean;
      files: Array<{ path: string; diffSummary: { additions: number } }>;
    };

    expect(result.success).toBe(true);
    expect(result.files).toHaveLength(1);
    expect(await readFile(join(fixtureRoot, "sample.ts"), "utf-8")).toContain(
      "export const b = 9;",
    );
  });

  test("PLAN mode rejects applyPatch", async () => {
    await expect(
      executeLocalTool(
        "applyPatch",
        { patch: "--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n" },
        {
          mode: Mode.PLAN,
          cwd: fixtureRoot,
          sessionId: "patch-sess",
          dataRoot,
        },
      ),
    ).rejects.toThrow(/PLAN mode/);
  });
});
