import { describe, expect, test } from "bun:test";

import { formatCreditsCheckError, isPolarAuthError } from "./billing-errors";

describe("billing errors", () => {
  test("detects Polar invalid_token responses", () => {
    const error = new Error(
      'API error occurred: Status 401\nBody: {"error": "invalid_token"}',
    );

    expect(isPolarAuthError(error)).toBe(true);
    expect(formatCreditsCheckError(error)).toEqual({
      status: 503,
      message:
        "Billing auth failed. Update POLAR_ACCESS_TOKEN in .env and restart the server.",
    });
  });

  test("detects statusCode 401 objects", () => {
    expect(isPolarAuthError({ statusCode: 401 })).toBe(true);
  });
});
