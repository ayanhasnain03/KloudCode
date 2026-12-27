import { createMiddleware } from "hono/factory";

import type { AuthenticatedEnv } from "./require-auth";
import { formatCreditsCheckError } from "../lib/billing-errors";
import { getAvailableCreditsBalance } from "../lib/polar";

function creditsEnforced(): boolean {
  return process.env.CREDITS_ENFORCE !== "false";
}

export const requireCreditsBalance = createMiddleware<AuthenticatedEnv>(
  async (c, next) => {
    if (!creditsEnforced()) {
      await next();
      return;
    }

    try {
      const userId = c.get("userId");
      const creditsBalance = await getAvailableCreditsBalance(userId);

      if (creditsBalance <= 0) {
        return c.json(
          { error: "No credits left. Run /upgrade to get more." },
          402,
        );
      }

      await next();
    } catch (error) {
      const formatted = formatCreditsCheckError(error);
      console.error("Credits check failed", {
        status: formatted.status,
        message: formatted.message,
        error,
      });
      return c.json({ error: formatted.message }, formatted.status);
    }
  },
);
