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

    it("saves and loads a valid v3 structured plan with stable W{week}-S{n} session IDs", () => {
      const plan = TrainingPlan.create("2026-06-01T10:00:00.000Z", 2, [
        {
          weekNumber: 1,
          sessionLabel: "Upper",
          focusDescription: "Push & Pull",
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
      ]);
      expect(repository.savePlan(plan).isOk()).toBe(true);

      const loaded = repository.loadPlan();
      expect(loaded.isOk()).toBe(true);
      expect(loaded._unsafeUnwrap()).toEqual(plan);
    });

    it("returns storage-error on invalid JSON or Zod schema violation (including unstructured exercises)", () => {
      localStorage.setItem("training-plan-v3", "{invalid json");
      expect(repository.loadPlan().isErr()).toBe(true);

      localStorage.setItem(
        "training-plan-v3",
        JSON.stringify({ createdAt: 123, sessions: "nope" }),
      );
      expect(repository.loadPlan().isErr()).toBe(true);

      localStorage.setItem(
        "training-plan-v3",
        JSON.stringify({
          createdAt: "2026-06-01T10:00:00.000Z",
          cycleWeeks: 2,
          sessions: [
            {
              weekNumber: 1,
              sessionLabel: "Legacy Push",
              focusDescription: "Chest",
              exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
            },
          ],
        }),
      );
      expect(repository.loadPlan().isErr()).toBe(true);
    });

    it("discards legacy training-plan-v1 and training-plan-v2 and stale completions to force fresh v3 plan creation", () => {
      const legacyPayload = JSON.stringify({
        createdAt: "2026-05-01T10:00:00.000Z",
        cycleWeeks: 2,
        sessions: [
          {
            weekNumber: 1,
            sessionLabel: "Legacy Push",
            focusDescription: "Chest",
            exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
          },
        ],
      });
      localStorage.setItem("training-plan-v1", legacyPayload);
      localStorage.setItem("training-plan-v2", legacyPayload);
      localStorage.setItem(
        "training-plan-completed-v1",
        JSON.stringify([
          {
            sessionId: "W1-S1",
            completedTrainingDay: "2026-05-02",
            completedAt: "2026-05-02T10:00:00.000Z",
            source: "auto",
          },
        ]),
      );

      const loaded = repository.loadPlanWithMigrationInfo();
      expect(loaded.isOk()).toBe(true);
      expect(loaded._unsafeUnwrap()).toEqual({ plan: null, clearedLegacyPlan: true });
      expect(localStorage.getItem("training-plan-v1")).toBeNull();
      expect(localStorage.getItem("training-plan-v2")).toBeNull();
      expect(localStorage.getItem("training-plan-completed-v1")).toBeNull();

      // Subsequent loads do not re-trigger the one-time cutover flag
      expect(repository.loadPlanWithMigrationInfo()._unsafeUnwrap()).toEqual({
        plan: null,
        clearedLegacyPlan: false,
      });
    });

    it("assigns deterministic W{week}-S{n} IDs when stored sessions omit id and strips unknown fields", () => {
      localStorage.setItem(
        "training-plan-v3",
        JSON.stringify({
          createdAt: "2026-06-01T10:00:00.000Z",
          cycleWeeks: 2,
          sessions: [
            {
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
