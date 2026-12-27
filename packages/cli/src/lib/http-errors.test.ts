import { describe, expect, test } from "bun:test";

import {
  AUTH_EXPIRED_MESSAGE,
  AUTH_REQUIRED_MESSAGE,
  getErrorMessage,
  messageForHttpStatus,
  parseErrorPayload,
} from "./http-errors";

describe("http error helpers", () => {
  test("parses JSON API error bodies", () => {
    expect(
      parseErrorPayload(
        JSON.stringify({ error: "Unauthorized. Please login to continue." }),
      ),
    ).toBe("Unauthorized. Please login to continue.");
  });

  test("maps 401 to a login hint", () => {
    expect(messageForHttpStatus(401)).toBe(AUTH_EXPIRED_MESSAGE);
    expect(messageForHttpStatus(401, "Unauthorized")).toBe(AUTH_EXPIRED_MESSAGE);
    expect(messageForHttpStatus(401, "Token revoked")).toBe("Token revoked");
  });

  test("getErrorMessage prefers JSON error for non-auth statuses", async () => {
    const message = await getErrorMessage({
      status: 500,
      statusText: "Internal Server Error",
      json: async () => ({ error: "Model unavailable" }),
    });
    expect(message).toBe("Model unavailable");
  });

  test("auth required copy is actionable", () => {
    expect(AUTH_REQUIRED_MESSAGE).toContain("/login");
  });
});
