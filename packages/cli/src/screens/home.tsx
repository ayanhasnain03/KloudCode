import { useCallback } from "react";
import { useNavigate } from "react-router";
import { useTerminalDimensions } from "@opentui/react";
import { Header } from "../components/header";
import { InputBar } from "../components/input-bar";
import { HintRow, SectionLabel } from "../components/ui";
import { usePromptConfigActions } from "../providers/prompt-config";
import { useToast } from "../providers/toast";
import { isLoggedIn } from "../lib/auth";
import { AUTH_REQUIRED_MESSAGE } from "../lib/http-errors";
import { COPY } from "../lib/brand";
import { useTheme } from "../providers/theme";

export function Home() {
  const navigate = useNavigate();
  const toast = useToast();
  const { colors } = useTheme();
  const { getMode } = usePromptConfigActions();
  const { width } = useTerminalDimensions();
  const inputWidth = Math.min(Math.max(width - 8, 48), 84);

  const handleSubmit = useCallback(
    (text: string) => {
      if (!isLoggedIn()) {
        toast.error(AUTH_REQUIRED_MESSAGE);
        return;
      }

      navigate("/sessions/new", {
        state: {
          message: text,
          mode: getMode(),
        },
      });
    },
    [navigate, getMode, toast],
  );

  return (
    <box
      alignItems="center"
      justifyContent="center"
      flexGrow={1}
      gap={3}
      position="relative"
      width="100%"
      height="100%"
      backgroundColor={colors.background}
      paddingX={2}
    >
      <Header />

      <box width="100%" maxWidth={84} gap={2}>
        <box gap={1}>
          <SectionLabel>{COPY.homeSection.toUpperCase()}</SectionLabel>
          <InputBar width={inputWidth} onSubmit={handleSubmit} />
        </box>

        <box
          flexDirection="row"
          gap={2}
          paddingX={1}
          overflow="hidden"
          width="100%"
        >
          <HintRow keys="/" label={COPY.homeHints.commands} />
          <HintRow keys="@" label={COPY.homeHints.files} />
          <HintRow keys="tab" label={COPY.homeHints.mode} />
        </box>
      </box>
    </box>
  );
}
