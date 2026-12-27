function hasStatusCode(
  error: unknown,
): error is { statusCode: number; message?: string } {
  return (
    typeof error === "object" &&
    error !== null &&
    "statusCode" in error &&
    typeof (error as { statusCode: unknown }).statusCode === "number"
  );
}

export function isPolarAuthError(error: unknown): boolean {
  if (hasStatusCode(error) && error.statusCode === 401) {
    return true;
  }

  const message = error instanceof Error ? error.message : String(error);
  return (
    /invalid_token/i.test(message) ||
    /API error occurred:\s*Status 401/i.test(message)
  );
}

export function formatCreditsCheckError(error: unknown): {
  status: 402 | 500 | 503;
  message: string;
} {
  if (isPolarAuthError(error)) {
    return {
      status: 503,
      message:
        "Billing auth failed. Update POLAR_ACCESS_TOKEN in .env and restart the server.",
    };
  }

  if (error instanceof Error && error.message.trim()) {
    return {
      status: 500,
      message: error.message,
    };
  }

  return {
    status: 500,
    message: "Billing check failed",
  };
}
