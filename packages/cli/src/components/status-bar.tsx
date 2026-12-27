import { useTheme } from "../providers/theme";
import {
  usePromptConfigMode,
  usePromptConfigModel,
} from "../providers/prompt-config";
import { useSessionLoading } from "../providers/session-loading";
import { Mode } from "@kloud-code/shared";
import { ClipText, Kbd, PastelBadge } from "./ui";
import { COPY, getModeBadge } from "../lib/brand";

interface Props {
  loading?: boolean;
}

type HintSlot = {
  keys: string;
  label: string;
};

const HINT_SLOT_COUNT = 3;

function Hint({ keys, label }: HintSlot) {
  const { colors } = useTheme();

  if (!keys && !label) {
    return <box width={0} height={1} />;
  }

  return (
    <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
      {keys ? <Kbd>{keys}</Kbd> : null}
      <text fg={colors.textDim}>{label}</text>
    </box>
  );
}

export function StatusBar({ loading: loadingProp }: Props) {
  const sessionLoading = useSessionLoading();
  const loading = loadingProp ?? sessionLoading;
  const mode = usePromptConfigMode();
  const model = usePromptConfigModel();
  const { colors } = useTheme();

  const isBuild = mode === Mode.BUILD;
  const blank: HintSlot = { keys: "", label: "" };

  const hints: HintSlot[] = loading
    ? [
        { keys: "", label: COPY.loading.working },
        { keys: "esc", label: "stop" },
      ]
    : [
        { keys: "enter", label: "send" },
        { keys: "shift+enter", label: "line" },
        { keys: "tab", label: "mode" },
      ];

  return (
    <box
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
      width="100%"
      overflow="hidden"
      gap={1}
    >
      <box
        flexDirection="row"
        gap={1}
        alignItems="center"
        flexShrink={1}
        overflow="hidden"
        minWidth={0}
      >
        <PastelBadge
          label={getModeBadge(mode)}
          tone={isBuild ? "build" : "plan"}
        />
        <text fg={colors.textDim}>·</text>
        <ClipText tone="muted">{model}</ClipText>
      </box>

      <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
        {Array.from({ length: HINT_SLOT_COUNT }, (_, slot) => (
          <Hint key={`hint-${slot}`} {...(hints[slot] ?? blank)} />
        ))}
      </box>
    </box>
  );
}
