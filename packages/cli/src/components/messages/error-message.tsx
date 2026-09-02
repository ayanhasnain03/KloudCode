import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";
import { useTheme } from "../../providers/theme";
import { MessageRail, PastelBadge } from "../ui";

type Props = {
  message: string;
};

export function ErrorMessage({ message }: Props) {
  const { width } = useTerminalDimensions();
  const { colors } = useTheme();
  const boxWidth = Math.min(Math.max(width - 16, 52), 76);

  return (
    <box flexDirection="row" gap={1} width={boxWidth}>
      <MessageRail color={colors.error} />

      <box flexDirection="column" flexGrow={1} gap={1}>
        <PastelBadge label="issue" tone="error" />
        <text fg={colors.text} wrapMode="word" width="100%">
          {message}
        </text>
      </box>
    </box>
  );
}
