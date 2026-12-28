import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCoachChatStore } from "./coachChatStore";

describe("useCoachChatStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it("anchors currentSessionId to trainingDayIso (04:00 cutoff) across midnight without exerciseLogsStore", () => {
    // 23:30 on 2026-06-10 -> TrainingDay 2026-06-10
    vi.setSystemTime(new Date(2026, 5, 10, 23, 30, 0));
    const store = useCoachChatStore();
    store.initialize();
    expect(store.currentSessionId).toBe("2026-06-10");

    store.addMessage({
      id: "msg-1",
      role: "coach",
      content: JSON.stringify({ coachMessage: "Late workout" }),
      sessionId: store.currentSessionId,
      timestamp: new Date(2026, 5, 10, 23, 35, 0).toISOString(),
      logsCount: 1,
    });

    // Advance past midnight to 00:15 -> still TrainingDay 2026-06-10, messages preserved
    vi.setSystemTime(new Date(2026, 5, 11, 0, 15, 0));
    vi.advanceTimersByTime(60_000);
    expect(store.currentSessionId).toBe("2026-06-10");
    expect(store.todayCoachMessages).toHaveLength(1);

    // Advance past 04:00 cutoff to 04:05 -> rolls over to TrainingDay 2026-06-11
    vi.setSystemTime(new Date(2026, 5, 11, 4, 5, 0));
    vi.advanceTimersByTime(60_000);
    expect(store.currentSessionId).toBe("2026-06-11");
  });
});
