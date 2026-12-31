import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrainingPlan } from "@/modules/aiCoach/domain";
import { useTrainingPlanStore } from "./trainingPlanStore";

vi.mock("@sentry/vue", () => ({
  captureMessage: vi.fn(),
}));

describe("useTrainingPlanStore", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("initializes persisted plan and structured completion records and ignores malformed legacy string keys", () => {
    const planCreatedAt = "2026-06-01T08:00:00.000Z";
    localStorage.setItem(
      "training-plan-v3",
      JSON.stringify({
        createdAt: planCreatedAt,
        cycleWeeks: 2,
        sessions: [
          {
            id: "W1-S1",
            weekNumber: 1,
            sessionLabel: "Push",
            focusDescription: "Chest",
            sessionFocus: "upper",
            exercises: [
              {
                exerciseName: "Bench Press",
                targetSets: 3,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 10,
                primaryMuscle: "Chest",
                movementPattern: "compound_push",
                equipmentType: "barbell",
                loadType: "external",
                targetWeightKg: 80,
              },
            ],
          },
          {
            id: "W1-S2",
            weekNumber: 1,
            sessionLabel: "Pull",
            focusDescription: "Back",
            sessionFocus: "upper",
            exercises: [
              {
                exerciseName: "Row",
                targetSets: 3,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 12,
                primaryMuscle: "Upper Back",
                movementPattern: "compound_pull",
                equipmentType: "cable",
                loadType: "external",
                targetWeightKg: 60,
              },
            ],
          },
        ],
      }),
    );
    localStorage.setItem(
      "training-plan-completed-v1",
      JSON.stringify([
        {
          sessionId: "W1-S1",
          completedTrainingDay: "2026-06-02",
          completedAt: "2026-06-02T10:00:00.000Z",
          source: "auto",
        },
      ]),
    );

    const store = useTrainingPlanStore();
    store.initialize();

    expect(store.activePlan?.sessions.map((s) => s.id)).toEqual(["W1-S1", "W1-S2"]);
    expect(store.completedSessions).toEqual([
      {
        sessionId: "W1-S1",
        completedTrainingDay: "2026-06-02",
        completedAt: "2026-06-02T10:00:00.000Z",
        source: "auto",
      },
    ]);
  });

  it("supports selectSessionForToday, clearDailySelection, markSessionCompleted, reopenSession, and clearCompletedSessions", () => {
    const store = useTrainingPlanStore();
    const plan = TrainingPlan.create("2026-06-01T08:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Upper",
        focusDescription: "Upper",
        exercises: [],
      },
      {
        weekNumber: 1,
        sessionLabel: "Lower",
        focusDescription: "Lower",
        exercises: [],
      },
    ]);
    store.setPlan(plan);

    const now = new Date(2026, 5, 10, 10, 0, 0);
    store.selectSessionForToday({ kind: "planned", sessionId: "W1-S2" }, now);
    expect(store.dailySelection).toEqual({
      kind: "planned",
      sessionId: "W1-S2",
      trainingDay: "2026-06-10",
      planCreatedAt: plan.createdAt,
      selectedAt: now.toISOString(),
    });

    // Manual Mark done clears matching planned DailySessionSelection
    store.markSessionCompleted("W1-S2", { now });
    expect(store.completedSessions).toEqual([
      {
        sessionId: "W1-S2",
        completedTrainingDay: "2026-06-10",
        completedAt: now.toISOString(),
        source: "manual",
      },
    ]);
    expect(store.dailySelection).toBeNull();

    // Reopen removes the completion record
    store.reopenSession("W1-S2");
    expect(store.completedSessions).toEqual([]);

    // clearCompletedSessions clears both base completions and deloadCompletions
    store.setDeloadCompletions({
      deloadStartedAt: "2026-06-10T08:00:00.000Z",
      planCreatedAt: plan.createdAt,
      hasWrapped: false,
      records: [
        {
          sessionId: "W1-S1",
          completedTrainingDay: "2026-06-10",
          completedAt: now.toISOString(),
          source: "auto",
        },
      ],
    });
    store.markSessionCompleted("W1-S1", { now });
    store.clearCompletedSessions();
    expect(store.completedSessions).toEqual([]);
    expect(store.deloadCompletions).toBeNull();
  });
});
