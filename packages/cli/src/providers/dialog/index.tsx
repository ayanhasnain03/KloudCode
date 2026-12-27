import {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  useEffect,
  useRef,
} from "react";

import type { ReactNode } from "react";

import { TextAttributes, RGBA } from "@opentui/core";

import { useKeyboard, useTerminalDimensions } from "@opentui/react";

import type { DialogConfig } from "./types";
import { useKeyboardLayer } from "../keyboard-layer";
import { useTheme } from "../theme";
import { ConfirmDialogContent } from "../../components/dialogs/confirm-dialog";
import {
  registerUserConfirmHandler,
  type UserConfirmRequest,
} from "../../lib/tools/user-confirm";

export type DialogContextValue = {
  open: (config: DialogConfig) => void;
  close: () => void;
};

const DialogContext = createContext<DialogContextValue | null>(null);

export function useDialog(): DialogContextValue {
  const value = useContext(DialogContext);
  if (!value) throw new Error("useDialog must be used withing DialogProvider");
  return value;
}

export function DialogProvider({ children }: { children: ReactNode }) {
  const [currentDialog, setCurrentDialog] = useState<DialogConfig | null>(null);
  const currentDialogRef = useRef<DialogConfig | null>(null);
  currentDialogRef.current = currentDialog;
  const { push, pop } = useKeyboardLayer();

  const close = useCallback(() => {
    const prev = currentDialogRef.current;
    if (!prev) return;
    setCurrentDialog(null);
    pop("dialog");
    prev.onDismiss?.();
  }, [pop]);

  const open = useCallback(
    (config: DialogConfig) => {
      setCurrentDialog(config);
      push("dialog", () => {
        close();
        return true;
      });
    },
    [push, close],
  );

  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    registerUserConfirmHandler((request: UserConfirmRequest) => {
      return new Promise<boolean>((resolve) => {
        let settled = false;
        const finish = (value: boolean) => {
          if (settled) return;
          settled = true;
          resolve(value);
        };

        const closeWithoutDismiss = () => {
          if (!currentDialogRef.current) return;
          setCurrentDialog(null);
          pop("dialog");
        };

        openRef.current({
          title: request.title,
          description: request.message,
          hints: "y / enter approve · n / esc deny",
          width: 64,
          onDismiss: () => finish(false),
          children: (
            <ConfirmDialogContent
              detail={request.detail}
              onApprove={() => {
                finish(true);
                closeWithoutDismiss();
              }}
              onDeny={() => {
                finish(false);
                closeWithoutDismiss();
              }}
            />
          ),
        });
      });
    });

    return () => {
      registerUserConfirmHandler(null);
    };
  }, [pop]);

  const value = useMemo<DialogContextValue>(
    () => ({ open, close }),
    [open, close],
  );

  return (
    <DialogContext.Provider value={value}>
      {children}
      <Dialog currentDialog={currentDialog} close={close} />
    </DialogContext.Provider>
  );
}

type DialogProps = {
  currentDialog: DialogConfig | null;
  close: () => void;
};

function Dialog({ currentDialog, close }: DialogProps) {
  const { isTopLayer } = useKeyboardLayer();
  const { colors } = useTheme();
  const dimensions = useTerminalDimensions();

  useKeyboard((key) => {
    if (!currentDialog || !isTopLayer("dialog")) return;

    if (key.name === "escape") {
      close();
    }
  });

  const isOpen = currentDialog !== null;
  const dialogWidth = Math.min(
    currentDialog?.width ?? 56,
    dimensions.width - 8,
  );

  
  
  
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={isOpen ? dimensions.width : 0}
      height={isOpen ? dimensions.height : 0}
      justifyContent="center"
      alignItems="center"
      backgroundColor={isOpen ? RGBA.fromInts(0, 0, 0, 165) : undefined}
      zIndex={100}
      onMouseDown={() => close()}
    >
      {currentDialog && (
        <box
          width={dialogWidth}
          flexDirection="row"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <box width={1} backgroundColor={colors.primary} />

          <box
            flexGrow={1}
            flexDirection="column"
            backgroundColor={colors.dialogSurface}
            border
            borderStyle="rounded"
            borderColor={colors.border}
            paddingX={2}
            paddingY={1}
            gap={1}
          >
            <box
              flexDirection="row"
              alignItems="flex-start"
              justifyContent="space-between"
            >
              <box
                flexDirection="column"
                gap={0}
                flexGrow={1}
                overflow="hidden"
                minWidth={0}
              >
                <text attributes={TextAttributes.BOLD} fg={colors.text}>
                  {currentDialog.title}
                </text>
                <text fg={colors.textMuted} wrapMode="none" width="100%">
                  {currentDialog.description ?? ""}
                </text>
              </box>

              <text fg={colors.textDim}>esc</text>
            </box>

            <box height={1} width="100%" backgroundColor={colors.borderSoft} />

            <box flexGrow={1}>{currentDialog.children}</box>

            <box
              flexDirection="row"
              justifyContent="center"
              height={1}
              overflow="hidden"
              width="100%"
            >
              <text fg={colors.textDim} wrapMode="none" width="100%">
                {currentDialog.hints ?? ""}
              </text>
            </box>
          </box>
        </box>
      )}
    </box>
  );
}
