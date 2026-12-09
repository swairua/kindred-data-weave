import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import Reception from "@/pages/Reception";
import LogConsignment from "@/pages/LogConsignment";
import { SidebarProvider } from "@/components/ui/sidebar";
import type { ReceptionConsignmentInput } from "@/lib/reception";

const receptionMocks = vi.hoisted(() => ({
  listReceptionConsignments: vi.fn(),
  saveReceptionConsignment: vi.fn(),
  listReceptionFieldDefinitions: vi.fn().mockResolvedValue([]),
  listReceptionPhotos: vi.fn().mockResolvedValue([]),
  readRecord: vi.fn(),
  listRecords: vi.fn().mockResolvedValue({ data: [] }),
  uploadReceptionPhotoWithProgress: vi.fn().mockResolvedValue(null),
  deleteReceptionPhoto: vi.fn().mockResolvedValue(true),
  generateReceptionAckPDF: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  listReceptionConsignments: receptionMocks.listReceptionConsignments,
  saveReceptionConsignment: receptionMocks.saveReceptionConsignment,
  listReceptionFieldDefinitions: receptionMocks.listReceptionFieldDefinitions,
  listReceptionPhotos: receptionMocks.listReceptionPhotos,
  readRecord: receptionMocks.readRecord,
  listRecords: receptionMocks.listRecords,
  uploadReceptionPhotoWithProgress: receptionMocks.uploadReceptionPhotoWithProgress,
  deleteReceptionPhoto: receptionMocks.deleteReceptionPhoto,
}));

vi.mock("@/lib/receptionAckPdfGenerator", () => ({
  generateReceptionAckPDF: receptionMocks.generateReceptionAckPDF,
}));

vi.mock("@/context/SessionContext", () => ({
  useSession: () => ({
    user: { id: 1, name: "Eng. Anthony Murage", email: "a@example.com" },
    logout: vi.fn(),
  }),
}));

vi.mock("@/components/Navigation", () => ({ default: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

/** The RC-26-0418 consignment from the reference mockup, as the API returns it. */
const mockConsignment = (): ReceptionConsignmentInput => ({
  rcNo: "RC-26-0418",
  jobNo: "26-0418",
  client: "Kenya Railways",
  project: "KUMIP Line 1",
  clientRef: "KR-SSF-0093",
  deliveredBy: "Joel Wairua",
  receivedAt: "2026-10-19T09:58",
  methodSet: "BS 1377-2:2022",
  receivedBy: "Eng. Anthony Murage",
  storagePlan: "Auto by type",
  status: "on-hold",
  samples: [
    {
      labId: "26-0418/01",
      clientMark: "BH07-D1",
      location: "BH07",
      depthLabel: "0.50-1.00",
      sampleType: "Disturbed bulk",
      container: "Heavy-duty bag",
      condition: "Intact",
      tests: ["MC", "PSD", "ATT", "CMP", "CBR"],
    },
    {
      labId: "26-0418/04",
      clientMark: "BH07-U2",
      location: "BH07",
      depthLabel: "4.50-4.95",
      sampleType: "Undisturbed U100",
      container: "U100 tube, waxed & capped",
      condition: "Seal broken",
      tests: ["UU"],
    },
  ],
});

/** Mirrors the current location so navigation can be asserted. */
const LocationProbe = () => {
  const location = useLocation();
  return (
    <div data-testid="current-location">
      {location.pathname}
      {location.search}
    </div>
  );
};

const renderReception = () =>
  render(
    <SidebarProvider>
      <MemoryRouter initialEntries={["/reception"]}>
        <Reception />
        <LocationProbe />
      </MemoryRouter>
    </SidebarProvider>,
  );

const renderLogConsignment = (entry = "/reception/new") =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/reception/:rcNo" element={<LogConsignment />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );

const findConsignmentHeader = (rcNo: string) =>
  screen.findByText((_, element) =>
    element?.tagName === "SPAN" && element.textContent?.replace(/\s+/g, " ").trim() === `Consignment ${rcNo}`,
  );

afterEach(cleanup);

beforeAll(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  receptionMocks.listReceptionConsignments.mockReset().mockResolvedValue([mockConsignment()]);
  receptionMocks.saveReceptionConsignment.mockReset().mockResolvedValue(undefined);
  receptionMocks.readRecord.mockReset().mockResolvedValue({ data: { id: 110 } });
  receptionMocks.generateReceptionAckPDF.mockReset().mockResolvedValue(undefined);
});

describe("Reception dashboard", () => {
  it("counts only cube breaks due today in the summary card", async () => {
    const castDate = (daysAgo: number) => {
      const date = new Date();
      date.setDate(date.getDate() - daysAgo);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    };
    const todayDue = { ...mockConsignment(), cubeCastDate: castDate(7) };
    const overdue = { ...mockConsignment(), rcNo: "RC-26-0417", jobNo: "26-0417", cubeCastDate: castDate(8) };
    receptionMocks.listReceptionConsignments.mockResolvedValue([todayDue, overdue]);

    renderReception();

    const dueTodayCard = (await screen.findByText("Cubes due today")).closest(".rounded-lg");
    expect(dueTodayCard).toHaveTextContent("1");
    expect(dueTodayCard).toHaveTextContent("across 1 job");
  });

  it("lists the consignment with its client, samples and status", async () => {
    renderReception();

    expect((await screen.findAllByText(/RC-26-0418/)).length).toBeGreaterThan(0);
    expect(screen.getByText("Kenya Railways")).toBeInTheDocument();
    // The status pill for the RC-26-0418 row says "On hold"
    expect(screen.getAllByText("On hold").length).toBeGreaterThan(0);
  });

  it("hides processed consignments by default and paginates newest-first in groups of ten", async () => {
    const consignments = Array.from({ length: 12 }, (_, index) => {
      const received = new Date(2026, 10, 19 - index);
      return {
        ...mockConsignment(),
        rcNo: `RC-26-${String(421 - index).padStart(4, "0")}`,
        receivedAt: `${received.getFullYear()}-${String(received.getMonth() + 1).padStart(2, "0")}-${String(received.getDate()).padStart(2, "0")}T09:00`,
        status: index === 0 ? "processed" as const : "logged" as const,
      };
    });
    receptionMocks.listReceptionConsignments.mockResolvedValue(consignments);
    renderReception();

    expect(await screen.findByText("RC-26-0420 - Soil: bulk, U100")).toBeInTheDocument();
    expect(screen.queryByText("RC-26-0421 - Soil: bulk, U100")).not.toBeInTheDocument();
    expect(screen.queryByText("RC-26-0410 - Soil: bulk, U100")).not.toBeInTheDocument();
    expect(screen.getByText("Showing 1–10 of 11")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("RC-26-0410 - Soil: bulk, U100")).toBeInTheDocument();
    expect(screen.getByText("Showing 11–11 of 11")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Show processed/ }));
    expect(await screen.findByText("RC-26-0421 - Soil: bulk, U100")).toBeInTheDocument();
    expect(screen.getByText("Showing 1–10 of 12")).toBeInTheDocument();
  });

  it("shows the held sample in the on-hold rail", async () => {
    renderReception();

    expect((await screen.findAllByText(/26-0418\/04/)).length).toBeGreaterThan(0);
  });

  it("filters the table down to consignments that are to log", async () => {
    receptionMocks.listReceptionConsignments.mockResolvedValue([
      mockConsignment(),
      { ...mockConsignment(), rcNo: "RC-26-0416", status: "draft", samples: [] },
    ]);
    renderReception();

    await screen.findAllByText(/RC-26-0418/);
    expect(screen.queryAllByText(/RC-26-0416/)).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /To log/ }));

    expect((await screen.findAllByText(/RC-26-0416/)).length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/RC-26-0418/)).toHaveLength(0);
  });
  it("narrows the list when searching by Lab ID", async () => {
    receptionMocks.listReceptionConsignments.mockResolvedValue([
      mockConsignment(),
      { ...mockConsignment(), rcNo: "RC-26-0416", jobNo: "26-0416", samples: [] },
    ]);
    renderReception();

    await screen.findAllByText(/RC-26-0418/);
    fireEvent.change(screen.getByPlaceholderText(/Scan label/), { target: { value: "26-0418/04" } });

    expect((await screen.findAllByText(/RC-26-0418/)).length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/RC-26-0416/)).toHaveLength(0);
  });
});
describe("Log consignment wizard", () => {
  it("seeds a new draft with the next consignment number and a first sample", async () => {
    renderLogConsignment();

    expect(await screen.findByText("RC-26-0419")).toBeInTheDocument();
    expect(screen.getByText("26-0419")).toBeInTheDocument();
    expect(screen.getByText("CR-26-0419")).toBeInTheDocument();
    expect(screen.getByText((_, element) => element?.tagName === "SPAN" && element.textContent?.replace(/\s+/g, " ").trim() === "Tests 0 selected")).toBeInTheDocument();
    expect(screen.getByText((_, element) => element?.tagName === "SPAN" && /Received \d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(element.textContent?.replace(/\s+/g, " ").trim() ?? ""))).toBeInTheDocument();
    expect(screen.getByText((_, element) => element?.tagName === "SPAN" && element.textContent?.replace(/\s+/g, " ").trim() === "Lab IDs 26-0419/01")).toBeInTheDocument();
    expect(screen.queryByText("Summary")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Receive ·/ })).not.toBeInTheDocument();
  });

  it("blocks step one until a received material is selected", async () => {
    renderLogConsignment();

    await findConsignmentHeader("RC-26-0419");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByRole("button", { name: "Soil" })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Select at least one material received.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Received materials/ })).toHaveAttribute("aria-current", "step");

    fireEvent.click(screen.getByRole("button", { name: "Soil" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("button", { name: /Client, project/ })).toHaveAttribute("aria-current", "step");
  });

  it("blocks step two and highlights missing client details", async () => {
    renderLogConsignment();

    await findConsignmentHeader("RC-26-0419");
    fireEvent.click(screen.getByRole("button", { name: "Soil" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByLabelText("Client")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Client is required.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Client, project/ })).toHaveAttribute("aria-current", "step");
    await waitFor(() => expect(screen.getByLabelText("Client")).toHaveFocus());
  });

  it("blocks step two when Project is cleared and focuses the missing field", async () => {
    renderLogConsignment("/reception/RC-26-0418");

    await findConsignmentHeader("RC-26-0418");
    fireEvent.click(screen.getByRole("button", { name: /Client, project/ }));
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByLabelText("Project")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Project is required.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Project")).toHaveFocus());
    expect(screen.getByRole("button", { name: /Client, project/ })).toHaveAttribute("aria-current", "step");
  });

  it("blocks step three and highlights missing sample details", async () => {
    renderLogConsignment();

    await findConsignmentHeader("RC-26-0419");
    fireEvent.click(screen.getByRole("button", { name: "Soil" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "Kenya Railways" } });
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "KUMIP Line 1" } });
    fireEvent.change(screen.getByLabelText("Delivered by"), { target: { value: "Joel Wairua" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByPlaceholderText("BH07-D1")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Sample 1 needs a client mark.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Sample details & due dates/ })).toHaveAttribute("aria-current", "step");
    await waitFor(() => expect(screen.getByPlaceholderText("BH07-D1")).toHaveFocus());
  });

  it("normalizes nullable saved required fields and focuses the first one on continue", async () => {
    receptionMocks.listReceptionConsignments.mockResolvedValue([
      {
        ...mockConsignment(),
        client: null as unknown as string,
        deliveredBy: null as unknown as string,
        samples: [{ ...mockConsignment().samples[0], clientMark: null as unknown as string }],
      },
    ]);
    renderLogConsignment("/reception/RC-26-0418");

    await waitFor(() => expect(screen.getByRole("button", { name: "Soil" })).toHaveAttribute("aria-pressed", "true"));
    fireEvent.click(screen.getByRole("button", { name: /Client, project/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByLabelText("Client")).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(screen.getByLabelText("Client")).toHaveFocus());
    expect(screen.getByRole("button", { name: /Client, project/ })).toHaveAttribute("aria-current", "step");
  });

  it("shows sample details in step three and the summary in step four", async () => {
    renderLogConsignment();

    await findConsignmentHeader("RC-26-0419");
    fireEvent.click(screen.getByRole("button", { name: "Soil" }));
    fireEvent.click(screen.getByRole("button", { name: /Client, project/ }));
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "Kenya Railways" } });
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "KUMIP Line 1" } });
    fireEvent.change(screen.getByLabelText("Delivered by"), { target: { value: "Joel Wairua" } });
    expect(screen.queryByText("Summary")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "3 · Sample details and due dates" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Sample details & due dates/ }));
    expect(screen.getByRole("heading", { name: "3 · Sample details and due dates" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Lab ID" })).not.toBeInTheDocument();
    expect(screen.queryByText("Summary")).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("BH07-D1"), { target: { value: "BH07-D1" } });

    fireEvent.click(screen.getByRole("button", { name: /Which tests to be conducted/ }));
    expect(screen.getByRole("heading", { name: "4 · Which tests to be conducted" })).toBeInTheDocument();
    expect(screen.getByText("Summary")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Receive ·/ })).toBeInTheDocument();
  });

  it("shows automatic 7- and 28-day cube due dates from the cast date", async () => {
    renderLogConsignment();

    await findConsignmentHeader("RC-26-0419");
    fireEvent.click(screen.getByRole("button", { name: "Concrete cubes" }));
    fireEvent.click(screen.getByRole("button", { name: /Client, project/ }));
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "Kenya Railways" } });
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "KUMIP Line 1" } });
    fireEvent.change(screen.getByLabelText("Delivered by"), { target: { value: "Joel Wairua" } });
    fireEvent.click(screen.getByRole("button", { name: /Sample details & due dates/ }));
    fireEvent.click(screen.getAllByRole("combobox")[0]);
    fireEvent.click(await screen.findByRole("option", { name: "Concrete cubes" }));
    fireEvent.change(screen.getByLabelText("Cubes cast on"), { target: { value: "2026-01-01" } });

    expect(screen.getByText(/7-day 2026-01-08 · 28-day 2026-01-29/)).toBeInTheDocument();
  });

  it("stores a due date for an individual non-cube sample", async () => {
    renderLogConsignment();

    await findConsignmentHeader("RC-26-0419");
    fireEvent.click(screen.getByRole("button", { name: /Client, project/ }));
    fireEvent.click(screen.getByRole("button", { name: /Sample details & due dates/ }));
    fireEvent.change(screen.getByLabelText("Due date for 26-0419/01"), { target: { value: "2026-01-15" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(receptionMocks.saveReceptionConsignment).toHaveBeenCalled());
    const saved = receptionMocks.saveReceptionConsignment.mock.calls[0][0] as ReceptionConsignmentInput;
    expect(saved.samples[0].dueDate).toBe("2026-01-15");
  });

  it("adds a custom sample tag to the sample type list", async () => {
    renderLogConsignment();

    await findConsignmentHeader("RC-26-0419");
    fireEvent.click(screen.getByRole("button", { name: "Add custom item" }));
    fireEvent.change(screen.getByLabelText("Custom sample tag"), { target: { value: "Reinforcement bar" } });
    fireEvent.click(screen.getByRole("button", { name: "Add item" }));
    expect(screen.getByRole("button", { name: "Reinforcement bar" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /Client, project/ }));
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "Kenya Railways" } });
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "KUMIP Line 1" } });
    fireEvent.change(screen.getByLabelText("Delivered by"), { target: { value: "Joel Wairua" } });
    fireEvent.click(screen.getByRole("button", { name: /Sample details & due dates/ }));
    fireEvent.click(screen.getAllByRole("combobox")[0]);
    fireEvent.click(await screen.findByRole("option", { name: "Reinforcement bar" }));
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(receptionMocks.saveReceptionConsignment).toHaveBeenCalled());
    const saved = receptionMocks.saveReceptionConsignment.mock.calls[0][0] as ReceptionConsignmentInput;
    expect(saved.sampleTypeTags).toEqual(["Reinforcement bar"]);
    expect(saved.receivedMaterials).toEqual(["Reinforcement bar"]);
    expect(saved.samples[0].sampleType).toBe("Reinforcement bar");
  });

  it("preserves generated and client-entered references on existing consignments", async () => {
    renderLogConsignment("/reception/RC-26-0418");

    expect(await screen.findByText("26-0418")).toBeInTheDocument();
    expect(screen.getByText("KR-SSF-0093")).toBeInTheDocument();
    expect(screen.getByText("2026-10-19 09:58")).toBeInTheDocument();
    expect(screen.getByText((_, element) => element?.tagName === "SPAN" && element.textContent?.replace(/\s+/g, " ").trim() === "Lab IDs 26-0418/01, 26-0418/04")).toBeInTheDocument();
    expect(screen.getByText((_, element) => element?.tagName === "SPAN" && element.textContent?.replace(/\s+/g, " ").trim() === "Tests 6 selected")).toBeInTheDocument();
  });

  it("prefills the receiver with the signed-in technician", async () => {
    renderLogConsignment();

    await findConsignmentHeader("RC-26-0419");
    fireEvent.click(screen.getByRole("button", { name: "Soil" }));
    fireEvent.click(screen.getByRole("button", { name: /Client, project/ }));
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "Kenya Railways" } });
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "KUMIP Line 1" } });
    fireEvent.change(screen.getByLabelText("Delivered by"), { target: { value: "Joel Wairua" } });
    fireEvent.click(screen.getByRole("button", { name: /Sample details & due dates/ }));
    fireEvent.change(screen.getByPlaceholderText("BH07-D1"), { target: { value: "BH07-D1" } });
    fireEvent.click(screen.getByRole("button", { name: /Which tests to be conducted/ }));
    expect(screen.getByDisplayValue("Eng. Anthony Murage")).toBeInTheDocument();
  });

  it("holds a sample when its condition is a broken seal", async () => {
    renderLogConsignment();

    await findConsignmentHeader("RC-26-0419");
    fireEvent.click(screen.getByRole("button", { name: "Soil" }));
    fireEvent.click(screen.getByRole("button", { name: /Client, project/ }));
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "Kenya Railways" } });
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "KUMIP Line 1" } });
    fireEvent.change(screen.getByLabelText("Delivered by"), { target: { value: "Joel Wairua" } });
    fireEvent.click(screen.getByRole("button", { name: /Sample details & due dates/ }));
    fireEvent.change(screen.getByPlaceholderText("BH07-D1"), { target: { value: "BH07-D1" } });
    fireEvent.click(screen.getByRole("button", { name: "Seal broken" }));
    expect(screen.queryByText(/Seal broken: moisture may have changed/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Which tests to be conducted/ }));

    expect(screen.getByText(/Seal broken: moisture may have changed/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Receive · 1 on hold · print/ })).toBeInTheDocument();
  });

  it("refuses to receive a consignment that is missing its client", async () => {
    renderLogConsignment();

    await findConsignmentHeader("RC-26-0419");
    fireEvent.click(screen.getByRole("button", { name: "Soil" }));
    // Step navigation is validation-gated: moving to tests with no client stops
    // on the client step and surfaces its error; no Receive action is reachable.
    fireEvent.click(screen.getByRole("button", { name: /Which tests to be conducted/ }));

    expect(await screen.findByText("Client is required.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Receive ·/ })).not.toBeInTheDocument();
    expect(receptionMocks.saveReceptionConsignment).not.toHaveBeenCalled();
  });

  it("saves the consignment and prints the acknowledgement on receive", async () => {
    renderLogConsignment();

    await findConsignmentHeader("RC-26-0419");
    fireEvent.click(screen.getByRole("button", { name: "Soil" }));
    fireEvent.click(screen.getByRole("button", { name: /Client, project/ }));
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "Kenya Railways" } });
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "KUMIP Line 1" } });
    fireEvent.change(screen.getByLabelText("Delivered by"), { target: { value: "Joel Wairua" } });
    fireEvent.click(screen.getByRole("button", { name: /Sample details & due dates/ }));
    fireEvent.change(screen.getByPlaceholderText("BH07-D1"), { target: { value: "BH07-D1" } });
    fireEvent.click(screen.getByRole("button", { name: /Which tests to be conducted/ }));
    // Matrix button aria-label uses the generated Lab ID for the first sample.
    fireEvent.click(screen.getByRole("button", { name: /MC for 26-0419\/01/ }));

    fireEvent.click(screen.getByRole("button", { name: /Receive ·/ }));

    await waitFor(() => expect(receptionMocks.saveReceptionConsignment).toHaveBeenCalled());
    const saved = receptionMocks.saveReceptionConsignment.mock
      .calls[0][0] as ReceptionConsignmentInput;
    expect(saved.client).toBe("Kenya Railways");
    expect(saved.jobNo).toBe("26-0419");
    expect(saved.clientRef).toBe("CR-26-0419");
    expect(saved.status).toBe("logged");
    expect(saved.receivedBy).toBe("Eng. Anthony Murage");
    await waitFor(() => expect(receptionMocks.generateReceptionAckPDF).toHaveBeenCalled());
  });

  it("marks the consignment on hold when a sample is held at receive time", async () => {
    renderLogConsignment();

    await findConsignmentHeader("RC-26-0419");
    fireEvent.click(screen.getByRole("button", { name: "Soil" }));
    fireEvent.click(screen.getByRole("button", { name: /Client, project/ }));
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "Kenya Railways" } });
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "KUMIP Line 1" } });
    fireEvent.change(screen.getByLabelText("Delivered by"), { target: { value: "Joel Wairua" } });
    fireEvent.click(screen.getByRole("button", { name: /Sample details & due dates/ }));
    fireEvent.change(screen.getByPlaceholderText("BH07-D1"), { target: { value: "BH07-D1" } });
    fireEvent.click(screen.getByRole("button", { name: "Seal broken" }));
    fireEvent.click(screen.getByRole("button", { name: /Which tests to be conducted/ }));
    fireEvent.click(screen.getByRole("button", { name: /UU for 26-0419\/01/ }));

    fireEvent.click(screen.getByRole("button", { name: /Receive ·/ }));

    await waitFor(() => expect(receptionMocks.saveReceptionConsignment).toHaveBeenCalled());
    const saved = receptionMocks.saveReceptionConsignment.mock
      .calls[0][0] as ReceptionConsignmentInput;
    expect(saved.status).toBe("on-hold");
  });

  it("saves custom inputs from each reception area and keeps photo upload available", async () => {
    renderLogConsignment();

    await findConsignmentHeader("RC-26-0419");
    // Step 1 must be valid before the wizard will open Client/project.
    fireEvent.click(screen.getByRole("button", { name: "Soil" }));
    fireEvent.click(screen.getByRole("button", { name: /Client, project/ }));
    expect(screen.getByRole("button", { name: "Add consignment photos" })).toBeInTheDocument();
    // Step navigation is validation-gated; step 2 needs client + delivered by.
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "Kenya Railways" } });
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "KUMIP Line 1" } });
    fireEvent.change(screen.getByLabelText("Delivered by"), { target: { value: "Joel Wairua" } });

    const addCustomInput = (area: string) => {
      fireEvent.click(screen.getByRole("button", { name: `Add ${area} custom input` }));
      fireEvent.change(screen.getByLabelText(`${area[0].toUpperCase()}${area.slice(1)} custom field name`), {
        target: { value: `${area.replace(/ /g, "_")}_note` },
      });
      fireEvent.change(screen.getByLabelText(`${area[0].toUpperCase()}${area.slice(1)} custom field value`), {
        target: { value: `${area} value` },
      });
    };
    expect(screen.queryByRole("button", { name: "Add consignment custom input" })).not.toBeInTheDocument();
    addCustomInput("transport");
    // Step 3 needs a sample mark before tests can be reached.
    fireEvent.change(screen.getByPlaceholderText("BH07-D1"), { target: { value: "BH07-D1" } });
    fireEvent.click(screen.getByRole("button", { name: /Sample details & due dates/ }));
    addCustomInput("sample");
    fireEvent.click(screen.getByRole("button", { name: /Which tests to be conducted/ }));
    addCustomInput("consignment");
    addCustomInput("test request");

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(receptionMocks.saveReceptionConsignment).toHaveBeenCalled());

    const saved = receptionMocks.saveReceptionConsignment.mock
      .calls[0][0] as ReceptionConsignmentInput;
    expect(saved.customFields).toEqual([{ key: "consignment_note", value: "consignment value" }]);
    expect(saved.transportCustomFields).toEqual([{ key: "transport_note", value: "transport value" }]);
    expect(saved.samples[0].customFields).toEqual([{ key: "sample_note", value: "sample value" }]);
    expect(saved.testCustomFields).toEqual([{ key: "test_request_note", value: "test request value" }]);
  });

  it("saves a draft without receiving it", async () => {
    renderLogConsignment();

    await findConsignmentHeader("RC-26-0419");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(receptionMocks.saveReceptionConsignment).toHaveBeenCalled());
    const saved = receptionMocks.saveReceptionConsignment.mock
      .calls[0][0] as ReceptionConsignmentInput;
    expect(saved.status).toBe("draft");
    expect(receptionMocks.generateReceptionAckPDF).not.toHaveBeenCalled();
  });

  it("redirects a processed consignment to its project instead of opening the editable form", async () => {
    receptionMocks.listReceptionConsignments.mockResolvedValue([
      { ...mockConsignment(), status: "processed", projectIds: [110], projectId: 110, processedAt: "2026-12-02T06:40:00Z" },
    ]);
    renderLogConsignment("/reception/RC-26-0418");

    await waitFor(() => expect(screen.getByTestId("current-location")).toHaveTextContent("/projects/110"));
    expect(screen.queryByLabelText("Client")).not.toBeInTheDocument();
  });

  it("reopens a processed consignment when its linked project no longer exists", async () => {
    receptionMocks.listReceptionConsignments.mockResolvedValue([
      { ...mockConsignment(), status: "processed", projectIds: [110], projectId: 110, processedAt: "2026-12-02T06:40:00Z" },
    ]);
    receptionMocks.readRecord.mockRejectedValueOnce(new Error("Record not found"));
    renderLogConsignment("/reception/RC-26-0418");

    await waitFor(() => expect(screen.getByLabelText("Client")).toHaveValue("Kenya Railways"));
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent("Received materials");
    expect(screen.getByTestId("current-location")).toHaveTextContent("/reception/RC-26-0418");
  });

  it("opens an older complete consignment at stage one with its materials and details preserved", async () => {
    renderLogConsignment("/reception/RC-26-0418");

    await waitFor(() => expect(screen.getByRole("button", { name: "Soil" })).toHaveAttribute("aria-pressed", "true"));
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent("Received materials");

    fireEvent.click(screen.getByRole("button", { name: /Client, project/ }));
    expect((screen.getByLabelText("Report No.") as HTMLInputElement).value).toMatch(/^RPT-RC-26-0418-/);
    expect(screen.getByLabelText("Date Received")).toHaveValue("2026-10-19");
    expect(screen.getByLabelText("Client")).toHaveValue("Kenya Railways");
    fireEvent.click(screen.getByRole("button", { name: /Which tests to be conducted/ }));
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent("Which tests to be conducted");
  });

  it("fills missing generated job, reference, report, sample ID, and received date values", async () => {
    receptionMocks.listReceptionConsignments.mockResolvedValue([
      { ...mockConsignment(), jobNo: "", clientRef: "", receivedAt: "", samples: [{ ...mockConsignment().samples[0], labId: "" }] },
    ]);
    renderLogConsignment("/reception/RC-26-0418");

    await waitFor(() => expect(screen.getByRole("button", { name: "Soil" })).toHaveAttribute("aria-pressed", "true"));
    fireEvent.click(screen.getByRole("button", { name: /Client, project/ }));

    expect((screen.getByLabelText("Report No.") as HTMLInputElement).value).toMatch(/^RPT-RC-26-0418-/);
    expect((screen.getByLabelText("Date Received") as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(document.body).toHaveTextContent("Job 26-0418");
    expect(document.body).toHaveTextContent("Client ref. CR-26-0418");
    expect(document.body).toHaveTextContent("Lab IDs 26-0418/01");
  });

  it("reopens an existing consignment instead of starting a new one", async () => {
    renderLogConsignment("/reception/RC-26-0418");

    await waitFor(
      () => {
        const clientInput = screen.getByLabelText("Client");
        expect(clientInput).toHaveValue("Kenya Railways");
      },
      { timeout: 5000 },
    );
    expect(screen.getByText((_, element) => element?.tagName === "SPAN" && element.textContent?.replace(/\s+/g, " ").trim() === "Lab IDs 26-0418/01, 26-0418/04")).toBeInTheDocument();
  });
});
