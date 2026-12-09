/**
 * Quotations, invoices and the price list that feeds them.
 *
 * Everything in this file is plain data + pure functions so the wizard, the
 * editors and the PDF generators can share exactly the same totals. Page
 * persistence lives on the remote server (api.php document tables); nothing
 * in this module touches localStorage.
 */

export type LineKind = "qty-rate" | "lump-sum" | "sub-heading";
export type QuotationStatus = "draft" | "sent" | "accepted";
export type QuotationTemplateId = "geotechnical" | "structural" | "lab";

export interface PriceListItem {
  id: string;
  group: string;
  description: string;
  unit: string;
  rate: number;
}

export interface QuotationLine {
  id: string;
  description: string;
  unit: string;
  qty: number;
  rate: number;
  kind: LineKind;
}

export interface QuotationSection {
  id: string;
  heading: string;
  lines: QuotationLine[];
}

export interface PaymentStage {
  id?: string;
  pct: number;
  description: string;
}

export interface Quotation {
  id: string;
  ref: string;
  client: string;
  project: string;
  location: string;
  attention: string;
  clientEmail: string;
  clientRef?: string;
  date: string;
  openingLine: string;
  sections: QuotationSection[];
  discountPct: number;
  vatPct: number;
  currency: string;
  validDays: number;
  workDuration: string;
  paymentStages: PaymentStage[];
  terms: string;
  scopeOpening: string;
  scopeItems: string[];
  status: QuotationStatus;
  createdAt: string;
  authorisedBy?: string;
}

export interface InvoiceLine {
  id: string;
  description: string;
  unit: string;
  qty: number;
  rate: number;
}

export interface InvoicePayment {
  date: string;
  amount: number;
}

export interface Invoice {
  id: string;
  ref: string;
  quotationId: string;
  paymentStage: string;
  stagePct: number;
  invoiceTo: string;
  attention: string;
  project?: string;
  jobDate: string;
  invoiceDate: string;
  lines: InvoiceLine[];
  vatPct: number;
  currency: string;
  lessPaid: number;
  etimsNumber: string;
  followUp: string;
  authorisedBy?: string;
  callPerson?: string;
  phone?: string;
  bankDetails?: string;
  payments: InvoicePayment[];
  /** Linked test result id, used to advance the lab workflow when fully paid. */
  resultId?: string | number;
  createdAt: string;
}

let idCounter = 0;
/** Short, collision-free-enough ids for a local prototype. */
export const newId = (prefix: string): string => {
  idCounter += 1;
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${idCounter}-${random}`;
};

const num = (value: number | string | undefined | null): number => {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : 0;
};

export const roundMoney = (value: number): number => Math.round((num(value) + Number.EPSILON) * 100) / 100;

/** Display helper: `1,234.50` or `KSh 1,234.50` when a currency is given. */
export const money = (value: number, currency?: string): string => {
  const amount = roundMoney(value);
  const formatted = amount.toLocaleString("en-KE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (!currency) return formatted;
  const symbol = /^(KES|KSh|Ksh|KSHS)$/i.test(currency.trim())
    ? "KSh"
    : /^(USD|\$)$/i.test(currency.trim())
      ? "US$"
      : currency.trim();
  return `${symbol} ${formatted}`;
};

export const lineAmount = (line: QuotationLine): number => {
  if (line.kind === "sub-heading") return 0;
  if (line.kind === "lump-sum") return roundMoney(num(line.rate));
  return roundMoney(num(line.qty) * num(line.rate));
};

export const invoiceLineAmount = (line: InvoiceLine): number =>
  roundMoney(num(line.qty) * num(line.rate));

export interface QuotationTotals {
  subtotal: number;
  discountAmount: number;
  taxableBase: number;
  vatAmount: number;
  grandTotal: number;
  sectionSubtotals: Array<{ id: string; heading: string; amount: number }>;
  stages: Array<PaymentStage & { amount: number }>;
  stageTotalPct: number;
}

/** Single source of truth for every subtotal, VAT figure and stage amount. */
export const computeTotals = (q: Quotation): QuotationTotals => {
  const sectionSubtotals = q.sections.map((section) => ({
    id: section.id,
    heading: section.heading,
    amount: roundMoney(section.lines.reduce((sum, line) => sum + lineAmount(line), 0)),
  }));
  const subtotal = roundMoney(sectionSubtotals.reduce((sum, section) => sum + section.amount, 0));
  const discountAmount = roundMoney((subtotal * num(q.discountPct)) / 100);
  const taxableBase = roundMoney(subtotal - discountAmount);
  const vatAmount = roundMoney((taxableBase * num(q.vatPct)) / 100);
  const grandTotal = roundMoney(taxableBase + vatAmount);

  const stageTotalPct = roundMoney(
    q.paymentStages.reduce((sum, stage) => sum + num(stage.pct), 0),
  );
  let allocated = 0;
  const stages = q.paymentStages.map((stage, index) => {
    const amount =
      index === q.paymentStages.length - 1
        ? roundMoney(grandTotal - allocated)
        : roundMoney((grandTotal * num(stage.pct)) / 100);
    allocated = roundMoney(allocated + amount);
    return { ...stage, amount };
  });

  return {
    subtotal,
    discountAmount,
    taxableBase,
    vatAmount,
    grandTotal,
    sectionSubtotals,
    stages,
    stageTotalPct,
  };
};

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Next CMTC/QTN/2026/000N style reference. `existing` accepts raw reference
 * strings or objects with a `ref` field; the year from older references does
 * not collide with the current one.
 */
export const nextReference = (
  existing: Array<string | { ref?: string }> | undefined,
  prefix: string,
  year: number | string,
): string => {
  const fullPrefix = `${prefix.replace(/\/$/, "")}/${year}`;
  const pattern = new RegExp(`^${escapeRegExp(fullPrefix)}/(\\d+)(?:-\\d+)?$`);
  let highest = 0;
  for (const entry of existing ?? []) {
    const ref = typeof entry === "string" ? entry : entry?.ref ?? "";
    const match = pattern.exec(ref.trim());
    if (match) highest = Math.max(highest, Number.parseInt(match[1], 10) || 0);
  }
  return `${fullPrefix}/${String(highest + 1).padStart(4, "0")}`;
};

/** Seed price list from the UX blueprint (sample rates, all KSh). */
export const PRICE_LIST: PriceListItem[] = [
  {
    id: "pl-auguring",
    group: "Field works",
    description:
      "Auguring and coring through overburden from 0–2m, inclusive of SPT and U100 sampling",
    unit: "Lm",
    rate: 100,
  },
  { id: "pl-drill-2-10", group: "Field works", description: "Drilling and coring through 2–10m", unit: "Lm", rate: 100 },
  { id: "pl-drill-10-20", group: "Field works", description: "Drilling and coring through 10–20m", unit: "Lm", rate: 100 },
  { id: "pl-logging", group: "Field works", description: "Geological logging of borehole profiles", unit: "Item", rate: 100 },
  { id: "pl-rig-setup", group: "Field works", description: "Set up of rig on each borehole position", unit: "Item", rate: 100 },
  { id: "pl-point-load", group: "Laboratory: rock", description: "Point load", unit: "No", rate: 100 },
  { id: "pl-rmr", group: "Laboratory: rock", description: "Rock mass classification for the core recovery", unit: "No", rate: 100 },
  { id: "pl-ucs", group: "Laboratory: rock", description: "UCS", unit: "No", rate: 100 },
  { id: "pl-atterberg", group: "Laboratory: soil", description: "Atterberg limits", unit: "No", rate: 100 },
  { id: "pl-bulk-density", group: "Laboratory: soil", description: "Bulk density", unit: "No", rate: 100 },
  { id: "pl-direct-shear", group: "Laboratory: soil", description: "Direct shear", unit: "No", rate: 100 },
  { id: "pl-sieve", group: "Laboratory: soil", description: "Sieve analysis", unit: "No", rate: 100 },
  { id: "pl-schmidt", group: "NDT (per test location)", description: "Schmidt hammer tests (per test location)", unit: "No", rate: 100 },
  { id: "pl-ultrasonic", group: "NDT (per test location)", description: "Ultrasonic test (per test location)", unit: "No", rate: 100 },
];

export const TEMPLATES: Array<{ id: QuotationTemplateId; label: string }> = [
  { id: "geotechnical", label: "Geotechnical investigation: boreholes" },
  { id: "structural", label: "Structural assessment" },
  { id: "lab", label: "Lab testing only" },
];

const price = (id: string): PriceListItem =>
  PRICE_LIST.find((item) => item.id === id) ?? { id, group: "", description: id, unit: "No", rate: 0 };

const fromPrice = (item: PriceListItem, qty: number, key: string): QuotationLine => ({
  id: newId(key),
  description: item.description,
  unit: item.unit,
  qty: roundMoney(qty),
  rate: num(item.rate),
  kind: "qty-rate",
});

const subHeading = (description: string, key: string): QuotationLine => ({
  id: newId(key),
  description,
  unit: "",
  qty: 0,
  rate: 0,
  kind: "sub-heading",
});

const lumpSum = (description: string, rate: number, key: string): QuotationLine => ({
  id: newId(key),
  description,
  unit: "Lumpsum",
  qty: 1,
  rate: num(rate),
  kind: "lump-sum",
});

export interface AutoFillResult {
  sections: QuotationSection[];
  scopeOpening: string;
  scopeItems: string[];
  workDuration: string;
}

export const GEOTECHNICAL_SCOPE_OPENING =
  "Our task shall be to carry out a geotechnical investigation at the proposed site location in order to ascertain the characteristics of the actual subsurface strata. The engineering properties of every soil/rock strata shall be determined and recommendations regarding the safe bearing pressure, types of foundations and soil suitability for use as backfill shall be submitted.";

export const GEOTECHNICAL_SCOPE_ITEMS = [
  "Investigation in each borehole to a maximum depth of 20.0m below the excavating ground level",
  "Carry out in-situ tests i.e. Standard Penetration Tests and collection of disturbed soil samples from the boreholes at specified intervals",
  "Collect undisturbed soil samples",
  "Investigate presence of perched/shallow water table conditions",
  "Geological site inspection",
  "Recommendations as to the suitability of foundations and the inherent geotechnical risks on the development.",
  "Laboratory testing on disturbed/undisturbed soil samples and rock samples as per the specification",
  "Settlement Analysis",
  "Bearing capacity",
  "Submission of final Geotechnical Investigation reports alongside borehole location plan, detailed laboratory and field test results with appropriate graphs and pertinent information required by the client.",
];

/**
 * Turn "size of the job" into priced sections. Boreholes × depth is split
 * across the 0–2m, 2–10m and 10m+ rate bands; every laboratory test gets
 * boreholes × testsPerBorehole as its quantity.
 */
export const autoFillFromJob = (
  template: QuotationTemplateId,
  boreholes: number,
  depth: number,
  testsPerBorehole: number,
): AutoFillResult => {
  const holes = Math.max(0, num(boreholes));
  const metres = Math.max(0, num(depth));
  const tests = Math.max(0, num(testsPerBorehole));
  const section = (heading: string, lines: QuotationLine[]): QuotationSection => ({
    id: newId("section"),
    heading,
    lines,
  });

  const labLines: QuotationLine[] = [
    subHeading("On soil samples", "sh-soil"),
    fromPrice(price("pl-sieve"), holes * tests, "line-sieve"),
    fromPrice(price("pl-bulk-density"), holes * tests, "line-bulk"),
    fromPrice(price("pl-direct-shear"), holes * tests, "line-shear"),
    fromPrice(price("pl-atterberg"), holes * tests, "line-atterberg"),
    subHeading("On rock samples", "sh-rock"),
    fromPrice(price("pl-ucs"), holes * tests, "line-ucs"),
    fromPrice(price("pl-point-load"), holes * tests, "line-point"),
    fromPrice(price("pl-rmr"), holes * tests, "line-rmr"),
  ];

  if (template === "lab") {
    return {
      sections: [section("Laboratory work", labLines)],
      scopeOpening:
        "Our task shall be to carry out laboratory testing on the soil and rock samples supplied, and to report the results and recommendations requested by the client.",
      scopeItems: [
        "Receive, log and prepare the submitted samples",
        "Carry out the listed soil and rock tests on every sample",
        "Submit a laboratory report with results, graphs and pertinent recommendations",
      ],
      workDuration: "",
    };
  }

  if (template === "structural") {
    const locations = holes > 0 ? holes : 1;
    return {
      sections: [
        section("Non-destructive testing", [
          fromPrice(price("pl-schmidt"), locations * tests, "line-schmidt"),
          fromPrice(price("pl-ultrasonic"), locations * tests, "line-ultrasonic"),
        ]),
      ],
      scopeOpening:
        "Our task shall be to assess the structure using non-destructive tests at the locations agreed with the client, and to report the findings and any recommendations for repair.",
      scopeItems: [
        "Visual inspection of the structure and its surroundings",
        "Schmidt hammer and ultrasonic testing at the agreed test locations",
        "Report the test results and recommendations for remedial work",
      ],
      workDuration: "",
    };
  }

  const top = Math.min(metres, 2);
  const middle = Math.min(Math.max(metres - 2, 0), 8);
  const deep = Math.max(metres - 10, 0);
  return {
    sections: [
      section("Mobilisation and demobilization", [
        subHeading("Mobilisation and demobilization of equipment and personnel", "sh-mobilisation"),
        lumpSum("Mobilisation and demobilization of equipment and personnel", 1000, "line-mobilisation"),
      ]),
      section("Field works", [
        subHeading("Boring through any soil/rock strata to include:", "sh-field"),
        fromPrice(price("pl-rig-setup"), holes, "line-rig"),
        fromPrice(price("pl-auguring"), holes * top, "line-auguring"),
        fromPrice(price("pl-drill-2-10"), holes * middle, "line-drill-mid"),
        fromPrice(price("pl-drill-10-20"), holes * deep, "line-drill-deep"),
        fromPrice(price("pl-logging"), holes, "line-logging"),
      ]),
      section("Laboratory work", labLines),
      section("Reports", [
        subHeading("Reports", "sh-reports"),
        lumpSum("Geotechnical engineering report", 1000, "line-report"),
      ]),
    ],
    scopeOpening: GEOTECHNICAL_SCOPE_OPENING,
    scopeItems: [...GEOTECHNICAL_SCOPE_ITEMS],
    workDuration: "The work will take 10 working days",
  };
};

export const todayISO = (): string => new Date().toISOString().slice(0, 10);

/** Create a quotation from the wizard inputs (reference assigned by the caller). */
export const createQuotation = (
  input: Partial<Quotation> & {
    template: QuotationTemplateId;
    boreholes: number;
    depth: number;
    testsPerBorehole: number;
    ref: string;
  },
): Quotation => {
  const filled = autoFillFromJob(input.template, input.boreholes, input.depth, input.testsPerBorehole);
  const { template, boreholes, depth, testsPerBorehole, ...rest } = input;
  void template;
  void boreholes;
  void depth;
  void testsPerBorehole;
  return {
    id: newId("qtn"),
    client: "",
    project: "",
    location: "",
    attention: "",
    clientEmail: "",
    date: todayISO(),
    openingLine: "",
    discountPct: 0,
    vatPct: 16,
    currency: "KSh",
    validDays: 30,
    workDuration: filled.workDuration,
    paymentStages: [
      { id: newId("stage"), pct: 60, description: "upon acceptance of the quotation" },
      { id: newId("stage"), pct: 20, description: "upon mobilization to site" },
      { id: newId("stage"), pct: 20, description: "upon submission of the report" },
    ],
    terms: "",
    scopeOpening: filled.scopeOpening,
    scopeItems: filled.scopeItems,
    status: "draft",
    createdAt: new Date().toISOString(),
    sections: filled.sections,
    ...rest,
  };
};

/** Build the first invoice for one quotation payment stage. */
export const createInvoice = (q: Quotation, stageIndex: number): Invoice => {
  const stage = q.paymentStages[stageIndex] ?? { pct: 0, description: "" };
  const totals = computeTotals(q);
  const stageAmount = roundMoney((totals.taxableBase * num(stage.pct)) / 100);
  const year = /\/(\d{4})\//.exec(q.ref)?.[1] ?? String(new Date().getFullYear());
  const baseRef = /\/QTN\//.test(q.ref)
    ? q.ref.replace(/\/QTN\//, "/INV/")
    : `CMTC/INV/${year}/0001`;
  const description = `${q.project || q.client || "Work"} – ${stage.description || `${num(stage.pct)}% payment`}`;
  return {
    id: newId("inv"),
    ref: `${baseRef}-${stageIndex + 1}`,
    quotationId: q.id,
    paymentStage: stage.description,
    stagePct: num(stage.pct),
    invoiceTo: q.client,
    attention: q.attention,
    project: q.project,
    jobDate: q.date,
    invoiceDate: todayISO(),
    lines: [
      {
        id: newId("inv-line"),
        description,
        unit: "Lumpsum",
        qty: 1,
        rate: stageAmount,
      },
    ],
    vatPct: num(q.vatPct),
    currency: q.currency,
    lessPaid: 0,
    etimsNumber: "",
    followUp: "Unpaid",
    authorisedBy: q.authorisedBy ?? "",
    payments: [],
    createdAt: new Date().toISOString(),
  };
};

export interface InvoiceTotals {
  subtotal: number;
  lessPaid: number;
  taxableBase: number;
  vatAmount: number;
  totalPayable: number;
  paid: number;
  balance: number;
}

export const computeInvoiceTotals = (invoice: Invoice): InvoiceTotals => {
  const subtotal = roundMoney(
    invoice.lines.reduce((sum, line) => sum + invoiceLineAmount(line), 0),
  );
  const lessPaid = roundMoney(num(invoice.lessPaid));
  const taxableBase = roundMoney(Math.max(0, subtotal - lessPaid));
  const vatAmount = roundMoney((taxableBase * num(invoice.vatPct)) / 100);
  const totalPayable = roundMoney(taxableBase + vatAmount);
  const paid = roundMoney(
    (invoice.payments ?? []).reduce((sum, payment) => sum + num(payment.amount), 0),
  );
  return { subtotal, lessPaid, taxableBase, vatAmount, totalPayable, paid, balance: roundMoney(totalPayable - paid) };
};

/** What is still owed after "less already paid" and every recorded payment. */
export const invoiceBalance = (invoice: Invoice): number => computeInvoiceTotals(invoice).balance;

export const daysOwed = (invoice: Invoice, today: Date = new Date()): number => {
  const issued = Date.parse(invoice.invoiceDate);
  if (!Number.isFinite(issued)) return 0;
  return Math.max(0, Math.floor((today.getTime() - issued) / 86_400_000));
};
