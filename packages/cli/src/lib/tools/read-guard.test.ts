import { afterEach, describe, expect, test } from "bun:test";

import {
  clearIdenticalForTests,
  guardReadFile,
  MIN_USEFUL_READ_LIMIT,
  planReadWindow,
} from "./read-guard";

afterEach(() => {
  clearIdenticalForTests();
});

describe("planReadWindow", () => {
  test("bumps tiny limits", () => {
    const plan = planReadWindow({
      offset: 1,
      limit: 1,
      maxLines: 2000,
      totalLines: 500,
    });
    expect(plan.bumpedLimit).toBe(true);
    expect(plan.limit).toBe(MIN_USEFUL_READ_LIMIT);
  });

  test("keeps large limits", () => {
    const plan = planReadWindow({
      offset: 10,
      limit: 200,
      maxLines: 2000,
      totalLines: 500,
    });
    expect(plan.bumpedLimit).toBe(false);
    expect(plan.limit).toBe(200);
  });
});

describe("guardReadFile", () => {
  test("blocks continuous tiny paging", () => {
    const base = {
      sessionId: "s",
      cwd: "/tmp/p",
      path: "a.ts",
      requestedLimit: 1,
    };

    expect(
      guardReadFile({ ...base, offset: 1, limit: MIN_USEFUL_READ_LIMIT }).allow,
    ).toBe(true);
    expect(
      guardReadFile({ ...base, offset: 2, limit: MIN_USEFUL_READ_LIMIT }).allow,
    ).toBe(true);
    const third = guardReadFile({
      ...base,
      offset: 3,
      limit: MIN_USEFUL_READ_LIMIT,
    });
    expect(third.allow).toBe(false);
    if (!third.allow) {
      expect(third.message).toMatch(/line-by-line/i);
    }
  });

  test("blocks identical repeated reads", () => {
    const call = {
      sessionId: "s2",
      cwd: "/tmp/p",
      path: "b.ts",
      offset: 1,
      limit: 80,
    };
    expect(guardReadFile(call).allow).toBe(true);
    expect(guardReadFile(call).allow).toBe(true);
    const third = guardReadFile(call);
    expect(third.allow).toBe(false);
    if (!third.allow) {
      expect(third.message).toMatch(/Repeated readFile/i);
    }
  });
});
