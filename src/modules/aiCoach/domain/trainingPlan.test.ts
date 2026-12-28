import { describe, expect, it } from "vitest";
import { TrainingPlan } from "./trainingPlan";
import type { PlannedSessionInput } from "./types";

describe("TrainingPlan", () => {
  const pushW1: PlannedSessionInput = {
    weekNumber: 1,
    sessionLabel: "Push A",
    focusDescription: "Chest & Shoulders",
    exercises: [
      { exerciseName: "Bench Press", targetSets: 4 },
      { exerciseName: "Overhead Press", targetSets: 3 },
      { exerciseName: "Incline Dumbbell Press", targetSets: 3 },
      { exerciseName: "Lateral Raise", targetSets: 3 },
    ],
  };

  const pullW1: PlannedSessionInput = {
    weekNumber: 1,
    sessionLabel: "Pull A",
    focusDescription: "Back & Biceps",
    exercises: [
      { exerciseName: "Barbell Row", targetSets: 4 },
      { exerciseName: "Pull-Up", targetSets: 3 },
      { exerciseName: "Face Pull", targetSets: 3 },
      { exerciseName: "Dumbbell Curl", targetSets: 3 },
    ],
  };

  const pushW2: PlannedSessionInput = {
    weekNumber: 2,
    sessionLabel: "Push B",
    focusDescription: "Chest & Triceps",
    exercises: [
      { exerciseName: "Bench Press", targetSets: 4 },
      { exerciseName: "Overhead Press", targetSets: 3 },
    ],
  };

  describe("create & stable W{week}-S{n} identity", () => {
    it("clamps cycleWeeks between 1 and 4", () => {
      expect(TrainingPlan.create("2026-01-01T00:00:00Z", 0, []).cycleWeeks).toBe(2);
      expect(TrainingPlan.create("2026-01-01T00:00:00Z", 5, []).cycleWeeks).toBe(4);
      expect(TrainingPlan.create("2026-01-01T00:00:00Z", 3, []).cycleWeeks).toBe(3);
    });

    it("sorts by week while preserving relative session order within each week and assigns deterministic W{week}-S{n} IDs", () => {
      const plan = TrainingPlan.create("2026-10-28T10:00:00.000Z", 2, [
        { ...pushW2, sessionLabel: "W2 Session 1" },
        { ...pushW1, sessionLabel: "W1 Session 1" },
        { ...pullW1, sessionLabel: "W1 Session 2" },
      ]);

      expect(plan.sessions.map((s) => `${s.id}:${s.sessionLabel}`)).toEqual([
        "W1-S1:W1 Session 1",
        "W1-S2:W1 Session 2",
        "W2-S1:W2 Session 1",
      ]);
    });

    it("caps planned sessions per week at 7", () => {
      const eightSessions = Array.from({ length: 8 }, (_, i) => ({
        weekNumber: 1,
        sessionLabel: `Session ${i + 1}`,
        focusDescription: "Focus",
        exercises: [],
      }));

      const plan = TrainingPlan.create("2026-10-28T10:00:00.000Z", 1, eightSessions);
      expect(plan.sessions).toHaveLength(7);
      expect(plan.sessions.map((s) => s.id)).toEqual([
        "W1-S1",
        "W1-S2",
        "W1-S3",
        "W1-S4",
        "W1-S5",
        "W1-S6",
        "W1-S7",
      ]);
    });
  });

  describe("reconstitute", () => {
    it("assigns deterministic W{week}-S{n} IDs when stored sessions omit id", () => {
      const plan = TrainingPlan.reconstitute({
        createdAt: "2026-01-01T00:00:00Z",
        cycleWeeks: 2,
        sessions: [
          { ...pushW1, weekNumber: 1 },
          { ...pullW1, weekNumber: 1 },
          { ...pushW2, weekNumber: 2 },
        ],
      });

      expect(plan.sessions.map((s) => s.id)).toEqual(["W1-S1", "W1-S2", "W2-S1"]);
    });

    it("preserves existing session IDs when already persisted", () => {
      const plan = TrainingPlan.reconstitute({
        createdAt: "2026-01-01T00:00:00Z",
        cycleWeeks: 2,
        sessions: [{ ...pushW1, id: "W1-S1" }],
      });

      expect(plan.sessions[0]?.id).toBe("W1-S1");
    });
  });

  describe("isStructuralReplacementFor", () => {
    const basePlan = TrainingPlan.create("2026-10-28T10:00:00.000Z", 2, [pushW1, pullW1]);

    it("returns false on minor in-place exercise edits", () => {
      const edited = TrainingPlan.create("2026-10-28T10:00:00.000Z", 2, [
        {
          ...pushW1,
          exercises: [
            { exerciseName: "Bench Press", targetSets: 4 },
            { exerciseName: "Overhead Press", targetSets: 3 },
            { exerciseName: "Cable Fly", targetSets: 3 }, // swapped 1 of 4
            { exerciseName: "Lateral Raise", targetSets: 3 },
          ],
        },
        pullW1,
      ]);

      expect(edited.isStructuralReplacementFor(basePlan)).toBe(false);
    });

    it("returns true when cycleWeeks or slot ID sets differ", () => {
      const diffWeeks = TrainingPlan.create("2026-10-28T10:00:00.000Z", 4, [pushW1, pullW1]);
      const diffCount = TrainingPlan.create("2026-10-28T10:00:00.000Z", 2, [pushW1]);

      expect(diffWeeks.isStructuralReplacementFor(basePlan)).toBe(true);
      expect(diffCount.isStructuralReplacementFor(basePlan)).toBe(true);
    });

    it("returns true on a same-frequency split redesign with < 50% slot-aligned exercise overlap", () => {
      const redesignedFullBody = TrainingPlan.create("2026-10-28T10:00:00.000Z", 2, [
        {
          weekNumber: 1,
          sessionLabel: "Full Body A",
          focusDescription: "Total Body",
          exercises: [
            { exerciseName: "Back Squat", targetSets: 4 },
            { exerciseName: "Bench Press", targetSets: 3 }, // only 1 match in slot 1
            { exerciseName: "Romanian Deadlift", targetSets: 3 },
            { exerciseName: "Plank", targetSets: 3 },
          ],
        },
        {
          weekNumber: 1,
          sessionLabel: "Full Body B",
          focusDescription: "Total Body",
          exercises: [
            { exerciseName: "Front Squat", targetSets: 4 },
            { exerciseName: "Dip", targetSets: 3 },
            { exerciseName: "Hip Thrust", targetSets: 3 },
            { exerciseName: "Calf Raise", targetSets: 3 },
          ],
        },
      ]);

      expect(redesignedFullBody.isStructuralReplacementFor(basePlan)).toBe(true);
    });
  });

  describe("pure progress-driven cycle membership & week resolution", () => {
    it("keeps logs in the current cycle across arbitrarily long breaks (Day 14, Day 21, Day 60)", () => {
      const plan = TrainingPlan.create("2026-01-01T10:00:00.000Z", 2, [pushW1, pullW1, pushW2]);

      expect(plan.isInCurrentCycle(new Date("2026-01-01T09:59:59.000Z"))).toBe(false);
      expect(plan.isInCurrentCycle(new Date("2026-01-01T10:00:00.000Z"))).toBe(true);
      expect(plan.isInCurrentCycle(new Date("2026-01-15T12:00:00.000Z"))).toBe(true); // Day 14
      expect(plan.isInCurrentCycle(new Date("2026-01-22T12:00:00.000Z"))).toBe(true); // Day 21
      expect(plan.isInCurrentCycle(new Date("2026-03-05T12:00:00.000Z"))).toBe(true); // Day 63
    });

    it("derives currentWeekNumber from the active or next uncompleted session and falls back to cycleWeeks when done", () => {
      const plan = TrainingPlan.create("2026-01-01T10:00:00.000Z", 2, [pushW1, pullW1, pushW2]);

      expect(plan.getCurrentWeekNumber(new Set())).toBe(1);
      expect(plan.getCurrentWeekNumber(new Set(["W1-S1"]))).toBe(1);
      expect(plan.getCurrentWeekNumber(new Set(["W1-S1", "W1-S2"]))).toBe(2);
      expect(plan.getCurrentWeekNumber(new Set(["W1-S1", "W1-S2", "W2-S1"]))).toBe(2);
      // Explicit active session (e.g., pinned or swapped back to W1-S2) wins
      expect(
        plan.getCurrentWeekNumber(new Set(["W1-S1", "W1-S2"]), plan.getSessionById("W1-S2")),
      ).toBe(1);
    });

    it("tracks sequential next uncompleted session, cycle completion, restartCycle, and needsRestartAfter", () => {
      const plan = TrainingPlan.create("2026-01-01T10:00:00.000Z", 2, [pushW1, pushW2]);

      expect(plan.getNextUncompletedSession(new Set())?.id).toBe("W1-S1");
      expect(plan.getNextUncompletedSession(new Set(["W1-S1"]))?.id).toBe("W2-S1");
      expect(plan.getNextUncompletedSession(new Set(["W1-S1", "W2-S1"]))).toBeUndefined();
      expect(plan.isFullyCompleted(new Set(["W1-S1", "W2-S1"]))).toBe(true);
      expect(
        TrainingPlan.create("2026-01-01T10:00:00.000Z", 2, []).isFullyCompleted(new Set()),
      ).toBe(false);

      const restarted = plan.restartCycle(new Date("2026-02-01T10:00:00.000Z"));
      expect(restarted.createdAt).toBe("2026-02-01T10:00:00.000Z");
      expect(plan.needsRestartAfter("2026-01-10T10:00:00.000Z")).toBe(true);
      expect(restarted.needsRestartAfter("2026-01-10T10:00:00.000Z")).toBe(false);
    });
  });
});
