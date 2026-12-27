import { useCallback, useEffect, useState } from "react";
import { format, formatDistanceToNowStrict, isThisYear, isToday, isYesterday } from "date-fns";
import { useNavigate, useParams } from "react-router";
import { useDialog } from "../../providers/dialog";
import { useToast } from "../../providers/toast";
import { useTheme } from "../../providers/theme";
import { apiClient } from "../../lib/api-client";
import { DialogSearchList } from "../dialog-search-list";
import type { InferResponseType } from "hono/client";
import { LoadingPanel } from "../spinner";
import { COPY } from "../../lib/brand";
import { ClipText, DimText, MutedText } from "../ui";

type SessionData = InferResponseType<(typeof apiClient.sessions)["$get"], 200>[number];

function formatSessionTime(value: string | Date): string {
  const date = new Date(value);

  if (isToday(date)) {
    const minutesAgo = (Date.now() - date.getTime()) / 60_000;
    if (minutesAgo < 1) return "just now";
    if (minutesAgo < 60) {
      return formatDistanceToNowStrict(date, { addSuffix: true });
    }
    return format(date, "h:mm a");
  }

  if (isYesterday(date)) return "Yesterday";

  if (isThisYear(date)) return format(date, "MMM d");

  return format(date, "MMM d, yyyy");
}

export const SessionDialog = () => {
  const [sessions, setSessions] = useState<SessionData[]>([]);
  const [loading, setLoading] = useState(true);
  const { close } = useDialog();
  const navigate = useNavigate();
  const { show } = useToast();
  const { colors } = useTheme();
  const { id: currentSessionId } = useParams<{ id: string }>();

  useEffect(() => {
    let ignore = false;

    const fetchSessions = async () => {
      try {
        const res = await apiClient.sessions.$get();
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          const message =
            body && typeof body === "object" && "error" in body && typeof body.error === "string"
              ? body.error
              : "Could not load sessions";
          throw new Error(message);
        }
        const data = await res.json();
        if (!ignore) {
          setSessions(Array.isArray(data) ? data : []);
          setLoading(false);
        }
      } catch (error) {
        if (!ignore) {
          show({
            variant: "error",
            message: error instanceof Error ? error.message : "Could not load sessions",
          });
          setLoading(false);
          close();
        }
      }
    };

    fetchSessions();
    return () => {
      ignore = true;
    };
  }, [close, show]);

  const handleSelect = useCallback(
    (session: SessionData) => {
      close();
      if (session.id === currentSessionId) return;
      navigate(`/sessions/${session.id}`);
    },
    [close, navigate, currentSessionId],
  );

  if (loading) {
    return (
      <box height={6} width="100%" justifyContent="center">
        <LoadingPanel message={COPY.loading.sessions} />
      </box>
    );
  }

  const emptyText =
    sessions.length === 0
      ? "No sessions yet — start one from the home screen"
      : "No matching sessions";

  return (
    <DialogSearchList
      items={sessions}
      onSelect={handleSelect}
      defaultSelectedKey={currentSessionId}
      filterFn={(session, query) =>
        session.title.toLowerCase().includes(query.toLowerCase())
      }
      renderItem={(session, isSelected) => {
        const isActive = session.id === currentSessionId;
        const time = formatSessionTime(session.updatedAt ?? session.createdAt);

        return (
          <box
            flexDirection="row"
            alignItems="center"
            justifyContent="space-between"
            width="100%"
            gap={1}
          >
            <box flexDirection="row" alignItems="center" gap={1} flexGrow={1} overflow="hidden" minWidth={0}>
              <box width={1} flexShrink={0}>
                <text
                  selectable={false}
                  fg={isActive ? colors.primary : colors.textDim}
                >
                  {isActive ? "●" : "·"}
                </text>
              </box>
              <ClipText tone={isSelected || isActive ? "body" : "muted"} bold={isSelected || isActive}>
                {session.title}
              </ClipText>
            </box>
            <box flexShrink={0}>
              <MutedText>{time}</MutedText>
            </box>
          </box>
        );
      }}
      getKey={(session) => session.id}
      placeholder="Search sessions…"
      emptyText={emptyText}
      footer={
        sessions.length > 0 ? (
          <DimText>
            {currentSessionId
              ? "● active · enter"
              : COPY.command.searchHints}
          </DimText>
        ) : undefined
      }
    />
  );
};
