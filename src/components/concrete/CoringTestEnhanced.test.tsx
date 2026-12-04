import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import CoringTest from "@/components/concrete/CoringTestEnhanced";
import { ProjectContext } from "@/context/ProjectContext";
import { TooltipProvider } from "@/components/ui/tooltip";

const coringMocks = vi.hoisted(() => ({
  loadTestResult: vi.fn(),
  saveTestResult: vi.fn(),
  updateTest: vi.fn(),
  updateRecordMetadata: vi.fn(),
}));

vi.mock("@/lib/testResultPersistence", () => ({
  loadTestResult: coringMocks.loadTestResult,
  saveTestResult: coringMocks.saveTestResult,
}));

vi.mock("@/lib/api", () => ({
  buildApiUrl: vi.fn(() => "https://lab.wayrus.co.ke/api.php"),
  getSessionToken: vi.fn(() => null),
  saveReceptionConsignment: vi.fn(),
  listRecords: vi.fn().mockResolvedValue({ data: [] }),
  readRecord: vi.fn(),
  uploadCoringPhoto: vi.fn(),
  discardCoringPhoto: vi.fn(),
}));

vi.mock("@/context/TestDataContext", () => ({
  useTestData: () => ({
    recordMetadata: {},
    updateTest: coringMocks.updateTest,
    updateRecordMetadata: coringMocks.updateRecordMetadata,
  }),
}));

vi.mock("@/context/TestAccordionContext", () => ({
  useTestAccordion: () => ({ openTestKey: "coring", setOpenTestKey: vi.fn() }),
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

const renderCoring = (entry: string) => render(
  <MemoryRouter initialEntries={[entry]}>
    <ProjectContext.Provider value={{ projectName: "Project A", clientName: "Client", date: "2026-12-05", currentProjectId: 141 }}>
      <TooltipProvider>
        <CoringTest testKey="coring" />
      </TooltipProvider>
    </ProjectContext.Provider>
  </MemoryRouter>,
);

afterEach(cleanup);

beforeEach(() => {
  coringMocks.loadTestResult.mockReset().mockResolvedValue(null);
  coringMocks.saveTestResult.mockReset();
  coringMocks.updateTest.mockReset();
  coringMocks.updateRecordMetadata.mockReset();
});

describe("Coring new records", () => {
  it("starts empty and only adds a blank row when Add Core is selected", async () => {
    renderCoring("/tests?newRecord=1&fromProject=141#coring");

    expect(screen.getByText("No cores added yet. Select Add Core to enter test measurements.")).toBeInTheDocument();
    expect(screen.getByText("No cores")).toBeInTheDocument();
    expect(screen.queryByText("Reception & Project Creation")).not.toBeInTheDocument();
    expect(screen.queryByTestId("coring-core-1")).not.toBeInTheDocument();
    expect(coringMocks.loadTestResult).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("coring-add-core"));

    expect(await screen.findByTestId("coring-core-1")).toBeInTheDocument();
    screen.getAllByPlaceholderText("82").forEach((input) => expect(input).toHaveValue(null));
    expect(screen.getByPlaceholderText("150")).toHaveValue(null);
    expect(screen.queryByText("No cores added yet. Select Add Core to enter test measurements.")).not.toBeInTheDocument();
  });

  it("keeps reception actions available in the standalone Coring flow", () => {
    renderCoring("/tests#coring");

    expect(screen.getByText("Reception & Project Creation")).toBeInTheDocument();
  });
});
