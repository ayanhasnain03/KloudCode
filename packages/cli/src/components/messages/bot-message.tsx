import { useEffect, useState } from "react";
import { useTerminalDimensions } from "@opentui/react";
import { useTheme } from "../../providers/theme";
import { TextAttributes } from "@opentui/core";
import type { ClientMessagePart, ClientToolCallPart } from "../../hooks/use-chat";
import { Mode, type ModeType } from "@kloud-code/shared";
import type { ThemeColors } from "../../theme";
import { Spinner } from "../spinner";
import { Hairline, MessageRail, MetaCaption, MutedText, PastelBadge } from "../ui";
import { BRAND, COPY, getModeBadge } from "../../lib/brand";
import { formatToolLines, isToolGroupActive } from "../../lib/tool-format";

type Props = {
  parts: ClientMessagePart[];
  model: string;
  mode: ModeType;
  duration?: string;
  streaming?: boolean;
  interrupted?: boolean;
};

type PartGroup = {
  type: ClientMessagePart["type"];
  parts: ClientMessagePart[];
  key: string;
};

function groupConsecutiveParts(parts: ClientMessagePart[]): PartGroup[] {
  const groups: PartGroup[] = [];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;

    const lastGroup = groups[groups.length - 1];
    if (lastGroup && lastGroup.type === part.type) {
      lastGroup.parts.push(part);
    } else {
      groups.push({
        type: part.type,
        parts: [part],
        key: `group-${part.type}-${i}`,
      });
    }
  }

  return groups;
}

function useCursorBlink(active: boolean, intervalMs = 450) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (!active) {
      setVisible(true);
      return;
    }
    const id = setInterval(() => setVisible((v) => !v), intervalMs);
    return () => clearInterval(id);
  }, [active, intervalMs]);

  return active && visible;
}

function ReasoningBlock({
  text,
  streaming,
  colors,
}: {
  text: string;
  streaming: boolean;
  colors: ThemeColors;
}) {
  const trimmed = text.trim();
  if (!trimmed && !streaming) return null;

  return (
    <box flexDirection="column" gap={1}>
      <PastelBadge
        label={streaming ? COPY.bot.reasoningActive : COPY.bot.reasoningDone}
        tone="info"
      />
      <box paddingLeft={1}>
        <text fg={colors.textMuted} wrapMode="word" width="100%">
          {trimmed || " "}
        </text>
      </box>
    </box>
  );
}

/**
 * One stable box + one text node. Content updates in place — never mounts a
 * new row per tool call, which crashes OpenTUI during long tool runs.
 */
function ToolsBlock({
  tools,
  colors,
}: {
  tools: ClientToolCallPart[];
  colors: ThemeColors;
}) {
  const active = isToolGroupActive(tools);
  const body = formatToolLines(tools);

  return (
    <box flexDirection="column" gap={1}>
      <box flexDirection="row" gap={1} alignItems="center">
        {active ? <Spinner active /> : null}
        <PastelBadge
          label={active ? COPY.bot.toolsRunning : COPY.bot.toolsDone}
          tone={active ? "info" : "success"}
        />
      </box>
      <box
        paddingLeft={1}
        border
        borderStyle="single"
        borderColor={colors.borderSoft}
        paddingX={1}
        paddingY={0}
      >
        <text fg={colors.textMuted} wrapMode="word" width="100%">
          {body || " "}
        </text>
      </box>
    </box>
  );
}

function TextBlock({
  text,
  showCursor,
  interrupted,
  colors,
}: {
  text: string;
  showCursor: boolean;
  interrupted: boolean;
  colors: ThemeColors;
}) {
  const cleaned = text.replace(/\n{3,}/g, "\n\n");
  if (!cleaned && !showCursor) return null;

  return (
    <text
      fg={interrupted ? colors.textMuted : colors.text}
      wrapMode="word"
      width="100%"
    >
      {cleaned}
      {showCursor ? "▋" : ""}
    </text>
  );
}

export function BotMessage({
  parts,
  model,
  mode,
  duration,
  streaming = false,
  interrupted = false,
}: Props) {
  const { width } = useTerminalDimensions();
  const { colors } = useTheme();

  const boxWidth = Math.min(Math.max(width - 16, 52), 76);
  const isBuild = mode === Mode.BUILD;

  const hasText = parts.some((p) => p.type === "text" && p.text.length > 0);
  const hasParts = parts.length > 0;
  const isEmptyStreaming = streaming && !hasParts;
  const isEmptyInterrupted = interrupted && !hasParts;

  const hasCallingTool = parts.some(
    (p) => p.type === "tool-call" && p.status === "calling",
  );
  const cursorVisible = useCursorBlink(streaming && hasText && !hasCallingTool);

  const groups = groupConsecutiveParts(parts);
  const lastTextGroupIndex = (() => {
    for (let i = groups.length - 1; i >= 0; i--) {
      if (groups[i]?.type === "text") return i;
    }
    return -1;
  })();

  const statusLabel = interrupted
    ? COPY.bot.interrupted
    : streaming
      ? hasCallingTool
        ? COPY.bot.toolsRunning
        : COPY.bot.live
      : duration ?? null;

  return (
    <box flexDirection="row" gap={1} width={boxWidth}>
      <MessageRail color={interrupted ? colors.error : colors.info} />

      <box flexDirection="column" flexGrow={1} gap={2}>
        <box
          flexDirection="row"
          justifyContent="space-between"
          alignItems="center"
          width="100%"
          gap={1}
          overflow="hidden"
        >
          <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
            <text fg={colors.text} attributes={TextAttributes.BOLD}>
              {BRAND.assistant}
            </text>
            <PastelBadge
              label={interrupted ? "stopped" : getModeBadge(mode)}
              tone={
                interrupted ? "error" : isBuild ? "build" : "plan"
              }
            />
          </box>

          <box
            flexDirection="row"
            gap={1}
            alignItems="center"
            flexShrink={1}
            overflow="hidden"
            minWidth={0}
            justifyContent="flex-end"
          >
            {statusLabel ? <MetaCaption>{statusLabel}</MetaCaption> : null}
            {statusLabel ? <text fg={colors.textDim}>·</text> : null}
            <MetaCaption>{model}</MetaCaption>
          </box>
        </box>

        {isEmptyStreaming ? (
          <box flexDirection="row" gap={1} alignItems="center">
            <Spinner active />
            <MutedText>{COPY.loading.thinking}</MutedText>
          </box>
        ) : isEmptyInterrupted ? (
          <MutedText>{COPY.bot.empty}</MutedText>
        ) : (
          groups.map((group, groupIndex) => {
            if (group.type === "reasoning") {
              const text = group.parts
                .filter(
                  (p): p is Extract<ClientMessagePart, { type: "reasoning" }> =>
                    p.type === "reasoning",
                )
                .map((p) => p.text)
                .join("");
              const isLastGroup = groupIndex === groups.length - 1;

              return (
                <ReasoningBlock
                  key={group.key}
                  text={text}
                  streaming={streaming && isLastGroup}
                  colors={colors}
                />
              );
            }

            if (group.type === "tool-call") {
              const tools = group.parts.filter(
                (p): p is ClientToolCallPart => p.type === "tool-call",
              );
              return (
                <ToolsBlock key={group.key} tools={tools} colors={colors} />
              );
            }

            const text = group.parts
              .filter(
                (p): p is Extract<ClientMessagePart, { type: "text" }> =>
                  p.type === "text",
              )
              .map((p) => p.text)
              .join("");
            const showCursor =
              streaming &&
              cursorVisible &&
              groupIndex === lastTextGroupIndex;

            const showDivider =
              groupIndex > 0 &&
              groups[groupIndex - 1]?.type !== "text";

            return (
              <box key={group.key} flexDirection="column" gap={1}>
                {showDivider ? <Hairline /> : null}
                <TextBlock
                  text={text}
                  showCursor={showCursor}
                  interrupted={interrupted}
                  colors={colors}
                />
              </box>
            );
          })
        )}

        <box height={interrupted && hasParts ? 1 : 0}>
          <MutedText>
            {interrupted && hasParts ? COPY.bot.interrupted : " "}
          </MutedText>
        </box>
      </box>
    </box>
  );
}
