/**
 * Fit letterhead artwork into a fixed box without distorting it.
 *
 * Reports reserve a fixed header band (e.g. 62 x 20 mm). Stretching whatever
 * aspect ratio was uploaded into that band squashes logos and stamps. The box
 * stays the same size so every layout/test stays valid, but the image is
 * scaled to its natural proportions inside it.
 */
import type { jsPDF } from "jspdf";

type ImageAlignX = "left" | "center" | "right";
type ImageAlignY = "top" | "middle" | "bottom";

export const addFittedImage = (
  doc: jsPDF,
  dataUrl: string,
  format: "PNG" | "JPEG",
  x: number,
  y: number,
  boxW: number,
  boxH: number,
  align: { x?: ImageAlignX; y?: ImageAlignY } = {},
): boolean => {
  try {
    const props = doc.getImageProperties(dataUrl);
    if (!props || !props.width || !props.height) return false;
    const scale = Math.min(boxW / props.width, boxH / props.height);
    const width = props.width * scale;
    const height = props.height * scale;
    const alignX = align.x ?? "center";
    const alignY = align.y ?? "middle";
    const dx = alignX === "left" ? 0 : alignX === "right" ? boxW - width : (boxW - width) / 2;
    const dy = alignY === "top" ? 0 : alignY === "bottom" ? boxH - height : (boxH - height) / 2;
    doc.addImage(dataUrl, format, x + dx, y + dy, width, height, undefined, "FAST");
    return true;
  } catch {
    // A corrupt/unsupported image must never stop a report.
    return false;
  }
};
