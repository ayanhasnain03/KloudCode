import { useEffect, useState } from "react";
import { useTheme } from "../../providers/theme";
import { TextAttributes } from "@opentui/core";
import type { ClientMessagePart, ClientToolCallPart } from "../../hooks/use-chat";
import { Mode, type ModeType } from "@kloud-code/shared";
import type { ThemeColors } from "../../theme";
import { Spinner } from "../spinner";
import { MetaCaption, MutedText, PastelBadge } from "../ui";
import { BRAND, COPY, getModeBadge } from "../../lib/brand";
import {
  extractAppliedDiffs,
  formatDiffPreview,
  formatToolLines,
  isToolGroupActive,
  type AppliedDiffSummary,
} from "../../lib/tool-format";

type Props = {
  parts: ClientMessagePart[];
  model: string;
  mode: ModeType;
  duration?: string;
  streaming?: boolean;
  interrupted?: boolean;
  
  pending?: boolean;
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
    <box flexDirection="column" gap={0} width="100%">
      <box flexDirection="row" gap={1} alignItems="center">
        <text fg={colors.textDim}>{streaming ? "···" : "·"}</text>
        <MetaCaption>
          {streaming ? COPY.bot.reasoningActive : COPY.bot.reasoningDone}
        </MetaCaption>
      </box>
      {trimmed ? (
        <box width="100%" minWidth={0} flexShrink={1}>
          <text
            fg={colors.textMuted}
            wrapMode="word"
            width="100%"
            content={trimmed}
          />
        </box>
      ) : null}
    </box>
  );
}

function DiffBlock({
  diff,
  colors,
}: {
  diff: AppliedDiffSummary;
  colors: ThemeColors;
}) {
  const preview = formatDiffPreview(diff);
  return (
    <box
      flexDirection="column"
      gap={0}
      width="100%"
      minWidth={0}
      paddingX={1}
      border
      borderStyle="single"
      borderColor={colors.borderSoft}
      backgroundColor={colors.surface}
    >
      <text fg={colors.info} wrapMode="word" width="100%" content={preview} />
    </box>
  );
}

function ToolsBlock({
  tools,
  colors,
}: {
  tools: ClientToolCallPart[];
  colors: ThemeColors;
}) {
  const active = isToolGroupActive(tools);
  const body = formatToolLines(tools);
  const diffs = extractAppliedDiffs(tools);

  return (
    <box flexDirection="column" gap={1} width="100%" minWidth={0}>
      <box flexDirection="row" gap={1} alignItems="center">
        {active ? <Spinner active /> : null}
        <MetaCaption>
          {active ? COPY.bot.toolsRunning : COPY.bot.toolsDone}
        </MetaCaption>
      </box>
      <box
        marginTop={0}
        paddingX={1}
        border
        borderStyle="single"
        borderColor={colors.borderSoft}
        backgroundColor={colors.surface}
        width="100%"
        minWidth={0}
      >
        <text fg={colors.textMuted} wrapMode="word" width="100%" content={body || " "} />
      </box>
      {diffs.map((diff, index) => (
        <DiffBlock key={`${diff.path}-${index}`} diff={diff} colors={colors} />
      ))}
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
    <box width="100%" minWidth={0} flexShrink={1}>
      <text
        fg={interrupted ? colors.textMuted : colors.text}
        wrapMode="word"
        width="100%"
        content={`${cleaned}${showCursor ? "▋" : ""}`}
      />
    </box>
  );
}

function ThinkingRow({ colors }: { colors: ThemeColors }) {
  return (
    <box flexDirection="row" gap={1} alignItems="center" width="100%">
      <Spinner active />
      <text fg={colors.textMuted}>{COPY.loading.thinking}</text>
    </box>
  );
}

export function BotMessage({
  parts,
  model,
  mode,
  duration,
  streaming = false,
  interrupted = false,
  pending = false,
}: Props) {
  const { colors } = useTheme();
  const isBuild = mode === Mode.BUILD;

  const hasText = parts.some((p) => p.type === "text" && p.text.trim().length > 0);
  const hasTools = parts.some((p) => p.type === "tool-call");
  const hasReasoning = parts.some(
    (p) => p.type === "reasoning" && p.text.trim().length > 0,
  );
  const hasVisibleContent = hasText || hasTools || hasReasoning;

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

  const showThinking =
    pending || (streaming && !hasVisibleContent) || (streaming && hasCallingTool && !hasText);

  const statusLabel = interrupted
    ? COPY.bot.interrupted
    : streaming
      ? hasCallingTool
        ? COPY.bot.toolsRunning
        : COPY.bot.live
      : duration ?? null;

  const railColor = interrupted
    ? colors.error
    : streaming
      ? colors.info
      : colors.success;

  return (
    <box flexDirection="column" width="100%" minWidth={0} gap={1}>
      <box
        flexDirection="row"
        justifyContent="space-between"
        alignItems="center"
        width="100%"
        gap={1}
        overflow="hidden"
        minWidth={0}
      >
        <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
          <box width={1} height={1} backgroundColor={railColor} flexShrink={0} />
          <text fg={colors.text} attributes={TextAttributes.BOLD}>
            {BRAND.assistant}
          </text>
          <PastelBadge
            label={interrupted ? "stopped" : getModeBadge(mode)}
            tone={interrupted ? "error" : isBuild ? "build" : "plan"}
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

      <box flexDirection="row" width="100%" minWidth={0}>
        <box width={2} flexShrink={0} />
        <box flexDirection="column" gap={1} flexGrow={1} flexShrink={1} minWidth={0}>
          {showThinking && !hasText ? <ThinkingRow colors={colors} /> : null}

          {groups.map((group, groupIndex) => {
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
              return <ToolsBlock key={group.key} tools={tools} colors={colors} />;
            }

            const text = group.parts
              .filter(
                (p): p is Extract<ClientMessagePart, { type: "text" }> =>
                  p.type === "text",
              )
              .map((p) => p.text)
              .join("");
            const showCursor =
              streaming && cursorVisible && groupIndex === lastTextGroupIndex;

            return (
              <TextBlock
                key={group.key}
                text={text}
                showCursor={showCursor}
                interrupted={interrupted}
                colors={colors}
              />
            );
          })}

          {!streaming && !interrupted && !hasVisibleContent ? (
            <MutedText>{COPY.bot.empty}</MutedText>
          ) : null}

          {interrupted && hasVisibleContent ? (
            <MutedText>{COPY.bot.interrupted}</MutedText>
          ) : null}
        </box>
      </box>
    </box>
  );
}
