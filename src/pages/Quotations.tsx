import { useEffect, useMemo, useRef, useState } from "react";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Copy,
  Download,
  FileText,
  Pencil,
  Plus,
  Receipt,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  PRICE_LIST,
  TEMPLATES,
  computeInvoiceTotals,
  computeTotals,
  createInvoice,
  createQuotation,
  daysOwed,
  invoiceBalance,
  lineAmount,
  money,
  newId,
  nextReference,
  roundMoney,
  todayISO,
  type Invoice,
  type InvoiceLine,
  type PriceListItem,
  type Quotation,
  type QuotationLine,
  type QuotationSection,
  type QuotationStatus,
  type QuotationTemplateId,
} from "@/lib/quotations";
import { generateInvoicePDF, generateQuotationPDF } from "@/lib/quotationPdfGenerator";
import { advanceWorkflow, apiRequest, listRecords } from "@/lib/api";

/* ---------------------------------------------------------------- storage */
/*
 * Quotations, invoices and the price list live in shared tables on the remote
 * server (see migrate_quotations_remote.sql). The page keeps an in-memory
 * copy in React state; every change is synced per record through the api.php
 * `doclist` / `docsave` / `docdelete` document actions.
 *
 * Legacy per-browser localStorage (`kindred.quotations.v1`) is imported once
 * when the remote tables are empty.
 */

const STORAGE_KEY = "kindred.quotations.v1"; // legacy local data, read for one-time migration

const QUOTATIONS_TABLE = "quotations";
const INVOICES_TABLE = "invoices";
const PRICE_LIST_TABLE = "quotation_price_list";

interface Store {
  priceList: PriceListItem[];
  quotations: Quotation[];
  invoices: Invoice[];
}

const emptyStore = (): Store => ({ priceList: [...PRICE_LIST], quotations: [], invoices: [] });

/** apiRequest is imported lazily per call site; keep types minimal here. */
interface RemoteDoc {
  id: string;
  payload_json?: unknown;
}

const listDocs = async (table: string): Promise<unknown[]> => {
  const res = await apiRequest<{ data?: RemoteDoc[] }>(undefined, { action: "doclist", table });
  return (res.data ?? [])
    .map((row) => (row.payload_json && typeof row.payload_json === "object" ? row.payload_json : row))
    .filter(Boolean);
};

const saveDoc = async (table: string, id: string, payload: unknown): Promise<void> => {
  await apiRequest(
    { method: "POST", body: JSON.stringify({ table, id, payload }) },
    { action: "docsave" },
  );
};

const deleteDoc = async (table: string, id: string): Promise<void> => {
  await apiRequest(
    { method: "POST", body: JSON.stringify({ table, id }) },
    { action: "docdelete" },
  );
};

const readLegacyStore = (): Partial<Store> | null => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Store>;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
};

const loadRemoteStore = async (): Promise<Store> => {
  let quotations: Quotation[] = [];
  let invoices: Invoice[] = [];
  let priceList: PriceListItem[] = [];

  try {
    const [remoteQuotations, remoteInvoices, remotePriceList] = await Promise.all([
      listDocs(QUOTATIONS_TABLE),
      listDocs(INVOICES_TABLE),
      listDocs(PRICE_LIST_TABLE),
    ]);
    quotations = remoteQuotations as Quotation[];
    invoices = remoteInvoices as Invoice[];
    priceList = remotePriceList as PriceListItem[];
  } catch (error) {
    toast.error(`Could not load saved quotations & invoices from the server: ${error instanceof Error ? error.message : "unknown error"}`);
  }

  const legacy = readLegacyStore();

  // One-time migration from per-browser localStorage when remote tables are empty.
  if (quotations.length === 0 && Array.isArray(legacy?.quotations) && legacy.quotations.length > 0) {
    quotations = legacy.quotations;
    await Promise.all(quotations.map((q) => saveDoc(QUOTATIONS_TABLE, q.id, q))).catch(() => { /* keep local copy */ });
  }
  if (invoices.length === 0 && Array.isArray(legacy?.invoices) && legacy.invoices.length > 0) {
    invoices = legacy.invoices;
    await Promise.all(invoices.map((i) => saveDoc(INVOICES_TABLE, i.id, i))).catch(() => { /* keep local copy */ });
  }
  if (priceList.length === 0 && Array.isArray(legacy?.priceList) && legacy.priceList.length > 0) {
    priceList = legacy.priceList;
    await Promise.all(priceList.map((p) => saveDoc(PRICE_LIST_TABLE, p.id, p))).catch(() => { /* keep local copy */ });
  }

  return {
    priceList: priceList.length ? priceList : [...PRICE_LIST],
    quotations,
    invoices,
  };
};

/** Per-record diff between two tables: create/update changed, delete removed. */
const diffTable = <T extends { id: string }>(
  table: string,
  prev: T[],
  next: T[],
  ops: Promise<unknown>[],
): void => {
  for (const item of next) {
    const before = prev.find((entry) => entry.id === item.id);
    if (!before || JSON.stringify(before) !== JSON.stringify(item)) {
      ops.push(saveDoc(table, item.id, item));
    }
  }
  for (const entry of prev) {
    if (!next.some((item) => item.id === entry.id)) {
      ops.push(deleteDoc(table, entry.id));
    }
  }
};

const thisYear = (): number => new Date().getFullYear();

const statusTone = (status: QuotationStatus): string =>
  status === "accepted"
    ? "bg-emerald-100 text-emerald-800 border-emerald-200"
    : status === "sent"
      ? "bg-amber-100 text-amber-800 border-amber-200"
      : "bg-slate-100 text-slate-700 border-slate-200";

const StatusBadge = ({ status }: { status: QuotationStatus }) => (
  <Badge variant="outline" className={`capitalize ${statusTone(status)}`}>
    {status}
  </Badge>
);

const Field = ({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  className = "",
  readOnly = false,
}: {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  className?: string;
  readOnly?: boolean;
}) => (
  <div className={`space-y-1.5 ${className}`}>
    <Label className="text-xs text-muted-foreground">{label}</Label>
    <Input
      type={type}
      value={value}
      placeholder={placeholder}
      readOnly={readOnly}
      onChange={(event) => onChange(event.target.value)}
    />
  </div>
);

const SaveBar = ({
  error,
  onCancel,
  onSave,
  label = "Save",
}: {
  error: string;
  onCancel: () => void;
  onSave: () => void;
  label?: string;
}) => (
  <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur">
    {error && (
      <span role="alert" className="flex items-center gap-1 text-xs font-medium text-red-600">
        <AlertCircle className="h-3.5 w-3.5" /> {error}
      </span>
    )}
    <Button variant="outline" onClick={onCancel}>
      Cancel
    </Button>
    <Button onClick={onSave}>{label}</Button>
  </div>
);

/* ------------------------------------------------------------------ page */

const Quotations = () => {
  const [store, setStore] = useState<Store>(emptyStore);
  const remoteReady = useRef(false);
  const synced = useRef<Store>(emptyStore());

  // Load shared records from the remote server (migrating legacy localStorage once).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const loaded = await loadRemoteStore();
      if (cancelled) return;
      synced.current = loaded;
      setStore(loaded);
      remoteReady.current = true;
    })().catch((error) => {
      toast.error(`Could not open quotations: ${error instanceof Error ? error.message : "unknown error"}`);
      remoteReady.current = true; // don't wedge; local edits still diff against empty baseline
    });
    return () => { cancelled = true; };
  }, []);

  // Sync every change to the remote server, per record.
  useEffect(() => {
    if (!remoteReady.current) return;
    const prev = synced.current;
    const next = store;
    synced.current = next;

    const ops: Promise<unknown>[] = [];
    diffTable(QUOTATIONS_TABLE, prev.quotations, next.quotations, ops);
    diffTable(INVOICES_TABLE, prev.invoices, next.invoices, ops);
    diffTable(PRICE_LIST_TABLE, prev.priceList, next.priceList, ops);
    if (ops.length === 0) return;

    void Promise.all(ops).catch((error) => {
      toast.error(`Could not save to the server: ${error instanceof Error ? error.message : "unknown error"}`);
    });
  }, [store]);

  // Load test results for linking invoices to the lab workflow.
  useEffect(() => {
    let cancelled = false;
    listRecords<{ id: number; project_id: number; test_key: string; sample_key?: string }>("test_results", { limit: 2000 })
      .then((res) => {
        if (cancelled) return;
        setLinkedResults((res.data || []).map((r) => ({
          id: r.id,
          label: `Result #${r.id} · ${r.test_key}${r.sample_key ? ` · ${r.sample_key}` : ""}`,
        })));
      })
      .catch(() => { /* optional feature; ignore load failures */ });
    return () => { cancelled = true; };
  }, []);

  const [tab, setTab] = useState("quotations");
  const [search, setSearch] = useState("");

  // Quotation flows.
  const [newStep, setNewStep] = useState<0 | 1 | null>(null);
  const [template, setTemplate] = useState<QuotationTemplateId>("geotechnical");
  const [job, setJob] = useState({ boreholes: "4", depth: "20", tests: "2" });
  const [draft, setDraft] = useState<Quotation | null>(null);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [quoteError, setQuoteError] = useState("");

  // Invoice flows.
  const [invoiceDraft, setInvoiceDraft] = useState<Invoice | null>(null);
  const [viewingInvoiceId, setViewingInvoiceId] = useState<string | null>(null);
  const [invoiceError, setInvoiceError] = useState("");
  const [newInvoiceOpen, setNewInvoiceOpen] = useState(false);
  const [pickQuotationId, setPickQuotationId] = useState("");
  const [pickStage, setPickStage] = useState("0");
  const [customPct, setCustomPct] = useState("50");
  const [paymentFor, setPaymentFor] = useState<string | null>(null);
  const [paymentDate, setPaymentDate] = useState(todayISO());
  const [paymentAmount, setPaymentAmount] = useState("");
  const [linkedResults, setLinkedResults] = useState<{ id: number; label: string }[]>([]);

  // Price list flows.
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [priceEdit, setPriceEdit] = useState({ description: "", unit: "", rate: "" });
  const [addPriceOpen, setAddPriceOpen] = useState(false);
  const [newPrice, setNewPrice] = useState({ group: "Field works", description: "", unit: "Item", rate: "100" });

  const acceptedQuotations = useMemo(
    () => store.quotations.filter((quotation) => quotation.status === "accepted"),
    [store.quotations],
  );
  const viewedQuotation = store.quotations.find((quotation) => quotation.id === viewingId) ?? null;
  const viewedInvoice = store.invoices.find((invoice) => invoice.id === viewingInvoiceId) ?? null;

  const filteredQuotations = store.quotations.filter((quotation) =>
    `${quotation.ref} ${quotation.client} ${quotation.project}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const unpaidInvoices = store.invoices.filter((invoice) => invoiceBalance(invoice) > 0);
  const outstanding = roundMoney(unpaidInvoices.reduce((sum, invoice) => sum + invoiceBalance(invoice), 0));

  /* ------------------------------------------------------- quotations */

  const patchDraft = (patch: Partial<Quotation>) =>
    setDraft((current) => (current ? { ...current, ...patch } : current));

  const updateSection = (sectionId: string, change: (section: QuotationSection) => QuotationSection) =>
    setDraft((current) =>
      current
        ? {
            ...current,
            sections: current.sections.map((section) =>
              section.id === sectionId ? change(section) : section,
            ),
          }
        : current,
    );

  const updateLine = (
    sectionId: string,
    lineId: string,
    change: (line: QuotationLine) => QuotationLine,
  ) =>
    updateSection(sectionId, (section) => ({
      ...section,
      lines: section.lines.map((line) => (line.id === lineId ? change(line) : line)),
    }));

  const blankLine = (): QuotationLine => ({
    id: newId("line"),
    description: "",
    unit: "",
    qty: 0,
    rate: 0,
    kind: "qty-rate",
  });

  const moveLine = (sectionId: string, index: number, delta: number) =>
    updateSection(sectionId, (section) => {
      const target = index + delta;
      if (target < 0 || target >= section.lines.length) return section;
      const lines = [...section.lines];
      [lines[index], lines[target]] = [lines[target], lines[index]];
      return { ...section, lines };
    });

  const addLine = (sectionId: string, at: number, line: QuotationLine = blankLine()) =>
    updateSection(sectionId, (section) => {
      const lines = [...section.lines];
      lines.splice(at, 0, line);
      return { ...section, lines };
    });

  const removeLine = (sectionId: string, lineId: string) =>
    updateSection(sectionId, (section) => ({
      ...section,
      lines: section.lines.filter((line) => line.id !== lineId),
    }));

  const addPriceLine = (sectionId: string, itemId: string, at: number) => {
    const item = store.priceList.find((candidate) => candidate.id === itemId);
    if (!item) return;
    addLine(sectionId, at, {
      id: newId("line"),
      description: item.description,
      unit: item.unit,
      qty: 1,
      rate: item.rate,
      kind: "qty-rate",
    });
  };

  const startFromTemplate = () => {
    const boreholes = Number(job.boreholes) || 0;
    const depth = Number(job.depth) || 0;
    const tests = Number(job.tests) || 0;
    if (boreholes <= 0 && depth <= 0 && tests <= 0) {
      toast.error("Enter the size of the job to continue.");
      return;
    }
    const quotation = createQuotation({
      template,
      boreholes,
      depth,
      testsPerBorehole: tests,
      ref: nextReference(store.quotations, "CMTC/QTN", thisYear()),
    });
    setQuoteError("");
    setViewingId(null);
    setDraft(quotation);
    setNewStep(null);
  };

  const validateQuotation = (quotation: Quotation): string => {
    if (!quotation.client.trim()) return "Enter the client before saving.";
    const totals = computeTotals(quotation);
    if (totals.stageTotalPct !== 100) {
      return `Payment stages add up to ${totals.stageTotalPct}% — they must total 100%.`;
    }
    if (quotation.paymentStages.some((stage) => !stage.description.trim())) {
      return "Give every payment stage a description.";
    }
    return "";
  };

  const saveDraft = () => {
    if (!draft) return;
    const reason = validateQuotation(draft);
    if (reason) {
      setQuoteError(reason);
      return;
    }
    setQuoteError("");
    setStore((current) => ({
      ...current,
      quotations: current.quotations.some((quotation) => quotation.id === draft.id)
        ? current.quotations.map((quotation) => (quotation.id === draft.id ? draft : quotation))
        : [draft, ...current.quotations],
    }));
    setViewingId(draft.id);
    setDraft(null);
    toast.success("Quotation saved.");
  };

  const updateStatus = (quotation: Quotation, status: QuotationStatus) => {
    setStore((current) => ({
      ...current,
      quotations: current.quotations.map((entry) =>
        entry.id === quotation.id ? { ...entry, status } : entry,
      ),
    }));
    toast.success(`Marked as ${status}.`);
  };

  const duplicateQuotation = (quotation: Quotation) => {
    const copy: Quotation = {
      ...quotation,
      id: newId("qtn"),
      ref: nextReference(store.quotations, "CMTC/QTN", thisYear()),
      status: "draft",
      createdAt: new Date().toISOString(),
      sections: quotation.sections.map((section) => ({
        ...section,
        id: newId("section"),
        lines: section.lines.map((line) => ({ ...line, id: newId("line") })),
      })),
    };
    setStore((current) => ({ ...current, quotations: [copy, ...current.quotations] }));
    setViewingId(copy.id);
    toast.success(`Duplicated as ${copy.ref}.`);
  };

  const deleteQuotation = (quotation: Quotation) => {
    if (!window.confirm(`Delete ${quotation.ref}? This cannot be undone.`)) return;
    setStore((current) => ({
      ...current,
      quotations: current.quotations.filter((entry) => entry.id !== quotation.id),
    }));
    setViewingId(null);
    toast.success("Quotation deleted.");
  };

  const deleteInvoice = (invoice: Invoice) => {
    if (!window.confirm(`Delete ${invoice.ref}? This cannot be undone.`)) return;
    setStore((current) => ({
      ...current,
      invoices: current.invoices.filter((i) => i.id !== invoice.id),
    }));
    if (viewingInvoiceId === invoice.id) setViewingInvoiceId(null);
    setInvoiceDraft(null);
    toast.success("Invoice deleted.");
  };


  const saveRatesToList = (quotation: Quotation) => {
    const priced = quotation.sections.flatMap((section) =>
      section.lines.filter((line) => line.kind === "qty-rate").map((line) => line),
    );
    if (!priced.length) {
      toast.error("This quotation has no priced lines to save.");
      return;
    }
    setStore((current) => {
      const known = new Set(
        current.priceList.map((item) => `${item.description.toLowerCase()}|${item.unit.toLowerCase()}`),
      );
      const additions = priced
        .filter((line) => !known.has(`${line.description.toLowerCase()}|${line.unit.toLowerCase()}`))
        .map((line) => ({
          id: newId("pl"),
          group: "From quotations",
          description: line.description,
          unit: line.unit,
          rate: line.rate,
        }));
      return { ...current, priceList: [...current.priceList, ...additions] };
    });
    toast.success("Rates saved to the price list.");
  };

  const downloadQuotation = async (quotation: Quotation) => {
    try {
      await generateQuotationPDF(quotation);
      toast.success("Quotation PDF downloaded.");
    } catch (error) {
      toast.error(`Could not create PDF: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  };

  /* --------------------------------------------------------- invoices */

  const startInvoice = () => {
    const quotation = acceptedQuotations.find((entry) => entry.id === pickQuotationId);
    if (!quotation) {
      toast.error("Choose an accepted quotation first.");
      return;
    }
    let stageIndex = Number(pickStage);
    let stageDescription = quotation.paymentStages[stageIndex]?.description ?? "";
    let stagePct = quotation.paymentStages[stageIndex]?.pct ?? 0;
    if (pickStage === "custom") {
      stagePct = Math.max(0, Math.min(100, Number(customPct) || 0));
      stageDescription = `${stagePct}% payment`;
    }
    const invoice = createInvoice(quotation, Number.isFinite(stageIndex) && pickStage !== "custom" ? stageIndex : 0);
    const suffix =
      store.invoices.filter((entry) => entry.quotationId === quotation.id).length + 1;
    invoice.ref = `${invoice.ref.replace(/-\d+$/, "")}-${suffix}`;
    invoice.stagePct = stagePct;
    invoice.paymentStage = stageDescription;
    invoice.lines = invoice.lines.map((line) => ({
      ...line,
      description: `${quotation.project || quotation.client} – ${stageDescription}`,
      rate: roundMoney((computeTotals(quotation).taxableBase * stagePct) / 100),
    }));
    setInvoiceError("");
    setViewingInvoiceId(null);
    setInvoiceDraft(invoice);
    setNewInvoiceOpen(false);
    setTab("invoices");
  };

  const patchInvoice = (patch: Partial<Invoice>) =>
    setInvoiceDraft((current) => (current ? { ...current, ...patch } : current));

  const updateInvoiceLine = (lineId: string, change: (line: InvoiceLine) => InvoiceLine) =>
    patchInvoice({
      lines: (invoiceDraft?.lines ?? []).map((line) => (line.id === lineId ? change(line) : line)),
    });

  const saveInvoice = () => {
    if (!invoiceDraft) return;
    if (!invoiceDraft.invoiceTo.trim()) {
      setInvoiceError("Enter who the invoice is to.");
      return;
    }
    if (!invoiceDraft.lines.length || invoiceDraft.lines.some((line) => !line.description.trim())) {
      setInvoiceError("Add at least one described invoice line.");
      return;
    }
    setInvoiceError("");
    setStore((current) => ({
      ...current,
      invoices: current.invoices.some((invoice) => invoice.id === invoiceDraft.id)
        ? current.invoices.map((invoice) => (invoice.id === invoiceDraft.id ? invoiceDraft : invoice))
        : [invoiceDraft, ...current.invoices],
    }));
    setViewingInvoiceId(invoiceDraft.id);
    setInvoiceDraft(null);
    toast.success("Invoice saved.");
  };

  const recordPayment = async () => {
    if (!paymentFor) return;
    const amount = Number(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error("Enter a payment amount greater than zero.");
      return;
    }
    let paidInvoice: Invoice | undefined;
    setStore((current) => ({
      ...current,
      invoices: current.invoices.map((invoice) => {
        if (invoice.id !== paymentFor) return invoice;
        const payments = [...(invoice.payments ?? []), { date: paymentDate, amount: roundMoney(amount) }];
        const updated = { ...invoice, payments };
        paidInvoice = { ...updated, followUp: invoiceBalance(updated) <= 0 ? "Paid" : "Part-paid" };
        return paidInvoice;
      }),
    }));
    setPaymentFor(null);
    setPaymentAmount("");
    toast.success("Payment recorded.");

    // When the invoice is fully paid and linked to a test result, advance the lab workflow.
    if (paidInvoice?.followUp === "Paid" && paidInvoice.resultId != null) {
      try {
        const res = await advanceWorkflow(paidInvoice.resultId);
        toast.success(`Test workflow advanced to ${res.stage}.`);
      } catch (error) {
        toast.error(`Payment saved, but workflow advance failed: ${error instanceof Error ? error.message : "unknown error"}`);
      }
    }
  };

  const downloadInvoice = async (invoice: Invoice) => {
    try {
      await generateInvoicePDF(invoice);
      toast.success("Invoice PDF downloaded.");
    } catch (error) {
      toast.error(`Could not create PDF: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  };

  /* -------------------------------------------------------- price list */

  const savePriceEdit = (id: string) => {
    setStore((current) => ({
      ...current,
      priceList: current.priceList.map((item) =>
        item.id === id
          ? {
              ...item,
              description: priceEdit.description,
              unit: priceEdit.unit,
              rate: Number(priceEdit.rate) || 0,
            }
          : item,
      ),
    }));
    setEditingPriceId(null);
    toast.success("Price updated.");
  };

  const addPriceItem = () => {
    if (!newPrice.description.trim()) {
      toast.error("Enter a description for the new item.");
      return;
    }
    setStore((current) => ({
      ...current,
      priceList: [
        ...current.priceList,
        {
          id: newId("pl"),
          group: newPrice.group,
          description: newPrice.description.trim(),
          unit: newPrice.unit,
          rate: Number(newPrice.rate) || 0,
        },
      ],
    }));
    setNewPrice({ group: "Field works", description: "", unit: "Item", rate: "100" });
    setAddPriceOpen(false);
    toast.success("Price list item added.");
  };

  /* ------------------------------------------------------------ views */

  const quotationEditor = (quotation: Quotation) => {
    const quoteTotals = computeTotals(quotation);
    return (
      <div className="pb-2">
        <div className="sticky top-[57px] z-10 flex flex-wrap items-center justify-between gap-3 border-b bg-background/95 px-4 py-3 backdrop-blur sm:px-6">
          <div>
            <h2 className="text-lg font-semibold">
              {store.quotations.some((entry) => entry.id === quotation.id)
                ? "Edit quotation"
                : "New quotation"}{" "}
              <span className="font-normal text-muted-foreground">{quotation.ref}</span>
            </h2>
            <p className="text-xs text-muted-foreground">Bills of Quantities layout</p>
          </div>
          <div className="flex items-center gap-2">
            {quoteError && (
              <span role="alert" className="flex items-center gap-1 text-xs font-medium text-red-600">
                <AlertCircle className="h-3.5 w-3.5" /> {quoteError}
              </span>
            )}
            <Button variant="outline" onClick={() => { setDraft(null); setQuoteError(""); }}>
              Cancel
            </Button>
            <Button onClick={saveDraft}>Save</Button>
          </div>
        </div>

        <div className="mx-auto flex max-w-[1600px] flex-col gap-4 px-4 py-4 sm:px-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Client and project</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Company (client) *" value={quotation.client} onChange={(value) => patchDraft({ client: value })} />
              <Field label="Project location" value={quotation.location} onChange={(value) => patchDraft({ location: value })} />
              <Field
                label="Project (written from the location; you can change it)"
                value={quotation.project}
                onChange={(value) => patchDraft({ project: value })}
                className="sm:col-span-2"
              />
              <Field label="Contact person (s)" value={quotation.attention} onChange={(value) => patchDraft({ attention: value })} />
              <Field label="Client email" value={quotation.clientEmail} onChange={(value) => patchDraft({ clientEmail: value })} />
              <Field label="Date" type="date" value={quotation.date} onChange={(value) => patchDraft({ date: value })} />
              <Field label="Our ref / client's own reference" value={quotation.clientRef ?? ""} onChange={(value) => patchDraft({ clientRef: value })} />
              <div className="space-y-1.5 sm:col-span-3">
                <Label className="text-xs text-muted-foreground">Opening line</Label>
                <Textarea
                  value={quotation.openingLine}
                  onChange={(event) => patchDraft({ openingLine: event.target.value })}
                  rows={2}
                  placeholder="Quotation for Geotechnical Investigation Works …"
                />
              </div>
            </CardContent>
          </Card>

          {quotation.sections.map((section, sectionIndex) => (
            <Card key={section.id}>
              <CardContent className="space-y-3 pt-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    className="max-w-2xl font-medium"
                    value={section.heading}
                    placeholder={`Section ${sectionIndex + 1} heading`}
                    onChange={(event) =>
                      updateSection(section.id, (current) => ({ ...current, heading: event.target.value }))
                    }
                  />
                  <Button
                    variant="link"
                    className="ml-auto text-destructive"
                    onClick={() =>
                      patchDraft({ sections: quotation.sections.filter((entry) => entry.id !== section.id) })
                    }
                  >
                    Remove section
                  </Button>
                </div>
                <div className="overflow-x-auto rounded-md border">
                  <Table className="min-w-[760px]">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="min-w-[260px]">Description</TableHead>
                        <TableHead className="w-24">Unit</TableHead>
                        <TableHead className="w-20">Qty</TableHead>
                        <TableHead className="w-24">Rate</TableHead>
                        <TableHead className="w-36">Kind</TableHead>
                        <TableHead className="w-28 text-right">Amount</TableHead>
                        <TableHead className="w-40">Move / Add / Remove</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {section.lines.map((line, lineIndex) => (
                        <TableRow key={line.id}>
                          <TableCell>
                            <Input
                              value={line.description}
                              placeholder="Description"
                              onChange={(event) =>
                                updateLine(section.id, line.id, (current) => ({
                                  ...current,
                                  description: event.target.value,
                                }))
                              }
                            />
                          </TableCell>
                          <TableCell>
                            <Input
                              value={line.unit}
                              onChange={(event) =>
                                updateLine(section.id, line.id, (current) => ({ ...current, unit: event.target.value }))
                              }
                            />
                          </TableCell>
                          <TableCell>
                            <Input
                              type="number"
                              value={line.qty}
                              onChange={(event) =>
                                updateLine(section.id, line.id, (current) => ({
                                  ...current,
                                  qty: Number(event.target.value) || 0,
                                }))
                              }
                            />
                          </TableCell>
                          <TableCell>
                            <Input
                              type="number"
                              value={line.rate}
                              onChange={(event) =>
                                updateLine(section.id, line.id, (current) => ({
                                  ...current,
                                  rate: Number(event.target.value) || 0,
                                }))
                              }
                            />
                          </TableCell>
                          <TableCell>
                            <Select
                              value={line.kind}
                              onValueChange={(value) =>
                                updateLine(section.id, line.id, (current) => ({
                                  ...current,
                                  kind: value as QuotationLine["kind"],
                                }))
                              }
                            >
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="qty-rate">Qty × rate</SelectItem>
                                <SelectItem value="lump-sum">Lump sum</SelectItem>
                                <SelectItem value="sub-heading">Sub-heading</SelectItem>
                              </SelectContent>
                            </Select>
                          </TableCell>
                          <TableCell className="text-right font-medium tabular-nums">
                            {money(lineAmount(line), quotation.currency)}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-0.5">
                              <Button size="icon" variant="ghost" title="Move up" disabled={lineIndex === 0} onClick={() => moveLine(section.id, lineIndex, -1)}>
                                <ArrowUp className="h-4 w-4" />
                              </Button>
                              <Button size="icon" variant="ghost" title="Move down" disabled={lineIndex === section.lines.length - 1} onClick={() => moveLine(section.id, lineIndex, 1)}>
                                <ArrowDown className="h-4 w-4" />
                              </Button>
                              <Button size="icon" variant="ghost" title="Add a line below" onClick={() => addLine(section.id, lineIndex + 1)}>
                                <Plus className="h-4 w-4" />
                              </Button>
                              <Button size="icon" variant="ghost" title="Remove line" onClick={() => removeLine(section.id, line.id)}>
                                <X className="h-4 w-4 text-destructive" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                      {!section.lines.length && (
                        <TableRow>
                          <TableCell colSpan={7} className="py-6 text-center text-sm text-muted-foreground">
                            No lines yet. Add a line or choose one from the price list.
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => addLine(section.id, section.lines.length)}>
                    <Plus className="mr-1 h-4 w-4" /> Add a line
                  </Button>
                  <Select value="none" onValueChange={(value) => addPriceLine(section.id, value, section.lines.length)}>
                    <SelectTrigger className="w-56">
                      <SelectValue placeholder="Add from the price list…" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Add from the price list…</SelectItem>
                      {store.priceList.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.description}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <span className="ml-auto text-sm font-medium tabular-nums">
                    Sub total: {money(quoteTotals.sectionSubtotals[sectionIndex]?.amount ?? 0, quotation.currency)}
                  </span>
                </div>
              </CardContent>
            </Card>
          ))}

          <Button
            variant="outline"
            className="self-start"
            onClick={() =>
              patchDraft({
                sections: [
                  ...quotation.sections,
                  { id: newId("section"), heading: `Section ${quotation.sections.length + 1} heading`, lines: [] },
                ],
              })
            }
          >
            <Plus className="mr-1 h-4 w-4" /> Add a section
          </Button>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Totals</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Discount %" type="number" value={quotation.discountPct} onChange={(value) => patchDraft({ discountPct: Number(value) || 0 })} />
                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">VAT</Label>
                    <Select value={String(quotation.vatPct)} onValueChange={(value) => patchDraft({ vatPct: Number(value) })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0">No VAT</SelectItem>
                        <SelectItem value="16">Add 16% VAT</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Currency</Label>
                    <Select value={quotation.currency} onValueChange={(value) => patchDraft({ currency: value })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="KSh">Kenya shillings</SelectItem>
                        <SelectItem value="USD">US dollars</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="divide-y rounded-md border text-sm">
                  <div className="flex justify-between px-3 py-2"><span>Sub-Total</span><span className="tabular-nums">{money(quoteTotals.subtotal, quotation.currency)}</span></div>
                  {quoteTotals.discountAmount > 0 && (
                    <div className="flex justify-between px-3 py-2"><span>Discount</span><span className="tabular-nums">−{money(quoteTotals.discountAmount, quotation.currency)}</span></div>
                  )}
                  <div className="flex justify-between px-3 py-2"><span>VAT {quotation.vatPct}%</span><span className="tabular-nums">{money(quoteTotals.vatAmount, quotation.currency)}</span></div>
                  <div className="flex justify-between bg-muted/50 px-3 py-2 font-semibold"><span>Grand total</span><span className="tabular-nums">{money(quoteTotals.grandTotal, quotation.currency)}</span></div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Terms</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Valid for days" type="number" value={quotation.validDays} onChange={(value) => patchDraft({ validDays: Number(value) || 0 })} />
                  <Field label="Duration of the work" value={quotation.workDuration} onChange={(value) => patchDraft({ workDuration: value })} />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs text-muted-foreground">Payment stages</Label>
                  {quotation.paymentStages.map((stage, index) => (
                    <div key={stage.id ?? index} className="flex items-center gap-2">
                      <Input
                        type="number"
                        className="w-20"
                        value={stage.pct}
                        onChange={(event) =>
                          patchDraft({
                            paymentStages: quotation.paymentStages.map((entry, position) =>
                              position === index ? { ...entry, pct: Number(event.target.value) || 0 } : entry,
                            ),
                          })
                        }
                      />
                      <span className="text-sm text-muted-foreground">%</span>
                      <Input
                        value={stage.description}
                        placeholder="upon acceptance of the quotation"
                        onChange={(event) =>
                          patchDraft({
                            paymentStages: quotation.paymentStages.map((entry, position) =>
                              position === index ? { ...entry, description: event.target.value } : entry,
                            ),
                          })
                        }
                      />
                      <Button
                        size="icon"
                        variant="ghost"
                        title="Remove stage"
                        onClick={() =>
                          patchDraft({
                            paymentStages: quotation.paymentStages.filter((_, position) => position !== index),
                          })
                        }
                      >
                        <X className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  ))}
                  <div className="flex items-center justify-between">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        patchDraft({
                          paymentStages: [
                            ...quotation.paymentStages,
                            { id: newId("stage"), pct: 0, description: "" },
                          ],
                        })
                      }
                    >
                      <Plus className="mr-1 h-4 w-4" /> Add a stage
                    </Button>
                    <span className={`text-xs ${quoteTotals.stageTotalPct === 100 ? "text-emerald-700" : "text-red-600"}`}>
                      Stages add up to {quoteTotals.stageTotalPct}%
                    </span>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Other terms and conditions (one per line)</Label>
                  <Textarea
                    rows={3}
                    value={quotation.terms}
                    onChange={(event) => patchDraft({ terms: event.target.value })}
                  />
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Scope of works</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Printed after the prices as “2.0 Scope of Works &amp; Description”. Leave both boxes empty to print no scope.
              </p>
              <Textarea
                rows={2}
                value={quotation.scopeOpening}
                placeholder="Opening paragraph (one per line)"
                onChange={(event) => patchDraft({ scopeOpening: event.target.value })}
              />
              <Textarea
                rows={6}
                value={quotation.scopeItems.join("\n")}
                placeholder={"One scope item per line\ne.g. Investigation in each borehole to a maximum depth of 20.0m"}
                onChange={(event) =>
                  patchDraft({ scopeItems: event.target.value.split("\n").filter((line) => line.trim() !== "") })
                }
              />
            </CardContent>
          </Card>
        </div>

        <SaveBar error={quoteError} onCancel={() => { setDraft(null); setQuoteError(""); }} onSave={saveDraft} />
      </div>
    );
  };

  const quotationView = (quotation: Quotation) => {
    const quoteTotals = computeTotals(quotation);
    return (
      <div className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold">{quotation.ref}</h2>
              <StatusBadge status={quotation.status} />
            </div>
            <p className="text-sm text-muted-foreground">
              {quotation.client} · {quotation.project || "No project entered"}
            </p>
            <p className="text-xs text-muted-foreground">{quotation.location || "No location entered"}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setViewingId(null)}><ArrowLeft className="mr-1 h-4 w-4" /> Back</Button>
            <Button variant="outline" onClick={() => { setDraft({ ...quotation }); setViewingId(null); }}><Pencil className="mr-1 h-4 w-4" /> Edit</Button>
            {quotation.status !== "accepted" && (
              <Button variant="outline" onClick={() => updateStatus(quotation, quotation.status === "draft" ? "sent" : "accepted")}>
                <Send className="mr-1 h-4 w-4" /> Mark as {quotation.status === "draft" ? "sent" : "accepted"}
              </Button>
            )}
            {quotation.status === "accepted" && (
              <Button variant="outline" onClick={() => { setPickQuotationId(quotation.id); setPickStage("0"); setNewInvoiceOpen(true); }}>
                <Receipt className="mr-1 h-4 w-4" /> Create invoice
              </Button>
            )}
            <Button variant="outline" onClick={() => duplicateQuotation(quotation)}><Copy className="mr-1 h-4 w-4" /> Duplicate</Button>
            <Button onClick={() => void downloadQuotation(quotation)}><Download className="mr-1 h-4 w-4" /> Download PDF</Button>
            <Button variant="destructive" onClick={() => deleteQuotation(quotation)}><Trash2 className="mr-1 h-4 w-4" /> Delete</Button>
          </div>
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Save these rates to the price list</span>
          <Button variant="outline" size="sm" onClick={() => saveRatesToList(quotation)}>Save rates</Button>
          <Badge variant="outline" className="ml-auto text-base tabular-nums">
            {money(quoteTotals.grandTotal, quotation.currency)}
          </Badge>
        </div>
        <Card>
          <CardContent className="overflow-x-auto pt-4">
            <Table className="min-w-[720px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Description</TableHead><TableHead>Unit</TableHead><TableHead>Qty</TableHead>
                  <TableHead>Rate</TableHead><TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {quotation.sections.map((section, index) => (
                  [
                    <TableRow key={section.id} className="bg-muted/40">
                      <TableCell colSpan={5} className="font-semibold">{index + 1}. {section.heading}</TableCell>
                    </TableRow>,
                    ...section.lines.map((line) => (
                      <TableRow key={line.id} className={line.kind === "sub-heading" ? "font-medium" : ""}>
                        <TableCell>{line.description}</TableCell>
                        <TableCell>{line.unit}</TableCell>
                        <TableCell>{line.kind === "lump-sum" ? "1" : line.qty}</TableCell>
                        <TableCell>{line.kind === "sub-heading" ? "—" : money(line.rate, quotation.currency)}</TableCell>
                        <TableCell className="text-right tabular-nums">{money(lineAmount(line), quotation.currency)}</TableCell>
                      </TableRow>
                    )),
                    <TableRow key={`${section.id}-subtotal`}>
                      <TableCell colSpan={4} className="text-right font-medium">Sub total {index + 1}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {money(quoteTotals.sectionSubtotals[index]?.amount ?? 0, quotation.currency)}
                      </TableCell>
                    </TableRow>,
                  ]
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    );
  };

  const quotationTab = () => {
    if (draft) return quotationEditor(draft);
    if (viewedQuotation) return quotationView(viewedQuotation);
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder="Search client, project or number"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <Button onClick={() => setNewStep(0)}><Plus className="mr-1 h-4 w-4" /> New quotation</Button>
        </div>
        {filteredQuotations.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
              <FileText className="h-8 w-8 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">
                {search ? "No quotations match your search." : "No quotations yet. Start one from a template."}
              </p>
              <Button onClick={() => setNewStep(0)}>New quotation</Button>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-2">
            {filteredQuotations.map((quotation) => (
              <button
                key={quotation.id}
                type="button"
                onClick={() => { setDraft(null); setViewingId(quotation.id); }}
                className="flex w-full flex-wrap items-center gap-3 rounded-lg border bg-card p-4 text-left transition-colors hover:bg-muted/50"
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <span className="font-medium">{quotation.ref}</span>
                  <StatusBadge status={quotation.status} />
                  <span className="truncate text-sm text-muted-foreground">
                    {quotation.client} · {quotation.project}
                  </span>
                </div>
                <span className="font-semibold tabular-nums">
                  {money(computeTotals(quotation).grandTotal, quotation.currency)}
                </span>
                <span className="text-xs text-muted-foreground">{quotation.date}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  /* ------------------------------------------------------- invoice UI */

  const invoiceEditor = (invoice: Invoice) => {
    const invTotals = computeInvoiceTotals(invoice);
    return (
      <div className="pb-2">
        <div className="sticky top-[57px] z-10 flex flex-wrap items-center justify-between gap-3 border-b bg-background/95 px-4 py-3 backdrop-blur sm:px-6">
          <div>
            <h2 className="text-lg font-semibold">
              {store.invoices.some((entry) => entry.id === invoice.id) ? "Edit invoice" : "New invoice"}{" "}
              <span className="font-normal text-muted-foreground">{invoice.ref}</span>
            </h2>
            <p className="text-xs text-muted-foreground">For quotation {store.quotations.find((q) => q.id === invoice.quotationId)?.ref ?? "—"}</p>
          </div>
          <div className="flex items-center gap-2">
            {invoiceError && (
              <span role="alert" className="flex items-center gap-1 text-xs font-medium text-red-600">
                <AlertCircle className="h-3.5 w-3.5" /> {invoiceError}
              </span>
            )}
            <Button variant="outline" onClick={() => { setInvoiceDraft(null); setInvoiceError(""); }}>Cancel</Button>
            <Button onClick={saveInvoice}>Save</Button>
          </div>
        </div>
        <div className="mx-auto flex max-w-[1600px] flex-col gap-4 px-4 py-4 sm:px-6">
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Quotation and what to invoice</CardTitle></CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2">
              <Field label="Payment stage invoiced" value={invoice.paymentStage} onChange={(value) => patchInvoice({ paymentStage: value })} />
              <Field label="Percentage" type="number" value={invoice.stagePct} onChange={(value) => patchInvoice({ stagePct: Number(value) || 0 })} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Invoice details</CardTitle></CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Invoice No (set automatically)" value={invoice.ref} onChange={() => {}} readOnly />
              <Field label="Invoice date" type="date" value={invoice.invoiceDate} onChange={(value) => patchInvoice({ invoiceDate: value })} />
              <Field label="Invoice to *" value={invoice.invoiceTo} onChange={(value) => patchInvoice({ invoiceTo: value })} />
              <Field label="Attention" value={invoice.attention} onChange={(value) => patchInvoice({ attention: value })} />
              <Field label="Job date" value={invoice.jobDate} onChange={(value) => patchInvoice({ jobDate: value })} placeholder="December 2026" />
              <Field label="REF (the job this invoice is for)" value={invoice.project ?? ""} onChange={(value) => patchInvoice({ project: value })} className="sm:col-span-2" />
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs text-muted-foreground">Linked test result (workflow advances when fully paid)</Label>
                <Select
                  value={invoice.resultId != null ? String(invoice.resultId) : "none"}
                  onValueChange={(value) => patchInvoice({ resultId: value === "none" ? undefined : Number(value) })}
                >
                  <SelectTrigger><SelectValue placeholder="No linked test result" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No linked test result</SelectItem>
                    {linkedResults.map((r) => (
                      <SelectItem key={r.id} value={String(r.id)}>{r.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Lines</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="overflow-x-auto rounded-md border">
                <Table className="min-w-[620px]">
                  <TableHeader>
                    <TableRow><TableHead>Description</TableHead><TableHead className="w-24">Qty</TableHead><TableHead className="w-32">Rate</TableHead><TableHead className="w-32 text-right">Amount</TableHead><TableHead className="w-16" /></TableRow>
                  </TableHeader>
                  <TableBody>
                    {invoice.lines.map((line) => (
                      <TableRow key={line.id}>
                        <TableCell>
                          <Input value={line.description} onChange={(event) => updateInvoiceLine(line.id, (current) => ({ ...current, description: event.target.value }))} />
                        </TableCell>
                        <TableCell>
                          <Input type="number" value={line.qty} onChange={(event) => updateInvoiceLine(line.id, (current) => ({ ...current, qty: Number(event.target.value) || 0 }))} />
                        </TableCell>
                        <TableCell>
                          <Input type="number" value={line.rate} onChange={(event) => updateInvoiceLine(line.id, (current) => ({ ...current, rate: Number(event.target.value) || 0 }))} />
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{money(line.qty * line.rate, invoice.currency)}</TableCell>
                        <TableCell>
                          <Button size="icon" variant="ghost" title="Remove line" onClick={() => patchInvoice({ lines: invoice.lines.filter((entry) => entry.id !== line.id) })}>
                            <X className="h-4 w-4 text-destructive" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Button variant="outline" size="sm" onClick={() => patchInvoice({ lines: [...invoice.lines, { id: newId("inv-line"), description: "", unit: "Lumpsum", qty: 1, rate: 0 }] })}>
                <Plus className="mr-1 h-4 w-4" /> Add a line
              </Button>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">VAT</Label>
                  <Select value={String(invoice.vatPct)} onValueChange={(value) => patchInvoice({ vatPct: Number(value) })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="0">No VAT</SelectItem><SelectItem value="16">Add 16% VAT</SelectItem></SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Currency</Label>
                  <Select value={invoice.currency} onValueChange={(value) => patchInvoice({ currency: value })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="KSh">Kenya shillings</SelectItem><SelectItem value="USD">US dollars</SelectItem></SelectContent>
                  </Select>
                </div>
                <Field label="Less amount already paid (balance invoices)" type="number" value={invoice.lessPaid} onChange={(value) => patchInvoice({ lessPaid: Number(value) || 0 })} />
              </div>
              <div className="max-w-md divide-y rounded-md border text-sm">
                <div className="flex justify-between px-3 py-2"><span>Amount before VAT</span><span className="tabular-nums">{money(invTotals.taxableBase, invoice.currency)}</span></div>
                <div className="flex justify-between px-3 py-2"><span>VAT {invoice.vatPct}%</span><span className="tabular-nums">{money(invTotals.vatAmount, invoice.currency)}</span></div>
                <div className="flex justify-between bg-muted/50 px-3 py-2 font-semibold"><span>Total payable</span><span className="tabular-nums">{money(invTotals.totalPayable, invoice.currency)}</span></div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Tax invoice and follow-up</CardTitle></CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="KRA eTIMS invoice number" value={invoice.etimsNumber} onChange={(value) => patchInvoice({ etimsNumber: value })} />
              <Field label="Authorising signature (name)" value={invoice.authorisedBy ?? ""} onChange={(value) => patchInvoice({ authorisedBy: value })} />
              <Field label="Who to call about payment" value={invoice.callPerson ?? ""} onChange={(value) => patchInvoice({ callPerson: value })} />
              <Field label="Their phone" value={invoice.phone ?? ""} onChange={(value) => patchInvoice({ phone: value })} />
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs text-muted-foreground">Follow-up status</Label>
                <Select value={invoice.followUp || "Unpaid"} onValueChange={(value) => patchInvoice({ followUp: value })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Unpaid">Unpaid</SelectItem>
                    <SelectItem value="Promised by end of month">Promised by end of month</SelectItem>
                    <SelectItem value="Part-paid">Part-paid</SelectItem>
                    <SelectItem value="Paid">Paid</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                The tax invoice must still be issued through KRA eTIMS. Record its number here so it prints on the invoice.
              </p>
            </CardContent>
          </Card>
        </div>
        <SaveBar error={invoiceError} onCancel={() => { setInvoiceDraft(null); setInvoiceError(""); }} onSave={saveInvoice} />
      </div>
    );
  };

  const invoiceView = (invoice: Invoice) => {
    const invTotals = computeInvoiceTotals(invoice);
    const quotation = store.quotations.find((entry) => entry.id === invoice.quotationId);
    return (
      <div className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Badge variant={invTotals.balance > 0 ? "destructive" : "default"}>
            {invTotals.balance > 0 ? "Unpaid" : "Paid"}
          </Badge>
          <Badge variant="outline">Total {money(invTotals.totalPayable, invoice.currency)}</Badge>
          <Badge variant="outline">Paid {money(invTotals.paid, invoice.currency)}</Badge>
          <Badge variant="outline" className="border-amber-200 bg-amber-50 text-amber-800">
            Balance {money(invTotals.balance, invoice.currency)}
          </Badge>
          {quotation && <Badge variant="outline">{quotation.ref}</Badge>}
          {invoice.etimsNumber ? (
            <Badge variant="outline">eTIMS {invoice.etimsNumber}</Badge>
          ) : (
            <Badge variant="outline" className="border-amber-200 bg-amber-50 text-amber-800">No eTIMS invoice number recorded</Badge>
          )}
        </div>
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold">{invoice.ref}</h2>
            <p className="text-sm text-muted-foreground">{invoice.invoiceTo} · {invoice.project || "No project entered"}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setViewingInvoiceId(null)}><ArrowLeft className="mr-1 h-4 w-4" /> Back</Button>
            <Button variant="outline" onClick={() => { setInvoiceDraft({ ...invoice }); setViewingInvoiceId(null); }}><Pencil className="mr-1 h-4 w-4" /> Edit</Button>
            {invTotals.balance > 0 && (
              <Button variant="outline" onClick={() => { setPaymentFor(invoice.id); setPaymentDate(todayISO()); setPaymentAmount(""); }}>
                <Receipt className="mr-1 h-4 w-4" /> Record a payment
              </Button>
            )}
            <Button onClick={() => void downloadInvoice(invoice)}><Download className="mr-1 h-4 w-4" /> Download PDF</Button>
            <Button variant="destructive" onClick={() => deleteInvoice(invoice)}><Trash2 className="mr-1 h-4 w-4" /> Delete</Button>
          </div>
        </div>
        {invoice.resultId != null && (
          <Card className="mb-4">
            <CardHeader className="pb-2"><CardTitle className="text-sm">Linked test workflow</CardTitle></CardHeader>
            <CardContent className="flex flex-wrap items-center gap-3 pt-0">
              <Badge variant="outline">{linkedResults.find((r) => r.id === invoice.resultId)?.label || `Result #${invoice.resultId}`}</Badge>
              <span className="text-xs text-muted-foreground">Advances automatically when the invoice is fully paid.</span>
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  try {
                    const res = await advanceWorkflow(invoice.resultId!);
                    toast.success(`Test workflow advanced to ${res.stage}.`);
                  } catch (error) {
                    toast.error(`Could not advance workflow: ${error instanceof Error ? error.message : "unknown error"}`);
                  }
                }}
              >
                Advance workflow
              </Button>
            </CardContent>
          </Card>
        )}
        <Card>
          <CardContent className="overflow-x-auto pt-4">
            <Table className="min-w-[560px]">
              <TableHeader><TableRow><TableHead>Item</TableHead><TableHead>Description</TableHead><TableHead>Qty</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
              <TableBody>
                {invoice.lines.map((line, index) => (
                  <TableRow key={line.id}>
                    <TableCell>{index + 1}</TableCell><TableCell>{line.description}</TableCell><TableCell>{line.qty}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(line.qty * line.rate, invoice.currency)}</TableCell>
                  </TableRow>
                ))}
                <TableRow><TableCell colSpan={3} className="text-right">Total payable</TableCell><TableCell className="text-right font-semibold tabular-nums">{money(invTotals.totalPayable, invoice.currency)}</TableCell></TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        {(invoice.payments ?? []).length > 0 && (
          <Card className="mt-4">
            <CardHeader className="pb-2"><CardTitle className="text-base">Payments recorded</CardTitle></CardHeader>
            <CardContent className="space-y-1 text-sm">
              {invoice.payments.map((payment, index) => (
                <div key={index} className="flex justify-between"><span>{payment.date}</span><span className="tabular-nums">{money(payment.amount, invoice.currency)}</span></div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    );
  };

  const invoicesTab = () => {
    if (invoiceDraft) return invoiceEditor(invoiceDraft);
    if (viewedInvoice) return invoiceView(viewedInvoice);
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Button onClick={() => { setPickQuotationId(acceptedQuotations[0]?.id ?? ""); setPickStage("0"); setNewInvoiceOpen(true); }} disabled={!acceptedQuotations.length}>
              <Plus className="mr-1 h-4 w-4" /> New invoice
            </Button>
            {!acceptedQuotations.length && (
              <span className="text-xs text-muted-foreground">Mark a quotation as accepted first.</span>
            )}
          </div>
          <Badge variant="outline" className="ml-auto">Outstanding {money(outstanding)}</Badge>
        </div>
        {store.invoices.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
              <Receipt className="h-8 w-8 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">No invoices yet. Create one from an accepted quotation.</p>
            </CardContent>
          </Card>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table className="min-w-[760px]">
              <TableHeader>
                <TableRow><TableHead>Invoice</TableHead><TableHead>Client</TableHead><TableHead>Issued</TableHead><TableHead>Follow-up</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">Balance</TableHead><TableHead className="text-right">Action</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {store.invoices.map((invoice) => (
                  <TableRow key={invoice.id} className="cursor-pointer hover:bg-muted/50" onClick={() => { setInvoiceDraft(null); setViewingInvoiceId(invoice.id); }}>
                    <TableCell className="font-medium">{invoice.ref}</TableCell>
                    <TableCell>{invoice.invoiceTo}</TableCell>
                    <TableCell>{invoice.invoiceDate}</TableCell>
                    <TableCell>{invoice.followUp || "Unpaid"}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(computeInvoiceTotals(invoice).totalPayable, invoice.currency)}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{money(invoiceBalance(invoice), invoice.currency)}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-destructive hover:text-destructive" title="Delete invoice" onClick={(e) => { e.stopPropagation(); deleteInvoice(invoice); }}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    );
  };

  const debtTab = () => (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant="destructive" className="text-sm">{money(outstanding)} outstanding</Badge>
        <span className="text-xs text-muted-foreground">{unpaidInvoices.length} unpaid {unpaidInvoices.length === 1 ? "invoice" : "invoices"}</span>
      </div>
      {unpaidInvoices.length === 0 ? (
        <Card><CardContent className="py-16 text-center text-sm text-muted-foreground">Nothing outstanding. Well done.</CardContent></Card>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table className="min-w-[860px]">
            <TableHeader>
              <TableRow>
                <TableHead>Project</TableHead><TableHead>Client</TableHead><TableHead>Who to call</TableHead>
                <TableHead>Invoice</TableHead><TableHead>Days owed</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {unpaidInvoices.map((invoice) => (
                <TableRow key={invoice.id}>
                  <TableCell>
                    <button type="button" className="text-left underline" onClick={() => setViewingInvoiceId(invoice.id)}>
                      {invoice.project || "—"}
                    </button>
                  </TableCell>
                  <TableCell>{invoice.invoiceTo}</TableCell>
                  <TableCell>{invoice.callPerson || "—"} {invoice.phone || ""}</TableCell>
                  <TableCell>{invoice.ref}</TableCell>
                  <TableCell>{daysOwed(invoice)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{money(invoiceBalance(invoice), invoice.currency)}</TableCell>
                  <TableCell>{invoice.followUp || "Unpaid"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );

  const priceListTab = () => (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant="outline">Price list {store.priceList.length}</Badge>
        <Button className="ml-auto" onClick={() => setAddPriceOpen(true)}><Plus className="mr-1 h-4 w-4" /> Add an item</Button>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <Table className="min-w-[720px]">
          <TableHeader><TableRow><TableHead>Group</TableHead><TableHead>Description</TableHead><TableHead>Unit</TableHead><TableHead className="text-right">Rate</TableHead><TableHead className="w-20" /></TableRow></TableHeader>
          <TableBody>
            {store.priceList.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="text-sm text-muted-foreground">{item.group}</TableCell>
                {editingPriceId === item.id ? (
                  <>
                    <TableCell><Input value={priceEdit.description} onChange={(event) => setPriceEdit({ ...priceEdit, description: event.target.value })} /></TableCell>
                    <TableCell><Input value={priceEdit.unit} onChange={(event) => setPriceEdit({ ...priceEdit, unit: event.target.value })} /></TableCell>
                    <TableCell><Input type="number" value={priceEdit.rate} onChange={(event) => setPriceEdit({ ...priceEdit, rate: event.target.value })} /></TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        <Button size="sm" onClick={() => savePriceEdit(item.id)}>Save</Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditingPriceId(null)}>Cancel</Button>
                      </div>
                    </TableCell>
                  </>
                ) : (
                  <>
                    <TableCell>{item.description}</TableCell>
                    <TableCell>{item.unit}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(item.rate)}</TableCell>
                    <TableCell>
                      <Button
                        variant="link"
                        className="text-emerald-700"
                        onClick={() => { setEditingPriceId(item.id); setPriceEdit({ description: item.description, unit: item.unit, rate: String(item.rate) }); }}
                      >
                        Edit
                      </Button>
                    </TableCell>
                  </>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );

  return (
    <main className="min-h-screen bg-background">
      <header className="sticky top-0 z-20 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85">
        <div className="mx-auto flex w-full max-w-[1600px] items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <SidebarTrigger />
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Quotations &amp; invoices</h1>
              <p className="text-sm text-muted-foreground">Prepare quotations, raise invoices and follow up payments</p>
            </div>
          </div>
          {tab === "quotations" && !draft && !viewedQuotation && (
            <Button onClick={() => setNewStep(0)}><Plus className="mr-1 h-4 w-4" /> New quotation</Button>
          )}
          {tab === "invoices" && !invoiceDraft && !viewedInvoice && (
            <Button onClick={() => { setPickQuotationId(acceptedQuotations[0]?.id ?? ""); setPickStage("0"); setNewInvoiceOpen(true); }} disabled={!acceptedQuotations.length}>
              <Plus className="mr-1 h-4 w-4" /> New invoice
            </Button>
          )}
        </div>
      </header>

      <div className="mx-auto w-full max-w-[1600px] px-4 py-6 sm:px-6">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="mb-5 flex w-full flex-wrap justify-start gap-1">
            <TabsTrigger value="quotations">Quotations {store.quotations.length}</TabsTrigger>
            <TabsTrigger value="invoices">Invoices {store.invoices.length}</TabsTrigger>
            <TabsTrigger value="debt">Debt list {unpaidInvoices.length}</TabsTrigger>
            <TabsTrigger value="price">Price list {store.priceList.length}</TabsTrigger>
          </TabsList>
          <TabsContent value="quotations">{quotationTab()}</TabsContent>
          <TabsContent value="invoices">{invoicesTab()}</TabsContent>
          <TabsContent value="debt">{debtTab()}</TabsContent>
          <TabsContent value="price">{priceListTab()}</TabsContent>
        </Tabs>
      </div>

      {/* New quotation: template, then size of the job. */}
      <Dialog open={newStep !== null} onOpenChange={(open) => { if (!open) setNewStep(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{newStep === 0 ? "New quotation" : "Size of the job"}</DialogTitle>
            <DialogDescription>
              {newStep === 0 ? "Start from a template. You can change every line afterwards." : "We fill the quantities for you from these numbers."}
            </DialogDescription>
          </DialogHeader>
          {newStep === 0 ? (
            <div className="space-y-2">
              <Label className="text-xs text-muted-foreground">Start from</Label>
              <Select value={template} onValueChange={(value) => setTemplate(value as QuotationTemplateId)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TEMPLATES.map((entry) => <SelectItem key={entry.id} value={entry.id}>{entry.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Number of boreholes" type="number" value={job.boreholes} onChange={(value) => setJob({ ...job, boreholes: value })} />
              <Field label="Depth of each borehole m" type="number" value={job.depth} onChange={(value) => setJob({ ...job, depth: value })} />
              <Field label="Laboratory tests per borehole (of each test)" type="number" value={job.tests} onChange={(value) => setJob({ ...job, tests: value })} />
            </div>
          )}
          <DialogFooter>
            {newStep === 1 && <Button variant="outline" onClick={() => setNewStep(0)}>Back</Button>}
            <Button variant="outline" onClick={() => setNewStep(null)}>Cancel</Button>
            {newStep === 0 ? (
              <Button onClick={() => setNewStep(1)}>Continue</Button>
            ) : (
              <Button onClick={startFromTemplate}>Continue</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* New invoice: accepted quotation + stage or custom percentage. */}
      <Dialog open={newInvoiceOpen} onOpenChange={setNewInvoiceOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New invoice</DialogTitle>
            <DialogDescription>Choose the quotation and the payment to invoice. The reference is set automatically.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Quotation this invoice is for</Label>
              <Select value={pickQuotationId} onValueChange={(value) => { setPickQuotationId(value); setPickStage("0"); }}>
                <SelectTrigger><SelectValue placeholder="Choose an accepted quotation" /></SelectTrigger>
                <SelectContent>
                  {acceptedQuotations.map((quotation) => (
                    <SelectItem key={quotation.id} value={quotation.id}>
                      {quotation.ref}: {quotation.client} · {quotation.project}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!acceptedQuotations.length && (
                <p className="text-xs text-muted-foreground">No accepted quotations yet — accept one first.</p>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">Payment stage to invoice</Label>
                <Select value={pickStage} onValueChange={setPickStage}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(acceptedQuotations.find((quotation) => quotation.id === pickQuotationId)?.paymentStages ?? []).map((stage, index) => (
                      <SelectItem key={index} value={String(index)}>{stage.pct}% — {stage.description}</SelectItem>
                    ))}
                    <SelectItem value="custom">A different percentage</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {pickStage === "custom" && (
                <Field label="Percentage to invoice" type="number" value={customPct} onChange={setCustomPct} />
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewInvoiceOpen(false)}>Cancel</Button>
            <Button onClick={startInvoice} disabled={!pickQuotationId}>Continue</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Record a payment on a saved invoice. */}
      <Dialog open={paymentFor !== null} onOpenChange={(open) => { if (!open) setPaymentFor(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record a payment</DialogTitle>
            <DialogDescription>Add the amount received for {store.invoices.find((invoice) => invoice.id === paymentFor)?.ref ?? "this invoice"}.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Date" type="date" value={paymentDate} onChange={setPaymentDate} />
            <Field label="Amount received" type="number" value={paymentAmount} onChange={setPaymentAmount} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPaymentFor(null)}>Cancel</Button>
            <Button onClick={recordPayment}>Record payment</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add a new price list item. */}
      <Dialog open={addPriceOpen} onOpenChange={setAddPriceOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add an item</DialogTitle><DialogDescription>Sample rates can be edited later in the table.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Group</Label>
              <Select value={newPrice.group} onValueChange={(value) => setNewPrice({ ...newPrice, group: value })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["Field works", "Laboratory: rock", "Laboratory: soil", "NDT (per test location)", "From quotations"].map((group) => (
                    <SelectItem key={group} value={group}>{group}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Field label="Description" value={newPrice.description} onChange={(value) => setNewPrice({ ...newPrice, description: value })} />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Unit" value={newPrice.unit} onChange={(value) => setNewPrice({ ...newPrice, unit: value })} />
              <Field label="Rate" type="number" value={newPrice.rate} onChange={(value) => setNewPrice({ ...newPrice, rate: value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddPriceOpen(false)}>Cancel</Button>
            <Button onClick={addPriceItem}>Add item</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
};

export default Quotations;
