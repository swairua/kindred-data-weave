/**
 * Engineering-standard registry.
 *
 * A project carries one standard per test family. Calculations read the
 * resolved definition so the same raw inputs can be recomputed under BS or
 * ASTM rules, and report generators print the matching reference instead of a
 * hardcoded caption. Default values deliberately preserve the lab's current
 * behaviour for projects created before the standard field existed.
 */
import { readRecord } from "./api";

export type StandardFamily = "compressive" | "atterberg" | "proctor" | "grading";

export interface StandardDefinition {
  id: string;
  /** Canonical value stored on projects / policy settings. */
  label: string;
  /** Canonical label for standards reference material. */
  pdfLabel: string;
  family: StandardFamily;
  constants: Record<string, number | string | boolean>;
}

export const STANDARDS: StandardDefinition[] = [
  {
    id: "BS_EN_12390_3", label: "BS EN 12390-3", pdfLabel: "BS EN 12390 - 3 : 2002", family: "compressive",
    constants: { acceptanceMarginMpa: 4, allowSingleCubeBelowTarget: true },
  },
  {
    id: "ASTM_C39", label: "ASTM C39", pdfLabel: "ASTM C39 / C39M", family: "compressive",
    constants: { acceptanceMarginMpa: 0, allowSingleCubeBelowTarget: false },
  },
  {
    id: "BS_1377_2_ATT", label: "BS 1377-2", pdfLabel: "BS 1377 PART 2, 4.3 : 1990", family: "atterberg",
    constants: { liquidLimitMethod: "cone", minLiquidTrials: 3, minPlasticTrials: 2 },
  },
  {
    id: "ASTM_D4318", label: "ASTM D4318", pdfLabel: "ASTM D4318 (Casagrande)", family: "atterberg",
    // Our capture form records cone penetrations; ASTM mode uses the same data
    // with ASTM minimum-trial rules and an explicit report caption.
    constants: { liquidLimitMethod: "cone-astm-approx", minLiquidTrials: 2, minPlasticTrials: 2 },
  },
  {
    id: "BS_1377_4", label: "BS 1377-4", pdfLabel: "BS 1377 PART 4, 3.3 : 1990", family: "proctor",
    constants: { layers: 3, blowsPerLayer: 27, rammerMassKg: 2.5, dropHeightMm: 300 },
  },
  {
    id: "ASTM_D698", label: "ASTM D698", pdfLabel: "ASTM D698 (Standard Proctor)", family: "proctor",
    constants: { layers: 3, blowsPerLayer: 25, rammerMassKg: 2.5, dropHeightMm: 305 },
  },
  {
    id: "BS_1377_2_PSD", label: "BS 1377-2", pdfLabel: "BS 1377 2:1990: 9.2/9.3/9.4 & 9.5", family: "grading",
    constants: { hydrometerRd: 10.1, temperatureCorrection: false },
  },
  {
    id: "ASTM_D422", label: "ASTM D422", pdfLabel: "ASTM D422", family: "grading",
    constants: { hydrometerRd: 10.0, temperatureCorrection: true },
  },
];

export const DEFAULT_STANDARD_IDS: Record<StandardFamily, string> = {
  compressive: "BS_EN_12390_3",
  atterberg: "BS_1377_2_ATT",
  proctor: "BS_1377_4",
  grading: "BS_1377_2_PSD",
};

export const familyForTestKey = (testKey?: string | null): StandardFamily | null => {
  const key = (testKey || "").toLowerCase();
  if (key.includes("compress") || key === "cube") return "compressive";
  if (key.includes("atterberg") || key === "att") return "atterberg";
  if (key.includes("proctor") || key.includes("moisture") || key.includes("density") || key === "cmp") return "proctor";
  if (key.includes("grading") || key.includes("particle") || key.includes("psd") || key.includes("hydrometer") || key === "psd" || key === "hyd") return "grading";
  return null;
};

export const findStandard = (value?: string | null, family?: StandardFamily | null): StandardDefinition | null => {
  if (!value) return null;
  const needle = value.trim().toLowerCase();
  return STANDARDS.find((s) =>
    (!family || s.family === family) &&
    (s.id.toLowerCase() === needle || s.label.toLowerCase() === needle || s.pdfLabel.toLowerCase() === needle),
  ) ?? null;
};

/** Resolve a test's standard: project choice first, then lab policy, then the built-in default. */
export const resolveStandard = (
  family: StandardFamily,
  projectStandard?: string | null,
  policyStandard?: string | null,
): StandardDefinition => {
  const byFamily = (value?: string | null) => findStandard(value, family);
  return byFamily(projectStandard)
    ?? byFamily(policyStandard ?? cachedPolicy.defaultStandard)
    ?? STANDARDS.find((s) => s.id === DEFAULT_STANDARD_IDS[family])!;
};

/** Per-family constants from the resolved standard (used by recompute paths). */
export const standardConstants = (family: StandardFamily, projectStandard?: string | null): Record<string, number | string | boolean> =>
  resolveStandard(family, projectStandard).constants;

/** Compaction effort fields used when a new Proctor record is created. */
export const effortForStandard = (projectStandard?: string | null) => {
  const c = standardConstants("proctor", projectStandard);
  return {
    layers: String(c.layers),
    blowsPerLayer: String(c.blowsPerLayer),
    rammerMass: String(c.rammerMassKg),
    dropHeight: String(c.dropHeightMm),
  };
};

export interface LabStandardPolicy {
  defaultStandard?: string | null;
  activeStandards?: string[];
}

/** Latest policy, cached after loadStandardPolicy(); applies when a caller gives no explicit fallback. */
let cachedPolicy: LabStandardPolicy = {};

export const loadStandardPolicy = async (): Promise<LabStandardPolicy> => {
  try {
    cachedPolicy = await fetchStandardPolicy();
  } catch {
    /* keep previous cache; policy is optional */
  }
  return cachedPolicy;
};

/** Resets the cached policy (tests / after Settings save). */
export const resetStandardPolicyCache = (): void => { cachedPolicy = {}; };

export const standardIsActive = (family: StandardFamily, value?: string | null): boolean => {
  const standard = findStandard(value, family);
  if (!standard) return false;
  const active = cachedPolicy.activeStandards;
  return !active?.length || active.includes(standard.id) || active.includes(standard.label);
};

export const defaultActiveStandard = (family: StandardFamily): StandardDefinition => {
  const preferred = resolveStandard(family);
  return standardIsActive(family, preferred.id)
    ? preferred
    : availableStandards(family)[0] ?? preferred;
};

/** Standards offered for a family, restricted to active_standards when the admin configured any. */
export const availableStandards = (family: StandardFamily): StandardDefinition[] => {
  const all = STANDARDS.filter((s) => s.family === family);
  const active = cachedPolicy.activeStandards;
  if (!active || active.length === 0) return all;
  return all.filter((s) => active.includes(s.id) || active.includes(s.label));
};

/** Reads the write-only settings the lab admin already edits in Settings. */
export const fetchStandardPolicy = async (): Promise<LabStandardPolicy> => {
  const readSafe = async (table: string) => {
    try {
      return await readRecord<Record<string, unknown>>(table, 1);
    } catch {
      return null;
    }
  };
  const [policy, compliance] = await Promise.allSettled([
    readSafe("policy_settings"),
    readSafe("compliance_settings"),
  ]);
  const raw = policy.status === "fulfilled" ? policy.value?.data?.default_standard : null;
  const active = compliance.status === "fulfilled" ? compliance.value?.data?.active_standards : null;
  let names: string[] = [];
  if (Array.isArray(active)) names = active.map(String);
  else if (typeof active === "string") {
    try { names = JSON.parse(active).map(String); } catch { names = []; }
  }
  return { defaultStandard: typeof raw === "string" ? raw : null, activeStandards: names };
};
