import { Mode, type ModeType } from "@kloud-code/shared";

export const BRAND = {
  name: "Klyro",
  monogram: "K",
  tagline: "Code with clarity.",
  description: "Write, debug, and ship from your terminal.",
  configDir: ".klyro",
  assistant: "Klyro",
  user: "You",
} as const;

export const COPY = {
  inputPlaceholder: "What should Klyro work on?",
  homeSection: "New session",
  homeHints: {
    commands: "commands",
    files: "files",
    mode: "mode",
  },
  loading: {
    session: "Opening workspace…",
    sessions: "Loading sessions…",
    starting: "Preparing session…",
    thinking: "Klyro is thinking…",
    working: "Klyro is working…",
  },
  bot: {
    empty: "No response text yet.",
    interrupted: "Stopped early",
    reasoningActive: "thinking",
    reasoningDone: "thought",
    toolsRunning: "working",
    toolsDone: "tools",
    live: "live",
  },
  user: {
    label: BRAND.user,
  },
  dialog: {
    sessionsTitle: "Past sessions",
    sessionsDescription: "Resume a conversation or search your history",
    workflowTitle: "Workflow",
    workflowDescription: "Choose how Klyro approaches your task",
    modelTitle: "Model",
    modelDescription: "Pick the intelligence behind Klyro",
    themeTitle: "Theme",
    themeDescription: "Set the look and feel of your workspace",
  },
  command: {
    dialogHints: "↑↓ · enter · esc",
    searchHints: "↑↓ · enter · / · esc",
  },
} as const;

const MODE_META: Record<
  ModeType,
  { label: string; badge: string; description: string }
> = {
  [Mode.BUILD]: {
    label: "Build",
    badge: "build",
    description: "Implement, edit files, and run commands",
  },
  [Mode.PLAN]: {
    label: "Plan",
    badge: "plan",
    description: "Explore options before writing code",
  },
};

export function getModeMeta(mode: ModeType) {
  return MODE_META[mode];
}

export function getModeLabel(mode: ModeType): string {
  return MODE_META[mode].label;
}

export function getModeBadge(mode: ModeType): string {
  return MODE_META[mode].badge;
}
