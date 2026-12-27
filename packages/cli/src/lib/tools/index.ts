import {
  access,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { dirname, join } from "node:path";

import {
  Mode,
  isToolAllowedInMode,
  toolInputSchemas,
  type ModeType,
} from "@kloud-code/shared";

import {
  applyHunksToContent,
  assertTextContent,
  assertTextFile,
  compactDiffSummary,
  emitVerificationStart,
  getChangeSet,
  getFileDiff,
  formatAfterMutation,
  listChangeSets,
  parseUnifiedDiff,
  pruneChangeJournal,
  recordMutation,
  resolveChangeSetId,
  restoreChanges,
  runProjectVerification,
  selectChecksForProfile,
} from "../changes";
import { atomicWriteFile } from "../changes/atomic-write";
import { assertExpectedHash, contentHash } from "./hash";
import { createIgnoreMatcher, isHiddenEntry } from "./ignore";
import { runGrep } from "./grep";
import { inspectProject } from "./inspect";
import {
  MAX_FILE_CHARS,
  MAX_READ_LINES,
  MAX_RESULTS,
} from "./limits";
import { withPathLock } from "./locks";
import {
  assertNotDuplicateMutation,
  recordSuccessfulMutation,
} from "./op-guard";
import { boundToolOutput } from "./output-budget";
import { resolveInsideCwd, toProjectRelative } from "./path";
import { guardReadFile, planReadWindow } from "./read-guard";
import { runShellCommand } from "./shell";
import { ensureShellAllowed } from "./shell-guard";
import { findSymbols } from "./symbols";
import { findReferences, goToDefinition } from "./symbol-index";

export type ExecuteLocalToolOptions = {
  mode: ModeType;
  cwd?: string;
  signal?: AbortSignal;
  sessionId?: string;
  
  changeSetId?: string;
  
  dataRoot?: string;
};

function countOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) {
    return 0;
  }

  let count = 0;
  let index = 0;
  while (true) {
    const next = haystack.indexOf(needle, index);
    if (next === -1) {
      break;
    }
    count += 1;
    index = next + needle.length;
  }
  return count;
}

function replaceAllExact(haystack: string, needle: string, replacement: string): string {
  if (needle.length === 0) {
    throw new Error("oldString must not be empty");
  }

  return haystack.split(needle).join(replacement);
}

async function pathExists(absolutePath: string): Promise<boolean> {
  try {
    await access(absolutePath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function journalCtx(options: ExecuteLocalToolOptions, cwd: string) {
  return {
    cwd,
    sessionId: options.sessionId ?? "local",
    dataRoot: options.dataRoot,
  };
}

async function activeChangeSetId(
  options: ExecuteLocalToolOptions,
  cwd: string,
): Promise<string> {
  return resolveChangeSetId(journalCtx(options, cwd), options.changeSetId);
}

export async function executeLocalTool(
  toolName: string,
  input: unknown,
  modeOrOptions: ModeType | ExecuteLocalToolOptions,
) {
  const options: ExecuteLocalToolOptions =
    typeof modeOrOptions === "string"
      ? { mode: modeOrOptions }
      : modeOrOptions;

  const mode = options.mode;
  const cwd = options.cwd ?? process.cwd();
  const signal = options.signal;

  if (!isToolAllowedInMode(toolName, mode)) {
    throw new Error(
      mode === Mode.PLAN
        ? `Tool ${toolName} is not available in PLAN mode`
        : `Unknown or disallowed tool: ${toolName}`,
    );
  }

  const sessionId = options.sessionId ?? "local";
  assertNotDuplicateMutation({ sessionId, toolName, input });

  const output = await executeToolBody(toolName, input, {
    ...options,
    mode,
    cwd,
    signal,
    sessionId,
  });

  recordSuccessfulMutation({ sessionId, toolName, input });
  return boundToolOutput(output);
}

async function executeToolBody(
  toolName: string,
  input: unknown,
  options: ExecuteLocalToolOptions & { cwd: string; sessionId: string },
) {
  const { cwd, signal } = options;

  switch (toolName) {
    case "readFile": {
      const { path, offset, limit } = toolInputSchemas.readFile.parse(input);
      const { resolved } = resolveInsideCwd(path, cwd);
      const relPath = toProjectRelative(cwd, resolved);
      const buf = await assertTextFile(resolved);
      const raw = buf.toString("utf-8");
      const hash = contentHash(raw);
      const lines = raw.split(/\r?\n/);

      const planned = planReadWindow({
        offset,
        limit,
        maxLines: MAX_READ_LINES,
        totalLines: lines.length,
      });

      const guard = guardReadFile({
        sessionId: options.sessionId ?? "local",
        cwd,
        path: relPath,
        offset: planned.offset,
        limit: planned.limit,
        requestedLimit: limit,
      });

      if (!guard.allow) {
        throw new Error(guard.message);
      }

      if (planned.offset > lines.length) {
        return {
          content: "",
          path: relPath,
          contentHash: hash,
          offset: planned.offset,
          limit: planned.limit,
          totalLines: lines.length,
          truncated: false,
          message: `offset ${planned.offset} is past end of file (${lines.length} lines)`,
        };
      }

      const selected = lines.slice(
        planned.offset - 1,
        planned.offset - 1 + planned.limit,
      );
      let content = selected.join("\n");
      let truncated = planned.offset - 1 + selected.length < lines.length;

      if (content.length > MAX_FILE_CHARS) {
        content = content.slice(0, MAX_FILE_CHARS);
        truncated = true;
      }

      const notices: string[] = [];
      if (planned.bumpedLimit) {
        notices.push(
          `Expanded tiny limit ${planned.originalLimit} → ${planned.limit} to avoid line-by-line paging. Omit limit to read up to ${MAX_READ_LINES} lines.`,
        );
      }
      if (guard.notice) {
        notices.push(guard.notice);
      }
      if (truncated) {
        notices.push(
          `Truncated: showing lines ${planned.offset}-${planned.offset + selected.length - 1} of ${lines.length}. ` +
            `Jump with grep/findSymbols or a larger offset — do not page one line at a time.`,
        );
      }

      return {
        content,
        path: relPath,
        contentHash: hash,
        offset: planned.offset,
        limit: selected.length,
        totalLines: lines.length,
        totalLength: raw.length,
        truncated,
        ...(notices.length > 0 ? { notice: notices.join(" ") } : {}),
      };
    }

    case "listDirectory": {
      const { path } = toolInputSchemas.listDirectory.parse(input);
      const { resolved } = resolveInsideCwd(path, cwd);
      const ignore = await createIgnoreMatcher(cwd);
      const entries = await readdir(resolved);
      const results: Array<{ name: string; type: "file" | "directory" }> = [];

      for (const entry of entries) {
        if (isHiddenEntry(entry) || entry === "node_modules") {
          continue;
        }

        const entryPath = join(resolved, entry);
        const info = await stat(entryPath);
        const rel = toProjectRelative(cwd, entryPath);
        if (ignore.isIgnored(rel, info.isDirectory())) {
          continue;
        }

        results.push({
          name: entry,
          type: info.isDirectory() ? "directory" : "file",
        });
      }

      results.sort((a, b) => {
        if (a.type !== b.type) {
          return a.type === "directory" ? -1 : 1;
        }
        return a.name.localeCompare(b.name);
      });

      return {
        path: toProjectRelative(cwd, resolved),
        entries: results,
      };
    }

    case "glob": {
      const { pattern, path } = toolInputSchemas.glob.parse(input);
      const { resolved } = resolveInsideCwd(path, cwd);
      const ignore = await createIgnoreMatcher(cwd);
      const glob = new Bun.Glob(pattern);
      const files: string[] = [];
      let truncated = false;

      for await (const match of glob.scan({
        cwd: resolved,
        dot: false,
        onlyFiles: true,
      })) {
        const absoluteMatch = join(resolved, match);
        const rel = toProjectRelative(cwd, absoluteMatch);
        if (ignore.isIgnored(rel, false)) {
          continue;
        }

        if (files.length >= MAX_RESULTS) {
          truncated = true;
          break;
        }

        files.push(rel);
      }

      files.sort();

      return {
        files,
        ...(truncated ? { truncated: true } : {}),
      };
    }

    case "grep": {
      const { pattern, path, include, caseInsensitive, context } =
        toolInputSchemas.grep.parse(input);

      return runGrep({
        pattern,
        path,
        include,
        caseInsensitive,
        context,
        cwd,
      });
    }

    case "inspectProject": {
      const { path } = toolInputSchemas.inspectProject.parse(input);
      resolveInsideCwd(path, cwd);
      return inspectProject({ cwd, path });
    }

    case "findSymbols": {
      const { query, path, include, limit } =
        toolInputSchemas.findSymbols.parse(input);
      return findSymbols({
        cwd,
        query,
        path,
        include,
        limit,
        dataRoot: options.dataRoot,
      });
    }

    case "goToDefinition": {
      const parsed = toolInputSchemas.goToDefinition.parse(input);
      return goToDefinition({
        cwd,
        name: parsed.name,
        path: parsed.path,
        line: parsed.line,
        column: parsed.column,
        include: parsed.include,
        limit: parsed.limit,
        dataRoot: options.dataRoot,
      });
    }

    case "findReferences": {
      const parsed = toolInputSchemas.findReferences.parse(input);
      return findReferences({
        cwd,
        name: parsed.name,
        path: parsed.path,
        line: parsed.line,
        column: parsed.column,
        include: parsed.include,
        includeDefinitions: parsed.includeDefinitions,
        limit: parsed.limit,
        dataRoot: options.dataRoot,
      });
    }

    case "writeFile": {
      const { path, content, expectedHash } =
        toolInputSchemas.writeFile.parse(input);
      const { resolved } = resolveInsideCwd(path, cwd);
      assertTextContent(content, "writeFile content");

      return withPathLock(resolved, async () => {
        const exists = await pathExists(resolved);
        let beforeContent: string | null = null;

        if (exists) {
          const buf = await assertTextFile(resolved);
          beforeContent = buf.toString("utf-8");
          assertExpectedHash(beforeContent, expectedHash, "writeFile");
        } else if (expectedHash) {
          throw new Error(
            "writeFile expectedHash was provided but the file does not exist",
          );
        }

        const changeSetId = await activeChangeSetId(options, cwd);

        const rel = toProjectRelative(cwd, resolved);
        const recorded = await recordMutation({
          ctx: journalCtx(options, cwd),
          changeSetId,
          path: rel,
          operationType: exists ? "modify" : "create",
          beforeContent,
          afterContent: content,
          apply: async () => {
            await atomicWriteFile(resolved, content);
          },
        });

        const formatted = await formatAfterMutation({
          ctx: journalCtx(options, cwd),
          changeSetId,
          absolutePath: resolved,
          relativePath: rel,
          content,
          signal,
        });

        return {
          success: true as const,
          path: rel,
          bytesWritten: Buffer.byteLength(formatted.content, "utf-8"),
          contentHash: formatted.contentHash,
          created: !exists,
          operationId: recorded.operationId,
          changeSetId: recorded.changeSetId,
          diffSummary: compactDiffSummary(
            formatted.formatOperation?.diffSummary ?? recorded.diffSummary,
          ),
          formatted: formatted.formatted,
          formatter: formatted.formatter,
        };
      });
    }

    case "editFile": {
      const { path, oldString, newString, replaceAll, expectedHash } =
        toolInputSchemas.editFile.parse(input);
      const { resolved } = resolveInsideCwd(path, cwd);

      if (oldString.length === 0) {
        throw new Error("oldString must not be empty");
      }

      if (oldString === newString) {
        throw new Error("oldString and newString are identical; no changes to apply");
      }

      return withPathLock(resolved, async () => {
        const buf = await assertTextFile(resolved);
        const content = buf.toString("utf-8");
        assertExpectedHash(content, expectedHash, "editFile");

        const occurrences = countOccurrences(content, oldString);
        if (occurrences === 0) {
          throw new Error("oldString not found in file");
        }

        if (!replaceAll && occurrences > 1) {
          throw new Error(
            `oldString is ambiguous; found ${occurrences} matches. Widen context or set replaceAll=true.`,
          );
        }

        const updatedContent = replaceAll
          ? replaceAllExact(content, oldString, newString)
          : content.replace(oldString, newString);

        assertTextContent(updatedContent, "editFile content");

        const changeSetId = await activeChangeSetId(options, cwd);
        const rel = toProjectRelative(cwd, resolved);

        const recorded = await recordMutation({
          ctx: journalCtx(options, cwd),
          changeSetId,
          path: rel,
          operationType: "modify",
          beforeContent: content,
          afterContent: updatedContent,
          apply: async () => {
            await atomicWriteFile(resolved, updatedContent);
          },
        });

        const formatted = await formatAfterMutation({
          ctx: journalCtx(options, cwd),
          changeSetId,
          absolutePath: resolved,
          relativePath: rel,
          content: updatedContent,
          signal,
        });

        return {
          success: true as const,
          path: rel,
          replacements: replaceAll ? occurrences : 1,
          contentHash: formatted.contentHash,
          operationId: recorded.operationId,
          changeSetId: recorded.changeSetId,
          diffSummary: compactDiffSummary(
            formatted.formatOperation?.diffSummary ?? recorded.diffSummary,
          ),
          formatted: formatted.formatted,
          formatter: formatted.formatter,
        };
      });
    }

    case "createFile": {
      const { path, content } = toolInputSchemas.createFile.parse(input);
      const { resolved } = resolveInsideCwd(path, cwd);
      assertTextContent(content, "createFile content");

      return withPathLock(resolved, async () => {
        if (await pathExists(resolved)) {
          throw new Error(
            `createFile refused: ${path} already exists. Use writeFile to overwrite or editFile for surgical edits.`,
          );
        }

        const changeSetId = await activeChangeSetId(options, cwd);
        const rel = toProjectRelative(cwd, resolved);
        const recorded = await recordMutation({
          ctx: journalCtx(options, cwd),
          changeSetId,
          path: rel,
          operationType: "create",
          beforeContent: null,
          afterContent: content,
          apply: async () => {
            await atomicWriteFile(resolved, content);
          },
        });

        const formatted = await formatAfterMutation({
          ctx: journalCtx(options, cwd),
          changeSetId,
          absolutePath: resolved,
          relativePath: rel,
          content,
          signal,
        });

        return {
          success: true as const,
          path: rel,
          created: true as const,
          bytesWritten: Buffer.byteLength(formatted.content, "utf-8"),
          contentHash: formatted.contentHash,
          formatted: formatted.formatted,
          formatter: formatted.formatter,
          operationId: recorded.operationId,
          changeSetId: recorded.changeSetId,
          diffSummary: compactDiffSummary(
            formatted.formatOperation?.diffSummary ?? recorded.diffSummary,
          ),
        };
      });
    }

    case "deleteFile": {
      const { path, expectedHash } = toolInputSchemas.deleteFile.parse(input);
      const { resolved } = resolveInsideCwd(path, cwd);

      return withPathLock(resolved, async () => {
        if (!(await pathExists(resolved))) {
          throw new Error(`File not found: ${path}`);
        }

        const info = await stat(resolved);
        if (info.isDirectory()) {
          throw new Error("deleteFile only deletes files, not directories");
        }

        const buf = await assertTextFile(resolved);
        const content = buf.toString("utf-8");
        if (expectedHash) {
          assertExpectedHash(content, expectedHash, "deleteFile");
        }

        const changeSetId = await activeChangeSetId(options, cwd);

        const recorded = await recordMutation({
          ctx: journalCtx(options, cwd),
          changeSetId,
          path: toProjectRelative(cwd, resolved),
          operationType: "delete",
          beforeContent: content,
          afterContent: null,
          apply: async () => {
            await rm(resolved, { force: false });
          },
        });

        return {
          success: true as const,
          path: toProjectRelative(cwd, resolved),
          deleted: true as const,
          operationId: recorded.operationId,
          changeSetId: recorded.changeSetId,
          diffSummary: compactDiffSummary(recorded.diffSummary),
        };
      });
    }

    case "moveFile": {
      const { from, to, overwrite } = toolInputSchemas.moveFile.parse(input);
      const source = resolveInsideCwd(from, cwd);
      const dest = resolveInsideCwd(to, cwd);

      const lockKey = [source.resolved, dest.resolved].sort().join("::");

      return withPathLock(lockKey, async () => {
        if (!(await pathExists(source.resolved))) {
          throw new Error(`Source file not found: ${from}`);
        }

        const destExists = await pathExists(dest.resolved);
        if (destExists && !overwrite) {
          throw new Error(
            `Destination already exists: ${to}. Pass overwrite=true to replace it.`,
          );
        }

        const buf = await assertTextFile(source.resolved);
        const content = buf.toString("utf-8");

        const changeSetId = await activeChangeSetId(options, cwd);

        const fromRel = toProjectRelative(cwd, source.resolved);
        const toRel = toProjectRelative(cwd, dest.resolved);

        const recorded = await recordMutation({
          ctx: journalCtx(options, cwd),
          changeSetId,
          path: fromRel,
          relatedPath: toRel,
          operationType: "rename",
          beforeContent: content,
          afterContent: content,
          apply: async () => {
            await mkdir(dirname(dest.resolved), { recursive: true });
            await rename(source.resolved, dest.resolved);
          },
        });

        
        return {
          success: true as const,
          from: fromRel,
          to: toRel,
          overwritten: Boolean(destExists && overwrite),
          operationId: recorded.operationId,
          changeSetId: recorded.changeSetId,
          diffSummary: compactDiffSummary({
            ...recorded.diffSummary,
            path: `${fromRel} → ${toRel}`,
            operation: "rename",
          }),
        };
      });
    }

    case "bash": {
      const { command, timeout, allowDangerous } =
        toolInputSchemas.bash.parse(input);
      await ensureShellAllowed({ command, allowDangerous });
      const { resolved } = resolveInsideCwd(".", cwd);

      return runShellCommand({
        command,
        cwd: resolved,
        timeout,
        signal,
      });
    }

    case "getDiff": {
      const { path, changeSetId } = toolInputSchemas.getDiff.parse(input);
      const { relativePath } = resolveInsideCwd(path, cwd);
      const diff = await getFileDiff(
        journalCtx(options, cwd),
        relativePath === "." ? path : relativePath,
        changeSetId,
      );

      if (!diff) {
        return {
          path,
          found: false as const,
          message: "No journaled changes for this path in the current change set",
        };
      }

      return {
        found: true as const,
        diffSummary: compactDiffSummary(diff),
      };
    }

    case "getChangeSet": {
      const { changeSetId } = toolInputSchemas.getChangeSet.parse(input);
      const summary = await getChangeSet(journalCtx(options, cwd), changeSetId);

      if (!summary) {
        return {
          found: false as const,
          message: "No change set found for this session",
        };
      }

      return {
        found: true as const,
        changeSet: {
          id: summary.id,
          sessionId: summary.sessionId,
          status: summary.status,
          createdAt: summary.createdAt,
          updatedAt: summary.updatedAt,
          totals: summary.totals,
          operations: summary.operations.map((op) => ({
            id: op.id,
            seq: op.seq,
            path: op.path,
            relatedPath: op.relatedPath,
            operationType: op.operationType,
            status: op.status,
            originalHash: op.originalHash,
            expectedHash: op.expectedHash,
            error: op.error,
          })),
        },
      };
    }

    case "listChangeSets": {
      const { limit } = toolInputSchemas.listChangeSets.parse(input);
      const sets = await listChangeSets(journalCtx(options, cwd), { limit });
      return {
        found: sets.length > 0,
        changeSets: sets,
        count: sets.length,
      };
    }

    case "pruneChangeSets": {
      const { keepChangeSets, maxAgeMs } =
        toolInputSchemas.pruneChangeSets.parse(input);
      const result = await pruneChangeJournal({
        cwd,
        dataRoot: options.dataRoot,
        keepChangeSets,
        maxAgeMs,
      });
      return {
        success: true as const,
        removedChangeSets: result.removedChangeSets,
        removedSnapshots: result.removedSnapshots,
        keptChangeSets: result.keptChangeSets,
        bytesFreed: result.bytesFreed,
      };
    }

    case "restoreChanges": {
      const { changeSetId, path, operationId } =
        toolInputSchemas.restoreChanges.parse(input);

      const result = await restoreChanges(journalCtx(options, cwd), {
        changeSetId,
        path,
        operationId,
      });

      return {
        success: true as const,
        ...result,
        note: "Multi-file rollback is best-effort and not OS-atomic. Conflicts preserve newer user content.",
      };
    }

    case "applyPatch": {
      const { patch } = toolInputSchemas.applyPatch.parse(input);
      const files = parseUnifiedDiff(patch);
      const changeSetId = await activeChangeSetId(options, cwd);
      const results: Array<Record<string, unknown>> = [];

      for (const file of files) {
        const { resolved } = resolveInsideCwd(file.path, cwd);
        const rel = toProjectRelative(cwd, resolved);

        await withPathLock(resolved, async () => {
          if (file.deleted) {
            if (!(await pathExists(resolved))) {
              throw new Error(`Patch deletes missing file: ${rel}`);
            }
            const buf = await assertTextFile(resolved);
            const before = buf.toString("utf-8");
            const recorded = await recordMutation({
              ctx: journalCtx(options, cwd),
              changeSetId,
              path: rel,
              operationType: "delete",
              beforeContent: before,
              afterContent: null,
              apply: async () => {
                await rm(resolved, { force: false });
              },
            });
            results.push({
              path: rel,
              operation: "delete",
              operationId: recorded.operationId,
              diffSummary: compactDiffSummary(recorded.diffSummary),
            });
            return;
          }

          const exists = await pathExists(resolved);
          let before = "";
          if (exists) {
            const buf = await assertTextFile(resolved);
            before = buf.toString("utf-8");
          } else if (!file.created && file.hunks.length > 0) {
            // Allow create via hunks against empty file when --- was not /dev/null
            // but file is missing — still treat as create.
          }

          const after = file.created
            ? applyHunksToContent("", file.hunks)
            : applyHunksToContent(before, file.hunks);

          assertTextContent(after, "applyPatch content");

          const recorded = await recordMutation({
            ctx: journalCtx(options, cwd),
            changeSetId,
            path: rel,
            operationType: exists ? "modify" : "create",
            beforeContent: exists ? before : null,
            afterContent: after,
            apply: async () => {
              await atomicWriteFile(resolved, after);
            },
          });

          const formatted = await formatAfterMutation({
            ctx: journalCtx(options, cwd),
            changeSetId,
            absolutePath: resolved,
            relativePath: rel,
            content: after,
            signal,
          });

          results.push({
            path: rel,
            operation: exists ? "modify" : "create",
            operationId: recorded.operationId,
            contentHash: formatted.contentHash,
            formatted: formatted.formatted,
            formatter: formatted.formatter,
            diffSummary: compactDiffSummary(
              formatted.formatOperation?.diffSummary ?? recorded.diffSummary,
            ),
          });
        });
      }

      return {
        success: true as const,
        changeSetId,
        files: results,
        type: "file-operation-complete" as const,
      };
    }

    case "verifyProject": {
      const { checks, profile, failFast, timeout } =
        toolInputSchemas.verifyProject.parse(input);
      const { resolved } = resolveInsideCwd(".", cwd);
      const resolvedProfile = profile ?? "quick";
      const plannedChecks =
        checks && checks.length > 0
          ? checks
          : await selectChecksForProfile(resolved, resolvedProfile);

      emitVerificationStart({
        sessionId: options.sessionId ?? "local",
        profile: resolvedProfile,
        checks: plannedChecks,
        changeSetId: options.changeSetId,
      });

      const verification = await runProjectVerification({
        cwd: resolved,
        checks,
        profile: resolvedProfile,
        failFast,
        timeout,
        signal,
      });

      return {
        type: "verification-result" as const,
        ok: verification.ok,
        checks: verification.checks,
        message: verification.message,
        profile: verification.profile,
        stoppedEarly: verification.stoppedEarly,
        compactFailures: verification.compactFailures,
        timestamp: Date.now(),
      };
    }

    default: {
      throw new Error(`Unknown tool: ${toolName}`);
    }
  }
}

export { contentHash } from "./hash";
export { resolveInsideCwd } from "./path";
export { MAX_AGENT_TOOL_ROUNDS, MAX_CONSECUTIVE_TOOL_FAILURES } from "./limits";
