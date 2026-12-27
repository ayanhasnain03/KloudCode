import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { ensureKloudDataDirs, getKloudDataPaths } from "./paths";

export type CrashMarker = {
  operationId: string;
  changeSetId: string;
  sessionId: string;
  path: string;
  operationType: string;
  startedAt: number;
};

function markerPath(journalsDir: string, operationId: string): string {
  return join(journalsDir, `${operationId}.pending.json`);
}

export async function writeCrashMarker(
  marker: CrashMarker,
  dataRoot?: string,
): Promise<void> {
  const paths = await ensureKloudDataDirs(getKloudDataPaths(dataRoot));
  await mkdir(paths.journals, { recursive: true });
  await writeFile(
    markerPath(paths.journals, marker.operationId),
    JSON.stringify(marker, null, 2),
    "utf-8",
  );
}

export async function clearCrashMarker(
  operationId: string,
  dataRoot?: string,
): Promise<void> {
  const paths = getKloudDataPaths(dataRoot);
  try {
    await rm(markerPath(paths.journals, operationId), { force: true });
  } catch {
    // ignore
  }
}

export async function listCrashMarkers(
  dataRoot?: string,
): Promise<CrashMarker[]> {
  const paths = await ensureKloudDataDirs(getKloudDataPaths(dataRoot));
  let names: string[];
  try {
    names = await readdir(paths.journals);
  } catch {
    return [];
  }

  const markers: CrashMarker[] = [];
  for (const name of names) {
    if (!name.endsWith(".pending.json")) continue;
    try {
      const raw = await Bun.file(join(paths.journals, name)).text();
      const parsed = JSON.parse(raw) as CrashMarker;
      if (parsed?.operationId) markers.push(parsed);
    } catch {
      // skip corrupt
    }
  }
  return markers;
}


export async function sweepCrashMarkers(params: {
  dataRoot?: string;
  keepOperationIds?: Set<string>;
  maxAgeMs?: number;
}): Promise<{ cleared: number }> {
  const paths = getKloudDataPaths(params.dataRoot);
  let names: string[];
  try {
    names = await readdir(paths.journals);
  } catch {
    return { cleared: 0 };
  }

  const maxAge = params.maxAgeMs ?? 24 * 60 * 60 * 1000;
  const now = Date.now();
  let cleared = 0;

  for (const name of names) {
    if (!name.endsWith(".pending.json")) continue;
    const opId = name.replace(/\.pending\.json$/, "");
    if (params.keepOperationIds?.has(opId)) continue;

    let shouldClear = params.keepOperationIds !== undefined;
    if (!shouldClear) {
      try {
        const raw = await Bun.file(join(paths.journals, name)).text();
        const parsed = JSON.parse(raw) as CrashMarker;
        shouldClear = now - (parsed.startedAt ?? 0) > maxAge;
      } catch {
        shouldClear = true;
      }
    }

    if (!shouldClear) continue;
    await rm(join(paths.journals, name), { force: true }).catch(() => undefined);
    cleared += 1;
  }

  return { cleared };
}
