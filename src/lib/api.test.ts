import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApiUrl, createRecord, fetchCurrentUser, getSessionToken, listAllRecords, listReceptionFieldDefinitions, listReceptionPhotos, listRecords, processReceptionIntoProject, processReceptionToProject, readRecord, saveReceptionConsignment, setSessionToken } from "@/lib/api";
import { emptyReceptionConsignment, emptyReceptionSample } from "@/lib/reception";

const fetchMock = vi.fn();

const response = (status: number, body: unknown, headers: HeadersInit = {}): Response => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(headers),
  json: vi.fn().mockResolvedValue(body),
}) as unknown as Response;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setSessionToken("preview-test-session");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("fetchCurrentUser", () => {
  it("clears a token only after a confirmed 401", async () => {
    fetchMock.mockResolvedValue(response(401, { message: "Unauthorized" }));

    await expect(fetchCurrentUser()).resolves.toBeNull();
    expect(getSessionToken()).toBeNull();
  });

  it("clears a token when the API explicitly reports an unauthenticated session", async () => {
    fetchMock.mockResolvedValue(response(200, { authenticated: false, user: null }));

    await expect(fetchCurrentUser()).resolves.toBeNull();
    expect(getSessionToken()).toBeNull();
  });

  it("preserves the token and rejects when the API cannot be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(fetchCurrentUser()).rejects.toThrow("Failed to fetch");
    expect(getSessionToken()).toBe("preview-test-session");
  });

  it("preserves the token and rejects on server errors", async () => {
    fetchMock.mockResolvedValue(response(503, { message: "Service unavailable" }));

    await expect(fetchCurrentUser()).rejects.toThrow("Service unavailable");
    expect(getSessionToken()).toBe("preview-test-session");
  });

  it("stores a rotated session token from the current-user response", async () => {
    fetchMock.mockResolvedValue(response(200, {
      authenticated: true,
      user: { id: 7, name: "Test User", email: "test@example.com" },
    }, { "X-Session-Token": "rotated-session" }));

    await expect(fetchCurrentUser()).resolves.toEqual({ id: 7, name: "Test User", email: "test@example.com" });
    expect(getSessionToken()).toBe("rotated-session");
  });

  it("preserves the token and rejects malformed session responses", async () => {
    fetchMock.mockResolvedValue(response(200, { authenticated: true }));

    await expect(fetchCurrentUser()).rejects.toThrow("Invalid session response");
    expect(getSessionToken()).toBe("preview-test-session");
  });

  it("preserves the token and rejects when the session check times out", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    }));

    const check = fetchCurrentUser(100);
    const rejectedCheck = expect(check).rejects.toThrow("Session check timed out");
    await vi.advanceTimersByTimeAsync(100);

    await rejectedCheck;
    expect(getSessionToken()).toBe("preview-test-session");
  });
});

describe("listAllRecords", () => {
  it("fetches subsequent offsets until the final response is shorter than the batch size", async () => {
    fetchMock
      .mockResolvedValueOnce(response(200, {
        table: "projects",
        data: [{ id: "1" }, { id: "2" }],
        limit: 2,
        offset: 0,
      }))
      .mockResolvedValueOnce(response(200, {
        table: "projects",
        data: [{ id: "3" }],
        limit: 2,
        offset: 2,
      }));

    const result = await listAllRecords<{ id: number }>("projects", { limit: 2, orderBy: "id", direction: "DESC" });

    expect(result.data.map((row) => row.id)).toEqual([1, 2, 3]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(new URL(fetchMock.mock.calls[0][0] as string).searchParams.get("offset")).toBe("0");
    expect(new URL(fetchMock.mock.calls[1][0] as string).searchParams.get("offset")).toBe("2");
  });
});

describe("numeric column coercion", () => {
  /**
   * The PHP API returns every non-JSON column as a string (`new mysqli(...)` without
   * MYSQLI_OPT_INT_AND_FLOAT_NATIVE, and hydrateRow() only decodes `*_json`). The client coerces
   * the known integer columns back to numbers so id comparisons such as
   * `row.id === selectedResultId` cannot silently fail and create duplicate records.
   */
  it("converts string ids and counts to numbers in list records", async () => {
    fetchMock.mockResolvedValue(response(200, {
      table: "test_results",
      data: [
        { id: "88", project_id: "42", user_id: "1", test_key: "grading", data_points: "7", name: "PSD", updated_at: "2026-06-12 10:00:00" },
        { id: "89", project_id: "42", test_key: "proctor", data_points: "0", name: "Proctor" },
      ],
      limit: 5000,
      offset: 0,
    }));

    const result = await listRecords<{ id: number; project_id: number; user_id: number; data_points: number }>("test_results");

    expect(result.data[0]).toMatchObject({ id: 88, project_id: 42, user_id: 1, data_points: 7 });
    // Non-numeric columns are left untouched.
    expect(result.data[0]).toMatchObject({ test_key: "grading", name: "PSD", updated_at: "2026-06-12 10:00:00" });
    expect(result.data[1]).toMatchObject({ id: 89, data_points: 0 });
  });

  it("leaves null ids and non-numeric values alone", async () => {
    fetchMock.mockResolvedValue(response(200, {
      table: "test_results",
      data: [
        { id: null, project_id: "abc", test_key: "grading", data_points: "" },
        { id: "5", project_id: "7" },
      ],
      limit: 10,
      offset: 0,
    }));

    const result = await listRecords<Record<string, unknown>>("test_results");

    expect(result.data[0]).toMatchObject({ id: null, project_id: "abc", data_points: "" });
    expect(result.data[1]).toMatchObject({ id: 5, project_id: 7 });
  });

  it("converts the id returned by a read and by a write", async () => {
    fetchMock.mockResolvedValueOnce(response(200, {
      table: "projects",
      data: { id: "42", name: "Project" },
    }));
    const read = await readRecord<{ id: number; name: string }>("projects", 42);
    expect(read.data).toMatchObject({ id: 42, name: "Project" });

    fetchMock.mockResolvedValueOnce(response(200, {
      table: "test_results",
      id: "99",
      data: { id: "99", project_id: "42" },
    }));
    const created = await createRecord<{ id: number }>("test_results", { test_key: "grading" });
    expect(created.id).toBe(99);
    expect(created.data).toMatchObject({ id: 99, project_id: 42 });
  });
});

describe("reception API response mapping", () => {
  it("maps PHP custom-field columns and parses options JSON", async () => {
    fetchMock.mockResolvedValue(response(200, {
      table: "reception_field_definitions",
      data: [{
        id: "12",
        area: "sample",
        field_key: "soil_type",
        label: "Soil type",
        value_type: "select",
        options: '["Clay","Sand"]',
        sort_order: "3",
        is_required: "1",
        is_active: "1",
      }],
      limit: 500,
      offset: 0,
    }));

    await expect(listReceptionFieldDefinitions()).resolves.toEqual([{
      id: 12,
      area: "sample",
      fieldKey: "soil_type",
      label: "Soil type",
      valueType: "select",
      options: ["Clay", "Sand"],
      sortOrder: 3,
      isRequired: true,
      isActive: true,
    }]);
  });

  it("maps PHP photo columns to the reception photo model", async () => {
    fetchMock.mockResolvedValue(response(200, {
      table: "reception_photos",
      data: [{
        id: "8",
        rc_no: "RC-26-0001",
        file_path: "/uploads/reception/photo.jpg",
        original_filename: "photo.jpg",
        file_size: "2048",
        mime_type: "image/jpeg",
        uploaded_by: "4",
        created_at: "2026-06-12 10:00:00",
      }],
      limit: 500,
      offset: 0,
    }));

    await expect(listReceptionPhotos("RC-26-0001")).resolves.toEqual([{
      id: 8,
      rcNo: "RC-26-0001",
      filePath: buildApiUrl({ action: "serve-image", file_path: "/uploads/reception/photo.jpg", v: "2026-06-12 10:00:00" }),
      originalFilename: "photo.jpg",
      fileSize: 2048,
      mimeType: "image/jpeg",
      uploadedBy: 4,
      createdAt: "2026-06-12 10:00:00",
    }]);
  });

  it("normalises absolute stored photo paths through the API, not the app origin", async () => {
    fetchMock.mockResolvedValue(response(200, {
      data: [{
        id: 9,
        rc_no: "RC-26-0002",
        file_path: "https://lab.wayrus.co.ke/uploads/reception/absolute.jpg",
        created_at: "2026-06-13 10:00:00",
      }],
    }));

    const photos = await listReceptionPhotos("RC-26-0002");
    expect(photos[0].filePath).toBe(buildApiUrl({
      action: "serve-image",
      file_path: "/uploads/reception/absolute.jpg",
      v: "2026-06-13 10:00:00",
    }));
    expect(photos[0].filePath).not.toContain(window.location.origin);
  });
});

describe("saveReceptionConsignment", () => {
  it("refuses to save a consignment with no samples", async () => {
    const consignment = emptyReceptionConsignment("RC-26-0424");
    consignment.samples = [];

    await expect(saveReceptionConsignment(consignment)).rejects.toThrow("at least one sample");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("processReceptionToProject", () => {
  it("maps every multi-sample Atterberg intake into a project sample record", async () => {
    let nextId = 100;
    fetchMock.mockImplementation(async (input: string | URL | Request) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      const action = url.searchParams.get("action");
      if (action === "read") return response(200, { data: { id: 1, default_standard: null, active_standards: null } });
      if (action === "list") return response(200, { data: [] });
      if (action === "create") return response(200, { data: { id: nextId++ }, last_saved_at: "2026-11-27 10:00:00" });
      return response(200, { data: {} });
    });

    const consignment = emptyReceptionConsignment("RC-MULTI-1");
    consignment.client = "TEST CLIENT";
    consignment.project = "TEST PROJECT";
    consignment.samples = ["01", "02", "03"].map((n) => ({
      ...emptyReceptionSample(`26-0419/${n}`),
      clientMark: `BH-${n}`,
      tests: ["ATT"],
    }));

    const result = await processReceptionToProject(consignment);
    expect(result.testResultIds["26-0419/01"].atterberg).toBeGreaterThan(0);
    expect(result.testResultIds["26-0419/02"].atterberg).toBeGreaterThan(0);
    expect(result.testResultIds["26-0419/03"].atterberg).toBeGreaterThan(0);

    const created = fetchMock.mock.calls.filter((call) => {
      const url = new URL(call[0]);
      if (url.searchParams.get("action") !== "create") return false;
      const body = call[1]?.body ? JSON.parse(call[1].body as string) as Record<string, unknown> : {};
      return body.table === "test_results";
    });
    expect(created).toHaveLength(3);
    for (const call of created) {
      const body = JSON.parse(call[1].body as string) as Record<string, unknown>;
      const record = (body.data ?? body) as Record<string, unknown>;
      const payload = record.payload_json as { project: { records: Array<{ id: string; sampleNumber: string }> } };
      expect(payload.project.records).toHaveLength(1);
      expect(payload.project.records[0].id).toMatch(/^26-0419\//);
      expect(payload.project.records[0].sampleNumber).toBe(payload.project.records[0].id);
    }
  });

  it("adds reception sample records to a wizard-created project without creating another project", async () => {
    mockProcessingApi();
    const consignment = emptyReceptionConsignment("RC-EXISTING-1");
    consignment.samples = [{
      ...emptyReceptionSample("26-0420/01"),
      clientMark: "BH-01",
      depthLabel: "1 to 2",
      tests: ["ATT"],
    }];

    const result = await processReceptionIntoProject(consignment, 77, "atterberg");
    expect(result.projectId).toBe(77);
    expect(result.testResultIds["26-0420/01"].atterberg).toBeGreaterThan(0);
    const createdTables = fetchMock.mock.calls.flatMap((call) => {
      const url = new URL(call[0]);
      if (url.searchParams.get("action") !== "create") return [];
      const body = JSON.parse(call[1]?.body as string) as Record<string, unknown>;
      return [body.table];
    });
    expect(createdTables).toContain("test_results");
    expect(createdTables).not.toContain("projects");
  });

  it("creates one project per test type with only that type's record IDs", async () => {
    let nextId = 200;
    fetchMock.mockImplementation(async (input: string | URL | Request) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      const action = url.searchParams.get("action");
      if (action === "read") return response(200, { data: { id: 1, default_standard: null, active_standards: null } });
      if (action === "list") return response(200, { data: [] });
      if (action === "create") return response(200, { data: { id: nextId++ }, last_saved_at: "2026-11-27 10:00:00" });
      return response(200, { data: {} });
    });

    const consignment = emptyReceptionConsignment("RC-TYPES-1");
    consignment.samples = [
      { ...emptyReceptionSample("26-0420/01"), tests: ["ATT"] },
      { ...emptyReceptionSample("26-0420/02"), tests: ["MC"] },
    ];

    const atterberg = await processReceptionToProject(consignment, "atterberg");
    expect(atterberg.testResultIds["26-0420/01"].atterberg).toBeGreaterThan(0);
    expect(atterberg.testResultIds["26-0420/02"]).toBeUndefined();

    const withFirst = {
      ...consignment,
      processedProjects: [{
        testType: "atterberg",
        projectId: atterberg.projectId,
        processedAt: "2026-11-27T10:00:00.000Z",
        pairKeys: ["26-0420/01:ATT"],
        resultIds: { "26-0420/01:ATT": atterberg.testResultIds["26-0420/01"].atterberg },
      }],
    };
    const proctor = await processReceptionToProject(withFirst, "proctor");
    expect(proctor.projectId).not.toBe(atterberg.projectId);
    expect(proctor.testResultIds["26-0420/02"].proctor).toBeGreaterThan(0);
    expect(proctor.testResultIds["26-0420/01"]).toBeUndefined();
  });

  const mockProcessingApi = () => {
    let nextId = 300;
    fetchMock.mockImplementation(async (input: string | URL | Request) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      const action = url.searchParams.get("action");
      if (action === "read") return response(200, { data: { id: 1, default_standard: null, active_standards: null } });
      if (action === "list") return response(200, { data: [] });
      if (action === "create") return response(200, { data: { id: nextId++ }, last_saved_at: "2026-11-27 10:00:00" });
      return response(200, { data: {} });
    });
  };

  const createdTestResults = () => fetchMock.mock.calls.filter((call) => {
    const url = new URL(call[0]);
    if (url.searchParams.get("action") !== "create") return false;
    const body = call[1]?.body ? JSON.parse(call[1].body as string) as Record<string, unknown> : {};
    return body.table === "test_results";
  }).map((call) => {
    const body = JSON.parse(call[1].body as string) as Record<string, unknown>;
    return (body.data ?? body) as Record<string, unknown>;
  });

  it("coring wizard creates only its own coring record and leaves other test types pending", async () => {
    mockProcessingApi();
    const consignment = emptyReceptionConsignment("RC-CORING-1");
    consignment.samples = [
      { ...emptyReceptionSample("26-0421/01"), tests: ["ATT"] },
      { ...emptyReceptionSample("26-0421/02"), tests: ["CMP"] },
    ];

    const result = await processReceptionToProject(consignment, "coring", { sample_label: "CORE-1", data_points: 1, payload_json: { test: { testKey: "coring", dataPoints: 1 }, rows: [{}] } });
    expect(result.testResultIds["coring"].coring).toBeGreaterThan(0);
    expect(result.testResultIds["26-0421/01"]).toBeUndefined();
    expect(createdTestResults().map((r) => r.test_key)).toEqual(["coring"]);
  });

  it("refuses a second project for a test type the reception already has", async () => {
    mockProcessingApi();
    const consignment = emptyReceptionConsignment("RC-DUP-1");
    consignment.samples = [
      { ...emptyReceptionSample("26-0422/01"), tests: ["ATT"] },
      { ...emptyReceptionSample("26-0422/02"), tests: ["ATT"] },
    ];
    const withProject = {
      ...consignment,
      processedProjects: [{
        testType: "atterberg",
        projectId: 55,
        processedAt: "2026-11-27T10:00:00.000Z",
        pairKeys: ["26-0422/01:ATT"],
        resultIds: { "26-0422/01:ATT": 9 },
      }],
    };

    await expect(processReceptionToProject(withProject, "atterberg")).rejects.toThrow("already exists for RC-DUP-1");
    expect(createdTestResults()).toHaveLength(0);
  });

  it("processes a reception with no test codes into a placeholder project", async () => {
    mockProcessingApi();
    const consignment = emptyReceptionConsignment("RC-NOCODE-1");
    consignment.samples = [{ ...emptyReceptionSample("26-0423/01"), tests: [] }];

    const result = await processReceptionToProject(consignment, "atterberg");
    expect(result.projectId).toBeGreaterThan(0);
    expect(createdTestResults()).toHaveLength(1);
  });

  it("creates one test_results row when several codes on one sample map to the same test type", async () => {
    mockProcessingApi();
    // ATT, UU and CON all resolve to atterberg. A sample carrying all three must
    // produce a single row or the unique (project, test, sample) key is violated.
    const consignment = emptyReceptionConsignment("RC-MULTICODE-1");
    consignment.samples = [
      { ...emptyReceptionSample("26-0424/01"), tests: ["ATT", "UU", "CON"] },
      { ...emptyReceptionSample("26-0424/02"), tests: ["ATT"] },
    ];

    const result = await processReceptionToProject(consignment, "atterberg");
    const created = createdTestResults();
    expect(created).toHaveLength(2);
    const keys = created.map((r) => `${r.project_id}::${r.test_key}::${r.sample_key}`);
    expect(new Set(keys).size).toBe(2);
    // All three intake keys resolve to the same row id.
    expect(result.testResultIds["26-0424/01"].atterberg).toBeGreaterThan(0);
    expect(result.testResultIds["26-0424/02"].atterberg).toBeGreaterThan(0);
    // Sample dates come from intake so the read-only Atterberg summary isn't blank.
    for (const row of created) {
      const payload = row.payload_json as { project: { records: Array<{ dateSubmitted: string; dateTested: string }> } };
      expect(payload.project.records[0].dateSubmitted).toBe(consignment.receivedAt.slice(0, 10));
      expect(payload.project.records[0].dateTested).toBe(consignment.receivedAt.slice(0, 10));
    }
  });

  it("reuses an existing test_results row from an interrupted attempt instead of duplicating it", async () => {
    let nextId = 400;
    const existingRow = {
      id: 88,
      project_id: 77,
      test_key: "atterberg",
      sample_key: "26-0425/01",
      payload_json: { project: { records: [{ id: "26-0425/01" }] } },
    };
    fetchMock.mockImplementation(async (input: string | URL | Request) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      const action = url.searchParams.get("action");
      if (action === "read") return response(200, { data: { id: 1, default_standard: null, active_standards: null } });
      if (action === "list") {
        const table = url.searchParams.get("table");
        return response(200, { data: table === "test_results" ? [existingRow] : [] });
      }
      if (action === "create") return response(200, { data: { id: nextId++ }, last_saved_at: "2026-11-27 10:00:00" });
      if (action === "update") return response(200, { data: { id: 88 }, last_saved_at: "2026-11-27 10:00:00" });
      return response(200, { data: {} });
    });

    const consignment = emptyReceptionConsignment("RC-RETRY-1");
    consignment.samples = [{ ...emptyReceptionSample("26-0425/01"), tests: ["ATT"] }];

    const result = await processReceptionIntoProject(consignment, 77, "atterberg");
    expect(result.testResultIds["26-0425/01"].atterberg).toBe(88);
    expect(createdTestResults()).toHaveLength(0);
  });
});
