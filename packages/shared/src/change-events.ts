import { z } from "zod";

export const changeEventTypeSchema = z.enum([
  "file-operation-start",
  "file-change",
  "file-diff",
  "file-operation-complete",
  "change-set-summary",
  "verification-start",
  "verification-result",
  "recovery-required",
  "agent-status",
]);

export type ChangeEventType = z.infer<typeof changeEventTypeSchema>;

export const changeEventEnvelopeSchema = z.object({
  sessionId: z.string().min(1),
  seq: z.number().int().nonnegative(),
  timestamp: z.number().int(),
  changeSetId: z.string().optional(),
  operationId: z.string().optional(),
  toolCallId: z.string().optional(),
});

export const diffHunkLineSchema = z.object({
  type: z.enum(["add", "remove", "context"]),
  text: z.string(),
  oldLine: z.number().int().optional(),
  newLine: z.number().int().optional(),
});

export const diffSummarySchema = z.object({
  path: z.string(),
  operation: z.string(),
  status: z.enum(["applied", "planned", "failed", "restored"]),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  preview: z.string().optional(),
  truncated: z.boolean(),
  hunks: z.array(diffHunkLineSchema).optional(),
});

export type DiffSummaryPayload = z.infer<typeof diffSummarySchema>;

export const compactDiffSummarySchema = z.object({
  path: z.string(),
  operation: z.string(),
  status: z.string(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  preview: z.string(),
  truncated: z.boolean(),
});

export const changeSetTotalsSchema = z.object({
  creates: z.number().int().nonnegative(),
  modifies: z.number().int().nonnegative(),
  deletes: z.number().int().nonnegative(),
  renames: z.number().int().nonnegative(),
  applied: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
});

export const liveChangeSetTotalsSchema = z.object({
  files: z.number().int().nonnegative(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
});

export const liveChangeFileSchema = z.object({
  path: z.string(),
  operation: z.string(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
});

export const fileOperationStartEventSchema = changeEventEnvelopeSchema.extend({
  type: z.literal("file-operation-start"),
  toolName: z.string(),
  path: z.string().optional(),
});

export const fileChangeEventSchema = changeEventEnvelopeSchema.extend({
  type: z.literal("file-change"),
  path: z.string(),
  operation: z.string(),
  status: z.string(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
});

export const fileDiffEventSchema = changeEventEnvelopeSchema.extend({
  type: z.literal("file-diff"),
  diff: compactDiffSummarySchema,
});

export const fileOperationCompleteEventSchema = changeEventEnvelopeSchema.extend(
  {
    type: z.literal("file-operation-complete"),
    toolName: z.string(),
    ok: z.boolean(),
    path: z.string().optional(),
    error: z.string().optional(),
  },
);

export const changeSetSummaryEventSchema = changeEventEnvelopeSchema.extend({
  type: z.literal("change-set-summary"),
  status: z.string().default("open"),
  files: z.array(liveChangeFileSchema),
  totals: liveChangeSetTotalsSchema,
});

export const verificationResultSchema = z.object({
  type: z.literal("verification-result"),
  ok: z.boolean(),
  checks: z
    .array(
      z.object({
        name: z.string(),
        command: z.string(),
        exitCode: z.number().nullable(),
        timedOut: z.boolean(),
        cancelled: z.boolean().optional(),
        stdout: z.string(),
        stderr: z.string(),
      }),
    )
    .optional(),
  summary: z.string().optional(),
  message: z.string().optional(),
  timestamp: z.number().int().optional(),
  sessionId: z.string().optional(),
  seq: z.number().int().nonnegative().optional(),
});

export const verificationStartEventSchema = changeEventEnvelopeSchema.extend({
  type: z.literal("verification-start"),
  profile: z.string(),
  checks: z.array(z.string()),
});

export const verificationBusEventSchema = changeEventEnvelopeSchema.extend({
  type: z.literal("verification-result"),
  ok: z.boolean(),
  summary: z.string(),
  checks: z
    .array(
      z.object({
        name: z.string(),
        command: z.string(),
        exitCode: z.number().nullable(),
        timedOut: z.boolean(),
        cancelled: z.boolean().optional(),
        stdout: z.string(),
        stderr: z.string(),
      }),
    )
    .optional(),
});

export const recoveryRequiredEventSchema = changeEventEnvelopeSchema.extend({
  type: z.literal("recovery-required"),
  reason: z.string(),
  toolName: z.string().optional(),
  path: z.string().optional(),
});

export const agentStatusEventSchema = changeEventEnvelopeSchema.extend({
  type: z.literal("agent-status"),
  status: z.string(),
  detail: z.string().optional(),
});

export const changeBusEventSchema = z.discriminatedUnion("type", [
  fileOperationStartEventSchema,
  fileChangeEventSchema,
  fileDiffEventSchema,
  fileOperationCompleteEventSchema,
  changeSetSummaryEventSchema,
  verificationStartEventSchema,
  verificationBusEventSchema,
  recoveryRequiredEventSchema,
  agentStatusEventSchema,
]);

export type ChangeBusEvent = z.infer<typeof changeBusEventSchema>;
export type FileOperationStartEvent = z.infer<
  typeof fileOperationStartEventSchema
>;
export type FileChangeEvent = z.infer<typeof fileChangeEventSchema>;
export type FileOperationCompleteEvent = z.infer<
  typeof fileOperationCompleteEventSchema
>;
export type ChangeSetSummaryEvent = z.infer<typeof changeSetSummaryEventSchema>;
export type RecoveryRequiredEvent = z.infer<typeof recoveryRequiredEventSchema>;
export type AgentStatusEvent = z.infer<typeof agentStatusEventSchema>;
export type VerificationResultPayload = z.infer<typeof verificationResultSchema>;

export function parseChangeBusEvent(input: unknown): ChangeBusEvent {
  return changeBusEventSchema.parse(input);
}

export function safeParseChangeBusEvent(input: unknown): {
  success: true;
  data: ChangeBusEvent;
} | {
  success: false;
  error: z.ZodError;
} {
  const result = changeBusEventSchema.safeParse(input);
  if (result.success) {
    return { success: true, data: result.data };
  }
  return { success: false, error: result.error };
}
