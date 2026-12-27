import { TextAttributes } from "@opentui/core";
import { useTheme } from "../../providers/theme";
import type { ModeType } from "@kloud-code/shared";
import { Mode } from "@kloud-code/shared";
import { PastelBadge } from "../ui";
import { COPY, getModeBadge } from "../../lib/brand";

type Props = {
  message: string;
  mode: ModeType;
};

function cleanMessage(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

export function UserMessage({ message, mode }: Props) {
  const { colors } = useTheme();
  const isBuild = mode === Mode.BUILD;
  const cleaned = cleanMessage(message);

  return (
    <box flexDirection="column" width="100%" minWidth={0} gap={1}>
      <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
        <box width={1} height={1} backgroundColor={colors.primary} flexShrink={0} />
        <text fg={colors.text} attributes={TextAttributes.BOLD}>
          {COPY.user.label}
        </text>
        <PastelBadge
          label={getModeBadge(mode)}
          tone={isBuild ? "build" : "plan"}
        />
      </box>

      <box flexDirection="row" width="100%" minWidth={0}>
        <box width={2} flexShrink={0} />
        <box flexGrow={1} flexShrink={1} minWidth={0}>
          <text fg={colors.text} wrapMode="word" width="100%" content={cleaned} />
        </box>
      </box>
    </box>
  );
}
