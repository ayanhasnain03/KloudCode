import { describe, expect, test } from "bun:test";

import {
  compactDiffSummarySchema,
  parseChangeBusEvent,
  safeParseChangeBusEvent,
  verificationResultSchema,
} from "./change-events";

describe("change event schemas", () => {
  test("validates compact diff summaries", () => {
    const parsed = compactDiffSummarySchema.parse({
      path: "a.ts",
      operation: "modify",
      status: "applied",
      additions: 1,
      deletions: 1,
      preview: "-a\n+b",
      truncated: false,
    });
    expect(parsed.path).toBe("a.ts");
  });

  test("validates verification results", () => {
    const parsed = verificationResultSchema.parse({
      type: "verification-result",
      ok: true,
      checks: [
        {
          name: "typecheck",
          command: "bun run typecheck",
          exitCode: 0,
          timedOut: false,
          stdout: "ok",
          stderr: "",
        },
      ],
    });
    expect(parsed.ok).toBe(true);

    const bus = parseChangeBusEvent({
      type: "verification-result",
      sessionId: "s1",
      seq: 3,
      timestamp: Date.now(),
      ok: true,
      summary: "verify ok (1)",
    });
    expect(bus.type).toBe("verification-result");
  });

  test("parses sequenced bus events", () => {
    const start = parseChangeBusEvent({
      type: "file-operation-start",
      sessionId: "s1",
      seq: 0,
      timestamp: 1,
      toolName: "editFile",
      toolCallId: "tc1",
      changeSetId: "cs1",
    });
    expect(start.type).toBe("file-operation-start");

    const change = parseChangeBusEvent({
      type: "file-change",
      sessionId: "s1",
      seq: 1,
      timestamp: 2,
      path: "a.ts",
      operation: "modify",
      status: "applied",
      additions: 1,
      deletions: 0,
    });
    expect(change.type).toBe("file-change");

    const summary = parseChangeBusEvent({
      type: "change-set-summary",
      sessionId: "s1",
      seq: 2,
      timestamp: 3,
      changeSetId: "cs1",
      status: "open",
      files: [{ path: "a.ts", operation: "modify", additions: 1, deletions: 0 }],
      totals: { files: 1, additions: 1, deletions: 0 },
    });
    expect(summary.type).toBe("change-set-summary");
  });

  test("rejects malformed bus events", () => {
    const bad = safeParseChangeBusEvent({
      type: "file-change",
      sessionId: "s1",
      
    });
    expect(bad.success).toBe(false);

    const noType = safeParseChangeBusEvent({
      sessionId: "s1",
      seq: 0,
      timestamp: 1,
    });
    expect(noType.success).toBe(false);
  });

  test("parses verification-start events", () => {
    const start = parseChangeBusEvent({
      type: "verification-start",
      sessionId: "s1",
      seq: 4,
      timestamp: Date.now(),
      profile: "quick",
      checks: ["typecheck"],
    });
    expect(start.type).toBe("verification-start");
  });
});
