import { useState, useMemo, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Layers, Plus, Loader2, ChevronLeft, ChevronRight, Search, FlaskConical, Trash2 } from "lucide-react";
import { type ApiProjectRow } from "@/types/api";
import { createRecord, deleteRecord, listAllRecords, listRecords, restoreRecord } from "@/lib/api";
import { type TestDefinition } from "@/context/TestDataContext";
import { disabledTestKeys, enabledTestKeys } from "@/lib/testDefinitions";
import { useSession } from "@/context/SessionContext";
import { toast } from "sonner";

interface ApiTestResult {
  id: number;
  project_id: number;
  test_key: string;
  name: string;
  category: string;
  project_name?: string;
  status?: string;
  payload_json?: unknown;
  created_at?: string;
  updated_at?: string;
}

const hasResumableGradingPayload = (payload: unknown) => {
  let parsedPayload = payload;
  if (typeof parsedPayload === "string") {
    try {
      parsedPayload = JSON.parse(parsedPayload) as unknown;
    } catch {
      return false;
    }
  }
  if (typeof parsedPayload !== "object" || parsedPayload === null || Array.isArray(parsedPayload)) return false;

  const root = parsedPayload as Record<string, unknown>;
  const project = typeof root.project === "object" && root.project !== null && !Array.isArray(root.project)
    ? root.project as Record<string, unknown>
    : root;
  const firstRecord = Array.isArray(project.records) ? project.records[0] : null;
  return typeof firstRecord === "object" && firstRecord !== null && !Array.isArray(firstRecord);
};

const TEST_TYPE_LABELS: Record<string, string> = {
  grading: "Grading",
  proctor: "Proctor",
  compressive: "Compressive",
  concrete: "Concrete",
  atterberg: "Atterberg",
  rock: "Rock",
  soil: "Soil",
  special: "Special",
  spt: "SPT",
  cpt: "CPT",
  slump: "Slump",
  ndt: "NDT",
  schmidt_rock: "Schmidt Hammer",
  ucs: "UCS",
  coring: "Coring",
  pointload: "Point Load",
};

const formatTestType = (testType: string | null | undefined): string => {
  if (!testType) return "-";
  return TEST_TYPE_LABELS[testType] ?? testType;
};

const Projects = () => {
  const navigate = useNavigate();
  const { user } = useSession();
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [recordsFilter, setRecordsFilter] = useState("all");
  const [sortBy, setSortBy] = useState("newest");
  const [apiProjects, setApiProjects] = useState<ApiProjectRow[]>([]);
  const [apiTestResults, setApiTestResults] = useState<ApiTestResult[]>([]);
  const [disabledTestTypeKeys, setDisabledTestTypeKeys] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const [isRestoringId, setIsRestoringId] = useState<number | null>(null);

  // Load everything, gradually: each 500-row page is appended to state as it
  // lands, so the table fills in progressively and no server-side row cap
  // silently drops counts.
  const loadProjects = useCallback(async () => {
    try {
      setIsLoading(true);
      setLoadProgress("Loading test catalogue…");
      setApiProjects([]);
      setApiTestResults([]);

      const definitionsResponse = await listRecords<TestDefinition>("test_definitions", { limit: 200 });

      // A disabled test is not part of the catalogue, so its results are not counted
      // and the project it belongs to is not listed.
      const definitions = definitionsResponse.data || [];
      const enabledKeys = definitions.length > 0
        ? enabledTestKeys(definitions)
        : null;

      setDisabledTestTypeKeys(
        definitions.length > 0 ? disabledTestKeys(definitions) : new Set<string>(),
      );

      // Results first: their per-project counts enrich the project rows.
      let projectRows: ApiProjectRow[] = [];
      const resultRows: ApiTestResult[] = [];
      const applyProjectRows = () => {
        const byProject = new Map<number, number>();
        resultRows.forEach((testResult) => {
          byProject.set(testResult.project_id, (byProject.get(testResult.project_id) || 0) + 1);
        });
        setApiProjects(
          projectRows.map((p) => ({ ...p, sample_count: byProject.get(p.id) || 0 })),
        );
      };

      setLoadProgress("Loading test results…");
      await listAllRecords<ApiTestResult>(
        "test_results",
        {},
        {
          pageSize: 500,
          onPage: (rows, total) => {
            resultRows.push(...rows.filter((r) => !enabledKeys || enabledKeys.has(r.test_key)));
            setLoadProgress(`Loading test results… (${total})`);
            setApiTestResults([...resultRows]);
            applyProjectRows();
          },
        },
      );

      setLoadProgress("Loading projects…");
      await listAllRecords<ApiProjectRow>(
        "projects",
        { orderBy: "created_at", direction: "DESC", ...(showDeleted ? { deletedOnly: 1 } : {}) },
        {
          pageSize: 500,
          onPage: (rows, total) => {
            projectRows = [...projectRows, ...rows];
            setLoadProgress(`Loading projects… (${total})`);
            applyProjectRows();
          },
        },
      );
    } catch (error) {
      console.error("Failed to load projects:", error);
      toast.error("Failed to load projects");
    } finally {
      setIsLoading(false);
      setLoadProgress(null);
    }
  }, [showDeleted]);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  // Map API data to display format.
  const projects = useMemo(() => {
    if (apiProjects.length === 0) return [];
    return apiProjects
      .filter((p) => !(p.test_type && disabledTestTypeKeys.has(p.test_type)))
      .map((p) => ({
        id: p.id,
        name: p.name,
        client_name: p.client_name || undefined,
        created_at: p.created_at || p.project_date || new Date(0).toISOString(),
        test_type: p.test_type || "",
        testTypeLabel: formatTestType(p.test_type),
        records: p.sample_count || 0,
      }));
  }, [apiProjects, disabledTestTypeKeys]);

  const typeOptions = useMemo(() => {
    const seen = new Map<string, string>();
    projects.forEach((p) => { if (p.test_type) seen.set(p.test_type, p.testTypeLabel); });
    return Array.from(seen.entries()).sort((a,b)=>a[1].localeCompare(b[1]));
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = projects.filter((p) => {
      const searchMatch = !q || p.name?.toLowerCase().includes(q) || p.client_name?.toLowerCase().includes(q) || String(p.id).includes(q) || p.testTypeLabel.toLowerCase().includes(q);
      const typeMatch = typeFilter === "all" || p.test_type === typeFilter;
      const recordsMatch = recordsFilter === "all" ? true : recordsFilter === "with" ? p.records > 0 : p.records === 0;
      return searchMatch && typeMatch && recordsMatch;
    });
    filtered.sort((a, b) => {
      if (sortBy === "oldest") return (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0) || a.id - b.id;
      if (sortBy === "name") return (a.name || "").localeCompare(b.name || "") || b.id - a.id;
      if (sortBy === "records") return (b.records - a.records) || ((Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0));
      return (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) || b.id - a.id;
    });
    return filtered;
  }, [projects, searchQuery, typeFilter, recordsFilter, sortBy]);

  const stats = useMemo(() => {
    const total = projects.length;
    const withRecords = projects.filter((p) => p.records > 0).length;
    const empty = total - withRecords;
    const thisMonth = projects.filter((p) => { const d = new Date(p.created_at); const now = new Date(); return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth(); }).length;
    return { total, withRecords, empty, thisMonth };
  }, [projects]);

  useEffect(() => { setCurrentPage(1); }, [searchQuery, typeFilter, recordsFilter, sortBy, itemsPerPage]);

  const totalPages = Math.ceil(filteredProjects.length / itemsPerPage);
  const safeCurrentPage = Math.min(currentPage, Math.max(1, totalPages));
  const startIndex = (safeCurrentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedProjects = filteredProjects.slice(startIndex, endIndex);


  const handleNewProject = () => {
    navigate("/record");
  };

  const handleOpenProject = (projectId: number) => {
    // Opening a grading project resumes its latest resumable grading result
    // (or starts a new record); other projects open their overview page.
    handleResumeLatestTest(projectId);
  };

  const handleResumeLatestTest = (projectId: number) => {
    const selectedProject = apiProjects.find((project) => project.id === projectId);
    if (selectedProject?.test_type === "grading") {
      const latestGradingResult = apiTestResults
        .filter((result) => Number(result.project_id) === projectId && result.test_key === "grading" && hasResumableGradingPayload(result.payload_json))
        .sort((a, b) => (b.updated_at || b.created_at || "").localeCompare(a.updated_at || a.created_at || ""))[0];
      if (latestGradingResult) {
        navigate(`/tests?projectId=${projectId}&resultId=${latestGradingResult.id}#grading`);
      } else {
        navigate(`/tests?newRecord=1&fromProject=${projectId}#grading`);
      }
      return;
    }
    navigate(`/projects/${projectId}`);
  };

  const requestDeleteProject = (project: any) => {
    const relatedResults = apiTestResults.filter((r) => Number(r.project_id) === Number(project.id));
    if ((project.records || 0) > 0 || relatedResults.length > 0) {
      toast.error(`Cannot delete project #${project.id}. Delete its test results first (${relatedResults.length || project.records} record(s) found).`);
      return;
    }
    setDeleteTarget({ ...project, relatedResultsCount: relatedResults.length });
  };

  const handleDeleteProject = async () => {
    if (!deleteTarget) return;
    const relatedResults = apiTestResults.filter((r) => Number(r.project_id) === Number(deleteTarget.id));
    if (relatedResults.length > 0) {
      toast.error(`Cannot delete project #${deleteTarget.id}. Delete its test results first.`);
      setDeleteTarget(null);
      return;
    }
    const originalProject = apiProjects.find((p) => Number(p.id) === Number(deleteTarget.id)) || null;
    try {
      setIsDeleting(true);
      try {
        await createRecord("audit_log", {
          action: `Deleted project "${deleteTarget.name}" (ID: ${deleteTarget.id})`,
          entity_type: "projects",
          entity_id: Number(deleteTarget.id),
          changes: {
            event: "project.deleted",
            deleted_at: new Date().toISOString(),
            source_page: "/projects",
            actor: user ? { id: user.id, name: user.name, email: user.email } : null,
            deleted_project_full: originalProject,
            deleted_project_display: deleteTarget,
            related_test_results_count: relatedResults.length,
            related_test_result_ids: relatedResults.map((r) => r.id),
          },
        });
      } catch (auditError) {
        console.error("Failed to log delete audit:", auditError);
      }

      await deleteRecord("projects", Number(deleteTarget.id));
      setApiProjects((prev) => prev.filter((p) => Number(p.id) !== Number(deleteTarget.id)));
      toast.success(`Moved project "${deleteTarget.name}" to trash`);
      setDeleteTarget(null);
    } catch (error) {
      console.error("Failed to delete project:", error);
      toast.error(error instanceof Error ? error.message : "Failed to delete project");
    } finally {
      setIsDeleting(false);
    }
  };

  const handleRestoreProject = async (project: any) => {
    try {
      setIsRestoringId(Number(project.id));
      await restoreRecord("projects", Number(project.id));
      setApiProjects((prev) => prev.filter((p) => Number(p.id) !== Number(project.id)));
      toast.success(`Restored project "${project.name}"`);
    } catch (error) {
      console.error("Failed to restore project:", error);
      toast.error(error instanceof Error ? error.message : "Failed to restore project");
    } finally {
      setIsRestoringId(null);
    }
  };

  const formatDate = (dateString?: string) => {
    if (!dateString) return "-";
    try {
      const date = new Date(dateString);
      return date.toLocaleString("en-US", {
        month: "short",
        day: "2-digit",
        year: "numeric",
      });
    } catch {
      return dateString;
    }
  };

  return (
    <div className="flex flex-col min-h-screen bg-background">
      <header className="border-b bg-card sticky top-0 z-10">
        <div className="flex items-center justify-between h-11 px-3 sm:px-4 gap-2">
          <div className="flex items-center gap-2">
            <SidebarTrigger />
            <div>
              <h1 className="text-sm font-semibold leading-4">Projects</h1>
              <p className="text-[10px] leading-3 text-muted-foreground">All project engagements and saved test records</p>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 overflow-auto">
        <div className="p-3 sm:p-4 space-y-3">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Card className="border shadow-none"><CardContent className="p-3"><p className="text-[10px] uppercase tracking-wide text-muted-foreground">Total projects</p><p className="text-2xl font-bold">{stats.total}</p></CardContent></Card>
            <Card className="border shadow-none"><CardContent className="p-3"><p className="text-[10px] uppercase tracking-wide text-muted-foreground">With records</p><p className="text-2xl font-bold text-emerald-700">{stats.withRecords}</p></CardContent></Card>
            <Card className={`border shadow-none ${stats.empty > 0 ? "border-amber-200 bg-amber-50/30" : ""}`}><CardContent className="p-3"><p className="text-[10px] uppercase tracking-wide text-muted-foreground">No records yet</p><p className={`text-2xl font-bold ${stats.empty > 0 ? "text-amber-700" : ""}`}>{stats.empty}</p></CardContent></Card>
            <Card className="border shadow-none"><CardContent className="p-3"><p className="text-[10px] uppercase tracking-wide text-muted-foreground">Created this month</p><p className="text-2xl font-bold">{stats.thisMonth}</p></CardContent></Card>
          </div>

          <Card className="rounded-md border border-border shadow-none">
            <CardHeader className="px-3 py-2.5 sm:px-4">
              <div className="flex flex-col gap-2">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="shrink-0">
                    <CardTitle className="text-sm font-semibold leading-5">Projects</CardTitle>
                    <CardDescription className="text-[11px] leading-4">
                      {filteredProjects.length} project{filteredProjects.length !== 1 ? "s" : ""}
                      {totalPages > 1 && ` • Page ${safeCurrentPage} of ${totalPages}`}
                      {isLoading && loadProgress && ` • ${loadProgress}`}
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button onClick={loadProjects} variant="outline" size="sm" className="h-8 gap-1 px-2 text-xs">
                      <Loader2 className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} /> Refresh
                    </Button>
                    <Button onClick={handleNewProject} className="h-8 gap-1.5 px-3 text-xs" size="sm">
                      <Plus className="h-3.5 w-3.5" /> New project
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2">
                  <div className="relative xl:col-span-2">
                    <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input placeholder="Search project name, client, ID..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="h-8 text-xs pl-8" />
                  </div>
                  <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="h-9 rounded-md border bg-background px-2 py-1 text-xs leading-5">
                    <option value="all">All test types</option>
                    {typeOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                  <select value={recordsFilter} onChange={(e) => setRecordsFilter(e.target.value)} className="h-9 rounded-md border bg-background px-2 py-1 text-xs leading-5">
                    <option value="all">All record states</option>
                    <option value="with">With records</option>
                    <option value="empty">No records yet</option>
                  </select>
                  <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="h-9 rounded-md border bg-background px-2 py-1 text-xs leading-5">
                    <option value="newest">Sort: Newest</option>
                    <option value="oldest">Sort: Oldest</option>
                    <option value="name">Sort: Name</option>
                    <option value="records">Sort: Most records</option>
                  </select>
                  <Button
                    type="button"
                    variant={showDeleted ? "secondary" : "outline"}
                    size="sm"
                    className="h-9 text-xs"
                    onClick={() => { setShowDeleted((v) => !v); setCurrentPage(1); }}
                  >
                    {showDeleted ? "Showing trash" : "Show trash"}
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="px-3 pb-3 pt-0 sm:px-4 sm:pb-4">
              {isLoading && projects.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 gap-2">
                  <Loader2 className="h-8 w-8 animate-spin text-primary" />
                  {loadProgress && <p className="text-xs text-muted-foreground">{loadProgress}</p>}
                </div>
              ) : filteredProjects.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center mb-3"><Layers className="h-6 w-6 text-muted-foreground" /></div>
                  <p className="text-lg font-medium text-foreground mb-1">{showDeleted ? "No deleted projects" : (projects.length === 0 ? "No projects yet" : "No projects found")}</p>
                  <p className="text-sm text-muted-foreground mb-4">{projects.length === 0 ? "Create a new project to get started." : "Try adjusting your search or filters."}</p>
                  {projects.length === 0 && <Button onClick={handleNewProject} className="gap-2" size="sm"><Plus className="h-4 w-4" />Create First Project</Button>}
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/40 hover:bg-muted/40">
                          <TableHead className="h-8 px-2 text-[10px] font-semibold tracking-wide text-muted-foreground">PROJECT</TableHead>
                          <TableHead className="hidden h-8 px-2 text-[10px] font-semibold tracking-wide text-muted-foreground sm:table-cell">DATE CREATED</TableHead>
                          <TableHead className="hidden h-8 px-2 text-center text-[10px] font-semibold tracking-wide text-muted-foreground sm:table-cell">TEST TYPE</TableHead>
                          <TableHead className="hidden h-8 px-2 text-center text-[10px] font-semibold tracking-wide text-muted-foreground sm:table-cell">RECORDS</TableHead>
                          <TableHead className="h-8 px-2 text-right text-[10px] font-semibold tracking-wide text-muted-foreground">ACTION</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {paginatedProjects.map((project) => {
                          const canResume = project.test_type === "grading";
                          return (
                            <TableRow key={project.id} className={`border-b last:border-0 hover:bg-muted/50 ${showDeleted ? "" : "cursor-pointer"}`} onClick={() => { if (!showDeleted) handleOpenProject(project.id); }}>
                              <TableCell className="px-2 py-1.5">
                                <div>
                                  <p className="text-xs font-medium leading-4">{project.name}</p>
                                  <p className="text-[10px] leading-3 text-muted-foreground">#{project.id} · {project.client_name || "No client"}</p>
                                  <p className="text-[10px] leading-3 text-muted-foreground sm:hidden">{formatDate(project.created_at)} · {project.testTypeLabel} · {project.records} record{project.records === 1 ? "" : "s"}</p>
                                </div>
                              </TableCell>
                              <TableCell className="hidden px-2 py-1.5 text-xs sm:table-cell">{formatDate(project.created_at)}</TableCell>
                              <TableCell className="hidden px-2 py-1.5 text-center text-xs font-medium sm:table-cell">
                                <span className="inline-flex min-w-5 justify-center rounded-sm bg-muted px-1.5 py-0.5 text-[10px] leading-none">{project.testTypeLabel}</span>
                              </TableCell>
                              <TableCell className="hidden px-2 py-1.5 text-center font-medium sm:table-cell">
                                <span className={project.records > 0 ? "inline-flex min-w-5 justify-center rounded-sm bg-muted px-1 py-0.5 text-[10px] leading-none" : "inline-flex min-w-5 justify-center rounded-sm border border-amber-300 bg-amber-50 px-1 py-0.5 text-[10px] leading-none text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-400"} title={project.records > 0 ? "Saved test result rows" : "No test results saved yet"}>
                                  {project.records}
                                </span>
                              </TableCell>
                              <TableCell className="px-2 py-1.5 text-right">
                                <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                                  {showDeleted ? (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="h-7 px-2.5 text-[11px]"
                                      onClick={() => void handleRestoreProject(project)}
                                      disabled={isRestoringId === Number(project.id)}
                                    >
                                      {isRestoringId === Number(project.id) ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : null}
                                      Restore
                                    </Button>
                                  ) : (
                                    <>
                                      {canResume && (
                                        <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px] hidden md:inline-flex" onClick={() => handleResumeLatestTest(project.id)} title="Open latest grading test">
                                          <FlaskConical className="h-3.5 w-3.5 mr-1" /> Resume
                                        </Button>
                                      )}
                                      <Button variant="outline" size="sm" className="h-7 px-2.5 text-[11px]" onClick={() => handleOpenProject(project.id)}>Open →</Button>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                                        title={project.records > 0 ? "Delete test results first" : "Move to trash"}
                                        onClick={() => requestDeleteProject(project)}
                                        disabled={project.records > 0}
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </Button>
                                    </>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  {totalPages > 1 && (
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-t pt-2">
                      <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                        <span>{startIndex + 1}-{Math.min(endIndex, filteredProjects.length)} of {filteredProjects.length}</span>
                        <label className="ml-2">Rows</label>
                        <select value={String(itemsPerPage)} onChange={(e) => setItemsPerPage(Number(e.target.value) || 10)} className="h-8 rounded-md border bg-background px-1.5 py-0.5 text-[10px] leading-4">
                          <option value="10">10</option>
                          <option value="20">20</option>
                          <option value="50">50</option>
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
            <AlertDialogTitle>Move project to trash?</AlertDialogTitle>
            <AlertDialogDescription>
              This will move project <span className="font-semibold">"{deleteTarget?.name}"</span> (#{deleteTarget?.id}) to trash.
              Projects with test results cannot be moved to trash until their test results are removed. You can restore it later from the Trash view.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); void handleDeleteProject(); }} disabled={isDeleting} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {isDeleting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Moving...</> : "Move to trash"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default Projects;
