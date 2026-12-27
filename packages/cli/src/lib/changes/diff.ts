export type DiffLine = {
  type: "add" | "remove" | "context";
  text: string;
  oldLine?: number;
  newLine?: number;
};

export type DiffSummary = {
  path: string;
  operation: string;
  status: "applied" | "planned" | "failed" | "restored";
  additions: number;
  deletions: number;
  hunks: DiffLine[];
  truncated: boolean;
};

const DEFAULT_MAX_HUNK_LINES = 80;

export function lineDiff(
  before: string,
  after: string,
  options?: { maxHunkLines?: number },
): { additions: number; deletions: number; hunks: DiffLine[]; truncated: boolean } {
  const maxHunkLines = options?.maxHunkLines ?? DEFAULT_MAX_HUNK_LINES;
  const a = before.length === 0 ? [] : before.split(/\r?\n/);
  const b = after.length === 0 ? [] : after.split(/\r?\n/);

  
  if (a.length > 0 && a[a.length - 1] === "") a.pop();
  if (b.length > 0 && b[b.length - 1] === "") b.pop();

  const lcs = computeLcs(a, b);
  const hunks: DiffLine[] = [];
  let additions = 0;
  let deletions = 0;
  let i = 0;
  let j = 0;
  let oldLine = 1;
  let newLine = 1;
  let truncated = false;

  for (const [ai, bi] of lcs) {
    while (i < ai) {
      deletions += 1;
      if (hunks.length < maxHunkLines) {
        hunks.push({ type: "remove", text: a[i] ?? "", oldLine });
      } else {
        truncated = true;
      }
      i += 1;
      oldLine += 1;
    }
    while (j < bi) {
      additions += 1;
      if (hunks.length < maxHunkLines) {
        hunks.push({ type: "add", text: b[j] ?? "", newLine });
      } else {
        truncated = true;
      }
      j += 1;
      newLine += 1;
    }

    if (hunks.length < maxHunkLines) {
      hunks.push({
        type: "context",
        text: a[i] ?? "",
        oldLine,
        newLine,
      });
    } else {
      truncated = true;
    }
    i += 1;
    j += 1;
    oldLine += 1;
    newLine += 1;
  }

  while (i < a.length) {
    deletions += 1;
    if (hunks.length < maxHunkLines) {
      hunks.push({ type: "remove", text: a[i] ?? "", oldLine });
    } else {
      truncated = true;
    }
    i += 1;
    oldLine += 1;
  }
  while (j < b.length) {
    additions += 1;
    if (hunks.length < maxHunkLines) {
      hunks.push({ type: "add", text: b[j] ?? "", newLine });
    } else {
      truncated = true;
    }
    j += 1;
    newLine += 1;
  }

  
  const changed = hunks.filter((h) => h.type !== "context");
  const display =
    changed.length > 0 && hunks.length > maxHunkLines
      ? changed.slice(0, maxHunkLines)
      : hunks;

  if (display.length < hunks.length) {
    truncated = true;
  }

  return { additions, deletions, hunks: display, truncated };
}

function computeLcs(a: string[], b: string[]): Array<[number, number]> {
  const n = a.length;
  const m = b.length;

  
  if (n * m > 400_000) {
    return greedyMatches(a, b);
  }

  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  );

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i]![j] = (dp[i + 1]![j + 1] ?? 0) + 1;
      } else {
        dp[i]![j] = Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0);
      }
    }
  }

  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pairs;
}

function greedyMatches(a: string[], b: string[]): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  let j = 0;
  for (let i = 0; i < a.length; i++) {
    const idx = b.indexOf(a[i]!, j);
    if (idx !== -1) {
      pairs.push([i, idx]);
      j = idx + 1;
    }
  }
  return pairs;
}

export function formatDiffHunks(hunks: DiffLine[], maxLines = 40): string {
  const lines: string[] = [];
  for (const hunk of hunks.slice(0, maxLines)) {
    const prefix = hunk.type === "add" ? "+" : hunk.type === "remove" ? "-" : " ";
    lines.push(`${prefix}${hunk.text}`);
  }
  if (hunks.length > maxLines) {
    lines.push(`… (${hunks.length - maxLines} more lines)`);
  }
  return lines.join("\n");
}
