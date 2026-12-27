import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

import { openChangeDb } from "./db";
import { getChangeTurnState } from "./events";
import { projectKeyFromCwd } from "./paths";

export const DEFAULT_KEEP_CHANGE_SETS = 20;
export const DEFAULT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type PruneChangeJournalResult = {
  removedChangeSets: number;
  removedSnapshots: number;
  keptChangeSets: number;
  bytesFreed: number;
  prunedIds: string[];
};

type ChangeSetRow = {
  id: string;
  status: string;
  updated_at: number;
};

export async function pruneChangeJournal(params: {
  cwd: string;
  sessionId?: string;
  dataRoot?: string;
  keepChangeSets?: number;
  maxAgeMs?: number;
  protectChangeSetIds?: string[];
}): Promise<PruneChangeJournalResult> {
  const keep = Math.min(
    Math.max(params.keepChangeSets ?? DEFAULT_KEEP_CHANGE_SETS, 1),
    500,
  );
  const maxAgeMs = params.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  const now = Date.now();
  const projectId = projectKeyFromCwd(params.cwd);
  const { db, paths } = await openChangeDb(params.dataRoot);

  const protect = new Set<string>(params.protectChangeSetIds ?? []);
  const turn = getChangeTurnState();
  if (turn.changeSetId) protect.add(turn.changeSetId);

  let rows: ChangeSetRow[];
  if (params.sessionId) {
    rows = db
      .query(
        `SELECT id, status, updated_at FROM change_sets
         WHERE project_id = ? AND session_id = ?
         ORDER BY updated_at DESC`,
      )
      .all(projectId, params.sessionId) as ChangeSetRow[];
  } else {
    rows = db
      .query(
        `SELECT id, status, updated_at FROM change_sets
         WHERE project_id = ?
         ORDER BY updated_at DESC`,
      )
      .all(projectId) as ChangeSetRow[];
  }

  for (const row of rows) {
    if (row.status === "open") protect.add(row.id);
  }

  const closed = rows.filter((r) => r.status !== "open");
  const pruneIds: string[] = [];
  let keptClosedRank = 0;

  for (const row of closed) {
    if (protect.has(row.id)) continue;

    const tooOld = now - row.updated_at > maxAgeMs;
    const beyondKeep = keptClosedRank >= keep;

    if (!beyondKeep && !tooOld) {
      keptClosedRank += 1;
      continue;
    }

    pruneIds.push(row.id);
  }

  for (const id of pruneIds) {
    db.query(`DELETE FROM operations WHERE change_set_id = ?`).run(id);
    db.query(`DELETE FROM change_sets WHERE id = ?`).run(id);
  }

  const liveRefs = new Set<string>();
  const refRows = db
    .query(
      `SELECT DISTINCT snapshot_ref FROM operations
       WHERE snapshot_ref IS NOT NULL`,
    )
    .all() as Array<{ snapshot_ref: string }>;
  for (const row of refRows) {
    if (row.snapshot_ref) liveRefs.add(row.snapshot_ref);
  }

  let removedSnapshots = 0;
  let bytesFreed = 0;

  let names: string[] = [];
  try {
    names = await readdir(paths.snapshots);
  } catch {
    names = [];
  }

  const refsOnDisk = new Set<string>();
  for (const name of names) {
    if (name.endsWith(".txt")) {
      refsOnDisk.add(name.replace(/\.txt$/, ""));
    } else if (name.endsWith(".meta")) {
      refsOnDisk.add(name.replace(/\.meta$/, ""));
    }
  }

  for (const ref of refsOnDisk) {
    if (liveRefs.has(ref)) continue;
    const txt = join(paths.snapshots, `${ref}.txt`);
    const meta = join(paths.snapshots, `${ref}.meta`);
    for (const file of [txt, meta]) {
      try {
        const st = await stat(file);
        bytesFreed += st.size;
        await rm(file, { force: true });
      } catch {
        // ignore missing
      }
    }
    removedSnapshots += 1;
  }

  const keptChangeSets = rows.length - pruneIds.length;

  return {
    removedChangeSets: pruneIds.length,
    removedSnapshots,
    keptChangeSets,
    bytesFreed,
    prunedIds: pruneIds,
  };
}
