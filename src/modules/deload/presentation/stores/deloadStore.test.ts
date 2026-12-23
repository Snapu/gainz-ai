import { errAsync, okAsync } from "neverthrow";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";

const {
  loadDeloadPhaseMock,
  saveDeloadPhaseMock,
  createRepositoryMock,
  getDocMock,
  handleAuthErrorMock,
} = vi.hoisted(() => ({
  loadDeloadPhaseMock: vi.fn(),
  saveDeloadPhaseMock: vi.fn(),
  createRepositoryMock: vi.fn(),
  getDocMock: vi.fn(),
  handleAuthErrorMock: vi.fn(),
}));

vi.mock("@vueuse/core", () => ({
  useDebounceFn: (fn: (...args: unknown[]) => unknown) => fn,
  useIntervalFn: vi.fn(),
  useNow: () => ref(new Date()),
  useLocalStorage: (_key: string, initialValue: unknown) => ref(initialValue),
}));

vi.mock("@/modules/deload/application", () => ({
  loadDeloadPhase: loadDeloadPhaseMock,
  saveDeloadPhase: saveDeloadPhaseMock,
}));

vi.mock("@/modules/platform/presentation", () => ({
  useSpreadsheetRepositoryFactory: vi.fn(() => ({
    createRepository: createRepositoryMock,
    getDoc: getDocMock,
  })),
}));

vi.mock("@/modules/auth/presentation/composables/useAuthErrorHandler", () => ({
  useAuthErrorHandler: vi.fn(() => ({
    handleAuthError: handleAuthErrorMock,
  })),
}));

import { useDeloadStore } from "./deloadStore";

describe("useDeloadStore", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    saveDeloadPhaseMock.mockReturnValue(okAsync(undefined));
  });

  it("sets loading false when no spreadsheet doc is available", async () => {
    getDocMock.mockReturnValue(null);

    const store = useDeloadStore();
    await store.load();

    expect(store.isLoading).toBe(false);
    expect(loadDeloadPhaseMock).not.toHaveBeenCalled();
  });

  it("loads phase and maps auth errors through handler", async () => {
    const doc = { id: "doc" };
    const repository = { id: "repo" };
    createRepositoryMock.mockReturnValue(repository);

    // Prevent automatic load during store creation by mocking getDoc to return null initially
    getDocMock.mockReturnValue(null);
    const store = useDeloadStore();

    // Now set up getDoc and load mock for the manual load test
    getDocMock.mockReturnValue(doc);
    loadDeloadPhaseMock.mockReturnValueOnce(
      okAsync([
        {
          startedAt: "2026-01-01T00:00:00.000Z",
          endsAt: "2026-01-08T00:00:00.000Z",
          fatigueRiskScore: 3,
          triggeredBy: ["volumeSpike"],
        },
      ]),
    );

    await store.load();

    expect(loadDeloadPhaseMock).toHaveBeenCalledWith(repository);
    expect(store.phase?.startedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(saveDeloadPhaseMock).not.toHaveBeenCalled();

    loadDeloadPhaseMock.mockReturnValueOnce(errAsync("auth-failed"));
    handleAuthErrorMock.mockResolvedValueOnce(false);
    await store.load();

    expect(handleAuthErrorMock).toHaveBeenCalledWith("deload-phase-load");

    const recoveredPhase = {
      startedAt: "2026-02-01T00:00:00.000Z",
      endsAt: "2026-02-08T00:00:00.000Z",
      fatigueRiskScore: 4,
      triggeredBy: ["volumeSpike"],
    };
    loadDeloadPhaseMock
      .mockReturnValueOnce(errAsync("auth-failed"))
      .mockReturnValueOnce(okAsync([recoveredPhase]));
    handleAuthErrorMock.mockResolvedValueOnce(true);

    await store.load();

    expect(handleAuthErrorMock).toHaveBeenCalledTimes(2);
    expect(loadDeloadPhaseMock).toHaveBeenCalledTimes(4);
    expect(store.phase?.startedAt).toBe("2026-02-01T00:00:00.000Z");
  });

  it("supports lifecycle actions: start, ready-to-complete past Day 7, complete/cancel, snooze, and preserves prior completed history", () => {
    const repository = { id: "repo" };
    createRepositoryMock.mockReturnValue(repository);
    getDocMock.mockReturnValue({ id: "doc" });
    loadDeloadPhaseMock.mockReturnValue(okAsync([]));
    const store = useDeloadStore();

    store.history = [
      {
        startedAt: new Date(Date.now() - 40 * 86_400_000).toISOString(),
        endsAt: new Date(Date.now() - 33 * 86_400_000).toISOString(),
        fatigueRiskScore: 3,
        triggeredBy: ["performanceDecline"],
      },
    ];

    store.snoozeDeloadCheckIn();
    expect(store.isCheckInSnoozed).toBe(true);

    store.startDeload(0, []);
    expect(store.active).toBe(true);
    expect(store.isCheckInSnoozed).toBe(false);
    expect(store.phase?.triggeredBy).toEqual(["manual"]);
    expect(store.canCompleteEarly).toBe(false);
    expect(store.isReadyToComplete).toBe(false);
    expect(store.currentDay).toBe(1);
    expect(store.daysRemaining).toBe(7);

    // Cancel < 72h preserves the earlier completed row in history
    store.cancelDeload();
    expect(store.status).toBe("canceled");
    expect(store.history).toHaveLength(2);
    expect(store.lastCompletedPhase).not.toBeNull();
  });

  it("stays active past Day 7 with isReadyToComplete=true until confirmed or 14d hard-cap", () => {
    vi.useFakeTimers();
    try {
      const start = new Date("2026-05-24T10:00:00.000Z");
      vi.setSystemTime(new Date(start.getTime() + 8 * 86_400_000)); // Day 9
      setActivePinia(createPinia());
      const store = useDeloadStore();
      store.history = [
        {
          startedAt: start.toISOString(),
          endsAt: new Date(start.getTime() + 14 * 86_400_000).toISOString(),
          fatigueRiskScore: 4,
          triggeredBy: ["sustainedHighRpe"],
        },
      ];

      expect(store.active).toBe(true);
      expect(store.isReadyToComplete).toBe(true);
      expect(store.currentDay).toBe(9);
      expect(store.daysRemaining).toBe(0);
      expect(store.progressPercent).toBe(100);

      store.completeDeloadEarly();
      expect(store.active).toBe(false);
      expect(store.status).toBe("completed");
      expect(store.showPostDeloadTransition).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("synchronizes reactive clock immediately on completeDeloadEarly inside the 60s tick window", () => {
    vi.useFakeTimers();
    try {
      const start = new Date("2026-06-01T10:00:00.000Z");
      vi.setSystemTime(start);
      const store = useDeloadStore();
      store.startDeload(4, ["sustainedHighRpe"]);
      expect(store.active).toBe(true);

      // Advance 72h + 45s (mid-interval, before 60s tick fires)
      vi.setSystemTime(new Date(start.getTime() + 72 * 3_600_000 + 45_000));
      store.completeDeloadEarly();

      expect(store.active).toBe(false);
      expect(store.status).toBe("completed");
      expect(store.showPostDeloadTransition).toBe(true);
      expect(
        store.phaseContext.getTimestampStaleReason(new Date(start.getTime() + 1000).toISOString()),
      ).toBe("ended_deload");
    } finally {
      vi.useRealTimers();
    }
  });

  it("logs save errors and re-queues failed phases instead of dropping them", async () => {
    const repository = { id: "repo" };
    createRepositoryMock.mockReturnValue(repository);
    getDocMock.mockReturnValue({ id: "doc" });
    loadDeloadPhaseMock.mockReturnValue(okAsync([]));
    saveDeloadPhaseMock.mockReturnValueOnce(errAsync("save-failed"));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const store = useDeloadStore();
      store.startDeload(3, ["manual"]);
      const firstStartedAt = store.phase?.startedAt;

      await vi.waitFor(() => {
        expect(saveDeloadPhaseMock).toHaveBeenCalledTimes(1);
        expect(consoleSpy).toHaveBeenCalledWith("Failed to persist deload phase:", "save-failed");
      });

      // Trigger another save cycle for a distinct phase -> re-queued failed phase is also persisted
      saveDeloadPhaseMock
        .mockReturnValueOnce(okAsync(undefined))
        .mockReturnValueOnce(okAsync(undefined));
      await new Promise((r) => setTimeout(r, 5));
      store.startDeload(4, ["aboveMrv"]);

      await vi.waitFor(() => {
        expect(saveDeloadPhaseMock).toHaveBeenCalledTimes(3);
      });
      expect(saveDeloadPhaseMock.mock.calls[1]?.[0]).toEqual(
        expect.objectContaining({ startedAt: firstStartedAt }),
      );
    } finally {
      consoleSpy.mockRestore();
    }
  });
});
