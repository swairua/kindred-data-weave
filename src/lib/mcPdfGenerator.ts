import { jsPDF } from "jspdf";
import { resolveStandard } from "./standards";
import { fetchReportBrand } from "./companyDetails";
import type { AdminImages } from "./imageUtils";
import { addFittedImage } from "./pdfImageFit";
import { pdfFileName } from "./pdfGenerator";
import {
  formatDensityTick,
  formatMoistureTick,
  mcClipSegment,
  mcCurveSamples,
  mcPointInRect,
  mcScales,
  mcTickLabelIndices,
  mcVoidSamples,
  toMcPlotPoints,
  voidLineCaption,
  type McClipRect,
  type McPoint,
  type McVoidLine,
} from "./mcChartGeometry";
import { calculateProctorPoint, type FieldAcceptance, type ProctorEffort, type ProctorRow, type ProctorSummary } from "./proctorRecords";

/**
 * Density/moisture content relationship report laid out like the sheet issued
 * by the testing laboratory (pages 47-48 of the reference report).
 *
 * The graph prefers the html2canvas capture of the on-screen chart so the
 * printed curve is identical to the screen, and falls back to a natively drawn
 * vector graph built from the same `mcChartGeometry` helpers when that capture
 * is unavailable.
 */

const MARGIN = 10;
const CONTENT_W = 190;
const ROW_H = 4.2;
const HEADER_H = 6;
const MIN_ROW_H = 3.4;

const COLORS = {
  dark: [0, 0, 0] as [number, number, number],
  labelBg: [214, 214, 214] as [number, number, number],
  plotBg: [242, 220, 219] as [number, number, number],
  curve: [192, 0, 0] as [number, number, number],
};

const BLANK = "__________";

interface Cell {
  /** Width in millimetres. */
  w: number;
  text: string;
  align?: "left" | "center" | "right";
  bold?: boolean;
  size?: number;
  /** Lower bound for the automatic shrink, for cells holding long captions. */
  minSize?: number;
  label?: boolean;
}

export interface McRecordView {
  label: string;
  sampleNumber: string;
  sampleDepthFrom: string;
  sampleDepthTo: string;
  sampledSubmittedBy: string;
  dateSubmitted: string;
  dateTested: string;
  mouldVolume: string;
  specificGravity: string;
  rows: ProctorRow[];
}

export interface MoistureDensityPdfOptions {
  projectName?: string;
  clientName?: string;
  date?: string;
  dateTested?: string;
  dateReported?: string;
  testedBy?: string;
  checkedBy?: string;
  labOrganization?: string;
  /** Engineering standard resolved from the project; controls the printed reference. */
  standard?: string;
  /** "standard" or "modified": which of the two compaction methods this sheet reports. */
  method: "standard" | "modified";
  record: McRecordView;
  summary: ProctorSummary;
  /** Measured moisture content / dry density pairs. */
  points: McPoint[];
  /** Points of the fitted compaction curve. */
  fitted: McPoint[];
  /** Dashed constant-air-voids lines. */
  voidLines: McVoidLine[];
  /** Optional manual Y window for the graph, e.g. { y: { min: 1300, max: 1500 } }; blank = auto-fit. */
  axisLimits?: Readonly<{ x?: { min: number; max: number }; y?: { min: number; max: number } }>;
  /** html2canvas capture of the on-screen chart, when one was produced. */
  chartImage: string | null;
  skipDownload?: boolean;
  /** Additional samples in the same project, each generating a separate page. */
  samples?: MoistureDensityPdfOptions[];
}

const text = (value: string | number | null | undefined, fallback = BLANK): string => {
  if (value === null || value === undefined) return fallback;
  const trimmed = String(value).trim();
  return trimmed === "" || trimmed === "auto" ? fallback : trimmed;
};

const num = (value: number | null | undefined, digits = 1, fallback = BLANK): string =>
  value === null || value === undefined || !Number.isFinite(value) ? fallback : value.toFixed(digits);

/** Shrink a string until it fits its cell rather than letting it spill over the rule. */
const fitText = (d: jsPDF, value: string, maxWidth: number, startSize: number, minSize = 2.8): number => {
  let size = startSize;
  try {
    while (size > minSize && d.getTextWidth(value) > Math.max(maxWidth, 1)) size -= 0.25;
  } catch { /* jsPDF text metrics are unavailable in some environments */ }
  return size;
};

const imageParts = (dataUrl: string): { base64: string; format: "PNG" | "JPEG" } => {
  const match = /^(data:image\/(\w+);base64,)(.+)$/.exec(dataUrl);
  if (!match) return { base64: dataUrl, format: "PNG" };
  const mime = match[2].toLowerCase();
  return { base64: match[3], format: mime === "jpeg" || mime === "jpg" ? "JPEG" : "PNG" };
};

/** Draw one row of ruled cells and return the y below it. Supports "\n" two-line captions. */
const drawCells = (d: jsPDF, x: number, y: number, h: number, cells: Cell[]): number => {
  let cx = x;
  d.setDrawColor(...COLORS.dark);
  d.setLineWidth(0.2);
  for (const cell of cells) {
    const shade = cell.label ? COLORS.labelBg : ([255, 255, 255] as [number, number, number]);
    d.setFillColor(shade[0], shade[1], shade[2]);
    d.rect(cx, y, cell.w, h, "FD");
    const value = (cell.text ?? "").trim();
    if (value) {
      const lines = value.split("\n").map((line) => line.trim()).filter(Boolean);
      const longest = lines.reduce((a, b) => (a.length >= b.length ? a : b), "");
      const size = fitText(d, longest, cell.w - 1.2, cell.size ?? 6.2, cell.minSize ?? 2.8);
      d.setFontSize(size);
      d.setFont("helvetica", cell.bold ? "bold" : "normal");
      d.setTextColor(...COLORS.dark);
      const align = cell.align ?? "left";
      const tx = align === "left" ? cx + 0.8 : align === "right" ? cx + cell.w - 0.8 : cx + cell.w / 2;
      const lineH = size * 0.38;
      const startY = lines.length > 1 ? y + h / 2 - lineH / 2 : y + h / 2;
      lines.forEach((line, index) => {
        d.text(line, tx, startY + index * lineH, { align, baseline: "middle" });
      });
    }
    cx += cell.w;
  }
  return y + h;
};

/** Client / project / sample identification block, as printed above the tables. */
const drawHeader = (d: jsPDF, x: number, y: number, o: MoistureDensityPdfOptions, rowH = ROW_H): number => {
  const { record } = o;
  const depth = [record.sampleDepthFrom, record.sampleDepthTo].filter(Boolean).join(" - ");
  let cy = y;
  cy = drawCells(d, x, cy, rowH, [
    { w: 28, text: "Client name:", label: true, bold: true },
    { w: 116, text: text(o.clientName) },
    { w: 26, text: "Date submitted:", label: true, bold: true },
    { w: 20, text: text(record.dateSubmitted || o.date) },
  ]);
  cy = drawCells(d, x, cy, rowH, [
    { w: 28, text: "Project/Site Name:", label: true, bold: true },
    { w: 116, text: text(o.projectName) },
    { w: 26, text: "Date tested:", label: true, bold: true },
    { w: 20, text: text(record.dateTested || o.dateTested) },
  ]);
  cy = drawCells(d, x, cy, rowH, [
    { w: 20, text: "Sample ID:", label: true, bold: true },
    { w: 18, text: text(record.label) },
    { w: 26, text: "Sample depth (M):", label: true, bold: true },
    { w: 20, text: text(depth) },
    { w: 20, text: "Sample No:", label: true, bold: true },
    { w: 18, text: text(record.sampleNumber) },
    { w: 38, text: "Sampled and submitted by:", label: true, bold: true, size: 5.8 },
    { w: 30, text: text(record.sampledSubmittedBy) },
  ]);
  return cy;
};
const POINT_LABELS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];

/**
 * Column widths shared by the bulk density and moisture content tables. The
 * caption column is fixed and the point columns share what is left, so a record
 * with fewer or more points still fills the content width.
 */
const tableColumns = (rowCount: number): { caption: number; point: number } => {
  const caption = 46;
  const point = Math.max((CONTENT_W - caption) / Math.max(rowCount, 1), 8);
  return { caption, point };
};

/** A table row: bold caption cell followed by one centred cell per point. */
const dataRow = (d: jsPDF, x: number, y: number, rowH: number, cells: { caption: number; point: number }, captionText: string, values: string[]): number =>
  drawCells(d, x, y, rowH, [
    { w: cells.caption, text: captionText, bold: true, size: 5.8 },
    ...values.map((value) => ({ w: cells.point, text: value, align: "center" as const })),
  ]);

/**
 * Upper table: the mould weighings and the bulk density they give, in the row
 * order of the printed sheet.
 */
const drawBulkTable = (d: jsPDF, x: number, y: number, o: MoistureDensityPdfOptions, rowH = ROW_H, headerH = HEADER_H): number => {
  const rows = o.record.rows;
  const columns = tableColumns(rows.length);
  const perRow = <T,>(getValue: (index: number) => T): T[] => rows.map((_, index) => getValue(index));
  const bulk = perRow((index) => calculateProctorPoint(rows[index], o.record.mouldVolume).bulkDensity);
  const wet = perRow((index) => calculateProctorPoint(rows[index], o.record.mouldVolume).wetMaterialMass);

  let cy = drawCells(d, x, y, headerH, [
    { w: columns.caption, text: "Moisture addition", label: true, bold: true },
    ...perRow((index) => POINT_LABELS[index] || String(index + 1)).map((caption) => ({
      w: columns.point, text: caption, label: true, bold: true, align: "center" as const,
    })),
  ]);
  cy = dataRow(d, x, cy, rowH, columns, "Moisture addition (cc)", perRow((index) => text(rows[index]?.moistureAdded)));
  cy = dataRow(d, x, cy, rowH, columns, "Wt mould + wet mat. (g)", perRow((index) => text(rows[index]?.mouldWetMass)));
  cy = dataRow(d, x, cy, rowH, columns, "Wt mould + base (g)", perRow((index) => text(rows[index]?.mouldTare)));
  cy = dataRow(d, x, cy, rowH, columns, "Wt wet material (g)", wet.map((value) => num(value, 0)));
  cy = dataRow(d, x, cy, rowH, columns, "Volume mould (cm³)", rows.map(() => num(Number.parseFloat(o.record.mouldVolume), 0)));
  return dataRow(d, x, cy, rowH, columns, "Bulk density (kg/m³)", bulk.map((value) => num(value, 0)));
};

/**
 * Lower table: the moisture content determination and the dry density derived
 * from it, again in the printed row order.
 */
const drawMoistureTable = (d: jsPDF, x: number, y: number, o: MoistureDensityPdfOptions, rowH = ROW_H, headerH = HEADER_H): number => {
  const rows = o.record.rows;
  const columns = tableColumns(rows.length);
  const perRow = <T,>(getValue: (index: number) => T): T[] => rows.map((_, index) => getValue(index));
  const calculated = perRow((index) => calculateProctorPoint(rows[index], o.record.mouldVolume));

  let cy = drawCells(d, x, y, headerH, [
    { w: columns.caption, text: "Container No", label: true, bold: true },
    ...rows.map((row) => ({
      w: columns.point, text: text(row.containerNumber), label: true, bold: true, align: "center" as const,
    })),
  ]);
  cy = dataRow(d, x, cy, rowH, columns, "Container + wet (g)", perRow((index) => text(rows[index]?.containerWetMass)));
  cy = dataRow(d, x, cy, rowH, columns, "Wt dry material (g)", perRow((index) => text(rows[index]?.containerDryMass)));
  cy = dataRow(d, x, cy, rowH, columns, "Wt of moisture (g)", calculated.map((point) => num(point.waterMass, 2)));
  cy = dataRow(d, x, cy, rowH, columns, "Wt of container (g)", perRow((index) => text(rows[index]?.containerTare)));
  cy = dataRow(d, x, cy, rowH, columns, "Moisture content (%)", calculated.map((point) => num(point.moistureContent, 1)));
  return dataRow(d, x, cy, rowH, columns, "Dry density (kg/m³)", calculated.map((point) => num(point.dryDensity, 0)));
};

/** One ruled row of results per entry, so long lines wrap onto their own row rather than overflowing. */
const resultRows = (o: MoistureDensityPdfOptions): Cell[][] => {
  const { summary } = o;
  const rows: Cell[][] = [
    [
      { w: 44, text: "Maximum Dry Density (kg/m³):", label: true, bold: true, size: 5.8 },
      { w: 26, text: num(summary.mdd, 0), align: "center", bold: true },
      { w: 60, text: "Optimum Moisture Content (%):", label: true, bold: true, size: 5.8, align: "right" },
      { w: 60, text: num(summary.omc, 1), align: "center", bold: true },
    ],
    [
      { w: 44, text: "Bulk Density (kg/m³):", label: true, bold: true, size: 5.8 },
      { w: 26, text: num(summary.bulkDensity, 0), align: "center", bold: true },
      { w: 60, text: BLANK, label: true, bold: true, size: 5.8, align: "right" },
      { w: 60, text: BLANK, align: "center" },
    ],
  ];
  summary.warnings.forEach((warning) => {
    rows.push([
      { w: 46, text: "Warning:", label: true, bold: true, size: 5.8 },
      { w: 144, text: warning, size: 5.6 },
    ]);
  });
  return rows;
};

const resultsBlockHeight = (o: MoistureDensityPdfOptions, rowH = ROW_H): number => resultRows(o).length * rowH;

/** Maximum dry density, bulk density and optimum moisture content, as printed below the graph. */
const drawResults = (d: jsPDF, x: number, y: number, o: MoistureDensityPdfOptions, rowH = ROW_H): number =>
  resultRows(o).reduce((cy, cells) => drawCells(d, x, cy, rowH, cells), y);
/**
 * The graph block is authored in the same 384.28-unit space as the on-screen
 * SVG. That space came off an A4 page in points, so one unit is 0.352778 mm and
 * geometry, line weights and type sizes all scale together.
 */
const REF_UNIT_MM = 0.352778;
const REF_BLOCK_UNITS = 384.28;
const REF_BLOCK_H_UNITS = 214;
/** Plot rectangle inside the chart block, in the same units as the on-screen SVG. */
const PLOT_UNITS = { x: 44, y: 20, w: 316, h: 150 };

/** jsPDF has no dashed-line mode, so a dashed rule is drawn as alternating segments. */
const dashedLine = (d: jsPDF, fromX: number, fromY: number, toX: number, toY: number, dash: number, gap: number): void => {
  const length = Math.hypot(toX - fromX, toY - fromY);
  if (length === 0) return;
  const ux = (toX - fromX) / length;
  const uy = (toY - fromY) / length;
  for (let offset = 0; offset < length; offset += dash + gap) {
    const end = Math.min(offset + dash, length);
    d.line(fromX + ux * offset, fromY + uy * offset, fromX + ux * end, fromY + uy * end);
  }
};

/**
 * Native vector graph, used whenever the html2canvas capture of the on-screen
 * chart is missing. It reads the same `mcChartGeometry` helpers the SVG uses, so
 * the printed graph matches the screen even when only vectors reach the PDF.
 */
const drawMcGraphVector = (d: jsPDF, x: number, y: number, w: number, o: MoistureDensityPdfOptions): number => {
  const scale = w / REF_BLOCK_UNITS;
  const blockH = REF_BLOCK_H_UNITS * scale;
  const type = scale / REF_UNIT_MM;
  const px = (units: number) => x + units * scale;
  const py = (units: number) => y + units * scale;
  const plot = { x: px(PLOT_UNITS.x), y: py(PLOT_UNITS.y), w: PLOT_UNITS.w * scale, h: PLOT_UNITS.h * scale };
  const plotBottom = plot.y + plot.h;
  /** Places text at a position given in chart-block units. */
  const label = (
    value: string,
    atX: number,
    atY: number,
    align: "left" | "center" | "right",
    size: number,
    bold = false,
    angle = 0,
  ) => {
    d.setFontSize(Math.max(size * type, 3.5));
    d.setFont("helvetica", bold ? "bold" : "normal");
    d.setTextColor(...COLORS.dark);
    d.text(value, px(atX), py(atY), { align, baseline: "middle", angle });
  };

  const scales = mcScales(o.points, [o.fitted, ...o.voidLines.map((line) => line.points)], o.axisLimits);
  const blockX = (value: number) => PLOT_UNITS.x + ((value - scales.x.min) / (scales.x.max - scales.x.min)) * PLOT_UNITS.w;
  const blockY = (value: number) => PLOT_UNITS.y + PLOT_UNITS.h - ((value - scales.y.min) / (scales.y.max - scales.y.min)) * PLOT_UNITS.h;
  // jsPDF has no clip-path primitive, so every drawn segment is clipped to the plot rectangle here.
  const clipRect: McClipRect = { x: 0, y: 0, width: plot.w, height: plot.h };

  d.setFillColor(255, 255, 255);
  d.setDrawColor(...COLORS.curve);
  d.setLineWidth(0.5 * type);
  d.rect(x, py(8), w, 198 * scale, "FD");

  d.setFillColor(...COLORS.plotBg);
  d.rect(plot.x, plot.y, plot.w, plot.h, "F");

  d.setDrawColor(...COLORS.dark);
  d.setLineWidth(0.14 * type);
  scales.y.ticks.forEach((value) => {
    const gy = py(blockY(value));
    d.line(plot.x, gy, plot.x + plot.w, gy);
  });
  scales.x.ticks.forEach((value) => {
    const gx = px(blockX(value));
    d.line(gx, plot.y, gx, plotBottom);
  });

  d.setLineWidth(0.5 * type);
  d.line(plot.x, plot.y, plot.x, plotBottom);
  d.line(plot.x, plotBottom, plot.x + plot.w, plotBottom);

  // Air voids lines first, so the fitted compaction curve sits on top.
  o.voidLines.forEach((line) => {
    // Samples are projected into millimetres (plot.w/plot.h carry the block
    // scale, vertical squash included) so they add directly onto plot.x/y.
    const samples = mcVoidSamples(line.points, plot.w, plot.h, scales.x, scales.y);
    if (samples.length < 2) return;
    d.setDrawColor(...COLORS.dark);
    d.setLineWidth(0.6 * type);
    for (let index = 1; index < samples.length; index += 1) {
      const visible = mcClipSegment(samples[index - 1], samples[index], clipRect);
      if (!visible) continue;
      dashedLine(
        d,
        plot.x + visible[0].x, plot.y + visible[0].y,
        plot.x + visible[1].x, plot.y + visible[1].y,
        2.4 * scale, 1.6 * scale,
      );
    }
    const captionAt = samples[Math.round((samples.length - 1) * 0.12)];
    if (!mcPointInRect(captionAt, clipRect)) return;
    label(voidLineCaption(line.percent), PLOT_UNITS.x + captionAt.x / scale, PLOT_UNITS.y + captionAt.y / scale + 7, "center", 5.4, true);
  });
const curve = mcCurveSamples(toMcPlotPoints(o.fitted, plot.w, plot.h, scales.x, scales.y));

  // The fitted compaction curve is the graph's only curve, matching the
  // single-curve laboratory sheets.

  if (curve.length > 1) {
    d.setDrawColor(...COLORS.curve);
    d.setLineWidth(0.35 * type);
    for (let index = 1; index < curve.length; index += 1) {
      const visible = mcClipSegment(curve[index - 1], curve[index], clipRect);
      if (!visible) continue;
      d.line(
        plot.x + visible[0].x, plot.y + visible[0].y,
        plot.x + visible[1].x, plot.y + visible[1].y,
      );
    }
  }

  d.setFillColor(...COLORS.curve);
  toMcPlotPoints(o.points, plot.w, plot.h, scales.x, scales.y).forEach((point) => {
    if (!mcPointInRect(point, clipRect)) return;
    d.circle(plot.x + point.x, plot.y + point.y, 2.2 * scale, "F");
  });

  // Reset the draw colour: jsPDF keeps the last one for whatever is drawn next,
  // which would otherwise leave the rules under the results block red.
  d.setDrawColor(...COLORS.dark);
  // Only captions thin out; the gridlines above stay on every tick. Both end ticks always keep their caption.
  const yLabelIndices = new Set(mcTickLabelIndices(scales.y.ticks.length, 12));
  const xLabelIndices = new Set(mcTickLabelIndices(scales.x.ticks.length, 14));
  scales.y.ticks.forEach((value, index) => {
    if (!yLabelIndices.has(index)) return;
    label(formatDensityTick(value), PLOT_UNITS.x - 3, blockY(value), "right", 5.4);
  });
  const captionMidY = py(PLOT_UNITS.y + PLOT_UNITS.h / 2);
  const captionSize = Math.max(7 * type, 3.5);
  const caption = "Dry Density (kg/m³)";
  d.setFontSize(captionSize);
  d.setFont("helvetica", "bold");
  d.setTextColor(...COLORS.dark);
  // jsPDF's rotated text anchors at the baseline start, so the caption is placed
  // manually with its bounding box centered on the Y axis and the anchor pushed
  // right relative to the box's left-hand extent.
  const captionWidth = d.getTextWidth(caption);
  d.text(caption, px(PLOT_UNITS.x - 25), captionMidY + captionWidth / 2, { angle: 90, baseline: "middle" });
  scales.x.ticks.forEach((value, index) => {
    if (!xLabelIndices.has(index)) return;
    label(formatMoistureTick(value), blockX(value), 180, "center", 5.4);
  });
  label("Moisture Content (%)", PLOT_UNITS.x + PLOT_UNITS.w / 2, 192, "center", 7, true);
  label("DRY DENSITY / MOISTURE CONTENT RELATIONSHIP", REF_BLOCK_UNITS / 2, 2.5, "center", 7.5, true);

  return y + blockH;
};

const drawMcGraph = (d: jsPDF, x: number, y: number, w: number, o: MoistureDensityPdfOptions): number => {
  const h = (REF_BLOCK_H_UNITS * w) / REF_BLOCK_UNITS;
  if (o.chartImage) {
    try {
      const { base64, format } = imageParts(o.chartImage);
      d.addImage(base64, format, x, y, w, h, undefined, "FAST");
      return y + h;
    } catch (error) {
      console.warn("[Density/Moisture PDF] Chart capture could not be embedded, drawing the vector graph instead:", error);
    }
  }
  return drawMcGraphVector(d, x, y, w, o);
};

const drawTitleBlock = (
  d: jsPDF,
  x: number,
  y: number,
  w: number,
  o: MoistureDensityPdfOptions,
  images: AdminImages,
): number => {
  const imgW = 62;
  const imgH = 20;
  d.setFontSize(7.5);
  d.setFont("helvetica", "normal");
  d.setTextColor(...COLORS.dark);
  d.text("Density/Moisture Content Relationship Report", x, y);
  if (images.logo) {
    try {
      const { base64, format } = imageParts(images.logo);
      addFittedImage(d, base64, format, x, y + 1, imgW, imgH);
    } catch { /* the logo is optional */ }
  }
  if (images.contacts) {
    try {
      const { base64, format } = imageParts(images.contacts);
      addFittedImage(d, base64, format, x + w - imgW, y + 1, imgW, imgH);
    } catch { /* the contacts block is optional */ }
  }

  let cy = y + imgH + 3;
  d.setDrawColor(...COLORS.dark);
  d.setLineWidth(0.5);
  d.line(x, cy, x + w, cy);
  cy += 4;
  const standardRef = resolveStandard("proctor", o.standard).pdfLabel;
  const title = `DENSITY/MOISTURE CONTENT RELATIONSHIP (${standardRef})`;
  const titleSize = fitText(d, title, w, 10.5, 7);
  d.setFontSize(titleSize);
  d.setFont("helvetica", "bold");
  d.setTextColor(...COLORS.dark);
  d.text(title, x + w / 2, cy, { align: "center" });
  const titleW = d.getTextWidth(title);
  d.setLineWidth(0.4);
  d.line(x + w / 2 - titleW / 2, cy + 1.2, x + w / 2 + titleW / 2, cy + 1.2);
  if (o.labOrganization) {
    cy += 4;
    d.setFontSize(8);
    d.setFont("helvetica", "bold");
    d.setTextColor(...COLORS.dark);
    d.text(o.labOrganization, x + w / 2, cy, { align: "center" });
    return cy + 4;
  }
  return cy + 5;
};

const drawFooter = (d: jsPDF, o: MoistureDensityPdfOptions, images: AdminImages, y: number): void => {
  d.setDrawColor(...COLORS.dark);
  d.setLineWidth(0.5);
  d.line(MARGIN, y - 4, MARGIN + CONTENT_W, y - 4);
  const usable = images.stamp ? CONTENT_W - 30 : CONTENT_W;
  const column = usable / 3;
  d.setFontSize(8);
  d.setFont("helvetica", "bold");
  d.setTextColor(...COLORS.dark);
  d.text(`Tested by ${text(o.testedBy)}`, MARGIN, y);
  d.text(`Date reported ${text(o.dateReported)}`, MARGIN + column, y);
  d.text("Checked by:", MARGIN + column * 2, y);

  if (images.stamp) {
    try {
      // Top edge sits on the content boundary so the stamp never climbs into the graph.
      const s = 22;
      const { base64, format } = imageParts(images.stamp);
      addFittedImage(d, base64, format, MARGIN + CONTENT_W - s - 4, y - 6, s, s);
    } catch { /* the stamp is optional */ }
  }
};

export const generateMoistureDensityPDF = async (options: MoistureDensityPdfOptions) => {
  // Images are optional: a missing logo or stamp must never stop a report being produced.
  let images: AdminImages = {};
  try {
    ({ images } = await fetchReportBrand());
  } catch (error) {
    console.warn("[Density/Moisture PDF] Could not load branding, exporting without it:", error);
  }

  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const sheets = [options, ...(options.samples ?? [])];

  sheets.forEach((sheet, sheetIndex) => {
    if (sheetIndex > 0) doc.addPage();
    const pageOptions = { ...sheet, samples: undefined };
    const pageHeight = doc.internal.pageSize.getHeight();
    const pageWidth = doc.internal.pageSize.getWidth();
    const x = MARGIN;
    const topY = 10;
    const footerY = pageHeight - 20;
    const contentBottom = footerY - 6;
    const sampleName = pageOptions.record.label || pageOptions.record.sampleNumber || `Sample ${sheetIndex + 1}`;

    const graphNaturalH = (CONTENT_W * REF_BLOCK_H_UNITS) / REF_BLOCK_UNITS;
    const resultRows = 3 + pageOptions.summary.warnings.length;
    const fixedH = 33 + 3 * ROW_H + 1.5;
    const tableH = 7 * ROW_H + 2 + 7 * ROW_H;
    let rowH = ROW_H;
    const need = fixedH + tableH + resultRows * ROW_H + 2 + graphNaturalH + 2;
    const have = contentBottom - topY;
    const fittedRowH = (have - fixedH - 2 - 2 - graphNaturalH) / (14 + resultRows);
    let paginateGraph = false;
    if (need > have) {
      if (fittedRowH >= MIN_ROW_H) {
        rowH = fittedRowH;
      } else {
        paginateGraph = true;
        rowH = MIN_ROW_H;
      }
    }

    const finishPage = (pageNumber: number, pageCount: number): void => {
      drawFooter(doc, pageOptions, images, footerY);
      doc.setFontSize(7);
      doc.setTextColor(120, 120, 120);
      doc.setFont("helvetica", "normal");
      doc.text(`${sampleName} · Page ${pageNumber} of ${pageCount}`, pageWidth / 2, pageHeight - 6, { align: "center" });
      doc.text(`Generated: ${new Date().toLocaleDateString()}`, MARGIN, pageHeight - 6);
    };

    const headerH = Math.max(4.5, Math.min(6, rowH * 1.45));
    let y = drawTitleBlock(doc, x, topY, CONTENT_W, pageOptions, images);
    y = drawHeader(doc, x, y, pageOptions, rowH) + 1.5;
    y = drawBulkTable(doc, x, y, pageOptions, rowH, headerH) + 2;
    y = drawMoistureTable(doc, x, y, pageOptions, rowH, headerH) + 2;

    if (!paginateGraph) {
      y = drawMcGraph(doc, x, y, CONTENT_W, pageOptions) + 2;
      drawResults(doc, x, y, pageOptions, rowH);
      finishPage(1, 1);
    } else {
      drawResults(doc, x, y, pageOptions, rowH);
      finishPage(1, 2);
      doc.addPage();
      drawMcGraph(doc, x, topY, CONTENT_W, pageOptions);
      finishPage(2, 2);
    }
  });

  if (!options.skipDownload) {
    doc.save(pdfFileName(options.projectName, "Density_Moisture_Content"));
  }
  return doc;
};
