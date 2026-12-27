import { readFile } from "node:fs/promises";

const SAMPLE_BYTES = 8_192;

export function isBinaryBuffer(buf: Buffer): boolean {
  if (buf.length === 0) {
    return false;
  }

  const sample = buf.subarray(0, Math.min(buf.length, SAMPLE_BYTES));
  let suspicious = 0;

  for (let i = 0; i < sample.length; i++) {
    const b = sample[i]!;
    if (b === 0) {
      return true;
    }
    
    if (b < 7 || (b > 13 && b < 32)) {
      suspicious += 1;
    }
  }

  return suspicious / sample.length > 0.3;
}

export async function assertTextFile(absolutePath: string): Promise<Buffer> {
  const buf = await readFile(absolutePath);
  if (isBinaryBuffer(buf)) {
    throw new Error(
      `Refusing to process binary file: ${absolutePath}. Binary files are excluded from routine edits.`,
    );
  }
  return buf;
}

export function assertTextContent(content: string, label = "content"): void {
  if (content.includes("\0")) {
    throw new Error(`Refusing to write binary ${label} (contains NUL bytes)`);
  }
}
