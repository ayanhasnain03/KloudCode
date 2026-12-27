import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Mode } from "@kloud-code/shared";

import { atomicWriteFile } from "./atomic-write";
import { closeChangeDb, openChangeDb, openChangeDbForTests } from "./db";
import {
  getChangeTurnState,
  hydrateChangeTurn,
  resetChangeEventBusForTests,
  resetChangeTurn,
} from "./events";
import { pruneChangeJournal } from "./gc";
import {
  beginTurnChangeSet,
  getOrCreateOpenChangeSet,
  listChangeSets,
  recordMutation,
} from "./journal";
import { getKloudDataPaths } from "./paths";
import { executeLocalTool } from "../tools";

let projectRoot: string;
let dataRoot: string;

beforeEach(async () => {
  projectRoot = await mkdtemp(join(tmpdir(), "kloud-gc-proj-"));
  dataRoot = await mkdtemp(join(tmpdir(), "kloud-gc-data-"));
  await openChangeDbForTests(dataRoot);
  resetChangeEventBusForTests();
  resetChangeTurn({ sessionId: "gc-sess", changeSetId: null });
  await writeFile(join(projectRoot, "a.ts"), "export const a = 1;\n", "utf-8");
});

afterEach(async () => {
  closeChangeDb();
  resetChangeEventBusForTests();
  await rm(projectRoot, { recursive: true, force: true });
  await rm(dataRoot, { recursive: true, force: true });
});

async function seedClosedSet(
  sessionId: string,
  fileName: string,
  content: string,
): Promise<string> {
  const ctx = { cwd: projectRoot, sessionId, dataRoot };
  const { changeSetId } = await beginTurnChangeSet(ctx);
  await recordMutation({
    ctx,
    changeSetId,
    path: fileName,
    operationType: "create",
    beforeContent: null,
    afterContent: content,
    apply: async () => {
      await atomicWriteFile(join(projectRoot, fileName), content);
    },
  });
  const { db } = await openChangeDb(dataRoot);
  db.query(
    `UPDATE change_sets SET status = 'closed', updated_at = ? WHERE id = ?`,
  ).run(Date.now(), changeSetId);
  return changeSetId;
}

describe("pruneChangeJournal", () => {
  test("keeps newest N closed sets and removes orphan snapshots", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      ids.push(
        await seedClosedSet(
          "gc-sess",
          `f${i}.ts`,
          `export const f${i} = ${i};\n`,
        ),
      );
    }

    
    const paths = getKloudDataPaths(dataRoot);
    await writeFile(join(paths.snapshots, "orphan-ref.txt"), "orphan", "utf-8");
    await writeFile(join(paths.snapshots, "orphan-ref.meta"), "present", "utf-8");

    const result = await pruneChangeJournal({
      cwd: projectRoot,
      dataRoot,
      keepChangeSets: 2,
      maxAgeMs: Number.MAX_SAFE_INTEGER,
    });

    expect(result.removedChangeSets).toBe(3);
    expect(result.keptChangeSets).toBeGreaterThanOrEqual(2);
    expect(result.removedSnapshots).toBeGreaterThanOrEqual(1);
    expect(result.prunedIds).toEqual(
      expect.arrayContaining(ids.slice(0, 3)),
    );

    const listed = await listChangeSets(
      { cwd: projectRoot, sessionId: "gc-sess", dataRoot },
      { limit: 50 },
    );
    const closed = listed.filter((s) => s.status === "closed");
    expect(closed.length).toBeLessThanOrEqual(2);

    await expect(
      access(join(paths.snapshots, "orphan-ref.txt")),
    ).rejects.toThrow();
  });

  test("never prunes an open change set", async () => {
    const ctx = { cwd: projectRoot, sessionId: "gc-open", dataRoot };
    for (let i = 0; i < 3; i++) {
      await seedClosedSet("gc-open", `c${i}.ts`, `export const c${i} = ${i};\n`);
    }
    const { changeSetId: openId } = await getOrCreateOpenChangeSet(ctx);
    await recordMutation({
      ctx,
      changeSetId: openId,
      path: "open.ts",
      operationType: "create",
      beforeContent: null,
      afterContent: "export const open = 1;\n",
      apply: async () => {
        await atomicWriteFile(
          join(projectRoot, "open.ts"),
          "export const open = 1;\n",
        );
      },
    });

    const result = await pruneChangeJournal({
      cwd: projectRoot,
      dataRoot,
      keepChangeSets: 1,
      maxAgeMs: 0,
    });

    expect(result.prunedIds).not.toContain(openId);

    const { db } = await openChangeDb(dataRoot);
    const row = db
      .query(`SELECT status FROM change_sets WHERE id = ?`)
      .get(openId) as { status: string };
    expect(row.status).toBe("open");
  });

  test("protects the in-memory turn change set", async () => {
    const closedId = await seedClosedSet(
      "gc-turn",
      "old.ts",
      "export const old = 1;\n",
    );
    const protectedId = await seedClosedSet(
      "gc-turn",
      "keep.ts",
      "export const keep = 1;\n",
    );

    hydrateChangeTurn({
      sessionId: "gc-turn",
      changeSetId: protectedId,
      files: [],
    });
    expect(getChangeTurnState().changeSetId).toBe(protectedId);

    const result = await pruneChangeJournal({
      cwd: projectRoot,
      dataRoot,
      keepChangeSets: 1,
      maxAgeMs: 0,
    });

    expect(result.prunedIds).not.toContain(protectedId);
    
    
    void closedId;
  });
});

describe("pruneChangeSets tool", () => {
  test("PLAN mode rejects pruneChangeSets", async () => {
    await expect(
      executeLocalTool(
        "pruneChangeSets",
        { keepChangeSets: 5 },
        {
          mode: Mode.PLAN,
          cwd: projectRoot,
          sessionId: "gc-plan",
          dataRoot,
        },
      ),
    ).rejects.toThrow(/PLAN mode/);
  });

  test("BUILD mode prunes via tool", async () => {
    for (let i = 0; i < 4; i++) {
      await seedClosedSet(
        "gc-tool",
        `t${i}.ts`,
        `export const t${i} = ${i};\n`,
      );
    }

    const out = (await executeLocalTool(
      "pruneChangeSets",
      { keepChangeSets: 2, maxAgeMs: Number.MAX_SAFE_INTEGER },
      {
        mode: Mode.BUILD,
        cwd: projectRoot,
        sessionId: "gc-tool",
        dataRoot,
      },
    )) as {
      success: boolean;
      removedChangeSets: number;
      keptChangeSets: number;
    };

    expect(out.success).toBe(true);
    expect(out.removedChangeSets).toBeGreaterThanOrEqual(1);
  });
});
