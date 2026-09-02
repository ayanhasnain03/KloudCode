import {
  memo,
  useRef,
  type ReactNode,
} from "react";
import { InputBar } from "./input-bar";
import { usePromptConfigActions } from "../providers/prompt-config";
import { SessionLoadingContext } from "../providers/session-loading";
import type { ModeType, SupportedChatModelId } from "@kloud-code/shared";
import { BrandMark, Hairline } from "./ui";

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
}: Props) {
  return (
    <SessionLoadingContext.Provider value={loading}>
      <box
        flexDirection="column"
        flexGrow={1}
        width="100%"
        height="100%"
        paddingY={2}
        paddingX={2}
        gap={2}
      >
        {showChrome ? (
          <box flexDirection="column" gap={1} width="100%" flexShrink={0}>
            <BrandMark size="compact" />
            <Hairline />
          </box>
        ) : null}

        <scrollbox flexGrow={1} width="100%" stickyScroll stickyStart="bottom">
          <box gap={2}>{children}</box>
        </scrollbox>
        <SessionInput onSubmit={onSubmit} inputDisabled={inputDisabled} />
      </box>
    </SessionLoadingContext.Provider>
  );
}
