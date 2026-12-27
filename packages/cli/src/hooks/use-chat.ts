import { useCallback, useMemo, useRef } from "react";
import { useChat as useAiChat } from "@ai-sdk/react";

import {
  DefaultChatTransport,
  type InferUITools,
  lastAssistantMessageIsCompleteWithToolCalls,
  type LanguageModelUsage,
  type UIMessage,
} from "ai";

import {
  Mode,
  isMutatingTool,
  type ModeType,
  type SupportedChatModelId,
  type ToolContracts,
} from "@kloud-code/shared";
import { apiClient } from "../lib/api-client";
import { clearAuth, getAuth } from "../lib/auth";
import {
  AUTH_EXPIRED_MESSAGE,
  AUTH_REQUIRED_MESSAGE,
  getErrorMessageFromResponse,
} from "../lib/http-errors";
import {
  beginTurnChangeSet,
  emitFileOperationComplete,
  emitFileOperationStart,
  emitRecoveryRequired,
  publishToolOutputEvents,
  resetChangeTurn,
} from "../lib/changes";
import {
  executeLocalTool,
  MAX_AGENT_TOOL_ROUNDS,
  MAX_CONSECUTIVE_TOOL_FAILURES,
} from "../lib/local-tools";
import {
  recordVerifyOutcome,
  resetTurnGuards,
  shouldHaltAutoContinue,
} from "../lib/tools/op-guard";
import { resetReadGuard } from "../lib/tools/read-guard";

function pathFromToolInput(input: unknown): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const obj = input as Record<string, unknown>;
  if (typeof obj.path === "string") return obj.path;
  if (typeof obj.to === "string") return obj.to;
  if (typeof obj.from === "string") return obj.from;
  return undefined;
}

export type ChatMessageMetadata = {
  mode?: ModeType;
  model?: SupportedChatModelId | string;
  durationMs?: number;
  usage?: LanguageModelUsage;
};

type ChatTools = {
  [Name in keyof InferUITools<ToolContracts>]: {
    input: InferUITools<ToolContracts>[Name]["input"];
    output: unknown;
  };
};

export type Message = UIMessage<ChatMessageMetadata, never, ChatTools>;

export type ClientToolCallPart = {
  type: "tool-call";
  name: string;
  args: Record<string, unknown>;
  status: "calling" | "done" | "error";
  result?: string;
};

export type ClientMessagePart =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | ClientToolCallPart;

function formatToolOutput(output: unknown, errorText?: string): string | undefined {
  if (errorText) return errorText;
  if (output === undefined || output === null) return undefined;
  if (typeof output === "string") return output;
  try {
    return JSON.stringify(output);
  } catch {
    return String(output);
  }
}

function isToolPart(part: Message["parts"][number]): boolean {
  return part.type === "dynamic-tool" || part.type.startsWith("tool-");
}

function getToolName(part: Message["parts"][number]): string {
  if (part.type === "dynamic-tool") return part.toolName;
  if (part.type.startsWith("tool-")) return part.type.slice(5);
  return "tool";
}

function mapToolPart(part: Message["parts"][number]): ClientToolCallPart {
  const state = (part as { state?: string }).state;
  const input = (part as { input?: Record<string, unknown> }).input;
  const isError = state === "output-error";
  const isDone = state === "output-available" || isError;

  return {
    type: "tool-call",
    name: getToolName(part),
    args: typeof input === "object" && input !== null ? input : {},
    status: isError ? "error" : isDone ? "done" : "calling",
    result: isDone
      ? formatToolOutput(
          (part as { output?: unknown }).output,
          (part as { errorText?: string }).errorText,
        )
      : undefined,
  };
}

function partText(part: Message["parts"][number]): string | null {
  if (part.type === "text" || part.type === "reasoning") {
    return typeof part.text === "string" ? part.text : "";
  }

  
  const maybe = part as { text?: unknown; content?: unknown };
  if (typeof maybe.text === "string") return maybe.text;
  if (typeof maybe.content === "string") return maybe.content;
  return null;
}

export function toClientParts(parts: Message["parts"]): ClientMessagePart[] {
  const result: ClientMessagePart[] = [];

  for (const part of parts) {
    if (part.type === "text") {
      const text = partText(part) ?? "";
      result.push({ type: "text", text });
      continue;
    }

    if (part.type === "reasoning") {
      const text = partText(part) ?? "";
      if (text.length > 0) {
        result.push({ type: "reasoning", text });
      }
      continue;
    }

    if (isToolPart(part)) {
      result.push(mapToolPart(part));
    }
  }

  return result;
}

export function getMessageText(message: Message): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => ("text" in part && typeof part.text === "string" ? part.text : ""))
    .join("");
}


export function withSsePaintYields(
  body: ReadableStream<Uint8Array>,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  const pending: Uint8Array[] = [];
  let sourceDone = false;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (pending.length === 0 && !sourceDone) {
        const { done, value } = await reader.read();
        if (done) {
          sourceDone = true;
          if (buffer.length > 0) {
            pending.push(encoder.encode(buffer));
            buffer = "";
          }
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        for (;;) {
          const boundary = buffer.indexOf("\n\n");
          if (boundary === -1) break;
          pending.push(encoder.encode(buffer.slice(0, boundary + 2)));
          buffer = buffer.slice(boundary + 2);
        }
      }

      const next = pending.shift();
      if (!next) {
        controller.close();
        return;
      }

      controller.enqueue(next);
      
      
      if (pending.length > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

export function useChat(sessionId: string, initialMessages: Message[]) {
  const toolAbortRef = useRef(new AbortController());
  const consecutiveFailuresRef = useRef(0);
  const inFlightToolCallsRef = useRef(new Set<string>());
  const changeSetIdRef = useRef<string | null>(null);

  const transport = useMemo(() => {
    return new DefaultChatTransport<Message>({
      api: apiClient.chat.$url().toString(),
      headers() {
        const auth = getAuth();
        const headers: Record<string, string> = {};
        if (auth) {
          headers.Authorization = `Bearer ${auth.token}`;
        }
        return headers;
      },
      fetch: (async (input, init) => {
        const response = await globalThis.fetch(input, init);

        
        
        if (response.status === 401) {
          clearAuth();
          const message = await getErrorMessageFromResponse(response);
          throw new Error(message || AUTH_EXPIRED_MESSAGE);
        }

        if (!response.ok) {
          const message = await getErrorMessageFromResponse(response);
          throw new Error(message);
        }

        if (!response.body) {
          return response;
        }

        return new Response(withSsePaintYields(response.body), {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      }) as typeof fetch,
      prepareSendMessagesRequest({ messages }) {
        const message = messages[messages.length - 1];
        if (!message) throw new Error("No message to send");
        const metadata = messages.findLast(
          (m) => m.metadata?.mode && m.metadata?.model,
        )?.metadata;
        const previousMessage = messages[messages.length - 2];
        const requestMessages =
          message.role === "assistant" && previousMessage?.role === "user"
            ? [previousMessage, message]
            : [message];
        return {
          body: {
            id: sessionId,
            messages: requestMessages,
            mode: message.metadata?.mode ?? metadata?.mode,
            model: message.metadata?.model ?? metadata?.model,
          },
        };
      },
    });
  }, [sessionId]);

  const chat = useAiChat<Message>({
    id: sessionId,
    messages: initialMessages,
    transport,
    onToolCall({ toolCall }) {
      if (toolCall.dynamic) {
        return;
      }

      if (inFlightToolCallsRef.current.has(toolCall.toolCallId)) {
        return;
      }
      inFlightToolCallsRef.current.add(toolCall.toolCallId);

      const mode = chat.messages.at(-1)?.metadata?.mode ?? Mode.BUILD;
      const mutating = isMutatingTool(toolCall.toolName);
      const inputPath = pathFromToolInput(toolCall.input);

      if (mutating) {
        emitFileOperationStart({
          sessionId,
          toolName: toolCall.toolName,
          toolCallId: toolCall.toolCallId,
          changeSetId: changeSetIdRef.current ?? undefined,
          path: inputPath,
        });
      }

      void executeLocalTool(toolCall.toolName, toolCall.input, {
        mode,
        sessionId,
        changeSetId: changeSetIdRef.current ?? undefined,
        signal: toolAbortRef.current.signal,
      })
        .then((output) => {
          consecutiveFailuresRef.current = 0;
          publishToolOutputEvents({
            sessionId,
            toolName: toolCall.toolName,
            toolCallId: toolCall.toolCallId,
            output,
          });
          if (toolCall.toolName === "verifyProject" && output && typeof output === "object") {
            const verify = recordVerifyOutcome({
              sessionId,
              ok: (output as { ok?: boolean }).ok === true,
            });
            if (verify.haltAutoContinue) {
              emitRecoveryRequired({
                sessionId,
                reason: `Verification failed ${verify.verifyFailures} times this turn — stopping auto-continue. Inspect compactFailures, fix, or ask the user.`,
                toolName: "verifyProject",
                toolCallId: toolCall.toolCallId,
              });
            }
          }
          if (mutating) {
            emitFileOperationComplete({
              sessionId,
              toolName: toolCall.toolName,
              toolCallId: toolCall.toolCallId,
              changeSetId: changeSetIdRef.current ?? undefined,
              path: inputPath,
              ok: true,
            });
          }
          return chat.addToolOutput({
            tool: toolCall.toolName as keyof ChatTools,
            toolCallId: toolCall.toolCallId,
            output,
          });
        })
        .catch((error) => {
          consecutiveFailuresRef.current += 1;
          const message =
            error instanceof Error ? error.message : String(error);
          if (mutating) {
            emitFileOperationComplete({
              sessionId,
              toolName: toolCall.toolName,
              toolCallId: toolCall.toolCallId,
              changeSetId: changeSetIdRef.current ?? undefined,
              path: inputPath,
              ok: false,
              error: message,
            });
            emitRecoveryRequired({
              sessionId,
              reason: message,
              toolName: toolCall.toolName,
              toolCallId: toolCall.toolCallId,
              path: inputPath,
            });
          }
          return chat.addToolOutput({
            tool: toolCall.toolName as keyof ChatTools,
            toolCallId: toolCall.toolCallId,
            state: "output-error",
            errorText: message,
          });
        })
        .finally(() => {
          inFlightToolCallsRef.current.delete(toolCall.toolCallId);
        });
    },
    sendAutomaticallyWhen: ({ messages }) => {
      if (consecutiveFailuresRef.current >= MAX_CONSECUTIVE_TOOL_FAILURES) {
        return false;
      }
      if (shouldHaltAutoContinue(sessionId)) {
        return false;
      }
      if (toolAbortRef.current.signal.aborted) {
        return false;
      }

      const latestUserIndex = messages.findLastIndex(
        (message) => message.role === "user",
      );
      const completedToolCalls = messages
        .slice(Math.max(latestUserIndex, 0) + (latestUserIndex >= 0 ? 1 : 0))
        .flatMap((message) => message.parts)
        .filter((part) => {
          if (!isToolPart(part)) return false;
          const state = (part as { state?: string }).state;
          return state === "output-available" || state === "output-error";
        }).length;

      if (completedToolCalls >= MAX_AGENT_TOOL_ROUNDS) {
        return false;
      }

      return lastAssistantMessageIsCompleteWithToolCalls({
        messages,
      });
    },
  });

  const chatApiRef = useRef(chat);
  chatApiRef.current = chat;

  const stopAll = useCallback(() => {
    toolAbortRef.current.abort();
    toolAbortRef.current = new AbortController();
    inFlightToolCallsRef.current.clear();
    return chatApiRef.current.stop();
  }, []);

  const submit = useCallback(
    async (params: {
      userText: string;
      mode: ModeType;
      model: SupportedChatModelId;
    }) => {
      if (!getAuth()) {
        return Promise.reject(new Error(AUTH_REQUIRED_MESSAGE));
      }

      consecutiveFailuresRef.current = 0;
      chatApiRef.current.clearError();
      if (toolAbortRef.current.signal.aborted) {
        toolAbortRef.current = new AbortController();
      }

      
      const turn = await beginTurnChangeSet({
        cwd: process.cwd(),
        sessionId,
      });
      changeSetIdRef.current = turn.changeSetId;
      resetChangeTurn({
        sessionId,
        changeSetId: turn.changeSetId,
      });
      resetReadGuard(sessionId, process.cwd());
      resetTurnGuards(sessionId);

      return chatApiRef.current.sendMessage({
        text: params.userText,
        metadata: {
          mode: params.mode,
          model: params.model,
        },
      });
    },
    [sessionId],
  );

  const clearError = useCallback(() => {
    chatApiRef.current.clearError();
  }, []);

  return {
    messages: chat.messages,
    status: chat.status,
    error: chat.error,
    clearError,
    submit,
    abort: stopAll,
    interrupt: stopAll,
  };
}
