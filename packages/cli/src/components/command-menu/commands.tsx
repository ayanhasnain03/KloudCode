import { SessionDialog, ThemeDialogContent } from "../dialogs";
import type { Command, CommandContext } from "./types";
import { AgentsDialogContent } from "../dialogs/agents-dialog";
import { ModelsDialogContent } from "../dialogs/models-dialog";
import { SUPPORTED_CHAT_MODELS } from "@kloud-code/shared";
import { clearLastSessionId } from "../../lib/last-session";
import { performLogin } from "../../lib/oauth";
import { clearAuth, isLoggedIn } from "../../lib/auth";
import { onUpgradeCheckout, onBillingPortal } from "../../lib/upgrade";
import { BRAND, COPY } from "../../lib/brand";

export const COMMANDS: Command[] = [
  {
    name: "new",
    value: "/new",
    description: "Start a fresh session with Klyro",
    action: (ctx) => {
      clearLastSessionId();
      ctx.navigate("/");
    },
  },

  {
    name: "sessions",
    value: "/sessions",
    description: "Browse and reopen past sessions",
    action: (ctx) => {
      if (!isLoggedIn()) {
        ctx.toast.error("Sign in to view your session history");
        return;
      }
      ctx.dialog.open({
        title: COPY.dialog.sessionsTitle,
        description: COPY.dialog.sessionsDescription,
        children: <SessionDialog />,
        hints: COPY.command.searchHints,
        width: 72,
      });
    },
  },

  {
    name: "history",
    value: "/history",
    description: "Browse and reopen past sessions",
    action: (ctx) => {
      if (!isLoggedIn()) {
        ctx.toast.error("Sign in to view your session history");
        return;
      }
      ctx.dialog.open({
        title: COPY.dialog.sessionsTitle,
        description: COPY.dialog.sessionsDescription,
        children: <SessionDialog />,
        hints: COPY.command.searchHints,
        width: 72,
      });
    },
  },

  {
    name: "workflow",
    value: "/workflow",
    description: "Switch between Build and Plan modes",
    action: (ctx) => {
      ctx.dialog.open({
        title: COPY.dialog.workflowTitle,
        description: COPY.dialog.workflowDescription,
        children: (
          <AgentsDialogContent
            currentMode={ctx.mode}
            onSelect={ctx.setMode}
          />
        ),
      });
    },
  },

  {
    name: "agents",
    value: "/agents",
    description: "Switch between Build and Plan modes",
    action: (ctx) => {
      ctx.dialog.open({
        title: COPY.dialog.workflowTitle,
        description: COPY.dialog.workflowDescription,
        children: (
          <AgentsDialogContent
            currentMode={ctx.mode}
            onSelect={ctx.setMode}
          />
        ),
      });
    },
  },

  {
    name: "model",
    value: "/model",
    description: "Change the model Klyro uses",
    action: (ctx) => {
      ctx.dialog.open({
        title: COPY.dialog.modelTitle,
        description: COPY.dialog.modelDescription,
        children: (
          <ModelsDialogContent
            models={SUPPORTED_CHAT_MODELS.map((model) => model.id)}
            onSelect={ctx.setModel}
          />
        ),
        width: 44,
      });
    },
  },

  {
    name: "models",
    value: "/models",
    description: "Change the model Klyro uses",
    action: (ctx) => {
      ctx.dialog.open({
        title: COPY.dialog.modelTitle,
        description: COPY.dialog.modelDescription,
        children: (
          <ModelsDialogContent
            models={SUPPORTED_CHAT_MODELS.map((model) => model.id)}
            onSelect={ctx.setModel}
          />
        ),
        width: 44,
      });
    },
  },

  {
    name: "theme",
    value: "/theme",
    description: "Adjust colors and appearance",
    action: (ctx) => {
      ctx.dialog.open({
        title: COPY.dialog.themeTitle,
        description: COPY.dialog.themeDescription,
        children: <ThemeDialogContent />,
        width: 44,
      });
    },
  },

  {
    name: "login",
    value: "/login",
    description: "Sign in to sync sessions and settings",
    action: async (ctx) => {
      try {
        await performLogin();
        clearLastSessionId();
        ctx.toast.success("Signed in to Klyro");
        ctx.navigate("/");
      } catch (error) {
        const message = error instanceof Error ? error.message : "Sign in failed";
        ctx.toast.error(message);
      }
    },
  },

  {
    name: "logout",
    value: "/logout",
    description: "Sign out of your account",
    action: (ctx) => {
      clearAuth();
      clearLastSessionId();
      ctx.toast.success("Signed out");
      ctx.navigate("/");
    },
  },

  {
    name: "upgrade",
    value: "/upgrade",
    description: "Upgrade for higher usage limits",
    action: async (ctx) => {
      if (!isLoggedIn()) {
        ctx.toast.error("Sign in to upgrade your plan");
        return;
      }
      ctx.toast.info("Opening checkout…");
      try {
        await onUpgradeCheckout();
        ctx.toast.success("Checkout opened in your browser");
      } catch (error) {
        const message = error instanceof Error ? error.message : "Checkout failed";
        ctx.toast.error(message);
      }
    },
  },

  {
    name: "usage",
    value: "/usage",
    description: "View usage and billing",
    action: async (ctx) => {
      if (!isLoggedIn()) {
        ctx.toast.error("Sign in to view billing");
        return;
      }
      ctx.toast.info("Opening billing portal…");
      try {
        await onBillingPortal();
        ctx.toast.success("Billing portal opened in your browser");
      } catch (error) {
        const message = error instanceof Error ? error.message : "Billing portal failed";
        ctx.toast.error(message);
      }
    },
  },

  {
    name: "quit",
    value: "/quit",
    description: `Exit ${BRAND.name}`,
    action: (ctx: CommandContext) => {
      ctx.exit();
    },
  },

  {
    name: "exit",
    value: "/exit",
    description: `Exit ${BRAND.name}`,
    action: (ctx: CommandContext) => {
      ctx.exit();
    },
  },
];
