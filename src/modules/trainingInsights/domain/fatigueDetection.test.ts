import { describe, expect, it } from "vitest";
import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import type { ExerciseE1RM } from "./e1rm";
import {
  calculateFatigueInsight,
  isFatigueTriggerId,
  MAX_FATIGUE_RISK_SCORE,
  resolveDeloadRecommendationKind,
  resolveFatigueRiskLevel,
} from "./fatigueDetection";
import { VOLUME_LANDMARKS } from "./volumeLandmarks";

function buildMockLogs(
  weeklySets: number[],
  weeklyTonnage: number[],
  targetDate: Date,
  exerciseName = "Mock",
  rpe?: number,
): ExerciseLog[] {
  const logs: ExerciseLog[] = [];
  for (let w = 0; w < weeklySets.length; w++) {
    const sets = weeklySets[w] ?? 0;
    const tonnage = weeklyTonnage[w] ?? 0;
    const tonnagePerSet = sets > 0 ? tonnage / sets : 0;

    for (let s = 0; s < sets; s++) {
      const weeksAgo = weeklySets.length - 1 - w;
      const daysAgo = weeksAgo * 7 + (s % 7);
      const logDate = new Date(targetDate.getTime() - daysAgo * 86400000);

      logs.push({
        id: `mock-${w}-${s}-${exerciseName}`,
        exerciseName,
        loggedAt: logDate,
        weight: tonnagePerSet,
        reps: 5,
        rpe,
        synthetic: false,
      } as ExerciseLog);
    }
  }
  return logs;
}

describe("isFatigueTriggerId", () => {
  it("rejects inherited object keys", () => {
    expect(isFatigueTriggerId("toString")).toBe(false);
    expect(isFatigueTriggerId("constructor")).toBe(false);
  });

  it("accepts legacy and two-tier trigger ids", () => {
    expect(isFatigueTriggerId("volumeSpike")).toBe(true);
    expect(isFatigueTriggerId("tonnageSpike")).toBe(true);
    expect(isFatigueTriggerId("performanceDecline")).toBe(true);
    expect(isFatigueTriggerId("volumeIncreasing")).toBe(true);
    expect(isFatigueTriggerId("sustainedHighRpe")).toBe(true);
    expect(isFatigueTriggerId("aboveMrv")).toBe(true);
    expect(isFatigueTriggerId("accumulatedWeeks")).toBe(true);
    expect(isFatigueTriggerId("manual")).toBe(true);
    expect(isFatigueTriggerId("unknownTrigger")).toBe(false);
  });

  it("exposes MAX_FATIGUE_RISK_SCORE = 8 matching reactive weights (3+2+2+1)", () => {
    expect(MAX_FATIGUE_RISK_SCORE).toBe(8);
  });
});

describe("calculateFatigueInsight", () => {
  const now = new Date("2026-05-06T12:00:00Z"); // Wednesday
  const dMinus21 = new Date(now.getTime() - 21 * 86400000);
  const dMinus14 = new Date(now.getTime() - 14 * 86400000);
  const dMinus7 = new Date(now.getTime() - 7 * 86400000);
  const dMinus1 = new Date(now.getTime() - 1 * 86400000);

  const improvingE1RM: Record<string, ExerciseE1RM> = {
    "Bench Press": {
      e1rm: 120,
      trend: [112, 115, 118, 120],
      trendDates: [dMinus21, dMinus14, dMinus7, dMinus1],
      plateau: false,
      rpeOverloadReady: false,
      unit: "kg",
      targetWeightHyp: null,
      targetWeightStr: null,
      swapRecommended: false,
    },
    Squat: {
      e1rm: 180,
      trend: [170, 174, 177, 180],
      trendDates: [dMinus21, dMinus14, dMinus7, dMinus1],
      plateau: false,
      rpeOverloadReady: false,
      unit: "kg",
      targetWeightHyp: null,
      targetWeightStr: null,
      swapRecommended: false,
    },
  };

  const decliningE1RM: Record<string, ExerciseE1RM> = {
    "Bench Press": {
      e1rm: 100,
      trend: [120, 120, 110, 100],
      trendDates: [dMinus21, dMinus14, dMinus7, dMinus1],
      plateau: false,
      rpeOverloadReady: false,
      unit: "kg",
      targetWeightHyp: null,
      targetWeightStr: null,
      swapRecommended: false,
    },
    Squat: {
      e1rm: 140,
      trend: [170, 170, 150, 140],
      trendDates: [dMinus21, dMinus14, dMinus7, dMinus1],
      plateau: false,
      rpeOverloadReady: false,
      unit: "kg",
      targetWeightHyp: null,
      targetWeightStr: null,
      swapRecommended: false,
    },
  };

  it("returns non-triggering defaults when < 7 days of history are available", () => {
    const logs = buildMockLogs([0, 0, 0, 1], [0, 0, 0, 1000], now);
    const result = calculateFatigueInsight(logs, improvingE1RM, false, now);
    expect(result.shouldDeload).toBe(false);
    expect(result.reason).toBeUndefined();
    expect(result.hasSufficientHistory).toBe(false);
    expect(result.triggeredBy).toEqual([]);
    expect(result.riskScore).toBe(0);
    expect(result.decliningExercises).toBe(0);
    expect(result.deloadCheckIn.accumulatedWeeks).toBe(0);
  });

  it("scores volumeSpike (+1) as a secondary non-triggering signal on its own", () => {
    const logs = buildMockLogs([14, 10, 12, 24], [1000, 1000, 1000, 1000], now);
    const result = calculateFatigueInsight(logs, improvingE1RM, false, now);
    expect(result.triggeredBy).toContain("volumeSpike");
    expect(result.riskScore).toBe(1);
    expect(result.shouldDeload).toBe(false);
  });

  it("excludes legacy tonnageSpike and volumeIncreasing from active reactive scoring", () => {
    const logs = buildMockLogs([6, 10, 14, 18, 22], [400, 700, 800, 900, 4000], now);
    const result = calculateFatigueInsight(logs, improvingE1RM, false, now);
    expect(result.triggeredBy).not.toContain("tonnageSpike");
    expect(result.triggeredBy).not.toContain("volumeIncreasing");
  });

  it("triggers performanceDecline (+3) and shouldDeload when >=2 distinct primary muscle groups decline", () => {
    const logs = buildMockLogs([14, 10, 12, 12], [900, 900, 900, 900], now);
    const result = calculateFatigueInsight(logs, decliningE1RM, false, now);
    expect(result.triggeredBy).toContain("performanceDecline");
    expect(result.decliningExercises).toBe(2);
    expect(result.riskScore).toBe(3);
    expect(result.shouldDeload).toBe(true);
    expect(result.reason).toBe("Performance decline across multiple exercises");
  });

  it("does not trigger performanceDecline when declining exercises share the same primary muscle group", () => {
    const sameMuscleDecline: Record<string, ExerciseE1RM> = {
      "Bench Press": decliningE1RM["Bench Press"]!,
      "Incline Bench Press": { ...decliningE1RM["Bench Press"]! },
    };
    const logs = buildMockLogs([14, 10, 12, 12], [900, 900, 900, 900], now);
    const result = calculateFatigueInsight(logs, sameMuscleDecline, false, now);
    expect(result.decliningExercises).toBe(2);
    expect(result.triggeredBy).not.toContain("performanceDecline");
    expect(result.shouldDeload).toBe(false);
  });

  it("suppresses performance-decline signal during an active deload week", () => {
    const logs = buildMockLogs([14, 14, 14, 14], [900, 900, 900, 900], now);
    const result = calculateFatigueInsight(logs, decliningE1RM, true, now);
    expect(result.decliningExercises).toBe(0);
    expect(result.triggeredBy).not.toContain("performanceDecline");
    expect(result.shouldDeload).toBe(false);
  });

  it("ignores performance decline if the last session was > 14 days ago or baseline gap > 21d", () => {
    const oldDate = new Date(now.getTime() - 20 * 86400000);
    const staleDecliningE1RM: Record<string, ExerciseE1RM> = {
      "Bench Press": {
        ...decliningE1RM["Bench Press"]!,
        trendDates: [oldDate, oldDate, oldDate, oldDate],
      },
      Squat: {
        ...decliningE1RM.Squat!,
        trendDates: [dMinus14, new Date(now.getTime() - 40 * 86400000), dMinus7, dMinus1],
      },
    };
    const logs = buildMockLogs([14, 14, 14, 14], [900, 900, 900, 900], now);
    const result = calculateFatigueInsight(logs, staleDecliningE1RM, false, now);
    expect(result.triggeredBy).not.toContain("performanceDecline");
    expect(result.decliningExercises).toBe(0);
  });

  it("detects sustainedHighRpe (+2) via >=2 high-RPE days and combines with volumeSpike (+1) for deload", () => {
    const baseline = buildMockLogs([12, 10, 12, 0], [1000, 1000, 1000, 0], now, "Bench Press", 8);
    // Two distinct days in trailing 7d at mean RPE 9.5 + extra sets to trigger volumeSpike
    const highRpeLogs: ExerciseLog[] = [
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `d1-${i}`,
        exerciseName: "Bench Press",
        loggedAt: new Date(now.getTime() - 3 * 86400000 + i * 60_000),
        weight: 100,
        reps: 5,
        rpe: 9.5,
      })),
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `d2-${i}`,
        exerciseName: "Squat",
        loggedAt: new Date(now.getTime() - 1 * 86400000 + i * 60_000),
        weight: 140,
        reps: 5,
        rpe: 9,
      })),
    ];
    const result = calculateFatigueInsight(
      [...baseline, ...highRpeLogs],
      improvingE1RM,
      false,
      now,
    );
    expect(result.triggeredBy).toContain("sustainedHighRpe");
    expect(result.riskScore).toBeGreaterThanOrEqual(3);
    expect(result.shouldDeload).toBe(true);
  });

  it("triggers sustainedHighRpe fallback for non-RPE lifters when >=2 exercises suffer rep collapse", () => {
    const baseline = buildMockLogs(
      [12, 12, 12, 12],
      [1000, 1000, 1000, 1000],
      now,
      "Overhead Press",
    );
    const nonRpeLogs: ExerciseLog[] = [
      // Prior Bench Press session: 100kg x 10
      {
        id: "bp-prev",
        exerciseName: "Bench Press",
        loggedAt: new Date(now.getTime() - 10 * 86400000),
        weight: 100,
        reps: 10,
      },
      // Recent Bench Press session: 100kg x 7 (collapsed 3 reps, no RPE)
      {
        id: "bp-curr",
        exerciseName: "Bench Press",
        loggedAt: new Date(now.getTime() - 2 * 86400000),
        weight: 100,
        reps: 7,
      },
      // Prior Squat session: 140kg x 8
      {
        id: "sq-prev",
        exerciseName: "Squat",
        loggedAt: new Date(now.getTime() - 10 * 86400000),
        weight: 140,
        reps: 8,
      },
      // Recent Squat session: 140kg x 5 (collapsed 3 reps, no RPE)
      {
        id: "sq-curr",
        exerciseName: "Squat",
        loggedAt: new Date(now.getTime() - 1 * 86400000),
        weight: 140,
        reps: 5,
      },
    ];
    const result = calculateFatigueInsight([...baseline, ...nonRpeLogs], improvingE1RM, false, now);
    expect(result.triggeredBy).toContain("sustainedHighRpe");
  });

  it("detects aboveMrv (+2) when >=2 muscles exceed MRV with sets >= mavHigh and suppresses during re-entry", () => {
    const logs = buildMockLogs([12, 12, 12, 12], [1000, 1000, 1000, 1000], now);
    const muscleGroups = {
      Chest: {
        sets: 20, // Chest mavHigh = 18
        directSets: 18,
        isoWeekSets: 16,
        isoWeekDirectSets: 16,
        landmark: "above_MRV" as const,
        resolvedLandmarks: VOLUME_LANDMARKS.Chest,
        isTrendOverridden: false,
        volumeTrend: "up" as const,
        frequencyPerWeek: 3,
        hoursSinceLastTrained: 48,
        recoveryHours: 48,
        recoveryReady: true,
      },
      Quads: {
        sets: 19, // Quads mavHigh = 18
        directSets: 19,
        isoWeekSets: 15,
        isoWeekDirectSets: 15,
        landmark: "above_MRV" as const,
        resolvedLandmarks: VOLUME_LANDMARKS.Quads,
        isTrendOverridden: false,
        volumeTrend: "up" as const,
        frequencyPerWeek: 2,
        hoursSinceLastTrained: 72,
        recoveryHours: 72,
        recoveryReady: true,
      },
    };
    const normal = calculateFatigueInsight(logs, improvingE1RM, false, now, undefined, {
      muscleGroups,
    });
    expect(normal.triggeredBy).toContain("aboveMrv");

    const reentry = calculateFatigueInsight(logs, improvingE1RM, false, now, undefined, {
      muscleGroups,
      isInPostDeloadReentry: true,
    });
    expect(reentry.triggeredBy).not.toContain("aboveMrv");
  });

  it("tracks proactive ISO-week streaks, ignores canceled deloads, respects Monday-morning guard, and applies snooze", () => {
    // 6 consecutive completed Mon-Sun weeks (2 days/week) before target week (Mon May 4)
    const weekLogs: ExerciseLog[] = [];
    for (let w = 1; w <= 6; w++) {
      const monday = new Date(now.getTime() - w * 7 * 86400000);
      weekLogs.push(
        {
          id: `w${w}-d1`,
          exerciseName: "Bench Press",
          loggedAt: monday,
          weight: 80,
          reps: 8,
        },
        {
          id: `w${w}-d2`,
          exerciseName: "Squat",
          loggedAt: new Date(monday.getTime() + 2 * 86400000),
          weight: 100,
          reps: 8,
        },
      );
    }

    // Current week (Wednesday May 6) only has 0 logs -> walks backward from last completed week = 6!
    const dueResult = calculateFatigueInsight(weekLogs, improvingE1RM, false, now, undefined, {
      fitnessLevel: "intermediate",
    });
    expect(dueResult.deloadCheckIn).toEqual({
      accumulatedWeeks: 6,
      thresholdWeeks: 6,
      due: true,
      snoozedUntil: null,
    });

    // Snoozed -> due=false while preserving accumulatedWeeks
    const snoozeIso = new Date(now.getTime() + 5 * 86400000).toISOString();
    const snoozed = calculateFatigueInsight(weekLogs, improvingE1RM, false, now, undefined, {
      fitnessLevel: "intermediate",
      snoozedUntil: snoozeIso,
    });
    expect(snoozed.deloadCheckIn.due).toBe(false);
    expect(snoozed.deloadCheckIn.accumulatedWeeks).toBe(6);

    // Completed deload ending 16 days ago (Mon Apr 20) leaves w=2 and w=1 after it -> 2 active weeks
    const completedReset = calculateFatigueInsight(weekLogs, improvingE1RM, false, now, undefined, {
      deloadHistory: [
        {
          startedAt: new Date(now.getTime() - 23 * 86400000).toISOString(),
          endsAt: new Date(now.getTime() - 16 * 86400000).toISOString(),
          fatigueRiskScore: 3,
          triggeredBy: ["performanceDecline"],
        },
      ],
    });
    expect(completedReset.deloadCheckIn.accumulatedWeeks).toBe(2);
  });

  it("evaluates reactive fatigue for bodyweight-only athletes with zero tonnage", () => {
    const logs = buildMockLogs([12, 12, 12, 12], [0, 0, 0, 0], now, "Pull-Ups");
    const bwE1RM: Record<string, ExerciseE1RM> = {
      "Pull-Ups": {
        e1rm: 12,
        trend: [15, 14, 10, 9],
        trendDates: [
          new Date(now.getTime() - 28 * 86400000),
          new Date(now.getTime() - 18 * 86400000),
          new Date(now.getTime() - 7 * 86400000),
          new Date(now.getTime() - 1 * 86400000),
        ],
        plateau: false,
        unit: "reps",
        rpeOverloadReady: false,
        targetWeightHyp: null,
        targetWeightStr: null,
        swapRecommended: false,
      },
      Dips: {
        e1rm: 15,
        trend: [18, 17, 13, 12],
        trendDates: [
          new Date(now.getTime() - 28 * 86400000),
          new Date(now.getTime() - 18 * 86400000),
          new Date(now.getTime() - 7 * 86400000),
          new Date(now.getTime() - 1 * 86400000),
        ],
        plateau: false,
        unit: "reps",
        rpeOverloadReady: false,
        targetWeightHyp: null,
        targetWeightStr: null,
        swapRecommended: false,
      },
    };

    const result = calculateFatigueInsight(logs, bwE1RM, false, now);
    expect(result.hasSufficientHistory).toBe(true);
    expect(result.triggeredBy).toContain("performanceDecline");
    expect(result.shouldDeload).toBe(true);
    expect(result.loadWindow.tonnage.ratioVsPriorAvg).toBeNull();
  });

  it("resolves deload recommendation precedence via domain helper", () => {
    const reactiveAndProactive = {
      shouldDeload: true,
      deloadCheckIn: { accumulatedWeeks: 6, thresholdWeeks: 6, due: true, snoozedUntil: null },
    };
    const proactiveOnly = {
      shouldDeload: false,
      deloadCheckIn: { accumulatedWeeks: 6, thresholdWeeks: 6, due: true, snoozedUntil: null },
    };

    expect(resolveDeloadRecommendationKind(reactiveAndProactive, true)).toBeNull();
    expect(resolveDeloadRecommendationKind(reactiveAndProactive, false)).toBe("reactive");
    expect(resolveDeloadRecommendationKind(proactiveOnly, false)).toBe("proactive");
    expect(
      resolveDeloadRecommendationKind(
        {
          shouldDeload: false,
          deloadCheckIn: { accumulatedWeeks: 2, thresholdWeeks: 6, due: false, snoozedUntil: null },
        },
        false,
      ),
    ).toBeNull();
  });

  it("maps additive risk scores to qualitative fatigue levels", () => {
    expect(resolveFatigueRiskLevel(0)).toBe("low");
    expect(resolveFatigueRiskLevel(1)).toBe("mild");
    expect(resolveFatigueRiskLevel(2)).toBe("mild");
    expect(resolveFatigueRiskLevel(3)).toBe("elevated");
    expect(resolveFatigueRiskLevel(4)).toBe("elevated");
    expect(resolveFatigueRiskLevel(5)).toBe("high");
    expect(resolveFatigueRiskLevel(8)).toBe("high");
  });
});
