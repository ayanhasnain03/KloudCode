import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import {
  convertToModelMessages,
  streamText,
  validateUIMessages,
  type InferUITools,
  type LanguageModelUsage,
  type UIMessage,
} from "ai";

import { db } from "@kloud-code/database";
import type { Prisma } from "@kloud-code/database";
import {
  getToolContracts,
  modeSchema,
  type ModeType,
  type ToolContracts,
} from "@kloud-code/shared";

import { buildSystemPrompt } from "../system-prompt";
import { requireAuth, type AuthenticatedEnv } from "../middleware/require-auth";
import { requireCreditsBalance } from "../middleware/require-credits";
import { isSupportedChatModel, resolveChatModel, type ResolvedModel } from "../lib/models";
import { calculateCreditsForUsage } from "../lib/credits";
import { ingestAiUsage } from "../lib/polar";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ChatMessageMetadata = {
  mode?: ModeType;
  model?: string;
  durationMs?: number;
  usage?: LanguageModelUsage;
};

type KloudCodeUIMessage = UIMessage<
  ChatMessageMetadata,
  never,
  InferUITools<ToolContracts>
>;

type ChatRequest = z.infer<typeof submitSchema>;

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function isUIMessage(value: unknown): value is KloudCodeUIMessage {
  return (
    value !== null &&
    typeof value === "object" &&
    "id" in value &&
    "parts" in value
  );
}

const submitSchema = z.object({
  id: z.string(),
  messages: z.array(z.custom<KloudCodeUIMessage>(isUIMessage)).min(1),
  mode: modeSchema,
  model: z.string().refine(isSupportedChatModel, "Invalid model"),
});

const submitValidator = zValidator("json", submitSchema, (result, c) => {
  if (!result.success) {
    return c.json({ error: result.error.message }, 400);
  }
});

// ---------------------------------------------------------------------------
// Message helpers
// ---------------------------------------------------------------------------

function loadStoredMessages(sessionMessages: unknown): KloudCodeUIMessage[] {
  if (!Array.isArray(sessionMessages)) {
    return [];
  }
  return sessionMessages as KloudCodeUIMessage[];
}

function withRequestMetadata(
  message: KloudCodeUIMessage,
  mode: ModeType,
  model: string,
): KloudCodeUIMessage {
  return {
    ...message,
    metadata: {
      ...message.metadata,
      mode,
      model,
    },
  };
}

/** Update an existing message by id, or append it if it is new. */
function mergeMessage(
  history: KloudCodeUIMessage[],
  incoming: KloudCodeUIMessage,
): KloudCodeUIMessage[] {
  const existingIndex = history.findIndex((message) => message.id === incoming.id);

  if (existingIndex === -1) {
    return [...history, incoming];
  }

  const updated = [...history];
  updated[existingIndex] = incoming;
  return updated;
}

function mergeIncomingMessages(
  storedMessages: KloudCodeUIMessage[],
  incomingMessages: KloudCodeUIMessage[],
  mode: ModeType,
  model: string,
): KloudCodeUIMessage[] {
  return incomingMessages.reduce(
    (history, message) =>
      mergeMessage(history, withRequestMetadata(message, mode, model)),
    storedMessages,
  );
}

function hasPendingToolCalls(message: KloudCodeUIMessage): boolean {
  return message.parts.some((part) => {
    const isToolPart =
      part.type.startsWith("tool-") || part.type === "dynamic-tool";

    if (!isToolPart) {
      return false;
    }

    const state = (part as { state?: string }).state;
    return state !== "output-available" && state !== "output-error";
  });
}

// ---------------------------------------------------------------------------
// Persistence & billing
// ---------------------------------------------------------------------------

async function saveSessionMessages(
  sessionId: string,
  userId: string,
  messages: KloudCodeUIMessage[],
) {
  await db.session.update({
    where: { id: sessionId, userId },
    data: {
      messages: messages as unknown as Prisma.InputJsonValue,
    },
  });
}

async function billChatMessageUsage(params: {
  userId: string;
  sessionId: string;
  messageId: string;
  resolvedModel: ResolvedModel;
  usage: LanguageModelUsage;
}) {
  const { userId, sessionId, messageId, resolvedModel, usage } = params;

  try {
    const billableUsage = calculateCreditsForUsage({
      provider: resolvedModel.provider,
      model: resolvedModel.modelId,
      usage,
    });

    await ingestAiUsage({
      externalCustomerId: userId,
      eventId: `chat-message:${messageId}`,
      credits: billableUsage.credits,
    });
  } catch (error) {
    console.error("Failed to ingest Polar AI usage for chat message", {
      error,
      sessionId,
      messageId,
      userId,
    });
  }
}

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------

const app = new Hono<AuthenticatedEnv>()
  .use(requireAuth)
  .post("/", requireCreditsBalance, submitValidator, async (c) => {
    const userId = c.get("userId");
    const { id, messages, mode, model } = c.req.valid("json") as ChatRequest;

    const session = await db.session.findUnique({
      where: { id, userId },
    });

    if (!session) {
      return c.json({ error: "Invalid session" }, 400);
    }

    const startTime = Date.now();
    const tools = getToolContracts(mode);
    const resolvedModel = resolveChatModel(model);
    const storedMessages = loadStoredMessages(session.messages);
    const conversation = mergeIncomingMessages(storedMessages, messages, mode, model);

    const validatedMessages = await validateUIMessages<KloudCodeUIMessage>({
      messages: conversation,
      tools,
    });

    const modelMessages = await convertToModelMessages(validatedMessages, { tools });

    let completedUsage: LanguageModelUsage | null = null;

    const result = streamText({
      model: resolvedModel.model,
      system: buildSystemPrompt(mode),
      messages: modelMessages,
      tools,
      providerOptions: resolvedModel.providerOptions as Parameters<
        typeof streamText
      >[0]["providerOptions"],
      onFinish: ({ totalUsage }) => {
        completedUsage = totalUsage;
      },
    });

    return result.toUIMessageStreamResponse<KloudCodeUIMessage>({
      originalMessages: validatedMessages,

      messageMetadata({ part }) {
        const metadata = { mode, model };

        if (part.type === "start") {
          return metadata;
        }

        if (part.type !== "finish") {
          return undefined;
        }

        return {
          ...metadata,
          durationMs: Date.now() - startTime,
          ...(completedUsage ? { usage: completedUsage } : {}),
        };
      },

      async onFinish(event) {
        if (event.isAborted) {
          return;
        }

        if (hasPendingToolCalls(event.responseMessage)) {
          return;
        }

        await saveSessionMessages(id, userId, event.messages);

        if (!completedUsage) {
          return;
        }

        await billChatMessageUsage({
          userId,
          sessionId: id,
          messageId: event.responseMessage.id,
          resolvedModel,
          usage: completedUsage,
        });
      },

      onError(error) {
        return error instanceof Error ? error.message : String(error);
      },
    });
  });

export default app;
