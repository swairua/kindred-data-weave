import { type FormEvent, useCallback, useContext, useEffect, useMemo, useState, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Input } from "@/components/ui/input";
import { ProjectContext } from "@/context/ProjectContext";
import { useTestData } from "@/context/TestDataContext";
import { useSessionKeepAlive } from "@/hooks/useSessionKeepAlive";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { type ApiProjectRow } from "@/types/api";
import { toast } from "sonner";
import {
  ChevronDown,
  Eye,
  EyeOff,
  Layers,
  FileText,
  FlaskConical,
  Hammer,
  LayoutDashboard,
  Loader2,
  LogOut,
  Mountain,
  TestTubeDiagonal,
  History,
  Plus,
} from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import Dashboard from "@/pages/Dashboard";
import Reports from "@/pages/Reports";
import Admin from "@/pages/Admin";
import { TestAccordionProvider, useTestAccordion } from "@/context/TestAccordionContext";

import type { NavigationView } from "@/components/Navigation";
import { fetchCurrentUser, loginUser, logoutUser, type ApiUser, listRecords, fetchFullProject, debugAuthState, debugApiConnectivity } from "@/lib/api";
import { registerAllTests } from "@/lib/testRegistration";
import { registry } from "@/lib/testRegistry";
import { isTestEnabled } from "@/lib/testDefinitions";
import { useNavigationLoading } from "@/context/NavigationLoadingContext";
import { TestErrorBoundary } from "@/components/ui/TestErrorBoundary";
import RecordWorkflowBar from "@/components/RecordWorkflowBar";
import { useCompanyDetails } from "@/hooks/useCompanyDetails";


// Initialize test registry once on module load
registerAllTests();

interface IndexProps {
  initialTab?: string;
}

type AuthStatus = "authenticated" | "unauthenticated";

type TestCategory = "soil" | "concrete" | "rock" | "special";

// Project row plus the optional metadata columns the projects table may return.
type ProjectRecord = ApiProjectRow & {
  lab_organization?: string | null;
  date_reported?: string | null;
  checked_by?: string | null;
  contractor?: string | null;
  county?: string | null;
};

// Inner component that uses the accordion context
const TestsViewContent = ({
  initialTab,
  onSaveSuccess,
}: {
  initialTab?: string;
  onSaveSuccess?: () => void;
}) => {
  const testData = useTestData();
  const location = useLocation();
  const navigate = useNavigate();
  const hashTestKey = location.hash.slice(1).split("&", 1)[0];
  const queryTestKey = new URLSearchParams(location.search).get("testKey") || "";
  const routeTestKey = queryTestKey || hashTestKey;
  const isReceptionOrigin = new URLSearchParams(location.search).get("fromReception") === "1";
  const resultIdParam = new URLSearchParams(location.search).get("resultId") || new URLSearchParams(location.hash.split("?")[1] || "").get("resultId");
  if (routeTestKey && !registry.hasTest(routeTestKey)) {
    registerAllTests();
  }
  const { setOpenTestKey } = useTestAccordion();
  const projectCtx = useContext(ProjectContext);

  const isTestKey = routeTestKey !== "" && (
    registry.hasTest(routeTestKey)
    || Object.prototype.hasOwnProperty.call(testData.tests, routeTestKey)
  );

  const isFocusedMode = !isReceptionOrigin && !!routeTestKey && (isTestKey || !/^\d+$/.test(routeTestKey));

  console.log(`[Index] ============ ROUTING LOGIC DEBUG ============`);
  console.log(`[Index] location.hash: "${location.hash}"`);
  console.log(`[Index] location.search: "${location.search}"`);
  console.log(`[Index] location.pathname: "${location.pathname}"`);
  console.log(`[Index] routeTestKey: "${routeTestKey}"`);
  console.log(`[Index] isTestKey: ${isTestKey} (testData.tests has ${Object.keys(testData.tests).length} tests)`);
  console.log(`[Index] isFocusedMode: ${isFocusedMode}`);
  console.log(`[Index] ============ DECISION: ${isFocusedMode ? 'ðŸ”¶ FOCUSED MODE' : 'ðŸ”² NORMAL TEST VIEW'} ============`);

  // Open the selected test route, including reception-origin records.
  useEffect(() => {
    console.log("[Index] accordion effect", {routeTestKey, isTestKey, isReceptionOrigin});
    if (isTestKey && routeTestKey) {
      setOpenTestKey(routeTestKey);
    } else if (isReceptionOrigin) {
      setOpenTestKey(null);
    }
  }, [routeTestKey, isTestKey, isReceptionOrigin, setOpenTestKey]);

  // Group tests by category
  const testsByCategory = useMemo(() => {
    const categories: Record<TestCategory, { key: string; name: string; sortOrder: number }[]> = {
      soil: [],
      concrete: [],
      rock: [],
      special: [],
    };

    // Iterate through test data and build categories
    for (const [testKey, testSummary] of Object.entries(testData.tests)) {
      // Only enabled tests are part of the catalogue. A disabled test is not offered
      // and must not appear under any class.
      if (!isTestEnabled(testSummary)) {
        continue;
      }

      const category = testSummary.category as TestCategory;
      if (categories[category]) {
        categories[category].push({
          key: testKey,
          name: testSummary.name,
          sortOrder: testSummary.sortOrder || 0,
        });
      }
    }

    // Sort within each category by sortOrder
    for (const category of Object.keys(categories) as TestCategory[]) {
      categories[category].sort((a, b) => a.sortOrder - b.sortOrder);
    }

    return categories;
  }, [testData.tests]);

  // The three classes the lab offers, stacked in a vertical list.
  const CATEGORY_SECTIONS: { category: TestCategory; title: string }[] = [
    { category: "soil", title: "Soil Tests" },
    { category: "concrete", title: "Concrete Tests" },
    { category: "rock", title: "Rock Tests" },
  ];

  const renderCategorySection = (category: TestCategory, title: string) => {
    const tests = testsByCategory[category];
    return (
      <section key={category} className="space-y-3">
        <div className="flex items-baseline gap-2 border-b border-border pb-1">
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          <span className="text-xs text-muted-foreground">
            {tests.length} test{tests.length === 1 ? "" : "s"}
          </span>
        </div>
        {tests.length === 0 ? (
          <Card>
            <CardContent className="pt-6">
              <p className="text-sm text-muted-foreground">No tests available for this category</p>
            </CardContent>
          </Card>
        ) : (
          tests.map((test) => {
            const TestComponent = registry.getTest(test.key);
            if (!TestComponent) {
              return null;
            }
            return (
              <TestErrorBoundary key={test.key} testKey={test.key} onError={(err) => toast.error(`${test.label} test error: ${err.message}`)}>
                <TestComponent testKey={test.key} />
              </TestErrorBoundary>
            );
          })
        )}
      </section>
    );
  };

  // In focused mode: show only the selected test
  if (isFocusedMode) {
    const testKey = routeTestKey;
    const TestComponent = registry.getTest(testKey);
    if (!TestComponent) {
      console.warn(`[Index] Test component not found for key: "${testKey}"`);
      return (
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Test component not available: {testKey}</p>
          </CardContent>
        </Card>
      );
    }
    return (
      <div className="space-y-3">
        <RecordWorkflowBar
          resultId={resultIdParam}
          currentUserName=""
        />
        <TestErrorBoundary testKey={testKey} onError={(err) => toast.error(`Test error: ${err.message}`)}>
          <TestComponent testKey={testKey} />
        </TestErrorBoundary>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {CATEGORY_SECTIONS.map((section) => renderCategorySection(section.category, section.title))}
    </div>
  );
};

// Component to render tests dynamically from registry
const TestsView = ({
  initialTab,
  onSaveSuccess,
}: {
  initialTab?: string;
  onSaveSuccess?: () => void;
}) => {
  const location = useLocation();
  const isReceptionOrigin = new URLSearchParams(location.search).get("fromReception") === "1";
  const hashTestKey = location.hash.slice(1).split("&", 1)[0];
  const resultIdParam = new URLSearchParams(location.search).get("resultId") || new URLSearchParams(location.hash.split("?")[1] || "").get("resultId");

  return (
    <TestAccordionProvider
      key={isReceptionOrigin ? "reception" : "standard"}
      initialOpenTestKey={isReceptionOrigin ? (hashTestKey || "proctor") : "proctor"}
    >
      <TestsViewContent
        initialTab={initialTab}
        onSaveSuccess={onSaveSuccess}
      />
    </TestAccordionProvider>
  );
};

const Index = ({ initialTab }: IndexProps) => {
  const location = useLocation();
  const navigate = useNavigate();
  const testData = useTestData();
  const isTestsPage = location.pathname === "/tests";
  const isReportsPage = location.pathname === "/reports";
  const isAdminPage = location.pathname === "/admin";
  const [view, setView] = useState<NavigationView>(
    isAdminPage ? "admin" : isReportsPage ? "reports" : isTestsPage ? "tests" : "dashboard",
  );
  const [projectName, setProjectName] = useState("");
  const [clientName, setClientName] = useState("");
  const [projectDate, setProjectDate] = useState<string | undefined>(undefined);
  const [currentProjectId, setCurrentProjectId] = useState<number | null>(null);
  // Default to unauthenticated to show login immediately, then check session in background
  const [authStatus, setAuthStatus] = useState<AuthStatus>("unauthenticated");
  const [isCheckingAuth, setIsCheckingAuth] = useState(true); // Track if session restoration is in progress
  const [currentUser, setCurrentUser] = useState<ApiUser | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmittingLogin, setIsSubmittingLogin] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const company = useCompanyDetails();
  const [projectHistory, setProjectHistory] = useState<ApiProjectRow[]>([]);
  const [isLoadingProjects, setIsLoadingProjects] = useState(false);
  const [showSaveSuccess, setShowSaveSuccess] = useState(false);
  const loadedProjectIdRef = useRef<number | null>(null); // Track which project ID we've already loaded
  const saveSuccessTimeoutRef = useRef<NodeJS.Timeout | null>(null); // Track success notification timeout

  const today = new Date().toISOString().split("T")[0];

  const isAuthenticated: boolean = authStatus === "authenticated";

  // Initialize from TestDataContext metadata (set by wizard)
  useEffect(() => {
    if (testData.projectMetadata.projectName && !projectName) {
      setProjectName(testData.projectMetadata.projectName);
    }
    if (testData.projectMetadata.clientName && !clientName) {
      setClientName(testData.projectMetadata.clientName);
    }
    if (testData.projectMetadata.projectDate && !projectDate) {
      setProjectDate(testData.projectMetadata.projectDate);
    }
    if (testData.currentProjectId && !currentProjectId) {
      setCurrentProjectId(testData.currentProjectId);
    }
  }, [testData.projectMetadata.projectName, testData.projectMetadata.clientName, testData.projectMetadata.projectDate, testData.currentProjectId, projectName, clientName, projectDate, currentProjectId]);

  // Enable debug logging via URL param (?debug=1)
  const debugMode = new URLSearchParams(location.search).get("debug") === "1";
  const log = useCallback((msg: string, ...args: unknown[]) => {
    if (debugMode) console.log(msg, ...args);
  }, [debugMode]);
  const warn = useCallback((msg: string, ...args: unknown[]) => {
    if (debugMode) console.warn(msg, ...args);
  }, [debugMode]);

  // Initialize auth state - restore session if available
  useEffect(() => {
    log("[Index] Page mounted - attempting to restore session");
    const restoreSession = async () => {
      try {
        // Use a generous timeout for session check (15 seconds) to account for slower API responses
        const user = await fetchCurrentUser(15000);
        if (user) {
          log("[Index] Session restored, user:", user.name);
          setCurrentUser(user);
          setAuthStatus("authenticated");
        } else {
          log("[Index] No active session - user is unauthenticated (fetchCurrentUser returned null)");
          setCurrentUser(null);
          setAuthStatus("unauthenticated");
        }
      } catch (error) {
        log("[Index] No active session - user is unauthenticated:", error instanceof Error ? error.message : error);
        setCurrentUser(null);
        setAuthStatus("unauthenticated");
        // Don't navigate here - let the route protection effect handle redirects
      } finally {
        setIsCheckingAuth(false);
      }
    };
    restoreSession();
  }, [log]);

  // Keep session alive while authenticated to prevent backend timeout
  // Pings every 5 minutes to refresh the session on backend
  useSessionKeepAlive(authStatus === "authenticated");

  useEffect(() => {
    log("[Index] authStatus changed to:", authStatus);
  }, [authStatus, log]);

  // Protect routes - redirect unauthenticated users away from protected pages
  // Skip redirect while checking auth to avoid premature redirect before session is restored
  useEffect(() => {
    if (isCheckingAuth) {
      log("[Index] Skipping route protection - still checking auth status");
      return;
    }

    const protectedRoutes = ["/tests", "/reports", "/admin"];
    const isProtectedRoute = protectedRoutes.includes(location.pathname) || location.pathname.startsWith("/tests/");

    // Only redirect if auth check is complete AND user is confirmed unauthenticated
    if (isProtectedRoute && !isAuthenticated && !isCheckingAuth) {
      log("[Index] Redirecting unauthenticated user from protected route:", location.pathname);
      navigate("/", { replace: true });
    }
  }, [location.pathname, isAuthenticated, isCheckingAuth, navigate, log]);

  // Sync view state with URL changes
  useEffect(() => {
    if (isAdminPage) {
      setView("admin");
    } else if (isReportsPage) {
      setView("reports");
    } else if (isTestsPage) {
      setView("tests");
    } else {
      setView("dashboard");
    }
  }, [location.pathname, isAdminPage, isReportsPage, isTestsPage]);

  const { updateProgress, completeNavigation } = useNavigationLoading();

  // Load project from query parameter or hash when on /tests page with numeric value
  useEffect(() => {
    // Only process on /tests page
    if (!isTestsPage) {
      return;
    }

    // Get project ID from query parameters
    const searchParams = new URLSearchParams(location.search);
    const projectIdFromQuery = searchParams.get("projectId");
    const fromProjectParam = searchParams.get("fromProject");
    const projectIdParam = projectIdFromQuery ? parseInt(projectIdFromQuery, 10) : null;
    const fromProjectId = fromProjectParam ? parseInt(fromProjectParam, 10) : null;

    // Prioritize: projectId query param > fromProject query param > hash
    let projectIdToLoad: number | null = null;
    let source = "";

    if (projectIdParam !== null) {
      projectIdToLoad = projectIdParam;
      source = "query parameter";
    } else if (fromProjectId !== null) {
      projectIdToLoad = fromProjectId;
      source = "fromProject parameter";
    } else {
      const hash = location.hash.slice(1); // Remove '#'
      const isNumericHash = hash && /^\d+$/.test(hash);
      if (isNumericHash) {
        projectIdToLoad = parseInt(hash, 10);
        source = "hash";
      }
    }

    if (!projectIdToLoad) {
      return;
    }

    // Skip if we've already successfully loaded this project
    if (loadedProjectIdRef.current === projectIdToLoad) {
      return;
    }

    log(`[Index] Loading project ${projectIdToLoad} from ${source}...`);

    // Load the project
    const loadProjectFromSource = async () => {
      try {
        updateProgress(10);
        // Check if project data was already preloaded by RecordTestWizard
        // (it updates testData.projectMetadata immediately)
        const hasPreloadedData = testData.projectMetadata.projectName && currentProjectId === projectIdToLoad;

        if (hasPreloadedData) {
          log(`[Index] Project ${projectIdToLoad} already preloaded in testData context`);
          // Data is already in state from RecordTestWizard, just mark as loaded
          log(`[Index] Successfully synced project from preload: ${testData.projectMetadata.projectName}`);
          loadedProjectIdRef.current = projectIdToLoad;
          completeNavigation();
          return;
        }

        updateProgress(30);
        // Fetch full project data from API for complete metadata
        let fullProject: ProjectRecord | undefined;
        try {
          log(`[Index] Fetching full project data for ID ${projectIdToLoad}...`);
          fullProject = await fetchFullProject(projectIdToLoad);
        } catch (error) {
          log(`[Index] Full project fetch failed, falling back to listRecords...`);
          // Fallback: fetch from listRecords if full project fetch fails
          let project = projectHistory.find((p) => p.id === projectIdToLoad);
          if (!project) {
            const response = await listRecords<ApiProjectRow>("projects", { limit: 100 });
            const projects = response.data || [];
            project = projects.find((p) => p.id === projectIdToLoad);
            if (project) {
              setProjectHistory(projects);
            }
          }
          fullProject = project;
        }

        updateProgress(80);

        if (fullProject) {
          setProjectName(fullProject.name);
          setClientName(fullProject.client_name || "");
          setProjectDate(fullProject.project_date || undefined);
          setCurrentProjectId(fullProject.id);
          testData.updateProjectMetadata({
            projectName: fullProject.name,
            clientName: fullProject.client_name || "",
            projectDate: fullProject.project_date || "",
            labOrganization: fullProject.lab_organization || "",
            dateReported: fullProject.date_reported || "",
            checkedBy: fullProject.checked_by || "",
            contractor: fullProject.contractor || "",
            county: fullProject.county || "",
            standard: fullProject.standard || "",
          });
          toast.success(`Loaded project: ${fullProject.name}`);
          log(`[Index] Successfully loaded project: ${fullProject.name}`);
          // Mark as loaded ONLY after successful completion
          loadedProjectIdRef.current = projectIdToLoad;
        } else {
          warn(`[Index] Project ${projectIdToLoad} not found in API response`);
        }
        completeNavigation();
      } catch (error) {
        warn(`[Index] Failed to load project ${projectIdToLoad}:`, error instanceof Error ? error.message : String(error));
        completeNavigation();
      }
    };

    loadProjectFromSource();
  }, [location.hash, location.search, isTestsPage, projectHistory, testData, completeNavigation, log, warn, updateProgress, currentProjectId]);

  // Load project from route parameter when on /tests/:projectId page
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const projectIdFromRoute = location.pathname.match(/^\/tests\/(\d+)$/)?.[1];

    if (!projectIdFromRoute) {
      return;
    }

    const projectIdNum = parseInt(projectIdFromRoute, 10);

    // Skip if we've already successfully loaded this project
    if (loadedProjectIdRef.current === projectIdNum) {
      return;
    }

    log(`[Index] Loading project ${projectIdNum} from route parameter...`);

    // Load the project
    const loadProjectFromRoute = async () => {
      try {
        let project = projectHistory.find((p) => p.id === projectIdNum);

        // If not found in history, fetch from API
        if (!project) {
          log(`[Index] Project ${projectIdNum} not in cached history, fetching from API...`);
          const response = await listRecords<ApiProjectRow>("projects", { limit: 100 });
          const projects = response.data || [];
          project = projects.find((p) => p.id === projectIdNum);
          if (project) {
            setProjectHistory(projects);
          }
        }

        if (project) {
          setProjectName(project.name);
          setClientName(project.client_name || "");
          setProjectDate(project.project_date || undefined);
          setCurrentProjectId(project.id);
          testData.updateProjectMetadata({
            projectName: project.name,
            clientName: project.client_name || "",
            projectDate: project.project_date || "",
            contractor: (project as ProjectRecord).contractor || "",
            county: (project as ProjectRecord).county || "",
            standard: project.standard || "",
          });
          toast.success(`Loaded project: ${project.name}`);
          log(`[Index] Successfully loaded project: ${project.name}`);
          // Mark as loaded ONLY after successful completion
          loadedProjectIdRef.current = projectIdNum;
        } else {
          warn(`[Index] Project ${projectIdNum} not found in API response`);
        }
      } catch (error) {
        warn(`[Index] Failed to load project ${projectIdNum}:`, error instanceof Error ? error.message : String(error));
      }
    };

    loadProjectFromRoute();
  }, [location.pathname, location.search, projectHistory, log, warn, testData]);

  useEffect(() => {
    if (authStatus !== "authenticated") {
      log("[Index] Skipping project history load: not authenticated yet");
      return;
    }

    if (!currentUser) {
      log("[Index] Skipping project history load: no current user");
      return;
    }

    let isMounted = true;

    const loadProjects = async () => {
      try {
        log("[Index] Loading project history from API...");
        log("[Index] Current auth status:", authStatus);
        log("[Index] Current user:", currentUser);
        setIsLoadingProjects(true);
        const response = await listRecords<ApiProjectRow>("projects", { limit: 100 });

        if (!isMounted) {
          log("[Index] Component unmounted before project history response");
          return;
        }

        const projects = response.data || [];
        log(`[Index] Successfully loaded ${projects.length} projects from API`);
        log("[Index] Projects:", projects);
        setProjectHistory(projects);
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);

        // Check if it's a network/API unavailability error
        const isNetworkError = errorMsg.toLowerCase().includes("failed to fetch") ||
                              errorMsg.toLowerCase().includes("unable to reach");

        if (!isNetworkError) {
          warn("[Index] Failed to load project history:", errorMsg);
        } else {
          log("[Index] API server currently unavailable, project history will not load");
        }

        // If it's an authentication error, log additional context
        // Note: Don't auto-logout on 401 from project loading - it's a non-critical background task
        if (errorMsg.includes("401") || errorMsg.includes("Unauthorized")) {
          warn("[Index] âš ï¸ Project loading returned 401 - possible session expiration on backend");
          warn("[Index] Keeping user logged in locally - will retry on next action");
          // Don't auto-logout on background task failures - let the user trigger actions that will refresh the session
        }

        if (isMounted && !isNetworkError) {
          warn("[Index] Project history load failed - will show 'No saved projects'");
        }
        // Silently fail - not critical to operation
      } finally {
        if (isMounted) {
          setIsLoadingProjects(false);
        }
      }
    };

    loadProjects();

    return () => {
      isMounted = false;
    };
  }, [authStatus, currentUser, log, warn]);

  const handleProjectNameChange = useCallback((value: string) => {
    setProjectName(value);
    testData.updateProjectMetadata({ projectName: value });
  }, [testData]);

  const handleClientNameChange = useCallback((value: string) => {
    setClientName(value);
    testData.updateProjectMetadata({ clientName: value });
  }, [testData]);

  const handleMetadataChange = useCallback((key: "labOrganization" | "dateReported" | "checkedBy" | "dateTested" | "testedBy", value: string) => {
    testData.updateProjectMetadata({ [key]: value });
  }, [testData]);

  const handleLoadProject = useCallback(async (projectId: string | number) => {
    const numProjectId = typeof projectId === 'string' ? parseInt(projectId, 10) : projectId;

    // First, try to find it in projectHistory
    let project = projectHistory.find((p) => p.id === numProjectId);

    // If not found in history, fetch it from API
    if (!project) {
      try {
        log(`[Index] Project ${numProjectId} not in history, fetching from API...`);
        const response = await listRecords<ApiProjectRow>("projects", { limit: 100 });
        const projects = response.data || [];
        project = projects.find((p) => p.id === numProjectId);
        if (!project) {
          warn(`[Index] Project ${numProjectId} not found in API response`);
          return;
        }
        // Update projectHistory state for future reference
        setProjectHistory(projects);
      } catch (error) {
        warn(`[Index] Failed to fetch project ${numProjectId}:`, error instanceof Error ? error.message : String(error));
        return;
      }
    }

    setProjectName(project.name);
    setClientName(project.client_name || "");
    setProjectDate(project.project_date || undefined);
    setCurrentProjectId(project.id);
    testData.updateProjectMetadata({
      projectName: project.name,
      clientName: project.client_name || "",
      projectDate: project.project_date || "",
      contractor: (project as ProjectRecord).contractor || "",
      county: (project as ProjectRecord).county || "",
    });
    toast.success(`Loaded project: ${project.name}`);
  }, [projectHistory, log, warn, testData]);

  const handleStartNewProject = useCallback(() => {
    const timestamp = new Date().toISOString();
    log(`[Index] ${timestamp} === START NEW PROJECT ===`);
    log("[Index] Clearing project data but PRESERVING user session");

    // Clear form fields
    setProjectName("");
    setClientName("");
    setProjectDate(undefined);
    setCurrentProjectId(null);

    // Clear project-related localStorage (BUT NOT session token)
    log("[Index] Removing project state from localStorage...");
    [
      "atterbergProjectState",
      "enhancedAtterbergTests",
      "lab_draft:AtterbergProject",
    ].forEach((key) => localStorage.removeItem(key));
    // âœ“ FIXED: Do NOT clear session token when starting a new project
    // The user should remain logged in with a fresh project state

    // Reset all test data context
    testData.resetProjectData();

    // Dispatch custom event for components to listen to (e.g., AtterbergTest)
    window.dispatchEvent(new CustomEvent("resetProject"));

    toast.success("New project started - form cleared and data reset");

    log(`[Index] ${timestamp} New project initialization complete`);
  }, [log, testData]);

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const nextEmail = email.trim();
    if (!nextEmail || !password) {
      toast.error("Enter your email and password");
      return;
    }

    setIsSubmittingLogin(true);
    setLoginError(null);

    try {
      const response = await loginUser(nextEmail, password);
      setCurrentUser(response.user);
      setAuthStatus("authenticated");
      setEmail(nextEmail);
      setPassword("");
      toast.success(`Signed in as ${response.user.name}`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Login failed";
      setCurrentUser(null);
      setAuthStatus("unauthenticated");
      setLoginError(errorMessage);
      toast.error(errorMessage);
    } finally {
      setIsSubmittingLogin(false);
    }
  };

  const handleLogout = async () => {
    const timestamp = new Date().toISOString();
    log(`[Index] ${timestamp} === USER-INITIATED LOGOUT ===`);
    log("[Index] Calling logoutUser()...");
    try {
      await logoutUser();
      toast.success("Logged out");
      log(`[Index] ${new Date().toISOString()} Logout successful, clearing auth state`);
    } catch (error) {
      warn(`[Index] ${new Date().toISOString()} Failed to logout:`, error);
      toast.error("Failed to end the remote session");
    } finally {
      setCurrentUser(null);
      setPassword("");
      setAuthStatus("unauthenticated");
      log(`[Index] ${new Date().toISOString()} Auth state cleared (user marked as unauthenticated)`);
    }
  };

  const handleSaveSuccess = () => {
    setShowSaveSuccess(true);
    // Clear any existing timeout
    if (saveSuccessTimeoutRef.current) {
      clearTimeout(saveSuccessTimeoutRef.current);
    }
    // Hide notification after 3 seconds
    saveSuccessTimeoutRef.current = setTimeout(() => {
      setShowSaveSuccess(false);
    }, 3000);
  };

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (saveSuccessTimeoutRef.current) {
        clearTimeout(saveSuccessTimeoutRef.current);
      }
    };
  }, []);

  const projectCtx = useMemo(
    () => ({
      projectName,
      clientName,
      date: today,
      currentProjectId,
      projectDate,
      standard: testData.projectMetadata.standard,
      labOrganization: testData.projectMetadata.labOrganization,
      dateReported: testData.projectMetadata.dateReported,
      checkedBy: testData.projectMetadata.checkedBy,
      projectHistory,
      isLoadingProjects,
      projectMetadata: testData.projectMetadata,
      onProjectNameChange: handleProjectNameChange,
      onClientNameChange: handleClientNameChange,
      onLoadProject: handleLoadProject,
      onStartNewProject: handleStartNewProject,
      onMetadataChange: handleMetadataChange,
    }),
    [projectName, clientName, today, currentProjectId, projectDate, testData.projectMetadata, projectHistory, isLoadingProjects, handleProjectNameChange, handleClientNameChange, handleMetadataChange, handleLoadProject, handleStartNewProject],
  );

  // Silent splash while session is being restored â€” avoids the login-form flash
  // when navigating between protected routes (e.g. wizard â†’ dashboard).
  if (isCheckingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center">
          <Layers className="h-5 w-5 text-primary animate-pulse" />
        </div>
      </div>
    );
  }

  // Show login form if not authenticated
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center px-0 md:px-4 py-12 bg-background">
        <div className="w-full max-w-md mx-auto px-4 md:px-0">
          <div className="w-full animate-fade-in">
            <div className="flex flex-col items-center gap-3 mb-6">
              <div className="h-12 w-12 rounded-xl bg-primary flex items-center justify-center shadow-sm">
                <Layers className="h-6 w-6 text-primary-foreground" />
              </div>
              <div className="text-center">
                <h1 className="text-2xl font-semibold text-foreground tracking-tight">{company.name}</h1>
                <p className="text-sm text-muted-foreground">{company.industry || "Geotechnical Laboratory System"}</p>
              </div>
            </div>

            <Card className="border border-border shadow-sm rounded-2xl overflow-hidden bg-card">
              <CardHeader className="space-y-1 pb-4">
                <CardTitle className="text-xl font-semibold">Welcome back</CardTitle>
                <CardDescription>Sign in to your lab account</CardDescription>
              </CardHeader>

              <CardContent className="p-6 pt-2 space-y-5">
                <form className="space-y-4" onSubmit={handleLogin}>
                  <div className="space-y-2">
                    <Label htmlFor="email" className="text-sm font-medium text-foreground">
                      Email address
                    </Label>
                    <Input
                      id="email"
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="e.g. john@cransfield.co.ke"
                      autoComplete="email"
                      className="h-11 rounded-lg"
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="password" className="text-sm font-medium text-foreground">
                        Password
                      </Label>
                      <button type="button" className="text-xs text-primary hover:underline font-medium">
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <Input
                        id="password"
                        type={showPassword ? "text" : "password"}
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        placeholder="Enter your password"
                        autoComplete="current-password"
                        className="h-11 rounded-lg pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        aria-label={showPassword ? "Hide password" : "Show password"}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  {loginError && (
                    <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 animate-shake">
                      <p className="text-sm text-destructive font-medium">{loginError}</p>
                    </div>
                  )}

                  <Button
                    type="submit"
                    className="w-full h-11 text-sm font-semibold rounded-lg"
                    disabled={isSubmittingLogin}
                  >
                    {isSubmittingLogin ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin mr-2" /> Signing in...
                      </>
                    ) : (
                      "Sign in"
                    )}
                  </Button>
                </form>

                <p className="text-center text-xs text-muted-foreground">
                  Don't have an account? Contact your lab administrator.
                </p>
              </CardContent>
            </Card>

            <p className="text-center text-xs text-muted-foreground mt-6">
              {company.name} Â· {company.industry || "Geotechnical Laboratory System"}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Render authenticated app with sidebar when authenticated
  return (
    <ProjectContext.Provider value={projectCtx}>
      <div className="flex flex-col min-h-svh">
        <header className="border-b sticky top-0 z-10 print:hidden" style={{ borderColor: "#E3E1D9", backgroundColor: "#FFFFFF" }}>
          <div className="px-4 md:px-6 py-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <SidebarTrigger className="h-9 w-9" />
                <div className="hidden sm:block">
                  <h1 className="text-base font-semibold text-foreground tracking-tight leading-tight">
                    {view === "dashboard"
                      ? "Dashboard"
                      : view === "tests"
                        ? "Record test"
                        : view === "reports"
                          ? "Reports"
                          : view === "results"
                            ? "Test results"
                            : view === "projects"
                              ? "Projects"
                              : "Admin"}
                  </h1>
                  <p className="text-xs text-muted-foreground leading-tight">
                    {company.name}
                  </p>
                </div>
              </div>

              {currentUser ? (
                <div className="flex items-center gap-3">
                  <div className="text-right hidden md:block">
                    <p className="text-xs font-semibold text-foreground leading-tight">{currentUser.name}</p>
                    <p className="text-[11px] text-muted-foreground leading-tight">{currentUser.email}</p>
                  </div>
                  <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={handleLogout}>
                    <LogOut className="h-4 w-4" />
                    <span className="hidden sm:inline">Logout</span>
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-0 py-4">
          <div className="w-full md:max-w-6xl md:mx-auto md:px-4">
            <div className="px-4 md:px-0">
              {view === "dashboard" ? (
                <Dashboard />
              ) : view === "reports" ? (
                <Reports />
              ) : view === "results" ? (
                <Reports />
              ) : view === "admin" ? (
                <Admin />
              ) : (
                <div className="relative">
                  <TestsView
                    initialTab={initialTab}
                    onSaveSuccess={handleSaveSuccess}
                  />
                  {/* Success notification toast */}
                  {showSaveSuccess && (
                    <div className="fixed bottom-4 right-4 bg-green-600 text-white px-4 py-2 rounded-lg shadow-lg text-sm font-medium animate-fade-in">
                      Project updated successfully
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </main>
      </div>
    </ProjectContext.Provider>
  );
};

export default Index;



