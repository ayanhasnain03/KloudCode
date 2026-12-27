import { z } from "zod";
import { tool } from "ai";

export const Mode = {
  BUILD: "BUILD",
  PLAN: "PLAN",
} as const;

export const modeSchema = z.enum([Mode.BUILD, Mode.PLAN]);

export type ModeType = (typeof Mode)[keyof typeof Mode];

export const READ_ONLY_TOOL_NAMES = [
  "readFile",
  "listDirectory",
  "glob",
  "grep",
  "inspectProject",
  "findSymbols",
  "goToDefinition",
  "findReferences",
] as const;


export const RECOVERY_TOOL_NAMES = [
  "getDiff",
  "getChangeSet",
  "listChangeSets",
  "pruneChangeSets",
] as const;

export const MUTATING_TOOL_NAMES = [
  "writeFile",
  "editFile",
  "createFile",
  "deleteFile",
  "moveFile",
  "bash",
  "restoreChanges",
  "applyPatch",
  "verifyProject",
] as const;

export const ALL_TOOL_NAMES = [
  ...READ_ONLY_TOOL_NAMES,
  ...RECOVERY_TOOL_NAMES,
  ...MUTATING_TOOL_NAMES,
] as const;

export type ReadOnlyToolName = (typeof READ_ONLY_TOOL_NAMES)[number];
export type RecoveryToolName = (typeof RECOVERY_TOOL_NAMES)[number];
export type MutatingToolName = (typeof MUTATING_TOOL_NAMES)[number];
export type ToolName = (typeof ALL_TOOL_NAMES)[number];

export function isReadOnlyTool(name: string): name is ReadOnlyToolName {
  return (READ_ONLY_TOOL_NAMES as readonly string[]).includes(name);
}

export function isRecoveryTool(name: string): name is RecoveryToolName {
  return (RECOVERY_TOOL_NAMES as readonly string[]).includes(name);
}

export function isMutatingTool(name: string): name is MutatingToolName {
  return (MUTATING_TOOL_NAMES as readonly string[]).includes(name);
}

export function isToolAllowedInMode(name: string, mode: ModeType): boolean {
  if (mode === Mode.PLAN) {
    return isReadOnlyTool(name);
  }
  return (ALL_TOOL_NAMES as readonly string[]).includes(name);
}

export const toolInputSchemas = {
  readFile: z.object({
    path: z.string().describe("Relative path to the file to read"),
    offset: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe(
        "Optional 1-based start line. Prefer omit + full read. Do not page line-by-line.",
      ),
    limit: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe(
        "Optional max lines (large chunk). Omit for a full read up to the server cap. Never use tiny limits like 1 repeatedly.",
      ),
  }),
  listDirectory: z.object({
    path: z.string().default(".").describe("Relative directory path to list"),
  }),
  glob: z.object({
    pattern: z.string().describe("Glob pattern to match files"),
    path: z.string().default(".").describe("Directory to search from"),
  }),
  grep: z.object({
    pattern: z.string().describe("Regex pattern to search for"),
    path: z.string().default(".").describe("Directory or file to search"),
    include: z.string().optional().describe("Optional glob for files to include"),
    caseInsensitive: z
      .boolean()
      .optional()
      .describe("Case-insensitive search"),
    context: z
      .number()
      .int()
      .min(0)
      .max(5)
      .optional()
      .describe("Lines of context before and after each match"),
  }),
  inspectProject: z.object({
    path: z
      .string()
      .default(".")
      .describe("Directory to inspect (defaults to project root)"),
  }),
  findSymbols: z.object({
    query: z
      .string()
      .describe("Symbol name or substring to find (functions, classes, exports, types)"),
    path: z.string().default(".").describe("Directory to search from"),
    include: z
      .string()
      .optional()
      .describe("Optional glob for files to include (e.g. **/*.{ts,tsx,py,go,rs})"),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe("Max symbol matches to return (default 40)"),
  }),
  goToDefinition: z.object({
    name: z
      .string()
      .optional()
      .describe("Symbol name to resolve. Omit when using path+line position lookup."),
    path: z
      .string()
      .optional()
      .describe(
        "File for position lookup, or directory scope when searching by name (default project root)",
      ),
    line: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("1-based line for position lookup (requires path)"),
    column: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("1-based column for position lookup (optional; defaults to first identifier on the line)"),
    include: z
      .string()
      .optional()
      .describe("Optional glob for files to include"),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe("Max definitions to return (default 40)"),
  }),
  findReferences: z.object({
    name: z
      .string()
      .optional()
      .describe("Symbol name to find references for. Omit when using path+line."),
    path: z
      .string()
      .optional()
      .describe(
        "File for position lookup, or directory scope when searching by name",
      ),
    line: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("1-based line for position lookup (requires path)"),
    column: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("1-based column for position lookup"),
    includeDefinitions: z
      .boolean()
      .optional()
      .describe("Include definition sites in the reference list (default false)"),
    include: z
      .string()
      .optional()
      .describe("Optional glob for files to include"),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe("Max references to return (default 40)"),
  }),
  writeFile: z.object({
    path: z.string().describe("Relative path to write"),
    content: z.string().describe("File contents"),
    expectedHash: z
      .string()
      .optional()
      .describe(
        "Optional sha256 hash from a prior readFile. Required when overwriting an existing file you previously read, to detect stale content.",
      ),
  }),
  editFile: z.object({
    path: z.string().describe("Relative path to edit"),
    oldString: z
      .string()
      .describe("Exact text to replace; must be unique unless replaceAll is true"),
    newString: z.string().describe("Replacement text"),
    replaceAll: z
      .boolean()
      .optional()
      .describe("Replace every occurrence of oldString (default false)"),
    expectedHash: z
      .string()
      .optional()
      .describe(
        "Optional sha256 hash from a prior readFile. Rejects the edit if the file changed.",
      ),
  }),
  createFile: z.object({
    path: z.string().describe("Relative path for the new file"),
    content: z.string().describe("File contents"),
  }),
  deleteFile: z.object({
    path: z.string().describe("Relative path to delete"),
    expectedHash: z
      .string()
      .optional()
      .describe(
        "Optional sha256 hash from a prior readFile. Rejects delete if the file changed.",
      ),
  }),
  moveFile: z.object({
    from: z.string().describe("Current relative path"),
    to: z.string().describe("Destination relative path"),
    overwrite: z
      .boolean()
      .optional()
      .describe("Allow replacing an existing destination file (default false)"),
  }),
  bash: z.object({
    command: z.string().describe("Shell command to run"),
    description: z.string().optional().describe("Short description of the command"),
    timeout: z.number().optional().describe("Timeout in milliseconds"),
    allowDangerous: z
      .boolean()
      .optional()
      .describe(
        "Skip the confirm dialog only after the user already approved this destructive command in chat (git reset --hard, git clean -fd, force push, rm -rf /, etc.). Default false — CLI prompts the user.",
      ),
  }),
  getDiff: z.object({
    path: z.string().describe("Relative path to diff against the change journal snapshot"),
    changeSetId: z
      .string()
      .optional()
      .describe("Optional change-set id; defaults to the latest for this session"),
  }),
  getChangeSet: z.object({
    changeSetId: z
      .string()
      .optional()
      .describe("Optional change-set id; defaults to the latest for this session"),
  }),
  listChangeSets: z.object({
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe("Max change sets to return (newest first; default 20)"),
  }),
  pruneChangeSets: z.object({
    keepChangeSets: z
      .number()
      .int()
      .min(1)
      .max(500)
      .optional()
      .describe(
        "Keep the newest N closed change sets for this project (default 20). Open sets are never removed.",
      ),
    maxAgeMs: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe(
        "Also prune closed change sets older than this age in ms (default 30 days). Open sets are never removed.",
      ),
  }),
  restoreChanges: z.object({
    changeSetId: z
      .string()
      .optional()
      .describe("Optional change-set id; defaults to the latest for this session"),
    path: z
      .string()
      .optional()
      .describe("Restore only this relative path when set"),
    operationId: z
      .string()
      .optional()
      .describe("Restore only this operation id when set"),
  }),
  applyPatch: z.object({
    patch: z
      .string()
      .describe(
        "Unified diff to apply (supports --- a/path / +++ b/path / @@ hunks). May include multiple files. Prefer editFile for single exact replacements.",
      ),
  }),
  verifyProject: z.object({
    checks: z
      .array(z.enum(["typecheck", "test", "lint", "build"]))
      .optional()
      .describe(
        "Explicit checks to run. When set, overrides profile. Prefer profile for normal checkpoints.",
      ),
    profile: z
      .enum(["quick", "standard", "full"])
      .optional()
      .describe(
        "Checkpoint profile when checks omitted: quick (typecheck→test→lint fallback), standard (typecheck+test), full (typecheck+test+lint+build). Default quick.",
      ),
    failFast: z
      .boolean()
      .optional()
      .describe(
        "Stop after the first failed/timed-out/cancelled check (default true).",
      ),
    timeout: z
      .number()
      .int()
      .min(1000)
      .max(180_000)
      .optional()
      .describe("Per-check timeout in milliseconds (default 60000)"),
  }),
} as const;

export const readOnlyToolContracts = {
  readFile: tool({
    description:
      "Read a file from the project. Prefer one full read (omit offset/limit). Use offset only to jump to a known line after grep/findSymbols. Do NOT page with limit=1 or repeated tiny windows — tiny limits are expanded/blocked. Returns contentHash for stale-edit checks.",
    inputSchema: toolInputSchemas.readFile,
  }),
  listDirectory: tool({
    description:
      "List entries in a directory under the current project directory. Hides dependency and VCS noise.",
    inputSchema: toolInputSchemas.listDirectory,
  }),
  glob: tool({
    description:
      "Find files matching a glob pattern under the current project directory. Respects ignore rules.",
    inputSchema: toolInputSchemas.glob,
  }),
  grep: tool({
    description:
      "Search file contents with a regular expression. Returns file paths, line numbers, and optional context.",
    inputSchema: toolInputSchemas.grep,
  }),
  inspectProject: tool({
    description:
      "Summarize project structure: languages, package manager, key top-level dirs, and package.json scripts. Use early for orientation without loading the whole repo.",
    inputSchema: toolInputSchemas.inspectProject,
  }),
  findSymbols: tool({
    description:
      "Find symbol definitions (functions, classes, methods, types, exports) by name substring. Uses Tree-sitter AST for TS/JS/Python/Go/Rust when available, with regex heuristics as fallback. Prefer this before broad grep when locating definitions. Use goToDefinition for exact name/position and findReferences for usages.",
    inputSchema: toolInputSchemas.findSymbols,
  }),
  goToDefinition: tool({
    description:
      "Jump to symbol definitions across the project via the Tree-sitter index (TS/JS/Python/Go/Rust). Pass name, or path+line(+column) to resolve the identifier at a position. Returns definition file/line/kind.",
    inputSchema: toolInputSchemas.goToDefinition,
  }),
  findReferences: tool({
    description:
      "Find references (usages) to a symbol across the project via the Tree-sitter index. Pass name, or path+line(+column) to resolve at a position. Prefer over broad grep for identifier usages.",
    inputSchema: toolInputSchemas.findReferences,
  }),
} as const;

export const buildToolContracts = {
  ...readOnlyToolContracts,
  writeFile: tool({
    description:
      "Create a new file or intentionally replace an entire file. Prefer editFile for surgical changes and createFile when the path must not already exist. Pass expectedHash when overwriting a file you previously read. Changes are journaled for Git-independent restore. Auto-formats with project Prettier/Biome when configured.",
    inputSchema: toolInputSchemas.writeFile,
  }),
  editFile: tool({
    description:
      "Replace exact text in a file. oldString must match uniquely unless replaceAll is true. Pass expectedHash from readFile to detect concurrent edits. Returns a compact diffSummary. Auto-formats with project Prettier/Biome when configured.",
    inputSchema: toolInputSchemas.editFile,
  }),
  createFile: tool({
    description:
      "Create a new file. Fails if the path already exists (unlike writeFile). Journaled for restore. Auto-formats with project Prettier/Biome when configured.",
    inputSchema: toolInputSchemas.createFile,
  }),
  deleteFile: tool({
    description:
      "Delete a file under the current project directory. Prefer expectedHash when deleting a previously read file. Original content is snapshotted for restore.",
    inputSchema: toolInputSchemas.deleteFile,
  }),
  moveFile: tool({
    description:
      "Rename or move a file within the project directory. Fails if destination exists unless overwrite is true. Journaled for reverse restore.",
    inputSchema: toolInputSchemas.moveFile,
  }),
  bash: tool({
    description:
      "Run a shell command in the current project directory. Use for tests, builds, typechecks, and git inspection. Destructive git/rm commands open a user confirm dialog; set allowDangerous true only if the user already approved in chat.",
    inputSchema: toolInputSchemas.bash,
  }),
  getDiff: tool({
    description:
      "Show the journaled diff for a file (snapshot vs current) without using Git. Use after edits to review what changed.",
    inputSchema: toolInputSchemas.getDiff,
  }),
  getChangeSet: tool({
    description:
      "List operations in the current (or specified) change set: creates, edits, deletes, renames, statuses, and totals.",
    inputSchema: toolInputSchemas.getChangeSet,
  }),
  listChangeSets: tool({
    description:
      "List recent journaled change sets for this session (ids, status, operation counts). Use to resume or pick a prior set before getChangeSet/getDiff/restoreChanges.",
    inputSchema: toolInputSchemas.listChangeSets,
  }),
  pruneChangeSets: tool({
    description:
      "Prune old closed journal change sets and garbage-collect orphan local snapshots under app data. Keeps the newest N closed sets (default 20) and removes aged ones. Open / in-use sets are never deleted. Use when local journal disk use is high; resume also auto-sweeps with the same defaults.",
    inputSchema: toolInputSchemas.pruneChangeSets,
  }),
  restoreChanges: tool({
    description:
      "Safely restore journaled changes using local snapshots (Git not required). Refuses to overwrite files modified externally. Multi-file rollback is best-effort, not OS-atomic.",
    inputSchema: toolInputSchemas.restoreChanges,
  }),
  applyPatch: tool({
    description:
      "Apply a unified diff patch to one or more files. Each file change is journaled. Rejects ambiguous or failed hunks rather than guessing. Prefer editFile for simple unique replacements. Auto-formats touched files with project Prettier/Biome when configured.",
    inputSchema: toolInputSchemas.applyPatch,
  }),
  verifyProject: tool({
    description:
      "Run targeted project verification from package.json scripts. Use profile quick after edits, standard before finishing multi-file work, full only when asked or after quick/standard pass. failFast defaults true. Returns compactFailures on errors. Prefers bun when a lockfile is present.",
    inputSchema: toolInputSchemas.verifyProject,
  }),
} as const;

export type ToolContracts = typeof buildToolContracts;


export function getToolContracts(mode: ModeType) {
  return mode === Mode.PLAN ? readOnlyToolContracts : buildToolContracts;
}
