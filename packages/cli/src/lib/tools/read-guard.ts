

export const MIN_USEFUL_READ_LIMIT = 80;
export const MAX_READS_PER_FILE_PER_TURN = 6;
export const MAX_IDENTICAL_READ_REPEATS = 1;

type ReadKey = string;

type ReadRecord = {
  count: number;
  lastOffset: number;
  lastLimit: number;
  sequentialTinyPages: number;
};

const turnReads = new Map<string, Map<string, ReadRecord>>();

function turnKey(sessionId: string, cwd: string): string {
  return `${sessionId}::${cwd}`;
}

function fileKey(path: string): string {
  return path.replace(/\\/g, "/");
}

export function resetReadGuard(sessionId: string, cwd: string): void {
  turnReads.delete(turnKey(sessionId, cwd));
}

export function resetAllReadGuards(): void {
  turnReads.clear();
}

export type ReadPlan = {
  offset: number;
  limit: number;
  bumpedLimit: boolean;
  originalLimit?: number;
};


export function planReadWindow(params: {
  offset?: number;
  limit?: number;
  maxLines: number;
  totalLines: number;
}): ReadPlan {
  const offset = params.offset ?? 1;
  let limit = params.limit ?? Math.min(params.maxLines, params.totalLines);
  let bumpedLimit = false;
  const originalLimit = params.limit;

  
  if (params.limit != null && params.limit < MIN_USEFUL_READ_LIMIT) {
    limit = Math.min(MIN_USEFUL_READ_LIMIT, params.maxLines);
    bumpedLimit = true;
  }

  limit = Math.min(Math.max(limit, 1), params.maxLines);

  return {
    offset,
    limit,
    bumpedLimit,
    originalLimit,
  };
}

export type ReadGuardDecision =
  | { allow: true; notice?: string }
  | { allow: false; message: string };


export function guardReadFile(params: {
  sessionId: string;
  cwd: string;
  path: string;
  offset: number;
  limit: number;
  requestedLimit?: number;
}): ReadGuardDecision {
  const tk = turnKey(params.sessionId, params.cwd);
  let files = turnReads.get(tk);
  if (!files) {
    files = new Map();
    turnReads.set(tk, files);
  }

  const fk = fileKey(params.path);
  const prev = files.get(fk);
  const identicalKey: ReadKey = `${fk}@${params.offset}:${params.limit}`;

  
  if (!prev) {
    files.set(fk, {
      count: 1,
      lastOffset: params.offset,
      lastLimit: params.limit,
      sequentialTinyPages: params.requestedLimit != null && params.requestedLimit <= 5 ? 1 : 0,
    });
    
    bumpIdentical(tk, identicalKey);
    return { allow: true };
  }

  const identicalCount = bumpIdentical(tk, identicalKey);
  if (identicalCount > MAX_IDENTICAL_READ_REPEATS + 1) {
    return {
      allow: false,
      message:
        `Repeated readFile of ${params.path} at offset ${params.offset} (limit ${params.limit}). ` +
        `You already have this content — stop re-reading and proceed with edit/grep/findSymbols using the prior result.`,
    };
  }

  const nextCount = prev.count + 1;
  let sequentialTinyPages = prev.sequentialTinyPages;
  const tiny =
    params.requestedLimit != null && params.requestedLimit <= 5;
  const advancing =
    params.offset === prev.lastOffset + prev.lastLimit ||
    params.offset === prev.lastOffset + 1;

  if (tiny && advancing) {
    sequentialTinyPages += 1;
  } else if (!tiny) {
    sequentialTinyPages = 0;
  }

  files.set(fk, {
    count: nextCount,
    lastOffset: params.offset,
    lastLimit: params.limit,
    sequentialTinyPages,
  });

  if (sequentialTinyPages >= 3) {
    return {
      allow: false,
      message:
        `Blocked continuous line-by-line paging of ${params.path}. ` +
        `Do not call readFile with tiny limits repeatedly. ` +
        `Read a larger chunk once (omit limit, or use limit>=${MIN_USEFUL_READ_LIMIT}), or use grep/findSymbols to jump to the relevant section.`,
    };
  }

  if (nextCount > MAX_READS_PER_FILE_PER_TURN) {
    return {
      allow: false,
      message:
        `Too many readFile calls on ${params.path} this turn (${nextCount}). ` +
        `Use the content you already loaded, or grep/findSymbols for a specific symbol instead of paging the file.`,
    };
  }

  const notices: string[] = [];
  if (nextCount >= 3) {
    notices.push(
      `Note: ${params.path} has been read ${nextCount} times this turn. Prefer acting on existing content.`,
    );
  }

  return {
    allow: true,
    notice: notices.length > 0 ? notices.join(" ") : undefined,
  };
}

const identicalCounts = new Map<string, number>();

function bumpIdentical(turn: string, key: string): number {
  const full = `${turn}::${key}`;
  const next = (identicalCounts.get(full) ?? 0) + 1;
  identicalCounts.set(full, next);
  return next;
}

export function clearIdenticalForTests(): void {
  identicalCounts.clear();
  turnReads.clear();
}
