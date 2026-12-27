import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Mode } from "@kloud-code/shared";

import { executeLocalTool } from "../tools";
import {
  getChangeEventLog,
  resetChangeEventBusForTests,
} from "./events";
import {
  compactFailureLines,
  runProjectVerification,
  selectChecksForProfile,
  selectDefaultChecks,
  type VerifyCheckResult,
} from "./verify";

describe("verifyProject", () => {
  let fixtureRoot: string;

  beforeEach(async () => {
    fixtureRoot = await mkdtemp(join(tmpdir(), "kloud-verify-"));
    resetChangeEventBusForTests();
  });

  afterEach(async () => {
    resetChangeEventBusForTests();
    await rm(fixtureRoot, { recursive: true, force: true });
  });

  test("selects typecheck script when present", async () => {
    await writeFile(
      join(fixtureRoot, "package.json"),
      JSON.stringify({
        scripts: { typecheck: "tsc -p tsconfig.json --noEmit", test: "echo test" },
      }),
      "utf-8",
    );

    expect(await selectDefaultChecks(fixtureRoot)).toEqual(["typecheck"]);
  });

  test("profile selection maps correctly with partial scripts", async () => {
    await writeFile(
      join(fixtureRoot, "package.json"),
      JSON.stringify({
        scripts: {
          test: "echo test",
          lint: "echo lint",
          build: "echo build",
        },
      }),
      "utf-8",
    );

    expect(await selectChecksForProfile(fixtureRoot, "quick")).toEqual(["test"]);
    expect(await selectChecksForProfile(fixtureRoot, "standard")).toEqual([
      "test",
    ]);
    expect(await selectChecksForProfile(fixtureRoot, "full")).toEqual([
      "test",
      "lint",
      "build",
    ]);
  });

  test("failFast skips later checks after failure", async () => {
    await writeFile(
      join(fixtureRoot, "package.json"),
      JSON.stringify({
        scripts: {
          typecheck:
            process.platform === "win32" ? "exit 1" : "false",
          test: "echo should-not-run",
        },
      }),
      "utf-8",
    );

    const result = await runProjectVerification({
      cwd: fixtureRoot,
      profile: "standard",
      failFast: true,
      timeout: 15_000,
    });

    expect(result.stoppedEarly).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.checks).toHaveLength(1);
    expect(result.checks[0]?.name).toBe("typecheck");
    expect(result.compactFailures.length).toBeGreaterThan(0);
  });

  test("compactFailures extracts lines from failing checks", () => {
    const results: VerifyCheckResult[] = [
      {
        name: "typecheck",
        command: "bun run typecheck",
        exitCode: 1,
        timedOut: false,
        cancelled: false,
        stdout: "",
        stderr: "error TS2304: Cannot find name 'x'.\n  at a.ts:1",
      },
    ];
    const lines = compactFailureLines(results);
    expect(lines[0]).toContain("[typecheck]");
    expect(lines.some((l) => l.includes("TS2304"))).toBe(true);
  });

  test("runs available script via verifyProject tool and emits verification-start", async () => {
    await writeFile(
      join(fixtureRoot, "package.json"),
      JSON.stringify({
        scripts: {
          typecheck: "echo verified-ok",
        },
      }),
      "utf-8",
    );

    const result = (await executeLocalTool(
      "verifyProject",
      { profile: "quick", timeout: 15_000 },
      { mode: Mode.BUILD, cwd: fixtureRoot, sessionId: "verify-sess" },
    )) as {
      type: string;
      ok: boolean;
      profile: string;
      stoppedEarly: boolean;
      checks: Array<{ name: string; exitCode: number | null; stdout: string }>;
    };

    expect(result.type).toBe("verification-result");
    expect(result.profile).toBe("quick");
    expect(result.stoppedEarly).toBe(false);
    expect(result.checks).toHaveLength(1);
    expect(result.checks[0]?.name).toBe("typecheck");
    expect(result.ok).toBe(true);
    expect(result.checks[0]?.stdout).toContain("verified-ok");

    const types = getChangeEventLog().map((e) => e.type);
    expect(types).toContain("verification-start");
  });

  test("PLAN mode rejects verifyProject", async () => {
    await expect(
      executeLocalTool(
        "verifyProject",
        {},
        { mode: Mode.PLAN, cwd: fixtureRoot },
      ),
    ).rejects.toThrow(/PLAN mode/);
  });
});
