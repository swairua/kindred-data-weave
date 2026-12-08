import { describe, expect, it } from "vitest";
import {
  TEST_WORKFLOW_STAGES,
  nextWorkflowStage,
  normaliseWorkflowStage,
  workflowStageLabel,
} from "@/lib/testWorkflow";

describe("test result workflow", () => {
  it("defines the four stages in order", () => {
    expect(TEST_WORKFLOW_STAGES).toEqual(["received", "tested", "checked", "approved"]);
  });

  it("advances through stages and stops at approved", () => {
    expect(nextWorkflowStage("received")).toBe("tested");
    expect(nextWorkflowStage("tested")).toBe("checked");
    expect(nextWorkflowStage("checked")).toBe("approved");
    expect(nextWorkflowStage("approved")).toBeNull();
  });

  it("maps legacy statuses onto the new stages", () => {
    expect(normaliseWorkflowStage("not-started")).toBe("received");
    expect(normaliseWorkflowStage("in-progress")).toBe("received");
    expect(normaliseWorkflowStage("completed")).toBe("tested");
    expect(normaliseWorkflowStage("approved")).toBe("approved");
    expect(normaliseWorkflowStage(undefined)).toBe("received");
  });

  it("labels stages for display", () => {
    expect(workflowStageLabel("received")).toBe("Received");
    expect(workflowStageLabel("approved")).toBe("Approved");
  });
});
