import { useChangeSetStrip } from "../hooks/use-change-events";
import { useTheme } from "../providers/theme";
import { MetaCaption } from "./ui";

function basename(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const parts = normalized.split("/");
  return parts[parts.length - 1] || path;
}

export function ChangeSetStrip() {
  const { colors } = useTheme();
  const model = useChangeSetStrip();

  if (
    model.totals.files === 0 &&
    !model.verification &&
    !model.activeOperation &&
    !model.verifying
  ) {
    return null;
  }

  const filePreview = model.files
    .slice(0, 4)
    .map((f) => `${basename(f.path)}(+${f.additions}/-${f.deletions})`)
    .join(" · ");
  const more =
    model.files.length > 4 ? ` · +${model.files.length - 4} more` : "";

  const verify = model.verifying
    ? "verifying…"
    : model.verification == null
      ? model.needsVerify
        ? "needs verify"
        : null
      : model.verification.ok
        ? "verify ok"
        : "verify failed";

  const operating = model.activeOperation
    ? `${model.activeOperation.toolName}${
        model.activeOperation.path
          ? ` ${basename(model.activeOperation.path)}`
          : ""
      }…`
    : null;

  const verifyColor = model.verifying
    ? colors.textMuted
    : model.verification == null
      ? colors.textDim
      : model.verification.ok
        ? colors.success
        : colors.error;

  return (
    <box
      flexShrink={0}
      width="100%"
      minWidth={0}
      paddingX={1}
      border
      borderStyle="single"
      borderColor={colors.borderSoft}
      backgroundColor={colors.surface}
    >
      <box flexDirection="row" gap={1} width="100%" minWidth={0} overflow="hidden">
        <MetaCaption>changes</MetaCaption>
        <text fg={colors.textMuted} wrapMode="none">
          {model.totals.files} file{model.totals.files === 1 ? "" : "s"}
          {`  +${model.totals.additions} -${model.totals.deletions}`}
        </text>
        {operating ? (
          <text fg={colors.textMuted} wrapMode="none">
            · {operating}
          </text>
        ) : null}
        {verify ? (
          <text fg={verifyColor} wrapMode="none">
            · {verify}
          </text>
        ) : null}
        {model.totals.files > 0 ? (
          <text fg={colors.textDim} wrapMode="none">
            · ctrl+z restore
          </text>
        ) : null}
      </box>
      {filePreview ? (
        <text fg={colors.textDim} wrapMode="none" width="100%">
          {filePreview}
          {more}
        </text>
      ) : null}
    </box>
  );
}
