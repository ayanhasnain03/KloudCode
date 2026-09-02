import { useCallback } from "react";
import { useDialog } from "../../providers/dialog";import { useTheme } from "../../providers/theme";
import { DialogSearchList } from "../dialog-search-list";
import type { SupportedChatModelId } from "@kloud-code/shared";
import { COPY } from "../../lib/brand";
import { ClipText, DimText } from "../ui";

type ModelsDialogContentProps = {
  models: SupportedChatModelId[];
  onSelect: (model: SupportedChatModelId) => void;
};

export const ModelsDialogContent = ({
  models,
  onSelect,
}: ModelsDialogContentProps) => {
  const { colors } = useTheme();
  const dialog = useDialog();

  const handleSelect = useCallback(
    (model: SupportedChatModelId) => {
      onSelect(model);
      dialog.close();
    },
    [onSelect, dialog],
  );

  return (
    <DialogSearchList
      items={models}
      onSelect={handleSelect}
      filterFn={(item, query) =>
        item.toLowerCase().includes(query.toLowerCase())
      }
      renderItem={(model, isSelected) => {
        return (
          <box
            flexDirection="row"
            alignItems="center"
            justifyContent="space-between"
            width="100%"
            gap={1}
          >
            <box
              flexDirection="row"
              gap={1}
              alignItems="center"
              flexGrow={1}
              overflow="hidden"
            >
              <text
                selectable={false}
                fg={isSelected ? colors.primary : colors.textDim}
              >
                {isSelected ? "›" : "·"}
              </text>
              <ClipText tone={isSelected ? "body" : "muted"} bold={isSelected}>
                {model}
              </ClipText>
            </box>
          </box>
        );
      }}
      getKey={(model) => model}
      placeholder="Search models…"
      emptyText="No models match"
      footer={<DimText>{COPY.command.dialogHints}</DimText>}
    />
  );
};
