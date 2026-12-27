import { useCallback, useEffect, useRef } from "react";
import { TextAttributes } from "@opentui/core";
import { useDialog } from "../../providers/dialog";
import { useTheme } from "../../providers/theme";
import { DialogSearchList } from "../dialog-search-list";
import { THEMES, type Theme } from "../../theme";
import { COPY } from "../../lib/brand";
import { DimText, MutedText } from "../ui";

function normalize(value: string): string {
  return value.toLowerCase().replace(/[\s-]/g, "");
}

export const ThemeDialogContent = () => {
  const dialog = useDialog();
  const { setTheme, previewTheme, currentTheme, colors } = useTheme();

  const originalThemeRef = useRef(currentTheme);
  const confirmedRef = useRef(false);

  useEffect(() => {
    return () => {
      if (!confirmedRef.current) {
        previewTheme(originalThemeRef.current)
      }
    }
  }, [previewTheme])

  const handleSelect = useCallback((theme: Theme) => {
    confirmedRef.current = true;
    setTheme(theme);
    dialog.close();
  }, [setTheme, dialog])

  const handleHighlight = useCallback((theme: Theme) => {
    previewTheme(theme)
  }, [previewTheme])

  const filterFn = useCallback(
    (theme: Theme, query: string) => normalize(theme.name).includes(normalize(query)),
    [],
  )

  const savedThemeName = originalThemeRef.current.name;
  const isPreviewing = currentTheme.name !== savedThemeName;

  return (
    <DialogSearchList
      items={THEMES}
      onSelect={handleSelect}
      onHighlight={handleHighlight}
      defaultSelectedKey={savedThemeName}
      filterFn={filterFn}
      renderItem={(theme, isSelected) => {
        const isActive = theme.name === savedThemeName;
        const nameColor = isSelected
          ? theme.colors.primary
          : isActive
            ? colors.text
            : colors.textMuted;

        return (
          <box
            flexDirection="row"
            alignItems="center"
            justifyContent="space-between"
            width="100%"
            gap={1}
          >
            <box flexDirection="row" gap={1} alignItems="center" flexGrow={1} overflow="hidden">
              <text
                selectable={false}
                fg={
                  isSelected
                    ? theme.colors.primary
                    : isActive
                      ? colors.primary
                      : colors.textDim
                }
              >
                {isSelected ? "›" : isActive ? "●" : "·"}
              </text>
              <text
                selectable={false}
                attributes={isSelected ? TextAttributes.BOLD : undefined}
                fg={nameColor}
              >
                {theme.name}
              </text>
            </box>

            {isActive && !isSelected && (
              <box flexShrink={0}>
                <MutedText>active</MutedText>
              </box>
            )}
          </box>
        );
      }}
      getKey={(theme) => theme.name}
      placeholder="Search themes…"
      emptyText="No themes match"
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
              {isPreviewing ? currentTheme.name : savedThemeName}
            </text>
          </box>
          <box flexShrink={0}>
            <DimText>{COPY.command.dialogHints}</DimText>
          </box>
        </box>
      }
    />
  )
}
