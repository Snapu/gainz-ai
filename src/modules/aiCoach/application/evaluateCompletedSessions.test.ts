import { describe, expect, it } from "vitest";
import { TrainingPlan } from "../domain";
import {
  evaluateActiveDeloadCompletedSessions,
  evaluateCompletedSessions,
} from "./evaluateCompletedSessions";

describe("evaluateCompletedSessions", () => {
  const planCreated = new Date("2026-01-05T08:00:00Z"); // Monday
  const session1 = {
    dayOfWeek: 1, // Monday
    weekNumber: 1,
    sessionLabel: "Legs",
    focusDescription: "Quads & Hamstrings",
    exercises: [{ exerciseName: "Squat", targetSets: 3 }],
  };
  const session2 = {
    dayOfWeek: 3, // Wednesday
    weekNumber: 1,
    sessionLabel: "Upper",
    focusDescription: "Chest",
    exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
  };

  const plan = TrainingPlan.create(planCreated.toISOString(), 1, [session1, session2]);
  const normalize = (n: string) => n.trim().toLowerCase();
  const resolveMuscle = () => undefined;
  const cycleDate = new Date("2026-01-07T12:00:00Z"); // Inside week 1 of cycle

  it("returns no completed sessions when logs are empty", () => {
    const result = evaluateCompletedSessions(
      plan,
      new Set(),
      [],
      normalize,
      resolveMuscle,
      cycleDate,
    );
    expect(result.newCompletedSessions.size).toBe(0);
    expect(result.hasChanged).toBe(false);
    expect(result.isPlanFullyCompleted).toBe(false);
  });

  it("ignores logs from before the plan creation date", () => {
    const oldLog = {
      loggedAt: new Date("2026-01-01T10:00:00Z"),
      exerciseName: "Squat",
    };
    const result = evaluateCompletedSessions(
      plan,
      new Set(),
      [oldLog],
      normalize,
      resolveMuscle,
      cycleDate,
    );
    expect(result.newCompletedSessions.size).toBe(0);
  });

  it("marks a scheduled session completed when logs satisfy the session", () => {
    const logs = [
      { loggedAt: new Date("2026-01-05T12:00:00Z"), exerciseName: "Squat" },
      { loggedAt: new Date("2026-01-05T12:05:00Z"), exerciseName: "Squat" },
      { loggedAt: new Date("2026-01-05T12:10:00Z"), exerciseName: "Squat" },
    ];

    const result = evaluateCompletedSessions(
      plan,
      new Set(),
      logs,
      normalize,
      resolveMuscle,
      cycleDate,
    );
    const expectedKey = TrainingPlan.sessionKey(1, 1);
    expect(result.newCompletedSessions.has(expectedKey)).toBe(true);
    expect(result.hasChanged).toBe(true);
    expect(result.isPlanFullyCompleted).toBe(false);
  });

  it("matches an uncompleted session even if performed on a different day (fallback)", () => {
    // Session 2 is planned for Wednesday (day 3), but user performs Bench Press on Tuesday (day 2)
    const tuesdayLogs = [
      { loggedAt: new Date("2026-01-06T12:00:00Z"), exerciseName: "Bench Press" },
      { loggedAt: new Date("2026-01-06T12:05:00Z"), exerciseName: "Bench Press" },
      { loggedAt: new Date("2026-01-06T12:10:00Z"), exerciseName: "Bench Press" },
    ];

    const result = evaluateCompletedSessions(
      plan,
      new Set(),
      tuesdayLogs,
      normalize,
      resolveMuscle,
      cycleDate,
    );
    const expectedKey = TrainingPlan.sessionKey(1, 3);
    expect(result.newCompletedSessions.has(expectedKey)).toBe(true);
  });

  it("detects when all sessions in the plan are fully completed", () => {
    const logs = [
      // Monday logs
      { loggedAt: new Date("2026-01-05T12:00:00Z"), exerciseName: "Squat" },
      { loggedAt: new Date("2026-01-05T12:05:00Z"), exerciseName: "Squat" },
      { loggedAt: new Date("2026-01-05T12:10:00Z"), exerciseName: "Squat" },
      // Wednesday logs
      { loggedAt: new Date("2026-01-07T12:00:00Z"), exerciseName: "Bench Press" },
      { loggedAt: new Date("2026-01-07T12:05:00Z"), exerciseName: "Bench Press" },
      { loggedAt: new Date("2026-01-07T12:10:00Z"), exerciseName: "Bench Press" },
    ];

    const result = evaluateCompletedSessions(
      plan,
      new Set(),
      logs,
      normalize,
      resolveMuscle,
      cycleDate,
    );
    expect(result.newCompletedSessions.size).toBe(2);
    expect(result.isPlanFullyCompleted).toBe(true);
    expect(result.hasChanged).toBe(true);
  });

  it("does not re-select primary candidate if already completed and matches pending session via fallback", () => {
    // Suppose on Tuesday (day 2), user does Bench Press (satisfying Wednesday's session2 out of order).
    // Then on Wednesday (day 3), user does Squat (which satisfies Monday's session1).
    // The primary candidate for Wednesday is session2, but session2 was already completed on Tuesday.
    // It should NOT re-return session2, but fall through to complete session1!
    const logs = [
      // Tuesday logs (satisfies session 2 out of order)
      { loggedAt: new Date("2026-01-06T12:00:00Z"), exerciseName: "Bench Press" },
      { loggedAt: new Date("2026-01-06T12:05:00Z"), exerciseName: "Bench Press" },
      { loggedAt: new Date("2026-01-06T12:10:00Z"), exerciseName: "Bench Press" },
      // Wednesday logs (satisfies session 1 on session 2's planned day)
      { loggedAt: new Date("2026-01-07T12:00:00Z"), exerciseName: "Squat" },
      { loggedAt: new Date("2026-01-07T12:05:00Z"), exerciseName: "Squat" },
      { loggedAt: new Date("2026-01-07T12:10:00Z"), exerciseName: "Squat" },
    ];

    const result = evaluateCompletedSessions(
      plan,
      new Set(),
      logs,
      normalize,
      resolveMuscle,
      cycleDate,
    );

    const session1Key = TrainingPlan.sessionKey(1, 1);
    const session2Key = TrainingPlan.sessionKey(1, 3);
    expect(result.newCompletedSessions.has(session1Key)).toBe(true);
    expect(result.newCompletedSessions.has(session2Key)).toBe(true);
    expect(result.isPlanFullyCompleted).toBe(true);
  });

  it("prioritizes exact exercise match on next uncompleted session over weekday muscle-volume match when two sessions share muscles", () => {
    const upperA = {
      dayOfWeek: 1, // Monday
      weekNumber: 1,
      sessionLabel: "Einheit A — Brust & V-Taper",
      focusDescription: "Incline & Pull-ups",
      exercises: [
        { exerciseName: "Schrägbankdrücken Kurzhanteln", targetSets: 3 },
        { exerciseName: "Klimmzüge", targetSets: 3 },
      ],
    };
    const upperC = {
      dayOfWeek: 5, // Friday
      weekNumber: 1,
      sessionLabel: "Einheit C — Kraft-Fundament",
      focusDescription: "Flat Bench & Rows",
      exercises: [
        { exerciseName: "Bankdrücken", targetSets: 3 },
        { exerciseName: "Seated Cable Row", targetSets: 3 },
      ],
    };
    const splitPlan = TrainingPlan.create(planCreated.toISOString(), 1, [upperA, upperC]);

    const muscleResolver = (name: string) => {
      if (name.includes("bankdrücken") || name.includes("Bankdrücken")) return "Chest";
      if (name.includes("Klimmzüge") || name.includes("Row")) return "Back";
      return undefined;
    };

    // User performs Einheit A on Friday (dayOfWeek = 5, which is upperC's scheduled weekday)
    const fridayLogsForUpperA = [
      {
        loggedAt: new Date("2026-01-09T12:00:00Z"),
        exerciseName: "Schrägbankdrücken Kurzhanteln",
      },
      {
        loggedAt: new Date("2026-01-09T12:03:00Z"),
        exerciseName: "Schrägbankdrücken Kurzhanteln",
      },
      {
        loggedAt: new Date("2026-01-09T12:06:00Z"),
        exerciseName: "Schrägbankdrücken Kurzhanteln",
      },
      { loggedAt: new Date("2026-01-09T12:10:00Z"), exerciseName: "Klimmzüge" },
      { loggedAt: new Date("2026-01-09T12:13:00Z"), exerciseName: "Klimmzüge" },
      { loggedAt: new Date("2026-01-09T12:16:00Z"), exerciseName: "Klimmzüge" },
    ];

    const result = evaluateCompletedSessions(
      splitPlan,
      new Set(),
      fridayLogsForUpperA,
      normalize,
      muscleResolver,
      new Date("2026-01-09T15:00:00Z"),
    );

    // Must mark Einheit A (W1-D1) as completed, NOT Einheit C (W1-D5)
    expect(result.newCompletedSessions.has(TrainingPlan.sessionKey(1, 1))).toBe(true);
    expect(result.newCompletedSessions.has(TrainingPlan.sessionKey(1, 5))).toBe(false);
  });

  it("evaluates days in chronological order even when logs array is reverse-sorted", () => {
    const upperW1 = {
      dayOfWeek: 1,
      weekNumber: 1,
      sessionLabel: "W1 Upper",
      focusDescription: "Chest",
      exercises: [{ exerciseName: "Bench Press", targetSets: 2 }],
    };
    const upperW2 = {
      dayOfWeek: 1,
      weekNumber: 2,
      sessionLabel: "W2 Upper",
      focusDescription: "Chest",
      exercises: [{ exerciseName: "Bench Press", targetSets: 2 }],
    };
    const twoWeekPlan = TrainingPlan.create(planCreated.toISOString(), 2, [upperW1, upperW2]);

    // Logs passed newest-first (Wednesday Jan 7, while only 1 session was done)
    const logsNewestFirst = [
      { loggedAt: new Date("2026-01-07T12:05:00Z"), exerciseName: "Bench Press" },
      { loggedAt: new Date("2026-01-07T12:00:00Z"), exerciseName: "Bench Press" },
    ];

    const result = evaluateCompletedSessions(
      twoWeekPlan,
      new Set(),
      logsNewestFirst,
      normalize,
      resolveMuscle,
      new Date("2026-01-08T12:00:00Z"),
    );

    expect(result.newCompletedSessions.has(TrainingPlan.sessionKey(1, 1))).toBe(true);
    expect(result.newCompletedSessions.has(TrainingPlan.sessionKey(2, 1))).toBe(false);
  });

  it("marks a session completed when workout sets cross midnight", () => {
    const mondayNightPlan = TrainingPlan.create(planCreated.toISOString(), 1, [
      {
        dayOfWeek: 1,
        weekNumber: 1,
        sessionLabel: "Legs",
        focusDescription: "Quads & Core",
        exercises: [
          { exerciseName: "Squat", targetSets: 2 },
          { exerciseName: "Plank", targetSets: 1 },
        ],
      },
    ]);

    // User starts Squat at 23:45 Monday, finishes Plank at 00:10 Tuesday
    const midnightCrossingLogs = [
      { loggedAt: new Date("2026-01-05T23:45:00Z"), exerciseName: "Squat" },
      { loggedAt: new Date("2026-01-05T23:55:00Z"), exerciseName: "Squat" },
      { loggedAt: new Date("2026-01-06T00:10:00Z"), exerciseName: "Plank" },
    ];

    const result = evaluateCompletedSessions(
      mondayNightPlan,
      new Set(),
      midnightCrossingLogs,
      normalize,
      resolveMuscle,
      new Date("2026-01-06T12:00:00Z"),
    );

    expect(result.newCompletedSessions.has(TrainingPlan.sessionKey(1, 1))).toBe(true);
    expect(result.isPlanFullyCompleted).toBe(true);
  });

  it("ignores logs marked isDeload: true", () => {
    const deloadStart = new Date("2026-01-05T08:00:00Z");
    const deloadEnd = new Date("2026-01-12T08:00:00Z");
    const logs = [
      { loggedAt: new Date("2026-01-05T10:00:00Z"), exerciseName: "Squat", isDeload: true },
      { loggedAt: new Date("2026-01-05T10:05:00Z"), exerciseName: "Squat", isDeload: true },
      { loggedAt: new Date("2026-01-05T10:10:00Z"), exerciseName: "Squat", isDeload: true },
      { loggedAt: new Date("2026-01-05T10:15:00Z"), exerciseName: "Bench Press", isDeload: true },
      { loggedAt: new Date("2026-01-05T10:20:00Z"), exerciseName: "Bench Press", isDeload: true },
      { loggedAt: new Date("2026-01-05T10:25:00Z"), exerciseName: "Bench Press", isDeload: true },
    ];

    const result = evaluateCompletedSessions(
      plan,
      new Set(),
      logs,
      normalize,
      resolveMuscle,
      new Date("2026-01-05T12:00:00Z"),
      [{ start: deloadStart, end: deloadEnd }],
    );

    expect(result.newCompletedSessions.size).toBe(0);
    expect(result.isPlanFullyCompleted).toBe(false);
  });

  describe("evaluateActiveDeloadCompletedSessions", () => {
    const deloadStart = new Date("2026-01-12T08:00:00Z");
    const deloadEnd = new Date("2026-01-26T08:00:00Z");
    const activeRange = { start: deloadStart, end: deloadEnd };

    const session4 = {
      dayOfWeek: 5, // Friday
      weekNumber: 2,
      sessionLabel: "Einheit 4 — Brust & Rücken",
      focusDescription: "Upper",
      exercises: [
        { exerciseName: "Incline DB Press", targetSets: 3 },
        { exerciseName: "Lat Pulldown", targetSets: 3 },
      ],
    };
    const session5 = {
      dayOfWeek: 1, // Monday
      weekNumber: 2,
      sessionLabel: "Einheit 5 — Unterkörper",
      focusDescription: "Lower",
      exercises: [{ exerciseName: "Romanian Deadlift", targetSets: 3 }],
    };

    it("marks a 2-set deload workout inside activeDeloadRange as deload-completed and advances UP NEXT", () => {
      const orderedPlan = TrainingPlan.create(planCreated.toISOString(), 2, [
        session1,
        session2,
        { ...session4, weekNumber: 2, dayOfWeek: 1 }, // W2-D1 = Einheit 4
        { ...session5, weekNumber: 2, dayOfWeek: 3 }, // W2-D3 = Einheit 5
      ]);
      const preDeloadDone = new Set([TrainingPlan.sessionKey(1, 1), TrainingPlan.sessionKey(1, 3)]);

      // User completes a 2-set deload session of Einheit 4 inside the active deload (also outside 2-week cycle boundary!)
      const logs = [
        // Outside deload (pre-deload) - should be ignored by deload evaluator
        { loggedAt: new Date("2026-01-05T10:00:00Z"), exerciseName: "Squat" },
        // Inside active deload: 2 sets of Incline DB Press + 2 sets of Lat Pulldown (planned 3 sets -> projected 2 sets)
        {
          loggedAt: new Date("2026-01-13T10:00:00Z"),
          exerciseName: "Incline DB Press",
          isDeload: true,
        },
        {
          loggedAt: new Date("2026-01-13T10:03:00Z"),
          exerciseName: "Incline DB Press",
          isDeload: true,
        },
        {
          loggedAt: new Date("2026-01-13T10:06:00Z"),
          exerciseName: "Lat Pulldown",
          isDeload: true,
        },
        {
          loggedAt: new Date("2026-01-13T10:09:00Z"),
          exerciseName: "Lat Pulldown",
          isDeload: true,
        },
      ];

      const res = evaluateActiveDeloadCompletedSessions(
        orderedPlan,
        preDeloadDone,
        logs,
        activeRange,
        normalize,
        resolveMuscle,
      );

      expect(res.deloadCompletedSessions).toEqual(new Set(["W2-D1"]));
      expect(res.effectiveCompletedSessions).toEqual(new Set(["W1-D1", "W1-D3", "W2-D1"]));
      expect(
        orderedPlan.getNextUncompletedSession(res.effectiveCompletedSessions)?.sessionLabel,
      ).toBe("Einheit 5 — Unterkörper");
    });

    it("wraps cleanly back to session 1 when all sessions in the plan are completed before or during deload", () => {
      const preDeloadAllDone = new Set([
        TrainingPlan.sessionKey(1, 1),
        TrainingPlan.sessionKey(1, 3),
      ]);
      const deloadLogs = [
        { loggedAt: new Date("2026-01-13T10:00:00Z"), exerciseName: "Squat", isDeload: true },
        { loggedAt: new Date("2026-01-13T10:03:00Z"), exerciseName: "Squat", isDeload: true },
      ];

      const res = evaluateActiveDeloadCompletedSessions(
        plan,
        preDeloadAllDone,
        deloadLogs,
        activeRange,
        normalize,
        resolveMuscle,
      );

      expect(res.deloadCompletedSessions).toEqual(new Set(["W1-D1"]));
      expect(res.effectiveCompletedSessions).toEqual(new Set(["W1-D1"]));
      expect(res.hasWrapped).toBe(true);
      expect(plan.getNextUncompletedSession(res.effectiveCompletedSessions)?.sessionLabel).toBe(
        "Upper",
      );
    });

    it("clears prior deloadCompletedSessions on second-pass wrap so Session 1 advances cleanly after wrapped Session 0 completes", () => {
      const preDeloadAllDone = new Set([
        TrainingPlan.sessionKey(1, 1),
        TrainingPlan.sessionKey(1, 3),
      ]);
      const deloadLogs = [
        { loggedAt: new Date("2026-01-13T10:00:00Z"), exerciseName: "Squat", isDeload: true },
        { loggedAt: new Date("2026-01-13T10:03:00Z"), exerciseName: "Squat", isDeload: true },
        { loggedAt: new Date("2026-01-15T10:00:00Z"), exerciseName: "Bench Press", isDeload: true },
        { loggedAt: new Date("2026-01-15T10:03:00Z"), exerciseName: "Bench Press", isDeload: true },
        // Second wrap starts after completing both sessions in pass 1
        { loggedAt: new Date("2026-01-17T10:00:00Z"), exerciseName: "Squat", isDeload: true },
        { loggedAt: new Date("2026-01-17T10:03:00Z"), exerciseName: "Squat", isDeload: true },
      ];

      const res = evaluateActiveDeloadCompletedSessions(
        plan,
        preDeloadAllDone,
        deloadLogs,
        activeRange,
        normalize,
        resolveMuscle,
      );

      expect(res.hasWrapped).toBe(true);
      expect(res.deloadCompletedSessions).toEqual(new Set(["W1-D1"]));
      expect(res.effectiveCompletedSessions).toEqual(new Set(["W1-D1"]));
      expect(res.deloadCompletedSessions.has("W1-D3")).toBe(false);
    });

    it("returns empty deload completions and copies baseCompletedSessions when activeDeloadRange is null", () => {
      const base = new Set(["W1-D1"]);
      const res = evaluateActiveDeloadCompletedSessions(
        plan,
        base,
        [{ loggedAt: new Date("2026-01-13T10:00:00Z"), exerciseName: "Bench Press" }],
        null,
        normalize,
        resolveMuscle,
      );

      expect(res.deloadCompletedSessions.size).toBe(0);
      expect(res.effectiveCompletedSessions).toEqual(base);
    });

    it("keeps pre-deload completed sessions inside current cycle while an active deload pauses the calendar clock", () => {
      const dec1Plan = TrainingPlan.create("2026-12-01T10:00:00Z", 2, [
        {
          dayOfWeek: 1,
          weekNumber: 1,
          sessionLabel: "Einheit 1",
          focusDescription: "Upper",
          exercises: [{ exerciseName: "Bench Press", targetSets: 2 }],
        },
        {
          dayOfWeek: 3,
          weekNumber: 2,
          sessionLabel: "Einheit 2",
          focusDescription: "Lower",
          exercises: [{ exerciseName: "Squat", targetSets: 2 }],
        },
      ]);
      const logs = [
        { loggedAt: new Date("2026-12-04T10:00:00Z"), exerciseName: "Bench Press" },
        { loggedAt: new Date("2026-12-04T10:03:00Z"), exerciseName: "Bench Press" },
      ];
      const excludeRanges = [
        { start: new Date("2026-12-11T08:00:00Z"), end: new Date("2026-12-18T08:00:00Z") },
      ];

      const res = evaluateCompletedSessions(
        dec1Plan,
        new Set(),
        logs,
        normalize,
        resolveMuscle,
        new Date("2026-12-17T12:00:00Z"),
        excludeRanges,
      );

      expect(res.newCompletedSessions.has("W1-D1")).toBe(true);
    });
  });
});
