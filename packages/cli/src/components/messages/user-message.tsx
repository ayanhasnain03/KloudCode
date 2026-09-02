import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";
import { useTheme } from "../../providers/theme";
import type { ModeType } from "@kloud-code/shared";
import { Mode } from "@kloud-code/shared";
import { MessageRail, PastelBadge } from "../ui";
import { COPY, getModeBadge } from "../../lib/brand";

type Props = {
  message: string;
  mode: ModeType;
};

function cleanMessage(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

export function UserMessage({ message, mode }: Props) {
  const { width } = useTerminalDimensions();
  const { colors } = useTheme();
  const boxWidth = Math.min(Math.max(width - 16, 52), 76);
  const isBuild = mode === Mode.BUILD;
  const cleaned = cleanMessage(message);

  return (
    <box flexDirection="row" gap={1} width={boxWidth} paddingY={0}>
      <MessageRail color={colors.primary} />

      <box flexDirection="column" flexGrow={1} gap={1}>
        <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
          <text fg={colors.text} attributes={TextAttributes.BOLD}>
            {COPY.user.label}
          </text>
          <PastelBadge
            label={getModeBadge(mode)}
            tone={isBuild ? "build" : "plan"}
          />
        </box>

        <text fg={colors.text} wrapMode="word" width="100%">
          {cleaned}
        </text>
      </box>
    </box>
  );
}
