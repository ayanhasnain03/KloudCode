import { describe, expect, test } from "bun:test";
import { z } from "zod";

const toolActivitySchema = z.object({
  type: z.literal("tool-call"),
  name: z.string().min(1),
  args: z.record(z.string(), z.unknown()),
  status: z.enum(["calling", "done", "error"]),
  result: z.string().optional(),
});

const streamPartSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("reasoning"), text: z.string() }),
  toolActivitySchema,
]);

describe("SSE / client part validation", () => {
  test("accepts ordered text and tool events", () => {
    const parts = [
      { type: "reasoning" as const, text: "Inspecting files" },
      {
        type: "tool-call" as const,
        name: "readFile",
        args: { path: "src/index.ts" },
        status: "calling" as const,
      },
      {
        type: "tool-call" as const,
        name: "readFile",
        args: { path: "src/index.ts" },
        status: "done" as const,
        result: JSON.stringify({ content: "ok", truncated: false }),
      },
      { type: "text" as const, text: "Done." },
    ];

    const parsed = parts.map((part) => streamPartSchema.parse(part));
    expect(parsed).toHaveLength(4);
    expect(parsed[0]?.type).toBe("reasoning");
    expect(parsed[1]?.type).toBe("tool-call");
    expect(parsed[3]?.type).toBe("text");
  });

  test("rejects malformed tool events", () => {
    expect(() =>
      streamPartSchema.parse({
        type: "tool-call",
        name: "readFile",
        args: { path: "x" },
        status: "running",
      }),
    ).toThrow();
  });
});
