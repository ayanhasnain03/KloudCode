import { TextAttributes } from "@opentui/core";
import { useTheme } from "../../providers/theme";
import { PastelBadge } from "../ui";

type Props = {
  message: string;
};

export function ErrorMessage({ message }: Props) {
  const { colors } = useTheme();
  const cleaned = message.replace(/\s+/g, " ").trim();

  return (
    <box flexDirection="column" width="100%" minWidth={0} gap={1}>
      <box flexDirection="row" gap={1} alignItems="center">
        <box width={1} height={1} backgroundColor={colors.error} flexShrink={0} />
        <text fg={colors.text} attributes={TextAttributes.BOLD}>
          Issue
        </text>
        <PastelBadge label="error" tone="error" />
      </box>
      <box flexDirection="row" width="100%" minWidth={0}>
        <box width={2} flexShrink={0} />
        <box flexGrow={1} flexShrink={1} minWidth={0}>
          <text fg={colors.error} wrapMode="word" width="100%" content={cleaned} />
        </box>
      </box>
    </box>
  );
}
