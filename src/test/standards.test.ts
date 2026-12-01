import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ readRecord: vi.fn().mockResolvedValue({ data: {} }) }));
vi.mock("@/lib/imageUtils", () => ({ fetchAdminImagesAsBase64: vi.fn().mockResolvedValue({}) }));

import {
  effortForStandard,
  familyForTestKey,
  availableStandards,
  findStandard,
  loadStandardPolicy,
  resetStandardPolicyCache,
  resolveStandard,
  STANDARDS,
} from "@/lib/standards";
import { readRecord } from "@/lib/api";
import { groupVerdict } from "@/lib/compressiveCalculations";
import { emptyProctorRecord } from "@/lib/proctorRecords";

describe("engineering standards", () => {
  beforeEach(() => resetStandardPolicyCache());

  it("resolves a standard per family with lab-policy fallback", () => {
    expect(resolveStandard("compressive", "ASTM C39").id).toBe("ASTM_C39");
    expect(resolveStandard("compressive", "BS 1377-2", "BS EN 12390-3").id).toBe("BS_EN_12390_3");
    expect(resolveStandard("proctor").id).toBe("BS_1377_4");
    expect(familyForTestKey("proctor")).toBe("proctor");
    expect(familyForTestKey("cmp")).toBe("proctor");
    expect(familyForTestKey("coring")).toBeNull();
  });

  it("filters standards to the configured active IDs without reopening empty families", async () => {
    vi.mocked(readRecord).mockImplementation(async (table) => ({
      data: table === "compliance_settings" ? { active_standards: '["ASTM_C39"]' } : {},
    } as never));
    await loadStandardPolicy();
    expect(availableStandards("compressive").map((standard) => standard.id)).toEqual(["ASTM_C39"]);
    expect(availableStandards("proctor")).toEqual([]);
  });

  it("matches the canonical labels stored in settings and projects", () => {
    expect(findStandard("BS EN 12390-3", "compressive")?.id).toBe("BS_EN_12390_3");
    expect(findStandard("ASTM D698")?.id).toBe("ASTM_D698");
    expect(STANDARDS.filter((s) => s.family === "grading")).toHaveLength(2);
  });

  it("recomputes cube acceptance under the selected standard", () => {
    // mean 31, lowest cube 27, target 30.
    expect(groupVerdict(31, 27, 30, 4)?.accepted).toBe(true);
    expect(groupVerdict(31, 27, 30, 0)?.accepted).toBe(false);
  });

  it("recomputes Proctor effort from the selected standard", () => {
    expect(effortForStandard("BS 1377-4")).toEqual({ layers: "3", blowsPerLayer: "27", rammerMass: "2.5", dropHeight: "300" });
    expect(effortForStandard("ASTM D698").blowsPerLayer).toBe("25");
    const record = emptyProctorRecord({}, "ASTM D698");
    expect(record.standardEffort.blowsPerLayer).toBe("25");
    expect(record.standardEffort.dropHeight).toBe("305");
    // No argument keeps the historical BS defaults.
    expect(emptyProctorRecord().standardEffort.blowsPerLayer).toBe("27");
  });
});
