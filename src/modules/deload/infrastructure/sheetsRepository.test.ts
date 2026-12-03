import { err, ok } from "neverthrow";
import { describe, expect, it, vi } from "vitest";

const captureExceptionMock = vi.hoisted(() => vi.fn());

vi.mock("@sentry/vue", () => ({
  captureException: captureExceptionMock,
}));

import {
  createDeloadPhaseRepository,
  loadDeloadPhaseInfra,
  saveDeloadPhaseInfra,
} from "./sheetsRepository";

type MockRow = {
  assign: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
  toObject: ReturnType<typeof vi.fn>;
};

type MockSheet = {
  loadHeaderRow: ReturnType<typeof vi.fn>;
  setHeaderRow: ReturnType<typeof vi.fn>;
  getRows: ReturnType<typeof vi.fn>;
  addRow: ReturnType<typeof vi.fn>;
  headerValues: string[];
};

function createSheet(rows: MockRow[] = []): MockSheet {
  const sheet: MockSheet = {
    loadHeaderRow: vi.fn(async () => undefined),
    setHeaderRow: vi.fn(async (headers: string[]) => {
      sheet.headerValues = headers;
    }),
    getRows: vi.fn(async () => rows),
    addRow: vi.fn(async () => undefined),
    headerValues: ["startedAt", "endsAt", "fatigueRiskScore", "triggeredBy", "canceledAt"],
  };

  return sheet;
}

function createDoc(sheet?: MockSheet) {
  const fallbackSheet = createSheet();
  const sheetsByTitle = sheet ? { DeloadPhase: sheet } : {};

  return {
    sheetsByTitle,
    addSheet: vi.fn(async () => fallbackSheet),
  };
}

describe("deload sheets repository", () => {
  it("exposes a ResultAsync load contract for chaining", async () => {
    const sheet = createSheet([]);
    const doc = createDoc(sheet);

    const result = loadDeloadPhaseInfra(doc as never);

    expect(typeof result.andThen).toBe("function");
    await expect(
      result.match(
        (value) => value,
        () => "error",
      ),
    ).resolves.toEqual([]);
  });

  it("loads empty array and skips legacy blank rows when loading history", async () => {
    const emptySheet = createSheet([]);
    const docEmpty = createDoc(emptySheet);
    expect(await loadDeloadPhaseInfra(docEmpty as never)).toEqual(ok([]));
    expect(emptySheet.getRows).toHaveBeenCalledOnce();

    const blankRow: MockRow = { assign: vi.fn(), save: vi.fn(), toObject: vi.fn(() => ({})) };
    const oldPhase: MockRow = {
      assign: vi.fn(),
      save: vi.fn(),
      toObject: vi.fn(() => ({
        startedAt: "2026-01-01T00:00:00.000Z",
        endsAt: "2026-01-08T00:00:00.000Z",
        fatigueRiskScore: "4",
        triggeredBy: "volumeSpike,manual",
        canceledAt: "",
      })),
    };
    const newerRow: MockRow = {
      assign: vi.fn(),
      save: vi.fn(),
      toObject: vi.fn(() => ({
        startedAt: "2026-02-01T00:00:00.000Z",
        endsAt: "2026-02-08T00:00:00.000Z",
        fatigueRiskScore: "3",
        triggeredBy: "performanceDecline",
        canceledAt: "",
      })),
    };
    const multiSheet = createSheet([newerRow, blankRow, oldPhase]);
    const loaded = await loadDeloadPhaseInfra(createDoc(multiSheet) as never);
    expect(loaded.isOk()).toBe(true);
    expect(loaded._unsafeUnwrap().map((p) => p.startedAt)).toEqual([
      "2026-01-01T00:00:00.000Z",
      "2026-02-01T00:00:00.000Z",
    ]);
  });

  it("overwrites legacy single blank row on save, upserts matching startedAt, and appends new rows", async () => {
    const blankRow: MockRow = {
      assign: vi.fn(),
      save: vi.fn(async () => undefined),
      toObject: vi.fn(() => ({})),
    };
    const blankSheet = createSheet([blankRow]);
    const phase1 = {
      startedAt: "2026-01-01T00:00:00.000Z",
      endsAt: "2026-01-08T00:00:00.000Z",
      fatigueRiskScore: 4,
      triggeredBy: ["volumeSpike" as const],
    };

    await expect(saveDeloadPhaseInfra(phase1, createDoc(blankSheet) as never)).resolves.toEqual(
      ok(undefined),
    );
    expect(blankRow.assign).toHaveBeenCalledOnce();
    expect(blankRow.save).toHaveBeenCalledOnce();
    expect(blankSheet.addRow).not.toHaveBeenCalled();

    const row1: MockRow = {
      assign: vi.fn(),
      save: vi.fn(async () => undefined),
      toObject: vi.fn(() => ({ ...phase1 })),
    };
    const historySheet = createSheet([row1]);

    // Upsert matching startedAt (e.g. extending or canceling existing phase)
    await saveDeloadPhaseInfra(
      { ...phase1, endsAt: "2026-01-11T00:00:00.000Z" },
      createDoc(historySheet) as never,
    );
    expect(row1.assign).toHaveBeenCalledOnce();
    expect(row1.save).toHaveBeenCalledOnce();
    expect(historySheet.addRow).not.toHaveBeenCalled();

    // New startedAt appends a second row without overwriting row1
    const phase2 = {
      startedAt: "2026-03-01T00:00:00.000Z",
      endsAt: "2026-03-08T00:00:00.000Z",
      fatigueRiskScore: 0,
      triggeredBy: ["manual" as const],
    };
    await saveDeloadPhaseInfra(phase2, createDoc(historySheet) as never);
    expect(historySheet.addRow).toHaveBeenCalledOnce();
  });

  it("returns auth-failed when sheet access throws auth errors", async () => {
    const sheet = createSheet([]);
    sheet.getRows.mockRejectedValue({ response: { status: 401 } });
    const doc = createDoc(sheet);

    const result = await loadDeloadPhaseInfra(doc as never);

    expect(result).toEqual(err("auth-failed"));
    expect(captureExceptionMock).not.toHaveBeenCalled();
  });

  it("creates repository delegating to infra functions", async () => {
    const sheet = createSheet([]);
    const doc = createDoc(sheet);
    const repository = createDeloadPhaseRepository(doc as never);

    const loadResult = await repository.load();
    const saveResult = await repository.save({
      startedAt: "2026-01-01T00:00:00.000Z",
      endsAt: "2026-01-08T00:00:00.000Z",
      fatigueRiskScore: 0,
      triggeredBy: ["manual"],
    });

    expect(loadResult).toEqual(ok([]));
    expect(saveResult).toEqual(ok(undefined));
  });
});
