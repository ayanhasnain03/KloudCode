import { useLocation, useNavigate, useParams } from "react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BotMessage,
  UserMessage,
  ErrorMessage,
} from "../components/messages";
import type { InferResponseType } from "hono";
import { apiClient } from "../lib/api-client";
import z from "zod";
import { useToast } from "../providers/toast";
import { AUTH_REQUIRED_MESSAGE, getErrorMessage } from "../lib/http-errors";
import { SessionShell } from "../components/session-shell";

import {
  useChat,
  toClientParts,
  getMessageText,
  type Message,
} from "../hooks/use-chat";
import prettyMs from "pretty-ms";
import { Mode, type ModeType, type SupportedChatModelId } from "@kloud-code/shared";
import { useKeyboard } from "@opentui/react";

import { useKeyboardLayer } from "../providers/keyboard-layer";
import { writeLastSessionId, clearLastSessionId } from "../lib/last-session";
import { LoadingPanel } from "../components/spinner";
import { COPY } from "../lib/brand";
import { usePromptConfigMode, usePromptConfigModel } from "../providers/prompt-config";
import {
  getChangeTurnState,
  resumeSessionJournal,
  restoreLatestChangeSet,
} from "../lib/changes";

type SessionData = InferResponseType<typeof apiClient.sessions[":id"]["$get"], 200>;

const sessionLocationSchema = z.object({
  session: z.custom<SessionData>(
    (val) =>
      val != null &&
      typeof val === "object" &&
      "id" in val &&
      typeof val.id === "string",
  ),
  initialPrompt: z
    .object({
      message: z.string(),
      mode: z.custom<ModeType>(),
      model: z.custom<SupportedChatModelId>(),
    })
    .optional(),
});

function ChatMessage({
  msg,
  isStreaming,
  interrupted,
}: {
  msg: Message;
  isStreaming: boolean;
  interrupted?: boolean;
}) {
  if (msg.role === "user") {
    const text = getMessageText(msg);
    return (
      <UserMessage message={text} mode={msg.metadata?.mode ?? Mode.BUILD} />
    );
  }

  return (
    <BotMessage
      parts={toClientParts(msg.parts)}
      model={msg.metadata?.model ?? "unknown"}
      mode={msg.metadata?.mode ?? Mode.BUILD}
      duration={
        msg.metadata?.durationMs != null
          ? prettyMs(msg.metadata.durationMs)
          : undefined
      }
      streaming={isStreaming}
      interrupted={interrupted}
    />
  );
}

function SessionChats({
  session,
  initialPrompt,
}: {
  session: SessionData;
  initialPrompt?: {
    message: string;
    mode: ModeType;
    model: SupportedChatModelId;
  };
}) {
  const [initialMessages] = useState(
    () => session.messages as unknown as Message[],
  );

  const { isTopLayer } = useKeyboardLayer();
  const fallbackMode = usePromptConfigMode();
  const fallbackModel = usePromptConfigModel();

  const { messages, status, error, clearError, submit, abort, interrupt } =
    useChat(session.id, initialMessages);
  const submittedInitialPromptRef = useRef(false);
  const toast = useToast();
  const lastErrorRef = useRef<string | null>(null);
  const abortRef = useRef(abort);
  const submitRef = useRef(submit);
  abortRef.current = abort;
  submitRef.current = submit;

  
  
  useEffect(() => {
    return () => {
      void abortRef.current();
    };
  }, []);

  
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const resumed = await resumeSessionJournal({ sessionId: session.id });
        if (cancelled) return;
        if (resumed.recoveredPending > 0) {
          toast.info(
            `Recovered ${resumed.recoveredPending} interrupted edit${
              resumed.recoveredPending === 1 ? "" : "s"
            }`,
          );
        } else if (resumed.fileCount > 0) {
          toast.info(
            `Resumed ${resumed.fileCount} journaled change${
              resumed.fileCount === 1 ? "" : "s"
            } · ctrl+z to restore`,
          );
        }
      } catch {
        // Journal hydrate is best-effort; chat still works without it.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session.id, toast]);

  useEffect(() => {
    if (
      !initialPrompt ||
      submittedInitialPromptRef.current ||
      messages.length > 0
    ) {
      return;
    }
    submittedInitialPromptRef.current = true;
    void submitRef.current({
      userText: initialPrompt.message,
      mode: initialPrompt.mode,
      model: initialPrompt.model,
    }).catch((err) => {
      toast.error(err instanceof Error ? err.message : AUTH_REQUIRED_MESSAGE);
    });
  }, [initialPrompt, messages.length, toast]);

  useEffect(() => {
    if (!error) {
      lastErrorRef.current = null;
      return;
    }
    if (lastErrorRef.current === error.message) return;
    lastErrorRef.current = error.message;
    toast.error(error.message);
  }, [error, toast]);

  
  
  const isBusy = status === "submitted" || status === "streaming";

  useKeyboard((key) => {
    if (key.name === "escape" && isTopLayer("base") && isBusy) {
      key.preventDefault();
      interrupt();
      return;
    }

    
    if (
      key.ctrl &&
      key.name === "z" &&
      isTopLayer("base") &&
      !isBusy
    ) {
      const state = getChangeTurnState();
      if (state.files.size === 0) return;
      key.preventDefault();
      void restoreLatestChangeSet({ sessionId: session.id })
        .then((result) => {
          const n = result.restored.length;
          const conflicts = result.conflicts.length;
          if (n === 0 && conflicts === 0) {
            toast.info("Nothing to restore");
            return;
          }
          if (conflicts > 0) {
            toast.error(
              `Restored ${n} · ${conflicts} conflict${conflicts === 1 ? "" : "s"} (kept newer content)`,
            );
            return;
          }
          toast.success(
            `Restored ${n} file${n === 1 ? "" : "s"} from journal`,
          );
        })
        .catch((err) => {
          toast.error(
            err instanceof Error ? err.message : "Restore failed",
          );
        });
    }
  });

  const handleSubmit = useCallback(
    (text: string, mode: ModeType, model: SupportedChatModelId) => {
      clearError();
      void submit({
        userText: text,
        mode,
        model,
      }).catch((err) => {
        toast.error(err instanceof Error ? err.message : AUTH_REQUIRED_MESSAGE);
      });
    },
    [submit, toast, clearError],
  );

  const lastMessage = messages[messages.length - 1];
  const showPendingAssistant =
    isBusy && (!lastMessage || lastMessage.role === "user");

  const pendingMode =
    lastMessage?.metadata?.mode ??
    initialPrompt?.mode ??
    fallbackMode;
  const pendingModel =
    lastMessage?.metadata?.model ??
    initialPrompt?.model ??
    fallbackModel;

  return (
    <SessionShell onSubmit={handleSubmit} loading={isBusy}>
      {messages.map((msg, index) => (
        <ChatMessage
          key={msg.id}
          msg={msg}
          isStreaming={isBusy && index === messages.length - 1}
          interrupted={
            status === "error" &&
            index === messages.length - 1 &&
            msg.role === "assistant"
          }
        />
      ))}

      {showPendingAssistant ? (
        <BotMessage
          parts={[]}
          model={String(pendingModel)}
          mode={pendingMode}
          streaming
          pending
        />
      ) : null}

      {error ? <ErrorMessage message={error.message} /> : null}
    </SessionShell>
  );
}

export function Session() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const toast = useToast();
  const navigate = useNavigate();
  const toastRef = useRef(toast);
  const navigateRef = useRef(navigate);
  toastRef.current = toast;
  navigateRef.current = navigate;

  const locationState = useMemo(() => {
    const parsed = sessionLocationSchema.safeParse(location.state);
    return parsed.success ? parsed.data : null;
  }, [location.state]);

  const [session, setSession] = useState<SessionData | null>(
    locationState?.session ?? null,
  );

  useEffect(() => {
    if (id) writeLastSessionId(id);
  }, [id]);

  useEffect(() => {
    if (locationState?.session) {
      setSession(locationState.session);
      return;
    }

    if (!id) {
      setSession(null);
      return;
    }

    setSession((current) => (current?.id === id ? current : null));

    let ignore = false;

    const fetchSession = async () => {
      try {
        const res = await apiClient.sessions[":id"]["$get"]({ param: { id } });
        if (!res.ok) {
          throw new Error(await getErrorMessage(res));
        }
        const next = await res.json();
        if (ignore) return;
        setSession(next);
      } catch (error) {
        if (ignore) return;
        toastRef.current.show({
          variant: "error",
          message:
            error instanceof Error
              ? error.message
              : "An unexpected error occurred",
        });
        setSession((current) => {
          if (current) return current;
          clearLastSessionId();
          navigateRef.current("/", { replace: true });
          return null;
        });
      }
    };
    fetchSession();
    return () => {
      ignore = true;
    };
  }, [id, locationState]);

  if (!session) {
    return (
      <SessionShell onSubmit={() => {}} inputDisabled={true}>
        <LoadingPanel message={COPY.loading.session} />
      </SessionShell>
    );
  }

  return (
    <SessionChats
      key={session.id}
      session={session}
      initialPrompt={locationState?.initialPrompt}
    />
  );
}
