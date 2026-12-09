import { fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { cleanup } from "@testing-library/react";
import TestResults from "@/pages/TestResults";
import { SidebarProvider } from "@/components/ui/sidebar";

const resultsMocks = vi.hoisted(() => ({ listRecords: vi.fn() }));
const contextMocks = vi.hoisted(() => ({ updateProjectMetadata: vi.fn(), tests: {} as Record<string, { id: string; enabled?: boolean }> , testDefinitions: null as null | Array<{ test_key: string; name: string; category: string; sort_order: number; enabled: boolean }> }));

vi.mock("@/lib/api", () => ({
  listRecords: resultsMocks.listRecords,
  listAllRecords: resultsMocks.listRecords,
}));

vi.mock("@/context/TestDataContext", () => ({
  useTestData: () => ({
    tests: contextMocks.tests,
    recordMetadata: {},
    projectMetadata: {},
    updateProjectMetadata: contextMocks.updateProjectMetadata,
    testDefinitions: contextMocks.testDefinitions ?? [
      { test_key: "grading", name: "Particle Size Distribution", category: "soil", sort_order: 2, enabled: true },
      { test_key: "proctor", name: "Density/Moisture Content Relationship", category: "soil", sort_order: 3, enabled: true },
      { test_key: "compressive", name: "Compressive Strength Test", category: "concrete", sort_order: 1, enabled: true },
      { test_key: "atterberg", name: "Atterberg Limits", category: "soil", sort_order: 1, enabled: true },
    ],
  }),
}));

vi.mock("@/context/ProjectContext", () => ({
  useProject: () => ({ projectName: "", clientName: "", date: "2026-06-12", currentProjectId: 10 }),
}));

vi.mock("@/context/SessionContext", () => ({
  useSession: () => ({
    user: { id: 1, name: "Lab Admin", email: "admin@example.com" },
    logout: vi.fn(),
    refreshUser: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/context/NavigationLoadingContext", () => ({
  NavigationLoadingProvider: ({ children }: { children: React.ReactNode }) => children,
  useNavigationLoading: () => ({ isNavigating: false, navigationProgress: 0, startNavigation: vi.fn(), completeNavigation: vi.fn(), updateProgress: vi.fn() }),
}));

const LocationProbe = () => {
  const location = useLocation();
  return <div data-testid="current-location">{`${location.pathname}${location.search}${location.hash}`}</div>;
};

const renderResults = () =>
  render(
    createElement(
      MemoryRouter,
      null,
      createElement(
        SidebarProvider,
        null,
        createElement(TestResults, null),
        createElement(LocationProbe, null),
      ),
    ),
  );

const gradingRow = (id: string, updatedAt: string, records: unknown[]) => ({
  id,
  project_id: "42",
  test_key: "grading",
  name: "Particle Size Distribution",
  project_name: "Grading project",
  updated_at: updatedAt,
  payload_json: { project: { records } },
});

afterEach(cleanup);

// Each test mounts the whole page, sidebar included, which is slow under parallel load.
// Passed as the waitFor options argument, not the matcher options.
const FIND = { timeout: 10000 };

beforeEach(() => {
  resultsMocks.listRecords.mockReset().mockResolvedValue({ data: [] });
  contextMocks.updateProjectMetadata.mockReset();
  contextMocks.tests = {};
  contextMocks.testDefinitions = null;
});

// Each test mounts the whole page, sidebar included, which is slow under parallel load.
describe("TestResults duplicate handling", () => {
  it("lists a test once when the database holds several rows for the same project and test", async () => {
    resultsMocks.listRecords.mockResolvedValue({
      data: [
        gradingRow("88", "2026-06-10 09:00:00", [{ sampleNumber: "Oldest" }]),
        gradingRow("90", "2026-06-12 09:00:00", [{ sampleNumber: "Newest" }]),
        gradingRow("89", "2026-06-11 09:00:00", [{ sampleNumber: "Middle" }]),
      ],
    });

    renderResults();

    // The depth cell renders as "Depth: <value>", so match on the value with a substring matcher.
    expect(await screen.findByText(/Newest/, undefined, FIND)).toBeInTheDocument();
    // The two older duplicates must not add extra lines to the table.
    expect(screen.queryByText(/Oldest/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Middle/)).not.toBeInTheDocument();
    expect(await screen.findAllByRole("button", { name: "Open →" }, FIND)).toHaveLength(1);
  });

  it("opens the newest row of each pair, identified by resultId", async () => {
    resultsMocks.listRecords.mockResolvedValue({
      data: [
        gradingRow("88", "2026-06-10 09:00:00", [{ sampleNumber: "Oldest" }]),
        gradingRow("90", "2026-06-12 09:00:00", [{ sampleNumber: "Newest" }]),
      ],
    });

    renderResults();
    fireEvent.click(await screen.findByRole("button", { name: "Open →" }, FIND));

    expect(await screen.findByTestId("current-location", undefined, FIND)).toHaveTextContent("/tests?projectId=42&resultId=90&testKey=grading#grading");
  });

  it("carries the sample key so the exact sample of a shared row is opened", async () => {
    // The migrated shape: one row per sample, carrying the record id in sample_key.
    resultsMocks.listRecords.mockResolvedValue({
      data: [
        {
          id: "301",
          project_id: "19",
          test_key: "atterberg",
          name: "KIKUYU",
          project_name: "KIKUYU",
          sample_key: "record-b",
          sample_label: "BH02",
          sort_order: 1,
          updated_at: "2026-06-12 09:00:00",
          payload_json: { project: { records: [{ id: "record-b", label: "BH02" }] } },
        },
      ],
    });

    renderResults();
    fireEvent.click(await screen.findByRole("button", { name: "Open →" }, FIND));

    expect(await screen.findByTestId("current-location", undefined, FIND)).toHaveTextContent(
      "/tests?projectId=19&resultId=301&testKey=atterberg&sampleKey=record-b#atterberg",
    );
  });

  it("falls back to a resumable row when the newest duplicate has no first record", async () => {
    resultsMocks.listRecords.mockResolvedValue({
      data: [
        gradingRow("88", "2026-06-10 09:00:00", [{ sampleNumber: "Resumable" }]),
        gradingRow("91", "2026-06-13 09:00:00", [null, {}]),
      ],
    });

    renderResults();

    expect(await screen.findByText(/Resumable/, undefined, FIND)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Open →" }, FIND));
    expect(await screen.findByTestId("current-location", undefined, FIND)).toHaveTextContent("/tests?projectId=42&resultId=88&testKey=grading#grading");
  });

  it("keeps different tests of the same project as separate rows", async () => {
    resultsMocks.listRecords.mockResolvedValue({
      data: [
        gradingRow("88", "2026-06-10 09:00:00", [{ sampleNumber: "PSD" }]),
        { ...gradingRow("95", "2026-06-11 09:00:00", [{ sampleNumber: "Proctor" }]), test_key: "proctor", name: "Density/Moisture Content Relationship" },
      ],
    });

    renderResults();

    expect(await screen.findAllByRole("button", { name: "Open →" }, FIND)).toHaveLength(2);
    // Each test type is labelled on its own row.
    expect(screen.getAllByText("Particle Size Distribution").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Density/Moisture Content Relationship").length).toBeGreaterThan(0);
  });
  it("leaves a different project's duplicate rows listed", async () => {
    resultsMocks.listRecords.mockResolvedValue({
      data: [
        gradingRow("88", "2026-06-10 09:00:00", [{ sampleNumber: "Project 42" }]),
        { ...gradingRow("99", "2026-06-11 09:00:00", [{ sampleNumber: "Project 43" }]), project_id: "43" },
      ],
    });

    renderResults();

    // Deduping is scoped to (project, test), so a second project still gets its own row.
    expect(await screen.findAllByRole("button", { name: "Open →" }, FIND)).toHaveLength(2);
  });

  it("orders the register newest first", async () => {
    // Displayed dates intentionally disagree with update dates so rows sort by what the table shows.
    resultsMocks.listRecords.mockResolvedValue({
      data: [
        { ...gradingRow("10", "2026-06-20 09:00:00", [{ sampleNumber: "Oldest" }]), project_id: "42", created_at: "2026-05-01 09:00:00" },
        { ...gradingRow("15", "2026-05-01 09:00:00", [{ sampleNumber: "Middle" }]), project_id: "43", created_at: "2026-06-10 09:00:00" },
        { ...gradingRow("20", "2026-06-10 09:00:00", [{ sampleNumber: "Newest" }]), project_id: "44", created_at: "2026-06-20 09:00:00" },
      ],
    });

    const { container } = renderResults();

    await screen.findByText(/Newest/, undefined, FIND);
    const depths = Array.from(container.querySelectorAll("tbody tr")).map((row) => row.textContent ?? "");
    expect(depths).toHaveLength(3);
    expect(depths[0]).toMatch(/Newest/);
    expect(depths[1]).toMatch(/Middle/);
    expect(depths[2]).toMatch(/Oldest/);
  });

  it("keeps the samples of one project together and in their stored order", async () => {
    // Both sample rows inherit the parent row's timestamp, so the stable sort has to leave
    // them adjacent and in sort_order rather than scattering them.
    const sample = (id: string, order: number, depth: string) => ({
      ...gradingRow(id, "2026-06-12 09:00:00", [{ sampleNumber: depth }]),
      project_id: "42",
      sample_key: `record-${id}`,
      sample_label: "BH01",
      sort_order: order,
    });
    resultsMocks.listRecords.mockResolvedValue({
      data: [sample("30", 0, "0.0-3.0"), sample("31", 1, "3.0-7.5"), sample("32", 2, "7.5-10.0")],
    });

    const { container } = renderResults();

    await screen.findByText(/0\.0-3\.0/, undefined, FIND);
    const depths = Array.from(container.querySelectorAll("tbody tr")).map((row) => row.textContent ?? "");
    expect(depths).toHaveLength(3);
    expect(depths[0]).toMatch(/0\.0-3\.0/);
    expect(depths[1]).toMatch(/3\.0-7\.5/);
    expect(depths[2]).toMatch(/7\.5-10\.0/);
  });
}, 30000);

describe("TestResults empty definitions fallback", () => {
  it("shows results for enabled fallback tests when no definitions are available", async () => {
    contextMocks.tests = { grading: { id: "grading", enabled: true } };
    contextMocks.testDefinitions = [];
    resultsMocks.listRecords.mockResolvedValue({
      data: [gradingRow("101", "2026-06-12 09:00:00", [{ sampleNumber: "Fallback sample" }])],
    });

    renderResults();

    expect(await screen.findByText(/Fallback sample/, undefined, FIND)).toBeInTheDocument();
  });

  it("does not report a failed results request as an empty register", async () => {
    resultsMocks.listRecords.mockRejectedValue(new Error("Network unavailable"));

    renderResults();

    expect(await screen.findByRole("alert", undefined, FIND)).toHaveTextContent("Could not load test results: Network unavailable");
    expect(screen.queryByText("No test results found")).not.toBeInTheDocument();
  });
});

describe("TestResults test type filter", () => {
  beforeEach(() => {
    HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  it("shows compressive rows when their dropdown label differs from the stored test name", async () => {
    resultsMocks.listRecords.mockResolvedValue({
      data: [
        gradingRow("90", "2026-06-12 09:00:00", [{ sampleNumber: "Grading sample" }]),
        {
          id: "407",
          project_id: "43",
          test_key: "compressive",
          name: "Compressive Strength Test",
          project_name: "Cube project",
          category: "concrete",
          updated_at: "2026-06-11 09:00:00",
          payload_json: { test: { compressiveTestId: 2, dataPoints: 9 } },
        },
      ],
    });

    renderResults();
    await screen.findAllByRole("button", { name: "Open →" }, FIND);

    const testTypeTrigger = screen
      .getAllByRole("combobox")
      .find((element) => element.textContent?.includes("All test types"));
    if (!testTypeTrigger) throw new Error("Test Type filter not rendered");
    fireEvent.click(testTypeTrigger);
    fireEvent.click(await screen.findByRole("option", { name: "Compressive Strength" }, FIND));

    expect(await screen.findByText("Cube project", undefined, FIND)).toBeInTheDocument();
    expect(screen.queryByText(/Grading sample/)).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Open →" })).toHaveLength(1);
  });
});
