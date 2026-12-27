import { MAX_OUTPUT_CHARS } from "./limits";
import { truncate } from "./truncate";


export function boundToolOutput(
  output: unknown,
  maxChars: number = MAX_OUTPUT_CHARS,
): unknown {
  if (output == null) return output;
  if (typeof output === "string") {
    return truncate(output, maxChars);
  }
  if (typeof output !== "object") return output;

  try {
    const json = JSON.stringify(output);
    if (json.length <= maxChars) return output;
  } catch {
    return { truncated: true, message: "Tool output could not be serialized" };
  }

  if (Array.isArray(output)) {
    return output.slice(0, 50).map((item) => boundToolOutput(item, maxChars));
  }

  const obj = output as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === "string") {
      next[key] = truncate(value, Math.min(maxChars, 8_000));
    } else if (Array.isArray(value) && key === "compactFailures") {
      next[key] = value.slice(0, 12).map((line) =>
        typeof line === "string" ? truncate(line, 240) : line,
      );
    } else if (Array.isArray(value) && (key === "checks" || key === "files")) {
      next[key] = value.slice(0, 40).map((item) => boundToolOutput(item, maxChars));
    } else {
      next[key] = value;
    }
  }
  next.truncated = true;
  return next;
}
