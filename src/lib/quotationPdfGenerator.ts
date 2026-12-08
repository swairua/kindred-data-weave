/**
 * Printable quotation and invoice sheets.
 *
 * Both documents use the shared letterhead rule: logo left-aligned to the
 * content margin, contacts artwork right-aligned to the SAME margin and row,
 * both fitted without distortion. Branding is loaded through the same helper
 * as the lab reports; if it cannot be fetched the sheet still prints.
 */
import { jsPDF } from "jspdf";
import {
  FALLBACK_COMPANY_DETAILS,
  fetchReportBrand,
  formatCompanyAddress,
  formatCompanyPhones,
  type CompanyDetails,
} from "./companyDetails";
import type { AdminImages } from "./imageUtils";
import { addFittedImage } from "./pdfImageFit";
import {
  computeInvoiceTotals,
  computeTotals,
  lineAmount,
  money,
  type Invoice,
  type Quotation,
} from "./quotations";

const MARGIN = 14;
const PAGE_W = 210;
const PAGE_H = 297;
const CONTENT_W = PAGE_W - MARGIN * 2;
const TEAL: [number, number, number] = [0, 110, 110];
const DARK: [number, number, number] = [25, 40, 45];
const GREY: [number, number, number] = [95, 100, 100];
const SHADE: [number, number, number] = [232, 237, 233];

export interface QuotationPdfOptions {
  skipDownload?: boolean;
}

const imageParts = (dataUrl: string): { base64: string; format: "PNG" | "JPEG" } => {
  const match = /^(data:image\/(\w+);base64,)(.+)$/.exec(dataUrl);
  if (!match) return { base64: dataUrl, format: "PNG" };
  const mime = match[2].toLowerCase();
  return { base64: match[3], format: mime === "jpeg" || mime === "jpg" ? "JPEG" : "PNG" };
};

const loadBrand = async (): Promise<{ images: AdminImages; company: CompanyDetails }> => {
  try {
    return await fetchReportBrand();
  } catch (error) {
    console.warn("[Quotations PDF] Branding unavailable; printing without images:", error);
    return { images: {}, company: FALLBACK_COMPANY_DETAILS };
  }
};

/** House letterhead: both images on one row, flush with the content margins. */
const drawHeader = (doc: jsPDF, images: AdminImages, company: CompanyDetails): number => {
  const boxW = 62;
  const boxH = 20;
  let y = MARGIN;

  if (images.logo) {
    try {
      const { base64, format } = imageParts(images.logo);
      addFittedImage(doc, base64, format, MARGIN, y, boxW, boxH, { x: "left", y: "middle" });
    } catch { /* optional artwork */ }
  }
  if (images.contacts) {
    try {
      const { base64, format } = imageParts(images.contacts);
      addFittedImage(doc, base64, format, PAGE_W - MARGIN - boxW, y, boxW, boxH, { x: "right", y: "middle" });
    } catch { /* optional artwork */ }
  }
  if (!images.logo && !images.contacts) {
    doc.setFont("times", "bold");
    doc.setFontSize(13);
    doc.setTextColor(...DARK);
    doc.text((company.name || FALLBACK_COMPANY_DETAILS.name).toUpperCase(), MARGIN, y + 7);
    doc.setFont("times", "normal");
    doc.setFontSize(8);
    const address = formatCompanyAddress(company, " · ") || "Ruiru Business Park, Kamiti Road · Nairobi";
    doc.text(address, MARGIN, y + 12);
    doc.text(
      `Tel ${formatCompanyPhones(company) || "[phone]"} · ${company.email || "[email]"}`,
      MARGIN,
      y + 16,
    );
  }
  y += boxH;
  doc.setDrawColor(...TEAL);
  doc.setLineWidth(0.6);
  doc.line(MARGIN, y, PAGE_W - MARGIN, y);
  doc.setTextColor(...DARK);
  return y + 7;
};

interface Cursor {
  y: number;
  images: AdminImages;
  company: CompanyDetails;
}

const ensureSpace = (doc: jsPDF, cursor: Cursor, needed: number): void => {
  if (cursor.y + needed <= PAGE_H - 18) return;
  doc.addPage();
  cursor.y = drawHeader(doc, cursor.images, cursor.company);
};

const write = (
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  opts: {
    size?: number;
    bold?: boolean;
    color?: [number, number, number];
    width?: number;
    alignRight?: boolean;
  } = {},
): number => {
  doc.setFont("helvetica", opts.bold ? "bold" : "normal");
  doc.setFontSize(opts.size ?? 8);
  doc.setTextColor(...(opts.color ?? DARK));
  const lines = opts.width
    ? (doc.splitTextToSize(text || "—", opts.width) as string[])
    : [text || "—"];
  doc.text(lines, x, y, opts.alignRight ? { align: "right" } : undefined);
  return lines.length * ((opts.size ?? 8) * 0.42);
};

const sectionTitle = (doc: jsPDF, cursor: Cursor, title: string): void => {
  ensureSpace(doc, cursor, 14);
  cursor.y += 3; // breathing room after the totals panel / previous section
  write(doc, title.toUpperCase(), MARGIN, cursor.y, { size: 9, bold: true });
  cursor.y += 2;
  doc.setDrawColor(...TEAL);
  doc.setLineWidth(0.4);
  doc.line(MARGIN, cursor.y, PAGE_W - MARGIN, cursor.y);
  cursor.y += 5;
};

const labelledBox = (doc: jsPDF, x: number, y: number, w: number, label: string, value: string): void => {
  doc.setTextColor(...DARK);
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.2);
  doc.rect(x, y, w, 7, "S");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.text(label, x + 1.5, y + 4.7);
  const labelW = doc.getTextWidth(label);
  doc.setFont("helvetica", "normal");
  doc.text(value || "—", x + labelW + 2.5, y + 4.7, { maxWidth: w - labelW - 4 });
};

const keyValueLine = (doc: jsPDF, cursor: Cursor, label: string, value: string): void => {
  const lines = doc.splitTextToSize(value || "—", CONTENT_W - 26) as string[];
  const height = Math.max(5, lines.length * 3.6 + 2);
  ensureSpace(doc, cursor, height + 2);
  write(doc, label, MARGIN, cursor.y + 3.4, { size: 8, bold: true });
  write(doc, value || "—", MARGIN + 26, cursor.y + 3.4, { size: 8, width: CONTENT_W - 26 });
  cursor.y += height;
};

const bankAndSignature = (doc: jsPDF, cursor: Cursor, company: CompanyDetails, extra?: string): void => {
  ensureSpace(doc, cursor, 34);
  cursor.y += 3;
  const bank = "Payable by Bank: Standard Bank, Sample Branch";
  write(doc, bank, MARGIN, cursor.y, { size: 8 });
  cursor.y += 4;
  write(doc, `AC No: ${company.taxId || "0000000000"}`, MARGIN, cursor.y, { size: 8 });
  if (extra) {
    write(doc, extra, MARGIN, cursor.y + 4, { size: 8 });
    cursor.y += 4;
  }
  cursor.y += 6;
  write(doc, `For ${company.name || FALLBACK_COMPANY_DETAILS.name}`, MARGIN, cursor.y, { size: 8, bold: true });
  doc.setDrawColor(0, 0, 0);
  doc.line(MARGIN, cursor.y + 1, MARGIN + 62, cursor.y + 1);
  cursor.y += 6;
  write(doc, "Authorised Signature", MARGIN, cursor.y, { size: 8, bold: true });
  cursor.y += 4;
  write(doc, "Name – Sample Engineer", MARGIN, cursor.y, { size: 8 });
  cursor.y += 5;
  doc.setDrawColor(...GREY);
  doc.line(MARGIN, cursor.y, PAGE_W - MARGIN, cursor.y);
  cursor.y += 3;
  write(
    doc,
    "Specialties in: Non-Destructive Testing, Materials Testing and Inspection, Quality Assurance, Failure Investigations, Geo-technical, Chemical and Consultation Services",
    MARGIN,
    cursor.y,
    { size: 6.5, color: GREY, width: CONTENT_W },
  );
};

const finish = (doc: jsPDF, fileName: string, skipDownload?: boolean): jsPDF => {
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...GREY);
    doc.text(`Page ${page} of ${pages}`, PAGE_W / 2, PAGE_H - 6, { align: "center" });
  }
  if (!skipDownload) doc.save(`${fileName}.pdf`);
  return doc;
};

/** Quotation: BOQ, scope of works, terms, bank details and signature. */
export const generateQuotationPDF = async (
  q: Quotation,
  options: QuotationPdfOptions = {},
): Promise<jsPDF> => {
  const { images, company } = await loadBrand();
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const cursor: Cursor = { y: drawHeader(doc, images, company), images, company };
  const totals = computeTotals(q);
  const currency = q.currency || "KSh";

  write(doc, "1.0 FINANCIAL QUOTATION", MARGIN, cursor.y, { size: 9.5, bold: true });
  cursor.y += 5;
  write(doc, "Bills of Quantities", MARGIN, cursor.y, { size: 8, bold: true });
  cursor.y += 3;

  const colW = CONTENT_W / 2;
  labelledBox(doc, MARGIN, cursor.y, colW, "Company:", q.client);
  labelledBox(doc, MARGIN + colW, cursor.y, colW, "Date:", q.date);
  labelledBox(doc, MARGIN, cursor.y + 7, colW, "Project:", q.project);
  labelledBox(doc, MARGIN + colW, cursor.y + 7, colW, "Your ref:", q.clientRef ?? "");
  labelledBox(doc, MARGIN, cursor.y + 14, colW, "Attn of:", q.attention);
  labelledBox(doc, MARGIN + colW, cursor.y + 14, colW, "Our ref:", q.ref);
  cursor.y += 23;
  if (q.openingLine) {
    keyValueLine(doc, cursor, "Quotation for", q.openingLine);
  }

  const cols = [70, 18, 14, 32, CONTENT_W - 134];
  const headers = ["Description", "Unit", "Qty", `Rate (${currency})`, `Amount (${currency})`];
  const drawHeaderRow = (): void => {
    ensureSpace(doc, cursor, 8);
    doc.setFillColor(...SHADE);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.2);
    let x = MARGIN;
    headers.forEach((header, i) => {
      // jsPDF's text colour doubles as its fill colour: re-assert the shading
      // for every cell so the previous cell's text cannot colour the next one.
      doc.setFillColor(...SHADE);
      doc.setDrawColor(0, 0, 0);
      doc.rect(x, cursor.y, cols[i], 7, "FD");
      write(doc, header, x + 1.5, cursor.y + 4.6, { size: 7, bold: true, width: cols[i] - 3 });
      x += cols[i];
    });
    cursor.y += 7;
  };
  drawHeaderRow();

  q.sections.forEach((section, sectionIndex) => {
    ensureSpace(doc, cursor, 10);
    doc.setFillColor(...SHADE);
    doc.rect(MARGIN, cursor.y, CONTENT_W, 6, "F");
    write(doc, `${sectionIndex + 1}. ${section.heading || "Section"}`, MARGIN + 1.5, cursor.y + 4, {
      size: 7.5,
      bold: true,
      width: CONTENT_W - 3,
    });
    cursor.y += 6;
    section.lines.forEach((line) => {
      if (line.kind === "sub-heading") {
        ensureSpace(doc, cursor, 6);
        doc.setDrawColor(0, 0, 0);
        doc.rect(MARGIN, cursor.y, CONTENT_W, 6, "S");
        write(doc, line.description, MARGIN + 1.5, cursor.y + 4, {
          size: 7.5,
          bold: true,
          width: CONTENT_W - 3,
        });
        cursor.y += 6;
        return;
      }
      const descriptionLines = doc.splitTextToSize(line.description || "—", cols[0] - 3) as string[];
      const rowH = Math.max(6, descriptionLines.length * 3.2 + 2);
      ensureSpace(doc, cursor, rowH);
      const values = [line.description || "—", line.unit || "", String(line.qty || ""), money(line.rate), money(lineAmount(line))];
      let x = MARGIN;
      values.forEach((value, i) => {
        doc.setDrawColor(0, 0, 0);
        doc.setLineWidth(0.2);
        doc.rect(x, cursor.y, cols[i], rowH, "S");
        write(doc, value, x + 1.5, cursor.y + 3.8, {
          size: 7,
          width: cols[i] - 3,
          color: i === 4 ? DARK : DARK,
        });
        x += cols[i];
      });
      cursor.y += rowH;
    });
    ensureSpace(doc, cursor, 7);
    doc.setDrawColor(0, 0, 0);
    doc.rect(MARGIN, cursor.y, CONTENT_W, 6, "S");
    write(doc, `Sub total ${sectionIndex + 1}`, MARGIN + 1.5, cursor.y + 4, { size: 7.5, bold: true });
    write(
      doc,
      money(totals.sectionSubtotals[sectionIndex]?.amount ?? 0, currency),
      PAGE_W - MARGIN - 2,
      cursor.y + 4,
      { size: 7.5, bold: true, alignRight: true },
    );
    cursor.y += 6;
  });

  // Totals panel.
  ensureSpace(doc, cursor, 40);
  cursor.y += 3;
  const totalRows: Array<[string, string, boolean]> = [
    ["Discount %", `${totals.discountPct ? `${q.discountPct}%` : "0%"}`, false],
    ["VAT %", `${q.vatPct}%`, false],
    ["Currency", currency, false],
    ["Sub-Total", money(totals.subtotal, currency), false],
    [`VAT ${q.vatPct}%`, money(totals.vatAmount, currency), false],
    [`Grand Total (${currency})`, money(totals.grandTotal, currency), true],
  ];
  totalRows.forEach(([label, value, bold]) => {
    doc.setDrawColor(0, 0, 0);
    doc.rect(MARGIN, cursor.y, CONTENT_W, 6, "S");
    write(doc, label, MARGIN + 1.5, cursor.y + 4, { size: 8, bold });
    write(doc, value, PAGE_W - MARGIN - 2, cursor.y + 4, { size: 8, bold, alignRight: true });
    cursor.y += 6;
  });

  if (q.scopeOpening || q.scopeItems.length) {
    sectionTitle(doc, cursor, "2.0 Scope of works & description");
    if (q.scopeOpening) keyValueLine(doc, cursor, "", q.scopeOpening);
    q.scopeItems.forEach((item, index) => {
      keyValueLine(doc, cursor, `${index + 1}.`, item);
    });
  }
  if (q.terms || q.paymentStages.length || q.workDuration) {
    sectionTitle(doc, cursor, "3.0 Terms and condition");
    if (q.paymentStages.length) {
      keyValueLine(
        doc,
        cursor,
        "i.",
        `The offer is valid for ${q.validDays} days. ${q.paymentStages
          .map((stage) => `${stage.pct}% ${stage.description}`)
          .join("; ")}.`,
      );
    }
    if (q.workDuration) keyValueLine(doc, cursor, "ii.", q.workDuration);
    if (q.terms) {
      (doc.splitTextToSize(q.terms, CONTENT_W - 26) as string[]).forEach((line, index) => {
        keyValueLine(doc, cursor, index === 0 ? "iii." : "", line);
      });
    }
  }
  bankAndSignature(doc, cursor, company, q.authorisedBy ? `Name: ${q.authorisedBy}` : undefined);
  return finish(doc, `${q.ref.replace(/[^A-Za-z0-9/-]+/g, "_")}_quotation`, options.skipDownload);
};

/** Invoice: itemised lines, VAT, bank details and signature. */
export const generateInvoicePDF = async (
  invoice: Invoice,
  options: QuotationPdfOptions = {},
): Promise<jsPDF> => {
  const { images, company } = await loadBrand();
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const cursor: Cursor = { y: drawHeader(doc, images, company), images, company };
  const totals = computeInvoiceTotals(invoice);
  const currency = invoice.currency || "KSh";

  write(doc, "INVOICE", MARGIN, cursor.y + 1, { size: 10, bold: true, color: TEAL });
  cursor.y += 7;
  const colW = CONTENT_W / 2;
  labelledBox(doc, MARGIN, cursor.y, colW, "INVOICE TO", invoice.invoiceTo);
  labelledBox(doc, MARGIN + colW, cursor.y, colW, "Invoice date", invoice.invoiceDate);
  labelledBox(doc, MARGIN, cursor.y + 7, colW, "Attn", invoice.attention);
  labelledBox(doc, MARGIN + colW, cursor.y + 7, colW, "Invoice No", invoice.ref);
  labelledBox(doc, MARGIN, cursor.y + 14, colW, "Job No", invoice.quotationId ? invoice.ref.replace(/INV/, "QTN") : "");
  labelledBox(doc, MARGIN + colW, cursor.y + 14, colW, "Our PIN NO", company.taxId || "P00000000X");
  cursor.y += 23;
  if (invoice.project) {
    write(doc, `REF: ${invoice.project.toUpperCase()}`, MARGIN, cursor.y, { size: 8, bold: true, width: CONTENT_W });
    cursor.y += 5;
  }

  const cols = [14, 108, 20, CONTENT_W - 142];
  const headers = ["Item", "Description", "Qty", `Amount (${currency})`];
  const drawHeaderRow = (): void => {
    ensureSpace(doc, cursor, 7);
    doc.setFillColor(...SHADE);
    doc.setDrawColor(0, 0, 0);
    let x = MARGIN;
    headers.forEach((header, i) => {
      // jsPDF's text colour doubles as its fill colour: re-assert the shading
      // for every cell so the previous cell's text cannot colour the next one.
      doc.setFillColor(...SHADE);
      doc.setDrawColor(0, 0, 0);
      doc.rect(x, cursor.y, cols[i], 7, "FD");
      write(doc, header, x + 1.5, cursor.y + 4.6, { size: 7, bold: true, width: cols[i] - 3 });
      x += cols[i];
    });
    cursor.y += 7;
  };
  drawHeaderRow();
  invoice.lines.forEach((line, index) => {
    const descriptionLines = doc.splitTextToSize(line.description || "—", cols[1] - 3) as string[];
    const rowH = Math.max(6, descriptionLines.length * 3.2 + 2);
    ensureSpace(doc, cursor, rowH);
    const values = [String(index + 1), line.description || "—", String(line.qty), money(line.qty * line.rate)];
    let x = MARGIN;
    values.forEach((value, i) => {
      doc.setDrawColor(0, 0, 0);
      doc.rect(x, cursor.y, cols[i], rowH, "S");
      write(doc, value, x + 1.5, cursor.y + 3.8, { size: 7, width: cols[i] - 3 });
      x += cols[i];
    });
    cursor.y += rowH;
  });

  const totalRows: Array<[string, string, boolean]> = [
    ["Amount before VAT", money(totals.taxableBase, currency), false],
    ...(totals.lessPaid ? ([["Less already paid", money(totals.lessPaid, currency), false]] as Array<[string, string, boolean]>) : []),
    [`VAT ${invoice.vatPct}%`, money(totals.vatAmount, currency), false],
    ["Total payable", money(totals.totalPayable, currency), true],
  ];
  totalRows.forEach(([label, value, bold]) => {
    ensureSpace(doc, cursor, 7);
    doc.setDrawColor(0, 0, 0);
    doc.rect(MARGIN, cursor.y, CONTENT_W, 6.5, "S");
    write(doc, label, MARGIN + 1.5, cursor.y + 4.2, { size: 8, bold });
    write(doc, value, PAGE_W - MARGIN - 2, cursor.y + 4.2, { size: 8, bold, alignRight: true });
    cursor.y += 6.5;
  });

  if (invoice.followUp) {
    keyValueLine(doc, cursor, "Follow-up", invoice.followUp);
  }
  if (invoice.callPerson || invoice.phone) {
    keyValueLine(doc, cursor, "Who to call", `${invoice.callPerson || ""} ${invoice.phone || ""}`.trim());
  }
  if (invoice.etimsNumber) {
    keyValueLine(doc, cursor, "eTIMS No", invoice.etimsNumber);
  }
  bankAndSignature(
    doc,
    cursor,
    company,
    invoice.authorisedBy ? `Authorising signature: ${invoice.authorisedBy}` : undefined,
  );
  return finish(doc, `${invoice.ref.replace(/[^A-Za-z0-9/-]+/g, "_")}_invoice`, options.skipDownload);
};
