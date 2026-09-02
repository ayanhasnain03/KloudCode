import type { ClientToolCallPart } from "../hooks/use-chat";

export type ToolLine = {
  status: "calling" | "done" | "error";
  action: string;
  target: string;
  result?: string;
};

const TOOL_ACTIONS: Record<string, string> = {
  readFile: "Read",
  listDirectory: "List",
  glob: "Find",
  grep: "Search",
  writeFile: "Write",
  editFile: "Edit",
  bash: "Run",
};

function basename(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const parts = normalized.split("/");
  return parts[parts.length - 1] || path;
}

function quote(value: string): string {
  if (value.includes(" ") || value.includes('"')) {
    return `"${value.replace(/"/g, "'")}"`;
  }
  return value;
}

function truncate(value: string, maxLen: number): string {
  const oneLine = value.replace(/\s+/g, " ").trim();
  if (oneLine.length <= maxLen) return oneLine;
  return `${oneLine.slice(0, maxLen - 1)}…`;
}

function pickString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  return undefined;
}

export function describeToolInput(
  name: string,
  args: Record<string, unknown>,
): { action: string; target: string } {
  const action = TOOL_ACTIONS[name] ?? name.replace(/([A-Z])/g, " $1").trim();

  switch (name) {
    case "readFile":
    case "writeFile":
    case "editFile":
    case "listDirectory": {
      const path = pickString(args.path) ?? ".";
      return { action, target: path === "." ? "project root" : path };
    }
    case "glob": {
      const pattern = pickString(args.pattern) ?? "*";
      const path = pickString(args.path);
      return {
        action,
        target: path && path !== "." ? `${quote(pattern)} in ${path}` : quote(pattern),
      };
    }
    case "grep": {
      const pattern = pickString(args.pattern) ?? "";
      const path = pickString(args.path) ?? ".";
      return {
        action,
        target: `${quote(pattern)} in ${path === "." ? "project" : path}`,
      };
    }
    case "bash": {
      const description = pickString(args.description);
      const command = pickString(args.command);
      if (description) {
        return { action, target: description };
      }
      if (command) {
        return { action, target: truncate(command, 56) };
      }
      return { action, target: "shell command" };
    }
    default: {
      const path = pickString(args.path);
      if (path) return { action, target: path };
      const command = pickString(args.command);
      if (command) return { action, target: truncate(command, 56) };
      const first = Object.values(args).map(pickString).find(Boolean);
      return { action, target: first ? truncate(first, 56) : "" };
    }
  }
}

function parseResultObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // plain text result
  }
  return null;
}

function summarizeResult(
  name: string,
  raw: string | undefined,
  args: Record<string, unknown>,
): string | undefined {
  if (!raw) return undefined;

  if (name === "writeFile" || name === "editFile") {
    const path = pickString(args.path);
    return path ? `saved ${basename(path)}` : "saved";
  }

  const cleaned = raw
    .replace(/\u001b\[[0-9;]*m/g, "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .trim();

  if (!cleaned) return undefined;

  const parsed = parseResultObject(cleaned);

  if (parsed) {
    if (parsed.error && typeof parsed.error === "string") {
      return truncate(parsed.error, 64);
    }
    if (typeof parsed.content === "string") {
      const lines = parsed.content.split("\n").filter((line) => line.trim().length > 0);
      if (parsed.truncated === true) {
        return `${lines.length}+ lines (truncated)`;
      }
      return `${lines.length} line${lines.length === 1 ? "" : "s"}`;
    }
    if (Array.isArray(parsed.matches)) {
      return `${parsed.matches.length} match${parsed.matches.length === 1 ? "" : "es"}`;
    }
    if (Array.isArray(parsed.files)) {
      return `${parsed.files.length} file${parsed.files.length === 1 ? "" : "s"}`;
    }
    if (Array.isArray(parsed.entries)) {
      return `${parsed.entries.length} item${parsed.entries.length === 1 ? "" : "s"}`;
    }
    if (typeof parsed.stdout === "string" && parsed.stdout.trim()) {
      return truncate(parsed.stdout, 64);
    }
    if (typeof parsed.message === "string") {
      return truncate(parsed.message, 64);
    }
  }

  if (name === "bash") {
    const firstLine = cleaned.split("\n").find((line) => line.trim().length > 0);
    return firstLine ? truncate(firstLine, 64) : undefined;
  }

  const firstLine = cleaned.split("\n").find((line) => line.trim().length > 0);
  return firstLine ? truncate(firstLine, 64) : truncate(cleaned, 64);
}

export function toToolLine(tool: ClientToolCallPart): ToolLine {
  const { action, target } = describeToolInput(tool.name, tool.args);

  return {
    status: tool.status,
    action,
    target,
    result:
      tool.status === "error"
        ? truncate(tool.result ?? "failed", 64)
        : tool.status === "done"
          ? summarizeResult(tool.name, tool.result, tool.args)
          : undefined,
  };
}

function statusMark(status: ToolLine["status"]): string {
  if (status === "calling") return "…";
  if (status === "error") return "×";
  return "✓";
}

export function formatToolLines(tools: ClientToolCallPart[]): string {
  if (tools.length === 0) return "";

  return tools
    .map((tool) => {
      const line = toToolLine(tool);
      const mark = statusMark(line.status);
      const head = `${mark} ${line.action.padEnd(6)} ${line.target}`.trimEnd();
      if (line.result) {
        return `${head}\n    ${line.result}`;
      }
      return head;
    })
    .join("\n");
}

export function isToolGroupActive(tools: ClientToolCallPart[]): boolean {
  return tools.some((tool) => tool.status === "calling");
}
