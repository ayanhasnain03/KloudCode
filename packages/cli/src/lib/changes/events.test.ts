import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  CHANGE_EVENT_LOG_LIMIT,
  emitFileChange,
  emitFileOperationComplete,
  emitFileOperationStart,
  getChangeEventLog,
  getChangeTurnState,
  publishChangeEvent,
  publishToolOutputEvents,
  resetChangeEventBusForTests,
  resetChangeTurn,
} from "./events";

beforeEach(() => {
  resetChangeEventBusForTests();
});

afterEach(() => {
  resetChangeEventBusForTests();
});

describe("change event bus", () => {
  test("orders start → file-change → complete and tracks active op", () => {
    const types: string[] = [];
    const start = emitFileOperationStart({
      sessionId: "s1",
      toolName: "editFile",
      toolCallId: "tc1",
      changeSetId: "cs1",
      path: "a.ts",
    });
    expect(start?.type).toBe("file-operation-start");
    expect(getChangeTurnState().activeOperation?.toolName).toBe("editFile");

    emitFileChange({
      sessionId: "s1",
      changeSetId: "cs1",
      diff: {
        path: "a.ts",
        operation: "modify",
        status: "applied",
        additions: 2,
        deletions: 1,
      },
    });

    const complete = emitFileOperationComplete({
      sessionId: "s1",
      toolName: "editFile",
      toolCallId: "tc1",
      ok: true,
      path: "a.ts",
    });
    expect(complete?.type).toBe("file-operation-complete");
    expect(getChangeTurnState().activeOperation).toBeNull();
    expect(getChangeTurnState().files.get("a.ts")?.additions).toBe(2);

    for (const event of getChangeEventLog()) {
      types.push(event.type);
    }
    expect(types[0]).toBe("file-operation-start");
    expect(types).toContain("file-change");
    expect(types).toContain("change-set-summary");
    expect(types.at(-1)).toBe("file-operation-complete");
  });

  test("dedupes duplicate seq and toolCallId+type", () => {
    const first = publishChangeEvent({
      type: "agent-status",
      sessionId: "s1",
      status: "ready",
      seq: 5,
    });
    expect(first?.seq).toBe(5);

    const dupSeq = publishChangeEvent({
      type: "agent-status",
      sessionId: "s1",
      status: "ready",
      seq: 5,
    });
    expect(dupSeq).toBeNull();

    emitFileOperationStart({
      sessionId: "s1",
      toolName: "writeFile",
      toolCallId: "same",
    });
    const dupStart = emitFileOperationStart({
      sessionId: "s1",
      toolName: "writeFile",
      toolCallId: "same",
    });
    expect(dupStart).toBeNull();
  });

  test("drops invalid events", () => {
    const bad = publishChangeEvent(
      {
        type: "file-change",
        sessionId: "s1",
      } as Parameters<typeof publishChangeEvent>[0],
    );
    expect(bad).toBeNull();
  });

  test("bounds the ring buffer", () => {
    for (let i = 0; i < CHANGE_EVENT_LOG_LIMIT + 25; i++) {
      publishChangeEvent({
        type: "agent-status",
        sessionId: "s1",
        status: `n-${i}`,
      });
    }
    expect(getChangeEventLog().length).toBe(CHANGE_EVENT_LOG_LIMIT);
  });

  test("publishToolOutputEvents validates compact diffs", () => {
    resetChangeTurn({ sessionId: "s1", changeSetId: "cs1" });
    publishToolOutputEvents({
      sessionId: "s1",
      toolName: "editFile",
      output: {
        changeSetId: "cs1",
        diffSummary: {
          path: "b.ts",
          operation: "modify",
          status: "applied",
          additions: 3,
          deletions: 0,
          preview: "+x",
          truncated: false,
        },
      },
    });
    expect(getChangeTurnState().files.get("b.ts")?.additions).toBe(3);

    publishToolOutputEvents({
      sessionId: "s1",
      toolName: "editFile",
      output: {
        diffSummary: { path: "bad" }, // invalid → ignored
      },
    });
    expect(getChangeTurnState().files.has("bad")).toBe(false);
  });
});
