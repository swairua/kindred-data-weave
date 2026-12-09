import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import RecordTestWizard from "@/pages/RecordTestWizard";
import { SidebarProvider } from "@/components/ui/sidebar";

const wizardMocks = vi.hoisted(() => ({
  listRecords: vi.fn(),
  fetchFullProject: vi.fn(),
  createRecord: vi.fn(),
  listCompressiveTests: vi.fn(),
  refreshTestDefinitions: vi.fn(),
  updateProjectMetadata: vi.fn(),
  updateRecordMetadata: vi.fn(),
  testDefinitions: [
    { test_key: "atterberg", name: "Atterberg Limits", category: "soil", sort_order: 0, enabled: true },
    { test_key: "proctor", name: "Density/Moisture Content Relationship", category: "soil", sort_order: 1, enabled: true },
    { test_key: "grading", name: "Particle Size Distribution", category: "soil", sort_order: 2, enabled: true },
    { test_key: "compressive", name: "Compressive Strength", category: "concrete", sort_order: 1, enabled: true },
    { test_key: "coring", name: "Coring", category: "concrete", sort_order: 2, enabled: true },
  ],
}));

vi.mock("@/lib/api", () => ({
  listRecords: wizardMocks.listRecords,
  fetchFullProject: wizardMocks.fetchFullProject,
  createRecord: wizardMocks.createRecord,
  listCompressiveTests: wizardMocks.listCompressiveTests,
  isRecordNotFoundError: (error: unknown) =>
    error instanceof Error && /record not found/i.test(error.message),
  setSessionToken: vi.fn(),
  logoutUser: vi.fn(),
}));

vi.mock("@/context/SessionContext", () => ({
  useSession: () => ({ user: { id: 1, name: "Test User", email: "test@example.com" }, logout: vi.fn() }),
}));

vi.mock("@/context/TestDataContext", () => ({
  useTestData: () => ({
    testDefinitions: wizardMocks.testDefinitions,
    testDefinitionsLoading: false,
    testDefinitionsError: null,
    refreshTestDefinitions: wizardMocks.refreshTestDefinitions,
    updateProjectMetadata: wizardMocks.updateProjectMetadata,
    updateRecordMetadata: wizardMocks.updateRecordMetadata,
    updateConcreteTestMetadata: vi.fn(),
  }),
}));

vi.mock("@/lib/testRegistry", () => ({ registry: { hasTest: () => true } }));
vi.mock("@/components/Navigation", () => ({ default: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { toast } from "sonner";

const renderWizard = (initialEntry = "/record?material=soil&test=proctor") => render(
  <SidebarProvider>
    <MemoryRouter initialEntries={[initialEntry]}>
      <RecordTestWizard />
    </MemoryRouter>
  </SidebarProvider>,
);

/** Mirrors the URL the wizard lands on so navigation assertions can read it. */
const LocationProbe = () => {
  const location = useLocation();
  return <div data-testid="current-location">{location.pathname}{location.search}{location.hash}</div>;
};

afterEach(cleanup);

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  sessionStorage.clear();
  vi.mocked(toast.error).mockClear();
  wizardMocks.listRecords.mockReset().mockResolvedValue({ data: [] });
  wizardMocks.fetchFullProject.mockReset().mockResolvedValue({ id: 42, name: "Existing project", client_name: "Client" });
  wizardMocks.createRecord.mockReset().mockResolvedValue({ data: { id: 43 } });
  wizardMocks.listCompressiveTests.mockReset().mockResolvedValue({ data: [] });
  wizardMocks.refreshTestDefinitions.mockReset().mockResolvedValue(undefined);
  wizardMocks.updateProjectMetadata.mockReset();
  wizardMocks.updateRecordMetadata.mockReset();
});

describe("RecordTestWizard selection flow", () => {
  it("shows read-only Coring values and omits depth fields from concrete reception summaries", async () => {
    sessionStorage.setItem("reception_handoff_data", JSON.stringify({
      rcNo: "RC-26-0434",
      testType: "COR",
      material: "concrete",
      project: "Coring project",
      client: "Client",
      sampleDepthLabel: "1-2",
      sampleLabId: "26-0434/01",
    }));
    sessionStorage.setItem("cransfield_record_wizard", JSON.stringify({
      material: "concrete",
      testKey: "coring",
      sampleNo: "26-0434/01",
      dateReported: "2026-12-04",
    }));

    renderWizard("/record?material=concrete&test=coring&rcNo=RC-26-0434&from=reception");

    const receptionSummary = await screen.findByRole("button", { name: "Reception details" });
    expect(receptionSummary).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("RC No")).not.toBeInTheDocument();
    fireEvent.click(receptionSummary);
    expect(receptionSummary).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText("Depth from (m)")).not.toBeInTheDocument();
    expect(screen.queryByText("Depth to (m)")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByRole("heading", { name: "Coring — sample details" })).toBeInTheDocument();
    const sampleReceptionSummary = screen.getByRole("button", { name: "Reception details" });
    // Wait for the summary to remount collapsed on the next step under parallel load.
    await waitFor(() => expect(sampleReceptionSummary).toHaveAttribute("aria-expanded", "false"));
    fireEvent.click(sampleReceptionSummary);
    expect(screen.getByText("Sample No.")).toBeInTheDocument();
    expect(screen.getAllByText("26-0434/01").length).toBeGreaterThan(0);
    expect(screen.getByText("Date reported")).toBeInTheDocument();
    expect(screen.getAllByText("2026-12-04").length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Sample No. *")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Date reported")).not.toBeInTheDocument();
  });

  it("keeps depth fields in soil reception summaries", async () => {
    sessionStorage.setItem("reception_handoff_data", JSON.stringify({
      rcNo: "RC-26-0434",
      testType: "PSD",
      material: "soil",
      sampleDepthLabel: "1-2",
    }));

    renderWizard("/record?material=soil&test=grading&rcNo=RC-26-0434&from=reception");

    const receptionSummary = await screen.findByRole("button", { name: "Reception details" });
    expect(receptionSummary).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(receptionSummary);
    expect(screen.getByText("Depth from (m)")).toBeInTheDocument();
    expect(screen.getByText("Depth to (m)")).toBeInTheDocument();
  });

  it("restores the current step after the wizard remounts", async () => {
    sessionStorage.setItem("cransfield_record_wizard", JSON.stringify({ material: "soil", testKey: "proctor" }));
    sessionStorage.setItem("cransfield_record_wizard_step", "2");

    renderWizard("/record");
    expect(await screen.findByRole("heading", { name: "Which project is this for?" })).toBeInTheDocument();

    cleanup();
    renderWizard("/record");
    expect(await screen.findByRole("heading", { name: "Which project is this for?" })).toBeInTheDocument();
  });

  it("does not send a restored step back to Material when a test definition is temporarily absent", async () => {
    sessionStorage.setItem("cransfield_record_wizard", JSON.stringify({ material: "soil", testKey: "proctor" }));
    sessionStorage.setItem("cransfield_record_wizard_step", "2");
    const definitions = wizardMocks.testDefinitions;
    wizardMocks.testDefinitions = [];

    try {
      renderWizard("/record");
      expect(await screen.findByRole("heading", { name: "Which project is this for?" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Step 3: Project" })).toHaveAttribute("aria-current", "step");
    } finally {
      cleanup();
      wizardMocks.testDefinitions = definitions;
    }
  });

  it("uses the URL test and project instead of a conflicting saved draft", async () => {
    sessionStorage.setItem("cransfield_record_wizard", JSON.stringify({
      material: "soil",
      testKey: "atterberg",
      projectId: 12,
      templateProjectId: 12,
      projectName: "Stale project",
      clientName: "Stale client",
      sampleId: "STALE-SAMPLE",
    }));
    wizardMocks.fetchFullProject.mockResolvedValueOnce({
      id: 59,
      name: "Coring project",
      client_name: "Coring client",
    });
    renderWizard("/record?material=concrete&test=coring&projectId=59");

    // With a project id in the URL the wizard starts at the sample details step,
    // not the project chooser, using the URL project instead of the stale draft.
    expect(await screen.findByRole("heading", { name: /Coring .*sample details/ })).toBeInTheDocument();
    expect(screen.queryByText("Use an existing project as a template or create a new one.")).not.toBeInTheDocument();
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem("cransfield_record_wizard") ?? "{}")).toMatchObject({
      material: "concrete",
      testKey: "coring",
      projectId: 59,
      projectName: "Coring project",
      clientName: "Coring client",
      templateProjectId: null,
      sampleId: "",
    }));
  });

  it("shows materials without bottom navigation and opens the selected material's tests", async () => {
    renderWizard("/record");

    expect(screen.getByRole("heading", { name: "What are you testing today?" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Soil/ }));

    expect(await screen.findByRole("heading", { name: "Which test are you reporting?" })).toBeInTheDocument();
    expect(screen.getByText("Soil", { selector: "p" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Want to leave without saving?");
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    expect(await screen.findByRole("heading", { name: "What are you testing today?" })).toBeInTheDocument();
  });

  it("stays on the current step when backward navigation is dismissed and preserves the draft", async () => {
    renderWizard("/record");
    fireEvent.click(screen.getByRole("button", { name: /Soil/ }));
    await screen.findByRole("heading", { name: "Which test are you reporting?" });
    fireEvent.click(screen.getByRole("button", { name: /Density\/Moisture Content Relationship/ }));

    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Want to leave without saving?");
    fireEvent.click(screen.getByRole("button", { name: "Stay here" }));

    expect(screen.getByRole("heading", { name: "Which test are you reporting?" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem("cransfield_record_wizard") ?? "{}")).toMatchObject({
      material: "soil",
      testKey: "proctor",
    });
  });

  it("confirms backward navigation from an earlier stepper item", async () => {
    renderWizard("/record");
    fireEvent.click(screen.getByRole("button", { name: /Soil/ }));
    await screen.findByRole("heading", { name: "Which test are you reporting?" });
    fireEvent.click(screen.getByRole("button", { name: /Density\/Moisture Content Relationship/ }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await screen.findByRole("combobox", { name: "Project" });

    fireEvent.click(screen.getByRole("button", { name: "Step 2: Test type" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Want to leave without saving?");
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));

    expect(await screen.findByRole("heading", { name: "Which test are you reporting?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Density\/Moisture Content Relationship/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("requires selecting an available test before Continue advances", async () => {
    renderWizard("/record");
    fireEvent.click(screen.getByRole("button", { name: /Soil/ }));

    const continueButton = await screen.findByRole("button", { name: /Continue/ });
    expect(continueButton).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /Density\/Moisture Content Relationship/ }));
    expect(screen.getByRole("heading", { name: "Which test are you reporting?" })).toBeInTheDocument();
    expect(continueButton).toBeEnabled();

    fireEvent.click(continueButton);
    expect(await screen.findByRole("combobox", { name: "Project" })).toBeInTheDocument();
  });

  it("keeps Concrete on Select test and opens the new project form for a new test", async () => {
    renderWizard("/record");
    fireEvent.click(screen.getByRole("button", { name: /Concrete/ }));

    expect(await screen.findByRole("heading", { name: "Which test are you reporting?" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Compressive Strength/ }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));

    expect(await screen.findByRole("heading", { name: "Select test to edit" })).toBeInTheDocument();
    expect(screen.getByText("Step 3 of 5")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Step 3: Select test" })).toHaveAttribute("aria-current", "step");

    fireEvent.click(screen.getByRole("button", { name: /Create new test/ }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("New project");
    expect(screen.getByLabelText("Project name *")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Project" })).not.toBeInTheDocument();
  });

  it("routes a preselected Concrete test to Select test when existing compressive tests are available", async () => {
    wizardMocks.listCompressiveTests.mockResolvedValue({
      data: [{
        id: 7,
        project_id: 42,
        test_key: "compressive",
        date_tested: "2026-06-18",
        cement: "Cement",
        fine_aggregate: "Fine aggregate",
        coarse_aggregate: "Coarse aggregate",
        contractor: "Contractor",
        concrete_class: "C25",
        section: "Section A",
        made_by: "Technician",
        slump: "50",
        client_ref: "REF-7",
        created_at: "2026-06-18T00:00:00Z",
        updated_at: "2026-06-18T00:00:00Z",
      }],
    });

    renderWizard("/record?material=concrete&test=compressive");

    expect(await screen.findByRole("heading", { name: "Select test to edit" })).toBeInTheDocument();
    expect(screen.getByText("Step 3 of 5")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Step 3: Select test" })).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("button", { name: /Back/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Create new test/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Continue/ })).toBeDisabled();
  });

  it("requires county details before continuing with a selected compressive test", async () => {
    wizardMocks.listCompressiveTests.mockResolvedValue({
      data: [{
        id: 7,
        project_id: 42,
        test_key: "compressive",
        date_tested: "2026-06-18",
        cement: "Cement",
        fine_aggregate: "Fine aggregate",
        coarse_aggregate: "Coarse aggregate",
        contractor: "Contractor",
        concrete_class: "C25",
        section: "Section A",
        made_by: "Technician",
        slump: "50",
        client_ref: "REF-7",
        created_at: "2026-06-18T00:00:00Z",
        updated_at: "2026-06-18T00:00:00Z",
      }],
    });
    renderWizard("/record?material=concrete&test=compressive");

    await screen.findByRole("heading", { name: "Select test to edit" });
    fireEvent.click(screen.getByRole("combobox", { name: "Existing tests" }));
    fireEvent.click(await screen.findByRole("option", { name: /REF-7/ }));

    await waitFor(() => expect(screen.getByRole("button", { name: /Continue/ })).toBeDisabled());
    fireEvent.change(screen.getByLabelText("County *"), { target: { value: "Nairobi" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /Continue/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));

    expect(await screen.findByRole("heading", { name: "Concrete cube details" })).toBeInTheDocument();
  });

  it("recovers the wizard when the selected test's project no longer exists", async () => {
    wizardMocks.listCompressiveTests.mockResolvedValue({
      data: [{
        id: 1,
        project_id: 11,
        test_key: "compressive",
        date_tested: "2026-05-11",
        cement: "dd",
        fine_aggregate: "dd",
        coarse_aggregate: "dd",
        contractor: "Contractor",
        concrete_class: "dd",
        section: "dd",
        made_by: "dd",
        slump: "dd",
        client_ref: "REF-1",
        created_at: "2026-05-11T07:05:15Z",
        updated_at: "2026-05-11T07:05:15Z",
      }],
    });
    wizardMocks.fetchFullProject.mockRejectedValue(new Error("Record not found"));

    renderWizard("/record?material=concrete&test=compressive");

    await screen.findByRole("heading", { name: "Select test to edit" });
    fireEvent.click(screen.getByRole("combobox", { name: "Existing tests" }));
    fireEvent.click(await screen.findByRole("option", { name: /REF-1/ }));

    // The test's own fields still load from the row...
    await waitFor(() => expect(wizardMocks.fetchFullProject).toHaveBeenCalledWith(11));
    expect(screen.getByDisplayValue("Contractor")).toBeInTheDocument();
    // ...but the stale project reference is cleared so the wizard no longer
    // points at a project id that does not exist, and the user gets a recovery
    // path instead of the dead-end "Couldn't load project details" toast.
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      "The project for this test was deleted. Choose a project to continue.",
    ));
    expect(wizardMocks.updateProjectMetadata).toHaveBeenCalledWith(expect.objectContaining({
      currentProjectId: null,
    }));
  });

  it("opens the new project form directly when creating a new compressive test", async () => {
    wizardMocks.listCompressiveTests.mockResolvedValue({
      data: [{
        id: 7,
        project_id: 42,
        test_key: "compressive",
        date_tested: "2026-06-18",
        cement: "Cement",
        fine_aggregate: "Fine aggregate",
        coarse_aggregate: "Coarse aggregate",
        contractor: "Contractor",
        concrete_class: "C25",
        section: "Section A",
        made_by: "Technician",
        slump: "50",
        client_ref: "REF-7",
        created_at: "2026-06-18T00:00:00Z",
        updated_at: "2026-06-18T00:00:00Z",
      }],
    });
    renderWizard("/record?material=concrete&test=compressive");

    await screen.findByRole("heading", { name: "Select test to edit" });
    fireEvent.click(screen.getByRole("button", { name: /Create new test/ }));

    expect(await screen.findByRole("dialog")).toHaveTextContent("New project");
    expect(screen.queryByText("Choose a project")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Project date")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Date submitted")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create project" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("heading", { name: "Select test to edit" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Create new test/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("routes a preselected Concrete test to Select test when no existing tests are available", async () => {
    renderWizard("/record?material=concrete&test=compressive");

    expect(await screen.findByRole("heading", { name: "Select test to edit" })).toBeInTheDocument();
    expect(screen.getByText("Step 3 of 5")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create new test" })).toBeEnabled();
    expect(screen.queryByRole("heading", { name: "Which project is this for?" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Create new test" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("New project");
  });

  it("shows the Concrete project fields in reference order and supports optional custom fields", async () => {
    renderWizard("/record?material=concrete&test=compressive");
    await screen.findByRole("heading", { name: "Select test to edit" });
    fireEvent.click(screen.getByRole("button", { name: "Create new test" }));

    const dialog = await screen.findByRole("dialog");
    const labels = Array.from(dialog.querySelectorAll("label")).map((label) => label.textContent);
    expect(labels).toEqual([
      "Project name *",
      "Client name *",
      "Engineering standard",
      "Contractor *",
      "County *",
      "Submitted by",
      "Date submitted",
      "Custom fields (optional)",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Add custom field" }));
    expect(screen.getByLabelText("Custom field 1 name")).toBeInTheDocument();
    expect(screen.getByLabelText("Custom field 1 value")).toBeInTheDocument();
  });

  it("creates a project from the new-test modal and advances to cube details", async () => {
    renderWizard("/record?material=concrete&test=compressive");
    await screen.findByRole("heading", { name: "Select test to edit" });
    fireEvent.click(screen.getByRole("button", { name: "Create new test" }));
    await screen.findByRole("heading", { name: "New project" });

    fireEvent.change(await screen.findByLabelText("Project name *"), { target: { value: "Concrete project" } });
    fireEvent.change(screen.getByLabelText("Client name *"), { target: { value: "Client" } });
    fireEvent.change(screen.getByLabelText("Contractor *"), { target: { value: "Contractor Ltd" } });
    fireEvent.change(screen.getByLabelText("County *"), { target: { value: "Nairobi" } });
    fireEvent.change(screen.getByLabelText("Submitted by"), { target: { value: "Engineer" } });
    fireEvent.change(screen.getByLabelText("Date submitted"), { target: { value: "2026-06-18" } });
    fireEvent.click(screen.getByRole("button", { name: "Add custom field" }));
    fireEvent.change(screen.getByLabelText("Custom field 1 name"), { target: { value: "Reference" } });
    fireEvent.change(screen.getByLabelText("Custom field 1 value"), { target: { value: "REF-7" } });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));

    expect(await screen.findByRole("heading", { name: "Concrete cube details" })).toBeInTheDocument();
    expect(wizardMocks.createRecord).toHaveBeenCalledWith("projects", expect.objectContaining({
      name: "Concrete project",
      client_name: "Client",
      contractor: "Contractor Ltd",
      county: "Nairobi",
      submitted_by: "Engineer",
      date_submitted: "2026-06-18",
      custom_fields: [{ name: "Reference", value: "REF-7" }],
    }));
    expect(wizardMocks.updateProjectMetadata).toHaveBeenCalledWith(expect.objectContaining({
      currentProjectId: 43,
      contractor: "Contractor Ltd",
      county: "Nairobi",
      submittedBy: "Engineer",
      dateSubmitted: "2026-06-18",
      customFields: [{ name: "Reference", value: "REF-7" }],
    }));
  });

  it("renders the required cube details in reference order and advances only when complete", async () => {
    renderWizard("/record?material=concrete&test=compressive");
    await screen.findByRole("heading", { name: "Select test to edit" });
    fireEvent.click(screen.getByRole("button", { name: "Create new test" }));

    fireEvent.change(await screen.findByLabelText("Project name *"), { target: { value: "Concrete project" } });
    fireEvent.change(screen.getByLabelText("Client name *"), { target: { value: "Client" } });
    fireEvent.change(screen.getByLabelText("Contractor *"), { target: { value: "Contractor Ltd" } });
    fireEvent.change(screen.getByLabelText("County *"), { target: { value: "Nairobi" } });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));

    expect(await screen.findByText("Step 4 of 5")).toBeInTheDocument();
    const labels = Array.from(document.querySelectorAll("label")).map((label) => label.textContent);
    expect(labels.slice(-9)).toEqual([
      "Cement *",
      "Fine Aggregate *",
      "Coarse Aggregate *",
      "Concrete class *",
      "County *",
      "Date casted *",
      "Made by *",
      "Section *",
      "Slump *",
    ]);
    expect(screen.queryByLabelText("Sample ID")).not.toBeInTheDocument();
    const continueButton = screen.getByRole("button", { name: /Continue/ });
    expect(continueButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Cement *"), { target: { value: "Cement" } });
    fireEvent.change(screen.getByLabelText("Fine Aggregate *"), { target: { value: "Fine aggregate" } });
    fireEvent.change(screen.getByLabelText("Coarse Aggregate *"), { target: { value: "Coarse aggregate" } });
    fireEvent.change(screen.getByLabelText("Concrete class *"), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText("Made by *"), { target: { value: "Contractor" } });
    fireEvent.change(screen.getByLabelText("Section *"), { target: { value: "Tank slab" } });
    fireEvent.change(screen.getByLabelText("Slump *"), { target: { value: "N/A" } });
    fireEvent.change(screen.getByLabelText("County *"), { target: { value: "Nakuru" } });
    expect(screen.getByDisplayValue("Nakuru")).toBeInTheDocument();
    expect(continueButton).toBeEnabled();

    fireEvent.click(continueButton);
    expect(await screen.findByRole("heading", { name: "Ready to record" })).toBeInTheDocument();
  });
});

describe("RecordTestWizard project loading", () => {
  it("opens the Atterberg wizard when there are no existing projects", async () => {
    renderWizard("/record?material=soil&test=atterberg");

    expect(await screen.findByRole("heading", { name: "Which project is this for?" })).toBeInTheDocument();
    expect(await screen.findByText("No existing projects for this test. Create a new project to continue.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New project" })).toBeEnabled();
  });

  it("does not reload a successful empty result and keeps project creation available", async () => {
    renderWizard();

    const selector = await screen.findByRole("combobox", { name: "Project" });
    expect(await screen.findByText("No existing projects for this test. Create a new project to continue.")).toBeInTheDocument();
    expect(selector).toBeDisabled();
    expect(wizardMocks.listRecords).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "New project" })).toBeEnabled();
  });

  it("treats projects filtered out by the selected test as an empty successful result", async () => {
    wizardMocks.listRecords.mockResolvedValue({
      data: [{ id: 41, name: "Grading project", client_name: "Client", project_date: null, test_type: "grading" }],
    });
    renderWizard();

    const selector = await screen.findByRole("combobox", { name: "Project" });
    expect(await screen.findByText("No existing projects for this test. Create a new project to continue.")).toBeInTheDocument();
    expect(selector).toBeDisabled();
    expect(wizardMocks.listRecords).toHaveBeenCalledTimes(1);
  });

  it("allows selecting an existing project after a non-empty response", async () => {
    wizardMocks.listRecords.mockResolvedValue({
      data: [{ id: 42, name: "Existing project", client_name: "Client", project_date: null, test_type: "proctor" }],
    });
    renderWizard();

    const selector = await screen.findByRole("combobox", { name: "Project" });
    await waitFor(() => expect(wizardMocks.listRecords).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(selector).toBeEnabled());
    fireEvent.click(selector);
    fireEvent.click(await screen.findByRole("option", { name: /Existing project/ }));

    await waitFor(() => expect(screen.getByRole("button", { name: /Continue/ })).toBeEnabled());
    expect(wizardMocks.listRecords).toHaveBeenCalledTimes(1);
  });

  it("only retries a rejected request after the user clicks Retry", async () => {
    wizardMocks.listRecords
      .mockRejectedValueOnce(new Error("Network unavailable"))
      .mockResolvedValueOnce({ data: [] });
    renderWizard();

    expect(await screen.findByText("Network unavailable")).toBeInTheDocument();
    expect(wizardMocks.listRecords).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(wizardMocks.listRecords).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("No existing projects for this test. Create a new project to continue.")).toBeInTheDocument();
    expect(wizardMocks.listRecords).toHaveBeenCalledTimes(2);
  });

  it("shows and saves the project date when creating a grading project", async () => {
    renderWizard("/record?material=soil&test=grading");

    await screen.findByRole("combobox", { name: "Project" });
    fireEvent.click(screen.getByRole("button", { name: "New project" }));

    fireEvent.change(await screen.findByLabelText("Project date"), { target: { value: "2026-06-18" } });
    fireEvent.change(screen.getByLabelText("Project name *"), { target: { value: "Grading project" } });
    fireEvent.change(screen.getByLabelText("Client name *"), { target: { value: "Client" } });
    fireEvent.change(screen.getByLabelText("Contractor *"), { target: { value: "Contractor Ltd" } });
    fireEvent.change(screen.getByLabelText("County *"), { target: { value: "Nairobi" } });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));

    await waitFor(() => expect(wizardMocks.createRecord).toHaveBeenCalledWith("projects", expect.objectContaining({
      name: "Grading project",
      client_name: "Client",
      project_date: "2026-06-18",
      test_type: "grading",
    })));
  });
});

describe("RecordTestWizard existing-project clone", () => {
  it("clones an existing Proctor project so the record starts as a new project", async () => {
    wizardMocks.listRecords.mockResolvedValue({
      data: [{ id: 42, name: "Existing project", client_name: "Client", project_date: null, test_type: "proctor" }],
    });

    render(
      <SidebarProvider>
        <MemoryRouter initialEntries={["/record?material=soil&test=proctor"]}>
          <RecordTestWizard />
          <LocationProbe />
        </MemoryRouter>
      </SidebarProvider>,
    );

    const selector = await screen.findByRole("combobox", { name: "Project" });
    await waitFor(() => expect(selector).toBeEnabled());
    fireEvent.click(selector);
    fireEvent.click(await screen.findByRole("option", { name: /Existing project/ }));

    // Selecting an existing project opens the template flow, not a direct reuse of it:
    // the wizard asks for the copy's details before continuing.
    expect(await screen.findByText("New project details")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: /Continue/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));

    expect(await screen.findByRole("heading", { name: "Proctor — sample details" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Sample ID *"), { target: { value: "BH04" } });
    fireEvent.change(screen.getByLabelText("Sample No. *"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("Sample Depth From (m) *"), { target: { value: "1.0" } });
    fireEvent.change(screen.getByLabelText("Sample Depth To (m) *"), { target: { value: "2.0" } });
    fireEvent.change(screen.getByLabelText("Sampled & Submitted by *"), { target: { value: "J. Doe" } });
    fireEvent.change(screen.getByLabelText("Date Submitted *"), { target: { value: "2026-06-10" } });
    fireEvent.change(screen.getByLabelText("Date Tested *"), { target: { value: "2026-06-11" } });
    fireEvent.change(screen.getByLabelText("Tested by"), { target: { value: "S. Technician" } });
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));

    expect(await screen.findByRole("heading", { name: "Ready to record" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Start recording/ }));
    await waitFor(() => expect(wizardMocks.updateRecordMetadata).toHaveBeenCalledWith("proctor", expect.objectContaining({
      sampledSubmittedBy: "J. Doe",
      testedBy: "S. Technician",
    })));

    // A new project row is created from the template...
    await waitFor(() => expect(wizardMocks.createRecord).toHaveBeenCalledWith(
      "projects",
      expect.objectContaining({ name: "Existing project", client_name: "Client", test_type: "proctor" }),
    ));
    // ...and the record opens against the clone, carrying the original as the structure source.
    await waitFor(() => expect(screen.getByTestId("current-location")).toHaveTextContent(
      "/tests?newRecord=1&fromProject=43&sourceProjectId=42#proctor",
    ));
  });
});
