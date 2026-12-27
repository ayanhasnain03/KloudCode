export type ParsedPatchFile = {
  path: string;
  deleted: boolean;
  created: boolean;
  hunks: Array<{
    oldStart: number;
    oldCount: number;
    newStart: number;
    newCount: number;
    lines: Array<{ kind: " " | "+" | "-"; text: string }>;
  }>;
};

function stripPrefix(path: string): string {
  return path
    .replace(new RegExp("^[ab]/"), "")
    .replace(/^"|"$/g, "")
    .trim();
}

export function parseUnifiedDiff(patch: string): ParsedPatchFile[] {
  const lines = patch.replace(/\r\n/g, "\n").split("\n");
  const files: ParsedPatchFile[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";

    if (line.startsWith("--- ")) {
      const oldPathRaw = line.slice(4).split("\t")[0]?.trim() ?? "";
      i += 1;
      const plus = lines[i] ?? "";
      if (!plus.startsWith("+++ ")) {
        throw new Error(`Invalid patch: expected +++ after --- near: ${line}`);
      }
      const newPathRaw = plus.slice(4).split("\t")[0]?.trim() ?? "";
      i += 1;

      const deleted = newPathRaw === "/dev/null";
      const created = oldPathRaw === "/dev/null";
      const path = stripPrefix(deleted ? oldPathRaw : newPathRaw);
      if (!path || path === "/dev/null") {
        throw new Error("Invalid patch: missing file path");
      }

      const file: ParsedPatchFile = {
        path,
        deleted,
        created,
        hunks: [],
      };

      while (i < lines.length) {
        const hunkLine = lines[i] ?? "";
        if (hunkLine.startsWith("--- ")) break;
        if (hunkLine.startsWith("diff --git ")) {
          i += 1;
          continue;
        }
        if (!hunkLine.startsWith("@@")) {
          i += 1;
          continue;
        }

        const match = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/.exec(
          hunkLine,
        );
        if (!match) {
          throw new Error(`Invalid hunk header: ${hunkLine}`);
        }

        const hunk = {
          oldStart: Number(match[1]),
          oldCount: match[2] !== undefined ? Number(match[2]) : 1,
          newStart: Number(match[3]),
          newCount: match[4] !== undefined ? Number(match[4]) : 1,
          lines: [] as Array<{ kind: " " | "+" | "-"; text: string }>,
        };
        i += 1;

        while (i < lines.length) {
          const body = lines[i] ?? "";
          if (
            body.startsWith("@@") ||
            body.startsWith("--- ") ||
            body.startsWith("diff --git ")
          ) {
            break;
          }
          if (body.startsWith("\\")) {
            i += 1;
            continue;
          }
          if (
            body.startsWith("+") ||
            body.startsWith("-") ||
            body.startsWith(" ")
          ) {
            hunk.lines.push({
              kind: body[0] as " " | "+" | "-",
              text: body.slice(1),
            });
            i += 1;
            continue;
          }
          if (body === "") {
            
            const next = lines[i + 1] ?? "";
            if (
              next === "" ||
              next.startsWith("@@") ||
              next.startsWith("--- ") ||
              next.startsWith("diff --git ") ||
              i + 1 >= lines.length
            ) {
              i += 1;
              break;
            }
            hunk.lines.push({ kind: " ", text: "" });
            i += 1;
            continue;
          }
          
          hunk.lines.push({ kind: " ", text: body });
          i += 1;
        }

        file.hunks.push(hunk);
      }

      files.push(file);
      continue;
    }

    i += 1;
  }

  if (files.length === 0) {
    throw new Error(
      "No file hunks found in patch. Expected unified diff with --- / +++ headers.",
    );
  }

  return files;
}

export function applyHunksToContent(
  original: string,
  hunks: ParsedPatchFile["hunks"],
): string {
  const newline = original.includes("\r\n") ? "\r\n" : "\n";
  const endsWithNewline = /\r?\n$/.test(original);
  let lines = original.length === 0 ? [] : original.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines = lines.slice(0, -1);
  }

  
  const ordered = [...hunks].sort((a, b) => b.oldStart - a.oldStart);

  for (const hunk of ordered) {
    const start = Math.max(hunk.oldStart - 1, 0);
    const oldLines = hunk.lines
      .filter((l) => l.kind === " " || l.kind === "-")
      .map((l) => l.text);
    const newLines = hunk.lines
      .filter((l) => l.kind === " " || l.kind === "+")
      .map((l) => l.text);

    const slice = lines.slice(start, start + oldLines.length);
    if (slice.length !== oldLines.length || !slice.every((v, idx) => v === oldLines[idx])) {
      throw new Error(
        `Patch hunk does not match file content at line ${hunk.oldStart}. ` +
          `Expected context not found; refusing to guess.`,
      );
    }

    lines.splice(start, oldLines.length, ...newLines);
  }

  if (lines.length === 0) {
    return "";
  }

  const joined = lines.join(newline);
  return endsWithNewline || original.length === 0 ? `${joined}${newline}` : joined;
}
