import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Mode, getToolContracts, isToolAllowedInMode } from "@kloud-code/shared";

import { closeChangeDb, openChangeDbForTests } from "../changes/db";
import { contentHash, executeLocalTool } from "./index";

let fixtureRoot: string;
let dataRoot: string;

function toolOpts(extra?: {
  mode?: typeof Mode.BUILD | typeof Mode.PLAN;
  signal?: AbortSignal;
}) {
  return {
    mode: extra?.mode ?? Mode.BUILD,
    cwd: fixtureRoot,
    sessionId: "test-session",
    dataRoot,
    signal: extra?.signal,
  };
}

beforeEach(async () => {
  fixtureRoot = await mkdtemp(join(tmpdir(), "kloud-tools-"));
  dataRoot = await mkdtemp(join(tmpdir(), "kloud-tools-data-"));
  await openChangeDbForTests(dataRoot);
  await writeFile(
    join(fixtureRoot, "sample.ts"),
    ["export const a = 1;", "export const b = 2;", "export const c = 3;"].join(
      "\n",
    ),
    "utf-8",
  );
  await mkdir(join(fixtureRoot, "src"), { recursive: true });
  await writeFile(join(fixtureRoot, "src", "main.ts"), "console.log('hi');\n", "utf-8");
  await writeFile(
    join(fixtureRoot, ".gitignore"),
    ["node_modules/", "dist/", "*.log"].join("\n"),
    "utf-8",
  );
  await mkdir(join(fixtureRoot, "node_modules", "pkg"), { recursive: true });
  await writeFile(
    join(fixtureRoot, "node_modules", "pkg", "index.js"),
    "module.exports = 1;\n",
    "utf-8",
  );
  await mkdir(join(fixtureRoot, "dist"), { recursive: true });
  await writeFile(join(fixtureRoot, "dist", "out.js"), "ignored\n", "utf-8");
});

afterEach(async () => {
  closeChangeDb();
  await rm(fixtureRoot, { recursive: true, force: true });
  await rm(dataRoot, { recursive: true, force: true });
});

describe("tool permissions", () => {
  test("PLAN mode contracts exclude mutating tools", () => {
    const plan = getToolContracts(Mode.PLAN);
    const build = getToolContracts(Mode.BUILD);

    expect("readFile" in plan).toBe(true);
    expect("inspectProject" in plan).toBe(true);
    expect("findSymbols" in plan).toBe(true);
    expect("goToDefinition" in plan).toBe(true);
    expect("findReferences" in plan).toBe(true);
    expect("writeFile" in plan).toBe(false);
    expect("editFile" in plan).toBe(false);
    expect("createFile" in plan).toBe(false);
    expect("deleteFile" in plan).toBe(false);
    expect("moveFile" in plan).toBe(false);
    expect("bash" in plan).toBe(false);

    expect("writeFile" in build).toBe(true);
    expect("createFile" in build).toBe(true);
    expect("deleteFile" in build).toBe(true);
    expect("moveFile" in build).toBe(true);
    expect("bash" in build).toBe(true);
    expect("listChangeSets" in build).toBe(true);
    expect("pruneChangeSets" in build).toBe(true);
    expect("listChangeSets" in plan).toBe(false);
    expect("pruneChangeSets" in plan).toBe(false);
  });

  test("PLAN mode rejects mutating tool execution", async () => {
    await expect(
      executeLocalTool(
        "writeFile",
        { path: "x.ts", content: "nope" },
        toolOpts({ mode: Mode.PLAN }),
      ),
    ).rejects.toThrow(/PLAN mode/);

    expect(isToolAllowedInMode("grep", Mode.PLAN)).toBe(true);
    expect(isToolAllowedInMode("bash", Mode.PLAN)).toBe(false);
    expect(isToolAllowedInMode("restoreChanges", Mode.PLAN)).toBe(false);
  });
});

describe("path safety", () => {
  test("rejects path traversal", async () => {
    await expect(
      executeLocalTool(
        "readFile",
        { path: "../outside.txt" },
        toolOpts(),
      ),
    ).rejects.toThrow(/outside the project directory/);
  });
});

describe("readFile", () => {
  test("supports line ranges and contentHash", async () => {
    const result = (await executeLocalTool(
      "readFile",
      { path: "sample.ts", offset: 2, limit: 40 },
      toolOpts(),
    )) as {
      content: string;
      contentHash: string;
      totalLines: number;
    };

    expect(result.content).toContain("export const b = 2;");
    expect(result.content).toContain("export const c = 3;");
    expect(result.totalLines).toBe(3);
    expect(result.contentHash).toBe(
      contentHash(
        ["export const a = 1;", "export const b = 2;", "export const c = 3;"].join(
          "\n",
        ),
      ),
    );
  });

  test("expands tiny limits instead of returning a single line", async () => {
    const result = (await executeLocalTool(
      "readFile",
      { path: "sample.ts", offset: 1, limit: 1 },
      toolOpts(),
    )) as {
      content: string;
      notice?: string;
      limit: number;
    };

    expect(result.content).toContain("export const a = 1;");
    expect(result.content).toContain("export const c = 3;");
    expect(result.limit).toBeGreaterThan(1);
    expect(result.notice).toMatch(/Expanded tiny limit/i);
  });

  test("blocks continuous tiny paging of the same file", async () => {
    await executeLocalTool(
      "readFile",
      { path: "sample.ts", offset: 1, limit: 1 },
      toolOpts(),
    );
    await executeLocalTool(
      "readFile",
      { path: "sample.ts", offset: 2, limit: 1 },
      toolOpts(),
    );
    await expect(
      executeLocalTool(
        "readFile",
        { path: "sample.ts", offset: 3, limit: 1 },
        toolOpts(),
      ),
    ).rejects.toThrow(/line-by-line/i);
  });
});

describe("editFile", () => {
  test("applies exact unique match", async () => {
    const result = (await executeLocalTool(
      "editFile",
      {
        path: "sample.ts",
        oldString: "export const b = 2;",
        newString: "export const b = 42;",
      },
      toolOpts(),
    )) as {
      success: boolean;
      replacements: number;
      diffSummary: { additions: number; deletions: number };
    };

    expect(result.success).toBe(true);
    expect(result.replacements).toBe(1);
    expect(result.diffSummary.additions + result.diffSummary.deletions).toBeGreaterThan(0);

    const updated = await readFile(join(fixtureRoot, "sample.ts"), "utf-8");
    expect(updated).toContain("export const b = 42;");
    expect(updated).toContain("export const a = 1;");
  });

  test("rejects ambiguous matches", async () => {
    await writeFile(
      join(fixtureRoot, "dup.ts"),
      "foo\nfoo\n",
      "utf-8",
    );

    await expect(
      executeLocalTool(
        "editFile",
        { path: "dup.ts", oldString: "foo", newString: "bar" },
        toolOpts(),
      ),
    ).rejects.toThrow(/ambiguous/);
  });

  test("replaceAll replaces every occurrence", async () => {
    await writeFile(join(fixtureRoot, "dup.ts"), "foo\nfoo\n", "utf-8");

    const result = (await executeLocalTool(
      "editFile",
      {
        path: "dup.ts",
        oldString: "foo",
        newString: "bar",
        replaceAll: true,
      },
      toolOpts(),
    )) as { replacements: number };

    expect(result.replacements).toBe(2);
    expect(await readFile(join(fixtureRoot, "dup.ts"), "utf-8")).toBe("bar\nbar\n");
  });

  test("detects stale expectedHash", async () => {
    await expect(
      executeLocalTool(
        "editFile",
        {
          path: "sample.ts",
          oldString: "export const a = 1;",
          newString: "export const a = 9;",
          expectedHash: "deadbeef",
        },
        toolOpts(),
      ),
    ).rejects.toThrow(/Stale file content/);
  });
});

describe("writeFile / deleteFile / moveFile", () => {
  test("creates, moves, and deletes files", async () => {
    const created = (await executeLocalTool(
      "writeFile",
      { path: "nested/new.ts", content: "export const n = 1;\n" },
      toolOpts(),
    )) as { created: boolean; path: string; changeSetId: string };

    expect(created.created).toBe(true);
    expect(await readFile(join(fixtureRoot, "nested", "new.ts"), "utf-8")).toContain(
      "export const n = 1;",
    );

    const moved = (await executeLocalTool(
      "moveFile",
      { from: "nested/new.ts", to: "nested/renamed.ts" },
      toolOpts(),
    )) as { success: boolean; to: string };

    expect(moved.success).toBe(true);
    expect(moved.to.replaceAll("\\", "/")).toBe("nested/renamed.ts");

    const deleted = (await executeLocalTool(
      "deleteFile",
      { path: "nested/renamed.ts" },
      toolOpts(),
    )) as { deleted: boolean };

    expect(deleted.deleted).toBe(true);

    const changeSet = (await executeLocalTool(
      "getChangeSet",
      { changeSetId: created.changeSetId },
      toolOpts(),
    )) as { found: boolean; changeSet: { totals: { creates: number; deletes: number } } };

    expect(changeSet.found).toBe(true);
    expect(changeSet.changeSet.totals.creates).toBeGreaterThan(0);
  });

  test("moveFile refuses overwrite without flag", async () => {
    await writeFile(join(fixtureRoot, "a.ts"), "a\n", "utf-8");
    await writeFile(join(fixtureRoot, "b.ts"), "b\n", "utf-8");

    await expect(
      executeLocalTool(
        "moveFile",
        { from: "a.ts", to: "b.ts" },
        toolOpts(),
      ),
    ).rejects.toThrow(/already exists/);
  });
});

describe("change journal tools", () => {
  test("getDiff and restoreChanges work without Git", async () => {
    await executeLocalTool(
      "editFile",
      {
        path: "sample.ts",
        oldString: "export const a = 1;",
        newString: "export const a = 7;",
      },
      toolOpts(),
    );

    const listed = (await executeLocalTool(
      "listChangeSets",
      {},
      toolOpts(),
    )) as {
      found: boolean;
      changeSets: Array<{ id: string; appliedCount: number }>;
    };
    expect(listed.found).toBe(true);
    expect(listed.changeSets.length).toBeGreaterThan(0);
    expect(listed.changeSets[0]!.appliedCount).toBeGreaterThan(0);

    const diff = (await executeLocalTool(
      "getDiff",
      { path: "sample.ts" },
      toolOpts(),
    )) as { found: boolean; diffSummary: { preview: string } };

    expect(diff.found).toBe(true);
    expect(diff.diffSummary.preview.length).toBeGreaterThan(0);

    const restored = (await executeLocalTool(
      "restoreChanges",
      { path: "sample.ts" },
      toolOpts(),
    )) as { restored: Array<{ path: string }>; conflicts: unknown[] };

    expect(restored.restored.some((r) => r.path === "sample.ts")).toBe(true);
    expect(await readFile(join(fixtureRoot, "sample.ts"), "utf-8")).toContain(
      "export const a = 1;",
    );
  });
});

describe("search intelligence", () => {
  test("glob and grep skip ignored directories", async () => {
    const globResult = (await executeLocalTool(
      "glob",
      { pattern: "**/*" },
      toolOpts(),
    )) as { files: string[] };

    expect(globResult.files.some((f) => f.includes("node_modules"))).toBe(false);
    expect(globResult.files.some((f) => f.includes("dist"))).toBe(false);
    expect(globResult.files.some((f) => f.replaceAll("\\", "/").endsWith("src/main.ts"))).toBe(
      true,
    );

    const grepResult = (await executeLocalTool(
      "grep",
      { pattern: "console\\.log" },
      toolOpts(),
    )) as { matches: Array<{ file: string; line: number }> };

    expect(grepResult.matches.length).toBeGreaterThan(0);
    expect(grepResult.matches[0]?.line).toBe(1);
    expect(grepResult.matches[0]?.file.replaceAll("\\", "/")).toBe("src/main.ts");
  });
});

describe("bash", () => {
  test("runs commands with timeout and output bounds", async () => {
    const command =
      process.platform === "win32" ? "echo hello-kloud" : "echo hello-kloud";

    const result = (await executeLocalTool(
      "bash",
      { command, timeout: 5_000 },
      toolOpts(),
    )) as {
      stdout: string;
      exitCode: number | null;
      timedOut: boolean;
      cancelled: boolean;
    };

    expect(result.timedOut).toBe(false);
    expect(result.cancelled).toBe(false);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("hello-kloud");
  });

  test("supports cancellation via AbortSignal", async () => {
    const controller = new AbortController();
    const command =
      process.platform === "win32"
        ? "ping -n 5 127.0.0.1 >NUL"
        : "sleep 5";

    const pending = executeLocalTool(
      "bash",
      { command, timeout: 30_000 },
      toolOpts({ signal: controller.signal }),
    );

    setTimeout(() => controller.abort(), 200);

    const result = (await pending) as {
      cancelled: boolean;
      timedOut: boolean;
    };

    expect(result.cancelled || result.timedOut).toBe(true);
  });
});

describe("concurrent edits", () => {
  test("serializes writes to the same file", async () => {
    await writeFile(join(fixtureRoot, "counter.ts"), "value=0\n", "utf-8");

    const edits = Array.from({ length: 5 }, (_, i) =>
      executeLocalTool(
        "editFile",
        {
          path: "counter.ts",
          oldString: `value=${i}`,
          newString: `value=${i + 1}`,
        },
        toolOpts(),
      ),
    );

    await Promise.all(edits);
    const final = await readFile(join(fixtureRoot, "counter.ts"), "utf-8");
    expect(final).toBe("value=5\n");
  });
});
