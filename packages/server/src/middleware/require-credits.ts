import { createMiddleware } from "hono/factory";

import type {
  AuthenticatedEnv
} from "./require-auth"

import {
  getAvailableCreditsBalance
} from "../lib/polar"

export const requireCreditsBalance = createMiddleware<AuthenticatedEnv>(async (c, next) => {
  try {
    const userId = c.get("userId");
    const creditsBalance = await getAvailableCreditsBalance(userId);


    if (creditsBalance <= 0) {
      return c.json({ error: "No credits, Run /upgrade to get more" }, 402);
    }

    await next();
  } catch (error) {
    if (error instanceof Error) {
      return c.json({ error: error.message }, 500);
    }
    return c.json({ error: "Internal server error" }, 500);
  }
})
