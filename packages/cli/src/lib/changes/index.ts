export {
  getKloudDataRoot,
  getKloudDataPaths,
  ensureKloudDataDirs,
  projectKeyFromCwd,
} from "./paths";
export { openChangeDb, openChangeDbForTests, closeChangeDb } from "./db";
export { atomicWriteFile } from "./atomic-write";
export { lineDiff, formatDiffHunks, type DiffSummary, type DiffLine } from "./diff";
export { isBinaryBuffer, assertTextFile, assertTextContent } from "./binary";
export {
  beginChangeSet,
  beginTurnChangeSet,
  recoverStalePendingOps,
  getOrCreateOpenChangeSet,
  resolveChangeSetId,
  recordMutation,
  getChangeSet,
  listChangeSets,
  getLatestChangeSetForHydration,
  getFileDiff,
  restoreChanges,
  compactDiffSummary,
  MAX_SNAPSHOT_BYTES,
  type JournalOperation,
  type ChangeSetSummary,
  type ListedChangeSet,
  type RecordMutationResult,
  type RestoreResult,
} from "./journal";
export {
  writeCrashMarker,
  clearCrashMarker,
  listCrashMarkers,
  sweepCrashMarkers,
  type CrashMarker,
} from "./crash-markers";
export {
  parseUnifiedDiff,
  applyHunksToContent,
  type ParsedPatchFile,
} from "./apply-patch";
export {
  runProjectVerification,
  selectDefaultChecks,
  selectChecksForProfile,
  compactFailureLines,
  type VerifyCheckName,
  type VerifyCheckResult,
  type VerifyProfile,
} from "./verify";
export {
  resetChangeTurn,
  hydrateChangeTurn,
  applyRestoreToTurnState,
  publishToolOutputEvents,
  publishChangeEvent,
  subscribeChangeEvents,
  replayChangeEvents,
  getChangeEventLog,
  getChangeTurnState,
  getChangeEventsVersion,
  emitAgentStatus,
  emitFileOperationStart,
  emitFileOperationComplete,
  emitRecoveryRequired,
  emitFileChange,
  emitChangeSetSummary,
  emitVerificationStart,
  emitVerificationResult,
  resetChangeEventBusForTests,
  CHANGE_EVENT_LOG_LIMIT,
  type ChangeBusEvent,
  type ChangeTurnState,
} from "./events";
export {
  resumeSessionJournal,
  restoreLatestChangeSet,
} from "./resume";
export {
  pruneChangeJournal,
  DEFAULT_KEEP_CHANGE_SETS,
  DEFAULT_MAX_AGE_MS,
  type PruneChangeJournalResult,
} from "./gc";
export {
  detectFormatter,
  formatProjectPaths,
  formatAfterMutation,
  setFormatShellRunnerForTests,
  type FormatterKind,
  type FormatPathResult,
} from "./format";
