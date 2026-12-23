import { describe, expect, it } from "vitest";
import {
  computeDeloadTargetSets,
  projectDeloadWorkout,
  resolveDeloadPrefillWeightKg,
  resolveManualDeloadPrefill,
} from "./deloadOverlay";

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

  it("leaves timed bodyweight stretches untouched and anchors deload load to latest non-deload working logs", () => {
    const projected = projectDeloadWorkout(
      [
        {
          exerciseName: "Hip Flexor Stretch",
          targetSets: 2,
          targetDurationSeconds: 60,
          targetWeight: "Bodyweight",
        },
        {
          exerciseName: "Schrägbankdrücken Kurzhanteln",
          targetSets: 3,
          targetReps: "6-10",
          targetWeight: "66kg",
          targetRpe: 8.5,
        },
      ],
      {
        logs: [
          {
            id: "pre-0",
            exerciseName: "Schrägbankdrücken Kurzhanteln",
            reps: 10,
            weight: 62,
            rpe: 8,
            loggedAt: new Date("2026-12-03T10:00:00.000Z"),
          },
          {
            id: "pre-1",
            exerciseName: "Schrägbankdrücken Kurzhanteln",
            reps: 9,
            weight: 64,
            rpe: 8.5,
            loggedAt: new Date("2026-12-10T10:00:00.000Z"),
          },
          {
            id: "deload-1",
            exerciseName: "Schrägbankdrücken Kurzhanteln",
            reps: 10,
            weight: 58,
            rpe: 6.5,
            loggedAt: new Date("2026-12-13T10:00:00.000Z"),
            isDeload: true,
          },
        ],
      },
    );

    expect(projected[0]).toEqual({
      exerciseName: "Hip Flexor Stretch",
      targetSets: 2,
      targetDurationSeconds: 60,
      targetWeight: "Bodyweight",
    });
    expect(projected[1]).toMatchObject({
      exerciseName: "Schrägbankdrücken Kurzhanteln",
      targetSets: 2,
      targetWeight: "58kg",
      targetRpe: 6.5,
    });
  });

  it("resolves deload prefill weight from non-deload logs while ignoring logs marked isDeload", () => {
    const weight = resolveDeloadPrefillWeightKg("Schrägbankdrücken Kurzhanteln", [
      {
        id: "pre-0",
        exerciseName: "Schrägbankdrücken Kurzhanteln",
        reps: 10,
        weight: 62,
        rpe: 8,
        loggedAt: new Date("2026-12-03T10:00:00.000Z"),
      },
      {
        id: "pre-1",
        exerciseName: "Schrägbankdrücken Kurzhanteln",
        reps: 9,
        weight: 64,
        rpe: 8.5,
        loggedAt: new Date("2026-12-10T10:00:00.000Z"),
      },
      {
        id: "deload-1",
        exerciseName: "Schrägbankdrücken Kurzhanteln",
        reps: 10,
        weight: 58,
        rpe: 6.5,
        loggedAt: new Date("2026-12-13T10:00:00.000Z"),
        isDeload: true,
      },
    ]);

    expect(weight).toBe(58);
  });

  it("resolveManualDeloadPrefill preserves pure timed/distance logs without RPE and prefills weighted lifts at RPE 6.5", () => {
    const plank = { duration: 2 };
    expect(resolveManualDeloadPrefill("Plank", plank, [])).toBe(plank);

    const bench = resolveManualDeloadPrefill("Bench Press", { weight: 80, reps: 8, rpe: 9 }, [
      {
        id: "b1",
        exerciseName: "Bench Press",
        weight: 80,
        reps: 8,
        rpe: 9,
        loggedAt: new Date("2026-12-10T10:00:00Z"),
      },
    ]);
    expect(bench).toMatchObject({ weight: 72.5, reps: 8, rpe: 6.5 });
  });

  it("derives deload load from pre-deload logs when planned targetWeight is omitted while preserving bodyweight-only lifts", () => {
    const projected = projectDeloadWorkout(
      [
        { exerciseName: "Bench Press", targetSets: 3, targetReps: "6-10" },
        { exerciseName: "Pull-Ups", targetSets: 3, targetReps: "8-12" },
      ],
      {
        logs: [
          {
            id: "bench-1",
            exerciseName: "Bench Press",
            reps: 8,
            weight: 80,
            rpe: 8.5,
            loggedAt: new Date("2026-12-10T10:00:00Z"),
          },
          {
            id: "pullup-1",
            exerciseName: "Pull-Ups",
            reps: 10,
            weight: 0,
            rpe: 8,
            loggedAt: new Date("2026-12-10T10:05:00Z"),
          },
        ],
      },
    );

    expect(projected[0]).toMatchObject({
      exerciseName: "Bench Press",
      targetSets: 2,
      targetWeight: "72.5kg",
      targetRpe: 6.5,
    });
    expect(projected[1]).toMatchObject({
      exerciseName: "Pull-Ups",
      targetSets: 2,
      targetRpe: 6.5,
    });
    expect(projected[1]).not.toHaveProperty("targetWeight");
  });

  it("resolveManualDeloadPrefill reduces weight by -10% on weighted timed/distance lifts while leaving pure timed lifts untouched", () => {
    const preDeloadLogs = [
      {
        id: "carry-1",
        exerciseName: "Farmer's Carry",
        weight: 40,
        distance: 40,
        rpe: 8.5,
        loggedAt: new Date("2026-12-10T10:00:00Z"),
      },
    ];
    expect(
      resolveManualDeloadPrefill("Farmer's Carry", { weight: 40, distance: 40 }, preDeloadLogs),
    ).toMatchObject({ weight: 35, distance: 40, rpe: 6.5 });

    const plank = { duration: 2 };
    expect(resolveManualDeloadPrefill("Plank", plank, preDeloadLogs)).toBe(plank);

    // Unlogged first-time manual exercises (e.g. cardio/mobility without prior history) do not force RPE 6.5
    expect(resolveManualDeloadPrefill("Running", undefined, [])).toEqual({});

    // Logged bodyweight rep lift still lowers RPE to 6.5
    expect(resolveManualDeloadPrefill("Pull-Ups", { reps: 10, rpe: 8.5 }, preDeloadLogs)).toEqual({
      reps: 10,
      rpe: 6.5,
    });
  });

  it("discounts annotated targetWeight strings like '80kg total' to match Edge deloadMath", () => {
    const projected = projectDeloadWorkout(
      [
        {
          exerciseName: "Barbell Row",
          targetSets: 3,
          targetReps: "8-10",
          targetWeight: "80kg total",
          targetRpe: 8.5,
        },
      ],
      {},
    );

    expect(projected[0]).toMatchObject({
      targetSets: 2,
      targetWeight: "72.5kg",
      targetRpe: 6.5,
    });
  });
});
