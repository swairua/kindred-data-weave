import { listRecords } from "@/lib/api";

interface StoredSampleRow {
  id: number | string;
  project_id: number | string;
  test_key: string;
  sample_label?: string | null;
}

export const normalizeSampleId = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

export const duplicateSampleIdMessage = (sampleId: string) =>
  `Sample ID "${sampleId.trim()}" is already used in this project. Give each record a unique Sample ID.`;

export const findDuplicateSampleIdInList = (sampleIds: ReadonlyArray<string | null | undefined>) => {
  const seen = new Set<string>();
  for (const sampleId of sampleIds) {
    const key = normalizeSampleId(sampleId);
    if (!key) continue;
    if (seen.has(key)) return (sampleId ?? "").trim();
    seen.add(key);
  }
  return null;
};

export const findStoredSampleIdConflict = async ({
  projectId,
  testKey,
  sampleId,
  excludeResultId,
}: {
  projectId: number;
  testKey: string;
  sampleId: string | null | undefined;
  excludeResultId?: number | null;
}) => {
  const key = normalizeSampleId(sampleId);
  if (!key) return null;
  const response = await listRecords<StoredSampleRow>("test_results", { limit: 5000 });
  const conflict = (response.data || []).find((row) =>
    Number(row.project_id) === Number(projectId)
    && row.test_key === testKey
    && Number(row.id) !== Number(excludeResultId ?? -1)
    && normalizeSampleId(row.sample_label) === key,
  );
  return conflict ? (sampleId ?? "").trim() : null;
};
