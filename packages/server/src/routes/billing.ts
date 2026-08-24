import { Hono } from "hono";

import { requireAuth, type AuthenticatedEnv } from "../middleware/require-auth";

import { createCheckoutUrl, createCustomerPortalUrl } from "../lib/polar";

const app = new Hono<AuthenticatedEnv>()
  // Polar redirects the browser here after checkout. This must stay public —
  // the redirect has no auth token.
  .get("/success", (c) => {
    return c.text("Payment successful. You can close this window and return to Kloud Code.");
  })
  .post("/checkout", requireAuth, async (c) => {
    const userId = c.get("userId");

    return c.json({ url: await createCheckoutUrl({ customerExternalId: userId, requestUrl: c.req.url }) });
  })
  .post("/portal", requireAuth, async (c) => {
    const userId = c.get("userId");
    return c.json({
      url: await createCustomerPortalUrl({
        customerExternalId: userId,
        requestUrl: c.req.url
      })
    });
  });

export default app;
