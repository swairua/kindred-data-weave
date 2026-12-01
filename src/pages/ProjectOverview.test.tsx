import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import Projects from "@/pages/Projects";
import ProjectOverview from "@/pages/ProjectOverview";
import { SidebarProvider } from "@/components/ui/sidebar";

const overviewMocks = vi.hoisted(() => ({
  fetchFullProject: vi.fn(),
  listRecords: vi.fn(),
  updateRecord: vi.fn(),
  updateProjectMetadata: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  fetchFullProject: overviewMocks.fetchFullProject,
  listRecords: overviewMocks.listRecords,
  listAllRecords: async (
    table: string,
    params: Record<string, unknown> = {},
    options?: { onPage?: (rows: unknown[], total: number) => void },
  ) => {
    const response = await overviewMocks.listRecords(table, { ...params, limit: 500, offset: 0 });
    const rows = (response?.data ?? []) as unknown[];
    options?.onPage?.(rows, rows.length);
    return { ...response, data: rows, offset: 0 };
  },
  updateRecord: overviewMocks.updateRecord,
}));

vi.mock("@/context/SessionContext", () => ({
  useSession: () => ({ user: { id: 1, name: "Test User", email: "test@example.com" }, logout: vi.fn() }),
}));

vi.mock("@/context/TestDataContext", () => ({
  useTestData: () => ({ updateProjectMetadata: overviewMocks.updateProjectMetadata }),
}));

vi.mock("@/components/Navigation", () => ({ default: () => null }));

const project = {
  id: 42,
  name: "Grading project",
  client_name: "Client",
  project_date: "2026-06-01",
  lab_organization: "Cransfield Lab",
  date_reported: "2026-06-10",
  checked_by: "Reviewer",
  contractor: "Contractor Ltd",
  county: "Nairobi",
};

const Location = () => {
  const location = useLocation();
  return <div data-testid="current-location">{`${location.pathname}${location.search}${location.hash}`}</div>;
};

const renderOverview = (initialEntry = "/projects/42") => render(
  <SidebarProvider>
    <MemoryRouter initialEntries={[initialEntry]}>
      <Location />
      <Routes>
        <Route path="/projects" element={<Projects />} />
        <Route path="/projects/:projectId" element={<ProjectOverview />} />
        <Route path="/tests" element={<div>Test editor</div>} />
      </Routes>
    </MemoryRouter>
  </SidebarProvider>,
);

afterEach(cleanup);

beforeEach(() => {
  overviewMocks.fetchFullProject.mockReset().mockResolvedValue(project);
  overviewMocks.listRecords.mockReset().mockResolvedValue({
    data: [{
      id: 88,
      project_id: 42,
      test_key: "grading",
      name: "Particle Size Distribution",
      status: "in-progress",
      updated_at: "2026-06-12 10:00:00",
    }],
  });
  overviewMocks.updateRecord.mockReset().mockResolvedValue({ data: project });
  overviewMocks.updateProjectMetadata.mockReset();
});

describe("ProjectOverview", () => {
  it("opens a selected project from the main list into its overview", async () => {
    // The mock has to include at least one enabled test result for project 42 —
    // it drives both the per-project sample badge and the Open button target.
    overviewMocks.listRecords.mockImplementation((table: string) => Promise.resolve({
      data: table === "projects" ? [project] : [
        { id: 88, project_id: 42, test_key: "atterberg", name: "Atterberg Limits", updated_at: "2026-06-12 10:00:00" },
      ],
    }));
    renderOverview("/projects");

    fireEvent.click(await screen.findByRole("button", { name: /Open/ }));
    expect(await screen.findByTestId("current-location")).toHaveTextContent("/projects/42");
  });

  it("lists projects newest first", async () => {
    // created_at disagrees with project_date on purpose: the list is ordered by
    // actual creation time, not the report date.
    const projects = [
      { ...project, id: 42, name: "Older project", project_date: "2026-01-01", created_at: "2025-01-01 00:00:00" },
      { ...project, id: 43, name: "Newer project", project_date: "2025-01-01", created_at: "2026-01-01 00:00:00" },
    ];
    overviewMocks.listRecords.mockImplementation((table: string) => Promise.resolve({
      data: table === "projects" ? projects : table === "test_results"
        ? projects.map((item) => ({ id: item.id, project_id: item.id, test_key: "atterberg" }))
        : [],
    }));
    renderOverview("/projects");

    const rows = await screen.findAllByRole("row");
    expect(rows[1]).toHaveTextContent("Newer project");
    expect(rows[2]).toHaveTextContent("Older project");
  });

  it("opens the selected grading project at its latest resumable grading result", async () => {
    const gradingProject = { ...project, test_type: "grading" };
    overviewMocks.listRecords.mockImplementation((table: string) => Promise.resolve({
      data: table === "projects" ? [gradingProject] : [
        { id: 88, project_id: 42, test_key: "grading", updated_at: "2026-06-11", payload_json: { project: { records: [{}] } } },
        { id: 90, project_id: 42, test_key: "grading", updated_at: "2026-06-12", payload_json: { project: { records: [{}] } } },
        { id: 91, project_id: 42, test_key: "grading", updated_at: "2026-06-13", payload_json: { project: { records: [null, {}] } } },
        { id: 99, project_id: 43, test_key: "grading", updated_at: "2026-06-14", payload_json: { project: { records: [{}] } } },
      ],
    }));
    renderOverview("/projects");

    fireEvent.click(await screen.findByRole("button", { name: /Open/ }));
    expect(await screen.findByTestId("current-location")).toHaveTextContent("/tests?projectId=42&resultId=90#grading");
  });

  it("starts a new grading record for a project with no resumable grading result", async () => {
    const gradingProject = { ...project, test_type: "grading" };
    overviewMocks.listRecords.mockImplementation((table: string) => Promise.resolve({
      data: table === "projects" ? [gradingProject] : [
        { id: 88, project_id: 42, test_key: "grading", updated_at: "2026-06-12", payload_json: "{}" },
      ],
    }));
    renderOverview("/projects");

    fireEvent.click(await screen.findByRole("button", { name: /Open/ }));
    expect(await screen.findByTestId("current-location")).toHaveTextContent("/tests?newRecord=1&fromProject=42#grading");
  });

  it("shows saved test records and opens the selected test for the same project", async () => {
    renderOverview();

    expect(await screen.findByRole("heading", { name: "Grading project" })).toBeInTheDocument();
    expect(screen.getByText("Particle Size Distribution")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit test" }));
    expect(await screen.findByTestId("current-location")).toHaveTextContent("/tests?projectId=42&resultId=88#grading");
  });

  it("opens Atterberg with the selected project ID", async () => {
    renderOverview();

    fireEvent.click(await screen.findByRole("button", { name: "Add Atterberg" }));
    expect(await screen.findByTestId("current-location")).toHaveTextContent("/tests?projectId=42#atterberg");
  });

  it("offers an add-test action inside the empty project state", async () => {
    overviewMocks.listRecords.mockResolvedValue({ data: [] });
    renderOverview();

    expect(await screen.findByText("No tests recorded yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add Atterberg test" }));

    expect(await screen.findByTestId("current-location")).toHaveTextContent("/tests?projectId=42#atterberg");
  });

  it("offers a blank PSD record from a grading project even when one is already saved", async () => {
    overviewMocks.fetchFullProject.mockResolvedValue({ ...project, test_type: "grading" });
    overviewMocks.listRecords.mockResolvedValue({
      data: [{ id: 88, project_id: 42, test_key: "grading", name: "Particle Size Distribution", status: "in-progress", updated_at: "2026-06-12" }],
    });
    renderOverview();

    fireEvent.click(await screen.findByRole("button", { name: "Add Grading" }));
    expect(await screen.findByTestId("current-location")).toHaveTextContent("/tests?projectId=42&newRecord=1#grading");
  });

  it("updates project metadata by ID and syncs the saved values", async () => {
    overviewMocks.updateRecord.mockResolvedValue({ data: { ...project, name: "Updated grading project" } });
    renderOverview();

    // Waiting on the mock (no DOM traversal) lets React flush the loaded
    // project through act() before the first DOM query runs, which keeps
    // this page-suite test inside its timeout on slow machines.
    await waitFor(() => expect(overviewMocks.fetchFullProject).toHaveBeenCalledWith(42));
    fireEvent.click(await screen.findByRole("button", { name: "Edit project" }));
    fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "Updated grading project" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(overviewMocks.updateRecord).toHaveBeenCalledWith("projects", 42, expect.objectContaining({
      name: "Updated grading project",
      client_name: "Client",
      project_date: "2026-06-01",
    })));
    expect(await screen.findByRole("heading", { name: "Updated grading project" })).toBeInTheDocument();
    expect(overviewMocks.updateProjectMetadata).toHaveBeenCalledWith(expect.objectContaining({
      projectName: "Updated grading project",
      currentProjectId: 42,
    }));
  });

  it("keeps unsaved values visible when the project update fails", async () => {
    overviewMocks.updateRecord.mockRejectedValue(new Error("Save failed"));
    renderOverview();

    // Same mock-first wait as above: flush the loaded project before querying the DOM.
    await waitFor(() => expect(overviewMocks.fetchFullProject).toHaveBeenCalledWith(42));
    fireEvent.click(await screen.findByRole("button", { name: "Edit project" }));
    fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "Unsaved name" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Save failed");
    expect(screen.getByLabelText("Project name")).toHaveValue("Unsaved name");
  });
});
