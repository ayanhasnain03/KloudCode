import { describe, expect, test } from "bun:test";

import {
  getMessageText,
  toClientParts,
  withSsePaintYields,
  type Message,
} from "./use-chat";

describe("message part mapping", () => {
  test("keeps assistant text visible to the UI", () => {
    const message = {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "step-start" },
        { type: "text", text: "Hello from Klyro" },
        {
          type: "tool-readFile",
          toolCallId: "t1",
          state: "output-available",
          input: { path: "a.ts" },
          output: { content: "x" },
        },
      ],
    } as unknown as Message;

    const parts = toClientParts(message.parts);
    expect(parts.some((p) => p.type === "text" && p.text === "Hello from Klyro")).toBe(
      true,
    );
    expect(parts.some((p) => p.type === "tool-call" && p.name === "readFile")).toBe(
      true,
    );
    expect(getMessageText(message)).toBe("Hello from Klyro");
  });

  test("does not drop empty streaming text placeholders", () => {
    const message = {
      id: "a2",
      role: "assistant",
      parts: [{ type: "text", text: "" }],
    } as unknown as Message;

    const parts = toClientParts(message.parts);
    expect(parts).toEqual([{ type: "text", text: "" }]);
  });
});

describe("withSsePaintYields", () => {
  test("splits a buffered SSE body into discrete events", async () => {
    const payload = [
      'data: {"type":"text-start","id":"1"}\n\n',
      'data: {"type":"text-delta","id":"1","delta":"Hi"}\n\n',
      'data: {"type":"text-end","id":"1"}\n\n',
    ].join("");

    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(payload));
        controller.close();
      },
    });

    const reader = withSsePaintYields(source).getReader();
    const chunks: string[] = [];
    const decoder = new TextDecoder();

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(decoder.decode(value));
    }

    expect(chunks).toEqual([
      'data: {"type":"text-start","id":"1"}\n\n',
      'data: {"type":"text-delta","id":"1","delta":"Hi"}\n\n',
      'data: {"type":"text-end","id":"1"}\n\n',
    ]);
  });
});
