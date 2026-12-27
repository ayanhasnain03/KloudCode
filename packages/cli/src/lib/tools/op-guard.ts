import { createHash } from "node:crypto";

import { isMutatingTool } from "@kloud-code/shared";

import { MAX_VERIFY_FAILURES_PER_TURN } from "./limits";

export { MAX_VERIFY_FAILURES_PER_TURN };

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(",")}}`;
}

export function hashToolCall(toolName: string, input: unknown): string {
  return createHash("sha256")
    .update(toolName)
    .update("\0")
    .update(stableStringify(input ?? {}))
    .digest("hex")
    .slice(0, 24);
}

type TurnGuardState = {
  lastSuccessfulMutateKey: string | null;
  verifyFailures: number;
  haltAutoContinue: boolean;
};

const bySession = new Map<string, TurnGuardState>();

function stateFor(sessionId: string): TurnGuardState {
  let state = bySession.get(sessionId);
  if (!state) {
    state = {
      lastSuccessfulMutateKey: null,
      verifyFailures: 0,
      haltAutoContinue: false,
    };
    bySession.set(sessionId, state);
  }
  return state;
}

export function resetTurnGuards(sessionId: string): void {
  bySession.set(sessionId, {
    lastSuccessfulMutateKey: null,
    verifyFailures: 0,
    haltAutoContinue: false,
  });
}


export function assertNotDuplicateMutation(params: {
  sessionId: string;
  toolName: string;
  input: unknown;
}): void {
  if (!isMutatingTool(params.toolName)) return;
  
  
  const key = hashToolCall(params.toolName, params.input);
  const state = stateFor(params.sessionId);
  if (state.lastSuccessfulMutateKey === key) {
    throw new Error(
      `Duplicate mutating tool call blocked: ${params.toolName} with identical arguments was just applied. Change the edit or use a different tool before retrying.`,
    );
  }
}

export function recordSuccessfulMutation(params: {
  sessionId: string;
  toolName: string;
  input: unknown;
}): void {
  if (!isMutatingTool(params.toolName)) return;
  const state = stateFor(params.sessionId);
  state.lastSuccessfulMutateKey = hashToolCall(params.toolName, params.input);
}

export function recordVerifyOutcome(params: {
  sessionId: string;
  ok: boolean;
}): { verifyFailures: number; haltAutoContinue: boolean } {
  const state = stateFor(params.sessionId);
  if (params.ok) {
    state.verifyFailures = 0;
    return {
      verifyFailures: 0,
      haltAutoContinue: state.haltAutoContinue,
    };
  }
  state.verifyFailures += 1;
  if (state.verifyFailures >= MAX_VERIFY_FAILURES_PER_TURN) {
    state.haltAutoContinue = true;
  }
  return {
    verifyFailures: state.verifyFailures,
    haltAutoContinue: state.haltAutoContinue,
  };
}

export function shouldHaltAutoContinue(sessionId: string): boolean {
  return stateFor(sessionId).haltAutoContinue;
}

export function getVerifyFailureCount(sessionId: string): number {
  return stateFor(sessionId).verifyFailures;
}
