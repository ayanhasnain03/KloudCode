import { useSyncExternalStore } from "react";

import {
  getChangeEventsVersion,
  getChangeTurnState,
  subscribeChangeEvents,
  type ChangeTurnState,
} from "../lib/changes";

function subscribe(onStoreChange: () => void): () => void {
  return subscribeChangeEvents(() => {
    onStoreChange();
  });
}

function getSnapshot(): number {
  return getChangeEventsVersion();
}

export type ChangeSetStripModel = {
  changeSetId: string | null;
  files: Array<{
    path: string;
    operation: string;
    additions: number;
    deletions: number;
  }>;
  totals: { files: number; additions: number; deletions: number };
  verification: { ok: boolean; summary: string } | null;
  status: string | null;
  verifying: boolean;
  needsVerify: boolean;
  activeOperation: {
    toolName: string;
    path?: string;
  } | null;
};

export function useChangeSetStrip(): ChangeSetStripModel {
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const state: ChangeTurnState = getChangeTurnState();
  const files = [...state.files.values()];
  const needsVerify =
    files.length > 0 &&
    !state.verifying &&
    (state.verifiedChangeSetId == null ||
      state.verifiedChangeSetId !== state.changeSetId);

  return {
    changeSetId: state.changeSetId,
    files,
    totals: {
      files: files.length,
      additions: files.reduce((n, f) => n + f.additions, 0),
      deletions: files.reduce((n, f) => n + f.deletions, 0),
    },
    verification: state.lastVerification
      ? {
          ok: state.lastVerification.ok,
          summary: state.lastVerification.summary,
        }
      : null,
    status: state.status,
    verifying: state.verifying,
    needsVerify,
    activeOperation: state.activeOperation
      ? {
          toolName: state.activeOperation.toolName,
          path: state.activeOperation.path,
        }
      : null,
  };
}
