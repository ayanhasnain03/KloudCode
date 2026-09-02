import { useMemo } from "react";
import { useChat as useAiChat } from "@ai-sdk/react"

import {

  DefaultChatTransport,
  type InferUITools,
  lastAssistantMessageIsCompleteWithToolCalls,
  type LanguageModelUsage,
  type UIMessage
} from "ai"

import { Mode, type ModeType, type SupportedChatModelId, type ToolContracts } from "@kloud-code/shared"
import { apiClient } from "../lib/api-client";
import { getAuth } from "../lib/auth";
import { executeLocalTool } from "../lib/local-tools";



export type ChatMessageMetadata = {
  mode?: ModeType;
  model?: SupportedChatModelId | string;
  durationMs?: number;
  usage?: LanguageModelUsage;
}


type ChatTools = {
  [Name in keyof InferUITools<ToolContracts>]: {
    input: InferUITools<ToolContracts>[Name]["input"];
    output: unknown
  }
}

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

export function toClientParts(parts: Message["parts"]): ClientMessagePart[] {
  const result: ClientMessagePart[] = [];

  for (const part of parts) {
    if (part.type === "text") {
      result.push({ type: "text", text: part.text });
    } else if (part.type === "reasoning") {
      result.push({ type: "reasoning", text: part.text });
    } else if (isToolPart(part)) {
      result.push(mapToolPart(part));
    }
  }

  return result;
}

export function useChat(sessionId: string, initialMessages: Message[]) {

  const transport = useMemo(() => {
    return new DefaultChatTransport<Message>({
      api: apiClient.chat.$url().toString(),
      headers() {
        const auth = getAuth();
        return auth ? {
          Authorization: `Bearer ${auth.token}`
        } : new Headers();
      },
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
        }
      }
    })
  }, [sessionId]);

  const chat = useAiChat<Message>({
    id: sessionId,
    messages: initialMessages,
    transport,
    onToolCall({ toolCall }) {
      const mode = chat.messages.at(-1)?.metadata?.mode ?? Mode.BUILD;

      void executeLocalTool(toolCall.toolName, toolCall.input, mode)
        .then((output) => chat.addToolOutput({
          tool: toolCall.toolName as keyof ChatTools,
          toolCallId: toolCall.toolCallId,
          output,
        })).catch((error) => chat.addToolOutput({
          tool: toolCall.toolName as keyof ChatTools,
          toolCallId: toolCall.toolCallId,
          state: "output-error",
          errorText: error instanceof Error ? error.message : String(error),
        }))
    },
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
  });


  return {
    messages: chat.messages,
    status: chat.status,
    error: chat.error,
    submit: (params: { userText: string; mode: ModeType; model: SupportedChatModelId }) => {
      return chat.sendMessage({
        text: params.userText,
        metadata: {
          mode: params.mode,
          model: params.model,
        },
      })
    },
    abort: chat.stop,
    interrupt: chat.stop,
  };
}
