import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Mode } from "@kloud-code/shared";

import { executeLocalTool } from "./index";

let fixtureRoot: string;

beforeEach(async () => {
  fixtureRoot = await mkdtemp(join(tmpdir(), "kloud-malformed-"));
  await writeFile(join(fixtureRoot, "a.ts"), "const x = 1;\n", "utf-8");
});

afterEach(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});

describe("malformed tool inputs", () => {
  test("rejects invalid schemas instead of fabricating results", async () => {
    await expect(
      executeLocalTool(
        "editFile",
        { path: "a.ts", oldString: 123, newString: "nope" },
        { mode: Mode.BUILD, cwd: fixtureRoot },
      ),
    ).rejects.toThrow();

    await expect(
      executeLocalTool(
        "grep",
        { pattern: "(unterminated" },
        { mode: Mode.BUILD, cwd: fixtureRoot },
      ),
    ).rejects.toThrow();

    await expect(
      executeLocalTool("unknownTool", {}, { mode: Mode.BUILD, cwd: fixtureRoot }),
    ).rejects.toThrow(/not available|Unknown|disallowed/i);
  });

  test("writeFile stale overwrite detection", async () => {
    await expect(
      executeLocalTool(
        "writeFile",
        {
          path: "a.ts",
          content: "replaced\n",
          expectedHash: "not-the-real-hash",
        },
        { mode: Mode.BUILD, cwd: fixtureRoot },
      ),
    ).rejects.toThrow(/Stale file content/);
  });
});
