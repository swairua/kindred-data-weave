import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { listRecords, listReceptionConsignments, processReceptionToProject } from "@/lib/api";
import type { ApiProjectRow } from "@/types/api";
import { subscribeReceptionLoad } from "@/lib/receptionEvents";
import { toast } from "sonner";
import { AlertTriangle, CalendarClock, Plus, Search } from "lucide-react";
import {
  RECEPTION_STATUS_LABELS,
  consignmentMaterial,
  cubeDueDates,
  getPrimaryTestTypeFromConsignment,
  getTestTypesFromConsignment,
  isReceptionFullyProcessed,
  isSampleOnHold,
  pendingReceptionPairs,
  receptionTestCodeToTestType,
  sampleTypeTag,
  type ReceptionConsignmentInput,
} from "@/lib/reception";

/** Formats an ISO timestamp as "Today 09:58" / "Fri 16 Oct", like the dashboard. */
const formatReceived = (value: string): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || "—";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `Today ${time}`;
  return `${date.toLocaleDateString(undefined, { day: "numeric", month: "short" })} ${time}`;
};

/** Short weekday label used by the "cubes due for crushing" rail. */
const weekdayLabel = (date: Date): string =>
  date.toLocaleDateString(undefined, { weekday: "short" }).toUpperCase();

const STATUS_STYLES: Record<ReceptionConsignmentInput["status"], string> = {
  draft: "bg-blue-50 text-blue-700 border-blue-200",
  logged: "bg-emerald-50 text-emerald-700 border-emerald-200",
  "on-hold": "bg-amber-50 text-amber-800 border-amber-200",
  "in-testing": "bg-violet-50 text-violet-700 border-violet-200",
  processed: "bg-slate-50 text-slate-700 border-slate-200",
};

type ConsignmentFilter = "open" | "to-log" | "on-hold" | "processed" | "all";

const Reception = () => {
  const navigate = useNavigate();

  const [consignments, setConsignments] = useState<(ReceptionConsignmentInput & { project_id?: number | null })[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ConsignmentFilter>("open");
  const [processing, setProcessing] = useState<string | null>(null);
  const [processDialogOpen, setProcessDialogOpen] = useState(false);
  const [selectedForProcess, setSelectedForProcess] = useState<ReceptionConsignmentInput & { project_id?: number | null } | null>(null);
  const [sampleTypeOverrides, setSampleTypeOverrides] = useState<Record<string, string>>({});
  const [projectsById, setProjectsById] = useState<Record<number, ApiProjectRow>>({});
  const [showProcessed, setShowProcessed] = useState(false);
  const [placeholderType, setPlaceholderType] = useState("atterberg");

  const openProcessDialog = (e: React.MouseEvent, consignment: ReceptionConsignmentInput & { project_id?: number | null }) => {
    e.stopPropagation();
    if (isReceptionFullyProcessed(consignment)) {
      toast.info("Already processed to project");
      return;
    }
    const overrides: Record<string, string> = {};
    for (const sample of consignment.samples || []) {
      for (const code of sample.tests || []) {
        const type = receptionTestCodeToTestType(code);
        if (type) overrides[`${sample.labId}:${code}`] = type;
      }
    }
    setSampleTypeOverrides(overrides);
    setPlaceholderType(getPrimaryTestTypeFromConsignment(consignment));
    setSelectedForProcess(consignment);
    setProcessDialogOpen(true);
  };

  const processTestType = async (testType: string) => {
    if (!selectedForProcess) return;
    setProcessing(selectedForProcess.rcNo);
    try {
      const res = await processReceptionToProject(selectedForProcess, testType, undefined, sampleTypeOverrides);
      toast.success(`Created ${testType} project #${res.projectId} from ${selectedForProcess.rcNo}`);
      try {
        const rows = await listReceptionConsignments();
        setConsignments(rows);
        setLoadError(null);
      } catch (refreshError) {
        setLoadError(refreshError instanceof Error ? refreshError.message : 'Could not reload consignments');
      }
      setProcessDialogOpen(false);
      const material = testType === "compressive" || testType === "coring" ? "concrete" : "soil";
      navigate(`/record?${new URLSearchParams({ material, test: testType, projectId: String(res.projectId) }).toString()}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to process reception");
    } finally {
      setProcessing(null);
    }
  };

  const linkedProjectsOf = (c: ReceptionConsignmentInput & { project_id?: number | null }) => {
    if (c.processedProjects?.length) return c.processedProjects.map((p) => ({ projectId: p.projectId, testType: p.testType }));
    const legacyId = c.projectId ?? c.project_id;
    return legacyId ? [{ projectId: legacyId, testType: "" }] : [];
  };

  const progressLabel = (c: ReceptionConsignmentInput): string | null => {
    const done = c.processedProjects ?? [];
    if (done.length === 0) return null;
    const pendingCounts = new Map<string, number>();
    for (const pair of pendingReceptionPairs(c)) {
      pendingCounts.set(pair.testType, (pendingCounts.get(pair.testType) ?? 0) + 1);
    }
    const doneText = `Done: ${done.map((p) => p.testType).join(", ")}`;
    const pendingText = [...pendingCounts].map(([type, count]) => `${type} (${count})`).join(", ");
    return pendingText ? `${doneText} · Pending: ${pendingText}` : doneText;
  };

  const canProcess = (c: ReceptionConsignmentInput) =>
    (c.status === "logged" || c.status === "on-hold" || c.status === "in-testing") && !isReceptionFullyProcessed(c);

  const handleProcessToProject = async (e: React.MouseEvent, consignment: ReceptionConsignmentInput & { project_id?: number | null }) => {
    openProcessDialog(e, consignment);
  };

  const reloadConsignments = async () => {
    setLoadError(null);
    setConsignments([]);
    try {
      const rows = await listReceptionConsignments();
      setConsignments(rows);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load consignments");
    }
  };

  useEffect(() => {
    listReceptionConsignments()
      .then((rows) => {
        setConsignments(rows);
      })
      .catch((error) => {
        setLoadError(error instanceof Error ? error.message : "Could not load consignments");
      });
    listRecords<ApiProjectRow>("projects", { limit: 500 })
      .then((res) => {
        setProjectsById(Object.fromEntries((res.data || []).map((project) => [project.id, project])));
      })
      .catch((error) => {
        console.error("[Reception] could not load projects", error);
      });
  }, []);

  useEffect(() => subscribeReceptionLoad((event) => {
    if (event.kind === "connectivity" || event.kind === "consignments" || event.kind === "photos") {
      setLoadError(event.message);
    }
  }), []);

  /** Applies the free-text search across the fields shown in the table. */
  const searched = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return consignments;
    return consignments.filter((c) => {
      const haystack = [
        c.rcNo,
        c.jobNo,
        c.client,
        c.project,
        c.clientRef,
        ...c.samples.flatMap((s) => [s.labId, s.clientMark, s.location]),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [consignments, query]);

  const isOpen = (c: ReceptionConsignmentInput) =>
    c.status === "logged" || c.status === "on-hold" || c.status === "in-testing";

  const counts = useMemo(() => {
    const onHold = searched.filter((c) => c.status === "on-hold").length;
    const toLog = searched.filter((c) => c.status === "draft").length;
    const open = searched.filter(isOpen).length;
    const processed = searched.filter((c) => c.status === "processed").length;
    const waitingSamples = searched
      .filter((c) => c.status === "draft")
      .reduce((n, c) => n + c.samples.length, 0);
    return { open, toLog, onHold, processed, waitingSamples };
  }, [searched]);

  const visible = useMemo(() => {
    if (filter === "all") return searched;
    if (filter === "to-log") return searched.filter((c) => c.status === "draft");
    if (filter === "on-hold") return searched.filter((c) => c.status === "on-hold");
    if (filter === "processed") return searched.filter((c) => c.status === "processed");
    return searched.filter(isOpen);
  }, [searched, filter]);

  const accordionRows = useMemo(
    () => (filter === "open" ? searched.filter((c) => c.status === "processed") : []),
    [searched, filter],
  );

  const rowsToRender = useMemo(
    () => (showProcessed ? [...visible, ...accordionRows] : visible),
    [visible, accordionRows, showProcessed],
  );

  /** Samples held across every consignment, for the "on hold" rail. */
  const heldSamples = useMemo(
    () =>
      consignments.flatMap((c) =>
        c.samples
          .filter((s) => isSampleOnHold(s.condition))
          .map((s) => ({ consignment: c, sample: s })),
      ),
    [consignments],
  );

  /** Cubes due for crushing, computed from the consignment's cast date. */
  const cubesDue = useMemo(() => {
    const entries: Array<{ date: Date; dateKey: string; label: string; days: number; job: string }> = [];
    for (const consignment of consignments) {
      const castDate = consignment.cubeCastDate;
      if (!castDate) continue;
      const due = cubeDueDates(castDate);
      const cubeSamples = consignment.samples.filter(
        (s) => sampleTypeTag(s.sampleType) === "Cube" || s.tests.includes("CMP"),
      );
      if (cubeSamples.length === 0) continue;
      if (due.sevenDay) {
        entries.push({
          date: new Date(due.sevenDay),
          dateKey: due.sevenDay,
          label: `${cubeSamples.length} cubes`,
          days: 7,
          job: consignment.project || consignment.jobNo,
        });
      }
      if (due.twentyEightDay) {
        entries.push({
          date: new Date(due.twentyEightDay),
          dateKey: due.twentyEightDay,
          label: `${cubeSamples.length} cubes`,
          days: 28,
          job: consignment.project || consignment.jobNo,
        });
      }
    }
    return entries.sort((a, b) => a.date.getTime() - b.date.getTime());
  }, [consignments]);
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const cubesDueToday = cubesDue.filter((entry) => entry.dateKey === todayKey);

  /**
   * Opens the recording wizard for a sample, carrying the reception Lab ID so
   * the new record starts life linked to the sample the lab just logged.
   */
  const recordSample = (labId: string) => {
    const params = new URLSearchParams({
      material: "concrete",
      test: "compressive",
      labId,
    });
    navigate(`/record?${params.toString()}`);
  };

  const pendingPairs = selectedForProcess ? pendingReceptionPairs(selectedForProcess, sampleTypeOverrides) : [];
  const existingByType = new Map((selectedForProcess?.processedProjects ?? []).map((p) => [p.testType, p] as const));
  const pendingTypeCounts = [
    ...pendingPairs.reduce((counts, pair) => counts.set(pair.testType, (counts.get(pair.testType) ?? 0) + 1), new Map<string, number>()),
  ];

  return (
    <>
      {loadError && (
        <div role="alert" className="mx-4 mt-2 flex items-start gap-3 rounded-md border border-amber-300/60 bg-amber-50/70 px-3 py-2 text-xs text-amber-800 backdrop-blur">
          <span className="mt-0.5" aria-hidden="true">⚠</span>
          <div className="flex-1">
            <span className="font-medium">Something went wrong.</span>
            <span className="ml-1">{loadError}</span>
          </div>
          <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={() => void reloadConsignments()}>Retry</Button>
        </div>
      )}
      <div className="min-h-screen bg-muted/30 pt-16">
        <header className="flex flex-wrap items-center gap-3 px-6 pt-5">
          <SidebarTrigger />
          <div className="mr-auto">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              {new Date().toLocaleDateString(undefined, {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </p>
            <h1 className="text-2xl font-semibold tracking-tight">Sample reception</h1>
            <p className="text-xs text-muted-foreground">Ruiru lab</p>
          </div>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Scan label or search Lab ID, client, BH…"
              className="w-72 pl-8"
            />
          </div>
          <Button
            onClick={() => navigate("/reception/new")}
            className="gap-1.5 bg-[#0f6b5c] text-white hover:bg-[#0b5449]"
          >
            <Plus className="h-4 w-4" /> Log consignment
          </Button>
        </header>

        {/* Headline counters */}
        <div className="grid gap-4 px-6 pt-5 sm:grid-cols-2 xl:grid-cols-4">
          {[
            {
              label: "Total received",
              value: consignments.length,
              hint: `${consignments.length === 1 ? "1 consignment" : `${consignments.length} consignments`} · ${consignments.reduce((n, c) => n + c.samples.length, 0)} samples`,
            },
            {
              label: "Waiting to be logged",
              value: counts.waitingSamples,
              hint: "arrived, not yet logged",
            },
            {
              label: "On hold",
              value: heldSamples.length,
              hint: "nonconformance · client query",
              accent: heldSamples.length > 0,
            },
            {
              label: "Cubes due today",
              value: cubesDueToday.length,
              hint: `across ${new Set(cubesDueToday.map((c) => c.job)).size} jobs`,
            },
          ].map((stat) => (
            <Card key={stat.label}>
              <CardContent className="p-5">
                <p className="text-xs text-muted-foreground">{stat.label}</p>
                <p
                  className={`mt-1 text-3xl font-semibold ${
                    stat.accent ? "text-amber-700" : "text-foreground"
                  }`}
                >
                  {stat.value}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">{stat.hint}</p>
              </CardContent>
            </Card>
          ))}
        </div >
        <div className="grid gap-5 px-6 py-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          {/* Consignments table */}
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">Consignments</CardTitle>
              <div className="flex rounded-lg border p-0.5 text-xs">
                {(
                  [
                    ["open", `Open · ${counts.open}`],
                    ["to-log", `To log · ${counts.toLog}`],
                    ["on-hold", `On hold · ${counts.onHold}`],
                    ["processed", `Processed · ${counts.processed}`],
                    ["all", "All"],
                  ] as Array<[ConsignmentFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    className={`rounded-md px-3 py-1.5 transition-colors ${
                      filter === key
                        ? "bg-muted font-medium text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {accordionRows.length > 0 && (
                <div className="border-b px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => setShowProcessed((v) => !v)}
                    className="text-xs font-medium text-[#0f6b5c] hover:underline"
                    aria-expanded={showProcessed}
                  >
                    {showProcessed ? "Hide" : "Show"} processed receptions · {accordionRows.length}
                  </button>
                </div>
              )}
              {rowsToRender.length === 0 ? (
                <p className="px-6 py-12 text-center text-sm text-muted-foreground">
                  No consignments yet — use “Log consignment” to receive the first one.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[820px] text-sm">
                    <thead>
                      <tr className="border-y bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                        <th className="px-4 py-2.5 font-medium">Consignment</th>
                        <th className="px-4 py-2.5 font-medium">Client · project</th>
                        <th className="px-4 py-2.5 font-medium">Material</th>
                        <th className="px-4 py-2.5 font-medium">Samples</th>
                        <th className="px-4 py-2.5 font-medium">Received</th>
                        <th className="px-4 py-2.5 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rowsToRender.map((consignment) => {
                        const held = consignment.samples.filter((s) => isSampleOnHold(s.condition));
                        return (
                          <tr
                            key={consignment.rcNo}
                            className="cursor-pointer border-b transition-colors hover:bg-muted/40"
                            onClick={(e) => {
                              if (canProcess(consignment)) {
                                handleProcessToProject(e, consignment);
                              } else {
                                navigate(`/reception/${encodeURIComponent(consignment.rcNo)}`);
                              }
                            }}
                          >
                            <td className="px-4 py-3">
                              <p className="font-mono text-xs font-semibold text-[#0f6b5c]">
                                {consignment.rcNo}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                Job {consignment.jobNo || "—"}
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-medium">{consignment.client || "—"}</p>
                              <p className="text-xs text-muted-foreground">{consignment.project || "—"}</p>
                              {linkedProjectsOf(consignment).map(({ projectId, testType }) => {
                                const project = projectsById[projectId];
                                return (
                                  <div key={projectId} className="mt-1 text-xs">
                                    <button
                                      type="button"
                                      className="font-medium text-[#0f6b5c] hover:underline"
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        navigate(`/projects/${projectId}`);
                                      }}
                                    >
                                      {project?.name || `Project #${projectId}`}
                                    </button>
                                    <p className="text-muted-foreground">
                                      {[testType || project?.test_type, project?.standard, project?.client_name].filter(Boolean).join(" · ") || "—"}
                                    </p>
                                  </div>
                                );
                              })}
                            </td>
                            <td className="px-4 py-3 text-xs">{consignmentMaterial(consignment)}</td>
                            <td className="px-4 py-3 text-xs">
                              {consignment.samples.length}
                              {consignment.samples.some((s) => sampleTypeTag(s.sampleType) === "Cube") && (
                                <Button
                                  variant="link"
                                  size="sm"
                                  className="ml-2 h-auto p-0 text-xs text-[#0f6b5c]"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    const cube = consignment.samples.find(
                                      (s) => sampleTypeTag(s.sampleType) === "Cube",
                                    );
                                    if (cube) recordSample(cube.labId);
                                  }}
                                >
                                  Record test
                                </Button>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <p className="text-xs">{formatReceived(consignment.receivedAt)}</p>
                              <p className="text-xs text-muted-foreground">{consignment.receivedBy || "—"}</p>
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                                  STATUS_STYLES[consignment.status]
                                }`}
                              >
                                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                                {RECEPTION_STATUS_LABELS[consignment.status]}
                              </span>
                              {held.length > 0 && (
                                <p className="mt-1 text-xs text-muted-foreground">
                                  {held.length} sample{held.length === 1 ? "" : "s"} held (seal broken)
                                </p>
                              )}
                              {progressLabel(consignment) && (
                                <p className="mt-1 text-xs text-muted-foreground">{progressLabel(consignment)}</p>
                              )}
                              {canProcess(consignment) && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="mt-2 h-7 text-xs"
                                  disabled={processing === consignment.rcNo}
                                  onClick={(e) => handleProcessToProject(e, consignment)}
                                >
                                  {processing === consignment.rcNo ? "Processing..." : "Process to project"}
                                </Button>
                              )}
                            </td>
                          </tr >
                        );
                      })}
                    </tbody >
                  </table >
                </div>
              )}
            </CardContent>
          </Card>

          {/* On hold rail */}
          <aside className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <AlertTriangle className="h-4 w-4 text-amber-600" /> On hold — awaiting client
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {heldSamples.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Nothing on hold — every received sample passed the intake condition.
                  </p>
                ) : (
                  heldSamples.map(({ consignment, sample }) => (
                    <div
                      key={`${consignment.rcNo}-${sample.labId}`}
                      className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs"
                    >
                      <p className="font-mono font-semibold text-amber-900">
                        {sample.labId}
                        <span className="ml-2 font-normal">
                          · {sample.clientMark} {sample.sampleType}
                        </span>
                      </p>
                      <p className="mt-1 text-amber-800">
                        {sample.condition} on arrival. {sample.tests.join("/") || "No tests"} test is on hold until the
                        client confirms or resamples.
                      </p>
                      <button
                        type="button"
                        className="mt-1.5 font-medium text-amber-900 underline underline-offset-2"
                        onClick={() =>
                          navigate(`/reception/${encodeURIComponent(consignment.rcNo)}`)
                        }
                      >
                        Open consignment
                      </button>
                    </div >
                  ))
                )}
              </CardContent>
            </Card>

            {/* Cubes due for crushing */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <CalendarClock className="h-4 w-4 text-[#0f6b5c]" /> Cubes due for crushing
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-xs text-muted-foreground">
                  Test dates computed from the cast date at logging.
                </p>
                {cubesDue.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No cubes scheduled yet — set a cast date when logging the consignment.
                  </p>
                ) : (
                  cubesDue.map((entry) => (
                    <div key={`${entry.job}-${entry.date.toISOString()}`} className="flex gap-3 border-b pb-2 last:border-0">
                      <div className="w-10 shrink-0">
                        <p className="text-[10px] text-muted-foreground">{weekdayLabel(entry.date)}</p>
                        <p className="text-xl font-semibold leading-tight">{entry.date.getDate()}</p>
                      </div >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium">
                          {entry.label} · {entry.job}
                        </p>
                      </div >
                      <span className="h-5 shrink-0 rounded bg-blue-50 px-2 text-[11px] leading-5 text-blue-700">
                        {entry.days} d
                      </span>
                    </div >
                  ))
                )}
              </CardContent>
            </Card>
          </aside>
        </div >
      </div >
      <Dialog open={processDialogOpen} onOpenChange={setProcessDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Process reception to project</DialogTitle>
            <DialogDescription>
              {selectedForProcess ? `Create one project per test type for ${selectedForProcess.rcNo} (${selectedForProcess.client}).` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <p className="font-medium mb-1">Sample → test mapping</p>
              <div className="max-h-64 overflow-y-auto rounded border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50">
                    <tr><th className="p-2 text-left">Lab ID</th><th className="p-2 text-left">Client mark</th><th className="p-2 text-left">Code</th><th className="p-2 text-left">Target test</th></tr >
                  </thead>
                  <tbody>
                    {(selectedForProcess?.samples || []).flatMap((sample) =>
                      (sample.tests || []).map((code) => {
                        const key = `${sample.labId}:${code}`;
                        const doneBy = selectedForProcess?.processedProjects?.find((p) => p.pairKeys.includes(key));
                        return (
                          <tr key={key} className="border-t">
                            <td className="p-2 font-mono">{sample.labId}</td>
                            <td className="p-2">{sample.clientMark || "—"}</td>
                            <td className="p-2">{code}</td>
                            <td className="p-1">
                              {doneBy ? (
                                <span className="px-2 text-xs">{doneBy.testType} · Project #{doneBy.projectId}</span>
                              ) : (
                                <Select
                                  value={sampleTypeOverrides[key] || receptionTestCodeToTestType(code) || ""}
                                  onValueChange={(value) => setSampleTypeOverrides((prev) => ({ ...prev, [key]: value }))}
                                >
                                  <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    {["atterberg", "grading", "proctor", "compressive", "coring"].map((type) => (
                                      <SelectItem key={type} value={type}>{type}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              )}
                            </td>
                          </tr >
                        )
                      }),
                    )}
                  </tbody>
                </table>
                {(selectedForProcess?.samples || []).length === 0 && (
                  <p className="p-3 text-muted-foreground">No samples on this consignment.</p>
                )}
              </div>
              <p className="text-xs text-muted-foreground">Each mapped row becomes a sample record in the new project.</p>
              <p className="text-xs text-muted-foreground">Rows marked with a project are already processed.</p>
            </div>
            <div className="space-y-2">
              <p className="font-medium">Create a project per test type</p>
              {pendingTypeCounts.length === 0 && selectedForProcess && !selectedForProcess.processedProjects?.length ? (
                <div className="flex items-center justify-between gap-3 rounded border px-3 py-2">
                  <span className="text-sm">No test codes on this reception</span>
                  <div className="flex items-center gap-2">
                    <Select value={placeholderType} onValueChange={setPlaceholderType}>
                      <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {["atterberg", "grading", "proctor", "compressive", "coring"].map((type) => (
                          <SelectItem key={type} value={type}>{type}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button size="sm" onClick={() => processTestType(placeholderType)} disabled={processing === selectedForProcess.rcNo}>
                      {processing === selectedForProcess.rcNo ? "Processing..." : "Create placeholder project"}
                    </Button>
                  </div>
                </div>
              ) : pendingTypeCounts.length === 0 ? (
                <p className="text-xs text-muted-foreground">Every test on this reception is already processed.</p>
              ) : pendingTypeCounts.map(([type, count]) => (
                <div key={type} className="flex items-center justify-between gap-3 rounded border px-3 py-2">
                  <span className="text-sm">{type} · {count} test{count === 1 ? "" : "s"}</span>
                  {existingByType.get(type) ? (
                    <span className="text-xs text-muted-foreground">{type} already created · Project #{existingByType.get(type)?.projectId}</span>
                  ) : (
                    <Button size="sm" onClick={() => processTestType(type)} disabled={processing === selectedForProcess?.rcNo}>
                      {processing === selectedForProcess?.rcNo ? "Processing..." : `Create ${type} project`}
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setProcessDialogOpen(false)}>Cancel</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default Reception;
