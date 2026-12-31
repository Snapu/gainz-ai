import { describe, expect, it } from "vitest";
import { extractPriorPrescriptions } from "./priorPrescriptions";
import { TrainingPlan } from "./trainingPlan";
import type { CoachingMessage } from "./types";

function makeCoachMsg(
  timestamp: string,
  recommendedWorkout: Array<{
    exerciseName: string;
    targetSets: number;
    targetMetric?: "reps" | "duration" | "distance";
    targetRepsMin?: number;
    targetRepsMax?: number;
    targetDurationSeconds?: number;
    targetDistanceMeters?: number;
    loadType?: "external" | "bodyweight" | "weighted_bodyweight" | "none";
    targetWeightKg?: number;
    targetRpe?: number;
  }>,
): CoachingMessage {
  return {
    id: `${timestamp}-coach`,
    role: "coach",
    content: JSON.stringify({ coachMessage: "Workout", recommendedWorkout }),
    sessionId: timestamp.slice(0, 10),
    timestamp,
    logsCount: 0,
  };
}

describe("extractPriorPrescriptions", () => {
  it("extracts latest recommendedWorkout target per exercise strictly before beforeSessionId", () => {
    const sessions: Record<string, CoachingMessage[]> = {
      "2026-11-25": [
        makeCoachMsg("2026-11-25T10:00:00Z", [
          {
            exerciseName: "Bankdrücken",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 10,
            loadType: "external",
            targetWeightKg: 75.5,
            targetRpe: 8,
          },
        ]),
      ],
      "2026-11-28": [
        makeCoachMsg("2026-11-28T10:00:00Z", [
          {
            exerciseName: "Bankdrücken",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 10,
            loadType: "external",
            targetWeightKg: 78,
            targetRpe: 8.5,
          },
          {
            exerciseName: "Planks",
            targetSets: 3,
            loadType: "bodyweight",
          },
          {
            exerciseName: "Hip Flexor Stretch",
            targetSets: 2,
            loadType: "none",
          },
        ]),
      ],
      "2026-12-03": [
        makeCoachMsg("2026-12-03T08:00:00Z", [
          {
            exerciseName: "Bankdrücken",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 10,
            loadType: "external",
            targetWeightKg: 80.5,
          },
        ]),
      ],
      "plan-2026-11-20": [
        makeCoachMsg("2026-11-20T08:00:00Z", [
          {
            exerciseName: "Squat",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 5,
            targetRepsMax: 5,
            loadType: "external",
            targetWeightKg: 120,
          },
        ]),
      ],
    };

    const result = extractPriorPrescriptions(sessions, "2026-12-03");

    expect(result.bankdrücken).toEqual({
      targetRepsMin: 6,
      targetRepsMax: 10,
      targetWeightKg: 78,
      targetRpe: 8.5,
    });
    expect(result.planks).toEqual({});
    expect(result["hip flexor stretch"]).toEqual({});
    expect(result.squat).toBeUndefined();
  });

  it("falls back to activePlan exercises when no prior chat prescription exists", () => {
    const plan = TrainingPlan.create("2026-11-20T00:00:00Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Upper",
        focusDescription: "Push/Pull",
        exercises: [
          {
            exerciseName: "Seated Cable Row",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 10,
            loadType: "external",
            targetWeightKg: 70,
            targetRpe: 8.5,
          },
        ],
      },
    ]);

    const result = extractPriorPrescriptions({}, "2026-12-03", plan);
    expect(result["seated cable row"]).toEqual({
      targetRepsMin: 6,
      targetRepsMax: 10,
      targetWeightKg: 70,
      targetRpe: 8.5,
    });
  });

  it("reads numeric targetWeightKg for external and weighted_bodyweight loads while gating by timestamp", () => {
    const sessions: Record<string, CoachingMessage[]> = {
      "2026-11-20": [
        makeCoachMsg("2026-11-20T10:00:00Z", [
          {
            exerciseName: "Seitheben mit Kurzhanteln",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 10,
            targetRepsMax: 12,
            loadType: "external",
            targetWeightKg: 30,
          },
          {
            exerciseName: "Pull-Ups",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 10,
            loadType: "weighted_bodyweight",
            targetWeightKg: 20,
          },
        ]),
      ],
      "2026-12-03": [
        makeCoachMsg("2026-12-03T09:00:00Z", [
          {
            exerciseName: "Bankdrücken",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 10,
            loadType: "external",
            targetWeightKg: 80,
          },
        ]),
        // Same-day post-workout recommendation generated AFTER 10:00 morning session -> must NOT match morning log!
        makeCoachMsg("2026-12-03T15:00:00Z", [
          {
            exerciseName: "Bankdrücken",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 10,
            loadType: "external",
            targetWeightKg: 80.5,
          },
        ]),
      ],
    };

    const result = extractPriorPrescriptions(sessions, "2026-12-03", undefined, {
      bankdrücken: Date.parse("2026-12-03T10:00:00Z"),
      "seitheben mit kurzhanteln": Date.parse("2026-11-20T11:00:00Z"),
      "pull-ups": Date.parse("2026-11-20T11:00:00Z"),
    });

    expect(result["seitheben mit kurzhanteln"]?.targetWeightKg).toBe(30);
    expect(result["pull-ups"]?.targetWeightKg).toBe(20);
    // Morning 09:00 prescription (80kg) matched; afternoon 15:00 prescription (80.5kg) ignored
    expect(result.bankdrücken?.targetWeightKg).toBe(80);
  });

  it("ignores coach prescriptions generated inside active/completed deload excludeRanges", () => {
    const deloadStart = new Date("2026-11-24T08:00:00Z");
    const deloadEnd = new Date("2026-12-01T08:00:00Z");
    const sessions: Record<string, CoachingMessage[]> = {
      "2026-11-21": [
        makeCoachMsg("2026-11-21T10:00:00Z", [
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 10,
            loadType: "external",
            targetWeightKg: 80,
            targetRpe: 8.5,
          },
        ]),
      ],
      "2026-11-27": [
        makeCoachMsg("2026-11-27T10:00:00Z", [
          {
            exerciseName: "Bench Press",
            targetSets: 2,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 10,
            loadType: "external",
            targetWeightKg: 60,
            targetRpe: 6.5,
          },
        ]),
      ],
    };

    const result = extractPriorPrescriptions(
      sessions,
      "2026-12-03",
      undefined,
      { "bench press": Date.parse("2026-11-21T11:00:00Z") },
      [{ start: deloadStart, end: deloadEnd }],
    );

    expect(result["bench press"]).toEqual({
      targetRepsMin: 6,
      targetRepsMax: 10,
      targetWeightKg: 80,
      targetRpe: 8.5,
    });
  });

  it("excludes coach prescriptions timestamped at the exact inclusive deload start boundary", () => {
    const startIso = "2026-11-22T10:00:00.000Z";
    const endIso = "2026-11-29T10:00:00.000Z";
    const sessions: Record<string, CoachingMessage[]> = {
      "2026-11-22": [
        makeCoachMsg(startIso, [
          {
            exerciseName: "Bench Press",
            targetSets: 2,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
            loadType: "external",
            targetWeightKg: 70,
            targetRpe: 6.5,
          },
        ]),
      ],
    };

    const result = extractPriorPrescriptions(sessions, "2026-12-03", undefined, {}, [
      { start: new Date(startIso), end: new Date(endIso) },
    ]);

    expect(result["bench press"]).toBeUndefined();
  });
});
