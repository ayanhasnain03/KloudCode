import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export function getKloudDataRoot(): string {
  if (process.platform === "win32") {
    const base = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
    return join(base, "kloudcode");
  }

  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "kloudcode");
  }

  const xdg = process.env.XDG_DATA_HOME;
  if (xdg && xdg.length > 0) {
    return join(xdg, "kloudcode");
  }

  return join(homedir(), ".local", "share", "kloudcode");
}

export type KloudDataPaths = {
  root: string;
  stateDb: string;
  snapshots: string;
  journals: string;
  cache: string;
};

export function getKloudDataPaths(root: string = getKloudDataRoot()): KloudDataPaths {
  return {
    root,
    stateDb: join(root, "state.db"),
    snapshots: join(root, "snapshots"),
    journals: join(root, "journals"),
    cache: join(root, "cache"),
  };
}

export async function ensureKloudDataDirs(
  paths: KloudDataPaths = getKloudDataPaths(),
): Promise<KloudDataPaths> {
  await mkdir(paths.root, { recursive: true });
  await mkdir(paths.snapshots, { recursive: true });
  await mkdir(paths.journals, { recursive: true });
  await mkdir(paths.cache, { recursive: true });
  return paths;
}

export function projectKeyFromCwd(cwd: string): string {
  const digest = createHash("sha256").update(cwd).digest("hex").slice(0, 16);
  const slug = cwd
    .replace(/[:\\/]+/g, "_")
    .replace(/[^a-zA-Z0-9._-]+/g, "")
    .slice(-40);
  return `${slug || "project"}_${digest}`;
}
