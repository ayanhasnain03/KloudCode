import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  clearCrashMarker,
  listCrashMarkers,
  writeCrashMarker,
} from "./crash-markers";
import { closeChangeDb, openChangeDb, openChangeDbForTests } from "./db";
import { lineDiff } from "./diff";
import {
  getChangeTurnState,
  hydrateChangeTurn,
  resetChangeTurn,
} from "./events";
import {
  beginTurnChangeSet,
  getChangeSet,
  getFileDiff,
  getLatestChangeSetForHydration,
  getOrCreateOpenChangeSet,
  listChangeSets,
  recordMutation,
  restoreChanges,
} from "./journal";
import { atomicWriteFile } from "./atomic-write";

let projectRoot: string;
let dataRoot: string;

beforeEach(async () => {
  projectRoot = await mkdtemp(join(tmpdir(), "kloud-proj-"));
  dataRoot = await mkdtemp(join(tmpdir(), "kloud-data-"));
  await openChangeDbForTests(dataRoot);
  await writeFile(join(projectRoot, "a.ts"), "export const a = 1;\n", "utf-8");
});

afterEach(async () => {
  closeChangeDb();
  await rm(projectRoot, { recursive: true, force: true });
  await rm(dataRoot, { recursive: true, force: true });
});

describe("lineDiff", () => {
  test("counts additions and deletions", () => {
    const diff = lineDiff("a\nb\n", "a\nc\n");
    expect(diff.deletions).toBe(1);
    expect(diff.additions).toBe(1);
    expect(diff.hunks.some((h) => h.type === "remove" && h.text === "b")).toBe(
      true,
    );
    expect(diff.hunks.some((h) => h.type === "add" && h.text === "c")).toBe(true);
  });
});

describe("change journal", () => {
  test("snapshots once and restores modify in a non-git project", async () => {
    const ctx = {
      cwd: projectRoot,
      sessionId: "sess-1",
      dataRoot,
    };

    const { changeSetId } = await getOrCreateOpenChangeSet(ctx);
    const before = await readFile(join(projectRoot, "a.ts"), "utf-8");
    const after = "export const a = 2;\n";

    await recordMutation({
      ctx,
      changeSetId,
      path: "a.ts",
      operationType: "modify",
      beforeContent: before,
      afterContent: after,
      apply: async () => {
        await atomicWriteFile(join(projectRoot, "a.ts"), after);
      },
    });

    
    const after2 = "export const a = 3;\n";
    await recordMutation({
      ctx,
      changeSetId,
      path: "a.ts",
      operationType: "modify",
      beforeContent: after,
      afterContent: after2,
      apply: async () => {
        await atomicWriteFile(join(projectRoot, "a.ts"), after2);
      },
    });

    const summary = await getChangeSet(ctx, changeSetId);
    expect(summary?.operations.length).toBe(2);
    expect(summary?.operations[0]?.snapshotRef).toBe(
      summary?.operations[1]?.snapshotRef,
    );

    const diff = await getFileDiff(ctx, "a.ts", changeSetId);
    expect(diff?.additions).toBeGreaterThan(0);

    const restore = await restoreChanges(ctx, { changeSetId, path: "a.ts" });
    expect(restore.restored.length).toBeGreaterThan(0);
    expect(await readFile(join(projectRoot, "a.ts"), "utf-8")).toBe(before);
  });

  test("refuses restore when file changed externally", async () => {
    const ctx = {
      cwd: projectRoot,
      sessionId: "sess-2",
      dataRoot,
    };
    const { changeSetId } = await getOrCreateOpenChangeSet(ctx);
    const before = await readFile(join(projectRoot, "a.ts"), "utf-8");
    const after = "export const a = 9;\n";

    await recordMutation({
      ctx,
      changeSetId,
      path: "a.ts",
      operationType: "modify",
      beforeContent: before,
      afterContent: after,
      apply: async () => {
        await atomicWriteFile(join(projectRoot, "a.ts"), after);
      },
    });

    await writeFile(join(projectRoot, "a.ts"), "export const a = 99;\n", "utf-8");

    const restore = await restoreChanges(ctx, { changeSetId, path: "a.ts" });
    expect(restore.conflicts.length).toBeGreaterThan(0);
    expect(await readFile(join(projectRoot, "a.ts"), "utf-8")).toBe(
      "export const a = 99;\n",
    );
  });

  test("restores deleted files from snapshot", async () => {
    const ctx = {
      cwd: projectRoot,
      sessionId: "sess-3",
      dataRoot,
    };
    const { changeSetId } = await getOrCreateOpenChangeSet(ctx);
    const before = await readFile(join(projectRoot, "a.ts"), "utf-8");

    await recordMutation({
      ctx,
      changeSetId,
      path: "a.ts",
      operationType: "delete",
      beforeContent: before,
      afterContent: null,
      apply: async () => {
        await rm(join(projectRoot, "a.ts"), { force: false });
      },
    });

    const restore = await restoreChanges(ctx, { changeSetId });
    expect(restore.restored.some((r) => r.path === "a.ts")).toBe(true);
    expect(await readFile(join(projectRoot, "a.ts"), "utf-8")).toBe(before);
  });

  test("beginTurnChangeSet opens a fresh set and recovers pending ops", async () => {
    const ctx = {
      cwd: projectRoot,
      sessionId: "sess-turn",
      dataRoot,
    };

    const first = await beginTurnChangeSet(ctx);
    const second = await beginTurnChangeSet(ctx);
    expect(first.changeSetId).not.toBe(second.changeSetId);

    const { db } = await openChangeDb(dataRoot);
    db.query(
      `INSERT INTO operations
        (id, change_set_id, seq, path, related_path, operation_type,
         original_hash, expected_hash, snapshot_ref, status, error, created_at)
       VALUES (?, ?, 1, 'x.ts', NULL, 'modify', NULL, NULL, NULL, 'pending', NULL, ?)`,
    ).run("op-pending", second.changeSetId, Date.now());

    const third = await beginTurnChangeSet(ctx);
    expect(third.recoveredPending).toBe(1);
    expect(third.changeSetId).not.toBe(second.changeSetId);

    const pending = db
      .query(`SELECT status FROM operations WHERE id = ?`)
      .get("op-pending") as { status: string };
    expect(pending.status).toBe("failed");
  });

  test("listChangeSets and hydration resume journaled files", async () => {
    const ctx = {
      cwd: projectRoot,
      sessionId: "sess-resume",
      dataRoot,
    };

    const { changeSetId } = await beginTurnChangeSet(ctx);
    const content = "export const resume = 1;\n";
    await recordMutation({
      ctx,
      changeSetId,
      path: "resume.ts",
      operationType: "create",
      beforeContent: null,
      afterContent: content,
      apply: async () => {
        await atomicWriteFile(join(projectRoot, "resume.ts"), content);
      },
    });

    const listed = await listChangeSets(ctx, { limit: 5 });
    expect(listed.length).toBeGreaterThan(0);
    expect(listed[0]!.id).toBe(changeSetId);
    expect(listed[0]!.appliedCount).toBeGreaterThan(0);

    await writeCrashMarker(
      {
        operationId: "crash-op-1",
        changeSetId,
        sessionId: ctx.sessionId,
        path: "resume.ts",
        operationType: "modify",
        startedAt: Date.now(),
      },
      dataRoot,
    );
    expect(
      (await listCrashMarkers(dataRoot)).some((m) => m.operationId === "crash-op-1"),
    ).toBe(true);

    resetChangeTurn({ sessionId: ctx.sessionId, changeSetId: null });
    const hydrated = await getLatestChangeSetForHydration(ctx);
    expect(hydrated).not.toBeNull();
    expect(hydrated!.files.some((f) => f.path === "resume.ts")).toBe(true);

    hydrateChangeTurn({
      sessionId: ctx.sessionId,
      changeSetId: hydrated!.changeSetId,
      files: hydrated!.files,
    });
    expect(getChangeTurnState().files.has("resume.ts")).toBe(true);

    
    expect(
      (await listCrashMarkers(dataRoot)).some((m) => m.operationId === "crash-op-1"),
    ).toBe(false);

    await clearCrashMarker("crash-op-1", dataRoot);
  });

  test("restores created files by removing them", async () => {
    const ctx = {
      cwd: projectRoot,
      sessionId: "sess-4",
      dataRoot,
    };
    const { changeSetId } = await getOrCreateOpenChangeSet(ctx);
    const content = "export const b = 1;\n";

    await recordMutation({
      ctx,
      changeSetId,
      path: "b.ts",
      operationType: "create",
      beforeContent: null,
      afterContent: content,
      apply: async () => {
        await atomicWriteFile(join(projectRoot, "b.ts"), content);
      },
    });

    expect(await readFile(join(projectRoot, "b.ts"), "utf-8")).toBe(content);

    const restore = await restoreChanges(ctx, { changeSetId, path: "b.ts" });
    expect(restore.restored.some((r) => r.path === "b.ts")).toBe(true);
    await expect(readFile(join(projectRoot, "b.ts"), "utf-8")).rejects.toThrow();
  });
});
