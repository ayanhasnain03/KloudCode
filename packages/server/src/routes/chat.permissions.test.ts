import { describe, expect, test } from "bun:test";

import { Mode, getToolContracts, isToolAllowedInMode } from "@kloud-code/shared";

describe("chat tool registry permissions", () => {
  test("PLAN registry cannot advertise mutating tools", () => {
    const tools = getToolContracts(Mode.PLAN);
    for (const name of Object.keys(tools)) {
      expect(isToolAllowedInMode(name, Mode.PLAN)).toBe(true);
    }

    expect(Object.keys(tools).sort()).toEqual(
      [
        "findReferences",
        "findSymbols",
        "glob",
        "goToDefinition",
        "grep",
        "inspectProject",
        "listDirectory",
        "readFile",
      ].sort(),
    );
  });

  test("BUILD registry includes mutating and recovery tools", () => {
    const tools = getToolContracts(Mode.BUILD);
    for (const name of [
      "readFile",
      "inspectProject",
      "findSymbols",
      "goToDefinition",
      "findReferences",
      "writeFile",
      "editFile",
      "createFile",
      "deleteFile",
      "moveFile",
      "bash",
      "getDiff",
      "getChangeSet",
      "listChangeSets",
      "pruneChangeSets",
      "restoreChanges",
      "applyPatch",
      "verifyProject",
    ]) {
      expect(name in tools).toBe(true);
      expect(isToolAllowedInMode(name, Mode.BUILD)).toBe(true);
    }
  });
});
