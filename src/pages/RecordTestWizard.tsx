import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Building2, ChevronDown, ChevronRight, FlaskConical, FolderOpen, Layers, Loader2, Mountain, Plus, Square, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "@/components/ui/accordion";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SidebarTrigger } from "@/components/ui/sidebar";
import WizardStepper, { type WizardStep } from "@/components/WizardStepper";
import FormCard from "@/components/wizard/FormCard";
import { listRecords, fetchFullProject, createRecord, listCompressiveTests, isRecordNotFoundError, listReceptionConsignments, processReceptionIntoProject } from "@/lib/api";
import type { ReceptionConsignmentInput, ReceptionSampleInput } from "@/lib/reception";
import { ALLOWED_RECEPTION_TEST_TYPES } from "@/lib/reception";
import { type ApiCompressiveTestRow, type ApiProjectRow } from "@/types/api";
import { getExpectedTestType, hasRequiredSoilSampleMetadata, isInitialTestValid, isTestAllowed, toRecordMetadata, type Material } from "@/lib/recordTestWizard";
import { isTestEnabled } from "@/lib/testDefinitions";
import { cn } from "@/lib/utils";
import { useTestData, type ConcreteTestMetadata, type ProjectMetadata } from "@/context/TestDataContext";
import { registry } from "@/lib/testRegistry";
import { toast } from "sonner";
import { useCompanyDetails } from "@/hooks/useCompanyDetails";
import { confirmDemoProjectWrite } from "@/lib/demoMode";
import { defaultActiveStandard, familyForTestKey, findStandard, resolveStandard, availableStandards as availableStandardsFor, loadStandardPolicy, standardIsActive } from "@/lib/standards";
import { StandardSwitcher } from "@/components/StandardSwitcher";
import { duplicateSampleIdMessage, findStoredSampleIdConflict } from "@/lib/sampleIdentity";

interface TestOption {
  key: string;
  name: string;
  isRegistered: boolean;
  isAllowed: boolean;
}

const MATERIAL_PRESENTATION: Record<Material, { label: string; Icon: LucideIcon; image?: string }> = {
  soil: { label: "Soil", Icon: Square, image: "/images/materials/soil.svg" },
  concrete: { label: "Concrete", Icon: Building2, image: "/images/materials/concrete.svg" },
  rock: { label: "Rock", Icon: Mountain, image: "/images/materials/rock.svg" },
  special: { label: "Special", Icon: FlaskConical },
};

// Tests that clone the selected project into a brand-new project when the wizard starts
// a record from an existing one. The clone opens blank, so saving the new record can
// never overwrite the project it was started from.
const isTemplateCloneTestKey = (testKey: string | null): boolean =>
  testKey === "grading" || testKey === "proctor" || testKey === "atterberg";

const getSteps = (testKey: string | null, isReceptionHandoff: boolean = false): WizardStep[] => {
  const isCompressiveStrengthTest = testKey === "compressive";

  const steps: WizardStep[] = [
    { id: "material", label: "Material" },
    { id: "test", label: "Test type" },
  ];

  if (isCompressiveStrengthTest && !isReceptionHandoff) {
    steps.push({ id: "existing", label: "Select test" });
  }

  if (!isCompressiveStrengthTest) {
    steps.push({ id: "project", label: "Project" });
  }

  steps.push(
    { id: "sample", label: isCompressiveStrengthTest ? "Concrete cube details" : "Sample" },
    { id: "entry", label: "Record" },
  );

  // Coming from a reception handoff: material and test type are already known,
  // so the wizard starts at the "project" or "existing" step directly.
  if (isReceptionHandoff) {
    return steps.filter((s) => s.id !== "material" && s.id !== "test");
  }

  return steps;
};

interface WizardState {
  material: Material | null;
  testKey: string | null;
  projectId: number | null;
  templateProjectId: number | null;
  projectName: string;
  clientName: string;
  projectDate: string;
  /** Canonical engineering standard label stored on the project. */
  standard: string;
  contractor: string;
  county: string;
  submittedBy: string;
  dateSubmitted: string;
  customFields: Array<{ name: string; value: string }>;
  sampleId: string;
  sampleNo: string;
  sampleDepthFrom: string;
  sampleDepthTo: string;
  sampledSubmittedBy: string;
  testedBy: string;
  sampleDateSubmitted: string;
  sampleDateTested: string;
  sampleNotes: string;
  cement: string;
  fineAggregate: string;
  coarseAggregate: string;
  concreteClass: string;
  section: string;
  madeBy: string;
  slump: string;
  clientRef: string;
  dateTested: string;
  towerLocation: string;
  ageOfConcrete: string;
  dateReported: string;
  checkedBy: string;
}

const STORAGE_KEY = "cransfield_record_wizard";
const STEP_STORAGE_KEY = `${STORAGE_KEY}_step`;

const emptyState: WizardState = {
  material: null,
  testKey: null,
  projectId: null,
  templateProjectId: null,
  projectName: "",
  clientName: "",
  projectDate: new Date().toISOString().split("T")[0],
  standard: "",
  contractor: "",
  county: "",
  submittedBy: "",
  dateSubmitted: new Date().toISOString().split("T")[0],
  customFields: [],
  sampleId: "",
  sampleNo: "",
  sampleDepthFrom: "",
  sampleDepthTo: "",
  sampledSubmittedBy: "Cransfield",
  testedBy: "",
  sampleDateSubmitted: new Date().toISOString().split("T")[0],
  sampleDateTested: new Date().toISOString().split("T")[0],
  sampleNotes: "",
  cement: "",
  fineAggregate: "",
  coarseAggregate: "",
  concreteClass: "",
  section: "",
  madeBy: "",
  slump: "",
  clientRef: "",
  dateTested: new Date().toISOString().split("T")[0],
  towerLocation: "",
  ageOfConcrete: "",
  dateReported: "",
  checkedBy: "",
};


const parseDepthLabel = (label: string): { from: string; to: string } => {
  const match = label.match(/^\s*(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*$/);
  return match ? { from: match[1], to: match[2] } : { from: "", to: "" };
};

const filterProjectsByTestType = (projects: ApiProjectRow[], testKey: string | null): ApiProjectRow[] => {
  if (!testKey) return projects;
  return projects.filter(p => p.test_type === testKey);
};

const getProjectIdPrefix = (testKey: string | null): string => {
  switch (testKey) {
    case "atterberg": return "ATT-";
    case "proctor": return "PRO-";
    case "grading": return "PSD-";
    case "compressive": return "CUB-";
    case "coring": return "COR-";
    default: return "PRJ-";
  }
};

const formatProjectId = (projectId: number | null, testKey: string | null): string => {
  if (!projectId) return "—";
  return `${getProjectIdPrefix(testKey)}${projectId}`;
};

const RecordTestWizard = () => {
  const company = useCompanyDetails();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  
  // Read parameters from hash URL for HashRouter
  const hashParams = new URLSearchParams(window.location.hash.split('?')[1] || '');
  const initialMaterial = (searchParams.get("material") || hashParams.get("material")) as Material | null;
  const initialTest = (searchParams.get("test") || hashParams.get("test")) as string | null;
  const isReceptionHandoff = (searchParams.get("from") === "reception" || hashParams.get("from") === "reception") && initialMaterial !== null && initialTest !== null;
  const projectIdParam = searchParams.get("projectId") || hashParams.get("projectId");
  const resultIdParam = searchParams.get("resultId") || hashParams.get("resultId");
  const parsedProjectId = projectIdParam ? parseInt(projectIdParam, 10) : null;
  const projectIdFromParam = parsedProjectId !== null && Number.isInteger(parsedProjectId) && parsedProjectId > 0
    ? parsedProjectId
    : null;
  // Create a memoized version of getSteps that depends on isReceptionHandoff
  const memoizedGetSteps = useMemo(() => getSteps(initialTest, isReceptionHandoff), [initialTest, isReceptionHandoff]);

  // Calculate the initial step based on isReceptionHandoff
  const initialStep = useMemo(() => {
    if (isReceptionHandoff) {
      const startStepId = initialTest === "compressive" ? "sample" : "project";
      const startStepIndex = memoizedGetSteps.findIndex(s => s.id === startStepId);
      return startStepIndex >= 0 ? startStepIndex : 0;
    }
    if (initialMaterial !== null || initialTest !== null || projectIdFromParam !== null) return 0;
    try {
      const storedStep = Number(sessionStorage.getItem(STEP_STORAGE_KEY));
      return Number.isInteger(storedStep) && storedStep >= 0 ? storedStep : 0;
    } catch {
      return 0;
    }
  }, [isReceptionHandoff, initialMaterial, initialTest, projectIdFromParam, memoizedGetSteps]);

  // Reception handoff: /record?material=concrete&test=compressive&labId=26-0418/01
  // pre-fills the sample id so the test stays linked to the logged sample.
  const labIdFromParam = searchParams.get("labId") || searchParams.get("labRef");
  const rcNoFromParam = searchParams.get("rcNo");
  const testData = useTestData();
  const { refreshTestDefinitions } = testData;

  useEffect(() => {
    void refreshTestDefinitions();
  }, [refreshTestDefinitions]);

  const [state, setState] = useState<WizardState>(() => {
    const defaults = {
      ...emptyState,
      material: initialMaterial,
      testKey: initialTest,
      // A reception Lab ID becomes the cube sample id so recording starts linked.
      sampleId: labIdFromParam || emptyState.sampleId,
    };
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (raw) {
        const restored = { ...defaults, ...JSON.parse(raw) } as WizardState;
        const selectionChanged = (initialMaterial !== null && restored.material !== initialMaterial)
          || (initialTest !== null && restored.testKey !== initialTest);
        const projectChanged = projectIdFromParam !== null && restored.projectId !== projectIdFromParam;

        if (selectionChanged || projectChanged) {
          return {
            ...emptyState,
            material: initialMaterial ?? restored.material,
            testKey: initialTest ?? restored.testKey,
            projectId: projectIdFromParam,
            sampleId: labIdFromParam || emptyState.sampleId,
          };
        }

        return {
          ...restored,
          material: initialMaterial ?? restored.material,
          testKey: initialTest ?? restored.testKey,
          projectId: projectIdFromParam ?? restored.projectId,
          sampleId: labIdFromParam || restored.sampleId,
        };
      }
    } catch {
      // Unreadable or unavailable session storage: start from the defaults.
    }
    return defaults;
  });

  const [step, setStep] = useState(initialStep);
  const [isIdCardOpen, setIsIdCardOpen] = useState(false);
  const [isIdCardOpenSample, setIsIdCardOpenSample] = useState(false);
  const [receptionHandoff, setReceptionHandoff] = useState<Record<string, any> | null>(null);
  const [isReceptionSummaryOpen, setIsReceptionSummaryOpen] = useState(false);
  const [revealedReceptionFields, setRevealedReceptionFields] = useState<Partial<Record<keyof WizardState, boolean>>>({});
  const fromReception = isReceptionHandoff || receptionHandoff !== null;
  const showReceptionGap = (field: keyof WizardState) => !fromReception || String(state[field]).trim() === "" || revealedReceptionFields[field] === true;

  useEffect(() => {
    setIsReceptionSummaryOpen(false);
  }, [step]);

  // When opened from reception via rcNo+labId, load the reception sample to pre-fill sample fields.
  useEffect(() => {
    if (!rcNoFromParam || !labIdFromParam) return;
    let active = true;
    listReceptionConsignments()
      .then((rows) => {
        if (!active) return;
        const consignment = rows.find((row) => row.rcNo === rcNoFromParam);
        const sample = consignment?.samples.find((row) => row.labId === labIdFromParam);
        if (!consignment || !sample) return;
        const depths = parseDepthLabel(sample.depthLabel);
        setReceptionHandoff((prev) => ({
          ...(prev || {}),
          rcNo: consignment.rcNo,
          testType: getExpectedTestType(state.testKey),
          material: state.material || "",
          client: consignment.client,
          project: consignment.project,
          clientRef: consignment.clientRef,
          jobNo: consignment.jobNo,
          receivedBy: consignment.receivedBy,
          sampleCount: consignment.samples?.length ?? 0,
          consignment,
          sample,
        }));
        setState((prev) => ({
          ...prev,
          sampleDepthFrom: prev.sampleDepthFrom || depths.from,
          sampleDepthTo: prev.sampleDepthTo || depths.to,
          sampledSubmittedBy: consignment.deliveredBy || prev.sampledSubmittedBy,
          sampleDateSubmitted: prev.sampleDateSubmitted || consignment.receivedAt.slice(0, 10),
        }));
      })
      .catch((err) => console.error("[RecordTestWizard] Failed to load reception sample:", err));
    return () => { active = false; };
  }, [rcNoFromParam, labIdFromParam]);
  const [, setStandardPolicyLoaded] = useState(false);
  const [pendingBackwardStep, setPendingBackwardStep] = useState<number | null>(null);
  const [projects, setProjects] = useState<ApiProjectRow[]>([]);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [isCreatingProject, setIsCreatingProject] = useState(false);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [projectsLoadError, setProjectsLoadError] = useState<string | null>(null);
  const [projectsReloadKey, setProjectsReloadKey] = useState(0);
  const projectsLoadedKey = useRef<string | null>(null);
  const projectsAttemptedKey = useRef<string | null>(null);
  const [compressiveTests, setCompressiveTests] = useState<ApiCompressiveTestRow[]>([]);
  const [loadingCompressiveTests, setLoadingCompressiveTests] = useState(false);
  const [compressiveTestsError, setCompressiveTestsError] = useState<string | null>(null);
  const [selectedExistingTestId, setSelectedExistingTestId] = useState<number | null>(null);
  const [showTestDetails, setShowTestDetails] = useState(false);

  // Persist
  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Storage can be full or disabled; the draft simply is not persisted.
    }
  }, [state]);

  useEffect(() => {
    try {
      sessionStorage.setItem(STEP_STORAGE_KEY, String(step));
    } catch {
      // Progress simply is not persisted when session storage is unavailable.
    }
  }, [step]);

  // Preload project from URL parameter when component mounts.
  // depend on the updateProjectMetadata function only: the context value changes identity
  // on every render in some consumers, which would re-run this effect forever.
  const updateProjectMetadata = testData.updateProjectMetadata;
  useEffect(() => {
    if (!projectIdFromParam) return;
    let active = true;
    const preloadProjectFromParam = async () => {
      try {
        console.log(`[RecordTestWizard] Preloading project from URL param: ${projectIdFromParam}`);
        const fullProject = await fetchFullProject(projectIdFromParam);

        if (!active) return;

        // Update wizard state with project data
        setState((prev) => ({
          ...prev,
          projectId: fullProject.id,
          templateProjectId: isTemplateCloneTestKey(prev.testKey) ? fullProject.id : null,
          projectName: fullProject.name,
          clientName: fullProject.client_name || "",
          projectDate: fullProject.project_date || prev.projectDate,
          standard: fullProject.standard || prev.standard,
          contractor: fullProject.contractor || prev.contractor,
          county: fullProject.county || prev.county,
          submittedBy: fullProject.submitted_by || prev.submittedBy,
          dateSubmitted: fullProject.date_submitted || prev.dateSubmitted,
          customFields: Array.isArray(fullProject.custom_fields) ? fullProject.custom_fields : prev.customFields,
        }));

        // Update context with complete metadata
        updateProjectMetadata({
          projectName: fullProject.name,
          clientName: fullProject.client_name || "",
          projectDate: fullProject.project_date || "",
          standard: fullProject.standard || "",
          labOrganization: fullProject.lab_organization || "",
          dateReported: fullProject.date_reported || "",
          checkedBy: fullProject.checked_by || "",
          contractor: fullProject.contractor || "",
          county: fullProject.county || "",
          submittedBy: fullProject.submitted_by || "",
          dateSubmitted: fullProject.date_submitted || "",
          customFields: Array.isArray(fullProject.custom_fields) ? fullProject.custom_fields : [],
        });

        console.log(`[RecordTestWizard] Project preloaded from URL param`);
      } catch (error) {
        if (!active) return;
        const errorMsg = error instanceof Error ? error.message : String(error);
        console.warn(`[RecordTestWizard] Failed to preload project from URL param:`, errorMsg);
        toast.error("Couldn't load project from URL");
      }
    };
    preloadProjectFromParam();
    return () => { active = false; };
  }, [projectIdFromParam, updateProjectMetadata]);

  // Load compressive tests when selecting compressive strength test
  useEffect(() => {
    const isCompressiveStrengthTest = state.testKey === "compressive";
    if (!isCompressiveStrengthTest) {
      setCompressiveTests([]);
      setCompressiveTestsError(null);
      return;
    }

    let active = true;
    setLoadingCompressiveTests(true);
    setCompressiveTestsError(null);

    listCompressiveTests()
      .then((res) => {
        if (!active) return;
        setCompressiveTests(res.data || []);
      })
      .catch((err) => {
        if (!active) return;
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[RecordTestWizard] Failed to load compressive tests:", msg);
        setCompressiveTestsError(msg || "Couldn't load compressive tests");
        toast.error("Couldn't load compressive tests");
      })
      .finally(() => active && setLoadingCompressiveTests(false));

    return () => { active = false; };
  }, [state.material, state.testKey]);

  const update = <K extends keyof WizardState>(key: K, value: WizardState[K]) => {
    setState((prev) => ({ ...prev, [key]: value }));
    setRevealedReceptionFields((prev) => ({ ...prev, [key]: true }));
  };

  const materialOptions = useMemo(() => {
    const enabledDefinitions = testData.testDefinitions
      .filter((definition) => isTestEnabled(definition))
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
    const categories = new Set(enabledDefinitions.map((definition) => definition.category));
    return (Object.keys(MATERIAL_PRESENTATION) as Material[])
      .filter((category) => categories.has(category))
      .map((category) => {
        const definitions = enabledDefinitions.filter((definition) => definition.category === category);
        return {
          id: category,
          ...MATERIAL_PRESENTATION[category],
          summary: definitions.map((definition) => definition.name).join(", "),
        };
      });
  }, [testData.testDefinitions]);

  useEffect(() => {
    if (testData.testDefinitionsLoading || testData.testDefinitionsError) return;
    const selectedDefinition = testData.testDefinitions.find(
      (definition) => definition.test_key === state.testKey && definition.category === state.material,
    );
    const selectedDefinitionEnabled = !!selectedDefinition && selectedDefinition.enabled !== false && selectedDefinition.enabled !== 0;
    if (state.testKey && selectedDefinition && !isInitialTestValid(state.material, state.testKey, selectedDefinitionEnabled, registry.hasTest(state.testKey))) {
      setState((prev) => ({ ...prev, material: null, testKey: null }));
      setStep(0);
      return;
    }
    if (!testData.testDefinitionsError && isInitialTestValid(initialMaterial, initialTest, selectedDefinitionEnabled, initialTest ? registry.hasTest(initialTest) : false)) {
      const targetStepId = isReceptionHandoff
        ? (initialTest === "compressive" ? "sample" : "project")
        : (initialTest === "compressive" ? "existing" : (projectIdFromParam !== null ? "sample" : "project"));
      const targetStep = getSteps(initialTest, isReceptionHandoff)
        .findIndex((wizardStep) => wizardStep.id === targetStepId);
      if (targetStep !== -1) setStep(targetStep);
    }
  }, [testData.testDefinitionsLoading, testData.testDefinitions, testData.testDefinitionsError, state.material, state.testKey, initialMaterial, initialTest, compressiveTests, projectIdFromParam]);

  const tests = useMemo<TestOption[]>(() => {
    if (!state.material) return [];
    return testData.testDefinitions
      .filter((definition) => definition.category === state.material && definition.enabled !== false && definition.enabled !== 0)
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
      .map((definition) => ({
        key: definition.test_key,
        name: definition.name,
        isRegistered: registry.hasTest(definition.test_key),
        isAllowed: isTestAllowed(state.material, definition.test_key),
      }));
  }, [state.material, testData.testDefinitions]);

  const isCompressiveStrengthTest = state.testKey === "compressive";
  const isGradingTest = state.testKey === "grading";
  const isProctorTest = state.testKey === "proctor";
  const isAtterbergTest = state.testKey === "atterberg";
  const isCoringTest = state.testKey === "coring";
  const projectStandardFamily = familyForTestKey(state.testKey) ?? "compressive";
  const preflightSampleId = isCoringTest ? state.sampleNo : state.sampleId;
  const checksSampleIdAgainstProject = (isAtterbergTest || isGradingTest || isCoringTest) && state.templateProjectId === null;
  const [sampleIdConflict, setSampleIdConflict] = useState<string | null>(null);
  useEffect(() => {
    setSampleIdConflict(null);
    const { projectId, testKey } = state;
    if (!checksSampleIdAgainstProject || projectId === null || testKey === null || !preflightSampleId.trim()) return;
    let active = true;
    const timer = window.setTimeout(() => {
      findStoredSampleIdConflict({ projectId, testKey, sampleId: preflightSampleId })
        .then((conflict) => { if (active) setSampleIdConflict(conflict); })
        .catch(() => { if (active) setSampleIdConflict(null); });
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [checksSampleIdAgainstProject, state.projectId, state.testKey, preflightSampleId, state]);
  const sampleIdNotice = sampleIdConflict
    ? <p role="alert" className="text-xs text-destructive">{duplicateSampleIdMessage(sampleIdConflict)}</p>
    : null;
  // Load lab default + active-standard policy so the standard picker and fallbacks honour Settings.
  useEffect(() => {
    void loadStandardPolicy().then(() => {
      setStandardPolicyLoaded(true);
      setState((prev) => {
        if (prev.projectId !== null && prev.templateProjectId === null) return prev;
        if (standardIsActive(projectStandardFamily, prev.standard)) return prev;
        return { ...prev, standard: defaultActiveStandard(projectStandardFamily).label };
      });
    });
  }, [projectStandardFamily]);
  const availableStandards = availableStandardsFor(projectStandardFamily);
  const steps = useMemo(() => getSteps(state.testKey, isReceptionHandoff), [state.testKey, isReceptionHandoff]);
  const projectLoadKey = `${state.material ?? ""}:${state.testKey ?? ""}:${projectsReloadKey}`;

  const canAdvance = useMemo(() => {
    const currentStepId = steps[step]?.id;

    switch (currentStepId) {
      case "material": return !!state.material;
      case "test": return tests.some((test) => test.key === state.testKey && test.isRegistered && test.isAllowed);
      case "existing":
        return selectedExistingTestId !== null
          && state.contractor.trim().length > 0
          && state.county.trim().length > 0;
      case "project":
        if (isGradingTest || isProctorTest || isAtterbergTest) {
          // Starting from an existing project opens a new project from it: the template's
          // name and client seed the copy. Grading reports also need the contractor and
          // county that appear on their project rows.
          const cloneDetailsComplete = state.projectName.trim().length > 0
            && state.clientName.trim().length > 0
            && (!isGradingTest || (
              state.contractor.trim().length > 0
              && state.county.trim().length > 0
            ));
          return state.projectId !== null
            && (state.templateProjectId === null || cloneDetailsComplete);
        }
        if (isCompressiveStrengthTest) {
          return state.projectId !== null && state.contractor.trim().length > 0 && state.county.trim().length > 0;
        }
        return state.projectId !== null;
      case "sample":
        if (sampleIdConflict !== null) return false;
        if (isCompressiveStrengthTest) {
          return state.cement.trim().length > 0
            && state.fineAggregate.trim().length > 0
            && state.coarseAggregate.trim().length > 0
            && state.concreteClass.trim().length > 0
            && state.county.trim().length > 0
            && state.dateTested.trim().length > 0
            && state.madeBy.trim().length > 0
            && state.section.trim().length > 0
            && state.slump.trim().length > 0;
        }
        if (isCoringTest) {
          return state.towerLocation.trim().length > 0
            && state.sampleNo.trim().length > 0
            && state.sampleDateTested.trim().length > 0;
        }
        if (isGradingTest || isProctorTest) {
          return hasRequiredSoilSampleMetadata(state);
        }
        return state.sampleId.trim().length > 0 && state.sampleDepthFrom.trim().length > 0 && state.sampleDepthTo.trim().length > 0;
      case "entry": return true;
      default: return false;
    }
  }, [step, steps, state, tests, isCompressiveStrengthTest, isGradingTest, isProctorTest, isAtterbergTest, isCoringTest, selectedExistingTestId, sampleIdConflict]);

  const isOnRecordStep = steps[step]?.id === "entry";
  useEffect(() => {
    if (!isCompressiveStrengthTest || !isOnRecordStep || selectedExistingTestId !== null || state.sampleId.trim()) return;
    let active = true;
    (async () => {
      try {
        const response = await fetch(`/api.php?action=increment_lab_ref&scope=compressive_sample`, {
          credentials: "same-origin",
        });
        const data = await response.json();
        if (!active) return;
        const sampleId = `CS-${String(data.next_number).padStart(3, "0")}`;
        setState((prev) => (prev.sampleId.trim() ? prev : { ...prev, sampleId }));
      } catch {
        if (active) toast.error("Couldn't generate a Sample ID for this cube test");
      }
    })();
    return () => {
      active = false;
    };
  }, [isCompressiveStrengthTest, isOnRecordStep, selectedExistingTestId, state.sampleId]);

  // Load projects when reaching the project step.
  useEffect(() => {
    const projectStepIndex = steps.findIndex((s) => s.id === "project");
    if (step !== projectStepIndex) return;
    if (projectsLoadedKey.current === projectLoadKey || projectsAttemptedKey.current === projectLoadKey) return;
    let active = true;
    projectsAttemptedKey.current = projectLoadKey;
    setLoadingProjects(true);
    setProjectsLoadError(null);
     const expectedTestType = getExpectedTestType(state.testKey);
     listRecords<ApiProjectRow>("projects", { limit: 100 })
       .then((res) => {
         if (!active) return;
         const allProjects = res.data || [];
         const filteredProjects = filterProjectsByTestType(allProjects, state.testKey);
        if (active) {
          setProjects(filteredProjects);
          projectsLoadedKey.current = projectLoadKey;
        }
      })
      .catch((err) => {
        if (!active) return;
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[RecordTestWizard] Failed to load projects:", msg);
        // 401 is handled globally (token cleared in apiRequest); send user back to login
        if (/401|unauthor/i.test(msg)) {
          const next = encodeURIComponent(location.pathname + location.search);
          navigate(`/login?next=${next}`, { replace: true });
          return;
        }
        setProjectsLoadError(msg || "Couldn't load projects");
        toast.error("Couldn't load projects");
      })
      .finally(() => active && setLoadingProjects(false));
    return () => { active = false; };
  }, [step, projectLoadKey, projectsLoadedKey, navigate, steps, state.testKey]);

  const handleNext = () => {
    if (step < steps.length - 1) setStep(step + 1);
  };

  const requestBackwardNavigation = (destination: number) => {
    if (destination < step) setPendingBackwardStep(destination);
  };

  const handleBack = () => {
    requestBackwardNavigation(step - 1);
  };

  const handleStepClick = (destination: number) => {
    if (destination < step) {
      requestBackwardNavigation(destination);
      return;
    }
    setStep(destination);
  };

  const confirmBackwardNavigation = () => {
    if (pendingBackwardStep === null) return;
    setStep(pendingBackwardStep);
    setPendingBackwardStep(null);
  };

  const resetNewProjectForm = () => {
    setState((prev) => ({
      ...prev,
      projectId: null,
      templateProjectId: null,
      projectName: "",
      clientName: "",
      projectDate: "",
      standard: defaultActiveStandard(familyForTestKey(state.testKey) ?? "compressive").label,
      contractor: "",
      county: "",
      submittedBy: "",
      dateSubmitted: "",
      customFields: [],
    }));
  };

  const openNewProjectDialog = () => {
    resetNewProjectForm();
    setNewProjectOpen(true);
  };

  const cancelNewProject = () => {
    setNewProjectOpen(false);
    resetNewProjectForm();
  };

  const handleCreateProject = async () => {
    if (!standardIsActive(projectStandardFamily, state.standard)) {
      toast.error("Choose an active engineering standard");
      return;
    }
    const hasRequiredFields = state.projectName.trim().length > 0
      && state.clientName.trim().length > 0
      && (!(isCompressiveStrengthTest || isGradingTest || isProctorTest) || (state.contractor.trim().length > 0 && state.county.trim().length > 0));
    if (!hasRequiredFields) return;
    if (!confirmDemoProjectWrite()) {
      toast.info("Project creation cancelled — demo mode is on");
      return;
    }

    setIsCreatingProject(true);
    try {
      const projectPayload: Record<string, unknown> = {
        name: state.projectName.trim(),
        client_name: state.clientName.trim(),
        project_date: state.projectDate || null,
        standard: state.standard || null,
        test_type: getExpectedTestType(state.testKey),
      };

      if (isCompressiveStrengthTest || isGradingTest || isProctorTest) {
        projectPayload.contractor = state.contractor.trim();
        projectPayload.county = state.county.trim();
        projectPayload.submitted_by = state.submittedBy.trim();
        projectPayload.date_submitted = state.dateSubmitted || null;
      }
      projectPayload.custom_fields = state.customFields
        .filter((field) => field.name.trim() || field.value.trim())
        .map((field) => ({ name: field.name.trim(), value: field.value.trim() }));

      const response = await createRecord<{ id: number }>("projects", projectPayload);
      const projectId = response.data?.id;
      if (!projectId) throw new Error("Project creation returned no ID");

      setState((prev) => ({
        ...prev,
        projectId,
        projectName: state.projectName.trim(),
        clientName: state.clientName.trim(),
      }));
      setProjects((prev) => [{
        id: projectId,
        name: state.projectName.trim(),
        client_name: state.clientName.trim(),
        project_date: state.projectDate || null,
        test_type: getExpectedTestType(state.testKey),
      }, ...prev.filter((project) => project.id !== projectId)]);
      testData.updateProjectMetadata({
        projectName: state.projectName.trim(),
        clientName: state.clientName.trim(),
        projectDate: state.projectDate,
        standard: state.standard,
        currentProjectId: projectId,
        contractor: state.contractor,
        county: state.county,
        submittedBy: state.submittedBy,
        dateSubmitted: state.dateSubmitted,
        customFields: state.customFields,
      });
      setNewProjectOpen(false);
      if (isReceptionHandoff || isCompressiveStrengthTest || isGradingTest || isProctorTest) {
        const sampleStepIndex = steps.findIndex((wizardStep) => wizardStep.id === "sample");
        setStep(sampleStepIndex);
      }
      toast.success("Project created");
    } catch (error) {
      console.error("[RecordTestWizard] Failed to create project:", error);
      toast.error("Failed to create project");
    } finally {
      setIsCreatingProject(false);
    }
  };

  const canCreateProject = state.projectName.trim().length > 0
    && state.clientName.trim().length > 0
    && (!(isCompressiveStrengthTest || isGradingTest || isProctorTest) || (state.contractor.trim().length > 0 && state.county.trim().length > 0));


  // Load reception handoff data from sessionStorage for the summary bar
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('reception_handoff_data');
      if (raw) {
        const handoff = JSON.parse(raw);
        setReceptionHandoff(handoff);
        // Pre-fill the new-project fields from the reception data
        setState((prev) => ({
          ...prev,
          projectName: prev.projectName || handoff.project || "",
          clientName: prev.clientName || handoff.client || "",
        contractor: prev.contractor || handoff.deliveredBy || "",
          clientRef: prev.clientRef || handoff.clientRef || "",
          sampleId: prev.sampleId || handoff.sampleLabId || handoff.rcNo || "",
          sampleNo: prev.sampleNo || handoff.sampleLabId || "",
          sampleDepthFrom: prev.sampleDepthFrom || parseDepthLabel(handoff.sampleDepthLabel || "").from,
          sampleDepthTo: prev.sampleDepthTo || parseDepthLabel(handoff.sampleDepthLabel || "").to,
          sampleDateSubmitted: prev.sampleDateSubmitted || (handoff.receivedAt ? String(handoff.receivedAt).slice(0, 10) : ""),
          sampleDateTested: prev.sampleDateTested || (handoff.receivedAt ? String(handoff.receivedAt).slice(0, 10) : ""),
          sampledSubmittedBy: prev.sampledSubmittedBy || handoff.deliveredBy || "",
          testedBy: prev.testedBy || handoff.receivedBy || "",
        }));
      }
    } catch (e) {
      console.warn('[RecordTestWizard] Failed to parse reception handoff data:', e);
  }
}, []);

  useEffect(() => {
    if (state.testKey !== "compressive") return;
    testData.updateConcreteTestMetadata({
      cement: state.cement,
      fineAggregate: state.fineAggregate,
      coarseAggregate: state.coarseAggregate,
      contractor: state.contractor,
      county: state.county,
      concreteClass: state.concreteClass,
      section: state.section,
      madeBy: state.madeBy,
      slump: state.slump,
      clientRef: state.clientRef,
      dateTested: state.dateTested,
    });
  }, [state.testKey, state.cement, state.fineAggregate, state.coarseAggregate, state.contractor, state.county, state.concreteClass, state.section, state.madeBy, state.slump, state.clientRef, state.dateTested]);

    const finishingRef = useRef(false);
    const handleFinish = async () => {
    // A double-click on "Start recording" can fire processReceptionIntoProject twice
    // and hit the unique (project, test, sample) key. Ignore repeat invocations.
    if (finishingRef.current) return;
    finishingRef.current = true;
    try {
    if (state.templateProjectId !== null && !standardIsActive(projectStandardFamily, state.standard)) {
      toast.error("Choose an active engineering standard");
      return;
    }
    let finalProjectId = state.projectId;
    let sourceProjectId: number | null = null;

    if (isTemplateCloneTestKey(state.testKey) && state.templateProjectId !== null) {
      if (!confirmDemoProjectWrite()) {
        toast.info("Project creation cancelled — demo mode is on");
        return;
      }
      try {
        const createResponse = await createRecord<{ id: number }>("projects", {
          name: state.projectName.trim(),
          client_name: state.clientName.trim(),
          project_date: state.projectDate || null,
          standard: state.standard || null,
          test_type: getExpectedTestType(state.testKey),
          contractor: state.contractor.trim(),
          county: state.county.trim(),
          submitted_by: state.submittedBy.trim(),
          date_submitted: state.dateSubmitted || null,
          custom_fields: state.customFields,
        });
        finalProjectId = createResponse.data?.id ?? null;
        if (!finalProjectId) {
          toast.error("Failed to create project");
          return;
        }
        // Auto-generate clientRef and labId when not from reception handoff
        if (!isReceptionHandoff) {
          setState((prev) => ({
            ...prev,
            clientRef: prev.clientRef || `CR-${finalProjectId}`,
            sampleId: prev.sampleId || `${finalProjectId}-01`,
            sampleNo: prev.sampleNo || `${finalProjectId}-01`,
          }));
        }
        sourceProjectId = state.templateProjectId;
      } catch (error) {
        console.error("[RecordTestWizard] Failed to create project from template:", error);
        toast.error("Failed to create project");
        return;
      }
    }

    if (isCompressiveStrengthTest && finalProjectId === null) {
      if (!confirmDemoProjectWrite()) {
        toast.info("Project creation cancelled — demo mode is on");
        return;
      }
      try {
        const createResponse = await createRecord<{ id: number }>("projects", {
          name: state.projectName,
          client_name: state.clientName,
          project_date: state.projectDate,
          standard: state.standard || null,
          contractor: state.contractor,
          county: state.county,
          test_type: getExpectedTestType(state.testKey),
        });
        finalProjectId = createResponse.data?.id ?? null;
        if (!finalProjectId) {
          toast.error("Failed to create project");
          return;
        }
        // Auto-generate clientRef and labId when not from reception handoff
        if (!isReceptionHandoff) {
          setState((prev) => ({
            ...prev,
            clientRef: prev.clientRef || `CR-${finalProjectId}`,
            sampleId: prev.sampleId || `${finalProjectId}-01`,
            sampleNo: prev.sampleNo || `${finalProjectId}-01`,
          }));
        }
      } catch (error) {
        console.error("[RecordTestWizard] Failed to create project:", error);
        toast.error("Failed to create project");
        return;
      }
    }

    // Push project info into TestDataContext so the test screens have it
    const projectMetadata: Partial<ProjectMetadata> = {
      projectName: state.projectName,
      clientName: state.clientName,
      projectDate: state.projectDate,
      currentProjectId: finalProjectId,
      contractor: state.contractor,
      county: state.county,
      submittedBy: state.submittedBy,
      dateSubmitted: state.dateSubmitted,
      customFields: state.customFields,
    };

    testData.updateProjectMetadata(projectMetadata);

    if (isGradingTest || isProctorTest || state.testKey === "atterberg") {
      const recordMetadata = toRecordMetadata(state);
      if (isProctorTest) recordMetadata.testedBy = state.testedBy;
      testData.updateRecordMetadata(state.testKey!, recordMetadata);
    }

    if (isCoringTest) {
      testData.updateRecordMetadata("coring", {
        towerLocation: state.towerLocation,
        sampleNumber: state.sampleNo,
        concreteClass: state.concreteClass,
        ageOfConcrete: state.ageOfConcrete,
        dateTested: state.sampleDateTested,
        dateReported: state.dateReported,
        testedBy: state.testedBy,
        checkedBy: state.checkedBy,
      });
    }

    // If concrete material, also push concrete test details to context.
    if (isCompressiveStrengthTest) {
      const concreteMetadata: ConcreteTestMetadata = {
        cement: state.cement,
        fineAggregate: state.fineAggregate,
        coarseAggregate: state.coarseAggregate,
        contractor: state.contractor,
        county: state.county,
        concreteClass: state.concreteClass,
        section: state.section,
        madeBy: state.madeBy,
        slump: state.slump,
        clientRef: state.clientRef,
        dateTested: state.dateTested,
        sampleId: state.sampleId,
      };

      if (!isCompressiveStrengthTest) {
        concreteMetadata.contractor = state.contractor;
      }

      testData.updateConcreteTestMetadata(concreteMetadata);
    }

    const fromExisting = finalProjectId !== null;
    const sourceParam = sourceProjectId !== null ? `&sourceProjectId=${sourceProjectId}` : "";
    // Carry the compressive test id across so the cube grid can load the results already
    // stored for it. Without this the form opens blank against a test that has data.
    const testParam = isCompressiveStrengthTest && selectedExistingTestId !== null
      ? `&testId=${selectedExistingTestId}`
      : "";
    const coringResultParam = isCoringTest && resultIdParam ? `&resultId=${resultIdParam}` : "";
    const receptionSourceParam = isReceptionHandoff ? "&fromReception=1" : "";
    const suffix = coringResultParam
      ? `?projectId=${finalProjectId}${coringResultParam}${receptionSourceParam}`
      : fromExisting ? `?newRecord=1&fromProject=${finalProjectId}${sourceParam}${testParam}${receptionSourceParam}` : "";
    
    if (isReceptionHandoff) {
      const rcNo = sessionStorage.getItem('reception_rcno') || receptionHandoff?.rcNo;
      try {
        if (!rcNo || finalProjectId === null) throw new Error("Reception details or project link are missing");
        // Validate test type maps to one of the 5 allowed reception types
        const testType = getExpectedTestType(state.testKey);
        if (!testType || !ALLOWED_RECEPTION_TEST_TYPES.has(testType)) {
          throw new Error(`Unsupported test type "${state.testKey}" for reception processing. Allowed types: atterberg, proctor, grading, compressive, coring. Switch to a reception-supported test or process from the reception page directly.`);
        }
        const consignment = (await listReceptionConsignments()).find((row) => row.rcNo === rcNo);
        if (!consignment) throw new Error(`Reception ${rcNo} could not be found`);
        await processReceptionIntoProject(consignment, finalProjectId, testType);
        sessionStorage.removeItem('reception_rcno');
        sessionStorage.removeItem('reception_handoff_data');
        toast.success("Reception linked and sample records created");
      } catch (error) {
        console.error("Failed to process reception handoff:", error);
        toast.error(error instanceof Error ? error.message : "Failed to process reception handoff");
        return;
      }
    }

    sessionStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(STEP_STORAGE_KEY);
    toast.success(`Started ${tests.find((t) => t.key === state.testKey)?.name ?? "test"} record`);
    navigate(`/tests${suffix}#${state.testKey}`);
    } finally {
      finishingRef.current = false;
    }
  };

  // Pick existing compressive test and populate wizard state
  const selectCompressiveTest = (testId: number) => {
    const test = compressiveTests.find((t) => t.id === testId);
    if (!test) return;

    setSelectedExistingTestId(testId);
    setShowTestDetails(true);
    // Auto-expand test details accordion so user can fill in contractor/county
    setTimeout(() => setShowTestDetails(true), 0);

    // Populate state with test data
    setState((prev) => ({
      ...prev,
      projectId: test.project_id,
      cement: test.cement ?? "",
      fineAggregate: test.fine_aggregate ?? "",
      coarseAggregate: test.coarse_aggregate ?? "",
      contractor: test.contractor ?? "",
      county: test.county ?? "",
      concreteClass: test.concrete_class ?? "",
      section: test.section ?? "",
      madeBy: test.made_by ?? "",
      slump: test.slump ?? "",
      clientRef: test.client_ref ?? "",
      dateTested: test.date_tested ?? "",
    }));

    // Load full project data in the background. The parent project may have been
    // deleted after the test was saved (compressive_tests carries no foreign key
    // to projects), in which case the API answers 404 Record not found: keep the
    // test's own fields but point the wizard at choosing a project so the test is
    // not stranded against a project id that no longer exists.
    (async () => {
      try {
        const fullProject = await fetchFullProject(test.project_id);
        setState((prev) => ({
          ...prev,
          projectId: fullProject.id,
          projectName: fullProject.name,
          clientName: fullProject.client_name || "",
          projectDate: fullProject.project_date || prev.projectDate,
          standard: fullProject.standard || prev.standard,
        }));
        testData.updateProjectMetadata({
          projectName: fullProject.name,
          clientName: fullProject.client_name || "",
          projectDate: fullProject.project_date || "",
          standard: fullProject.standard || "",
          currentProjectId: fullProject.id,
          contractor: test.contractor,
          county: fullProject.county || "",
        });
      } catch (error) {
        console.warn("[RecordTestWizard] Failed to load project for selected test:", error);
        if (isRecordNotFoundError(error)) {
          setState((prev) => ({
            ...prev,
            projectId: null,
            templateProjectId: null,
            projectName: "",
            clientName: "",
            projectDate: "",
          }));
          testData.updateProjectMetadata({
            projectName: "",
            clientName: "",
            projectDate: "",
            standard: "",
            currentProjectId: null,
            contractor: test.contractor,
            county: "",
          });
          toast.error("The project for this test was deleted. Choose a project to continue.");
        } else {
          toast.error("Couldn't load project details");
        }
      }
    })();
  };

  // Start a new compressive test and request its project.
  const createNewCompressiveTest = () => {
    setSelectedExistingTestId(null);
    setShowTestDetails(false);
    resetNewProjectForm();
    setState((prev) => ({
      ...prev,
      cement: "",
      fineAggregate: "",
      coarseAggregate: "",
      concreteClass: "",
      section: "",
      madeBy: "",
      slump: "",
      clientRef: "",
      dateTested: new Date().toISOString().split("T")[0],
    }));
    setNewProjectOpen(true);
  };

  const pickProject = (id: number) => {
    const p = projects.find((x) => x.id === id);
    if (!p) return;

    setState((prev) => ({
      ...prev,
      projectId: p.id,
      templateProjectId: isTemplateCloneTestKey(state.testKey) ? p.id : null,
      projectName: p.name,
      clientName: p.client_name || "",
      projectDate: p.project_date || prev.projectDate,
      standard: p.standard || prev.standard || defaultActiveStandard(projectStandardFamily).label,
      contractor: "",
      county: "",
    }));

    testData.updateProjectMetadata({
      projectName: p.name,
      clientName: p.client_name || "",
      projectDate: p.project_date || "",
      standard: p.standard || "",
    });

    // Background: load full project record to get contractor/county and sync into both state and context
    (async () => {
      try {
        const fullProject = await fetchFullProject(id);
        setState((prev) => ({
          ...prev,
          projectName: fullProject.name,
          clientName: fullProject.client_name || "",
          projectDate: fullProject.project_date || prev.projectDate,
          standard: fullProject.standard || prev.standard,
          contractor: fullProject.contractor || prev.contractor,
          county: fullProject.county || prev.county,
          submittedBy: fullProject.submitted_by || prev.submittedBy,
          dateSubmitted: fullProject.date_submitted || prev.dateSubmitted,
          customFields: Array.isArray(fullProject.custom_fields) ? fullProject.custom_fields : prev.customFields,
        }));
        testData.updateProjectMetadata({
          projectName: fullProject.name,
          clientName: fullProject.client_name || "",
          projectDate: fullProject.project_date || "",
          standard: fullProject.standard || "",
          labOrganization: fullProject.lab_organization || "",
          dateReported: fullProject.date_reported || "",
          checkedBy: fullProject.checked_by || "",
          contractor: fullProject.contractor || "",
          county: fullProject.county || "",
          submittedBy: fullProject.submitted_by || "",
          dateSubmitted: fullProject.date_submitted || "",
          customFields: Array.isArray(fullProject.custom_fields) ? fullProject.custom_fields : [],
        });
      } catch (error) {
        console.warn("[RecordTestWizard] Background project preload failed:", error);
      }
    })();
  };

    const receptionSummaryCard = isReceptionHandoff && receptionHandoff && (
      <div className="rounded-md border bg-muted/30">
        <button
          type="button"
          className="flex w-full items-center gap-2 p-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground"
          aria-expanded={isReceptionSummaryOpen}
          onClick={() => setIsReceptionSummaryOpen((open) => !open)}
        >
          {isReceptionSummaryOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          Reception details
        </button>
        {isReceptionSummaryOpen && <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 px-3 pb-3 sm:grid-cols-3">
          {[
            ["RC No", receptionHandoff.rcNo],
            ["Test type", receptionHandoff.testType],
            ["Material", receptionHandoff.material],
            ["Client", receptionHandoff.client],
            ["Project", receptionHandoff.project],
            ["Client Ref", receptionHandoff.clientRef],
            ["Job No", receptionHandoff.jobNo],
            ["Received by", receptionHandoff.receivedBy],
            ["Samples", receptionHandoff.sampleCount],
            ["Project date", state.projectDate],
            ["Standard", state.standard],
            ["County", state.county],
            ["Contractor", state.contractor],
            ["Sample ID", state.sampleId],
            ["Depth from (m)", state.sampleDepthFrom],
            ["Depth to (m)", state.sampleDepthTo],
            ["Sampled & Submitted by", state.sampledSubmittedBy],
            ["Sample No.", state.sampleNo],
            ["Date reported", state.dateReported],
            ["Date Submitted", state.sampleDateSubmitted],
          ].filter(([label, value]) => {
            const isDepthField = label === "Depth from (m)" || label === "Depth to (m)";
            const hasDepths = state.material === "soil" || state.material === "rock";
            return (!isDepthField || hasDepths) && String(value ?? "").trim() !== "";
          }).map(([label, value]) => (
            <div className="min-w-0" key={label}>
              <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</dt>
              <dd className="truncate text-xs font-medium text-foreground">{value}</dd>
            </div>
          ))}
        </div>}
      </div>
    );

  return (
    <div className="flex flex-col min-h-svh">
        {/* Header */}
        <header className="border-b sticky top-0 z-10" style={{ borderColor: "#E3E1D9", backgroundColor: "#FFFFFF" }}>
          <div className="px-4 md:px-6 py-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <SidebarTrigger className="h-9 w-9" />
                <div className="hidden sm:block">
                  <h1 className="text-base font-semibold text-foreground tracking-tight leading-tight">Record test</h1>
                  <p className="text-xs text-muted-foreground leading-tight">
                    {company.name}
                  </p>
                </div>
              </div>
            </div>
          </div>
          <div className="px-4 md:px-8 pb-4 max-w-5xl mx-auto w-full">
            <WizardStepper
              steps={steps}
              currentIndex={step}
              onStepClick={handleStepClick}
            />
          </div>
        </header>

        {/* Body */}
        <main className="flex-1 overflow-y-auto px-0 py-4">
          <div className="w-full md:max-w-6xl md:mx-auto md:px-4">
            <div className="px-4 md:px-0">
              {steps[step]?.id === "material" && (
                <section className="mx-auto max-w-3xl space-y-5 animate-fade-in">
                  <div className="text-center">
                    <h2 className="text-xl font-semibold tracking-tight">What are you testing today?</h2>
                    <p className="mt-1 text-sm text-muted-foreground">Choose a material to see its available tests.</p>
                  </div>
                  <div className="space-y-2">
                    {testData.testDefinitionsLoading ? (
                      <div className="flex items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 py-6 text-sm text-muted-foreground" role="status" aria-live="polite">
                        <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
                        Loading test options…
                      </div>
                    ) : testData.testDefinitionsError ? (
                      <div className="space-y-3 rounded-lg border border-border bg-card px-4 py-6 text-center text-sm">
                        <p className="text-destructive">Could not load test options: {testData.testDefinitionsError}</p>
                        <button
                          type="button"
                          onClick={() => void testData.refreshTestDefinitions()}
                          className="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted"
                        >
                          Retry
                        </button>
                      </div>
                    ) : materialOptions.length === 0 ? (
                      <div className="rounded-lg border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">No enabled tests are currently available.</div>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {materialOptions.map((mat) => {
                          const selected = state.material === mat.id;
                          const MaterialIcon = mat.Icon;
                          return (
                            <button
                              key={mat.id}
                              type="button"
                              onClick={() => {
                                setState((prev) => ({
                                  ...prev,
                                  material: mat.id,
                                  testKey: null,
                                  projectId: null,
                                  templateProjectId: null,
                                }));
                                setSelectedExistingTestId(null);
                                setShowTestDetails(false);
                                setTimeout(() => setStep(1), 0);
                              }}
                              className={cn(
                                "group overflow-hidden rounded-xl border bg-card text-left transition-all hover:border-primary/50 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                selected ? "border-primary ring-2 ring-primary/20" : "border-border",
                              )}
                            >
                              <div className="relative aspect-[16/9] w-full overflow-hidden bg-muted">
                                {mat.image ? (
                                  <img
                                    src={mat.image}
                                    alt={`${mat.label} testing`}
                                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                                    loading="lazy"
                                  />
                                ) : (
                                  <div className="flex h-full w-full items-center justify-center bg-muted">
                                    <MaterialIcon className="h-10 w-10 text-muted-foreground" strokeWidth={1.5} />
                                  </div>
                                )}
                              </div>
                              <div className="flex items-start gap-3 px-4 py-3">
                                <MaterialIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                                <span className="min-w-0 flex-1">
                                  <span className="block text-sm font-semibold leading-5 text-foreground">{mat.label}</span>
                                  <span className="mt-0.5 line-clamp-2 block text-xs leading-4 text-muted-foreground" title={mat.summary}>{mat.summary}</span>
                                </span>
                                <ArrowRight className={cn("mt-0.5 h-4 w-4 shrink-0 transition-colors", selected ? "text-primary" : "text-muted-foreground")} />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </section>
              )}

              {steps[step]?.id === "test" && (
                <section className="mx-auto max-w-md space-y-4 animate-fade-in">
                  <Button type="button" variant="ghost" onClick={handleBack} className="-ml-2 h-auto gap-2 px-2 py-1 text-muted-foreground hover:text-foreground">
                    <ArrowLeft className="h-4 w-4" /> Back
                  </Button>
                  <div className="space-y-1">
                    <p className="text-sm text-muted-foreground">
                      {state.material ? MATERIAL_PRESENTATION[state.material].label : "Material"}
                    </p>
                    <h2 className="text-2xl font-semibold tracking-tight">Which test are you reporting?</h2>
                  </div>
                  {testData.testDefinitionsLoading ? (
                    <div className="rounded-lg border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">Loading test options…</div>
                  ) : testData.testDefinitionsError ? (
                    <div className="rounded-lg border border-border bg-card px-4 py-6 text-center text-sm text-destructive">Could not load test options: {testData.testDefinitionsError}</div>
                  ) : tests.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-lg border border-border bg-card px-4 py-6 text-center">
                      <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center mb-3">
                        <Layers className="h-6 w-6 text-muted-foreground" />
                      </div>
                      <p className="text-lg font-medium text-foreground mb-1">No enabled tests</p>
                      <p className="text-sm text-muted-foreground">There are no enabled test definitions for this category.</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {(!isReceptionHandoff || receptionHandoff) && tests.map((t) => {
                        const selected = state.testKey === t.key;
                        // Disable tests that are not registered or not allowed for this material
                        const isDisabled = !t.isRegistered || !t.isAllowed;
                        return (
                          <button
                            key={t.key}
                            type="button"
                            aria-pressed={selected}
                            disabled={isDisabled}
                            onClick={() => update("testKey", t.key)}
                            className={cn(
                              "flex min-h-14 w-full items-center gap-3 rounded-lg border bg-card px-4 py-2.5 text-left transition-colors",
                              "border-border hover:border-primary/50 hover:bg-accent/30",
                              selected && "border-primary bg-primary/5",
                              isDisabled && "cursor-not-allowed opacity-50 hover:border-border hover:bg-card",
                            )}
                          >
                            <span className={cn(
                              "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                              selected ? "border-primary" : "border-muted-foreground/40",
                            )} aria-hidden="true">
                              {selected && <span className="h-2.5 w-2.5 rounded-full bg-primary" />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-medium text-foreground">{t.name}</span>
                              {!t.isRegistered ? (
                                <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">Recording form not available yet</span>
                              ) : !t.isAllowed ? (
                                <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">Not enabled for this material</span>
                              ) : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <Button type="button" onClick={handleNext} disabled={!canAdvance} className="mt-6 w-full gap-2">
                    Continue <ArrowRight className="h-4 w-4" />
                  </Button>
                </section>
              )}

              {steps[step]?.id === "existing" && (
                <section className="mx-auto w-full max-w-lg space-y-5 animate-fade-in">
                  <Button type="button" variant="ghost" onClick={handleBack} className="-ml-2 h-auto gap-2 px-2 py-1 text-muted-foreground hover:text-foreground">
                    <ArrowLeft className="h-4 w-4" /> Back
                  </Button>

                  <div className="space-y-1">
                    <p className="text-sm text-muted-foreground">Step {step + 1} of {steps.length}</p>
                    <h2 className="text-2xl font-semibold tracking-tight">Select test to edit</h2>
                    <p className="text-sm text-muted-foreground">Choose an existing compressive strength test to edit, or create a new one.</p>
                  </div>

                  {loadingCompressiveTests ? (
                    <FormCard>
                      <div className="flex items-center justify-center py-8">
                        <div className="text-center">
                          <Loader2 className="mx-auto mb-2 h-6 w-6 animate-spin text-muted-foreground" />
                          <p className="text-sm text-muted-foreground">Loading tests…</p>
                        </div>
                      </div>
                    </FormCard>
                  ) : compressiveTestsError ? (
                    <FormCard>
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span className="text-destructive">{compressiveTestsError}</span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setLoadingCompressiveTests(true);
                            setCompressiveTestsError(null);
                            listCompressiveTests()
                              .then((res) => {
                                setCompressiveTests(res.data || []);
                              })
                              .catch((err) => {
                                setCompressiveTestsError(err instanceof Error ? err.message : String(err));
                              })
                              .finally(() => setLoadingCompressiveTests(false));
                          }}
                        >
                          Retry
                        </Button>
                      </div>
                    </FormCard>
                  ) : compressiveTests.length === 0 ? (
                    <FormCard>
                      <div className="flex flex-col items-center justify-center py-8 text-center">
                        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                          <Layers className="h-6 w-6 text-muted-foreground" />
                        </div>
                        <p className="mb-1 text-lg font-medium text-foreground">No tests found</p>
                        <p className="text-sm text-muted-foreground">No existing compressive strength tests. Create a new one.</p>
                        <Button type="button" variant="outline" className="mt-4 gap-2" onClick={createNewCompressiveTest}>
                          <Plus className="h-4 w-4" /> Create new test
                        </Button>
                      </div>
                    </FormCard>
                  ) : (
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="existing-test-select">Existing tests</Label>
                        <Select value={selectedExistingTestId ? String(selectedExistingTestId) : ""} onValueChange={(value) => selectCompressiveTest(Number(value))}>
                          <SelectTrigger id="existing-test-select" className="h-10">
                            <SelectValue placeholder="Select a test to edit" />
                          </SelectTrigger>
                          <SelectContent>
                            {compressiveTests.map((test) => (
                              <SelectItem key={test.id} value={String(test.id)}>
                                <div className="flex flex-col">
                                  <span>{test.client_ref || `Test #${test.id}`}</span>
                                  <span className="text-xs text-muted-foreground">
                                    {test.contractor} • {test.date_tested}
                                  </span>
                                </div>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      {selectedExistingTestId !== null && (
                        <Accordion type="single" value={showTestDetails ? "test-details" : undefined} onValueChange={(v) => setShowTestDetails(v === "test-details")} className="rounded-lg border px-4">
                          <AccordionItem value="test-details" className="border-0">
                            <AccordionTrigger className="text-sm font-medium">Test details</AccordionTrigger>
                            <AccordionContent className="pt-4">
                              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                <div className="space-y-2">
                                  <Label htmlFor="test-contractor">Contractor *</Label>
                                  <Input id="test-contractor" value={state.contractor} onChange={(e) => update("contractor", e.target.value)} placeholder="e.g. BuildWell Contractors Ltd" />
                                </div>
                                <div className="space-y-2">
                                  <Label htmlFor="test-county">County *</Label>
                                  <Input id="test-county" value={state.county} onChange={(e) => update("county", e.target.value)} placeholder="e.g. Nairobi" />
                                </div>
                              </div>
                            </AccordionContent>
                          </AccordionItem>
                        </Accordion>
                      )}
                    </div>
                  )}

                  {compressiveTests.length > 0 && (
                    <div className="flex items-center justify-between gap-3">
                      <Button type="button" variant="outline" className="gap-2" onClick={createNewCompressiveTest}>
                        <Plus className="h-4 w-4" /> Create new test
                      </Button>
                      <Button type="button" onClick={handleNext} disabled={!canAdvance} className="gap-2">
                        Continue <ArrowRight className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </section>
              )}

              {steps[step]?.id === "project" && (
                <section className="mx-auto w-full max-w-lg space-y-5 animate-fade-in">
                  {receptionSummaryCard}
                  {!isReceptionHandoff && ['atterberg','proctor','grading','compressive','coring'].includes(state.testKey || '') && (
                    <div className="rounded-md border bg-muted/30 mb-4">
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 p-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                        aria-expanded={isIdCardOpen}
                        onClick={() => setIsIdCardOpen((open) => !open)}
                      >
                        {isIdCardOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        Auto-generated IDs
                      </button>
                      {isIdCardOpen && (
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 px-4 pb-4 text-sm">
                          <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">Project ID</dt>
                          <dd className="font-medium text-foreground">{formatProjectId(state.projectId, state.testKey)}</dd>
                          <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">Client Ref</dt>
                          <dd className="font-medium text-foreground">{state.clientRef || "—"}</dd>
                          <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">Lab ID</dt>
                          <dd className="font-medium text-foreground">{state.sampleId || "—"}</dd>
                          <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">Sample No.</dt>
                          <dd className="font-medium text-foreground">{state.sampleNo || "—"}</dd>
                        </dl>
                      )}
                    </div>
                  )}
                  <Button type="button" variant="ghost" onClick={handleBack} className="-ml-2 h-auto gap-2 px-2 py-1 text-muted-foreground hover:text-foreground">
                    <ArrowLeft className="h-4 w-4" /> Back
                  </Button>

                  <div className="space-y-1">
                    <p className="text-sm text-muted-foreground">Step {step + 1} of {steps.length}</p>
                    <h2 className="text-2xl font-semibold tracking-tight">{isReceptionHandoff ? "Create project from reception" : "Which project is this for?"}</h2>
                    <p className="text-sm text-muted-foreground">{isReceptionHandoff ? "A new project will be created with the reception details below. Fill in any missing fields." : ((isGradingTest || isProctorTest || isAtterbergTest) ? "Use an existing project as a template or create a new one." : "Pick an existing project or create a new one.")}</p>
                  </div>

                  {!isReceptionHandoff && (
                  <div className="space-y-2">
                    <Label htmlFor="project-select">Project</Label>
                    <Select
                      value={state.projectId ? String(state.projectId) : ""}
                      onValueChange={(v) => pickProject(Number(v))}
                      disabled={loadingProjects || !!projectsLoadError || projects.length === 0}
                    >
                      <SelectTrigger id="project-select" className="h-10">
                        {loadingProjects ? (
                          <div className="flex items-center gap-2">
                            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                            <span className="text-muted-foreground">Loading projects…</span>
                          </div>
                        ) : state.projectId ? (
                          <div className="flex items-center gap-2">
                            <FolderOpen className="h-4 w-4 text-muted-foreground" />
                            <span className="font-medium">{state.projectName}</span>
                            <span className="text-xs text-muted-foreground">
                              · {state.clientName || "No client"}{state.projectDate ? ` · ${state.projectDate}` : ""}
                            </span>
                          </div>
                        ) : (
                          <SelectValue placeholder={projectsLoadError ? "Couldn't load projects" : "Select a project…"} />
                        )}
                      </SelectTrigger>
                      <SelectContent>
                        {projects.map((p) => (
                          <SelectItem key={p.id} value={String(p.id)}>
                            <div className="flex items-center gap-2">
                              <FolderOpen className="h-4 w-4 text-muted-foreground" />
                              <span className="font-medium">{p.name}</span>
                              <span className="text-xs text-muted-foreground">
                                · {p.client_name || "No client"}{p.project_date ? ` · ${p.project_date}` : ""}
                              </span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {!loadingProjects && !projectsLoadError && projects.length === 0 && (
                      <p className="text-xs text-muted-foreground">No existing projects for this test. Create a new project to continue.</p>
                    )}
                    {projectsLoadError && (
                      <div className="flex items-center justify-between gap-3 text-xs">
                        <span className="text-destructive">{projectsLoadError}</span>
                        <Button type="button" variant="outline" size="sm" onClick={() => setProjectsReloadKey((k) => k + 1)}>Retry</Button>
                      </div>
                    )}
                  </div>
                  )}

                  {(isReceptionHandoff || ((isGradingTest || isProctorTest || isAtterbergTest) && state.templateProjectId !== null)) && (
                    <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
                      <p className="text-sm font-medium">New project details</p>
                      {!isReceptionHandoff && (
                        <>
                          <div className="space-y-2">
                            <Label htmlFor="template-project-name">Project name *</Label>
                            <Input id="template-project-name" value={state.projectName} onChange={(e) => update("projectName", e.target.value)} />
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="template-project-client">Client name *</Label>
                            <Input id="template-project-client" value={state.clientName} onChange={(e) => update("clientName", e.target.value)} />
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="template-project-date">Project date</Label>
                            <Input id="template-project-date" type="date" value={state.projectDate} onChange={(e) => update("projectDate", e.target.value)} />
                          </div>
                        </>
                      )}
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {(!isReceptionHandoff || !state.contractor.trim() || revealedReceptionFields.contractor) && (
                          <div className="space-y-2">
                            <Label htmlFor="template-project-contractor">Contractor *</Label>
                            <Input id="template-project-contractor" value={state.contractor} onChange={(e) => { update("contractor", e.target.value); setRevealedReceptionFields((prev) => ({ ...prev, contractor: true })); }} />
                          </div>
                        )}
                        {(!isReceptionHandoff || !state.county.trim() || revealedReceptionFields.county) && (
                          <div className="space-y-2">
                            <Label htmlFor="template-project-county">County *</Label>
                            <Input id="template-project-county" value={state.county} onChange={(e) => { update("county", e.target.value); setRevealedReceptionFields((prev) => ({ ...prev, county: true })); }} />
                          </div>
                        )}
                      </div>
                      {isReceptionHandoff && (
                        <div className="space-y-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="w-fit gap-2"
                            onClick={() => setState((prev) => ({ ...prev, customFields: [...prev.customFields, { name: "", value: "" }] }))}
                          >
                            <Plus className="h-3 w-3" /> Add custom field
                          </Button>
                          {state.customFields.map((field, index) => (
                            <div key={index} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
                              <Input
                                aria-label={`Custom field ${index + 1} name`}
                                placeholder="Field name"
                                value={field.name}
                                onChange={(e) => setState((prev) => ({
                                  ...prev,
                                  customFields: prev.customFields.map((item, itemIndex) => itemIndex === index ? { ...item, name: e.target.value } : item),
                                }))}
                              />
                              <Input
                                aria-label={`Custom field ${index + 1} value`}
                                placeholder="Field value"
                                value={field.value}
                                onChange={(e) => setState((prev) => ({
                                  ...prev,
                                  customFields: prev.customFields.map((item, itemIndex) => itemIndex === index ? { ...item, value: e.target.value } : item),
                                }))}
                              />
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={`Remove custom field ${index + 1}`}
                                onClick={() => setState((prev) => ({ ...prev, customFields: prev.customFields.filter((_, itemIndex) => itemIndex !== index) }))}
                              >
                                <X className="h-4 w-4" />
                              </Button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {!isReceptionHandoff && (projectStandardFamily === "compressive" || projectStandardFamily === "atterberg" || projectStandardFamily === "proctor" || projectStandardFamily === "grading") && (
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-muted-foreground">Standard</span>
                      <div className="w-56">
                        <StandardSwitcher
                          family={projectStandardFamily}
                          value={state.standard}
                          projectId={state.templateProjectId === null ? state.projectId : null}
                          onChange={(label) => { update("standard", label); testData.updateProjectMetadata({ standard: label }); }}
                        />
                      </div>
                    </div>
                  )}

                  <div className={cn("flex items-center gap-3", isReceptionHandoff ? "justify-end" : "justify-between")}>
                    {!isReceptionHandoff && (
                      <Button type="button" variant="outline" className="gap-2" onClick={openNewProjectDialog}>
                        <Plus className="h-4 w-4" /> New project
                      </Button>
                    )}
                    {isReceptionHandoff && state.projectId === null ? (
                      <Button type="button" onClick={handleCreateProject} disabled={!canCreateProject || isCreatingProject} className="gap-2">
                        Continue <ArrowRight className="h-4 w-4" />
                      </Button>
                    ) : (
                      <Button type="button" onClick={handleNext} disabled={!canAdvance} className="gap-2">
                        Continue <ArrowRight className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </section>
              )}

              {steps[step]?.id === "sample" && (
                <section className={cn("mx-auto space-y-4 animate-fade-in", isCompressiveStrengthTest ? "w-full max-w-2xl" : "max-w-md")}>
            {isCompressiveStrengthTest ? (
              <>
                <Button type="button" variant="ghost" onClick={handleBack} className="-ml-2 h-auto gap-2 px-2 py-1 text-muted-foreground hover:text-foreground">
                  <ArrowLeft className="h-4 w-4" /> Back
                </Button>
                <div className="space-y-1">
                  <p className="text-sm text-muted-foreground">Step {step + 1} of {steps.length}</p>
                  <h2 className="text-2xl font-semibold tracking-tight">Concrete cube details</h2>
                  {!isReceptionHandoff && (
                    <p className="text-xs text-muted-foreground">
                      Tip: open this step from Reception with <span className="font-mono">/record?material=concrete&amp;test=compressive&amp;labId=26-0418/01</span> to pre-fill the Lab ID below.
                    </p>
                  )}
                </div>
                {receptionSummaryCard}
                {!isReceptionHandoff && ['atterberg','proctor','grading','compressive','coring'].includes(state.testKey || '') && (
                  <div className="rounded-md border bg-muted/30 mb-4">
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 p-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                      aria-expanded={isIdCardOpenSample}
                      onClick={() => setIsIdCardOpenSample((open) => !open)}
                    >
                      {isIdCardOpenSample ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      Auto-generated IDs
                    </button>
                    {isIdCardOpenSample && (
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 px-4 pb-4 text-sm">
                        <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">Project ID</dt>
                        <dd className="font-medium text-foreground">{formatProjectId(state.projectId, state.testKey)}</dd>
                        <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">Client Ref</dt>
                        <dd className="font-medium text-foreground">{state.clientRef || "—"}</dd>
                        <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">Lab ID</dt>
                        <dd className="font-medium text-foreground">{state.sampleId || "—"}</dd>
                        <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">Sample No.</dt>
                        <dd className="font-medium text-foreground">{state.sampleNo || "—"}</dd>
                      </dl>
                    )}
                  </div>
                )}
                <FormCard className="p-4 sm:p-4">
                  <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="concrete-cement">Cement *</Label>
                      <Input id="concrete-cement" required value={state.cement} onChange={(e) => update("cement", e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="concrete-fine-aggregate">Fine Aggregate *</Label>
                      <Input id="concrete-fine-aggregate" required value={state.fineAggregate} onChange={(e) => update("fineAggregate", e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="concrete-coarse-aggregate">Coarse Aggregate *</Label>
                      <Input id="concrete-coarse-aggregate" required value={state.coarseAggregate} onChange={(e) => update("coarseAggregate", e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="concrete-class">Concrete class *</Label>
                      <Input id="concrete-class" required value={state.concreteClass} onChange={(e) => update("concreteClass", e.target.value)} placeholder="e.g. 30" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="concrete-county">County *</Label>
                      <Input id="concrete-county" required value={state.county} onChange={(e) => update("county", e.target.value)} placeholder="e.g. Nairobi" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="concrete-date-casted">Date casted *</Label>
                      <Input id="concrete-date-casted" required type="date" value={state.dateTested} onChange={(e) => update("dateTested", e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="concrete-made-by">Made by *</Label>
                      <Input id="concrete-made-by" required value={state.madeBy} onChange={(e) => update("madeBy", e.target.value)} placeholder="e.g. Contractor" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="concrete-section">Section *</Label>
                      <Input id="concrete-section" required value={state.section} onChange={(e) => update("section", e.target.value)} placeholder="e.g. Tank slab" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="concrete-slump">Slump *</Label>
                      <Input id="concrete-slump" required value={state.slump} onChange={(e) => update("slump", e.target.value)} placeholder="e.g. N/A" />
                    </div>
                  </div>
                </FormCard>
              </>
            ) : isCoringTest ? (
              <>
                <div className="text-center">
                  <h2 className="text-lg font-semibold tracking-tight">Coring — sample details</h2>
                </div>
                {receptionSummaryCard}
                {sampleIdNotice}
                <FormCard>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="coring-tower">Tower / Location *</Label>
                      <Input id="coring-tower" value={state.towerLocation} onChange={(e) => update("towerLocation", e.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="coring-concrete-class">Concrete class</Label>
                      <Input id="coring-concrete-class" value={state.concreteClass} onChange={(e) => update("concreteClass", e.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="coring-age">Age of concrete</Label>
                      <Input id="coring-age" value={state.ageOfConcrete} onChange={(e) => update("ageOfConcrete", e.target.value)} placeholder="e.g. over 28 days" />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="coring-date-tested">Date of test *</Label>
                      <Input id="coring-date-tested" type="date" value={state.sampleDateTested} onChange={(e) => update("sampleDateTested", e.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="coring-tested-by">Tested by</Label>
                      <Input id="coring-tested-by" value={state.testedBy} onChange={(e) => update("testedBy", e.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="coring-checked-by">Checked by</Label>
                      <Input id="coring-checked-by" value={state.checkedBy} onChange={(e) => update("checkedBy", e.target.value)} />
                    </div>
                  </div>
                </FormCard>
              </>
            ) : isGradingTest || isProctorTest ? (
              <>
                <div className="text-center">
                  <h2 className="text-lg font-semibold tracking-tight">{isGradingTest ? "Particle size distribution" : "Proctor"} — sample details</h2>
                </div>
                {receptionSummaryCard}
                {fromReception && sampleIdNotice}
                <FormCard>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {showReceptionGap("sampleId") && (
                    <div className="space-y-2">
                      <Label htmlFor={`${state.testKey}-sample-id`}>Sample ID *</Label>
                      <Input
                        id={`${state.testKey}-sample-id`}
                        value={state.sampleId}
                        onChange={(e) => update("sampleId", e.target.value)}
                        placeholder="e.g. BH04"
                      />
                      {sampleIdNotice}
                    </div>
                    )}
                    {!fromReception && (
                    <div className="space-y-2">
                      <Label htmlFor={`${state.testKey}-sample-no`}>Sample No. *</Label>
                      <Input
                        id={`${state.testKey}-sample-no`}
                        value={state.sampleNo}
                        onChange={(e) => update("sampleNo", e.target.value)}
                        placeholder="e.g. 1"
                      />
                    </div>
                    )}
                    {showReceptionGap("sampleDepthFrom") && (
                    <div className="space-y-2">
                      <Label htmlFor={`${state.testKey}-depth-from`}>Sample Depth From (m) *</Label>
                      <Input
                        id={`${state.testKey}-depth-from`}
                        value={state.sampleDepthFrom}
                        onChange={(e) => update("sampleDepthFrom", e.target.value)}
                        placeholder="e.g. 18.2"
                      />
                    </div>
                    )}
                    {showReceptionGap("sampleDepthTo") && (
                    <div className="space-y-2">
                      <Label htmlFor={`${state.testKey}-depth-to`}>Sample Depth To (m) *</Label>
                      <Input
                        id={`${state.testKey}-depth-to`}
                        value={state.sampleDepthTo}
                        onChange={(e) => update("sampleDepthTo", e.target.value)}
                        placeholder="e.g. 20.0"
                      />
                    </div>
                    )}
                    {showReceptionGap("sampledSubmittedBy") && (
                    <div className="space-y-2">
                      <Label htmlFor={`${state.testKey}-sampled-submitted-by`}>Sampled &amp; Submitted by *</Label>
                      <Input
                        id={`${state.testKey}-sampled-submitted-by`}
                        value={state.sampledSubmittedBy}
                        onChange={(e) => update("sampledSubmittedBy", e.target.value)}
                      />
                    </div>
                    )}
                    {showReceptionGap("sampleDateSubmitted") && (
                    <div className="space-y-2">
                      <Label htmlFor={`${state.testKey}-date-submitted`}>Date Submitted *</Label>
                      <Input
                        id={`${state.testKey}-date-submitted`}
                        type="date"
                        value={state.sampleDateSubmitted}
                        onChange={(e) => update("sampleDateSubmitted", e.target.value)}
                      />
                    </div>
                    )}
                    <div className="space-y-2 sm:col-span-2">
                      <Label htmlFor={`${state.testKey}-date-tested`}>Date Tested *</Label>
                      <Input
                        id={`${state.testKey}-date-tested`}
                        type="date"
                        value={state.sampleDateTested}
                        onChange={(e) => update("sampleDateTested", e.target.value)}
                      />
                    </div>
                    {isProctorTest && (
                      <div className="space-y-2 sm:col-span-2">
                        <Label htmlFor="proctor-tested-by">Tested by</Label>
                        <Input id="proctor-tested-by" value={state.testedBy} onChange={(e) => update("testedBy", e.target.value)} />
                      </div>
                    )}
                  </div>
                </FormCard>
              </>
            ) : (
              <>
                <div className="text-center">
                  <h2 className="text-lg font-semibold tracking-tight">Sample setup</h2>
                  <p className="mt-1 text-xs text-muted-foreground">Identify the sample you're testing.</p>
                </div>
                {receptionSummaryCard}
                <FormCard>
                  <div className="space-y-4">
                    {showReceptionGap("sampleId") && (
                    <div className="space-y-2">
                      <Label htmlFor="sample-id">Sample ID *</Label>
                      <Input
                        id="sample-id"
                        value={state.sampleId}
                        onChange={(e) => update("sampleId", e.target.value)}
                        placeholder="e.g. BH-01 / S-3"
                      />
                      {sampleIdNotice}
                    </div>
                    )}
                    {(showReceptionGap("sampleDepthFrom") || showReceptionGap("sampleDepthTo")) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {showReceptionGap("sampleDepthFrom") && (
                      <div className="space-y-2">
                        <Label htmlFor="depth-from">Depth from *</Label>
                        <Input
                          id="depth-from"
                          value={state.sampleDepthFrom}
                          onChange={(e) => update("sampleDepthFrom", e.target.value)}
                          placeholder="e.g. 1.5-2.0"
                        />
                      </div>
                      )}
                      {showReceptionGap("sampleDepthTo") && (
                      <div className="space-y-2">
                        <Label htmlFor="depth-to">Depth to *</Label>
                        <Input
                          id="depth-to"
                          value={state.sampleDepthTo}
                          onChange={(e) => update("sampleDepthTo", e.target.value)}
                          placeholder="e.g. 2.0"
                        />
                      </div>
                      )}
                    </div>
                    )}
                    <div className="space-y-2">
                      <Label htmlFor="notes">Notes (optional)</Label>
                      <Textarea
                        id="notes"
                        value={state.sampleNotes}
                        onChange={(e) => update("sampleNotes", e.target.value)}
                        placeholder="Visual description, conditions…"
                        rows={4}
                      />
                    </div>
                  </div>
                </FormCard>
              </>
            )}
          </section>
              )}

              {steps[step]?.id === "entry" && (
                <section className="mx-auto max-w-md space-y-4 animate-fade-in">
            <div className="text-center">
              <h2 className="text-lg font-semibold tracking-tight">Ready to record</h2>
              <p className="mt-1 text-xs text-muted-foreground">Review and start data entry.</p>
            </div>
            {receptionSummaryCard}
            <div className="summary-above-form space-y-1 text-sm font-medium text-foreground">
              {state.clientName && <span>Client: {state.clientName}</span>}
              {state.sampleId && <span>Lab ID: {state.sampleId}</span>}
              {state.projectName && <span>Project: {state.projectName}</span>}
            </div>
            <FormCard>
              <div className="space-y-3 text-sm">
                <Row label="Material" value={state.material ? MATERIAL_PRESENTATION[state.material].label : "—"} />
                <Row label="Test" value={tests.find((t) => t.key === state.testKey)?.name ?? "—"} />
                <Row label="Project" value={state.projectName || "—"} />
                {(state.sampleDepthFrom || state.sampleDepthTo) && <Row label="Depth" value={`${state.sampleDepthFrom || "—"} to ${state.sampleDepthTo || "—"}`} />}
                {state.sampleNotes && <Row label="Notes" value={state.sampleNotes} />}
              </div>
            </FormCard>
          </section>
              )}

              {!["material", "test", "project", "existing"].includes(steps[step]?.id ?? "") && (
                <div className={cn("mt-6 mx-auto flex w-full items-center gap-3", isCompressiveStrengthTest ? "max-w-2xl" : "max-w-md justify-between")}>
                  {!isCompressiveStrengthTest && (
                    <Button type="button" variant="outline" onClick={handleBack} className="gap-1.5">
                      <ArrowLeft className="h-4 w-4" /> Back
                    </Button>
                  )}
                  {step < steps.length - 1 ? (
                    <Button type="button" onClick={handleNext} disabled={!canAdvance} className={cn("gap-1.5", isCompressiveStrengthTest && "w-full")}>
                      {isCompressiveStrengthTest ? "Continue" : "Next"} <ArrowRight className="h-4 w-4" />
                    </Button>
                  ) : (
                    <Button type="button" onClick={handleFinish} className="gap-1.5">
                      Start recording <ArrowRight className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
        </main>

        <Dialog
          open={newProjectOpen}
          onOpenChange={(open) => {
            if (open) {
              setNewProjectOpen(true);
            } else if (!isCreatingProject) {
              cancelNewProject();
            }
          }}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[520px]">
            <DialogHeader>
              <DialogTitle>New project</DialogTitle>
              <DialogDescription>Fill in the project details below.</DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2">
              <div className="space-y-2">
                <Label htmlFor="new-project-name">Project name *</Label>
                <Input
                  id="new-project-name"
                  value={state.projectName}
                  onChange={(e) => update("projectName", e.target.value)}
                  placeholder="e.g. Thika Road Bridge Foundation"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="new-project-client">Client name *</Label>
                <Input
                  id="new-project-client"
                  value={state.clientName}
                  onChange={(e) => update("clientName", e.target.value)}
                  placeholder="e.g. Kenya National Highways Authority"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="new-project-standard">Engineering standard</Label>
                <Select value={findStandard(state.standard, projectStandardFamily)?.id || availableStandards[0]?.id} onValueChange={(id) => {
                  const standard = availableStandards.find((option) => option.id === id);
                  if (standard) update("standard", standard.label);
                }}>
                  <SelectTrigger id="new-project-standard"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {availableStandards.map((standard) => (
                      <SelectItem key={standard.id} value={standard.id}>{standard.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Calculations and report references for this test family recompute using this standard.
                </p>
              </div>

              {!isProctorTest && !isCompressiveStrengthTest && (
                <div className="space-y-2">
                  <Label htmlFor="new-project-date">Project date</Label>
                  <Input
                    id="new-project-date"
                    type="date"
                    value={state.projectDate}
                    onChange={(e) => update("projectDate", e.target.value)}
                  />
                </div>
              )}

              {(isCompressiveStrengthTest || isGradingTest || isProctorTest) && (
                <>
                  <div className="space-y-2">
                    <Label htmlFor="new-project-contractor">Contractor *</Label>
                    <Input
                      id="new-project-contractor"
                      value={state.contractor}
                      onChange={(e) => update("contractor", e.target.value)}
                      placeholder="e.g. BuildWell Contractors Ltd"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="new-project-county">County *</Label>
                    <Input
                      id="new-project-county"
                      value={state.county}
                      onChange={(e) => update("county", e.target.value)}
                      placeholder="e.g. Nairobi"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="new-project-submitted-by">Submitted by</Label>
                    <Input
                      id="new-project-submitted-by"
                      value={state.submittedBy}
                      onChange={(e) => update("submittedBy", e.target.value)}
                      placeholder="Name of submitting engineer"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="new-project-date-submitted">Date submitted</Label>
                    <Input
                      id="new-project-date-submitted"
                      type="date"
                      value={state.dateSubmitted}
                      onChange={(e) => update("dateSubmitted", e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label>Custom fields (optional)</Label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="w-fit"
                      onClick={() => setState((prev) => ({
                        ...prev,
                        customFields: [...prev.customFields, { name: "", value: "" }],
                      }))}
                    >
                      <Plus className="mr-1 h-3 w-3" /> Add custom field
                    </Button>
                    {state.customFields.map((field, index) => (
                      <div key={index} className="flex items-center gap-2">
                        <Input
                          aria-label={`Custom field ${index + 1} name`}
                          placeholder="Field name"
                          value={field.name}
                          onChange={(e) => setState((prev) => ({
                            ...prev,
                            customFields: prev.customFields.map((item, itemIndex) => itemIndex === index ? { ...item, name: e.target.value } : item),
                          }))}
                        />
                        <Input
                          aria-label={`Custom field ${index + 1} value`}
                          placeholder="Field value"
                          value={field.value}
                          onChange={(e) => setState((prev) => ({
                            ...prev,
                            customFields: prev.customFields.map((item, itemIndex) => itemIndex === index ? { ...item, value: e.target.value } : item),
                          }))}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove custom field ${index + 1}`}
                          onClick={() => setState((prev) => ({
                            ...prev,
                            customFields: prev.customFields.filter((_, itemIndex) => itemIndex !== index),
                          }))}
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={cancelNewProject} disabled={isCreatingProject}>
                Cancel
              </Button>
              <Button type="button" onClick={handleCreateProject} disabled={!canCreateProject || !standardIsActive(projectStandardFamily, state.standard) || isCreatingProject}>
                {isCreatingProject ? "Creating…" : "Create project"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog
          open={pendingBackwardStep !== null}
          onOpenChange={(open) => {
            if (!open) setPendingBackwardStep(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Want to leave without saving?</DialogTitle>
              <DialogDescription>Your entries will remain available as a draft.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPendingBackwardStep(null)}>
                Stay here
              </Button>
              <Button type="button" onClick={confirmBackwardNavigation}>
                Go back
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

    </div>
  );
};

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-start justify-between gap-4 py-1.5 border-b border-border last:border-0">
    <span className="text-muted-foreground">{label}</span>
    <span className="text-foreground font-medium text-right">{value}</span>
  </div>
);

export default RecordTestWizard;
