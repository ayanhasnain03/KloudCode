import { useCallback } from "react";
import { useDialog } from "../../providers/dialog";import { useTheme } from "../../providers/theme";
import { DialogSearchList } from "../dialog-search-list";
import { Mode, type ModeType } from "@kloud-code/shared";
import { COPY, getModeLabel, getModeMeta } from "../../lib/brand";
import { ClipText, DimText } from "../ui";

const AVAILABLE_MODES: ModeType[] = [Mode.BUILD, Mode.PLAN];

type AgentsDialogContentProps = {
  currentMode: ModeType;
  onSelect: (mode: ModeType) => void;
};

export const AgentsDialogContent = ({
  currentMode,
  onSelect,
}: AgentsDialogContentProps) => {
  const { colors } = useTheme();
  const dialog = useDialog();

  const handleSelect = useCallback(
    (nextMode: ModeType) => {
      onSelect(nextMode);
      dialog.close();
    },
    [onSelect, dialog],
  );

  const activeMeta = getModeMeta(currentMode);

  return (
    <DialogSearchList
      items={AVAILABLE_MODES}
      onSelect={handleSelect}
      defaultSelectedKey={currentMode}
      filterFn={(item, query) =>
        getModeLabel(item).toLowerCase().includes(query.toLowerCase())
      }
      renderItem={(mode, isSelected) => {
        const meta = getModeMeta(mode);
        const isActive = currentMode === mode;

        return (
          <box
            flexDirection="row"
            alignItems="center"
            width="100%"
            gap={1}
            overflow="hidden"
          >
            <box width={1} flexShrink={0}>
              <text
                selectable={false}
                fg={isSelected ? colors.primary : isActive ? colors.textMuted : colors.textDim}
              >
                {isSelected ? "›" : isActive ? "●" : "·"}
              </text>
            </box>
            <ClipText tone={isSelected ? "body" : "muted"} bold={isSelected}>
              {meta.label}
            </ClipText>
          </box>
        );
      }}
      getKey={(mode) => mode}
      placeholder="Filter workflows…"
      emptyText="No workflows match"
      footer={
        <box
          flexDirection="row"
          alignItems="center"
          justifyContent="space-between"
          width="100%"
          gap={1}
          overflow="hidden"
        >
          <box flexGrow={1} flexShrink={1} overflow="hidden" minWidth={0}>
            <text fg={colors.textMuted} wrapMode="none" width="100%">
              {activeMeta.label} · {activeMeta.description}
            </text>
          </box>
          <box flexShrink={0}>
            <DimText>{COPY.command.dialogHints}</DimText>
          </box>
        </box>
      }
    />
  );
};
