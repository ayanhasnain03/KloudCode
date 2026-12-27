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
  deleteFile: "Delete",
  moveFile: "Move",
  bash: "Run",
  getDiff: "Diff",
  getChangeSet: "Changes",
  listChangeSets: "History",
  restoreChanges: "Restore",
  applyPatch: "Patch",
  verifyProject: "Verify",
  inspectProject: "Inspect",
  findSymbols: "Symbols",
  goToDefinition: "Definition",
  findReferences: "References",
  createFile: "Create",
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
    case "deleteFile":
    case "listDirectory": {
      const path = pickString(args.path) ?? ".";
      return { action, target: path === "." ? "project root" : path };
    }
    case "moveFile": {
      const from = pickString(args.from) ?? "?";
      const to = pickString(args.to) ?? "?";
      return { action, target: `${from} → ${to}` };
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
    case "inspectProject": {
      const path = pickString(args.path) ?? ".";
      return { action, target: path === "." ? "project root" : path };
    }
    case "findSymbols": {
      const query = pickString(args.query) ?? "";
      return { action, target: quote(query) };
    }
    case "goToDefinition": {
      const name = pickString(args.name);
      if (name) return { action, target: quote(name) };
      const path = pickString(args.path) ?? "?";
      const line = typeof args.line === "number" ? args.line : "?";
      return { action, target: `${path}:${line}` };
    }
    case "findReferences": {
      const name = pickString(args.name);
      if (name) return { action, target: quote(name) };
      const path = pickString(args.path) ?? "?";
      const line = typeof args.line === "number" ? args.line : "?";
      return { action, target: `${path}:${line}` };
    }
    case "createFile": {
      const path = pickString(args.path) ?? ".";
      return { action, target: path };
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

  const cleaned = raw
    .replace(/\u001b\[[0-9;]*m/g, "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .trim();

  if (!cleaned) return undefined;

  const parsed = parseResultObject(cleaned);

  if (parsed) {
    if (
      parsed.diffSummary &&
      typeof parsed.diffSummary === "object" &&
      !Array.isArray(parsed.diffSummary)
    ) {
      const summary = parsed.diffSummary as Record<string, unknown>;
      const adds = typeof summary.additions === "number" ? summary.additions : 0;
      const dels = typeof summary.deletions === "number" ? summary.deletions : 0;
      const path =
        pickString(summary.path) ??
        pickString(args.path) ??
        pickString(args.to) ??
        "file";
      return `${basename(path)}  +${adds} -${dels}`;
    }

    if (name === "getChangeSet" && parsed.changeSet && typeof parsed.changeSet === "object") {
      const cs = parsed.changeSet as Record<string, unknown>;
      const totals =
        cs.totals && typeof cs.totals === "object"
          ? (cs.totals as Record<string, unknown>)
          : null;
      if (totals) {
        return `changeset ${totals.applied ?? 0} applied · ${totals.modifies ?? 0} edits`;
      }
    }

    if (name === "listChangeSets" && Array.isArray(parsed.changeSets)) {
      return `${parsed.changeSets.length} change set${
        parsed.changeSets.length === 1 ? "" : "s"
      }`;
    }

    if (name === "restoreChanges") {
      const restored = Array.isArray(parsed.restored) ? parsed.restored.length : 0;
      const conflicts = Array.isArray(parsed.conflicts) ? parsed.conflicts.length : 0;
      return `restored ${restored}` + (conflicts ? ` · ${conflicts} conflict(s)` : "");
    }

    if (name === "applyPatch" && Array.isArray(parsed.files)) {
      return `patched ${parsed.files.length} file${parsed.files.length === 1 ? "" : "s"}`;
    }

    if (name === "verifyProject" && Array.isArray(parsed.checks)) {
      const profile =
        typeof parsed.profile === "string" ? ` · ${parsed.profile}` : "";
      const early = parsed.stoppedEarly === true ? " · stopped early" : "";
      return parsed.ok === true
        ? `ok · ${parsed.checks.length} check${parsed.checks.length === 1 ? "" : "s"}${profile}`
        : `failed · ${parsed.checks.length} check${parsed.checks.length === 1 ? "" : "s"}${profile}${early}`;
    }

    if (name === "inspectProject" && Array.isArray(parsed.languages)) {
      const top = parsed.languages
        .slice(0, 3)
        .map((l) =>
          l && typeof l === "object" && "name" in l
            ? String((l as { name: unknown }).name)
            : null,
        )
        .filter(Boolean)
        .join(", ");
      return top ? `langs ${top}` : "project map";
    }

    if (name === "goToDefinition" && Array.isArray(parsed.definitions)) {
      const n = parsed.definitions.length;
      const sym = typeof parsed.name === "string" ? parsed.name : "symbol";
      return n === 0 ? `no def · ${sym}` : `${n} def${n === 1 ? "" : "s"} · ${sym}`;
    }

    if (name === "findReferences" && Array.isArray(parsed.references)) {
      const n = parsed.references.length;
      const sym = typeof parsed.name === "string" ? parsed.name : "symbol";
      return n === 0 ? `no refs · ${sym}` : `${n} ref${n === 1 ? "" : "s"} · ${sym}`;
    }

    if (name === "findSymbols" && Array.isArray(parsed.symbols)) {
      const engine =
        typeof parsed.engine === "string" ? ` · ${parsed.engine}` : "";
      return `${parsed.symbols.length} symbol${
        parsed.symbols.length === 1 ? "" : "s"
      }${engine}`;
    }

    if (name === "createFile") {
      const path = pickString(args.path);
      return path ? `created ${basename(path)}` : "created";
    }

    if (parsed.error && typeof parsed.error === "string") {
      return truncate(parsed.error, 64);
    }

    if (name === "writeFile" || name === "editFile") {
      const path = pickString(args.path);
      return path ? `saved ${basename(path)}` : "saved";
    }

    if (name === "deleteFile") {
      const path = pickString(args.path);
      return path ? `deleted ${basename(path)}` : "deleted";
    }

    if (name === "moveFile") {
      const to = pickString(args.to);
      return to ? `moved to ${basename(to)}` : "moved";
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
    if (parsed.cancelled === true) {
      return "cancelled";
    }
    if (parsed.timedOut === true) {
      return "timed out";
    }
    if (typeof parsed.exitCode === "number") {
      const stdout =
        typeof parsed.stdout === "string" ? truncate(parsed.stdout, 40) : "";
      if (parsed.exitCode !== 0) {
        return stdout
          ? `exit ${parsed.exitCode}: ${stdout}`
          : `exit ${parsed.exitCode}`;
      }
      if (stdout) {
        return stdout;
      }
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

export type AppliedDiffSummary = {
  path: string;
  operation: string;
  status: string;
  additions: number;
  deletions: number;
  preview: string;
  truncated: boolean;
};

function pushDiffSummary(
  diffs: AppliedDiffSummary[],
  summary: Record<string, unknown>,
  fallbackName: string,
): void {
  if (summary.status && summary.status !== "applied") return;

  const path = pickString(summary.path);
  const preview = pickString(summary.preview) ?? "";
  if (!path && !preview) return;

  diffs.push({
    path: path ?? "file",
    operation: pickString(summary.operation) ?? fallbackName,
    status: pickString(summary.status) ?? "applied",
    additions: typeof summary.additions === "number" ? summary.additions : 0,
    deletions: typeof summary.deletions === "number" ? summary.deletions : 0,
    preview,
    truncated: summary.truncated === true,
  });
}

export function extractAppliedDiffs(
  tools: ClientToolCallPart[],
): AppliedDiffSummary[] {
  const diffs: AppliedDiffSummary[] = [];

  for (const tool of tools) {
    if (tool.status !== "done" || !tool.result) continue;

    const parsed = parseResultObject(tool.result);
    if (!parsed) continue;

    if (
      parsed.diffSummary &&
      typeof parsed.diffSummary === "object" &&
      !Array.isArray(parsed.diffSummary)
    ) {
      pushDiffSummary(
        diffs,
        parsed.diffSummary as Record<string, unknown>,
        tool.name,
      );
    }

    
    if (Array.isArray(parsed.files)) {
      for (const file of parsed.files) {
        if (!file || typeof file !== "object") continue;
        const entry = file as Record<string, unknown>;
        if (
          entry.diffSummary &&
          typeof entry.diffSummary === "object" &&
          !Array.isArray(entry.diffSummary)
        ) {
          pushDiffSummary(
            diffs,
            entry.diffSummary as Record<string, unknown>,
            tool.name,
          );
        }
      }
    }
  }

  return diffs;
}

export function formatDiffPreview(diff: AppliedDiffSummary, maxLines = 16): string {
  const header = `${diff.path}  +${diff.additions} -${diff.deletions}  [${diff.operation}/${diff.status}]`;
  const lines = diff.preview.split("\n").slice(0, maxLines);
  const body = lines.join("\n");
  const more =
    diff.truncated || diff.preview.split("\n").length > maxLines
      ? "\n… (truncated)"
      : "";
  return body ? `${header}\n${body}${more}` : header;
}
