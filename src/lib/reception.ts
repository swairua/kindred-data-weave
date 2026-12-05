/**
 * Shared acknowledgement + helpers for the sample-reception flow in compress/.
 *
 * The three mockups describe one pipeline: Log a consignment (wizard) ->
 * Sample reception (dashboard) -> Sample receipt acknowledgement (print).
 * Reception has no backend tables yet, so consignments persist through
 * `listReceptionConsignments` / `saveReceptionConsignment` (server row when
 * the table ships, localStorage until then). This module owns the pure,
 * unit-testable half: numbering, hold gating and due-date maths.
 */

/** Sample condition chips exactly as shown on the log-a-consignment grid. */
export type ReceptionCondition = "Intact" | "Disturbed" | "Seal broken" | "Too little";

/** Material chips offered in step 1 of the log-a-consignment wizard. */
export const RECEIVED_MATERIALS = [
  "Soil",
  "Rock samples",
  "Concrete cubes",
  "Water",
  "Reinforcement bars",
] as const;

export interface ReceptionSampleInput {
  labId: string;
  clientMark: string;
  location: string;
  depthLabel: string;
  sampleType: string;
  container: string;
  condition: ReceptionCondition;
  dueDate?: string;
  onHoldReason?: string;
  tests: string[];
  customFields?: { key: string; value: string }[];
}

/** Area where a custom field or photo applies. */
export type ReceptionFieldArea = 'consignment' | 'transport' | 'sample' | 'tests';

export interface ReceptionFieldDefinition {
  id: number;
  area: ReceptionFieldArea;
  fieldKey: string;
  label: string;
  valueType: 'text' | 'number' | 'date' | 'select';
  options?: string[];
  sortOrder: number;
  isRequired: boolean;
  isActive: boolean;
}

export interface ReceptionPhoto {
  id: number;
  rcNo: string;
  filePath: string;
  originalFilename?: string;
  fileSize?: number;
  mimeType?: string;
  caption?: string;
  uploadedBy?: number;
  createdAt?: string;
}

export interface ReceptionConsignmentInput {
  rcNo: string;
  jobNo: string;
  client: string;
  project: string;
  clientRef: string;
  deliveredBy: string;
  receivedAt: string;
  methodSet: string;
  receivedBy: string;
  storagePlan: string;
  status: "draft" | "logged" | "on-hold" | "in-testing" | "processed";
  samples: ReceptionSampleInput[];
  receivedMaterials?: string[];
  /** Transport checks ticked on receipt ("Cool box used for U100s", …). */
  transportChecks?: {
    coolBox?: boolean;
    tubesUpright?: boolean;
    fieldLog?: boolean;
  };
  sampleTypeTags?: string[];
  /** User-defined custom fields per area. Stored inside payload_json keyed by field_key. */
  customFields?: { key: string; value: string }[];            // consignment-level fields
  transportCustomFields?: { key: string; value: string }[];   // transport-check fields
  testCustomFields?: { key: string; value: string }[];
  /** Attached photos of the consignment (replaces the old photosCount counter). */
  photos?: ReceptionPhoto[];
  /** Date the cubes in this consignment were cast — drives the crushing due dates. */
  cubeCastDate?: string;
  /** Latest linked project ID, kept for the reception table's project column. */
  projectId?: number | null;
  projectIds?: number[];
  /** One project per processed test type, each with the record IDs it created. */
  processedProjects?: ReceptionProcessedProject[];
  /** When every sample×test was processed into project(s). */
  processedAt?: string | null;
  /** Report number for the consignment. */
  reportNo?: string;
}

export interface ReceptionProcessedProject {
  testType: string;
  projectId: number;
  processedAt: string;
  /** Sample×test pairs (`labId:code`) covered by this project. */
  pairKeys: string[];
  /** Test-result ID per pair key; the "coring" key holds the coring record. */
  resultIds: Record<string, number>;
  compressiveTestId?: number;
}

export interface ReceptionPendingPair {
  key: string;
  labId: string;
  code: string;
  testType: string;
  sample: ReceptionSampleInput;
}

export const receptionPairKey = (labId: string, code: string): string => `${labId}:${code}`;

/** Consignments processed before per-type tracking only carry a project link. */
export const hasLegacyProjectLink = (consignment: ReceptionConsignmentInput): boolean =>
  !consignment.processedProjects && Boolean(consignment.projectId || consignment.processedAt);

/** Test-code columns of the "Tests requested" matrix. */
export const RECEPTION_TEST_CODES = [
  "MC",
  "PSD",
  "HYD",
  "ATT",
  "CMP",
  "CBR",
  "UU",
  "CON",
  "CHEM",
  "CCS",
  "CORE",
] as const;

export type ReceptionTestCode = (typeof RECEPTION_TEST_CODES)[number];

/** Sample conditions that force the sample (and its tests) onto hold. */
export const HOLD_CONDITIONS: ReceptionCondition[] = ["Seal broken", "Too little"];

export const isSampleOnHold = (condition: string): boolean =>
  (HOLD_CONDITIONS as string[]).includes(condition);

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Next sequential Lab ID for a job, e.g. `26-0418/06`.
 * Existing ids are scanned for the `/NN` suffix; gaps are not reused.
 */
export const nextLabId = (jobNo: string, existing: string[]): string => {
  let max = 0;
  for (const id of existing) {
    const match = new RegExp(`^${escapeRegExp(jobNo)}/(\\d+)$`).exec(id.trim());
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `${jobNo}/${String(max + 1).padStart(2, "0")}`;
};

/** Next sequential consignment number, e.g. `RC-26-0419`. */
export const nextRcNo = (existing: string[]): string => {
  let max = 0;
  let prefix = "RC-26";
  for (const rc of existing) {
    const match = /^RC-(\d+)-(\d+)$/.exec(rc.trim());
    if (match) {
      prefix = `RC-${match[1]}`;
      max = Math.max(max, Number(match[2]));
    }
  }
  return `${prefix}-${String(max + 1).padStart(4, "0")}`;
};

/** Count held samples / requested tests for the summary rail. */
export const receptionSummary = (samples: ReceptionSampleInput[]) => {
  const onHold = samples.filter((s) => isSampleOnHold(s.condition)).length;
  const tests = samples.reduce((n, s) => n + s.tests.length, 0);
  const heldTests = samples
    .filter((s) => isSampleOnHold(s.condition))
    .reduce((n, s) => n + s.tests.length, 0);
  return { samples: samples.length, tests, onHold, heldTests };
};

/**
 * Cube crushing due dates computed from the cast date, as shown on the
 * reception dashboard ("Cubes due for crushing"). Standard 7- and 28-day breaks.
 */
export const cubeDueDates = (dateOfCast: string): { sevenDay: string | null; twentyEightDay: string | null } => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOfCast.trim());
  if (!match) return { sevenDay: null, twentyEightDay: null };
  const base = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(base.getTime())) return { sevenDay: null, twentyEightDay: null };
  const iso = (days: number) => {
    const d = new Date(base);
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  return { sevenDay: iso(7), twentyEightDay: iso(28) };
};

/** A blank grid row with the next Lab ID filled in. */
export const emptyReceptionSample = (labId: string): ReceptionSampleInput => ({
  labId,
  clientMark: "",
  location: "",
  depthLabel: "",
  sampleType: "",
  container: "",
  condition: "Intact",
  tests: [],
});

const localDateTime = (date: Date): string => {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** A blank consignment draft matching the wizard defaults. */
export const emptyReceptionConsignment = (rcNo: string): ReceptionConsignmentInput => ({
  rcNo,
  jobNo: "",
  client: "",
  project: "",
  clientRef: "",
  deliveredBy: "",
  receivedAt: localDateTime(new Date()),
  methodSet: "BS 1377-2:2022",
  receivedBy: "",
  storagePlan: "Auto by type",
  status: "draft",
  samples: [],
  receivedMaterials: [],
  sampleTypeTags: [],
  customFields: [],
  transportCustomFields: [],
  photos: [],
  reportNo: "",
});

/** Short description of a sample type, as shown under the type on the samples grid. */
export const SAMPLE_TYPE_NOTES: Record<string, string> = {
  "Disturbed bulk": "Heavy-duty bag",
  "Undisturbed U100": "U100 tube, waxed & capped",
  "SPT split-spoon": "Jar, sealed",
  Groundwater: "1 L bottle",
  "Concrete cube": "150 mm cube",
};

/** The type/container pair used when a sample type is chosen on the grid. */
export const SAMPLE_TYPE_CONTAINERS: Record<string, string> = {
  Soil: "Soil sample",
  "Rock samples": "Rock sample",
  "Concrete cubes": "150 mm cube",
  Water: "1 L bottle",
  "Reinforcement bars": "Bar sample",
  "Disturbed bulk": "Heavy-duty bag",
  "Undisturbed U100": "U100 tube, waxed & capped",
  "SPT split-spoon": "Jar, sealed",
  Groundwater: "1 L bottle",
  "Concrete cube": "150 mm cube",
};

/** Short tag shown next to the Lab ID on the tests-requested matrix. */
export const sampleTypeTag = (sampleType: string): string => {
  const trimmed = sampleType.trim();
  if (!trimmed) return "Sample";
  if (trimmed === "Undisturbed U100") return "U100";
  if (trimmed === "SPT split-spoon") return "SPT";
  if (trimmed === "Disturbed bulk") return "Bulk";
  if (trimmed === "Groundwater") return "Water";
  if (trimmed === "Concrete cube" || trimmed === "Concrete cubes") return "Cube";
  if (trimmed === "Water") return "Water";
  return trimmed;
};

/**
 * Best-effort material inference for older consignments that were saved before
 * step 1 existed. Sample type wins; requested test codes are the fallback when
 * the sample type was never entered. Never guesses when there is no evidence —
 * an empty result keeps the "What are we receiving?" step active.
 */
const MATERIAL_BY_SAMPLE_TYPE: Record<string, string> = {
  "disturbed bulk": "Soil",
  "undisturbed u100": "Soil",
  "spt split-spoon": "Soil",
  groundwater: "Water",
  water: "Water",
  "concrete cube": "Concrete cubes",
  "concrete cubes": "Concrete cubes",
  rock: "Rock samples",
  "rock samples": "Rock samples",
  "reinforcement bars": "Reinforcement bars",
  rebar: "Reinforcement bars",
};

const MATERIAL_BY_TEST_CODE: Record<string, string> = {
  ATT: "Soil",
  MC: "Soil",
  PSD: "Soil",
  HYD: "Soil",
  CBR: "Soil",
  CHEM: "Soil",
  CMP: "Soil",
  SPT: "Soil",
  CPT: "Soil",
  UU: "Soil",
  CON: "Soil",
  SLUMP: "Concrete cubes",
  NDT: "Concrete cubes",
  CORING: "Concrete cubes",
  COMP: "Concrete cubes",
  CS: "Concrete cubes",
};

export const deriveReceivedMaterials = (consignment: ReceptionConsignmentInput): string[] => {
  const found = new Set<string>();
  for (const sample of consignment.samples || []) {
    const byType = MATERIAL_BY_SAMPLE_TYPE[(sample.sampleType || "").trim().toLowerCase()];
    if (byType) found.add(byType);
    for (const code of sample.tests || []) {
      const byCode = MATERIAL_BY_TEST_CODE[(code || "").trim().toUpperCase()];
      if (byCode) found.add(byCode);
    }
  }
  return Array.from(found);
};

/** Normalise the stored material chips: trim, drop blanks and duplicates. */
export const cleanReceivedMaterials = (materials: string[] | undefined): string[] =>
  Array.from(new Set((materials || []).map((material) => material.trim()).filter(Boolean)));

/** Human-readable consignment status, matching the dashboard status pills. */
export const RECEPTION_STATUS_LABELS: Record<ReceptionConsignmentInput["status"], string> = {
  draft: "To log",
  logged: "Logged",
  "on-hold": "On hold",
  "in-testing": "In testing",
  processed: "Processed",
};

/**
 * A consignment is on hold when any of its samples failed the intake condition.
 * Drafts are never on hold — they have not been received yet.
 */
export const consignmentIsOnHold = (consignment: ReceptionConsignmentInput): boolean =>
  consignment.samples.some((s) => isSampleOnHold(s.condition));

/**
 * Derive the consignment status from its samples. A consignment with a held
 * sample is "on hold"; one that has been received is "logged"; drafts stay drafts.
 */
export const deriveConsignmentStatus = (
  consignment: ReceptionConsignmentInput,
): ReceptionConsignmentInput["status"] => {
  if (consignment.status === "draft") return "draft";
  if (consignmentIsOnHold(consignment)) return "on-hold";
  return "logged";
};

/** Material column of the dashboard table, derived from the sample types. */
export const consignmentMaterial = (consignment: ReceptionConsignmentInput): string => {
  const types = new Set<string>();
  for (const sample of consignment.samples) {
    const tag = sampleTypeTag(sample.sampleType);
    if (tag !== "Sample") types.add(tag);
  }
  if (types.size === 0) return "—";
  if (types.has("Cube")) return "Concrete cubes 150 mm";
  const hasWater = types.has("Water");
  const rest = Array.from(types)
    .filter((tag) => tag !== "Water")
    .map((tag) => (tag === "Bulk" ? "bulk" : tag));
  const body = rest.join(", ");
  if (hasWater && body) return `Soil: ${body}; water`;
  if (hasWater) return "Soil: water";
  return `Soil: ${body}`;
};

/** Material column of the dashboard table, derived from the sample types. */
export const receptionTestCodeToTestType = (code: string): "compressive" | "atterberg" | "grading" | "proctor" | "coring" | null => {
  switch (code) {
    // CMP is Compaction (Proctor) in the reception matrix, not concrete cubes.
    case "CMP":
    case "MC":
      return "proctor";
    case "ATT":
      return "atterberg";
    // UU triaxial and oedometer consolidation are soil-strength tests; no dedicated
    // registered type exists yet, so they are grouped with the soil classification family.
    case "UU":
    case "CON":
      return "atterberg";
    case "PSD":
    case "HYD":
    case "CBR":
    case "CHEM":
      return "grading";
    case "CCS":
      return "compressive";
    case "CORE":
      return "coring";
    default:
      return null;
  }
};

/** The five test types that can be created into projects from a reception. */
export const ALLOWED_RECEPTION_TEST_TYPES = new Set(["atterberg", "proctor", "grading", "compressive", "coring"]);

/** Sample×test pairs not yet covered by a processed project, in intake order. */
export const pendingReceptionPairs = (
  consignment: ReceptionConsignmentInput,
  overrides: Record<string, string> = {},
): ReceptionPendingPair[] => {
  if (hasLegacyProjectLink(consignment)) return [];
  const covered = new Set((consignment.processedProjects ?? []).flatMap((p) => p.pairKeys));
  const pending: ReceptionPendingPair[] = [];
  for (const sample of consignment.samples || []) {
    for (const code of sample.tests || []) {
      const key = receptionPairKey(sample.labId, code);
      if (covered.has(key)) continue;
      const testType = overrides[key] || receptionTestCodeToTestType(code);
      if (!testType) continue;
      pending.push({ key, labId: sample.labId, code, testType, sample });
    }
  }
  return pending;
};

/** Describes samples whose test codes cannot become project records; null when every code maps. */
export const intakeTestWarning = (consignment: ReceptionConsignmentInput): string | null => {
  const untested = (consignment.samples || []).filter((s) => (s.tests || []).length === 0).length;
  const unmapped = new Set<string>();
  for (const sample of consignment.samples || []) {
    for (const code of sample.tests || []) {
      if (!receptionTestCodeToTestType(code)) unmapped.add(code);
    }
  }
  const parts: string[] = [];
  if (untested > 0) parts.push(`${untested} sample${untested === 1 ? " has" : "s have"} no test selected`);
  if (unmapped.size > 0) parts.push(`${[...unmapped].join(", ")} ${unmapped.size === 1 ? "has" : "have"} no project test type`);
  return parts.length > 0 ? `${parts.join("; ")}. These will not be created as project records.` : null;
};

export const isReceptionFullyProcessed = (consignment: ReceptionConsignmentInput): boolean =>
  hasLegacyProjectLink(consignment) || (!!consignment.processedProjects?.length && pendingReceptionPairs(consignment).length === 0);

export const getTestTypesFromConsignment = (consignment: ReceptionConsignmentInput): Set<string> => {
  const types = new Set<string>();
  for (const sample of consignment.samples || []) {
    for (const code of sample.tests || []) {
      const t = receptionTestCodeToTestType(code);
      if (t) types.add(t);
    }
  }
  return types;
};

export const getPrimaryTestTypeFromConsignment = (consignment: ReceptionConsignmentInput): string => {
  const codes = new Set<string>();
  for (const sample of consignment.samples || []) {
    for (const code of sample.tests || []) {
      codes.add(code);
    }
  }
  if (codes.has("ATT") || codes.has("UU") || codes.has("CON")) return "atterberg";
  if (codes.has("CMP") || codes.has("MC")) return "proctor";
  if (codes.has("PSD") || codes.has("HYD") || codes.has("CBR") || codes.has("CHEM")) return "grading";
  return "atterberg";
};
