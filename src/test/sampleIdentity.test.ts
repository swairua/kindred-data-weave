import { beforeEach, describe, expect, it, vi } from "vitest";

const { listRecords } = vi.hoisted(() => ({ listRecords: vi.fn() }));

vi.mock("@/lib/api", () => ({ listRecords }));

import { findDuplicateSampleIdInList, findStoredSampleIdConflict } from "@/lib/sampleIdentity";

const storedRows = [
  { id: 1, project_id: 42, test_key: "atterberg", sample_label: "BH01" },
  { id: 2, project_id: 42, test_key: "grading", sample_label: "BH02" },
  { id: 3, project_id: 99, test_key: "atterberg", sample_label: "BH03" },
];

describe("findDuplicateSampleIdInList", () => {
  it("returns the repeated ID when case and surrounding spaces differ", () => {
    expect(findDuplicateSampleIdInList(["BH-01", " bh-01 "])).toBe("bh-01");
  });

  it("ignores blank IDs and returns null when every ID is distinct", () => {
    expect(findDuplicateSampleIdInList(["", "  ", undefined, "BH-01", "BH-02"])).toBeNull();
  });
});

describe("findStoredSampleIdConflict", () => {
  beforeEach(() => {
    listRecords.mockReset().mockResolvedValue({ data: storedRows });
  });

  it("reports a conflict for the same Sample ID in the same project and test type", async () => {
    await expect(findStoredSampleIdConflict({ projectId: 42, testKey: "atterberg", sampleId: " bh01 " })).resolves.toBe("bh01");
  });

  it("does not flag a Sample ID that exists only in another project", async () => {
    await expect(findStoredSampleIdConflict({ projectId: 42, testKey: "atterberg", sampleId: "BH03" })).resolves.toBeNull();
  });

  it("does not flag a Sample ID that exists only under a different test type", async () => {
    await expect(findStoredSampleIdConflict({ projectId: 42, testKey: "atterberg", sampleId: "BH02" })).resolves.toBeNull();
  });

  it("ignores the record being edited so it does not conflict with itself", async () => {
    await expect(findStoredSampleIdConflict({ projectId: 42, testKey: "atterberg", sampleId: "BH01", excludeResultId: 1 })).resolves.toBeNull();
  });

  it("skips the lookup entirely for a blank Sample ID", async () => {
    await expect(findStoredSampleIdConflict({ projectId: 42, testKey: "atterberg", sampleId: "   " })).resolves.toBeNull();
    expect(listRecords).not.toHaveBeenCalled();
  });
});
