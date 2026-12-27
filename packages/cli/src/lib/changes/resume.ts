import {
  applyRestoreToTurnState,
  getChangeTurnState,
  hydrateChangeTurn,
} from "./events";
import { pruneChangeJournal } from "./gc";
import {
  getLatestChangeSetForHydration,
  restoreChanges,
  type RestoreResult,
} from "./journal";


export async function resumeSessionJournal(params: {
  sessionId: string;
  cwd?: string;
  dataRoot?: string;
}): Promise<{
  changeSetId: string | null;
  fileCount: number;
  recoveredPending: number;
}> {
  const cwd = params.cwd ?? process.cwd();
  const hydrated = await getLatestChangeSetForHydration({
    cwd,
    sessionId: params.sessionId,
    dataRoot: params.dataRoot,
  });

  if (!hydrated) {
    
    try {
      await pruneChangeJournal({ cwd, dataRoot: params.dataRoot });
    } catch {
      
    }
    return { changeSetId: null, fileCount: 0, recoveredPending: 0 };
  }

  hydrateChangeTurn({
    sessionId: params.sessionId,
    changeSetId: hydrated.changeSetId,
    files: hydrated.files,
  });

  try {
    await pruneChangeJournal({
      cwd,
      dataRoot: params.dataRoot,
      protectChangeSetIds: [hydrated.changeSetId],
    });
  } catch {
    
  }

  return {
    changeSetId: hydrated.changeSetId,
    fileCount: hydrated.files.length,
    recoveredPending: hydrated.recoveredPending,
  };
}


export async function restoreLatestChangeSet(params: {
  sessionId: string;
  cwd?: string;
  dataRoot?: string;
  changeSetId?: string;
  path?: string;
}): Promise<RestoreResult> {
  const cwd = params.cwd ?? process.cwd();
  const state = getChangeTurnState();
  const changeSetId =
    params.changeSetId ?? state.changeSetId ?? undefined;

  const result = await restoreChanges(
    {
      cwd,
      sessionId: params.sessionId,
      dataRoot: params.dataRoot,
    },
    {
      changeSetId,
      path: params.path,
    },
  );

  applyRestoreToTurnState({
    sessionId: params.sessionId,
    restoredPaths: result.restored.map((r) => r.path),
  });

  return result;
}
