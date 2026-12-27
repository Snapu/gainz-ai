import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DailySessionSelection, DeloadCompletionState, SessionCompletion } from "../domain";
import { TrainingPlan } from "../domain";
import { LocalStoragePlanRepository } from "./LocalStoragePlanRepository";

vi.mock("@sentry/vue", () => ({
  captureMessage: vi.fn(),
}));

describe("LocalStoragePlanRepository", () => {
  let repository: LocalStoragePlanRepository;

  beforeEach(() => {
    localStorage.clear();
    repository = new LocalStoragePlanRepository();
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  describe("training plan", () => {
    it("returns null when no plan is stored", () => {
      const result = repository.loadPlan();
      expect(result.isOk()).toBe(true);
      expect(result._unsafeUnwrap()).toBeNull();
    });

    it("saves and loads a valid plan with stable W{week}-S{n} session IDs", () => {
      const plan = TrainingPlan.create("2026-06-01T10:00:00.000Z", 2, [
        {
          weekNumber: 1,
          sessionLabel: "Upper",
          focusDescription: "Push & Pull",
          exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
        },
      ]);
      expect(repository.savePlan(plan).isOk()).toBe(true);

      const loaded = repository.loadPlan();
      expect(loaded.isOk()).toBe(true);
      expect(loaded._unsafeUnwrap()).toEqual(plan);
    });

    it("returns storage-error on invalid JSON or Zod schema violation", () => {
      localStorage.setItem("training-plan-v1", "{invalid json");
      expect(repository.loadPlan().isErr()).toBe(true);

      localStorage.setItem(
        "training-plan-v1",
        JSON.stringify({ createdAt: 123, sessions: "nope" }),
      );
      expect(repository.loadPlan().isErr()).toBe(true);
    });

    it("assigns deterministic W{week}-S{n} IDs when stored sessions omit id and strips unknown fields", () => {
      localStorage.setItem(
        "training-plan-v1",
        JSON.stringify({
          createdAt: "2026-06-01T10:00:00.000Z",
          cycleWeeks: 2,
          sessions: [
            {
              weekNumber: 1,
              sessionLabel: "Push",
              focusDescription: "Chest",
              exercises: [{ exerciseName: "Bench Press", targetSets: 3, targetReps: "8-10" }],
            },
          ],
        }),
      );

      const loaded = repository.loadPlan();
      expect(loaded.isOk()).toBe(true);
      expect(loaded._unsafeUnwrap()?.sessions[0]?.id).toBe("W1-S1");
    });

    it("clears the stored plan", () => {
      const plan = TrainingPlan.create("2026-06-01T10:00:00.000Z", 2, []);
      repository.savePlan(plan);
      expect(repository.clearPlan().isOk()).toBe(true);
      expect(repository.loadPlan()._unsafeUnwrap()).toBeNull();
    });
  });

  describe("completed sessions", () => {
    it("loads empty array when storage is empty", () => {
      const result = repository.loadCompletedSessions();
      expect(result.isOk()).toBe(true);
      expect(result._unsafeUnwrap()).toEqual([]);
    });

    it("saves and loads structured SessionCompletion records", () => {
      const records: SessionCompletion[] = [
        {
          sessionId: "W1-S1",
          completedTrainingDay: "2026-06-10",
          completedAt: "2026-06-10T10:00:00.000Z",
          source: "auto",
        },
        {
          sessionId: "W1-S2",
          completedTrainingDay: "2026-06-11",
          completedAt: "2026-06-11T09:00:00.000Z",
          source: "manual",
        },
      ];

      expect(repository.saveCompletedSessions(records).isOk()).toBe(true);
      expect(repository.loadCompletedSessions()._unsafeUnwrap()).toEqual(records);
    });

    it("rejects non-record completion payloads via Zod", () => {
      localStorage.setItem("training-plan-completed-v1", JSON.stringify(["W1-D1", "W1-D3"]));
      expect(repository.loadCompletedSessions().isErr()).toBe(true);

      localStorage.setItem(
        "training-plan-completed-v1",
        JSON.stringify([{ sessionId: "W1-S1", source: "unknown" }]),
      );
      expect(repository.loadCompletedSessions().isErr()).toBe(true);
    });
  });

  describe("deload completions & daily session selection", () => {
    it("saves, loads, validates, and clears DeloadCompletionState", () => {
      const state: DeloadCompletionState = {
        deloadStartedAt: "2026-06-10T08:00:00.000Z",
        planCreatedAt: "2026-06-01T10:00:00.000Z",
        hasWrapped: true,
        records: [
          {
            sessionId: "W1-S1",
            completedTrainingDay: "2026-06-11",
            completedAt: "2026-06-11T09:00:00.000Z",
            source: "auto",
          },
        ],
      };

      expect(repository.saveDeloadCompletions(state).isOk()).toBe(true);
      expect(repository.loadDeloadCompletions()._unsafeUnwrap()).toEqual(state);

      localStorage.setItem(
        "training-plan-deload-completed-v1",
        JSON.stringify({ hasWrapped: "yes" }),
      );
      expect(repository.loadDeloadCompletions().isErr()).toBe(true);

      expect(repository.clearDeloadCompletions().isOk()).toBe(true);
      expect(repository.loadDeloadCompletions()._unsafeUnwrap()).toBeNull();
    });

    it("saves, loads, validates, and clears DailySessionSelection (planned and off_plan)", () => {
      const planned: DailySessionSelection = {
        kind: "planned",
        sessionId: "W1-S2",
        trainingDay: "2026-06-10",
        planCreatedAt: "2026-06-01T10:00:00.000Z",
        selectedAt: "2026-06-10T09:00:00.000Z",
      };
      expect(repository.saveDailySelection(planned).isOk()).toBe(true);
      expect(repository.loadDailySelection()._unsafeUnwrap()).toEqual(planned);

      const offPlan: DailySessionSelection = {
        kind: "off_plan",
        trainingDay: "2026-06-10",
        planCreatedAt: "2026-06-01T10:00:00.000Z",
        selectedAt: "2026-06-10T09:05:00.000Z",
      };
      expect(repository.saveDailySelection(offPlan).isOk()).toBe(true);
      expect(repository.loadDailySelection()._unsafeUnwrap()).toEqual(offPlan);

      localStorage.setItem(
        "training-plan-daily-selection-v1",
        JSON.stringify({ kind: "planned" }), // missing required fields
      );
      expect(repository.loadDailySelection().isErr()).toBe(true);

      expect(repository.clearDailySelection().isOk()).toBe(true);
      expect(repository.loadDailySelection()._unsafeUnwrap()).toBeNull();
    });
  });
});
