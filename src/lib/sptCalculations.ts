export interface SptFactors {
  energyRatio: string;
  boreholeDiameter: string;
  rodLength: string;
  samplingMethod: string;
  unitWeight: string;
}

export interface SptRow {
  depth: string;
  blowCount: string;
  n60?: string;
  n1_60?: string;
}

// CB (borehole diameter) per Skempton (1986): 65-115 mm => 1.0, 150 mm => 1.05, 200 mm => 1.15.
export const getBoreholeCorrection = (diameterMm: string): number => {
  const d = parseFloat(diameterMm);
  if (!d || d <= 0) return 1.0;
  if (d <= 115) return 1.0;
  if (d <= 150) return 1.05;
  return 1.15;
};

export const getSamplingCorrection = (method: string): number => {
  return method === "liners" ? 0.85 : 1.0;
};

// CR (rod length) per Skempton (1986): >10 m => 1.0, 6-10 m => 0.95, 4-6 m => 0.85, 3-4 m => 0.75.
export const getRodCorrection = (lengthM: string): number => {
  const l = parseFloat(lengthM);
  if (!l || l <= 0) return 1.0;
  if (l <= 4) return 0.75;
  if (l <= 6) return 0.85;
  if (l <= 10) return 0.95;
  return 1.0;
};

// N60 = N * (ER/60) * CB * CS * CR
export const calculateN60 = (n: number, factors: SptFactors): number => {
  const er = parseFloat(factors.energyRatio) || 60;
  const cb = getBoreholeCorrection(factors.boreholeDiameter);
  const cs = getSamplingCorrection(factors.samplingMethod);
  const cr = getRodCorrection(factors.rodLength);
  return n * (er / 60) * cb * cs * cr;
};

// Overburden correction varies with depth (σ'v ≈ γ·z). CN is capped at 2.0 (Liao & Whitman).
export const calculateN1_60 = (n60: number, depthM: string, unitWeightKnM3: string): number => {
  const pa = 100; // reference pressure kPa
  const z = parseFloat(depthM);
  if (!z || isNaN(z) || z <= 0) return n60;
  const g = parseFloat(unitWeightKnM3) || 18;
  if (g <= 0) return n60;
  const sigmaV = g * z;
  const cn = Math.min(Math.sqrt(pa / sigmaV), 2.0);
  return n60 * cn;
};

export const rederiveSptRow = (row: SptRow, factors: SptFactors): SptRow => {
  const n = parseFloat(row.blowCount);
  if (!row.blowCount || !n || isNaN(n)) return { ...row, n60: "", n1_60: "" };
  const n60 = calculateN60(n, factors);
  return {
    ...row,
    n60: n60.toFixed(1),
    n1_60: calculateN1_60(n60, row.depth, factors.unitWeight).toFixed(1),
  };
};
