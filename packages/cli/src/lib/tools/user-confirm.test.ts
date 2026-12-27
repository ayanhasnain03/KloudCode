import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Mode } from "@kloud-code/shared";

import { executeLocalTool } from "./index";
import {
  ensureShellAllowed,
  findDangerousShellPattern,
} from "./shell-guard";
import {
  registerUserConfirmHandler,
  requestUserConfirmation,
  resetUserConfirmForTests,
} from "./user-confirm";

afterEach(() => {
  resetUserConfirmForTests();
});

describe("user-confirm bridge", () => {
  test("denies when no handler is registered", async () => {
    await expect(
      requestUserConfirmation({
        title: "t",
        message: "m",
      }),
    ).resolves.toBe(false);
  });

  test("invokes handler and denies second in-flight request", async () => {
    let resolveFirst!: (v: boolean) => void;
    registerUserConfirmHandler(
      () =>
        new Promise<boolean>((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const first = requestUserConfirmation({ title: "a", message: "b" });
    const second = requestUserConfirmation({ title: "c", message: "d" });
    await expect(second).resolves.toBe(false);
    resolveFirst(true);
    await expect(first).resolves.toBe(true);
  });
});

describe("ensureShellAllowed + bash confirm", () => {
  test("safe commands never call confirm", async () => {
    let called = 0;
    registerUserConfirmHandler(async () => {
      called += 1;
      return true;
    });
    await ensureShellAllowed({ command: "echo hi" });
    expect(called).toBe(0);
    expect(findDangerousShellPattern("echo hi")).toBeNull();
  });

  test("dangerous bash with approving handler runs", async () => {
    registerUserConfirmHandler(async () => true);
    const root = await mkdtemp(join(tmpdir(), "kloud-confirm-"));

    
    
    await ensureShellAllowed({
      command: "git reset --hard HEAD",
    });

    const result = (await executeLocalTool(
      "bash",
      { command: "echo approved" },
      { mode: Mode.BUILD, cwd: root, sessionId: "confirm-ok" },
    )) as { exitCode: number | null; stdout: string };

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("approved");

    await rm(root, { recursive: true, force: true });
  });

  test("dangerous bash with denying handler throws", async () => {
    registerUserConfirmHandler(async () => false);
    const root = await mkdtemp(join(tmpdir(), "kloud-confirm-deny-"));

    await expect(
      executeLocalTool(
        "bash",
        { command: "git reset --hard HEAD" },
        { mode: Mode.BUILD, cwd: root, sessionId: "confirm-deny" },
      ),
    ).rejects.toThrow(/User denied dangerous/);

    await rm(root, { recursive: true, force: true });
  });

  test("allowDangerous skips confirm dialog", async () => {
    let called = 0;
    registerUserConfirmHandler(async () => {
      called += 1;
      return false;
    });

    await ensureShellAllowed({
      command: "git push --force origin main",
      allowDangerous: true,
    });
    expect(called).toBe(0);
  });

  test("headless (no handler) denies dangerous bash", async () => {
    const root = await mkdtemp(join(tmpdir(), "kloud-confirm-headless-"));
    await expect(
      executeLocalTool(
        "bash",
        { command: "git clean -fd" },
        { mode: Mode.BUILD, cwd: root, sessionId: "confirm-headless" },
      ),
    ).rejects.toThrow(/User denied dangerous/);
    await rm(root, { recursive: true, force: true });
  });

  test("PLAN mode rejects bash", async () => {
    registerUserConfirmHandler(async () => true);
    const root = await mkdtemp(join(tmpdir(), "kloud-confirm-plan-"));
    await expect(
      executeLocalTool(
        "bash",
        { command: "echo hi" },
        { mode: Mode.PLAN, cwd: root, sessionId: "confirm-plan" },
      ),
    ).rejects.toThrow(/PLAN mode/);
    await rm(root, { recursive: true, force: true });
  });
});
