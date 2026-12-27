import {
  memo,
  useRef,
  type ReactNode,
} from "react";
import { InputBar } from "./input-bar";
import { usePromptConfigActions } from "../providers/prompt-config";
import { SessionLoadingContext } from "../providers/session-loading";
import type { ModeType, SupportedChatModelId } from "@kloud-code/shared";
import { ChangeSetStrip } from "./change-set-strip";
import { BrandMark, Hairline } from "./ui";
import { useTheme } from "../providers/theme";

type Props = {
  children?: ReactNode;
  onSubmit: (
    text: string,
    mode: ModeType,
    model: SupportedChatModelId,
  ) => void;
  inputDisabled?: boolean;
  loading?: boolean;
  showChrome?: boolean;
  showChangeSet?: boolean;
};

const SessionInput = memo(function SessionInput({
  onSubmit,
  inputDisabled,
}: {
  onSubmit: Props["onSubmit"];
  inputDisabled: boolean;
}) {
  const { getMode, getModel } = usePromptConfigActions();
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;

  return (
    <box flexShrink={0} width="100%">
      <InputBar
        onSubmit={(text) =>
          onSubmitRef.current(text, getMode(), getModel())
        }
        disabled={inputDisabled}
      />
    </box>
  );
});

export function SessionShell({
  children,
  onSubmit,
  inputDisabled = false,
  loading = false,
  showChrome = true,
  showChangeSet = true,
}: Props) {
  const { colors } = useTheme();

  return (
    <SessionLoadingContext.Provider value={loading}>
      <box
        flexDirection="column"
        flexGrow={1}
        width="100%"
        height="100%"
        paddingY={1}
        paddingX={2}
        gap={1}
        backgroundColor={colors.background}
      >
        {showChrome ? (
          <box flexDirection="column" gap={0} width="100%" flexShrink={0}>
            <BrandMark size="compact" />
            <box height={1} />
            <Hairline />
          </box>
        ) : null}

        <scrollbox flexGrow={1} width="100%" stickyScroll stickyStart="bottom">
          <box flexDirection="column" gap={2} width="100%" minWidth={0} paddingY={1}>
            {children}
          </box>
        </scrollbox>

        {showChangeSet ? <ChangeSetStrip /> : null}
        <SessionInput onSubmit={onSubmit} inputDisabled={inputDisabled} />
      </box>
    </SessionLoadingContext.Provider>
  );
}
