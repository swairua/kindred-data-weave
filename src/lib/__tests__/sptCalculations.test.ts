import { describe, expect, it } from "vitest";
import {
  calculateN1_60,
  calculateN60,
  getBoreholeCorrection,
  getRodCorrection,
  getSamplingCorrection,
  rederiveSptRow,
  type SptFactors,
} from "@/lib/sptCalculations";

const baseFactors: SptFactors = {
  energyRatio: "60",
  boreholeDiameter: "100",
  rodLength: "10",
  samplingMethod: "standard",
  unitWeight: "18",
};

describe("getBoreholeCorrection", () => {
  it("uses Skempton-style diameter breakpoints", () => {
    expect(getBoreholeCorrection("65")).toBe(1.0);
    expect(getBoreholeCorrection("100")).toBe(1.0); // common 100mm hole should not be over-corrected
    expect(getBoreholeCorrection("115")).toBe(1.0);
    expect(getBoreholeCorrection("150")).toBe(1.05);
    expect(getBoreholeCorrection("200")).toBe(1.15);
  });

  it("defaults to 1.0 for missing/invalid diameter", () => {
    expect(getBoreholeCorrection("")).toBe(1.0);
    expect(getBoreholeCorrection("0")).toBe(1.0);
    expect(getBoreholeCorrection("-10")).toBe(1.0);
  });
});

describe("getRodCorrection", () => {
  it("applies Skempton rod-length factors", () => {
    expect(getRodCorrection("3")).toBe(0.75);
    expect(getRodCorrection("4")).toBe(0.75);
    expect(getRodCorrection("5")).toBe(0.85);
    expect(getRodCorrection("6")).toBe(0.85);
    expect(getRodCorrection("8")).toBe(0.95);
    expect(getRodCorrection("10")).toBe(0.95);
    expect(getRodCorrection("12")).toBe(1.0);
  });

  it("defaults to 1.0 for missing/invalid rod length", () => {
    expect(getRodCorrection("")).toBe(1.0);
    expect(getRodCorrection("0")).toBe(1.0);
  });
});

describe("getSamplingCorrection", () => {
  it("reduces for liners and keeps standard at 1.0", () => {
    expect(getSamplingCorrection("standard")).toBe(1.0);
    expect(getSamplingCorrection("liners")).toBe(0.85);
  });
});

describe("calculateN60", () => {
  it("computes N60 from N and correction factors", () => {
    // N=20, ER=60, CB(100mm)=1.0, CS=1.0, CR(10m)=0.95 => 19.0
    expect(calculateN60(20, baseFactors)).toBeCloseTo(19.0, 5);
  });

  it("applies energy ratio and liner correction", () => {
    const factors: SptFactors = { ...baseFactors, energyRatio: "70", samplingMethod: "liners", rodLength: "12" };
    // 20 * (70/60) * 1.0 * 0.85 * 1.0 = 19.833...
    expect(calculateN60(20, factors)).toBeCloseTo(19.8333, 3);
  });
});

describe("calculateN1_60", () => {
  it("applies overburden correction using depth and unit weight", () => {
    // depth=5m, gamma=18 => sigma'v=90kPa, CN=sqrt(100/90)=1.0541
    expect(calculateN1_60(19, "5", "18")).toBeCloseTo(20.027, 2);
  });

  it("caps CN at 2.0 for shallow depths", () => {
    // depth=1m, gamma=18 => sigma'v=18kPa, sqrt(100/18)=2.357 -> capped to 2.0
    expect(calculateN1_60(10, "1", "18")).toBeCloseTo(20.0, 5);
  });

  it("returns N60 when depth is missing/invalid", () => {
    expect(calculateN1_60(15, "", "18")).toBe(15);
    expect(calculateN1_60(15, "0", "18")).toBe(15);
    expect(calculateN1_60(15, "-2", "18")).toBe(15);
  });
});

describe("rederiveSptRow", () => {
  it("derives N60 and N1_60 from raw row inputs", () => {
    const out = rederiveSptRow({ depth: "5", blowCount: "20" }, baseFactors);
    expect(out.n60).toBe("19.0");
    expect(out.n1_60).toBe("20.0");
  });

  it("clears derived values when blow count is missing/invalid", () => {
    expect(rederiveSptRow({ depth: "5", blowCount: "" }, baseFactors)).toMatchObject({ n60: "", n1_60: "" });
    expect(rederiveSptRow({ depth: "5", blowCount: "abc" }, baseFactors)).toMatchObject({ n60: "", n1_60: "" });
  });

  it("preserves depth/blowCount and recomputes when factors change", () => {
    const row = { depth: "5", blowCount: "20", n60: "old", n1_60: "old" };
    const out = rederiveSptRow(row, { ...baseFactors, samplingMethod: "liners" });
    // 20 * 1.0 * 1.0 * 0.85 * 0.95 = 16.15 (toFixed => "16.1" due to FP representation)
    expect(out.depth).toBe("5");
    expect(out.blowCount).toBe("20");
    expect(out.n60).toBe("16.1");
    expect(out.n1_60).toBe("17.0");
  });
});
