import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Mode } from "@kloud-code/shared";

import { closeChangeDb, openChangeDbForTests } from "./db";
import {
  detectFormatter,
  formatAfterMutation,
  formatProjectPaths,
  setFormatShellRunnerForTests,
} from "./format";
import { beginTurnChangeSet, getChangeSet } from "./journal";
import { executeLocalTool } from "../tools";

let projectRoot: string;
let dataRoot: string;

beforeEach(async () => {
  projectRoot = await mkdtemp(join(tmpdir(), "kloud-fmt-proj-"));
  dataRoot = await mkdtemp(join(tmpdir(), "kloud-fmt-data-"));
  await openChangeDbForTests(dataRoot);
  setFormatShellRunnerForTests(null);
});

afterEach(async () => {
  setFormatShellRunnerForTests(null);
  closeChangeDb();
  await rm(projectRoot, { recursive: true, force: true });
  await rm(dataRoot, { recursive: true, force: true });
});

describe("detectFormatter", () => {
  test("returns null without config", async () => {
    await writeFile(
      join(projectRoot, "package.json"),
      JSON.stringify({ name: "x" }),
      "utf-8",
    );
    expect(await detectFormatter(projectRoot)).toBeNull();
  });

  test("detects biome.json", async () => {
    await writeFile(join(projectRoot, "biome.json"), "{}", "utf-8");
    expect(await detectFormatter(projectRoot)).toBe("biome");
  });

  test("detects .prettierrc", async () => {
    await writeFile(join(projectRoot, ".prettierrc"), "{}", "utf-8");
    expect(await detectFormatter(projectRoot)).toBe("prettier");
  });

  test("detects prettier dependency", async () => {
    await writeFile(
      join(projectRoot, "package.json"),
      JSON.stringify({
        name: "x",
        devDependencies: { prettier: "^3.0.0" },
      }),
      "utf-8",
    );
    expect(await detectFormatter(projectRoot)).toBe("prettier");
  });
});

describe("formatProjectPaths / formatAfterMutation", () => {
  test("skips when no formatter", async () => {
    await writeFile(join(projectRoot, "a.ts"), "export const a=1\n", "utf-8");
    const result = await formatProjectPaths({
      cwd: projectRoot,
      paths: ["a.ts"],
    });
    expect(result.skipped).toBe(true);
    expect(result.ok).toBe(true);
  });

  test("journals formatter changes after mutation", async () => {
    await writeFile(join(projectRoot, ".prettierrc"), "{}", "utf-8");
    const original = "export const a=1\n";
    const pretty = "export const a = 1;\n";
    await writeFile(join(projectRoot, "a.ts"), original, "utf-8");

    setFormatShellRunnerForTests(async () => {
      await writeFile(join(projectRoot, "a.ts"), pretty, "utf-8");
      return {
        stdout: "",
        stderr: "",
        exitCode: 0,
        timedOut: false,
        cancelled: false,
        shell: "test",
      };
    });

    const ctx = {
      cwd: projectRoot,
      sessionId: "fmt-sess",
      dataRoot,
    };
    const { changeSetId } = await beginTurnChangeSet(ctx);

    const result = await formatAfterMutation({
      ctx,
      changeSetId,
      absolutePath: join(projectRoot, "a.ts"),
      relativePath: "a.ts",
      content: original,
    });

    expect(result.formatted).toBe(true);
    expect(result.formatter).toBe("prettier");
    expect(result.content).toBe(pretty);
    expect(await readFile(join(projectRoot, "a.ts"), "utf-8")).toBe(pretty);

    const summary = await getChangeSet(ctx, changeSetId);
    expect(summary?.operations.length).toBe(1);
    expect(summary?.operations[0]?.operationType).toBe("modify");
  });

  test("editFile auto-formats when prettier configured", async () => {
    await writeFile(join(projectRoot, ".prettierrc"), "{}", "utf-8");
    await writeFile(join(projectRoot, "a.ts"), "export const a=1\n", "utf-8");

    setFormatShellRunnerForTests(async () => {
      
      await writeFile(
        join(projectRoot, "a.ts"),
        "export const a = 2;\n",
        "utf-8",
      );
      return {
        stdout: "a.ts",
        stderr: "",
        exitCode: 0,
        timedOut: false,
        cancelled: false,
        shell: "test",
      };
    });

    const out = (await executeLocalTool(
      "editFile",
      {
        path: "a.ts",
        oldString: "a=1",
        newString: "a=2",
      },
      {
        mode: Mode.BUILD,
        cwd: projectRoot,
        sessionId: "fmt-edit",
        dataRoot,
      },
    )) as {
      success: boolean;
      formatted: boolean;
      formatter: string | null;
      contentHash: string;
    };

    expect(out.success).toBe(true);
    expect(out.formatted).toBe(true);
    expect(out.formatter).toBe("prettier");
    expect(await readFile(join(projectRoot, "a.ts"), "utf-8")).toBe(
      "export const a = 2;\n",
    );
  });

  test("formatter failure does not fail the mutation", async () => {
    await writeFile(join(projectRoot, ".prettierrc"), "{}", "utf-8");
    await writeFile(
      join(projectRoot, "a.ts"),
      "export const a = 1;\n",
      "utf-8",
    );

    setFormatShellRunnerForTests(async () => ({
      stdout: "",
      stderr: "boom",
      exitCode: 2,
      timedOut: false,
      cancelled: false,
      shell: "test",
    }));

    const out = (await executeLocalTool(
      "editFile",
      {
        path: "a.ts",
        oldString: "a = 1",
        newString: "a = 3",
      },
      {
        mode: Mode.BUILD,
        cwd: projectRoot,
        sessionId: "fmt-fail",
        dataRoot,
      },
    )) as { success: boolean; formatted: boolean };

    expect(out.success).toBe(true);
    expect(out.formatted).toBe(false);
    expect(await readFile(join(projectRoot, "a.ts"), "utf-8")).toContain(
      "a = 3",
    );
  });
});
