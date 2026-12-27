import { createHash } from "node:crypto";

export function contentHash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

export function assertExpectedHash(
  content: string,
  expectedHash: string | undefined,
  action: string,
): void {
  if (!expectedHash) {
    return;
  }

  const actual = contentHash(content);
  if (actual !== expectedHash) {
    throw new Error(
      `Stale file content: ${action} rejected because expectedHash does not match current file (file changed since last read)`,
    );
  }
}
