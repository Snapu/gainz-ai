import { describe, expect, it } from "vitest";
import { computeDeloadTargetSets, projectDeloadWorkout } from "./deloadOverlay";

describe("deloadOverlay", () => {
  it("computes reduced sets accurately (1-2 -> 1, 3 -> 2, 4 -> 2, 5 -> 3)", () => {
    expect(computeDeloadTargetSets(1)).toBe(1);
    expect(computeDeloadTargetSets(2)).toBe(1);
    expect(computeDeloadTargetSets(3)).toBe(2);
    expect(computeDeloadTargetSets(4)).toBe(2);
    expect(computeDeloadTargetSets(5)).toBe(3);
  });

  it("projects -10% quantized loads, RPE 6.5, preserves BW prefixes, and leaves pure cardio/timed untouched", () => {
    const projected = projectDeloadWorkout([
      {
        exerciseName: "Bench Press",
        targetSets: 4,
        targetReps: "6-10",
        targetWeight: "100kg",
        targetRpe: 8.5,
      },
      {
        exerciseName: "Dumbbell Lateral Raise",
        targetSets: 3,
        targetReps: "12-15",
        targetWeight: "12kg",
        targetRpe: 9,
      },
      {
        exerciseName: "Pull-Ups",
        targetSets: 3,
        targetReps: "6-10",
        targetWeight: "Bodyweight",
      },
      {
        exerciseName: "Dips",
        targetSets: 4,
        targetReps: "8-12",
        targetWeight: "BW + 20kg",
      },
      {
        exerciseName: "Planks",
        targetSets: 3,
        targetDurationSeconds: 60,
      },
      {
        exerciseName: "Running",
        targetSets: 1,
        targetDistanceMeters: 5000,
      },
    ]);

    expect(projected[0]).toMatchObject({
      targetSets: 2,
      targetWeight: "90kg",
      targetRpe: 6.5,
    });
    // 12kg dumbbell pair -> min 2kg step = 16.7% > 15% -> holds 12kg with reduced sets
    expect(projected[1]).toMatchObject({
      targetSets: 2,
      targetWeight: "12kg",
      targetRpe: 6.5,
    });
    expect(projected[2]).toMatchObject({
      targetSets: 2,
      targetWeight: "Bodyweight",
      targetRpe: 6.5,
    });
    expect(projected[3]).toMatchObject({
      targetSets: 2,
      targetWeight: "BW + 17.5kg",
      targetRpe: 6.5,
    });
    expect(projected[4]).toEqual({
      exerciseName: "Planks",
      targetSets: 3,
      targetDurationSeconds: 60,
    });
    expect(projected[5]).toEqual({
      exerciseName: "Running",
      targetSets: 1,
      targetDistanceMeters: 5000,
    });
  });

  it("quantizes unlogged planned exercises via targetWeight fallback even when logs exist for other exercises", () => {
    const projected = projectDeloadWorkout(
      [
        {
          exerciseName: "Dumbbell Bench Press",
          targetSets: 4,
          targetReps: "8",
          targetWeight: "28kg",
        },
        {
          exerciseName: "Leg Press",
          targetSets: 4,
          targetReps: "10",
          targetWeight: "115kg",
        },
      ],
      {
        logs: [
          {
            id: "unrelated-1",
            exerciseName: "Squat",
            reps: 5,
            weight: 100,
            loggedAt: new Date("2026-11-28T10:00:00.000Z"),
          },
        ],
      },
    );

    // 28kg dumbbell press -> 4kg bilateral step (subtractSteppedLoad(28, 0.1, 4) = 24kg vs buggy 26kg at 2kg step)
    expect(projected[0]?.targetWeight).toBe("24kg");
    // 115kg leg press -> 5kg heavy compound step (subtractSteppedLoad(115, 0.1, 5) = 105kg vs buggy 102.5kg at 2.5kg step)
    expect(projected[1]?.targetWeight).toBe("105kg");
  });
});
