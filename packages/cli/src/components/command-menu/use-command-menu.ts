import { useRef, useState, useMemo, type RefObject } from "react";
import { ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { getFilteredCommands } from "./filter-commands";
import type { Command } from "./types";
import { useKeyboardLayer } from "../../providers/keyboard-layer";

type UseCommandMenuReturn = {
  showCommandMenu: boolean;
  commandQuery: string;
  selectedIndex: number;
  scrollRef: RefObject<ScrollBoxRenderable | null>;
  handleContentChange: (text: string) => void;
  resolveCommand: (index: number) => Command | undefined;
  setSelectedIndex: (index: number) => void;
};

export function useCommandMenu(): UseCommandMenuReturn {
  const [textValue, setTextValue] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [showCommandMenu, setShowCommandMenu] = useState(false);
  const showCommandMenuRef = useRef(false);
  const { push, pop, isTopLayer } = useKeyboardLayer();
  
  
  const scrollRef = useRef<ScrollBoxRenderable>(null);

  const closeCommandMenu = () => {
    if (!showCommandMenuRef.current) return;
    showCommandMenuRef.current = false;
    setShowCommandMenu(false);
    pop("command");
  };

  const openCommandMenu = () => {
    if (showCommandMenuRef.current) return;
    showCommandMenuRef.current = true;
    setShowCommandMenu(true);
    push("command", () => {
      closeCommandMenu();
      return true;
    });
  };

  
  
  const commandQuery =
    showCommandMenu && textValue.startsWith("/")
      ? textValue.slice(1)
      : "";

  
  const filteredCommands = useMemo(
    () => getFilteredCommands(commandQuery),
    [commandQuery]
  );

  const handleContentChange = (text: string) => {
    setTextValue(text);

    
    setSelectedIndex(0);

    
    const scrollbox = scrollRef.current;
    if (scrollbox) {
      scrollbox.scrollTo(0);
    }

    
    
    const prefix = text.startsWith("/") ? text.slice(1) : null;
    const shouldShow = prefix !== null && !prefix.includes(" ");

    if (shouldShow) {
      openCommandMenu();
    } else {
      closeCommandMenu();
    }
  };

  const resolveCommand = (index: number): Command | undefined => {
    const command = filteredCommands[index];

    
    if (command) {
      closeCommandMenu();
    }

    return command;
  };

  useKeyboard((key) => {
    
    if (!showCommandMenu || !isTopLayer("command")) return;

    if (key.name === "escape") {
      key.preventDefault();
      closeCommandMenu();
    } else if (key.name === "up") {
      key.preventDefault();

      setSelectedIndex((i: number) => {
        const newIdx = Math.max(0, i - 1);

        
        
        const scrollbar = scrollRef.current;
        if (scrollbar && newIdx < scrollbar.scrollTop) {
          scrollbar.scrollTo(newIdx);
        }

        return newIdx;
      });
    } else if (key.name === "down") {
      key.preventDefault();

      setSelectedIndex((i: number) => {
        if (filteredCommands.length === 0) {
          return 0;
        }

        const newIdx = Math.min(filteredCommands.length - 1, i + 1);

        const scrollbar = scrollRef.current;
        const viewportHeight = scrollbar?.viewport?.height;
        if (scrollbar && viewportHeight != null) {
          
          const visibleEnd = scrollbar.scrollTop + viewportHeight - 1;

          
          if (newIdx > visibleEnd) {
            scrollbar.scrollTo(newIdx - viewportHeight + 1);
          }
        }

        return newIdx;
      });
    }
  });

  return {
    showCommandMenu,
    commandQuery,
    selectedIndex,
    scrollRef,
    handleContentChange,
    resolveCommand,
    setSelectedIndex,
  };
}
