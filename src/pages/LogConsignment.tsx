import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { listReceptionConsignments, listReceptionFieldDefinitions, listReceptionPhotos, readRecord, saveReceptionConsignment } from "@/lib/api";
import { subscribeReceptionLoad } from "@/lib/receptionEvents";
import {
  RECEPTION_TEST_CODES,
  SAMPLE_TYPE_CONTAINERS,
  intakeTestWarning,
  cleanReceivedMaterials,
  consignmentIsOnHold,
  cubeDueDates,
  deriveReceivedMaterials,
  emptyReceptionConsignment,
  emptyReceptionSample,
  isSampleOnHold,
  nextLabId,
  nextRcNo,
  RECEIVED_MATERIALS,
  receptionSummary,
  sampleTypeTag,
  type ReceptionCondition,
  type ReceptionConsignmentInput,
  type ReceptionFieldDefinition,
  type ReceptionSampleInput,
} from "@/lib/reception";
import { generateReceptionAckPDF } from "@/lib/receptionAckPdfGenerator";
import { useSession } from "@/context/SessionContext";
import { CustomFieldsEditor } from "@/components/reception/CustomFieldsEditor";
import { ConsignmentPhotos } from "@/components/reception/ConsignmentPhotos";
import { toast } from "sonner";
import { AlertTriangle, Check, Loader2, Plus, Trash2 } from "lucide-react";

const CONDITIONS: ReceptionCondition[] = ["Intact", "Disturbed", "Seal broken", "Too little"];

const SAMPLE_TYPES = Object.keys(SAMPLE_TYPE_CONTAINERS);

/** Test-code legend shown under the requested-tests matrix. */
const TEST_CODE_LABELS: Record<string, string> = {
  MC: "Moisture content",
  PSD: "Particle size (sieve)",
  HYD: "Hydrometer",
  ATT: "Liquid & plastic limits",
  CMP: "Compaction",
  CBR: "CBR",
  UU: "UU triaxial",
  CON: "Oedometer consolidation",
  CHEM: "Sulfate, chloride, pH",
  CCS: "Concrete Cube Compressive Strength",
};

const STORAGE_OPTIONS = [
  "Auto by type · U100 → cold room, bulk → racks",
  "Cold room (U100)",
  "Curing tank (cubes)",
  "Bulk racks",
  "Ambient store",
];

const METHOD_SETS = ["BS 1377-2:2022", "BS 1377-1:2016", "BS EN 12390-3:2019"];

const TRANSPORT_CHECKS = [
  ["coolBox", "Cool box used for U100s"],
  ["tubesUpright", "Tubes upright & padded"],
  ["fieldLog", "Field log sheet attached"],
] as const;

/** Field-level validation for the wizard. Returns a list of human messages. */
const validateConsignment = (draft: ReceptionConsignmentInput): string[] => {
  const errors: string[] = [];
  if (!cleanReceivedMaterials(draft.receivedMaterials).length) errors.push("Select at least one material received.");
  if (!draft.client.trim()) errors.push("Client is required.");
  if (!draft.project.trim()) errors.push("Project is required.");
  if (!draft.jobNo.trim()) errors.push("Job / project is required.");
  if (!draft.deliveredBy.trim()) errors.push("Delivered by is required.");
  if (!draft.receivedBy.trim()) errors.push("Received by is required.");
  if (draft.samples.length === 0) errors.push("Add at least one sample.");
  draft.samples.forEach((sample, index) => {
    if (!sample.labId.trim()) errors.push(`Sample ${index + 1} needs a Lab ID.`);
    if (!sample.clientMark.trim()) errors.push(`Sample ${index + 1} needs a client mark.`);
    if (sample.tests.length === 0) errors.push(`Sample ${index + 1} needs at least one test.`);
  });
  return errors;
};

const validateStep = (step: number, draft: ReceptionConsignmentInput): string[] => {
  if (step === 1) {
    return cleanReceivedMaterials(draft.receivedMaterials).length ? [] : ["Select at least one material received."];
  }

  if (step === 2) {
    const errors: string[] = [];
    if (!draft.client.trim()) errors.push("Client is required.");
    if (!draft.project.trim()) errors.push("Project is required.");
    if (!draft.jobNo.trim()) errors.push("Job / project is required.");
    if (!draft.deliveredBy.trim()) errors.push("Delivered by is required.");
    return errors;
  }

  if (step === 3) {
    const errors: string[] = [];
    if (draft.samples.length === 0) errors.push("Add at least one sample.");
    draft.samples.forEach((sample, index) => {
      if (!sample.labId.trim()) errors.push(`Sample ${index + 1} needs a Lab ID.`);
      if (!sample.clientMark.trim()) errors.push(`Sample ${index + 1} needs a client mark.`);
    });
    return errors;
  }

  return [];
};

/**
 * Older saved consignments predate step 1, so their material chips are absent.
 * Infer them from sample types / requested tests rather than asking again; a
 * genuine no-evidence case still leaves step 1 active.
 */
const prepareExistingConsignment = (draft: ReceptionConsignmentInput): ReceptionConsignmentInput => {
  const prepared: ReceptionConsignmentInput = {
    ...draft,
    jobNo: draft.jobNo ?? "",
    client: draft.client ?? "",
    project: draft.project ?? "",
    clientRef: draft.clientRef ?? "",
    deliveredBy: draft.deliveredBy ?? "",
    receivedAt: draft.receivedAt ?? "",
    methodSet: draft.methodSet ?? METHOD_SETS[0],
    receivedBy: draft.receivedBy ?? "",
    storagePlan: draft.storagePlan ?? "Auto by type",
    samples: (draft.samples ?? []).map((sample) => ({
      ...sample,
      labId: sample.labId ?? "",
      clientMark: sample.clientMark ?? "",
      location: sample.location ?? "",
      depthLabel: sample.depthLabel ?? "",
      sampleType: sample.sampleType ?? "",
      container: sample.container ?? "",
      condition: sample.condition ?? "Intact",
      tests: Array.isArray(sample.tests) ? sample.tests : [],
    })),
    transportChecks: draft.transportChecks ?? {},
  };
  const saved = cleanReceivedMaterials(draft.receivedMaterials);
  return {
    ...prepared,
    receivedMaterials: saved.length ? saved : deriveReceivedMaterials(prepared),
  };
};

const sanitizeReceivedAt = (value: string | null | undefined): string => {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec((value ?? "").trim());
  if (dateMatch) {
    const [, year, month, day, hour = "00", minute = "00"] = dateMatch;
    const date = new Date(Number(year), Number(month) - 1, Number(day));
    if (
      date.getFullYear() === Number(year) &&
      date.getMonth() === Number(month) - 1 &&
      date.getDate() === Number(day) &&
      Number(hour) < 24 && Number(minute) < 60
    ) {
      return `${year}-${month}-${day}T${hour}:${minute}`;
    }
  }
  const now = new Date();
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
};

const completeAutoGeneratedFields = (draft: ReceptionConsignmentInput): ReceptionConsignmentInput => {
  const jobNo = draft.jobNo.trim() || draft.rcNo.replace(/^RC-/, "");
  const labIds = draft.samples.map((sample) => sample.labId.trim()).filter(Boolean);
  const samples = draft.samples.map((sample) => {
    if (sample.labId.trim()) return sample;
    const labId = nextLabId(jobNo, labIds);
    labIds.push(labId);
    return { ...sample, labId };
  });
  return {
    ...draft,
    jobNo,
    clientRef: draft.clientRef.trim() || `CR-${jobNo}`,
    reportNo: draft.reportNo?.trim() || `RPT-${draft.rcNo}-${Date.now().toString(36).toUpperCase()}`,
    receivedAt: sanitizeReceivedAt(draft.receivedAt),
    samples,
  };
};

const LogConsignment = () => {
  const navigate = useNavigate();
  const { rcNo } = useParams();
  const { user } = useSession();
  const [draft, setDraft] = useState<ReceptionConsignmentInput>(() => emptyReceptionConsignment("RC-26-0001"));
  const [loaded, setLoaded] = useState(false);
  const [isPreparingGeneratedFields, setIsPreparingGeneratedFields] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [isPrinting, setIsPrinting] = useState(false);
  const [currentStep, setCurrentStep] = useState(1);
  const [newSampleTag, setNewSampleTag] = useState("");
  const [isAddingSampleTag, setIsAddingSampleTag] = useState(false);
  const [hasAttemptedReceive, setHasAttemptedReceive] = useState(false);
  const [validatedStep, setValidatedStep] = useState<number | null>(null);
  const [fieldDefs, setFieldDefs] = useState<ReceptionFieldDefinition[]>([]);
  const [defsLoaded, setDefsLoaded] = useState(false);

  // Load the consignment being edited, or seed a brand new draft with the next
  // consignment number and the first Lab ID of the job.
  useEffect(() => subscribeReceptionLoad((event) => {
    setLoadError(event.message);
  }), []);

  useEffect(() => {
    let active = true;
    setLoaded(false);
    setIsPreparingGeneratedFields(true);
    Promise.all([listReceptionConsignments(), listReceptionFieldDefinitions()])
      .then(async ([rows, defs]) => {
        if (!active) return;
        setFieldDefs(defs);
        setDefsLoaded(true);
        if (rcNo && rcNo !== "new") {
          const match = rows.find((r) => r.rcNo === decodeURIComponent(rcNo));
          const projectId = match?.projectId ?? match?.projectIds?.[0];
          if (match && (match.processedAt || projectId || match.status === "processed")) {
            if (projectId) {
              // A consignment can outlive its project (e.g. the project was deleted).
              // Verify the link before redirecting, otherwise the user lands on
              // "Record not found" with no way back into the consignment.
              try {
                await readRecord("projects", projectId);
                if (active) navigate(`/projects/${projectId}`, { replace: true });
              } catch {
                if (!active) return;
                toast.error("The linked project no longer exists. This consignment has been reopened for re-processing.");
                const reopened = completeAutoGeneratedFields(prepareExistingConsignment({
                  ...match,
                  status: "logged",
                  projectId: undefined,
                  projectIds: [],
                  processedAt: undefined,
                  processedProjects: [],
                }));
                setDraft(reopened);
                setCurrentStep(1);
              }
            } else {
              toast.info("This consignment has already been processed");
              navigate("/reception", { replace: true });
            }
            return;
          }
          if (match) {
            const prepared = completeAutoGeneratedFields(prepareExistingConsignment(match));
            setDraft(prepared);
            setCurrentStep(1);
          }
        } else {
          const fresh = emptyReceptionConsignment(nextRcNo(rows.map((r) => r.rcNo)));
          const referenceNumber = fresh.rcNo.replace(/^RC-/, "");
          const jobNo = referenceNumber;
          setDraft(completeAutoGeneratedFields({
            ...fresh,
            jobNo,
            clientRef: `CR-${referenceNumber}`,
            // The signed-in technician is the default receiver; they can type over it.
            receivedBy: user?.name || "",
            samples: [emptyReceptionSample(nextLabId(jobNo, []))],
          }));
        }
      })
      .catch((error) => {
        if (active) {
          setLoadError(error instanceof Error ? error.message : 'Couldn\'t reach the reception service. Check your connection and try again.');
          setDefsLoaded(true);
        }
      })
      .finally(() => {
        if (active) {
          setLoaded(true);
          setIsPreparingGeneratedFields(false);
        }
      });
    return () => {
      active = false;
    };
  }, [rcNo, retryTick, user?.name, navigate]);

  const summary = useMemo(() => receptionSummary(draft.samples), [draft.samples]);
  const sampleTypes = Array.from(new Set([
    ...SAMPLE_TYPES,
    ...(draft.receivedMaterials ?? []),
    ...(draft.sampleTypeTags ?? []),
    ...draft.samples.map((sample) => sample.sampleType).filter(Boolean),
  ]));
  const cubeSchedule = draft.cubeCastDate ? cubeDueDates(draft.cubeCastDate) : null;
  const errors = hasAttemptedReceive
    ? validateConsignment(draft)
    : validatedStep === currentStep
      ? validateStep(currentStep, draft)
      : [];

  const patchDraft = (patch: Partial<ReceptionConsignmentInput>) =>
    setDraft((prev) => ({ ...prev, ...patch }));

  const addSampleTag = () => {
    const tag = newSampleTag.trim();
    if (!tag || [...RECEIVED_MATERIALS, ...SAMPLE_TYPES, ...(draft.sampleTypeTags ?? [])].some((existing) => existing.toLowerCase() === tag.toLowerCase())) return;
    patchDraft({
      sampleTypeTags: [...(draft.sampleTypeTags ?? []), tag],
      receivedMaterials: [...(draft.receivedMaterials ?? []), tag],
    });
    setNewSampleTag("");
    setIsAddingSampleTag(false);
  };

  const toggleReceivedMaterial = (material: string) =>
    setDraft((prev) => {
      const selected = cleanReceivedMaterials(prev.receivedMaterials);
      return {
        ...prev,
        receivedMaterials: selected.includes(material)
          ? selected.filter((item) => item !== material)
          : [...selected, material],
      };
    });

  const patchSample = (index: number, patch: Partial<ReceptionSampleInput>) =>
    setDraft((prev) => ({
      ...prev,
      samples: prev.samples.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    }));

  /** Adds a sample carrying the next sequential Lab ID for the job. */
  const addSample = () =>
    setDraft((prev) => {
      const jobNo = prev.jobNo || "JOB";
      const labId = nextLabId(jobNo, prev.samples.map((s) => s.labId));
      return { ...prev, samples: [...prev.samples, emptyReceptionSample(labId)] };
    });

  const removeSample = (index: number) =>
    setDraft((prev) => ({ ...prev, samples: prev.samples.filter((_, i) => i !== index) }));

  /** Toggles one test code on a sample. */
  const toggleTest = (index: number, code: string) =>
    setDraft((prev) => ({
      ...prev,
      samples: prev.samples.map((s, i) => {
        if (i !== index) return s;
        const has = s.tests.includes(code);
        return { ...s, tests: has ? s.tests.filter((t) => t !== code) : [...s.tests, code] };
      }),
    }));

  const toggleTransportCheck = (key: "coolBox" | "tubesUpright" | "fieldLog") =>
    setDraft((prev) => ({
      ...prev,
      transportChecks: {
        ...(prev.transportChecks ?? {}),
        [key]: !(prev.transportChecks?.[key] ?? false),
      },
    }));

  /** Persists the consignment and returns the stored copy. */
  const persist = async (
    status: ReceptionConsignmentInput["status"],
  ): Promise<ReceptionConsignmentInput> => {
    const toStore = completeAutoGeneratedFields({
      ...draft,
      status,
      receivedBy: draft.receivedBy || user?.name || "",
    });
    await saveReceptionConsignment(toStore);
    setDraft(toStore);
    return toStore;
  };

  const handleSaveDraft = async () => {
    if (draft.samples.length === 0) {
      toast.error("Add at least one sample before saving the draft.");
      return;
    }
    setIsSaving(true);
    try {
      await persist("draft");
      toast.success("Saved · stored on this device until it syncs with the lab server");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't save the draft";
      setLoadError(message);
      toast.error(message);
    } finally {
      setIsSaving(false);
    }
  };

  /** Prints the sample receipt acknowledgement for the given consignment. */
  const handlePrint = async (consignment: ReceptionConsignmentInput) => {
    setIsPrinting(true);
    try {
      await generateReceptionAckPDF({ ...consignment, skipDownload: false });
    } catch (error) {
      console.error("[Reception] Acknowledgement PDF failed:", error);
      toast.error("Couldn't print the acknowledgement");
    } finally {
      setIsPrinting(false);
    }
  };

  const handleReceive = async () => {
    // Default the receiver to the signed-in technician before validating, so a
    // first-time user does not have to retype their own name to receive.
    const prepared: ReceptionConsignmentInput = {
      ...draft,
      receivedBy: draft.receivedBy || user?.name || "",
      // Auto-generate report number if not provided
      reportNo: draft.reportNo || `RPT-${draft.rcNo}-${Date.now().toString(36).toUpperCase()}`,
    };
    const found = validateConsignment(prepared);
    setDraft(prepared);
    setHasAttemptedReceive(true);
    if (found.length > 0) {
      toast.error(found[0]);
      const missingSample = prepared.samples.length === 0 || prepared.samples.some(
        (sample) => !sample.labId.trim() || !sample.clientMark.trim(),
      );
      const missingConsignment = !prepared.client.trim() || !prepared.project.trim() || !prepared.jobNo.trim() || !prepared.deliveredBy.trim();
      setCurrentStep(
        !cleanReceivedMaterials(prepared.receivedMaterials).length ? 1 : missingConsignment ? 2 : missingSample ? 3 : 4,
      );
      requestAnimationFrame(() => {
        Array.from(document.querySelectorAll<HTMLElement>('[aria-invalid="true"]'))
          .find((element) => !element.closest("[hidden]"))
          ?.focus();
      });
      return;
    }
    const testWarning = intakeTestWarning(prepared);
    if (testWarning) toast.warning(testWarning);
    setIsSaving(true);
    try {
      setDraft(prepared);
      // When receiving, always determine status from samples — never preserve
      // the draft status.
      const toStore: ReceptionConsignmentInput = {
        ...prepared,
        status: consignmentIsOnHold(prepared) ? "on-hold" : "logged",
      };
      await saveReceptionConsignment(toStore);
      setDraft(toStore);
      toast.success(
        toStore.status === "on-hold"
          ? `Received · ${summary.onHold} on hold · acknowledgement printing`
          : "Received · acknowledgement printing",
      );
      await handlePrint(toStore);
      navigate("/reception");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't save the consignment";
      setLoadError(message);
      toast.error(message);
    } finally {
      setIsSaving(false);
    }
  };

  const heldSamples = draft.samples.filter((s) => isSampleOnHold(s.condition));
  const missingMaterialSelection = errors.includes("Select at least one material received.") && !cleanReceivedMaterials(draft.receivedMaterials).length;

  const goToStep = (targetStep: number) => {
    if (targetStep === currentStep) return;

    if (targetStep > currentStep) {
      for (let step = currentStep; step < targetStep; step += 1) {
        const stepErrors = validateStep(step, draft);
        if (stepErrors.length > 0) {
          setValidatedStep(step);
          setCurrentStep(step);
          requestAnimationFrame(() => {
            Array.from(document.querySelectorAll<HTMLElement>('[aria-invalid="true"]'))
              .find((element) => !element.closest("[hidden]"))
              ?.focus();
          });
          return;
        }
      }
    }

    setValidatedStep(null);
    setCurrentStep(targetStep);
  };

  return (
    <div className="min-h-screen bg-muted/30">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-white px-6 py-2 text-xs text-muted-foreground">
            <span><span className="font-medium text-foreground">Consignment</span> {draft.rcNo}</span>
            <span><span className="font-medium text-foreground">Job</span> {draft.jobNo || "—"}</span>
            <span><span className="font-medium text-foreground">Client ref.</span> {draft.clientRef || "—"}</span>
            <span><span className="font-medium text-foreground">Report No.</span> {draft.reportNo || "—"}</span>
            <span><span className="font-medium text-foreground">Date Received</span> {draft.receivedAt ? draft.receivedAt.slice(0, 10).replace("T", " ") : "—"}</span>
            <span><span className="font-medium text-foreground">Received</span> {draft.receivedAt.replace("T", " ") || "—"}</span>
            <span><span className="font-medium text-foreground">Lab IDs</span> {draft.samples.map((sample) => sample.labId).filter(Boolean).join(", ") || "—"}</span>
            <span><span className="font-medium text-foreground">Tests</span> {summary.tests} selected</span>
          </div>

          <ol className="flex flex-wrap items-center gap-2 border-b bg-white px-6 py-3 text-sm">
            {["Received materials", "Client, project", "Sample details & due dates", "Which tests to be conducted"].map((label, index) => {
              const step = index + 1;
              const complete = step < currentStep || (step === 4 && summary.tests > 0);
              return (
                <li key={label} className="flex items-center gap-2">
                  {index > 0 && <span className="h-px w-6 bg-border" />}
                  <button
                    type="button"
                    onClick={() => goToStep(step)}
                    aria-current={currentStep === step ? "step" : undefined}
                    className="flex items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${
                        complete ? "bg-[#0f6b5c] text-white" : currentStep === step ? "border-2 border-[#0f6b5c] text-[#0f6b5c]" : "border border-border text-muted-foreground"
                      }`}
                    >
                      {complete ? <Check className="h-3.5 w-3.5" /> : step}
                    </span>
                    <span className={currentStep === step || complete ? "font-medium" : "text-muted-foreground"}>{label}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          {loadError && (
            <div role="alert" className="flex items-start gap-3 border-b bg-amber-50/80 px-4 py-2 text-xs text-amber-800 backdrop-blur">
              <span className="mt-0.5" aria-hidden="true">⚠</span>
              <div className="flex-1">
                <span className="font-medium">Something went wrong.</span>
                <span className="ml-1">{loadError}</span>
              </div>
              <button type="button" className="rounded-md border border-amber-300/60 bg-white/60 px-2 py-1 text-[11px] font-medium hover:bg-white" onClick={() => {
                setLoadError(null);
                setRetryTick((n) => n + 1);
              }}>Retry</button>
            </div>
          )}

          {errors.length > 0 && (
            <ul role="alert" className="mx-4 space-y-1 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive sm:mx-6">
              {errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          )}

          <main className={`grid gap-4 px-4 py-4 sm:px-6 sm:py-5 ${currentStep === 4 ? "xl:grid-cols-[minmax(0,1fr)_320px]" : "grid-cols-1"}`}>
            <div className="space-y-5">
              <Card hidden={currentStep !== 2}>
                <CardHeader>
                  <CardTitle className="text-sm">2 · Client and project</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-4">
                  <div className="grid w-full gap-4 rounded-md border bg-muted/20 p-3 sm:grid-cols-2" aria-busy={isPreparingGeneratedFields}>
                    {isPreparingGeneratedFields ? (
                      <div className="col-span-full flex items-center gap-2 text-sm text-muted-foreground" role="status">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Preparing report number and received date…
                      </div>
                    ) : (
                      <>
                        <div className="space-y-1.5">
                          <Label htmlFor="lc-report-no">Report No.</Label>
                          <Input id="lc-report-no" value={draft.reportNo ?? ""} readOnly className="bg-muted" />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="lc-date-received">Date Received</Label>
                          <Input id="lc-date-received" value={draft.receivedAt.slice(0, 10)} readOnly className="bg-muted" />
                        </div>
                      </>
                    )}
                  </div>
                  <div className="space-y-1.5 w-full lg:w-1/3">
                    <Label htmlFor="lc-client">Client</Label>
                    <Input
                      id="lc-client"
                      value={draft.client}
                      onChange={(e) => patchDraft({ client: e.target.value })}
                      placeholder="Kenya Railways"
                      aria-invalid={errors.length > 0 && !draft.client.trim()}
                      className={errors.length > 0 && !draft.client.trim() ? "border-destructive ring-1 ring-destructive" : undefined}
                    />
                  </div>
                  <div className="space-y-1.5 w-full lg:w-1/3">
                    <Label htmlFor="lc-project">Project</Label>
                    <Input
                      id="lc-project"
                      value={draft.project}
                      onChange={(e) => patchDraft({ project: e.target.value })}
                      placeholder="KUMIP Line 1"
                      aria-invalid={errors.length > 0 && !draft.project.trim()}
                      className={errors.length > 0 && !draft.project.trim() ? "border-destructive ring-1 ring-destructive" : undefined}
                    />
                  </div>
                  <div className="space-y-1.5 w-full lg:w-1/3">
                    <Label htmlFor="lc-delivered">Delivered by</Label>
                    <Input
                      id="lc-delivered"
                      value={draft.deliveredBy}
                      onChange={(e) => patchDraft({ deliveredBy: e.target.value })}
                      placeholder="Joel Wairua (CMTC field team)"
                      aria-invalid={errors.length > 0 && !draft.deliveredBy.trim()}
                      className={errors.length > 0 && !draft.deliveredBy.trim() ? "border-destructive ring-1 ring-destructive" : undefined}
                    />
                  </div>
                  <div className="w-full space-y-1.5">
                    <Label>Transport check</Label>
                    <div className="flex flex-wrap gap-5 pt-1">
                      {TRANSPORT_CHECKS.map(([key, label]) => (
                        <label key={key} className="flex items-center gap-2 text-sm">
                          <Checkbox
                            checked={draft.transportChecks?.[key] ?? false}
                            onCheckedChange={() => toggleTransportCheck(key)}
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                    {defsLoaded && (
                      <CustomFieldsEditor
                        area="transport"
                        fields={draft.transportCustomFields ?? []}
                        definitions={fieldDefs}
                        onChange={(next) => patchDraft({ transportCustomFields: next })}
                      />
                    )}
                  </div>

                  <div className="w-full">
                    <ConsignmentPhotos
                      rcNo={draft.rcNo}
                      photos={draft.photos ?? []}
                      onChange={(next) => patchDraft({ photos: next })}
                      disabled={!draft.rcNo}
                    />
                  </div>
                </CardContent>
              </Card>
              <Card hidden={currentStep !== 1}>
                <CardHeader>
                  <CardTitle className="text-sm">1 · What are we receiving?</CardTitle>
                  <p className="text-xs text-muted-foreground">Select all materials received.</p>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-2 sm:grid-cols-2">
                    {[...RECEIVED_MATERIALS, ...(draft.sampleTypeTags ?? [])].map((material) => {
                      const selected = (draft.receivedMaterials ?? []).includes(material);
                      return (
                        <button
                          key={material}
                          type="button"
                          aria-pressed={selected}
                          aria-invalid={missingMaterialSelection}
                          onClick={() => toggleReceivedMaterial(material)}
                          className={`flex min-h-12 items-center justify-between rounded-md border px-4 py-3 text-left text-sm transition-colors ${
                            selected ? "border-[#0f6b5c] bg-[#0f6b5c]/5 font-medium text-[#0f6b5c]" : missingMaterialSelection ? "border-destructive bg-destructive/5" : "border-border bg-background hover:border-[#0f6b5c]"
                          }`}
                        >
                          {material}
                          {selected && <Check className="h-4 w-4" />}
                        </button>
                      );
                    })}
                  </div>
                  {isAddingSampleTag ? (
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input
                        value={newSampleTag}
                        onChange={(event) => setNewSampleTag(event.target.value)}
                        placeholder="Custom item name"
                        aria-label="Custom sample tag"
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            addSampleTag();
                          }
                        }}
                      />
                      <Button type="button" onClick={addSampleTag} className="w-full sm:w-auto">Add item</Button>
                      <Button type="button" variant="ghost" onClick={() => { setIsAddingSampleTag(false); setNewSampleTag(""); }}>
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button type="button" variant="outline" onClick={() => setIsAddingSampleTag(true)}>
                      <Plus className="mr-1 h-4 w-4" /> Add custom item
                    </Button>
                  )}
                </CardContent>
              </Card>
              <Card hidden={currentStep !== 3}>
                <CardHeader className="flex-row items-center justify-between space-y-0">
                  <CardTitle className="text-sm">3 · Sample details and due dates</CardTitle>
                  <Button
                    variant="outline"
                    size="sm"
                    className={`gap-1.5 w-full sm:w-auto ${errors.length > 0 && draft.samples.length === 0 ? "border-destructive text-destructive" : ""}`}
                    onClick={addSample}
                    aria-invalid={errors.length > 0 && draft.samples.length === 0}
                  >
                    <Plus className="h-4 w-4" /> Add sample
                  </Button>
                </CardHeader>
                <CardContent className="overflow-x-auto p-0">
                  <div className="grid gap-3 border-b bg-muted/20 p-3 sm:grid-cols-[minmax(0,240px)_1fr] sm:items-end">
                    <div className="space-y-1.5">
                      <Label htmlFor="lc-castdate">Cubes cast on</Label>
                      <Input
                        id="lc-castdate"
                        type="date"
                        value={draft.cubeCastDate ?? ""}
                        onChange={(event) => patchDraft({ cubeCastDate: event.target.value })}
                      />
                    </div>
                    {cubeSchedule && (
                      <p className="text-xs text-muted-foreground">
                        Cube breaks due: 7-day {cubeSchedule.sevenDay ?? "—"} · 28-day {cubeSchedule.twentyEightDay ?? "—"}
                      </p>
                    )}
                  </div>
                  <table className="w-full min-w-[900px] text-sm">
                    <thead>
                      <tr className="border-b bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                        <th className="px-3 py-2 font-medium">Client mark</th>
                        <th className="px-3 py-2 font-medium">Location · depth (m)</th>
                        <th className="px-3 py-2 font-medium">Type · container</th>
                        <th className="px-3 py-2 font-medium">Due date</th>
                        <th className="px-3 py-2 font-medium">Condition</th>
                        <th className="px-3 py-2 font-medium">Fields</th>
                        <th className="px-3 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {draft.samples.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-3 py-8 text-center text-sm text-muted-foreground">
                            No samples yet — use “Add sample”.
                          </td>
                        </tr>
                      )}



                      {draft.samples.map((sample, index) => (
                        <tr
                          key={index}
                          className={`border-b align-top ${isSampleOnHold(sample.condition) ? "bg-amber-50/70" : ""}`}
                        >
                          <td className="px-3 py-3">
                            <Input
                              value={sample.clientMark}
                              onChange={(e) => patchSample(index, { clientMark: e.target.value })}
                              className={`h-8 w-28 text-xs ${errors.length > 0 && !sample.clientMark.trim() ? "border-destructive ring-1 ring-destructive" : ""}`}
                              placeholder="BH07-D1"
                              aria-invalid={errors.length > 0 && !sample.clientMark.trim()}
                            />
                          </td>
                          <td className="px-3 py-3">
                            <Input
                              value={sample.location}
                              onChange={(e) => patchSample(index, { location: e.target.value })}
                              className="h-8 w-24 text-xs"
                              placeholder="BH07"
                            />
                            <Input
                              value={sample.depthLabel}
                              onChange={(e) => patchSample(index, { depthLabel: e.target.value })}
                              className="mt-1 h-8 w-28 text-xs"
                              placeholder="0.50–1.00"
                            />
                          </td>
                          <td className="px-3 py-3">
                            <Select
                              value={sample.sampleType}
                              onValueChange={(value) =>
                                patchSample(index, {
                                  sampleType: value,
                                  container: SAMPLE_TYPE_CONTAINERS[value] ?? sample.container,
                                })
                              }
                            >
                              <SelectTrigger className="h-8 w-full sm:w-48 text-xs">
                                <SelectValue placeholder="Sample type" />
                              </SelectTrigger>
                              <SelectContent>
                                {sampleTypes.map((type) => (
                                  <SelectItem key={type} value={type} className="text-xs">
                                    {type}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              {sample.container || SAMPLE_TYPE_CONTAINERS[sample.sampleType] || "—"}
                            </p>
                          </td>
                          <td className="px-3 py-3">
                            {sampleTypeTag(sample.sampleType) === "Cube" ? (
                              <span className="whitespace-nowrap text-xs text-muted-foreground">
                                7d {cubeSchedule?.sevenDay ?? "Set cast date"}
                                <br />
                                28d {cubeSchedule?.twentyEightDay ?? "Set cast date"}
                              </span>
                            ) : (
                              <Input
                                type="date"
                                aria-label={`Due date for ${sample.labId}`}
                                value={sample.dueDate ?? ""}
                                onChange={(event) => patchSample(index, { dueDate: event.target.value })}
                                className="h-8 w-36 text-xs"
                              />
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex flex-wrap gap-1.5">
                              {CONDITIONS.map((condition) => {
                                const active = sample.condition === condition;
                                const held = isSampleOnHold(condition);
                                return (
                                  <button
                                    key={condition}
                                    type="button"
                                    onClick={() => patchSample(index, { condition })}
                                    className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                      active
                                        ? held
                                          ? "border-amber-700 bg-amber-700 text-white"
                                          : "border-foreground bg-foreground text-background"
                                        : "border-border bg-background text-muted-foreground hover:bg-muted"
                                    }`}
                                  >
                                    {condition}
                                  </button>
                                );
                              })}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <div className="space-y-1">
                              {defsLoaded && (
                                <CustomFieldsEditor
                                  area="sample"
                                  fields={sample.customFields ?? []}
                                  definitions={fieldDefs}
                                  onChange={(next) => patchSample(index, { customFields: next })}
                                />
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-destructive"
                              onClick={() => removeSample(index)}
                              aria-label={`Remove sample ${sample.labId || index + 1}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>

              <Card hidden={currentStep !== 4}>
                <CardHeader className="flex-row items-center justify-between space-y-0">
                  <CardTitle className="text-sm">4 · Which tests to be conducted</CardTitle>
                  <div className="flex items-center gap-2">
                    <Label htmlFor="lc-methodset" className="text-xs text-muted-foreground">
                      Method set
                    </Label>
                    <Select value={draft.methodSet} onValueChange={(value) => patchDraft({ methodSet: value })}>
                      <SelectTrigger id="lc-methodset" className="h-9 w-48 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {METHOD_SETS.map((set) => (
                          <SelectItem key={set} value={set} className="text-xs">
                            {set}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </CardHeader>
                <CardContent className="overflow-x-auto p-0">
                  <table className="w-full min-w-[760px] text-sm">
                    <thead>
                      <tr className="border-b bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                        <th className="px-3 py-2 font-medium">Sample</th>
                        {RECEPTION_TEST_CODES.map((code) => (
                          <th key={code} className="px-2 py-2 text-center font-medium">
                            {code}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {draft.samples.map((sample, index) => (
                        <tr key={index} className="border-b">
                          <td className="px-3 py-2.5">
                            <span className="font-mono text-xs font-medium">{sample.labId || "—"}</span>
                            <span className="ml-2 text-[11px] text-muted-foreground">
                              {sampleTypeTag(sample.sampleType)}
                            </span>
                          </td>
                          {RECEPTION_TEST_CODES.map((code) => {
                            const checked = sample.tests.includes(code);
                            const blocked = isSampleOnHold(sample.condition);
                            return (
                              <td key={code} className="px-2 py-2.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => toggleTest(index, code)}
                                  aria-pressed={checked}
                                  aria-invalid={errors.length > 0 && sample.tests.length === 0}
                                  aria-label={`${code} for ${sample.labId || index + 1}`}
                                  className={`inline-flex h-7 w-7 items-center justify-center rounded border transition-colors ${
                                    checked
                                      ? blocked
                                        ? "border-amber-700 bg-amber-700 text-white"
                                        : "border-[#0f6b5c] bg-[#0f6b5c] text-white"
                                      : errors.length > 0 && sample.tests.length === 0
                                        ? "border-destructive bg-destructive/5 hover:border-destructive"
                                        : "border-border bg-background hover:border-[#0f6b5c]"
                                  }`}
                                  >
                                    {checked && <Check className="h-3.5 w-3.5" />}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {defsLoaded && (
                    <div className="space-y-3 px-3 pb-3">
                      <CustomFieldsEditor
                        area="consignment"
                        fields={draft.customFields ?? []}
                        definitions={fieldDefs}
                        onChange={(next) => patchDraft({ customFields: next })}
                      />
                      <CustomFieldsEditor
                        area="tests"
                        fields={draft.testCustomFields ?? []}
                        definitions={fieldDefs}
                        onChange={(next) => patchDraft({ testCustomFields: next })}
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap gap-x-4 gap-y-1 px-3 py-3 text-[11px] text-muted-foreground">
                    {RECEPTION_TEST_CODES.map((code) => (
                      <span key={code}>
                        <span className="font-semibold text-foreground">{code}</span> {TEST_CODE_LABELS[code]}
                      </span>
                    ))}
                  </div>
                </CardContent>
              </Card>
              <div className="flex justify-between gap-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => goToStep(Math.max(1, currentStep - 1))}
                  disabled={currentStep === 1}
                >
                  Back
                </Button>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={handleSaveDraft} disabled={isSaving}>
                    {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    Save draft
                  </Button>
                  {currentStep < 4 && (
                    <Button type="button" onClick={() => goToStep(currentStep + 1)}>
                      Continue
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {currentStep === 4 && <aside className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Summary</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {[
                      { value: summary.samples, label: "samples" },
                      { value: summary.tests, label: "tests" },
                      { value: summary.onHold, label: "to hold", highlight: summary.onHold > 0 },
                    ].map((stat) => (
                      <div
                        key={stat.label}
                        className={`rounded-lg border px-2 py-3 text-center ${
                          stat.highlight ? "border-amber-300 bg-amber-50" : "border-border bg-muted/40"
                        }`}
                      >
                        <p
                          className={`text-2xl font-semibold ${
                            stat.highlight ? "text-amber-800" : "text-foreground"
                          }`}
                        >
                          {stat.value}
                        </p>
                        <p className="text-[11px] text-muted-foreground">{stat.label}</p>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-2">
                    <p className="text-sm font-medium">Checks</p>
                    {heldSamples.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No samples on hold — all samples passed the intake condition.
                      </p>
                    ) : (
                      heldSamples.map((sample) => (
                        <div
                          key={sample.labId}
                          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs"
                        >
                          <p className="font-semibold text-amber-900">{sample.labId}</p>
                          <p className="text-amber-800">
                            {sample.condition}: moisture may have changed. Hold UU and ask the client to confirm or
                            resample.
                          </p>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="lc-storage">Store in</Label>
                    <Select value={draft.storagePlan} onValueChange={(value) => patchDraft({ storagePlan: value })}>
                      <SelectTrigger id="lc-storage" className="text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STORAGE_OPTIONS.map((option) => (
                          <SelectItem key={option} value={option} className="text-xs">
                            {option}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-muted-foreground">
                      Retain until <span className="font-medium">report date + retention period</span>, then dispose
                      unless the client asks for return.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="lc-receivedby">Received by</Label>
                    <Input
                      id="lc-receivedby"
                      value={draft.receivedBy}
                      onChange={(e) => patchDraft({ receivedBy: e.target.value })}
                      placeholder="Eng. Anthony Murage"
                      className={`text-xs ${errors.length > 0 && !draft.receivedBy.trim() ? "border-destructive ring-1 ring-destructive" : ""}`}
                      aria-invalid={errors.length > 0 && !draft.receivedBy.trim()}
                    />
                  </div>

                  <div className="space-y-2">
                    <Button
                      className="w-full gap-2 bg-[#a85c17] text-white hover:bg-[#8f4e13]"
                      onClick={handleReceive}
                      disabled={isSaving || isPrinting || !loaded}
                    >
                      {isSaving || isPrinting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <AlertTriangle className="h-4 w-4" />
                      )}
                      {summary.onHold > 0 ? `Receive · ${summary.onHold} on hold · print` : "Receive · print"}
                    </Button>
                  </div>

                  {currentStep === 4 && (
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Receiving prints the acknowledgement and one label per sample, and starts the clock on cube test
                      dates.
                    </p>
                  )}
                </CardContent>
              </Card>
            </aside>}
          </main>
    </div>
  );
};

export default LogConsignment;
