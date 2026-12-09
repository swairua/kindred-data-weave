import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import GradingTest from "@/components/soil/GradingTest";
import { ProjectContext } from "@/context/ProjectContext";

const gradingMocks = vi.hoisted(() => ({ listRecords: vi.fn(), createRecord: vi.fn(), updateRecord: vi.fn() }));

vi.mock("@/lib/api", () => ({
  listRecords: gradingMocks.listRecords,
  createRecord: gradingMocks.createRecord,
  deleteRecord: vi.fn(),
  updateRecord: gradingMocks.updateRecord,
}));

vi.mock("@/context/TestDataContext", () => ({
  useTestData: () => ({ recordMetadata: {} }),
}));

vi.mock("@/components/TestSection", async () => {
  const { createElement, Fragment } = await import("react");
  return { default: ({ children }: { children: ReactNode }) => createElement(Fragment, null, children) };
});

// Ids and project ids are strings because that is what the PHP API returns: `api.php` uses a plain
// `new mysqli(...)` and `hydrateRow()` only decodes `*_json` columns.
const savedResults = [
  {
    id: "88",
    project_id: "42",
    test_key: "grading",
    payload_json: { project: { records: [{ sampleNumber: "Selected sample", sampledSubmittedBy: "Sample submitter", testedBy: "Lab technician", samplePreparation: { initialDryMass: "123" } }] } },
  },
  {
    id: "89",
    project_id: "42",
    test_key: "grading",
    payload_json: { project: { records: [{ sampleNumber: "Newest sample", samplePreparation: { initialDryMass: "999" } }] } },
  },
  {
    // 100 g sample: 15 g retained on 0.6 mm, 20 g on 0.3 mm, 15 g on 0.15 mm, 5 g on 0.075 mm
    // and 45 g in the pan, so 85% passes the No. 40 sieve and 45% passes the No. 200 sieve.
    id: "90",
    project_id: "42",
    test_key: "grading",
    payload_json: {
      project: {
        records: [{
          sampleNumber: "Group index sample",
          classification: { liquidLimit: "30", plasticLimit: "19" },
          sieveRows: [
            { sieveSize: "0.6", weightRetained: "15" },
            { sieveSize: "0.425", weightRetained: "0" },
            { sieveSize: "0.3", weightRetained: "20" },
            { sieveSize: "0.15", weightRetained: "15" },
            { sieveSize: "0.075", weightRetained: "5" },
            { sieveSize: "<0.063", weightRetained: "45" },
          ],
        }],
      },
    },
  },
  {
    // Granular soil (20% passing No. 200, PI 4) with no No. 10 / No. 40 rows:
    // the A-1 verdict is an approximation and the banner must say so.
    id: "91",
    project_id: "42",
    test_key: "grading",
    payload_json: {
      project: {
        records: [{
          sampleNumber: "Granular evidence sample",
          classification: { liquidLimit: "30", plasticLimit: "26" },
          sieveRows: [
            { sieveSize: "4.75 (No. 4)", weightRetained: "60" },
            { sieveSize: "0.075", weightRetained: "20" },
            { sieveSize: "<0.063", weightRetained: "20" },
          ],
        }],
      },
    },
  },
  {
    // P40 measured at 30% but no No. 10 row: A-1-b is verifiable while A-1-a
    // cannot be ruled in or out, so only the No. 10 warning may show.
    id: "92",
    project_id: "42",
    test_key: "grading",
    payload_json: {
      project: {
        records: [{
          sampleNumber: "Partial evidence sample",
          classification: { liquidLimit: "30", plasticLimit: "26" },
          sieveRows: [
            { sieveSize: "4.75 (No. 4)", weightRetained: "10" },
            { sieveSize: "0.425", weightRetained: "60" },
            { sieveSize: "0.075", weightRetained: "15" },
            { sieveSize: "<0.063", weightRetained: "15" },
          ],
        }],
      },
    },
  },
  {
    // Sieved 176.4 g: 40.22 g on No. 4, 9.35 g on 0.15 mm, 126.83 g in the pan. The stored
    // washed mass is stale (151.6 g, the mass left over from quartering) and must be ignored.
    id: "93",
    project_id: "42",
    test_key: "grading",
    payload_json: {
      project: {
        records: [{
          sampleNumber: "Quartered sample",
          samplePreparation: { initialDryMass: "328.0", washedOvenDryMass: "151.6" },
          sieveRows: [
            { sieveSize: "4.75 (No. 4)", weightRetained: "40.22" },
            { sieveSize: "0.15", weightRetained: "9.35" },
            { sieveSize: "<0.063", weightRetained: "126.83" },
          ],
        }],
      },
    },
  },
  {
    id: "94",
    project_id: "42",
    test_key: "grading",
    payload_json: {
      project: {
        records: [{
          sampleNumber: "Moisture corrected sample",
          samplePreparation: { initialDryMass: "600" },
          moisture: { wetMass: "512", dryMass: "500" },
          sieveRows: [
            { sieveSize: "4.75 (No. 4)", weightRetained: "480" },
            { sieveSize: "<0.075", weightRetained: "" },
          ],
        }],
      },
    },
  },
  {
    id: "95",
    project_id: "42",
    test_key: "grading",
    payload_json: {
      project: {
        records: [{
          sampleNumber: "Invalid mass balance sample",
          samplePreparation: { initialDryMass: "100" },
          sieveRows: [
            { sieveSize: "4.75 (No. 4)", weightRetained: "101" },
            { sieveSize: "<0.075", weightRetained: "" },
          ],
        }],
      },
    },
  },
];

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

beforeEach(() => {
  gradingMocks.listRecords.mockReset().mockResolvedValue({ data: savedResults });
  gradingMocks.createRecord.mockReset();
  gradingMocks.updateRecord.mockReset();
});

afterEach(cleanup);

describe("GradingTest selected record", () => {
  it("ignores a result ID when the URL selects a different test", async () => {
    render(
      <MemoryRouter initialEntries={["/tests?projectId=42&resultId=999#coring"]}>
        <ProjectContext.Provider value={{ projectName: "Grading project", clientName: "Client", date: "2026-06-12", currentProjectId: 42 }}>
          <GradingTest testKey="grading" />
        </ProjectContext.Provider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Selected sample")).toBeInTheDocument();
    expect(screen.queryByText("Result 999 was not found for this project. It may have been deleted, or it may belong to another user.")).not.toBeInTheDocument();
  });

  it("opens blank when a new record is started from an existing project", async () => {
    render(
      <MemoryRouter initialEntries={["/tests?newRecord=1&fromProject=44&sourceProjectId=42#grading"]}>
        <ProjectContext.Provider value={{ projectName: "Cloned project", clientName: "Client", date: "2026-06-12", currentProjectId: 44 }}>
          <GradingTest testKey="grading" />
        </ProjectContext.Provider>
      </MemoryRouter>,
    );

    // The form renders, but the source project's saved measurements are never copied in...
    expect(await screen.findByText("Record results — BS 1377 Part 2")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("123")).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue("999")).not.toBeInTheDocument();
    expect(screen.queryByText("Selected sample")).not.toBeInTheDocument();
    // ...and no stored row id is loaded, so the first save creates a new row instead of
    // updating the original project's record.
    expect(gradingMocks.listRecords).not.toHaveBeenCalled();
  });

  it("does not save through a stale PSD result link", async () => {
    render(
      <MemoryRouter initialEntries={["/tests?projectId=42&resultId=999#grading"]}>
        <ProjectContext.Provider value={{ projectName: "Grading project", clientName: "Client", date: "2026-06-12", currentProjectId: 42 }}>
          <GradingTest testKey="grading" />
        </ProjectContext.Provider>
      </MemoryRouter>,
    );

    const saveButton = await screen.findByRole("button", { name: "Save" });
    await waitFor(() => expect(saveButton).toBeEnabled());
    fireEvent.click(saveButton);
    expect(gradingMocks.listRecords).toHaveBeenCalled();
    expect(await screen.findByText("This PSD result could not be found. Reload the project before saving.")).toBeInTheDocument();
    expect(gradingMocks.createRecord).not.toHaveBeenCalled();
    expect(gradingMocks.updateRecord).not.toHaveBeenCalled();
  });

  it("loads the saved result ID from the project overview", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/tests?projectId=42&resultId=88&testKey=grading"]}>
        <ProjectContext.Provider value={{ projectName: "Grading project", clientName: "Client", date: "2026-06-12", dateReported: "2026-06-18", currentProjectId: 42 }}>
          <GradingTest testKey="grading" />
        </ProjectContext.Provider>
      </MemoryRouter>,
    );

    expect(await screen.findByDisplayValue("123")).toBeInTheDocument();
    expect(screen.getByText("Selected sample")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("999")).not.toBeInTheDocument();
    expect(screen.getByText("Record results — BS 1377 Part 2")).toBeInTheDocument();
    const sectionOrder = [
      "Sample preparation",
      "Moisture content at preparation",
      "Soil classification",
      "Wet & dry sieve analysis to BS 1377-2:1990:9.2/9.3",
      "Hydrometer analysis to BS 1377-2:1990:9.5",
      "Particle size distribution graph",
    ];
    const sectionOffsets = sectionOrder.map((title) => container.textContent?.indexOf(title) ?? -1);
    expect(sectionOffsets).toEqual([...sectionOffsets].sort((a, b) => a - b));
    expect(screen.getByText("Group Index")).toBeInTheDocument();
    expect(screen.getByText("Atterberg")).toBeInTheDocument();
    // The grading curve is now the BS 1377-2 sheet, so the ASTM fraction legend is gone.
    expect(screen.getByText("SILT FRACTION")).toBeInTheDocument();
    expect(screen.getByText("SAND FRACTION")).toBeInTheDocument();
    expect(screen.getByText("GRAVEL FRACTION")).toBeInTheDocument();
    expect(screen.queryByText("Fines (<0.075 mm)")).not.toBeInTheDocument();
    // CLAY FRACTION and BOULDERS each appear once, on the sub-fraction row;
    // the SILT / SAND / GRAVEL captions sit on the fraction band row below.
    expect(screen.getAllByText("CLAY FRACTION")).toHaveLength(1);
    expect(screen.getAllByText("BOULDERS")).toHaveLength(1);
    expect(screen.getAllByText("Fine")).toHaveLength(3);
    expect(screen.getAllByText("Medium")).toHaveLength(3);
    expect(screen.getAllByText("Coarse")).toHaveLength(3);
    expect(screen.queryByText("FRACTION")).not.toBeInTheDocument();
    expect(screen.getByText("Passing (%)")).toBeInTheDocument();
    expect(screen.getByText("Particle size (mm)")).toBeInTheDocument();
    expect(screen.getByText("PARTICLE SIZE DISTRIBUTION GRAPH")).toBeInTheDocument();
    // testedBy appears both in the printable sheet table and the TESTED BY card.
    expect(screen.getAllByText("Lab technician").length).toBeGreaterThan(0);
    expect(screen.queryByText("Sample submitter")).not.toBeInTheDocument();
    expect(screen.getByText("2026-06-18")).toBeInTheDocument();
    expect(screen.getByText("Scroll →")).toBeInTheDocument();
    expect(screen.getByText("Particle size distribution graph")).toBeInTheDocument();
    expect(screen.getByText("Hydrometer analysis to BS 1377-2:1990:9.5")).toBeInTheDocument();

    // PDF, Print and Save share one right-aligned row under TESTED BY.
    expect(screen.getByRole("button", { name: "PDF" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Delete/ })).not.toBeInTheDocument();
    // The grading report is issued as a PDF sheet only; no spreadsheet formats are offered.
    expect(screen.queryByRole("button", { name: /Export/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Excel")).not.toBeInTheDocument();
    expect(screen.queryByText("CSV")).not.toBeInTheDocument();
  });

  it("takes the AASHTO group index from the No. 200 sieve, not the No. 40 sieve", async () => {
    render(
      <MemoryRouter initialEntries={["/tests?projectId=42&resultId=90#grading"]}>
        <ProjectContext.Provider value={{ projectName: "Grading project", clientName: "Client", date: "2026-06-12", currentProjectId: 42 }}>
          <GradingTest testKey="grading" />
        </ProjectContext.Provider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Group index sample")).toBeInTheDocument();
    // 45% passing No. 200 with LL 30 and PI 11 gives (10)(0.15) + 0.01(30)(1) = 1.8 → 2.
    // The 85% passing No. 40 of the same sample would have reported 8.
    expect(screen.getByText("Group Index").closest("label")).toHaveTextContent("Group Index2");
  });

  it("flags unverifiable granular groups when the No. 10 / No. 40 sieves are missing", async () => {
    render(
      <MemoryRouter initialEntries={["/tests?projectId=42&resultId=91#grading"]}>
        <ProjectContext.Provider value={{ projectName: "Grading project", clientName: "Client", date: "2026-06-12", currentProjectId: 42 }}>
          <GradingTest testKey="grading" />
        </ProjectContext.Provider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Granular evidence sample")).toBeInTheDocument();
    // 20% fines with PI 4 can only be an approximate A-1-a without P10/P40.
    expect(screen.getByText("AASHTO group").closest("label")).toHaveTextContent("A-1-a");
    expect(screen.getByText("AASHTO evidence:")).toBeInTheDocument();
    expect(screen.getByText(/A-1-a, A-1-b and A-3 cannot be verified/)).toBeInTheDocument();
    expect(screen.getByText(/The group shown is an approximation/)).toBeInTheDocument();
    // P10/P40 read as auto while gravel/sand/fines compute from the table.
    expect(screen.getByText("No. 10 passing P10 (%)").closest("label")).toHaveTextContent("auto");
    expect(screen.getByText("No. 40 passing P40 (%)").closest("label")).toHaveTextContent("auto");
    expect(screen.getByText("Fines (%)").closest("label")).toHaveTextContent("20.0");
  });

  it("derives fines and washed mass from the sieve table, ignoring a stale washed value", async () => {
    render(
      <MemoryRouter initialEntries={["/tests?projectId=42&resultId=93#grading"]}>
        <ProjectContext.Provider value={{ projectName: "Grading project", clientName: "Client", date: "2026-06-12", currentProjectId: 42 }}>
          <GradingTest testKey="grading" />
        </ProjectContext.Provider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Quartered sample")).toBeInTheDocument();
    expect(screen.getByText("Fines %").parentElement).toHaveTextContent("71.9");
    expect(screen.getByText("Fine mass (g)").parentElement).toHaveTextContent("126.8");
    expect(screen.getByText("Washed & oven-dried mass (g)").parentElement).toHaveTextContent("201.2");
  });

  it("applies the diagram moisture subtraction to the sieve mass balance", async () => {
    render(
      <MemoryRouter initialEntries={["/tests?projectId=42&resultId=94#grading"]}>
        <ProjectContext.Provider value={{ projectName: "Grading project", clientName: "Client", date: "2026-06-12", currentProjectId: 42 }}>
          <GradingTest testKey="grading" />
        </ProjectContext.Provider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Moisture corrected sample")).toBeInTheDocument();
    expect(screen.getByText("Moisture-corrected initial mass (g)").parentElement).toHaveTextContent("585.6");
    expect(screen.getByText("Washed & oven-dried mass (g)").parentElement).toHaveTextContent("480.0");
    expect(screen.getByText("Fine mass (g)").parentElement).toHaveTextContent("105.6");
    expect(screen.getByText("Fines %").parentElement).toHaveTextContent("18.0");
  });

  it("flags an impossible mass balance and blocks save and PDF actions", async () => {
    render(
      <MemoryRouter initialEntries={["/tests?projectId=42&resultId=95#grading"]}>
        <ProjectContext.Provider value={{ projectName: "Grading project", clientName: "Client", date: "2026-06-12", currentProjectId: 42 }}>
          <GradingTest testKey="grading" />
        </ProjectContext.Provider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Invalid mass balance sample")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("measured sieve masses total 101.0 g");
    expect(screen.getByRole("alert")).toHaveTextContent("exceeding the moisture-corrected initial mass (100.0 g) by 1.0 g");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "PDF" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Print" })).toBeDisabled();
  });

  it("verifies A-1-b from P40 while flagging only the missing No. 10", async () => {
    render(
      <MemoryRouter initialEntries={["/tests?projectId=42&resultId=92#grading"]}>
        <ProjectContext.Provider value={{ projectName: "Grading project", clientName: "Client", date: "2026-06-12", currentProjectId: 42 }}>
          <GradingTest testKey="grading" />
        </ProjectContext.Provider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Partial evidence sample")).toBeInTheDocument();
    // P40 30% with 15% fines and PI 4 satisfies A-1-b outright.
    expect(screen.getByText("AASHTO group").closest("label")).toHaveTextContent("A-1-b");
    expect(screen.getByText(/A-1-a cannot be fully verified/)).toBeInTheDocument();
    expect(screen.queryByText(/A-1-a, A-1-b and A-3 cannot be verified/)).not.toBeInTheDocument();
    expect(screen.getByText("No. 40 passing P40 (%)").closest("label")).toHaveTextContent("30.0");
  });
});
