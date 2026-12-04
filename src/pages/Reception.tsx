import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { listRecords, listReceptionConsignments, processReceptionToProject } from "@/lib/api";
import type { ApiProjectRow } from "@/types/api";
import { toast } from "sonner";
import { AlertTriangle, CalendarClock, Plus, Search, ArrowRight, CheckCircle, ChevronDown, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import {
  RECEPTION_STATUS_LABELS,
  consignmentIsOnHold,
  consignmentMaterial,
  cubeDueDates,
  type ReceptionConsignmentInput,
  getPrimaryTestTypeFromConsignment,
  getTestTypesFromConsignment,
  isReceptionFullyProcessed,
  intakeTestWarning,
  pendingReceptionPairs,
  receptionSummary,
  receptionTestCodeToTestType,
} from "@/lib/reception";

const TEST_TYPE_LABELS: Record<string, string> = {
  atterberg: "Atterberg Limits",
  proctor: "Proctor / Compaction",
  grading: "Particle Size Distribution",
  compressive: "Concrete Compressive",
  coring: "Concrete Coring",
};

const ReceptionPage: React.FC = () => {
  const navigate = useNavigate();
  const [consignments, setConsignments] = useState<ReceptionConsignmentInput[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedConsignmentId, setSelectedConsignmentId] = useState<string | null>(null);
  const [processingTestType, setProcessingTestType] = useState<string | null>(null);
  const [expandedRcNos, setExpandedRcNos] = useState<Set<string>>(() => new Set());
  const [showProcessed, setShowProcessed] = useState(false);
  const toggleExpanded = (rcNo: string) =>
    setExpandedRcNos((current) => {
      const next = new Set(current);
      if (next.has(rcNo)) next.delete(rcNo);
      else next.add(rcNo);
      return next;
    });
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    let cancelled = false;
    listReceptionConsignments()
      .then((data) => {
        if (!cancelled) setConsignments(data);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleProcessToProject = async (consignment: ReceptionConsignmentInput, testType: string) => {
    setProcessingTestType(testType);
    try {
      // Determine material based on test type
      const material = (testType === 'compressive' || testType === 'coring') ? 'concrete' : 'soil';
      sessionStorage.setItem('reception_rcno', consignment.rcNo);
      // Store full reception data for the wizard to display in the summary
      try {
        sessionStorage.setItem('reception_handoff_data', JSON.stringify({
          rcNo: consignment.rcNo,
          testType,
          material,
          client: consignment.client || '',
          project: consignment.project || '',
          clientRef: consignment.clientRef || '',
          jobNo: consignment.jobNo || '',
          receivedAt: consignment.receivedAt || '',
          deliveredBy: consignment.deliveredBy || '',
          receivedBy: consignment.receivedBy || '',
          sampleCount: consignment.samples ? consignment.samples.length : 0,
        }));
      } catch (e) {
        console.error('Failed to store reception data:', e);
      }
      // Navigate to record wizard; reception is marked processed only after the project is saved.
      window.location.href = '/#/record?material=' + encodeURIComponent(material) + '&test=' + encodeURIComponent(testType) + '&rcNo=' + encodeURIComponent(consignment.rcNo) + '&from=reception';
      toast.success(`${TEST_TYPE_LABELS[testType] || testType} ready for ${consignment.rcNo}.`);
    } catch (error) {
      toast.error(`Failed to prepare ${TEST_TYPE_LABELS[testType] || testType}: ${error.message || "Unknown error"}`);
    } finally {
      setProcessingTestType(null);
    }
  };

  const totalSummary = useMemo(() => {
    if (consignments.length === 0) return { samples: 0, tests: 0, onHold: 0, heldTests: 0 };
    const allSamples = consignments.flatMap((c) => c.samples || []);
    return receptionSummary(allSamples);
  }, [consignments]);
  const dueTodayJobs = useMemo(() => {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    return consignments.filter((consignment) => {
      if (!consignment.cubeCastDate) return false;
      const dueDates = cubeDueDates(consignment.cubeCastDate);
      return dueDates.sevenDay === today || dueDates.twentyEightDay === today;
    }).length;
  }, [consignments]);
  const sortedConsignments = useMemo(() => [...consignments].sort((a, b) => {
    const aReceived = Date.parse(a.receivedAt || "");
    const bReceived = Date.parse(b.receivedAt || "");
    if (Number.isFinite(aReceived) && Number.isFinite(bReceived) && aReceived !== bReceived) {
      return bReceived - aReceived;
    }
    if (Number.isFinite(aReceived) !== Number.isFinite(bReceived)) return Number.isFinite(bReceived) ? 1 : -1;
    return b.rcNo.localeCompare(a.rcNo, undefined, { numeric: true });
  }), [consignments]);
  const processedConsignments = sortedConsignments.filter((consignment) =>
    consignment.status === "processed" || isReceptionFullyProcessed(consignment),
  );
  const visibleConsignments = sortedConsignments.filter((consignment) =>
    showProcessed || (consignment.status !== "processed" && !isReceptionFullyProcessed(consignment)),
  );
  const pageSize = 10;
  const pageCount = Math.ceil(visibleConsignments.length / pageSize);
  const pageStart = (currentPage - 1) * pageSize;
  const pagedConsignments = visibleConsignments.slice(pageStart, pageStart + pageSize);

  if (loading) {
    return <div className="p-8 text-center">Loading reception data...</div>;
  }

  return (
    <div className="p-8">
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-xl font-bold">Sample Reception Dashboard</h1>
        <Button onClick={() => navigate("/reception/new")} className="ml-auto gap-2">
          <Plus className="h-4 w-4" />
          Log new consignment
        </Button>
      </div>

      <Card className="mb-8 shadow-lg border-l-4 border-blue-500">
        <CardHeader>
          <CardTitle className="text-lg">Reception Summary</CardTitle>
          <CardDescription>Total samples received across all consignments.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-3 text-center sm:grid-cols-3 lg:grid-cols-5">
          <div className="flex min-h-20 flex-col justify-center rounded-md border bg-gray-50 p-2">
            <p className="text-xl font-semibold text-blue-700">{totalSummary.samples}</p>
            <p className="text-sm text-gray-500">Total Samples</p>
          </div>
          <div className="flex min-h-20 flex-col justify-center rounded-md border bg-gray-50 p-2">
            <p className="text-xl font-semibold text-blue-700">{totalSummary.tests}</p>
            <p className="text-sm text-gray-500">Total Tests</p>
          </div>
          <div className="flex min-h-20 flex-col justify-center rounded-md border bg-gray-50 p-2">
            <p className="text-xl font-semibold text-red-700">{totalSummary.onHold}</p>
            <p className="text-sm text-gray-500">On Hold Samples</p>
          </div>
          <div className="flex min-h-20 flex-col justify-center rounded-md border bg-gray-50 p-2">
            <p className="text-xl font-semibold text-orange-700">{totalSummary.heldTests}</p>
            <p className="text-sm text-gray-500">Tests on Hold</p>
          </div>
          <div className="flex min-h-20 flex-col justify-center rounded-md border bg-gray-50 p-2">
            <p className="text-xl font-semibold text-amber-700">{dueTodayJobs}</p>
            <p className="text-sm text-gray-500">Cubes due today</p>
            <p className="text-xs text-gray-500">across {dueTodayJobs} jobs</p>
          </div>
        </CardContent>
      </Card>
       
      <div className="mb-6 p-4 border-l-4 border-yellow-500 bg-yellow-50 text-yellow-800">
        <div className="flex items-center">
          <AlertTriangle className="w-5 h-5 mr-3 flex-shrink-0" />
          <div>
            <p className="font-semibold">Intake Warning:</p>
            <p className="text-sm">{intakeTestWarning(consignments[0] || { samples: [], projectId: null, processedProjects: [] } || {}) || "All tests appear mapped to project types."}</p>
          </div>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Consignments ({visibleConsignments.length}{showProcessed ? "" : ` of ${consignments.length}`})</h2>
        {processedConsignments.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            aria-pressed={showProcessed}
            onClick={() => {
              setShowProcessed((visible) => !visible);
              setCurrentPage(1);
            }}
          >
            {showProcessed ? "Hide" : "Show"} processed ({processedConsignments.length})
          </Button>
        )}
      </div>

      <div className="space-y-2">
        {pagedConsignments.length === 0 && (
          <p className="rounded-md border border-dashed px-3 py-4 text-sm text-muted-foreground">
            No consignments to show.
          </p>
        )}
        {pagedConsignments.map((consignment) => {
          const testTypes = getTestTypesFromConsignment(consignment);
          const processedProjects = consignment.processedProjects || [];
          const pending = pendingReceptionPairs(consignment);
          const isExpanded = expandedRcNos.has(consignment.rcNo);
          
          // Group pending pairs by test type
          const pendingByType = new Map<string, typeof pending>();
          for (const pair of pending) {
            if (!pendingByType.has(pair.testType)) pendingByType.set(pair.testType, []);
            pendingByType.get(pair.testType)!.push(pair);
          }

          // For each test type, calculate progress
          const testTypeProgress = Array.from(testTypes).map((testType) => {
            const processed = processedProjects.find((p) => p.testType === testType);
            const pendingPairs = pendingByType.get(testType) || [];
            const totalPairs = processed ? processed.pairKeys.length + pendingPairs.length : pendingPairs.length;
            const completedPairs = processed ? processed.pairKeys.length : 0;
            const progress = totalPairs > 0 ? Math.round((completedPairs / totalPairs) * 100) : 0;
            
            return {
              testType,
              label: TEST_TYPE_LABELS[testType] || testType,
              processed,
              pendingPairs,
              totalPairs,
              completedPairs,
              progress,
              isProcessing: processingTestType === testType,
            };
          });

          return (
            <Card
              key={consignment.rcNo}
              className="shadow-sm cursor-pointer transition-shadow hover:shadow-md"
              role="button"
              tabIndex={0}
              aria-expanded={isExpanded}
              onClick={() => toggleExpanded(consignment.rcNo)}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  toggleExpanded(consignment.rcNo);
                }
              }}
            >
              <CardHeader className="flex flex-row justify-between items-center space-y-0">
                <CardTitle className="text-sm">
                  {consignment.rcNo} - {consignmentMaterial(consignment)}
                </CardTitle>
                <div className="flex items-center gap-3">
                  <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${
                    consignment.status === 'processed' ? 'bg-green-100 text-green-800' :
                    consignment.status === 'on-hold' ? 'bg-red-100 text-red-800' :
                    'bg-blue-100 text-blue-800'
                  }`}>
                    {RECEPTION_STATUS_LABELS[consignment.status] || 'Unknown'}
                  </span>
                  {testTypeProgress.length > 0 && testTypeProgress.some(tp => !tp.processed && tp.pendingPairs.length > 0) && (
                    <div className="flex items-center gap-2">
                      {testTypeProgress.filter(tp => !tp.processed && tp.pendingPairs.length > 0).length === 1 ? (
                        <Button
                          size="sm"
                          variant="default"
                          onClick={(e) => {
                            e.stopPropagation();
                            const tp = testTypeProgress.find(t => !t.processed && t.pendingPairs.length > 0);
                            if (tp) handleProcessToProject(consignment, tp.testType);
                          }}
                          disabled={testTypeProgress.some(tp => tp.isProcessing)}
                          className="gap-1"
                        >
                          <ArrowRight className="h-3 w-3" />
                          Process
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="default"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleProcessAllTestTypes(consignment);
                          }}
                          disabled={testTypeProgress.some(tp => tp.isProcessing)}
                          className="gap-1"
                        >
                          <ArrowRight className="h-3 w-3" />
                          Process All
                        </Button>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    aria-label={isExpanded ? 'Collapse consignment' : 'Expand consignment'}
                    aria-expanded={isExpanded}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleExpanded(consignment.rcNo);
                    }}
                    className="rounded-md p-1 text-muted-foreground hover:bg-muted"
                  >
                    <ChevronDown className={`h-4 w-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                  </button>
                </div>
              </CardHeader>
              {isExpanded && (
              <CardContent className="space-y-4">
                <div className="flex justify-between text-sm text-gray-600">
                  <span>Samples:</span>
                  <span className="font-medium">{consignment.samples?.length || 0}</span>
                </div>
                <div className="flex justify-between text-sm text-gray-600">
                  <span>Tests:</span>
                  <span className="font-medium">{consignment.samples?.reduce((sum, s) => sum + s.tests.length, 0) || 0}</span>
                </div>
                <div className="flex justify-between text-sm text-gray-600">
                  <span>On Hold:</span>
                  <span className="font-medium text-red-600">{consignmentIsOnHold(consignment) ? 'Yes' : 'No'}</span>
                </div>

                {/* Test Type Progress Section */}
                {testTypeProgress.length > 0 && (
                  <div className="border-t pt-4">
                    <h4 className="text-sm font-semibold text-gray-700 mb-3">Test Types & Progress</h4>
                    <div className="space-y-3">
                      {testTypeProgress.map((tp) => (
                        <div key={tp.testType} className="border rounded-lg p-3 bg-gray-50">
                          <div className="flex items-center justify-between mb-2">
                            <span className="font-medium text-gray-900">{tp.label}</span>
                            <div className="flex items-center gap-2">
                              <span className="text-xs text-gray-500">
                                {tp.completedPairs}/{tp.totalPairs} sample×test pairs
                              </span>
                              {tp.processed && (
                                <CheckCircle className="w-4 h-4 text-green-500" title="Project created" />
                              )}
                            </div>
                          </div>
                          <div className="h-2 bg-gray-200 rounded-full overflow-hidden">
                            <div 
                              className={`h-full rounded-full transition-all duration-300 ${
                                tp.progress === 100 ? 'bg-green-500' : 'bg-blue-500'
                              }`}
                              style={{ width: `${tp.progress}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between mt-2">
                            <span className="text-xs text-gray-500">{tp.progress}% complete</span>
                            {!tp.processed && tp.pendingPairs.length > 0 && !tp.isProcessing && (
                              <Button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleProcessToProject(consignment, tp.testType);
                                }}
                                disabled={tp.isProcessing}
                                className="gap-1 h-10 w-36"
                              >
                                {tp.isProcessing ? (
                                  <>
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                    Processing...
                                  </>
                                ) : (
                                  <>
                                    <ArrowRight className="h-3 w-3" />
                                    Process
                                  </>
                                )}
                              </Button>
                            )}
                            {tp.isProcessing && (
                              <span className="text-xs text-blue-600 flex items-center gap-1">
                                <Loader2 className="h-3 w-3 animate-spin" />
                                Processing...
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}



                {/* Log Consignment Link */}
                <Button
                  variant="warning"
                  onClick={(e) => {
                    e.stopPropagation();
                    navigate(`/reception/${encodeURIComponent(consignment.rcNo)}`);
                  }}
                  className="ml-auto mr-[13px] mt-3 flex min-h-10 w-36 whitespace-normal py-2 text-center"
                >
                  View/Log Consignment
                </Button>
              </CardContent>
              )}
            </Card>
          );
        })}
      </div>
      {pageCount > 1 && (
        <div className="mt-4 flex items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">
            Showing {pageStart + 1}–{Math.min(pageStart + pageSize, visibleConsignments.length)} of {visibleConsignments.length}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              aria-label="Previous page"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((page) => page - 1)}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span aria-live="polite">Page {currentPage} of {pageCount}</span>
            <Button
              variant="outline"
              size="sm"
              aria-label="Next page"
              disabled={currentPage === pageCount}
              onClick={() => setCurrentPage((page) => page + 1)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};

export default ReceptionPage;
