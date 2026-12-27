import { describe, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { getKloudDataPaths, getKloudDataRoot, projectKeyFromCwd } from "./paths";

describe("kloud data paths", () => {
  test("uses OS-appropriate app data root", () => {
    const root = getKloudDataRoot();
    expect(root.length).toBeGreaterThan(0);
    expect(root.toLowerCase().includes("kloudcode")).toBe(true);

    if (process.platform === "win32") {
      expect(root.includes("AppData") || root.includes("kloudcode")).toBe(true);
    }
  });

  test("builds stable project keys", () => {
    const a = projectKeyFromCwd(join("/tmp", "proj"));
    const b = projectKeyFromCwd(join("/tmp", "proj"));
    const c = projectKeyFromCwd(join("/tmp", "other"));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  test("exposes state.db and snapshots paths", () => {
    const root = join(tmpdir(), "kloud-test-root");
    const paths = getKloudDataPaths(root);
    expect(paths.stateDb).toBe(join(root, "state.db"));
    expect(paths.snapshots).toBe(join(root, "snapshots"));
  });
});

