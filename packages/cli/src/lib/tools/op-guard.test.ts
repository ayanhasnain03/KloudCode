import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Mode } from "@kloud-code/shared";

import { closeChangeDb, openChangeDbForTests } from "../changes/db";
import { executeLocalTool } from "./index";
import {
  MAX_VERIFY_FAILURES_PER_TURN,
  recordVerifyOutcome,
  resetTurnGuards,
  shouldHaltAutoContinue,
} from "./op-guard";
import { assertShellAllowed, findDangerousShellPattern } from "./shell-guard";

const sessionId = "guard-sess";

afterEach(async () => {
  resetTurnGuards(sessionId);
  closeChangeDb();
});

describe("duplicate mutate guard", () => {
  test("rejects consecutive identical editFile; allows after intervening edit", async () => {
    const root = await mkdtemp(join(tmpdir(), "kloud-op-"));
    const dataRoot = await mkdtemp(join(tmpdir(), "kloud-op-data-"));
    await openChangeDbForTests(dataRoot);
    await writeFile(join(root, "a.ts"), "export const a = 1;\n", "utf-8");

    const opts = {
      mode: Mode.BUILD,
      cwd: root,
      sessionId,
      dataRoot,
    };

    await executeLocalTool(
      "editFile",
      {
        path: "a.ts",
        oldString: "export const a = 1;",
        newString: "export const a = 2;",
      },
      opts,
    );

    await expect(
      executeLocalTool(
        "editFile",
        {
          path: "a.ts",
          oldString: "export const a = 1;",
          newString: "export const a = 2;",
        },
        opts,
      ),
    ).rejects.toThrow(/Duplicate mutating tool call/);

    await executeLocalTool(
      "editFile",
      {
        path: "a.ts",
        oldString: "export const a = 2;",
        newString: "export const a = 3;",
      },
      opts,
    );

    
    
    await executeLocalTool(
      "writeFile",
      { path: "b.ts", content: "export const b = 1;\n" },
      opts,
    );
    await executeLocalTool(
      "writeFile",
      { path: "c.ts", content: "export const c = 1;\n" },
      opts,
    );

    closeChangeDb();
    await rm(root, { recursive: true, force: true });
    await rm(dataRoot, { recursive: true, force: true });
  });
});

describe("destructive bash guard", () => {
  test("blocks dangerous commands without allowDangerous", () => {
    expect(findDangerousShellPattern("git reset --hard HEAD")).toBeTruthy();
    expect(() =>
      assertShellAllowed({ command: "git clean -fd" }),
    ).toThrow(/Blocked dangerous/);
  });

  test("allows dangerous commands with allowDangerous", async () => {
    expect(() =>
      assertShellAllowed({
        command: "git reset --hard HEAD",
        allowDangerous: true,
      }),
    ).not.toThrow();

    const root = await mkdtemp(join(tmpdir(), "kloud-bash-"));
    const result = (await executeLocalTool(
      "bash",
      {
        command: "echo safe",
        allowDangerous: false,
      },
      { mode: Mode.BUILD, cwd: root, sessionId },
    )) as { exitCode: number | null; stdout: string };

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("safe");

    await expect(
      executeLocalTool(
        "bash",
        { command: "git push --force origin main" },
        { mode: Mode.BUILD, cwd: root, sessionId: sessionId + "-2" },
      ),
    ).rejects.toThrow(/User denied dangerous/);

    await rm(root, { recursive: true, force: true });
  });
});

describe("verify failure budget", () => {
  test("halts after MAX_VERIFY_FAILURES_PER_TURN failures", () => {
    resetTurnGuards(sessionId);
    for (let i = 0; i < MAX_VERIFY_FAILURES_PER_TURN - 1; i++) {
      const r = recordVerifyOutcome({ sessionId, ok: false });
      expect(r.haltAutoContinue).toBe(false);
    }
    const last = recordVerifyOutcome({ sessionId, ok: false });
    expect(last.haltAutoContinue).toBe(true);
    expect(shouldHaltAutoContinue(sessionId)).toBe(true);

    recordVerifyOutcome({ sessionId, ok: true });
    
    
    expect(shouldHaltAutoContinue(sessionId)).toBe(true);

    resetTurnGuards(sessionId);
    expect(shouldHaltAutoContinue(sessionId)).toBe(false);
  });
});
