import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { contentHash } from "../tools/hash";
import { atomicWriteFile } from "./atomic-write";
import {
  clearCrashMarker,
  listCrashMarkers,
  sweepCrashMarkers,
  writeCrashMarker,
} from "./crash-markers";
import { formatDiffHunks, lineDiff, type DiffSummary } from "./diff";
import { openChangeDb } from "./db";
import { projectKeyFromCwd, type KloudDataPaths } from "./paths";

export const MAX_SNAPSHOT_BYTES = 2_000_000;

export type OperationType =
  | "create"
  | "modify"
  | "delete"
  | "rename"
  | "move";

export type OperationStatus =
  | "pending"
  | "applied"
  | "failed"
  | "restored"
  | "conflict";

export type JournalOperation = {
  id: string;
  changeSetId: string;
  seq: number;
  path: string;
  relatedPath: string | null;
  operationType: OperationType;
  originalHash: string | null;
  expectedHash: string | null;
  snapshotRef: string | null;
  status: OperationStatus;
  error: string | null;
  createdAt: number;
};

export type ChangeSetSummary = {
  id: string;
  sessionId: string;
  status: string;
  createdAt: number;
  updatedAt: number;
  operations: JournalOperation[];
  totals: {
    creates: number;
    modifies: number;
    deletes: number;
    renames: number;
    applied: number;
    failed: number;
  };
};

type JournalContext = {
  dataRoot?: string;
  cwd: string;
  sessionId: string;
};

function now(): number {
  return Date.now();
}

async function ensureProject(
  ctx: JournalContext,
): Promise<{ projectId: string; paths: KloudDataPaths }> {
  const { db, paths } = await openChangeDb(ctx.dataRoot);
  const projectId = projectKeyFromCwd(ctx.cwd);
  db.query(
    `INSERT INTO projects (id, cwd, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET cwd = excluded.cwd`,
  ).run(projectId, ctx.cwd, now());
  return { projectId, paths };
}

export async function beginChangeSet(
  ctx: JournalContext,
): Promise<{ changeSetId: string }> {
  const { projectId } = await ensureProject(ctx);
  const { db } = await openChangeDb(ctx.dataRoot);
  const id = randomUUID();
  const ts = now();
  db.query(
    `INSERT INTO change_sets (id, project_id, session_id, status, created_at, updated_at)
     VALUES (?, ?, ?, 'open', ?, ?)`,
  ).run(id, projectId, ctx.sessionId, ts, ts);
  return { changeSetId: id };
}

export async function recoverStalePendingOps(
  ctx: JournalContext,
): Promise<{ recovered: number; markersCleared: number }> {
  const { projectId } = await ensureProject(ctx);
  const { db } = await openChangeDb(ctx.dataRoot);

  const pendingRows = db
    .query(
      `SELECT id FROM operations
       WHERE status = 'pending'
         AND change_set_id IN (
           SELECT id FROM change_sets WHERE project_id = ? AND session_id = ?
         )`,
    )
    .all(projectId, ctx.sessionId) as Array<{ id: string }>;

  const result = db
    .query(
      `UPDATE operations
       SET status = 'failed',
           error = COALESCE(error, 'Interrupted before completion (recovered on next turn)')
       WHERE status = 'pending'
         AND change_set_id IN (
           SELECT id FROM change_sets WHERE project_id = ? AND session_id = ?
         )`,
    )
    .run(projectId, ctx.sessionId);

  let markersCleared = 0;
  for (const row of pendingRows) {
    await clearCrashMarker(row.id, ctx.dataRoot);
    markersCleared += 1;
  }

  
  const markers = await listCrashMarkers(ctx.dataRoot);
  for (const marker of markers) {
    if (marker.sessionId === ctx.sessionId) {
      await clearCrashMarker(marker.operationId, ctx.dataRoot);
      markersCleared += 1;
    }
  }

  
  const swept = await sweepCrashMarkers({ dataRoot: ctx.dataRoot });

  return {
    recovered: Number(result.changes ?? 0),
    markersCleared: markersCleared + swept.cleared,
  };
}

export async function beginTurnChangeSet(
  ctx: JournalContext,
): Promise<{ changeSetId: string; recoveredPending: number }> {
  const { recovered } = await recoverStalePendingOps(ctx);
  const { projectId } = await ensureProject(ctx);
  const { db } = await openChangeDb(ctx.dataRoot);
  const ts = now();

  db.query(
    `UPDATE change_sets
     SET status = 'closed', updated_at = ?
     WHERE project_id = ? AND session_id = ? AND status = 'open'`,
  ).run(ts, projectId, ctx.sessionId);

  const { changeSetId } = await beginChangeSet(ctx);
  return { changeSetId, recoveredPending: recovered };
}

export type ListedChangeSet = {
  id: string;
  status: string;
  createdAt: number;
  updatedAt: number;
  operationCount: number;
  appliedCount: number;
};

export async function listChangeSets(
  ctx: JournalContext,
  options?: { limit?: number },
): Promise<ListedChangeSet[]> {
  const { projectId } = await ensureProject(ctx);
  const { db } = await openChangeDb(ctx.dataRoot);
  const limit = Math.min(Math.max(options?.limit ?? 20, 1), 100);

  const rows = db
    .query(
      `SELECT cs.id, cs.status, cs.created_at, cs.updated_at,
              COUNT(op.id) AS operation_count,
              SUM(CASE WHEN op.status = 'applied' THEN 1 ELSE 0 END) AS applied_count
       FROM change_sets cs
       LEFT JOIN operations op ON op.change_set_id = cs.id
       WHERE cs.project_id = ? AND cs.session_id = ?
       GROUP BY cs.id
       ORDER BY cs.updated_at DESC
       LIMIT ?`,
    )
    .all(projectId, ctx.sessionId, limit) as Array<{
    id: string;
    status: string;
    created_at: number;
    updated_at: number;
    operation_count: number;
    applied_count: number;
  }>;

  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    operationCount: Number(row.operation_count ?? 0),
    appliedCount: Number(row.applied_count ?? 0),
  }));
}

export async function getLatestChangeSetForHydration(
  ctx: JournalContext,
): Promise<{
  changeSetId: string;
  files: Array<{
    path: string;
    operation: string;
    additions: number;
    deletions: number;
  }>;
  recoveredPending: number;
} | null> {
  const { recovered } = await recoverStalePendingOps(ctx);
  const summary = await getChangeSet(ctx);
  if (!summary) return null;

  const applied = summary.operations.filter((op) => op.status === "applied");
  if (applied.length === 0) {
    return {
      changeSetId: summary.id,
      files: [],
      recoveredPending: recovered,
    };
  }

  const paths = new Set(applied.map((op) => op.path));
  const files: Array<{
    path: string;
    operation: string;
    additions: number;
    deletions: number;
  }> = [];

  for (const path of paths) {
    const diff = await getFileDiff(ctx, path, summary.id);
    if (!diff) continue;
    if (diff.status === "restored") continue;
    files.push({
      path: diff.path,
      operation: diff.operation,
      additions: diff.additions,
      deletions: diff.deletions,
    });
  }

  return {
    changeSetId: summary.id,
    files,
    recoveredPending: recovered,
  };
}

export async function getOrCreateOpenChangeSet(
  ctx: JournalContext,
): Promise<{ changeSetId: string }> {
  const { projectId } = await ensureProject(ctx);
  const { db } = await openChangeDb(ctx.dataRoot);

  const existing = db
    .query(
      `SELECT id FROM change_sets
       WHERE project_id = ? AND session_id = ? AND status = 'open'
       ORDER BY updated_at DESC LIMIT 1`,
    )
    .get(projectId, ctx.sessionId) as { id: string } | null;

  if (existing) {
    return { changeSetId: existing.id };
  }

  return beginChangeSet(ctx);
}

export async function resolveChangeSetId(
  ctx: JournalContext,
  changeSetId?: string,
): Promise<string> {
  if (changeSetId) return changeSetId;
  const open = await getOrCreateOpenChangeSet(ctx);
  return open.changeSetId;
}

async function writeSnapshot(
  paths: KloudDataPaths,
  content: string | null,
): Promise<string> {
  const ref = randomUUID();
  const filePath = join(paths.snapshots, `${ref}.txt`);
  if (content === null) {
    await writeFile(filePath, "", "utf-8");
    
    await writeFile(join(paths.snapshots, `${ref}.meta`), "missing", "utf-8");
  } else {
    const bytes = Buffer.byteLength(content, "utf-8");
    if (bytes > MAX_SNAPSHOT_BYTES) {
      throw new Error(
        `File too large to snapshot (${bytes} bytes; max ${MAX_SNAPSHOT_BYTES}). Mutation refused so recovery remains possible.`,
      );
    }
    await writeFile(filePath, content, "utf-8");
    await writeFile(join(paths.snapshots, `${ref}.meta`), "present", "utf-8");
  }
  return ref;
}

async function readSnapshot(
  paths: KloudDataPaths,
  ref: string,
): Promise<{ content: string | null }> {
  const metaPath = join(paths.snapshots, `${ref}.meta`);
  const filePath = join(paths.snapshots, `${ref}.txt`);
  try {
    const meta = await readFile(metaPath, "utf-8");
    if (meta.trim() === "missing") {
      return { content: null };
    }
    const content = await readFile(filePath, "utf-8");
    return { content };
  } catch {
    throw new Error(`Snapshot not found: ${ref}`);
  }
}

function nextSeq(db: Awaited<ReturnType<typeof openChangeDb>>["db"], changeSetId: string): number {
  const row = db
    .query(`SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM operations WHERE change_set_id = ?`)
    .get(changeSetId) as { maxSeq: number };
  return (row?.maxSeq ?? 0) + 1;
}

function findReusableSnapshot(
  db: Awaited<ReturnType<typeof openChangeDb>>["db"],
  changeSetId: string,
  path: string,
): { snapshotRef: string; originalHash: string | null } | null {
  const row = db
    .query(
      `SELECT snapshot_ref, original_hash FROM operations
       WHERE change_set_id = ? AND path = ? AND snapshot_ref IS NOT NULL
       ORDER BY seq ASC LIMIT 1`,
    )
    .get(changeSetId, path) as
    | { snapshot_ref: string; original_hash: string | null }
    | null;

  if (!row) return null;
  return { snapshotRef: row.snapshot_ref, originalHash: row.original_hash };
}

export type RecordMutationInput = {
  ctx: JournalContext;
  changeSetId: string;
  path: string;
  relatedPath?: string;
  operationType: OperationType;
  
  beforeContent: string | null;
  
  afterContent: string | null;
  apply: () => Promise<void>;
};

export type RecordMutationResult = {
  operationId: string;
  changeSetId: string;
  diffSummary: DiffSummary;
  contentHash: string | null;
};

export async function recordMutation(
  input: RecordMutationInput,
): Promise<RecordMutationResult> {
  const { db, paths } = await openChangeDb(input.ctx.dataRoot);
  const opId = randomUUID();
  const seq = nextSeq(db, input.changeSetId);
  const ts = now();

  const originalHash =
    input.beforeContent === null ? null : contentHash(input.beforeContent);

  let snapshotRef: string | null = null;
  const reusable = findReusableSnapshot(db, input.changeSetId, input.path);
  if (reusable) {
    snapshotRef = reusable.snapshotRef;
  } else {
    snapshotRef = await writeSnapshot(paths, input.beforeContent);
  }

  db.query(
    `INSERT INTO operations
      (id, change_set_id, seq, path, related_path, operation_type,
       original_hash, expected_hash, snapshot_ref, status, error, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, 'pending', NULL, ?)`,
  ).run(
    opId,
    input.changeSetId,
    seq,
    input.path,
    input.relatedPath ?? null,
    input.operationType,
    originalHash,
    snapshotRef,
    ts,
  );

  await writeCrashMarker(
    {
      operationId: opId,
      changeSetId: input.changeSetId,
      sessionId: input.ctx.sessionId,
      path: input.path,
      operationType: input.operationType,
      startedAt: ts,
    },
    input.ctx.dataRoot,
  );

  try {
    await input.apply();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    db.query(
      `UPDATE operations SET status = 'failed', error = ? WHERE id = ?`,
    ).run(message, opId);
    db.query(
      `UPDATE change_sets SET updated_at = ? WHERE id = ?`,
    ).run(now(), input.changeSetId);
    await clearCrashMarker(opId, input.ctx.dataRoot);
    throw error;
  }

  const expectedHash =
    input.afterContent === null ? null : contentHash(input.afterContent);

  db.query(
    `UPDATE operations
     SET status = 'applied', expected_hash = ?, error = NULL
     WHERE id = ?`,
  ).run(expectedHash, opId);
  db.query(`UPDATE change_sets SET updated_at = ? WHERE id = ?`).run(
    now(),
    input.changeSetId,
  );
  await clearCrashMarker(opId, input.ctx.dataRoot);

  const before = input.beforeContent ?? "";
  const after = input.afterContent ?? "";
  const diff = lineDiff(before, after);

  const diffSummary: DiffSummary = {
    path: input.path,
    operation: input.operationType,
    status: "applied",
    additions: diff.additions,
    deletions: diff.deletions,
    hunks: diff.hunks,
    truncated: diff.truncated,
  };

  return {
    operationId: opId,
    changeSetId: input.changeSetId,
    diffSummary,
    contentHash: expectedHash,
  };
}

function mapOp(row: Record<string, unknown>): JournalOperation {
  return {
    id: String(row.id),
    changeSetId: String(row.change_set_id),
    seq: Number(row.seq),
    path: String(row.path),
    relatedPath: row.related_path == null ? null : String(row.related_path),
    operationType: String(row.operation_type) as OperationType,
    originalHash: row.original_hash == null ? null : String(row.original_hash),
    expectedHash: row.expected_hash == null ? null : String(row.expected_hash),
    snapshotRef: row.snapshot_ref == null ? null : String(row.snapshot_ref),
    status: String(row.status) as OperationStatus,
    error: row.error == null ? null : String(row.error),
    createdAt: Number(row.created_at),
  };
}

export async function getChangeSet(
  ctx: JournalContext,
  changeSetId?: string,
): Promise<ChangeSetSummary | null> {
  const { projectId } = await ensureProject(ctx);
  const { db } = await openChangeDb(ctx.dataRoot);

  const setRow = changeSetId
    ? (db
        .query(`SELECT * FROM change_sets WHERE id = ? AND project_id = ?`)
        .get(changeSetId, projectId) as Record<string, unknown> | null)
    : (db
        .query(
          `SELECT * FROM change_sets
           WHERE project_id = ? AND session_id = ?
           ORDER BY updated_at DESC LIMIT 1`,
        )
        .get(projectId, ctx.sessionId) as Record<string, unknown> | null);

  if (!setRow) return null;

  const ops = db
    .query(
      `SELECT * FROM operations WHERE change_set_id = ? ORDER BY seq ASC`,
    )
    .all(String(setRow.id)) as Array<Record<string, unknown>>;

  const operations = ops.map(mapOp);
  const totals = {
    creates: operations.filter((o) => o.operationType === "create").length,
    modifies: operations.filter((o) => o.operationType === "modify").length,
    deletes: operations.filter((o) => o.operationType === "delete").length,
    renames: operations.filter(
      (o) => o.operationType === "rename" || o.operationType === "move",
    ).length,
    applied: operations.filter((o) => o.status === "applied").length,
    failed: operations.filter((o) => o.status === "failed").length,
  };

  return {
    id: String(setRow.id),
    sessionId: String(setRow.session_id),
    status: String(setRow.status),
    createdAt: Number(setRow.created_at),
    updatedAt: Number(setRow.updated_at),
    operations,
    totals,
  };
}

export async function getFileDiff(
  ctx: JournalContext,
  path: string,
  changeSetId?: string,
): Promise<DiffSummary | null> {
  const summary = await getChangeSet(ctx, changeSetId);
  if (!summary) return null;

  const { paths } = await openChangeDb(ctx.dataRoot);
  const opsForPath = summary.operations.filter(
    (o) =>
      o.path === path ||
      o.relatedPath === path ||
      (o.relatedPath != null && o.path === path),
  );
  if (opsForPath.length === 0) return null;

  const first = opsForPath[0]!;
  const last = opsForPath[opsForPath.length - 1]!;

  let before = "";
  if (first.snapshotRef) {
    const snap = await readSnapshot(paths, first.snapshotRef);
    before = snap.content ?? "";
  }

  let after = "";
  let status: DiffSummary["status"] = "applied";
  try {
    after = await readFile(join(ctx.cwd, path), "utf-8");
  } catch {
    after = "";
    if (last.operationType === "delete") {
      status = last.status === "restored" ? "restored" : "applied";
    }
  }

  if (last.status === "restored") status = "restored";
  if (last.status === "failed") status = "failed";

  const diff = lineDiff(before, after);
  return {
    path,
    operation: last.operationType,
    status,
    additions: diff.additions,
    deletions: diff.deletions,
    hunks: diff.hunks,
    truncated: diff.truncated,
  };
}

export type RestoreResult = {
  restored: Array<{ path: string; operationId: string }>;
  conflicts: Array<{ path: string; operationId: string; reason: string }>;
  skipped: Array<{ path: string; operationId: string; reason: string }>;
};

export async function restoreChanges(
  ctx: JournalContext,
  options?: {
    changeSetId?: string;
    path?: string;
    operationId?: string;
  },
): Promise<RestoreResult> {
  const summary = await getChangeSet(ctx, options?.changeSetId);
  if (!summary) {
    throw new Error("No change set found for this session");
  }

  const { db, paths } = await openChangeDb(ctx.dataRoot);
  let ops = [...summary.operations].filter((o) => o.status === "applied");

  if (options?.operationId) {
    ops = ops.filter((o) => o.id === options.operationId);
  } else if (options?.path) {
    ops = ops.filter(
      (o) => o.path === options.path || o.relatedPath === options.path,
    );
  }

  
  
  if (!options?.operationId) {
    ops = collapseOpsForRestore(ops);
  } else {
    ops.sort((a, b) => b.seq - a.seq);
  }

  const result: RestoreResult = {
    restored: [],
    conflicts: [],
    skipped: [],
  };

  for (const op of ops) {
    if (!op.snapshotRef && op.operationType !== "create") {
      result.skipped.push({
        path: op.path,
        operationId: op.id,
        reason: "No snapshot available",
      });
      continue;
    }

    try {
      if (op.operationType === "create") {
        await restoreCreate(ctx, op, result);
      } else if (op.operationType === "delete") {
        await restoreDelete(ctx, paths, op, result);
      } else if (op.operationType === "rename" || op.operationType === "move") {
        await restoreRename(ctx, paths, op, result);
      } else {
        await restoreModify(ctx, paths, op, result);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      result.conflicts.push({
        path: op.path,
        operationId: op.id,
        reason,
      });
      db.query(
        `UPDATE operations SET status = 'conflict', error = ? WHERE id = ?`,
      ).run(reason, op.id);
    }
  }

  db.query(`UPDATE change_sets SET updated_at = ? WHERE id = ?`).run(
    now(),
    summary.id,
  );

  return result;
}

function collapseOpsForRestore(ops: JournalOperation[]): JournalOperation[] {
  const renames = ops
    .filter((o) => o.operationType === "rename" || o.operationType === "move")
    .sort((a, b) => b.seq - a.seq);

  const byPath = new Map<string, JournalOperation[]>();
  for (const op of ops) {
    if (op.operationType === "rename" || op.operationType === "move") {
      continue;
    }
    const list = byPath.get(op.path) ?? [];
    list.push(op);
    byPath.set(op.path, list);
  }

  const collapsed: JournalOperation[] = [];
  for (const [, list] of byPath) {
    list.sort((a, b) => a.seq - b.seq);
    const first = list[0]!;
    const last = list[list.length - 1]!;
    collapsed.push({
      ...first,
      
      expectedHash: last.expectedHash,
      id: last.id,
      operationType: first.operationType === "create" ? "create" : first.operationType,
      
      ...(first.operationType === "create"
        ? { operationType: "create" as const, expectedHash: last.expectedHash }
        : {}),
    });
  }

  
  return [...renames, ...collapsed.sort((a, b) => b.seq - a.seq)];
}

async function currentHashOrNull(absolutePath: string): Promise<string | null> {
  try {
    const content = await readFile(absolutePath, "utf-8");
    return contentHash(content);
  } catch {
    return null;
  }
}

function markPathRestored(
  db: Awaited<ReturnType<typeof openChangeDb>>["db"],
  changeSetId: string,
  path: string,
): void {
  db.query(
    `UPDATE operations
     SET status = 'restored', error = NULL
     WHERE change_set_id = ? AND path = ? AND status = 'applied'`,
  ).run(changeSetId, path);
}

async function restoreModify(
  ctx: JournalContext,
  paths: KloudDataPaths,
  op: JournalOperation,
  result: RestoreResult,
): Promise<void> {
  const { db } = await openChangeDb(ctx.dataRoot);
  const absolute = join(ctx.cwd, op.path);
  const current = await currentHashOrNull(absolute);

  if (op.expectedHash && current !== op.expectedHash) {
    result.conflicts.push({
      path: op.path,
      operationId: op.id,
      reason:
        "External modification detected; refusing to overwrite newer user content",
    });
    db.query(
      `UPDATE operations SET status = 'conflict', error = ? WHERE id = ?`,
    ).run("External modification conflict", op.id);
    return;
  }

  const snap = await readSnapshot(paths, op.snapshotRef!);
  if (snap.content === null) {
    await rm(absolute, { force: true });
  } else {
    await atomicWriteFile(absolute, snap.content);
  }

  markPathRestored(db, op.changeSetId, op.path);
  result.restored.push({ path: op.path, operationId: op.id });
}

async function restoreCreate(
  ctx: JournalContext,
  op: JournalOperation,
  result: RestoreResult,
): Promise<void> {
  const { db } = await openChangeDb(ctx.dataRoot);
  const absolute = join(ctx.cwd, op.path);
  const current = await currentHashOrNull(absolute);

  if (current === null) {
    db.query(`UPDATE operations SET status = 'restored' WHERE id = ?`).run(op.id);
    result.skipped.push({
      path: op.path,
      operationId: op.id,
      reason: "Created file already absent",
    });
    return;
  }

  if (op.expectedHash && current !== op.expectedHash) {
    result.conflicts.push({
      path: op.path,
      operationId: op.id,
      reason:
        "External modification detected; refusing to delete newer user content",
    });
    db.query(
      `UPDATE operations SET status = 'conflict', error = ? WHERE id = ?`,
    ).run("External modification conflict", op.id);
    return;
  }

  await rm(absolute, { force: false });
  markPathRestored(db, op.changeSetId, op.path);
  result.restored.push({ path: op.path, operationId: op.id });
}

async function restoreDelete(
  ctx: JournalContext,
  paths: KloudDataPaths,
  op: JournalOperation,
  result: RestoreResult,
): Promise<void> {
  const { db } = await openChangeDb(ctx.dataRoot);
  const absolute = join(ctx.cwd, op.path);
  const current = await currentHashOrNull(absolute);

  if (current !== null) {
    result.conflicts.push({
      path: op.path,
      operationId: op.id,
      reason: "File exists again; refusing to overwrite with snapshot",
    });
    db.query(
      `UPDATE operations SET status = 'conflict', error = ? WHERE id = ?`,
    ).run("File recreated externally", op.id);
    return;
  }

  const snap = await readSnapshot(paths, op.snapshotRef!);
  if (snap.content === null) {
    result.skipped.push({
      path: op.path,
      operationId: op.id,
      reason: "No original content in snapshot",
    });
    return;
  }

  await mkdir(dirname(absolute), { recursive: true });
  await atomicWriteFile(absolute, snap.content);
  markPathRestored(db, op.changeSetId, op.path);
  result.restored.push({ path: op.path, operationId: op.id });
}

async function restoreRename(
  ctx: JournalContext,
  paths: KloudDataPaths,
  op: JournalOperation,
  result: RestoreResult,
): Promise<void> {
  const { db } = await openChangeDb(ctx.dataRoot);
  const from = op.path;
  const to = op.relatedPath;
  if (!to) {
    result.skipped.push({
      path: op.path,
      operationId: op.id,
      reason: "Missing destination path for rename",
    });
    return;
  }

  const destAbs = join(ctx.cwd, to);
  const srcAbs = join(ctx.cwd, from);
  const destHash = await currentHashOrNull(destAbs);

  if (destHash === null) {
    result.conflicts.push({
      path: to,
      operationId: op.id,
      reason: "Destination missing; cannot reverse rename safely",
    });
    return;
  }

  if (op.expectedHash && destHash !== op.expectedHash) {
    result.conflicts.push({
      path: to,
      operationId: op.id,
      reason: "Destination modified externally; refusing restore",
    });
    db.query(
      `UPDATE operations SET status = 'conflict', error = ? WHERE id = ?`,
    ).run("External modification conflict", op.id);
    return;
  }

  const srcExists = (await currentHashOrNull(srcAbs)) !== null;
  if (srcExists) {
    result.conflicts.push({
      path: from,
      operationId: op.id,
      reason: "Original path already exists; refusing reverse rename",
    });
    return;
  }

  const { rename } = await import("node:fs/promises");
  await mkdir(dirname(srcAbs), { recursive: true });
  await rename(destAbs, srcAbs);

  db.query(`UPDATE operations SET status = 'restored', error = NULL WHERE id = ?`).run(
    op.id,
  );
  result.restored.push({ path: from, operationId: op.id });

  
  void paths;
}

export function compactDiffSummary(summary: DiffSummary): {
  path: string;
  operation: string;
  status: string;
  additions: number;
  deletions: number;
  preview: string;
  truncated: boolean;
} {
  return {
    path: summary.path,
    operation: summary.operation,
    status: summary.status,
    additions: summary.additions,
    deletions: summary.deletions,
    preview: formatDiffHunks(summary.hunks, 24),
    truncated: summary.truncated,
  };
}
