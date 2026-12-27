const writeQueues = new Map<string, Promise<unknown>>();

export async function withPathLock<T>(
  absolutePath: string,
  fn: () => Promise<T>,
): Promise<T> {
  const key = absolutePath;
  const previous = writeQueues.get(key) ?? Promise.resolve();

  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  const queued = previous.catch(() => undefined).then(() => gate);
  writeQueues.set(key, queued);

  await previous.catch(() => undefined);

  try {
    return await fn();
  } finally {
    release();
    if (writeQueues.get(key) === queued) {
      writeQueues.delete(key);
    }
  }
}
