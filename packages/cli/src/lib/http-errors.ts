type ErrorResponse = {
  json: () => Promise<unknown>;
  text?: () => Promise<string>;
  status: number;
  statusText: string;
};

export const AUTH_REQUIRED_MESSAGE =
  "Sign in required. Run /login to continue.";

export const AUTH_EXPIRED_MESSAGE =
  "Session expired. Run /login to sign in again.";

export function isAuthErrorMessage(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("unauthorized") ||
    lower.includes("sign in") ||
    lower.includes("/login") ||
    lower.includes("401")
  );
}

export function parseErrorPayload(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    const data = JSON.parse(trimmed) as { error?: unknown; message?: unknown };
    if (typeof data.error === "string" && data.error.length > 0) {
      return data.error;
    }
    if (typeof data.message === "string" && data.message.length > 0) {
      return data.message;
    }
  } catch {
    
  }

  
  if (trimmed.length > 240) {
    return `${trimmed.slice(0, 237)}…`;
  }

  return trimmed;
}

function normalizeProviderNoise(message: string): string {
  if (/invalid_token|API error occurred:\s*Status 401/i.test(message)) {
    return "Billing auth failed. Update POLAR_ACCESS_TOKEN in .env and restart the server.";
  }

  return message
    .replace(/^API error occurred:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function messageForHttpStatus(
  status: number,
  bodyMessage?: string | null,
): string {
  if (status === 401) {
    return bodyMessage && !/^unauthorized\.?$/i.test(bodyMessage)
      ? normalizeProviderNoise(bodyMessage)
      : AUTH_EXPIRED_MESSAGE;
  }

  if (status === 402) {
    return bodyMessage ?? "No credits left. Run /upgrade to continue.";
  }

  if (status === 503 && bodyMessage) {
    return normalizeProviderNoise(bodyMessage);
  }

  if (bodyMessage) {
    return normalizeProviderNoise(bodyMessage);
  }

  return `Request failed (${status})`;
}

export async function getErrorMessage(response: ErrorResponse) {
  let bodyMessage: string | null = null;

  try {
    const data = (await response.json()) as { error?: string; message?: string };
    if (typeof data.error === "string" && data.error.length > 0) {
      bodyMessage = data.error;
    } else if (typeof data.message === "string" && data.message.length > 0) {
      bodyMessage = data.message;
    }
  } catch {
    // ignore invalid error payloads
  }

  if (response.status === 401 || response.status === 402) {
    return messageForHttpStatus(response.status, bodyMessage);
  }

  if (bodyMessage) {
    return bodyMessage;
  }

  return (
    response.statusText || `Request failed with status ${response.status}`
  );
}

export async function getErrorMessageFromResponse(response: Response) {
  let raw = "";
  try {
    raw = await response.clone().text();
  } catch {
    raw = "";
  }

  const bodyMessage = parseErrorPayload(raw);
  return messageForHttpStatus(response.status, bodyMessage);
}
