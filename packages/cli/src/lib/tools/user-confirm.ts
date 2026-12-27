export type UserConfirmRequest = {
  title: string;
  message: string;
  detail?: string;
};

export type UserConfirmHandler = (
  request: UserConfirmRequest,
) => Promise<boolean>;

let handler: UserConfirmHandler | null = null;
let inflight = false;

export function registerUserConfirmHandler(
  next: UserConfirmHandler | null,
): void {
  handler = next;
}

export async function requestUserConfirmation(
  request: UserConfirmRequest,
): Promise<boolean> {
  if (!handler) return false;
  if (inflight) return false;
  inflight = true;
  try {
    return await handler(request);
  } finally {
    inflight = false;
  }
}

export function resetUserConfirmForTests(): void {
  handler = null;
  inflight = false;
}
