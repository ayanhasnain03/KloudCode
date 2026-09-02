import {
  mkdir,
  readFile,
  readdir,
  stat,
  writeFile,
} from "node:fs/promises";

import {
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";

import {
  Mode,
  toolInputSchemas,
  type ModeType,
} from "@kloud-code/shared";

const MAX_FILE_SIZE = 10_000;
const MAX_RESULTS = 200;
const MAX_MATCHES = 50;
const MAX_OUTPUT = 20_000;
const DEFAULT_TIMEOUT = 30_000;

const PLAN_TOOLS = new Set<string>([
  "readFile",
  "listDirectory",
  "glob",
  "grep",
]);

function resolveInsideCwd(inputPath: string) {
  const cwd = process.cwd();
  const resolved = resolve(cwd, inputPath);
  const rel = relative(cwd, resolved);

  if (
    rel === ".." ||
    rel.startsWith(`..${sep}`) ||
    isAbsolute(rel)
  ) {
    throw new Error(
      "Path is outside the project directory",
    );
  }

  return {
    cwd,
    resolved,
    relativePath: rel || ".",
  };
}

function truncate(
  value: string,
  limit: number,
): string {
  if (value.length <= limit) {
    return value;
  }

  return `${value.slice(0, limit)}\n... (truncated, ${value.length} total chars)`;
}

async function readStream(
  stream: ReadableStream<Uint8Array> | null,
): Promise<string> {
  if (!stream) {
    return "";
  }

  return new Response(stream).text();
}

export async function executeLocalTool(
  toolName: string,
  input: unknown,
  mode: ModeType,
) {
  if (
    mode === Mode.PLAN &&
    !PLAN_TOOLS.has(toolName)
  ) {
    throw new Error(
      `Tool ${toolName} is not available in PLAN mode`,
    );
  }

  switch (toolName) {
    /**
     * READ FILE
     */
    case "readFile": {
      const { path } =
        toolInputSchemas.readFile.parse(input);

      const {
        resolved,
      } = resolveInsideCwd(path);

      const content = await readFile(
        resolved,
        "utf-8",
      );

      if (content.length > MAX_FILE_SIZE) {
        return {
          content: content.slice(
            0,
            MAX_FILE_SIZE,
          ),
          truncated: true,
          totalLength: content.length,
        };
      }

      return {
        content,
      };
    }

    /**
     * LIST DIRECTORY
     */
    case "listDirectory": {
      const { path } =
        toolInputSchemas.listDirectory.parse(input);

      const {
        cwd,
        resolved,
      } = resolveInsideCwd(path);

      const entries = await readdir(
        resolved,
      );

      const results: Array<{
        name: string;
        type: "file" | "directory";
      }> = [];

      for (const entry of entries) {
        // Hide internal/unnecessary directories.
        if (
          entry.startsWith(".") ||
          entry === "node_modules"
        ) {
          continue;
        }

        const entryPath = join(
          resolved,
          entry,
        );

        const info = await stat(
          entryPath,
        );

        results.push({
          name: entry,
          type: info.isDirectory()
            ? "directory"
            : "file",
        });
      }

      // Directories first, then files.
      // Alphabetically within each group.
      results.sort((a, b) => {
        if (a.type !== b.type) {
          return a.type === "directory"
            ? -1
            : 1;
        }

        return a.name.localeCompare(
          b.name,
        );
      });

      return {
        path:
          relative(cwd, resolved) || ".",
        entries: results,
      };
    }

    /**
     * GLOB
     */
    case "glob": {
      const {
        pattern,
        path,
      } =
        toolInputSchemas.glob.parse(input);

      const {
        cwd,
        resolved,
      } = resolveInsideCwd(path);

      const glob = new Bun.Glob(
        pattern,
      );

      const files: string[] = [];
      let truncated = false;

      for await (const match of glob.scan({
        cwd: resolved,
        dot: false,
        onlyFiles: true,
      })) {
        // Ignore dependencies and git data.
        if (
          match.includes("node_modules") ||
          match.includes(".git")
        ) {
          continue;
        }

        if (
          files.length >= MAX_RESULTS
        ) {
          truncated = true;
          break;
        }

        const absoluteMatch = resolve(
          resolved,
          match,
        );

        files.push(
          relative(
            cwd,
            absoluteMatch,
          ),
        );
      }

      files.sort();

      return {
        files,
        ...(truncated
          ? {
            truncated: true,
          }
          : {}),
      };
    }

    /**
     * GREP
     */
    case "grep": {
      const {
        pattern,
        path,
        include,
      } =
        toolInputSchemas.grep.parse(
          input,
        );

      const {
        cwd,
        resolved,
      } = resolveInsideCwd(path);

      const args: string[] = [
        "-rn",
        "--color=never",
        "--exclude-dir=node_modules",
        "--exclude-dir=.git",
        "-E",
      ];

      if (include) {
        args.push(
          `--include=${include}`,
        );
      }

      args.push(
        pattern,
        resolved,
      );

      const proc = Bun.spawn(
        ["grep", ...args],
        {
          cwd,
          stdout: "pipe",
          stderr: "pipe",
        },
      );

      const [
        stdout,
        stderr,
        exitCode,
      ] = await Promise.all([
        readStream(proc.stdout),
        readStream(proc.stderr),
        proc.exited,
      ]);

      /**
       * grep exit codes:
       *
       * 0 = matches found
       * 1 = no matches
       * 2+ = actual error
       */
      if (exitCode > 1) {
        throw new Error(
          `grep failed: ${stderr.trim()}`,
        );
      }

      if (!stdout.trim()) {
        return {
          matches: [],
          message: "No matches found",
        };
      }

      const lines =
        stdout.trim().split("\n");

      const matches: Array<{
        file: string;
        line: number;
        content: string;
      }> = [];

      let truncated = false;

      for (const line of lines) {
        if (
          matches.length >=
          MAX_MATCHES
        ) {
          truncated = true;
          break;
        }

        /**
         * Example grep output:
         *
         * src/index.ts:42:console.log("hello")
         *
         * Capture:
         * group 1 = file
         * group 2 = line number
         * group 3 = content
         */
        const match = line.match(
          /^(.+?):(\d+):(.*)$/,
        );

        if (!match) {
          continue;
        }

        matches.push({
          file: relative(
            cwd,
            match[1]!,
          ),
          line: Number(match[2]),
          content: match[3]!,
        });
      }

      return {
        matches,
        ...(truncated
          ? {
            truncated: true,
            totalMatches:
              lines.length,
          }
          : {}),
      };
    }

    /**
     * WRITE FILE
     */
    case "writeFile": {
      const {
        path,
        content,
      } =
        toolInputSchemas.writeFile.parse(
          input,
        );

      const {
        cwd,
        resolved,
      } = resolveInsideCwd(path);

      await mkdir(
        dirname(resolved),
        {
          recursive: true,
        },
      );

      await writeFile(
        resolved,
        content,
        "utf-8",
      );

      return {
        success: true as const,
        path: relative(
          cwd,
          resolved,
        ),
        bytesWritten:
          Buffer.byteLength(
            content,
            "utf-8",
          ),
      };
    }

    /**
     * EDIT FILE
     */
    case "editFile": {
      const {
        path,
        oldString,
        newString,
      } =
        toolInputSchemas.editFile.parse(
          input,
        );

      const {
        cwd,
        resolved,
      } = resolveInsideCwd(path);

      const content = await readFile(
        resolved,
        "utf-8",
      );

      const occurrences =
        content.split(oldString)
          .length - 1;

      if (occurrences === 0) {
        throw new Error(
          "oldString not found in file",
        );
      }

      if (occurrences > 1) {
        throw new Error(
          `oldString is ambiguous; found ${occurrences} matches`,
        );
      }

      const updatedContent =
        content.replace(
          oldString,
          newString,
        );

      await writeFile(
        resolved,
        updatedContent,
        "utf-8",
      );

      return {
        success: true as const,
        path: relative(
          cwd,
          resolved,
        ),
      };
    }

    /**
     * BASH
     */
    case "bash": {
      const {
        command,
        timeout = DEFAULT_TIMEOUT,
      } =
        toolInputSchemas.bash.parse(
          input,
        );

      const {
        resolved,
      } = resolveInsideCwd(".");

      const proc = Bun.spawn(
        [
          "bash",
          "-c",
          command,
        ],
        {
          cwd: resolved,

          stdout: "pipe",
          stderr: "pipe",

          env: {
            ...process.env,
            TERM: "dumb",
          },
        },
      );

      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;

        proc.kill();
      }, timeout);

      try {
        const [
          stdout,
          stderr,
          exitCode,
        ] = await Promise.all([
          readStream(proc.stdout),
          readStream(proc.stderr),
          proc.exited,
        ]);

        return {
          stdout: truncate(
            stdout,
            MAX_OUTPUT,
          ),

          stderr: truncate(
            stderr,
            MAX_OUTPUT,
          ),

          exitCode,

          timedOut,
        };
      } finally {
        clearTimeout(timer);
      }
    }

    /**
     * UNKNOWN TOOL
     */
    default: {
      throw new Error(
        `Unknown tool: ${toolName}`,
      );
    }
  }
}
