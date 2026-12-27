import { describe, expect, test } from "bun:test";

import {
  Mode,
  getToolContracts,
  isToolAllowedInMode,
  toolInputSchemas,
} from "./schemas";

describe("shared tool schemas", () => {
  test("validates enhanced tool inputs", () => {
    expect(
      toolInputSchemas.readFile.parse({
        path: "a.ts",
        offset: 1,
        limit: 10,
      }),
    ).toEqual({
      path: "a.ts",
      offset: 1,
      limit: 10,
    });

    expect(
      toolInputSchemas.editFile.parse({
        path: "a.ts",
        oldString: "x",
        newString: "y",
        replaceAll: true,
        expectedHash: "abc",
      }),
    ).toMatchObject({
      replaceAll: true,
      expectedHash: "abc",
    });

    expect(
      toolInputSchemas.moveFile.parse({
        from: "a.ts",
        to: "b.ts",
      }),
    ).toEqual({
      from: "a.ts",
      to: "b.ts",
    });
  });

  test("mode registry matches permission helpers", () => {
    for (const name of Object.keys(getToolContracts(Mode.PLAN))) {
      expect(isToolAllowedInMode(name, Mode.PLAN)).toBe(true);
    }

    for (const name of [
      "inspectProject",
      "findSymbols",
      "goToDefinition",
      "findReferences",
    ]) {
      expect(isToolAllowedInMode(name, Mode.PLAN)).toBe(true);
      expect(isToolAllowedInMode(name, Mode.BUILD)).toBe(true);
    }

    for (const name of [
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
      expect(isToolAllowedInMode(name, Mode.PLAN)).toBe(false);
      expect(isToolAllowedInMode(name, Mode.BUILD)).toBe(true);
    }

    expect("getDiff" in getToolContracts(Mode.BUILD)).toBe(true);
    expect("listChangeSets" in getToolContracts(Mode.BUILD)).toBe(true);
    expect("pruneChangeSets" in getToolContracts(Mode.BUILD)).toBe(true);
    expect("restoreChanges" in getToolContracts(Mode.BUILD)).toBe(true);
    expect("applyPatch" in getToolContracts(Mode.BUILD)).toBe(true);
    expect("verifyProject" in getToolContracts(Mode.BUILD)).toBe(true);
    expect("createFile" in getToolContracts(Mode.BUILD)).toBe(true);
    expect("inspectProject" in getToolContracts(Mode.PLAN)).toBe(true);
    expect("getDiff" in getToolContracts(Mode.PLAN)).toBe(false);
    expect("listChangeSets" in getToolContracts(Mode.PLAN)).toBe(false);
    expect("pruneChangeSets" in getToolContracts(Mode.PLAN)).toBe(false);
    expect("applyPatch" in getToolContracts(Mode.PLAN)).toBe(false);
  });
});
