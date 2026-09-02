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
import { getErrorMessage } from "../lib/http-errors";
import { SessionShell } from "../components/session-shell";

import { useChat, toClientParts, type Message } from "../hooks/use-chat"
import prettyMs from "pretty-ms";
import { Mode, type ModeType, type SupportedChatModelId } from "@kloud-code/shared";
import { useKeyboard } from "@opentui/react";

import { useKeyboardLayer } from "../providers/keyboard-layer";
import { writeLastSessionId, clearLastSessionId } from "../lib/last-session";
import { LoadingPanel } from "../components/spinner";
import { COPY } from "../lib/brand";

type SessionData = InferResponseType<typeof apiClient.sessions[":id"]["$get"], 200>




const sessionLocationSchema = z.object({
  session: z.custom<SessionData>((val) => val != null && typeof val === "object" && "id" in val && typeof val.id === "string"),
  initialPrompt: z.object({
    message: z.string(),
    mode: z.custom<ModeType>(),
    model: z.custom<SupportedChatModelId>(),
  }).optional(),
})


function ChatMessage({
  msg,
  isStreaming,

}: {
  msg: Message
  isStreaming: boolean
}) {
  if (msg.role === "user") {
    const text = msg.parts.filter((p) => p.type === "text").map((p) => p.text).join("");
    return <UserMessage message={text} mode={msg.metadata?.mode ?? Mode.BUILD} />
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
    />
  )
}


function SessionChats({
  session,
  initialPrompt,
}: {
  session: SessionData,
  initialPrompt?: {
    message: string
    mode: ModeType
    model: SupportedChatModelId
  }
}) {
  const [initialMessages] = useState(() => session.messages as unknown as Message[])

  const { isTopLayer } = useKeyboardLayer();



  const { messages, status, submit, abort, interrupt } = useChat(session.id, initialMessages);
  const submittedInitialPromptRef = useRef(false);

  useEffect(() => {
    return () => {
      void abort();
    }
  }, [abort])

  useEffect(() => {
    if (!initialPrompt || submittedInitialPromptRef.current || messages.length > 0) {
      return;
    }
    submittedInitialPromptRef.current = true;
    submit({
      userText: initialPrompt.message,
      mode: initialPrompt.mode,
      model: initialPrompt.model,
    });
  }, [initialPrompt, messages.length, submit]);


  useKeyboard((key) => {
    if (key.name === "escape" && isTopLayer("base") && status === "streaming") {
      key.preventDefault();
      interrupt();
    }
  })

  const handleSubmit = useCallback((
    text: string,
    mode: ModeType,
    model: SupportedChatModelId,
  ) => {
    submit({
      userText: text,
      mode,
      model,
    });
  }, [submit]);

  const isStreaming = status === "streaming";

  return (
    <SessionShell onSubmit={handleSubmit} loading={isStreaming}>
      {
        messages.map((msg) => (
          <ChatMessage
            key={msg.id}
            msg={msg}
            isStreaming={status === "streaming"}
          />
        ))
      }
    </SessionShell>
  )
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

  const [session, setSession] = useState<SessionData | null>(locationState?.session ?? null);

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

    // Only clear when switching sessions — keep current UI while refetching.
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
          message: error instanceof Error ? error.message : "An unexpected error occurred",
        });
        setSession((current) => {
          // Stay put if the chat is already on screen (e.g. transient error mid-task).
          if (current) return current;
          // Cold start with a stale last-session id — go home cleanly.
          clearLastSessionId();
          navigateRef.current("/", { replace: true });
          return null;
        });
      }
    }
    fetchSession();
    return () => {
      ignore = true;
    }
  }, [id, locationState]);


  if (!session) {
    return (
      <SessionShell onSubmit={() => { }} inputDisabled={true}>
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
  )
}
