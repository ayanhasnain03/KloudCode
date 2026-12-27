import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";

export async function atomicWriteFile(
  absolutePath: string,
  content: string,
): Promise<void> {
  const dir = dirname(absolutePath);
  await mkdir(dir, { recursive: true });

  const tmp = join(
    dir,
    `.kloudcode-${randomBytes(8).toString("hex")}.tmp`,
  );

  try {
    await writeFile(tmp, content, "utf-8");
    await rename(tmp, absolutePath);
  } catch (error) {
    try {
      const { rm } = await import("node:fs/promises");
      await rm(tmp, { force: true });
    } catch {
      // ignore cleanup failures
    }
    throw error;
  }
}
