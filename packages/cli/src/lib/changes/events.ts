import {
  compactDiffSummarySchema,
  safeParseChangeBusEvent,
  type ChangeBusEvent,
  type DiffSummaryPayload,
} from "@kloud-code/shared";

export type { ChangeBusEvent };

export const CHANGE_EVENT_LOG_LIMIT = 200;

export type ChangeTurnState = {
  sessionId: string;
  changeSetId: string | null;
  files: Map<
    string,
    { path: string; operation: string; additions: number; deletions: number }
  >;
  lastVerification: {
    type: "verification-result";
    sessionId: string;
    ok: boolean;
    summary: string;
    timestamp: number;
    changeSetId?: string;
  } | null;
  verifying: boolean;
  verifiedChangeSetId: string | null;
  status: string | null;
  activeOperation: {
    toolName: string;
    toolCallId?: string;
    path?: string;
  } | null;
  updatedAt: number;
};

type Listener = (event: ChangeBusEvent) => void;

const listeners = new Set<Listener>();
const turnState: ChangeTurnState = {
  sessionId: "",
  changeSetId: null,
  files: new Map(),
  lastVerification: null,
  verifying: false,
  verifiedChangeSetId: null,
  status: null,
  activeOperation: null,
  updatedAt: 0,
};

let version = 0;
let nextSeq = 0;
const eventLog: ChangeBusEvent[] = [];
const seenSeqKeys = new Set<string>();
const seenToolTypeKeys = new Set<string>();

export function getChangeTurnState(): ChangeTurnState {
  return turnState;
}

export function getChangeEventsVersion(): number {
  return version;
}

export function getChangeEventLog(): readonly ChangeBusEvent[] {
  return eventLog;
}

export function subscribeChangeEvents(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}


export function replayChangeEvents(listener: Listener): void {
  for (const event of eventLog) {
    try {
      listener(event);
    } catch {
      
    }
  }
}

function seqKey(sessionId: string, seq: number): string {
  return `${sessionId}:${seq}`;
}

function toolTypeKey(
  sessionId: string,
  toolCallId: string,
  type: string,
): string {
  return `${sessionId}:${toolCallId}:${type}`;
}

function applyTurnSideEffects(event: ChangeBusEvent): void {
  turnState.sessionId = event.sessionId;
  turnState.updatedAt = event.timestamp;
  if (event.changeSetId) {
    turnState.changeSetId = event.changeSetId;
  }

  switch (event.type) {
    case "file-operation-start":
      turnState.status = "operating";
      turnState.activeOperation = {
        toolName: event.toolName,
        toolCallId: event.toolCallId,
        path: event.path,
      };
      break;
    case "file-operation-complete":
      turnState.activeOperation = null;
      turnState.status = event.ok ? "ready" : "error";
      break;
    case "file-change":
      turnState.files.set(event.path, {
        path: event.path,
        operation: event.operation,
        additions: event.additions,
        deletions: event.deletions,
      });
      
      turnState.verifiedChangeSetId = null;
      break;
    case "change-set-summary":
      
      turnState.files.clear();
      for (const file of event.files) {
        turnState.files.set(file.path, { ...file });
      }
      if (event.changeSetId) turnState.changeSetId = event.changeSetId;
      break;
    case "verification-start":
      turnState.verifying = true;
      turnState.status = "verifying";
      break;
    case "verification-result":
      turnState.verifying = false;
      turnState.lastVerification = {
        type: "verification-result",
        sessionId: event.sessionId,
        ok: event.ok,
        summary: event.summary,
        timestamp: event.timestamp,
        changeSetId: event.changeSetId,
      };
      if (event.ok && (event.changeSetId || turnState.changeSetId)) {
        turnState.verifiedChangeSetId =
          event.changeSetId ?? turnState.changeSetId;
      }
      turnState.status = event.ok ? "verified" : "verify-failed";
      break;
    case "recovery-required":
      turnState.activeOperation = null;
      turnState.status = "recovery-required";
      break;
    case "agent-status":
      turnState.status = event.status;
      break;
    default:
      break;
  }
}

type ChangeBusEventInput = {
  [K in ChangeBusEvent["type"]]: Omit<
    Extract<ChangeBusEvent, { type: K }>,
    "seq" | "timestamp"
  > & {
    seq?: number;
    timestamp?: number;
  };
}[ChangeBusEvent["type"]];


export function publishChangeEvent(
  partial: ChangeBusEventInput,
): ChangeBusEvent | null {
  const seq = partial.seq ?? nextSeq;
  const timestamp = partial.timestamp ?? Date.now();
  const candidate = { ...partial, seq, timestamp };

  const parsed = safeParseChangeBusEvent(candidate);
  if (!parsed.success) {
    return null;
  }

  const event = parsed.data;
  const key = seqKey(event.sessionId, event.seq);
  if (seenSeqKeys.has(key)) {
    return null;
  }

  if (
    event.toolCallId &&
    (event.type === "file-operation-start" ||
      event.type === "file-operation-complete")
  ) {
    const tkey = toolTypeKey(event.sessionId, event.toolCallId, event.type);
    if (seenToolTypeKeys.has(tkey)) {
      return null;
    }
    seenToolTypeKeys.add(tkey);
  }

  seenSeqKeys.add(key);
  if (event.seq >= nextSeq) {
    nextSeq = event.seq + 1;
  }

  eventLog.push(event);
  while (eventLog.length > CHANGE_EVENT_LOG_LIMIT) {
    const dropped = eventLog.shift();
    if (dropped) {
      seenSeqKeys.delete(seqKey(dropped.sessionId, dropped.seq));
      if (
        dropped.toolCallId &&
        (dropped.type === "file-operation-start" ||
          dropped.type === "file-operation-complete")
      ) {
        seenToolTypeKeys.delete(
          toolTypeKey(dropped.sessionId, dropped.toolCallId, dropped.type),
        );
      }
    }
  }

  applyTurnSideEffects(event);
  version += 1;
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // UI listeners must not break tool execution
    }
  }
  return event;
}

export function resetChangeTurn(params: {
  sessionId: string;
  changeSetId: string | null;
}): void {
  turnState.sessionId = params.sessionId;
  turnState.changeSetId = params.changeSetId;
  turnState.files.clear();
  turnState.lastVerification = null;
  turnState.verifying = false;
  turnState.verifiedChangeSetId = null;
  turnState.activeOperation = null;
  turnState.status = "ready";
  
  publishChangeEvent({
    type: "agent-status",
    sessionId: params.sessionId,
    changeSetId: params.changeSetId ?? undefined,
    status: "turn-start",
    detail: params.changeSetId ?? undefined,
  });
}


export function hydrateChangeTurn(params: {
  sessionId: string;
  changeSetId: string;
  files: Array<{
    path: string;
    operation: string;
    additions: number;
    deletions: number;
  }>;
}): void {
  turnState.sessionId = params.sessionId;
  turnState.changeSetId = params.changeSetId;
  turnState.files.clear();
  for (const file of params.files) {
    turnState.files.set(file.path, { ...file });
  }
  turnState.lastVerification = null;
  turnState.verifying = false;
  turnState.verifiedChangeSetId = null;
  turnState.activeOperation = null;
  turnState.status = "resumed";
  emitChangeSetSummary(params.sessionId);
  emitAgentStatus({
    sessionId: params.sessionId,
    status: "session-resume",
    detail: params.changeSetId,
  });
}


export function applyRestoreToTurnState(params: {
  sessionId: string;
  restoredPaths: string[];
}): void {
  turnState.sessionId = params.sessionId;
  for (const path of params.restoredPaths) {
    turnState.files.delete(path);
  }
  emitChangeSetSummary(params.sessionId);
  emitAgentStatus({
    sessionId: params.sessionId,
    status: "restored",
    detail: `${params.restoredPaths.length} file(s)`,
  });
}

export function emitFileOperationStart(params: {
  sessionId: string;
  toolName: string;
  toolCallId?: string;
  changeSetId?: string;
  path?: string;
}): ChangeBusEvent | null {
  return publishChangeEvent({
    type: "file-operation-start",
    sessionId: params.sessionId,
    toolName: params.toolName,
    toolCallId: params.toolCallId,
    changeSetId: params.changeSetId ?? turnState.changeSetId ?? undefined,
    path: params.path,
  });
}

export function emitFileOperationComplete(params: {
  sessionId: string;
  toolName: string;
  ok: boolean;
  toolCallId?: string;
  changeSetId?: string;
  path?: string;
  error?: string;
}): ChangeBusEvent | null {
  return publishChangeEvent({
    type: "file-operation-complete",
    sessionId: params.sessionId,
    toolName: params.toolName,
    ok: params.ok,
    toolCallId: params.toolCallId,
    changeSetId: params.changeSetId ?? turnState.changeSetId ?? undefined,
    path: params.path,
    error: params.error,
  });
}

export function emitRecoveryRequired(params: {
  sessionId: string;
  reason: string;
  toolName?: string;
  toolCallId?: string;
  path?: string;
}): ChangeBusEvent | null {
  return publishChangeEvent({
    type: "recovery-required",
    sessionId: params.sessionId,
    reason: params.reason,
    toolName: params.toolName,
    toolCallId: params.toolCallId,
    path: params.path,
    changeSetId: turnState.changeSetId ?? undefined,
  });
}

export function emitFileChange(params: {
  sessionId: string;
  changeSetId?: string;
  diff: Pick<
    DiffSummaryPayload,
    "path" | "operation" | "status" | "additions" | "deletions"
  >;
}): void {
  publishChangeEvent({
    type: "file-change",
    sessionId: params.sessionId,
    changeSetId: params.changeSetId ?? turnState.changeSetId ?? undefined,
    path: params.diff.path,
    operation: params.diff.operation,
    status: params.diff.status,
    additions: params.diff.additions,
    deletions: params.diff.deletions,
  });
  emitChangeSetSummary(params.sessionId);
}

export function emitChangeSetSummary(sessionId: string): void {
  const files = [...turnState.files.values()];
  publishChangeEvent({
    type: "change-set-summary",
    sessionId,
    changeSetId: turnState.changeSetId ?? "unknown",
    status: turnState.status ?? "open",
    files,
    totals: {
      files: files.length,
      additions: files.reduce((n, f) => n + f.additions, 0),
      deletions: files.reduce((n, f) => n + f.deletions, 0),
    },
  });
}

export function emitVerificationStart(params: {
  sessionId: string;
  profile: string;
  checks: string[];
  changeSetId?: string;
}): ChangeBusEvent | null {
  return publishChangeEvent({
    type: "verification-start",
    sessionId: params.sessionId,
    profile: params.profile,
    checks: params.checks,
    changeSetId: params.changeSetId ?? turnState.changeSetId ?? undefined,
  });
}

export function emitVerificationResult(params: {
  sessionId: string;
  ok: boolean;
  summary: string;
}): void {
  publishChangeEvent({
    type: "verification-result",
    sessionId: params.sessionId,
    ok: params.ok,
    summary: params.summary,
    changeSetId: turnState.changeSetId ?? undefined,
  });
}

export function emitAgentStatus(params: {
  sessionId: string;
  status: string;
  detail?: string;
}): void {
  publishChangeEvent({
    type: "agent-status",
    sessionId: params.sessionId,
    status: params.status,
    detail: params.detail,
    changeSetId: turnState.changeSetId ?? undefined,
  });
}


export function resetChangeEventBusForTests(): void {
  nextSeq = 0;
  eventLog.length = 0;
  seenSeqKeys.clear();
  seenToolTypeKeys.clear();
  turnState.sessionId = "";
  turnState.changeSetId = null;
  turnState.files.clear();
  turnState.lastVerification = null;
  turnState.verifying = false;
  turnState.verifiedChangeSetId = null;
  turnState.status = null;
  turnState.activeOperation = null;
  turnState.updatedAt = 0;
  version += 1;
}


export function publishToolOutputEvents(params: {
  sessionId: string;
  toolName: string;
  output: unknown;
  toolCallId?: string;
}): void {
  if (!params.output || typeof params.output !== "object") return;
  const out = params.output as Record<string, unknown>;
  const changeSetId =
    typeof out.changeSetId === "string" ? out.changeSetId : undefined;

  if (
    out.diffSummary &&
    typeof out.diffSummary === "object" &&
    !Array.isArray(out.diffSummary)
  ) {
    const parsed = compactDiffSummarySchema.safeParse(out.diffSummary);
    if (parsed.success) {
      emitFileChange({
        sessionId: params.sessionId,
        changeSetId,
        diff: {
          path: parsed.data.path,
          operation: parsed.data.operation,
          status: (["applied", "planned", "failed", "restored"].includes(
            parsed.data.status,
          )
            ? parsed.data.status
            : "applied") as DiffSummaryPayload["status"],
          additions: parsed.data.additions,
          deletions: parsed.data.deletions,
        },
      });
    }
  }

  if (Array.isArray(out.files)) {
    for (const file of out.files) {
      if (!file || typeof file !== "object") continue;
      const entry = file as Record<string, unknown>;
      const diff = entry.diffSummary;
      const parsed = compactDiffSummarySchema.safeParse(diff);
      if (!parsed.success) continue;
      emitFileChange({
        sessionId: params.sessionId,
        changeSetId,
        diff: {
          path: parsed.data.path,
          operation: parsed.data.operation,
          status: (["applied", "planned", "failed", "restored"].includes(
            parsed.data.status,
          )
            ? parsed.data.status
            : "applied") as DiffSummaryPayload["status"],
          additions: parsed.data.additions,
          deletions: parsed.data.deletions,
        },
      });
    }
  }

  if (out.type === "verification-result") {
    const checks = Array.isArray(out.checks) ? out.checks.length : 0;
    emitVerificationResult({
      sessionId: params.sessionId,
      ok: out.ok === true,
      summary:
        out.ok === true
          ? `verify ok (${checks})`
          : typeof out.message === "string"
            ? out.message
            : `verify failed (${checks})`,
    });
  }
}
