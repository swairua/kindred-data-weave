import { describe, expect, it, vi } from "vitest";

// PDFs must never reach the network in unit tests. Mock the existing branding
// helper at its boundary so the generator's no-branding path is exercised.
vi.mock("@/lib/companyDetails", () => {
  const company = {
    name: "Cransfield Materials Testing Center",
    legalName: "Cransfield Materials Testing Center",
    addressLines: [], phone1: "", phone2: "", email: "", website: "",
    registrationNumber: "", taxId: "", industry: "", headquartersCountry: "", yearEstablished: null,
  };
  return {
    FALLBACK_COMPANY_DETAILS: company,
    fetchReportBrand: async () => ({ images: {}, company }),
    formatCompanyAddress: () => "",
    formatCompanyPhones: () => "",
  };
});

import {
  PRICE_LIST,
  autoFillFromJob,
  computeInvoiceTotals,
  computeTotals,
  createInvoice,
  createQuotation,
  daysOwed,
  invoiceBalance,
  lineAmount,
  money,
  nextReference,
  roundMoney,
  type Invoice,
  type Quotation,
} from "@/lib/quotations";
import { generateInvoicePDF, generateQuotationPDF } from "@/lib/quotationPdfGenerator";

const line = (id: string, qty: number, rate: number, kind: "qty-rate" | "lump-sum" | "sub-heading" = "qty-rate") => ({
  id,
  description: id,
  unit: "No",
  qty,
  rate,
  kind,
});

const quotation = (overrides: Partial<Quotation> = {}): Quotation => ({
  id: "q1",
  ref: "CMTC/QTN/2026/0001",
  client: "Sample Developers Ltd",
  project: "Proposed Development in Karibangi",
  location: "Karibangi, Nairobi",
  attention: "Project Manager",
  clientEmail: "",
  date: "2026-08-12",
  openingLine: "Quotation for investigation works",
  sections: [
    {
      id: "s1",
      heading: "Mobilisation and field works",
      lines: [
        line("heading", 0, 0, "sub-heading"),
        line("rig", 4, 100),
        line("mobilisation", 1, 1000, "lump-sum"),
      ],
    },
    { id: "s2", heading: "Laboratory work", lines: [line("sieve", 8, 100)] },
  ],
  discountPct: 0,
  vatPct: 16,
  currency: "KSh",
  validDays: 30,
  workDuration: "The work will take 10 working days",
  paymentStages: [
    { pct: 60, description: "upon acceptance of the quotation" },
    { pct: 20, description: "upon mobilization to site" },
    { pct: 20, description: "upon submission of the report" },
  ],
  terms: "Payment within 30 days.",
  scopeOpening: "Our task shall be to investigate the site.",
  scopeItems: ["Drill boreholes", "Carry out laboratory tests"],
  status: "draft",
  createdAt: "2026-08-12T08:00:00.000Z",
  ...overrides,
});

describe("money helpers", () => {
  it("formats plain amounts to two decimals", () => {
    expect(money(1234.5)).toBe("1,234.50");
    expect(money(0)).toBe("0.00");
  });

  it("adds the currency symbol when one is given", () => {
    expect(money(9840, "KSh")).toBe("KSh 9,840.00");
    expect(money(9840, "USD")).toBe("US$ 9,840.00");
  });

  it("rounds floating point arithmetic to cents", () => {
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
  });

  it("prices each line kind correctly", () => {
    expect(lineAmount(line("qty", 8, 100))).toBe(800);
    expect(lineAmount(line("lump", 5, 1000, "lump-sum"))).toBe(1000);
    expect(lineAmount(line("heading", 6, 100, "sub-heading"))).toBe(0);
  });
});

describe("computeTotals", () => {
  it("adds section subtotals, VAT and grand total", () => {
    const totals = computeTotals(quotation());
    expect(totals.subtotal).toBe(2200);
    expect(totals.sectionSubtotals.map((section) => section.amount)).toEqual([1400, 800]);
    expect(totals.vatAmount).toBe(352);
    expect(totals.grandTotal).toBe(2552);
  });

  it("applies a discount before VAT", () => {
    const totals = computeTotals(quotation({ discountPct: 10 }));
    expect(totals.discountAmount).toBe(220);
    expect(totals.taxableBase).toBe(1980);
    expect(totals.vatAmount).toBe(316.8);
    expect(totals.grandTotal).toBe(2296.8);
  });

  it("splits the grand total across payment stages that total 100%", () => {
    const totals = computeTotals(quotation());
    expect(totals.stageTotalPct).toBe(100);
    expect(totals.stages.map((stage) => stage.amount)).toEqual([1531.2, 510.4, 510.4]);
    expect(roundMoney(totals.stages.reduce((sum, stage) => sum + stage.amount, 0))).toBe(totals.grandTotal);
  });

  it("reports stages that do not total 100% so the UI can refuse the save", () => {
    const q = quotation({ paymentStages: [{ pct: 60, description: "first" }] });
    expect(computeTotals(q).stageTotalPct).toBe(60);
  });
});

describe("nextReference", () => {
  it("continues from the highest existing number for the same prefix and year", () => {
    expect(
      nextReference(
        ["CMTC/QTN/2026/0001", "CMTC/QTN/2026/0007", "CMTC/QTN/2025/0099"],
        "CMTC/QTN",
        2026,
      ),
    ).toBe("CMTC/QTN/2026/0008");
  });

  it("accepts objects with a ref field and ignores other prefixes", () => {
    expect(
      nextReference(
        [{ ref: "CMTC/INV/2026/0003-1" }, { ref: "CMTC/QTN/2026/0012" }],
        "CMTC/INV",
        2026,
      ),
    ).toBe("CMTC/INV/2026/0004");
  });

  it("starts at 0001 for an empty list", () => {
    expect(nextReference([], "CMTC/QTN", 2027)).toBe("CMTC/QTN/2027/0001");
  });
});

describe("price list and job auto-fill", () => {
  it("seeds the 14 blueprint items with sample rates", () => {
    expect(PRICE_LIST).toHaveLength(14);
    expect(PRICE_LIST.filter((item) => item.group === "Field works")).toHaveLength(5);
    expect(PRICE_LIST.filter((item) => item.group === "Laboratory: soil")).toHaveLength(4);
    expect(PRICE_LIST.filter((item) => item.group === "NDT (per test location)")).toHaveLength(2);
    expect(PRICE_LIST.every((item) => item.rate === 100)).toBe(true);
    expect(PRICE_LIST[0].description).toContain("Auguring and coring through overburden");
  });

  it("fills boreholes × depth and boreholes × tests quantities", () => {
    const filled = autoFillFromJob("geotechnical", 4, 20, 2);
    const descriptions = filled.sections.flatMap((section) => section.lines);
    const qtyOf = (fragment: string) =>
      descriptions.find((entry) => entry.description.includes(fragment))?.qty;
    expect(filled.sections.map((section) => section.heading)).toEqual([
      "Mobilisation and demobilization",
      "Field works",
      "Laboratory work",
      "Reports",
    ]);
    expect(qtyOf("Set up of rig")).toBe(4);
    expect(qtyOf("Auguring and coring")).toBe(8);
    expect(qtyOf("2–10m")).toBe(32);
    expect(qtyOf("10–20m")).toBe(40);
    expect(qtyOf("Geological logging")).toBe(4);
    expect(qtyOf("Sieve analysis")).toBe(8);
    expect(qtyOf("UCS")).toBe(8);
    expect(filled.scopeItems.length).toBeGreaterThanOrEqual(10);
  });

  it("splits shallow boreholes into the correct rate bands", () => {
    const lines = autoFillFromJob("geotechnical", 4, 1.5, 1).sections[1].lines;
    expect(lines.find((entry) => entry.description.includes("Auguring"))?.qty).toBe(6);
    expect(lines.find((entry) => entry.description.includes("2–10m"))?.qty).toBe(0);
    expect(lines.find((entry) => entry.description.includes("10–20m"))?.qty).toBe(0);
  });

  it("builds lab-only and structural templates", () => {
    const lab = autoFillFromJob("lab", 0, 0, 3);
    expect(lab.sections).toHaveLength(1);
    expect(lab.sections[0].heading).toBe("Laboratory work");
    const structural = autoFillFromJob("structural", 6, 0, 1);
    expect(structural.sections[0].heading).toBe("Non-destructive testing");
    expect(structural.sections[0].lines.map((entry) => entry.qty)).toEqual([6, 6]);
  });

  it("creates a draft quotation from wizard inputs", () => {
    const created = createQuotation({
      template: "geotechnical",
      boreholes: 4,
      depth: 20,
      testsPerBorehole: 2,
      ref: "CMTC/QTN/2026/0001",
    });
    expect(created.status).toBe("draft");
    expect(created.vatPct).toBe(16);
    expect(created.sections).toHaveLength(4);
    expect(created.scopeOpening).toContain("geotechnical investigation");
    expect(computeTotals(created).stageTotalPct).toBe(100);
  });
});

describe("invoices", () => {
  it("creates the 60% invoice with the blueprint amounts", () => {
    const blueprint = quotation({
      sections: [{ id: "s", heading: "Works", lines: [line("works", 1, 16400)] }],
    });
    const invoice = createInvoice(blueprint, 0);
    expect(invoice.ref).toBe("CMTC/INV/2026/0001-1");
    expect(invoice.stagePct).toBe(60);
    expect(invoice.invoiceTo).toBe("Sample Developers Ltd");
    expect(invoice.lines[0].rate).toBe(9840);
    const totals = computeInvoiceTotals(invoice);
    expect(totals.vatAmount).toBe(1574.4);
    expect(totals.totalPayable).toBe(11414.4);
  });

  it("uses the requested stage description and percentage", () => {
    const invoice = createInvoice(quotation(), 2);
    expect(invoice.ref).toBe("CMTC/INV/2026/0001-3");
    expect(invoice.paymentStage).toBe("upon submission of the report");
    expect(invoice.stagePct).toBe(20);
    expect(invoice.lines[0].rate).toBe(440);
  });

  it("deducts less-paid and recorded payments from the balance", () => {
    const invoice: Invoice = {
      ...createInvoice(quotation(), 0),
      lessPaid: 100,
      payments: [
        { date: "2026-09-01", amount: 500 },
        { date: "2026-09-15", amount: 250 },
      ],
    };
    // Stage 1 is 60% of 2200 = 1320; less 100 = 1220; VAT 16% = 195.20;
    // payable 1415.20; two recorded payments total 750.
    expect(computeInvoiceTotals(invoice).totalPayable).toBe(1415.2);
    expect(invoiceBalance(invoice)).toBe(665.2);
  });

  it("never charges VAT on a fully written-off invoice", () => {
    const invoice: Invoice = { ...createInvoice(quotation(), 0), lessPaid: 2200 };
    expect(computeInvoiceTotals(invoice).vatAmount).toBe(0);
    expect(invoiceBalance(invoice)).toBe(0);
  });

  it("counts days owed from the invoice date", () => {
    const invoice = { ...createInvoice(quotation(), 0), invoiceDate: "2026-08-01" };
    expect(daysOwed(invoice, new Date("2026-08-11T12:00:00Z"))).toBe(10);
    expect(daysOwed(invoice, new Date("2026-07-01T12:00:00Z"))).toBe(0);
  });
});

describe("page smoke", () => {
  it("mounts the quotations page", async () => {
    const React = await import("react");
    const { render, screen, cleanup } = await import("@testing-library/react");
    const { MemoryRouter } = await import("react-router-dom");
    const { SidebarProvider } = await import("@/components/ui/sidebar");
    const Quotations = (await import("@/pages/Quotations")).default;
    render(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(SidebarProvider, null, React.createElement(Quotations)),
      ),
    );
    expect(screen.getByRole("heading", { name: /Quotations & invoices/i })).toBeTruthy();
    cleanup();
  });
});

describe("PDF export", () => {
  it("prints a quotation without needing branding to be available", async () => {
    const doc = await generateQuotationPDF(quotation(), { skipDownload: true });
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(1);
    expect(doc.output("arraybuffer")).toBeInstanceOf(ArrayBuffer);
  });

  it("prints an invoice with itemised lines and totals", async () => {
    const doc = await generateInvoicePDF(createInvoice(quotation(), 0), { skipDownload: true });
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(1);
    expect(doc.output("arraybuffer")).toBeInstanceOf(ArrayBuffer);
  });
});
