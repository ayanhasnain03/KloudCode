import { Database } from "bun:sqlite";

import {
  ensureKloudDataDirs,
  getKloudDataPaths,
  type KloudDataPaths,
} from "./paths";

let cached: { db: Database; paths: KloudDataPaths } | null = null;

export async function openChangeDb(
  dataRoot?: string,
): Promise<{ db: Database; paths: KloudDataPaths }> {
  const paths = getKloudDataPaths(dataRoot);
  if (cached && cached.paths.root === paths.root) {
    return cached;
  }

  await ensureKloudDataDirs(paths);
  const db = new Database(paths.stateDb, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  migrate(db);

  cached = { db, paths };
  return cached;
}

export async function openChangeDbForTests(
  dataRoot: string,
): Promise<{ db: Database; paths: KloudDataPaths }> {
  if (cached) {
    try {
      cached.db.close();
    } catch {
      
    }
    cached = null;
  }
  return openChangeDb(dataRoot);
}

export function closeChangeDb(): void {
  if (cached) {
    try {
      cached.db.close();
    } catch {
      
    }
    cached = null;
  }
}

function migrate(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      cwd TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS change_sets (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      session_id TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_change_sets_session
      ON change_sets(session_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS operations (
      id TEXT PRIMARY KEY,
      change_set_id TEXT NOT NULL REFERENCES change_sets(id),
      seq INTEGER NOT NULL,
      path TEXT NOT NULL,
      related_path TEXT,
      operation_type TEXT NOT NULL,
      original_hash TEXT,
      expected_hash TEXT,
      snapshot_ref TEXT,
      status TEXT NOT NULL,
      error TEXT,
      created_at INTEGER NOT NULL,
      UNIQUE(change_set_id, seq)
    );

    CREATE INDEX IF NOT EXISTS idx_operations_change_set
      ON operations(change_set_id, seq);
    CREATE INDEX IF NOT EXISTS idx_operations_path
      ON operations(change_set_id, path);
  `);
}
