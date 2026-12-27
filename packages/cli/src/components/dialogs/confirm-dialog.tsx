import { useKeyboard } from "@opentui/react";

import { useTheme } from "../../providers/theme";
import { useKeyboardLayer } from "../../providers/keyboard-layer";

type ConfirmDialogContentProps = {
  detail?: string;
  onApprove: () => void;
  onDeny: () => void;
};

export function ConfirmDialogContent({
  detail,
  onApprove,
  onDeny,
}: ConfirmDialogContentProps) {
  const { colors } = useTheme();
  const { isTopLayer } = useKeyboardLayer();

  useKeyboard((key) => {
    if (!isTopLayer("dialog")) return;

    if (key.name === "y" || key.name === "return" || key.name === "enter") {
      onApprove();
      return;
    }
    if (key.name === "n") {
      onDeny();
    }
  });

  const truncated =
    detail && detail.length > 240 ? `${detail.slice(0, 237)}...` : detail;

  return (
    <box flexDirection="column" gap={1} width="100%">
      {truncated ? (
        <box
          flexDirection="column"
          width="100%"
          paddingX={1}
          paddingY={0}
          backgroundColor={colors.borderSoft}
        >
          <text fg={colors.text} wrapMode="word">
            {truncated}
          </text>
        </box>
      ) : null}
      <text fg={colors.textMuted}>
        Approve only if you intended this action.
      </text>
    </box>
  );
}
