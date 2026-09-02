import { useCallback } from "react";
import { useNavigate } from "react-router";
import { useTerminalDimensions } from "@opentui/react";
import { Header } from "../components/header";
import { InputBar } from "../components/input-bar";
import { HintRow, SectionLabel } from "../components/ui";
import { usePromptConfigActions } from "../providers/prompt-config";
import { COPY } from "../lib/brand";

export function Home() {
  const navigate = useNavigate();
  const { getMode } = usePromptConfigActions();
  const { width } = useTerminalDimensions();
  const inputWidth = Math.min(Math.max(width - 16, 52), 76);

  const handleSubmit = useCallback(
    (text: string) => {
      navigate("/sessions/new", {
        state: {
          message: text,
          mode: getMode(),
        },
      });
    },
    [navigate, getMode],
  );

  return (
    <box
      alignItems="center"
      justifyContent="center"
      flexGrow={1}
      gap={4}
      position="relative"
      width="100%"
      height="100%"
    >
      <Header />

      <box width="100%" maxWidth={76} gap={2}>
        <box gap={1}>
          <SectionLabel>{COPY.homeSection.toUpperCase()}</SectionLabel>
          <InputBar width={inputWidth} onSubmit={handleSubmit} />
        </box>

        <box flexDirection="row" gap={2} paddingX={1} overflow="hidden" width="100%">
          <HintRow keys="/" label={COPY.homeHints.commands} />
          <HintRow keys="@" label={COPY.homeHints.files} />
          <HintRow keys="tab" label={COPY.homeHints.mode} />
        </box>
      </box>
    </box>
  );
}
