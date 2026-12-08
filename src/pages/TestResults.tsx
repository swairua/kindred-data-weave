import { useState, useMemo, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import PageHeader from "@/components/ui/PageHeader";
import StatCard from "@/components/ui/StatCard";
import StatusTabs from "@/components/ui/StatusTabs";
import { Layers, Loader2, ChevronLeft, ChevronRight, Search, Download, Trash2 } from "lucide-react";
import { useTestData, type AtterbergRecord, type TestDefinition } from "@/context/TestDataContext";
import { normaliseWorkflowStage, workflowStageLabel } from "@/lib/testWorkflow";
import { createRecord, deleteRecord, listAllRecords, restoreRecord } from "@/lib/api";
import { collectSamples, readSampleRecords, recordField, selectSampleRows } from "@/lib/testResultSamples";
import { isTestEnabled } from "@/lib/testDefinitions";
import { useSession } from "@/context/SessionContext";
import { toast } from "sonner";

const ATTERBERG_TEST_KEYS: readonly string[] = ["atterberg"];
const COMPRESSIVE_TEST_KEYS: readonly string[] = ["compressive", "coring"];

interface ApiTestResult {
  id: number;
  project_id: number;
  test_key: string;
  name: string;
  category: string;
  project_name?: string;
  status?: string;
  sample_label?: string | null;
  sample_key?: string | null;
  sample_depth?: string | null;
  testNumber?: number | null;
  payload_json?: any;
  created_at?: string;
  updated_at?: string;
}

const formatTestType = (testKey: string): string => {
  const testTypeMap: Record<string, string> = {
    atterberg: "Atterberg Limits Testing",
    grading: "Particle Size Distribution",
    cbr: "CBR Test",
    proctor: "Proctor Test",
    consolidation: "Consolidation Test",
    shear: "Shear Test",
    linearShrinkage: "Linear Shrinkage Test",
    compressive: "Compressive Strength",
    cubes: "Compressive Strength",
    slump: "Slump Test",
    upvt: "UPVT Test",
    ndt: "NDT (Rebound Hammer)",
    schmidt: "Schmidt Hammer",
    schmidt_rock: "Schmidt Hammer",
    cpt: "CPT (Cone Penetration Test)",
    coring: "Coring Test",
    ucs: "UCS Test",
    pointload: "Point Load Test",
    porosity: "Porosity Test",
    spt: "SPT Test",
    dcp: "DCP Test",
  };
  return testTypeMap[testKey] || testKey.charAt(0).toUpperCase() + testKey.slice(1);
};

const workflowStatusOf = (row: { status?: string; payload_json?: unknown }): string => {
  const payload = row.payload_json && typeof row.payload_json === "object" && !Array.isArray(row.payload_json)
    ? row.payload_json as Record<string, unknown>
    : {};
  const staged = payload.workflowStage ?? payload.workflow_stage;
  if (staged !== undefined && staged !== null && staged !== "") {
    return workflowStageLabel(normaliseWorkflowStage(staged));
  }
  return row.status || "-";
};

const statusBadgeClass = (status: string) => {
  const s = status.toLowerCase();
  if (!s || s === "-") return "bg-muted text-muted-foreground";
  if (s.includes("complete") || s.includes("approved") || s.includes("pass")) return "bg-emerald-100 text-emerald-800";
  if (s.includes("draft") || s.includes("pending") || s.includes("progress")) return "bg-amber-100 text-amber-800";
  if (s.includes("fail") || s.includes("reject")) return "bg-red-100 text-red-800";
  return "bg-blue-100 text-blue-800";
};

const TestResults = () => {
  const { tests: testDataMap, testDefinitions, updateProjectMetadata } = useTestData();
  const { user } = useSession();
  const navigate = useNavigate();
  const [materialFilter, setMaterialFilter] = useState<string>("all");
  const [testTypeFilter, setTestTypeFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<string>("newest");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [apiTestResults, setApiTestResults] = useState<ApiTestResult[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const [isRestoringId, setIsRestoringId] = useState<number | null>(null);

  const loadTestResults = useCallback(async () => {
    try {
      setIsLoading(true);
      setLoadError(null);
      setLoadProgress("Loading test results...");
      const response = await listAllRecords<ApiTestResult>("test_results", { limit: 5000, orderBy: "updated_at", direction: "DESC", ...(showDeleted ? { deletedOnly: 1 } : {}) }, {
        pageSize: 500,
        onPage: (_rows, total) => setLoadProgress(`Loading test results... (${total})`),
      });
      setApiTestResults(response.data || []);
    } catch (error) {
      console.error("Failed to load test results:", error);
      setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsLoading(false);
      setLoadProgress(null);
    }
  }, [showDeleted]);

  useEffect(() => { void loadTestResults(); }, [loadTestResults]);

  const getTestName = useCallback((testKey: string): string => {
    const def = testDefinitions.find((d: TestDefinition) => d.test_key === testKey);
    return def?.name || formatTestType(testKey);
  }, [testDefinitions]);

  const enabledKeys = useMemo(
    () => new Set(
      testDefinitions.length > 0
        ? testDefinitions.filter((definition) => isTestEnabled(definition)).map((definition) => definition.test_key)
        : Object.values(testDataMap).filter((test: any) => test.enabled !== false).map((test: any) => test.id),
    ),
    [testDefinitions, testDataMap],
  );

  const visibleResults = useMemo(() => apiTestResults.filter((row) => enabledKeys.has(row.test_key)), [apiTestResults, enabledKeys]);
  const atterbergResults = useMemo(() => collectSamples(visibleResults.filter((row) => ATTERBERG_TEST_KEYS.includes(row.test_key))), [visibleResults]);
  const otherSoilResults = useMemo(() => selectSampleRows(visibleResults.filter((row) => !ATTERBERG_TEST_KEYS.includes(row.test_key) && !COMPRESSIVE_TEST_KEYS.includes(row.test_key))), [visibleResults]);

  const soilTests = useMemo(() => {
    const atterbergRows = atterbergResults.map((sample, index) => {
      const result = sample.row;
      const record = sample.record;
      const depthFrom = recordField(record, "sampleDepthFrom");
      const depthTo = recordField(record, "sampleDepthTo");
      const depth = depthFrom || depthTo ? `${depthFrom || "—"} to ${depthTo || "—"}` : sample.depth;
      const testedBy = recordField(record, "sampledSubmittedBy") || recordField(record, "testedBy") || recordField(record, "checkedBy") || "-";
      const projectName = result.project_name || `Project #${result.project_id}`;
      const dateCreated = result.created_at || result.updated_at || new Date().toISOString();
      return {
        id: `${result.id}::${sample.sampleKey || index}`,
        resultId: Number(result.id),
        sampleKey: sample.sampleKey,
        project_id: result.project_id,
        test_key: result.test_key,
        project_name: projectName,
        test_type: getTestName(result.test_key),
        sample_id: sample.label || "-",
        depth: depth || "-",
        date_created: dateCreated,
        created_by: testedBy,
        material_type: result.category || "Soil",
        status: workflowStatusOf(result as unknown as { status?: string; payload_json?: unknown }),
        sort_stamp: Date.parse(dateCreated) || 0,
      };
    });

    const otherSoilRows = otherSoilResults.map((result) => {
      const dateCreated = result.created_at || result.updated_at || new Date().toISOString();
      const sampleId = typeof result.sample_label === "string" && result.sample_label.trim() !== "" ? result.sample_label : "-";
      const record = (readSampleRecords(result)[0] ?? null) as AtterbergRecord | null;
      const sampleNumber = recordField(record, "sampleNumber");
      const depth = typeof result.sample_depth === "string" && result.sample_depth.trim() !== "" ? result.sample_depth : sampleNumber || "-";
      const createdBy = recordField(record, "testedBy") || recordField(record, "sampledSubmittedBy") || recordField(record, "checkedBy") || "-";
      return {
        id: `${result.id}::${result.sample_key || "0"}`,
        resultId: Number(result.id),
        sampleKey: result.sample_key,
        project_id: result.project_id,
        test_key: result.test_key,
        project_name: result.project_name || `Project #${result.project_id}`,
        test_type: getTestName(result.test_key),
        sample_id: sampleId,
        depth,
        date_created: dateCreated,
        created_by: createdBy,
        material_type: result.category || "Soil",
        status: workflowStatusOf(result as unknown as { status?: string; payload_json?: unknown }),
        sort_stamp: Date.parse(dateCreated) || 0,
      };
    });

    return [...atterbergRows, ...otherSoilRows];
  }, [atterbergResults, otherSoilResults, getTestName]);

  const compressiveTests = useMemo(() => {
    return (visibleResults || [])
      .filter((row) => COMPRESSIVE_TEST_KEYS.includes(row.test_key))
      .map((row) => {
        const isCoring = row.test_key === "coring";
        const payloadTest = row.payload_json?.test;
        const cubes = typeof payloadTest?.dataPoints === "number" ? payloadTest.dataPoints : null;
        const dateCreated = row.created_at || row.updated_at || new Date().toISOString();
        const createdBy = recordField((readSampleRecords(row)[0] ?? null) as AtterbergRecord | null, "testedBy") || "-";
        return {
          id: `${row.test_key}::${row.id}`,
          resultId: Number(row.id),
          sampleKey: "",
          project_id: row.project_id,
          test_key: row.test_key,
          project_name: row.project_name || `Project #${row.project_id}`,
          test_type: getTestName(row.test_key),
          sample_id: (typeof row.sample_label === "string" && row.sample_label.trim() !== "" && row.sample_label) || (typeof payloadTest?.compressiveTestId === "number" ? `Cubes ${payloadTest.compressiveTestId}` : "-"),
          depth: isCoring ? (cubes === null ? "Core" : `${cubes} core${cubes === 1 ? "" : "s"}`) : cubes === null ? "-" : `${cubes} cube${cubes === 1 ? "" : "s"}`,
          date_created: dateCreated,
          created_by: createdBy,
          material_type: row.category || "Concrete",
          status: workflowStatusOf(row as unknown as { status?: string; payload_json?: unknown }),
          sort_stamp: Date.parse(dateCreated) || 0,
        };
      });
  }, [visibleResults, getTestName]);

  const tests = useMemo(() => [...soilTests, ...compressiveTests], [soilTests, compressiveTests]);

  const materialTypes = useMemo(() => {
    const types = new Set(testDefinitions.filter((t: TestDefinition) => isTestEnabled(t)).map((t: TestDefinition) => t.category).filter(Boolean));
    return Array.from(types).sort();
  }, [testDefinitions]);

  const testTypes = useMemo(() => {
    const entries = new Map<string, { label: string; keys: string[] }>();
    for (const def of testDefinitions) {
      const key = def.test_key;
      if (!key || !isTestEnabled(def)) continue;
      const label = formatTestType(key);
      const entry = entries.get(label);
      if (entry) entry.keys.push(key);
      else entries.set(label, { label, keys: [key] });
    }
    return Array.from(entries.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [testDefinitions]);

  const statusOptions = useMemo(() => Array.from(new Set(tests.map((t) => (t.status || "").trim()).filter((s) => s && s !== "-"))).sort(), [tests]);

  const filteredTests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const from = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : null;
    const to = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : null;
    const filtered = tests.filter((test) => {
      const materialMatch = materialFilter === "all" || test.material_type === materialFilter;
      const testTypeMatch = testTypeFilter === "all" || formatTestType(test.test_key) === testTypeFilter;
      const statusMatch = statusFilter === "all" || (test.status || "-") === statusFilter;
      const stamp = test.sort_stamp || 0;
      const dateMatch = (!from || stamp >= from) && (!to || stamp <= to);
      const hay = [test.project_name, String(test.project_id), String(test.resultId), test.sample_id, test.depth, test.test_type, test.test_key, test.material_type, test.status, test.created_by].join(" ").toLowerCase();
      const searchMatch = !q || hay.includes(q);
      return materialMatch && testTypeMatch && statusMatch && dateMatch && searchMatch;
    });
    filtered.sort((a, b) => {
      if (sortBy === "oldest") return a.sort_stamp - b.sort_stamp;
      if (sortBy === "project") return (a.project_name || "").localeCompare(b.project_name || "") || b.sort_stamp - a.sort_stamp;
      if (sortBy === "test_type") return (a.test_type || "").localeCompare(b.test_type || "") || b.sort_stamp - a.sort_stamp;
      return b.sort_stamp - a.sort_stamp;
    });
    return filtered;
  }, [tests, materialFilter, testTypeFilter, statusFilter, fromDate, toDate, searchQuery, sortBy]);

  useEffect(() => { setCurrentPage(1); }, [materialFilter, testTypeFilter, statusFilter, fromDate, toDate, searchQuery, sortBy, itemsPerPage]);

  const totalPages = Math.max(1, Math.ceil(filteredTests.length / itemsPerPage));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = (safeCurrentPage - 1) * itemsPerPage;
  const paginatedTests = filteredTests.slice(startIndex, startIndex + itemsPerPage);

  const stats = useMemo(() => {
    const total = tests.length;
    const soil = tests.filter((t) => (t.material_type || "").toLowerCase().includes("soil")).length;
    const concrete = tests.filter((t) => (t.material_type || "").toLowerCase().includes("concrete")).length;
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const updatedThisWeek = tests.filter((t) => t.sort_stamp >= weekAgo).length;
    return { total, soil, concrete, updatedThisWeek };
  }, [tests]);

  const handleOpenTest = (test: (typeof filteredTests)[0]) => {
    updateProjectMetadata({
      projectName: test.project_name,
      projectDate: test.date_created,
      currentProjectId: Number(test.project_id),
    });
    toast.success(`Opened ${test.project_name}`);
    const params = new URLSearchParams({ projectId: String(test.project_id), resultId: String(test.resultId), testKey: test.test_key });
    if (test.sampleKey) params.set("sampleKey", test.sampleKey);
    navigate(`/tests?${params.toString()}#${test.test_key}`);
  };

  const handleDeleteTestResult = async () => {
    if (!deleteTarget) return;
    const original = apiTestResults.find((r) => Number(r.id) === Number(deleteTarget.resultId)) || null;
    try {
      setIsDeleting(true);
      try {
        await createRecord("audit_log", {
          action: `Deleted test result #${deleteTarget.resultId} (${deleteTarget.test_type}) for project "${deleteTarget.project_name}" (Project #${deleteTarget.project_id})`,
          entity_type: "test_results",
          entity_id: Number(deleteTarget.resultId),
          changes: {
            event: "test_result.deleted",
            deleted_at: new Date().toISOString(),
            source_page: "/results",
            actor: user ? { id: user.id, name: user.name, email: user.email } : null,
            deleted_record_display: deleteTarget,
            deleted_record_full: original,
          },
        });
      } catch (auditError) {
        console.error("Failed to log delete audit:", auditError);
      }

      await deleteRecord("test_results", Number(deleteTarget.resultId));
      setApiTestResults((prev) => prev.filter((r) => Number(r.id) !== Number(deleteTarget.resultId)));
      toast.success(`Moved test result #${deleteTarget.resultId} to trash`);
      setDeleteTarget(null);
    } catch (error) {
      console.error("Failed to delete test result:", error);
      toast.error(error instanceof Error ? error.message : "Failed to delete test result");
    } finally {
      setIsDeleting(false);
    }
  };

  const handleRestoreTestResult = async (row: any) => {
    try {
      setIsRestoringId(Number(row.resultId));
      await restoreRecord("test_results", Number(row.resultId));
      setApiTestResults((prev) => prev.filter((r) => Number(r.id) !== Number(row.resultId)));
      toast.success(`Restored test result #${row.resultId}`);
    } catch (error) {
      console.error("Failed to restore test result:", error);
      toast.error(error instanceof Error ? error.message : "Failed to restore test result");
    } finally {
      setIsRestoringId(null);
    }
  };

  const formatDate = (dateString?: string) => {
    if (!dateString) return "-";
    try { return new Date(dateString).toLocaleString("en-US", { month: "short", day: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return dateString; }
  };

  const exportCsv = () => {
    const rows = filteredTests.map((t) => ({
      result_id: t.resultId,
      project_id: t.project_id,
      project_name: t.project_name,
      test_type: t.test_type,
      test_key: t.test_key,
      sample_id: t.sample_id,
      depth: t.depth,
      status: t.status,
      material_type: t.material_type,
      recorded_by: t.created_by,
      last_updated: t.date_created,
    }));
    const headers = Object.keys(rows[0] || { result_id: "", project_id: "", project_name: "", test_type: "", test_key: "", sample_id: "", depth: "", status: "", material_type: "", recorded_by: "", last_updated: "" });
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = [headers.join(","), ...rows.map((r) => headers.map((h) => esc((r as any)[h])).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `test-results-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col min-h-screen bg-background">
      <PageHeader title="Test Results" subtitle="All recorded test records and samples" />

      <main className="flex-1 overflow-auto">
        <div className="p-3 sm:p-4 space-y-3">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard label="Total records" value={stats.total} />
            <StatCard label="Soil records" value={stats.soil} tone="success" />
            <StatCard label="Concrete records" value={stats.concrete} tone="info" />
            <StatCard label="Updated this week" value={stats.updatedThisWeek} />
          </div>

          <Card className="rounded-md border border-border shadow-none">
            <CardHeader className="px-3 py-2.5 sm:px-4">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="shrink-0">
                    <CardTitle className="text-sm font-semibold leading-5">Test Records</CardTitle>
                    <CardDescription className="text-[11px] leading-4">
                      {filteredTests.length} record{filteredTests.length !== 1 ? "s" : ""} found
                      {totalPages > 1 && ` • Page ${safeCurrentPage} of ${totalPages}`}
                      {isLoading && loadProgress && ` • ${loadProgress}`}
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button type="button" variant={showDeleted ? "secondary" : "outline"} size="sm" className="h-8 gap-1 px-2 text-xs" onClick={() => { setShowDeleted((v) => !v); setCurrentPage(1); }}>{showDeleted ? "Showing trash" : "Show trash"}</Button>
                  <Button onClick={exportCsv} variant="outline" size="sm" className="h-8 gap-1 px-2 text-xs" disabled={filteredTests.length === 0}><Download className="h-3.5 w-3.5" />Export CSV</Button>
                    <Button onClick={loadTestResults} variant="outline" size="sm" className="h-8 gap-1 px-2 text-xs"><Loader2 className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />Refresh</Button>
                  </div>
                </div>

                <StatusTabs
                  values={["all", "Received", "Tested", "Checked", "Approved", "completed"] as const}
                  current={statusFilter === "all" ? "all" as const : statusFilter as "Received" | "Tested" | "Checked" | "Approved" | "completed"}
                  onChange={(value) => setStatusFilter(value)}
                />

                <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-6">
                  <div className="xl:col-span-2 space-y-1">
                    <label className="text-xs font-medium">Search</label>
                    <div className="relative">
                      <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                      <Input placeholder="Project, sample, ID, status, test..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="h-8 text-xs pl-8" />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Material</label>
                    <Select value={materialFilter} onValueChange={setMaterialFilter}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All materials</SelectItem>
                        {materialTypes.map((type) => <SelectItem key={type} value={type || "unknown"}>{type || "Unknown"}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Test type</label>
                    <Select value={testTypeFilter} onValueChange={setTestTypeFilter}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All test types</SelectItem>
                        {testTypes.map((type) => <SelectItem key={type.label} value={type.label}>{type.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Status</label>
                    <Select value={statusFilter} onValueChange={setStatusFilter}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All statuses</SelectItem>
                        {statusOptions.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Sort</label>
                    <Select value={sortBy} onValueChange={setSortBy}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="newest">Newest first</SelectItem>
                        <SelectItem value="oldest">Oldest first</SelectItem>
                        <SelectItem value="project">Project name</SelectItem>
                        <SelectItem value="test_type">Test type</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                  <div className="space-y-1">
                    <label className="text-xs font-medium">From date</label>
                    <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-8 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">To date</label>
                    <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-8 text-xs" />
                  </div>
                  <div>
                    {(materialFilter !== "all" || testTypeFilter !== "all" || statusFilter !== "all" || searchQuery !== "" || fromDate || toDate || sortBy !== "newest") && (
                      <Button variant="outline" size="sm" onClick={() => { setMaterialFilter("all"); setTestTypeFilter("all"); setStatusFilter("all"); setSearchQuery(""); setFromDate(""); setToDate(""); setSortBy("newest"); }} className="h-8 w-full text-xs">Clear filters</Button>
                    )}
                  </div>
                </div>
              </div>
            </CardHeader>

            <CardContent className="px-3 pb-3 pt-0 sm:px-4 sm:pb-4">
              {loadError && <p role="alert" className="mb-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">Could not load test results: {loadError}. Use Refresh to try again.</p>}
              {isLoading && tests.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 gap-2">
                  <Loader2 className="h-8 w-8 animate-spin text-primary" />
                  {loadProgress && <p className="text-xs text-muted-foreground">{loadProgress}</p>}
                </div>
              ) : loadError && apiTestResults.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center"><p className="text-sm text-muted-foreground">The results list is unavailable until the request succeeds.</p></div>
              ) : filteredTests.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center mb-3"><Layers className="h-6 w-6 text-muted-foreground" /></div>
                  <p className="text-lg font-medium text-foreground mb-1">No test results found</p>
                  <p className="text-sm text-muted-foreground">{tests.length === 0 ? "No tests have been recorded yet. Start by recording a new test." : "Try adjusting your filters or search query."}</p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/40 hover:bg-muted/40">
                          <TableHead className="h-8 px-2 text-[10px] font-semibold tracking-wide text-muted-foreground">PROJECT</TableHead>
                          <TableHead className="hidden h-8 px-2 text-[10px] font-semibold tracking-wide text-muted-foreground sm:table-cell">TEST TYPE</TableHead>
                          <TableHead className="h-8 px-2 text-[10px] font-semibold tracking-wide text-muted-foreground">SAMPLE / DEPTH</TableHead>
                          <TableHead className="hidden h-8 px-2 text-[10px] font-semibold tracking-wide text-muted-foreground md:table-cell">STATUS</TableHead>
                          <TableHead className="hidden h-8 px-2 text-[10px] font-semibold tracking-wide text-muted-foreground md:table-cell">LAST UPDATED</TableHead>
                          <TableHead className="hidden h-8 px-2 text-[10px] font-semibold tracking-wide text-muted-foreground lg:table-cell">RECORDED BY</TableHead>
                          <TableHead className="h-8 px-2 text-right text-[10px] font-semibold tracking-wide text-muted-foreground">ACTION</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {paginatedTests.map((test) => (
                          <TableRow key={test.id} className="border-b last:border-0 hover:bg-muted/50 cursor-pointer" onClick={() => handleOpenTest(test)}>
                            <TableCell className="px-2 py-1.5 font-medium">
                              <div>
                                <p className="text-xs font-medium leading-4">{test.project_name || "-"}</p>
                                <p className="text-[10px] leading-3 text-muted-foreground">Project #{test.project_id} · Result #{test.resultId}</p>
                                <p className="text-[10px] leading-3 text-muted-foreground sm:hidden">{test.test_type || "-"}</p>
                              </div>
                            </TableCell>
                            <TableCell className="hidden px-2 py-1.5 text-xs sm:table-cell">{test.test_type || "-"}</TableCell>
                            <TableCell className="px-2 py-1.5">
                              <div>
                                <p className="text-xs font-medium leading-4">{test.sample_id || "-"}</p>
                                <p className="text-[10px] leading-3 text-muted-foreground">Depth: {test.depth || "-"}</p>
                                <div className="md:hidden mt-1"><span className={`inline-flex px-1.5 py-0.5 rounded text-[10px] font-medium ${statusBadgeClass(test.status || "-")}`}>{test.status || "-"}</span></div>
                                <p className="text-[10px] leading-3 text-muted-foreground md:hidden mt-1">{formatDate(test.date_created)}</p>
                              </div>
                            </TableCell>
                            <TableCell className="hidden px-2 py-1.5 md:table-cell"><span className={`inline-flex px-1.5 py-0.5 rounded text-[10px] font-medium ${statusBadgeClass(test.status || "-")}`}>{test.status || "-"}</span></TableCell>
                            <TableCell className="hidden px-2 py-1.5 text-xs md:table-cell">{formatDate(test.date_created)}</TableCell>
                            <TableCell className="hidden px-2 py-1.5 text-xs lg:table-cell">{test.created_by || "-"}</TableCell>
                            <TableCell className="px-2 py-1.5 text-right">
                              <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                                <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px] hidden lg:inline-flex" onClick={() => navigate(`/projects/${test.project_id}`)}>Project</Button>
                                <Button variant="outline" size="sm" className="h-7 px-2.5 text-[11px]" onClick={() => handleOpenTest(test)}>Open →</Button>
                                <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive hover:text-destructive" title="Delete test result" onClick={() => setDeleteTarget(test)}>
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>

                  {totalPages > 1 && (
                    <div className="flex flex-col items-start justify-between gap-2 border-t pt-2 sm:flex-row sm:items-center">
                      <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                        <span>{startIndex + 1}-{Math.min(startIndex + itemsPerPage, filteredTests.length)} of {filteredTests.length}</span>
                        <label className="ml-2">Rows</label>
                        <select value={String(itemsPerPage)} onChange={(e) => setItemsPerPage(Number(e.target.value) || 10)} className="h-8 rounded-md border bg-background px-1.5 py-0.5 text-[10px] leading-4">
                          <option value="10">10</option>
                          <option value="20">20</option>
                          <option value="50">50</option>
                          <option value="100">100</option>
                        </select>
                      </div>
                      <div className="flex flex-wrap gap-1.5 items-center">
                        <Button variant="outline" size="sm" onClick={() => setCurrentPage((p) => Math.max(1, p - 1))} disabled={safeCurrentPage === 1} className="h-7 gap-1 px-2 text-[10px]"><ChevronLeft className="h-3 w-3" />Previous</Button>
                        <span className="text-[10px] text-muted-foreground px-1">Page {safeCurrentPage} of {totalPages}</span>
                        <Button variant="outline" size="sm" onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))} disabled={safeCurrentPage === totalPages} className="h-7 gap-1 px-2 text-[10px]">Next<ChevronRight className="h-3 w-3" /></Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </main>

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open && !isDeleting) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete test result?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete test result <span className="font-semibold">#{deleteTarget?.resultId}</span>
              {deleteTarget ? ` (${deleteTarget.test_type} - ${deleteTarget.sample_id}) from project "${deleteTarget.project_name}" (#${deleteTarget.project_id}).` : "."}
              {" "}The full record details will be saved in the audit log before deletion.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); void handleDeleteTestResult(); }} disabled={isDeleting} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {isDeleting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Moving...</> : "Move to trash"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default TestResults;
