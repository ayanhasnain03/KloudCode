import { DEFAULT_TIMEOUT_MS, MAX_OUTPUT_CHARS, MAX_TIMEOUT_MS } from "./limits";
import { truncate } from "./truncate";

async function readStream(
  stream: ReadableStream<Uint8Array> | null,
): Promise<string> {
  if (!stream) {
    return "";
  }

  return new Response(stream).text();
}

function shellInvocation(command: string): {
  cmd: string[];
  shellName: string;
} {
  if (process.platform === "win32") {
    const comspec = process.env.ComSpec || "cmd.exe";
    return {
      cmd: [comspec, "/d", "/s", "/c", command],
      shellName: "cmd",
    };
  }

  return {
    cmd: ["bash", "-c", command],
    shellName: "bash",
  };
}

export type ShellResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  cancelled: boolean;
  shell: string;
};

export async function runShellCommand(params: {
  command: string;
  cwd: string;
  timeout?: number;
  signal?: AbortSignal;
}): Promise<ShellResult> {
  if (params.signal?.aborted) {
    return {
      stdout: "",
      stderr: "Command cancelled before start",
      exitCode: null,
      timedOut: false,
      cancelled: true,
      shell: process.platform === "win32" ? "cmd" : "bash",
    };
  }

  const timeout = Math.min(
    Math.max(params.timeout ?? DEFAULT_TIMEOUT_MS, 1),
    MAX_TIMEOUT_MS,
  );

  const { cmd, shellName } = shellInvocation(params.command);
  const proc = Bun.spawn(cmd, {
    cwd: params.cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      TERM: "dumb",
    },
  });

  let timedOut = false;
  let cancelled = false;

  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill();
  }, timeout);

  const onAbort = () => {
    cancelled = true;
    proc.kill();
  };

  params.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      readStream(proc.stdout),
      readStream(proc.stderr),
      proc.exited,
    ]);

    return {
      stdout: truncate(stdout, MAX_OUTPUT_CHARS),
      stderr: truncate(stderr, MAX_OUTPUT_CHARS),
      exitCode,
      timedOut,
      cancelled,
      shell: shellName,
    };
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener("abort", onAbort);
  }
}
