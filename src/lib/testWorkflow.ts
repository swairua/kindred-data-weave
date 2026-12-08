/**
 * Test result workflow states.
 *
 * `not-started`, `in-progress` and `completed` are retained for legacy rows;
 * new rows use the four-stage laboratory pipeline:
 *   received  - sample logged, entry not yet submitted
 *   tested    - technician recorded readings and submitted for checking
 *   checked   - a checker confirmed the data (not the technician)
 *   approved  - a signatory approved the report
 */

export const TEST_WORKFLOW_STAGES = ["received", "tested", "checked", "approved"] as const;
export type TestWorkflowStage = (typeof TEST_WORKFLOW_STAGES)[number];

export const isWorkflowStage = (value: unknown): value is TestWorkflowStage =>
  typeof value === "string" && (TEST_WORKFLOW_STAGES as readonly string[]).includes(value);

const LEGACY_TO_STAGE: Record<string, TestWorkflowStage> = {
  "not-started": "received",
  "in-progress": "received",
  completed: "tested",
};

/** Normalise any status stored in the database to a workflow stage. */
export const normaliseWorkflowStage = (status: unknown): TestWorkflowStage => {
  if (isWorkflowStage(status)) return status;
  if (typeof status === "string") {
    const legacy = LEGACY_TO_STAGE[status.toLowerCase()];
    if (legacy) return legacy;
  }
  return "received";
};

/** Next stage in the pipeline, or null when already approved. */
export const nextWorkflowStage = (stage: TestWorkflowStage): TestWorkflowStage | null => {
  const index = TEST_WORKFLOW_STAGES.indexOf(stage);
  return index < 0 || index >= TEST_WORKFLOW_STAGES.length - 1
    ? null
    : TEST_WORKFLOW_STAGES[index + 1];
};

export const workflowStageLabel = (stage: TestWorkflowStage): string =>
  stage.charAt(0).toUpperCase() + stage.slice(1);
