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

  it("projects -10% quantized loads, RPE 6.5, preserves bodyweight/weighted_bodyweight types, and leaves pure cardio/timed untouched", () => {
    const projected = projectDeloadWorkout([
      {
        exerciseName: "Bench Press",
        targetSets: 4,
        targetMetric: "reps",
        targetRepsMin: 6,
        targetRepsMax: 10,
        loadType: "external",
        targetWeightKg: 100,
        targetRpe: 8.5,
      },
      {
        exerciseName: "Dumbbell Lateral Raise",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 12,
        targetRepsMax: 15,
        loadType: "external",
        targetWeightKg: 12,
        targetRpe: 9,
        equipmentType: "dumbbell",
        movementPattern: "isolation",
        isPairedDumbbell: true,
      },
      {
        exerciseName: "Pull-Ups",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 6,
        targetRepsMax: 10,
        loadType: "bodyweight",
      },
      {
        exerciseName: "Dips",
        targetSets: 4,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 12,
        loadType: "weighted_bodyweight",
        targetWeightKg: 20,
      },
      {
        exerciseName: "Planks",
        targetSets: 3,
        targetMetric: "duration",
        targetDurationSeconds: 60,
        movementPattern: "core",
        loadType: "bodyweight",
      },
      {
        exerciseName: "Running",
        targetSets: 1,
        targetMetric: "distance",
        targetDistanceMeters: 5000,
        movementPattern: "cardio",
        loadType: "none",
      },
    ]);

    expect(projected[0]).toMatchObject({
      targetSets: 2,
      loadType: "external",
      targetWeightKg: 90,
      targetRpe: 6.5,
    });
    // 12kg dumbbell pair -> min 2kg step = 16.7% > 15% -> holds 12kg with reduced sets
    expect(projected[1]).toMatchObject({
      targetSets: 2,
      loadType: "external",
      targetWeightKg: 12,
      targetRpe: 6.5,
    });
    expect(projected[2]).toMatchObject({
      targetSets: 2,
      loadType: "bodyweight",
      targetRpe: 6.5,
    });
    expect(projected[2]).not.toHaveProperty("targetWeightKg");
    expect(projected[3]).toMatchObject({
      targetSets: 2,
      loadType: "weighted_bodyweight",
      targetWeightKg: 17.5,
      targetRpe: 6.5,
    });
    // Unweighted isometric core resistance (Planks) gets deload set & RPE reduction
    expect(projected[4]).toEqual({
      exerciseName: "Planks",
      targetSets: 2,
      targetMetric: "duration",
      targetDurationSeconds: 60,
      movementPattern: "core",
      loadType: "bodyweight",
      targetRpe: 6.5,
    });
    expect(projected[5]).toEqual({
      exerciseName: "Running",
      targetSets: 1,
      targetMetric: "distance",
      targetDistanceMeters: 5000,
      movementPattern: "cardio",
      loadType: "none",
    });
  });

  it("quantizes unlogged planned exercises via targetWeightKg fallback even when logs exist for other exercises", () => {
    const projected = projectDeloadWorkout(
      [
        {
          exerciseName: "Dumbbell Bench Press",
          targetSets: 4,
          targetMetric: "reps",
          targetRepsMin: 8,
          targetRepsMax: 8,
          loadType: "external",
          targetWeightKg: 28,
        },
        {
          exerciseName: "Leg Press",
          targetSets: 4,
          targetMetric: "reps",
          targetRepsMin: 10,
          targetRepsMax: 10,
          loadType: "external",
          targetWeightKg: 115,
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
    expect(projected[0]?.targetWeightKg).toBe(24);
    // 115kg leg press -> 5kg heavy compound step (subtractSteppedLoad(115, 0.1, 5) = 105kg vs buggy 102.5kg at 2.5kg step)
    expect(projected[1]?.targetWeightKg).toBe(105);
  });

  it("leaves timed bodyweight stretches untouched and anchors deload load to latest non-deload working logs", () => {
    const projected = projectDeloadWorkout(
      [
        {
          exerciseName: "Hip Flexor Stretch",
          targetSets: 2,
          targetMetric: "duration",
          targetDurationSeconds: 60,
          movementPattern: "mobility_stretch",
          loadType: "none",
        },
        {
          exerciseName: "Schrägbankdrücken Kurzhanteln",
          targetSets: 3,
          targetMetric: "reps",
          targetRepsMin: 6,
          targetRepsMax: 10,
          loadType: "external",
          targetWeightKg: 66,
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
      targetMetric: "duration",
      targetDurationSeconds: 60,
      movementPattern: "mobility_stretch",
      loadType: "none",
    });
    expect(projected[1]).toMatchObject({
      exerciseName: "Schrägbankdrücken Kurzhanteln",
      targetSets: 2,
      loadType: "external",
      targetWeightKg: 58,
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

  it("derives deload load from pre-deload logs when planned external targetWeightKg is omitted, while never backfilling bodyweight or none loads", () => {
    const projected = projectDeloadWorkout(
      [
        {
          exerciseName: "Bench Press",
          targetSets: 3,
          targetMetric: "reps",
          targetRepsMin: 6,
          targetRepsMax: 10,
          loadType: "external",
        },
        {
          exerciseName: "Pull-Ups",
          targetSets: 3,
          targetMetric: "reps",
          targetRepsMin: 8,
          targetRepsMax: 12,
          loadType: "bodyweight",
        },
        {
          exerciseName: "Mobility Flow",
          targetSets: 2,
          targetMetric: "reps",
          targetRepsMin: 10,
          targetRepsMax: 10,
          loadType: "none",
        },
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
            weight: 15,
            rpe: 8,
            loggedAt: new Date("2026-12-10T10:05:00Z"),
          },
          {
            id: "mob-1",
            exerciseName: "Mobility Flow",
            reps: 10,
            weight: 5,
            rpe: 6,
            loggedAt: new Date("2026-12-10T10:10:00Z"),
          },
        ],
      },
    );

    expect(projected[0]).toMatchObject({
      exerciseName: "Bench Press",
      targetSets: 2,
      loadType: "external",
      targetWeightKg: 72.5,
      targetRpe: 6.5,
    });
    expect(projected[1]).toMatchObject({
      exerciseName: "Pull-Ups",
      targetSets: 2,
      loadType: "bodyweight",
      targetRpe: 6.5,
    });
    expect(projected[1]).not.toHaveProperty("targetWeightKg");
    expect(projected[2]).toMatchObject({
      exerciseName: "Mobility Flow",
      targetSets: 1,
      loadType: "none",
      targetRpe: 6.5,
    });
    expect(projected[2]).not.toHaveProperty("targetWeightKg");

    // Active-instance explicitMetadata overrides catalog when backfilling omitted external targetWeightKg
    const instanceOverrideProjected = projectDeloadWorkout(
      [
        {
          exerciseName: "Custom Press",
          targetSets: 3,
          targetMetric: "reps",
          targetRepsMin: 8,
          targetRepsMax: 10,
          loadType: "external",
          equipmentType: "dumbbell",
          isPairedDumbbell: true,
        },
      ],
      {
        logs: [
          {
            id: "cp-1",
            exerciseName: "Custom Press",
            reps: 8,
            weight: 28,
            rpe: 8.5,
            loggedAt: new Date("2026-12-10T10:00:00Z"),
          },
        ],
      },
    );
    // Paired dumbbell >24kg uses 4kg step: 28kg - 10% -> 24kg (not 25.5/25kg barbell/default step)
    expect(instanceOverrideProjected[0]).toMatchObject({ targetWeightKg: 24 });
  });

  it("bypasses the 15% light-load hold for weighted_bodyweight and steps light added weight down to transient bodyweight", () => {
    const projected = projectDeloadWorkout([
      {
        exerciseName: "Weighted Pull-Ups",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 6,
        targetRepsMax: 8,
        loadType: "weighted_bodyweight",
        targetWeightKg: 10,
        equipmentType: "bodyweight",
        movementPattern: "compound_pull",
      },
      {
        exerciseName: "Weighted Dips",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 6,
        targetRepsMax: 8,
        loadType: "weighted_bodyweight",
        targetWeightKg: 2.5,
        equipmentType: "bodyweight",
        movementPattern: "compound_push",
      },
    ]);

    // +10kg with 2.5kg step: 1 step (2.5kg) would be 25% > 15% for external,
    // but weighted_bodyweight bypasses the 15% hold because body mass carries most of the load.
    expect(projected[0]).toMatchObject({
      targetSets: 2,
      loadType: "weighted_bodyweight",
      targetWeightKg: 7.5,
      targetRpe: 6.5,
    });
    // +2.5kg stepped down by 2.5kg hits 0 -> transiently becomes pure bodyweight with no targetWeightKg
    expect(projected[1]).toMatchObject({
      targetSets: 2,
      loadType: "bodyweight",
      targetRpe: 6.5,
    });
    expect(projected[1]).not.toHaveProperty("targetWeightKg");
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
    // Farmer's Carry is a paired-dumbbell carry (4kg step above 24kg): 40kg - 10% -> 36kg (2 × 18kg)
    expect(
      resolveManualDeloadPrefill("Farmer's Carry", { weight: 40, distance: 40 }, preDeloadLogs),
    ).toMatchObject({ weight: 36, distance: 40, rpe: 6.5 });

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

  it("discounts structured external targetWeightKg to match Edge deloadMath", () => {
    const projected = projectDeloadWorkout(
      [
        {
          exerciseName: "Barbell Row",
          targetSets: 3,
          targetMetric: "reps",
          targetRepsMin: 8,
          targetRepsMax: 10,
          loadType: "external",
          targetWeightKg: 80,
          targetRpe: 8.5,
        },
      ],
      {},
    );

    expect(projected[0]).toMatchObject({
      targetSets: 2,
      loadType: "external",
      targetWeightKg: 72.5,
      targetRpe: 6.5,
    });
  });

  it("applies deload set and RPE reductions to unweighted isometric core holds while leaving unloaded mobility_stretch and cardio untouched", () => {
    const projected = projectDeloadWorkout([
      {
        exerciseName: "Plank",
        targetSets: 4,
        targetMetric: "duration",
        targetDurationSeconds: 60,
        loadType: "bodyweight",
        movementPattern: "core",
        targetRpe: 8.5,
      },
      {
        exerciseName: "Hip Flexor Stretch",
        targetSets: 2,
        targetMetric: "duration",
        targetDurationSeconds: 45,
        loadType: "none",
        movementPattern: "mobility_stretch",
      },
      {
        exerciseName: "Zone 2 Run",
        targetSets: 1,
        targetMetric: "distance",
        targetDistanceMeters: 5000,
        loadType: "none",
        movementPattern: "cardio",
      },
    ]);

    expect(projected[0]).toMatchObject({
      exerciseName: "Plank",
      targetSets: 2,
      loadType: "bodyweight",
      targetRpe: 6.5,
    });
    expect(projected[1]).toEqual({
      exerciseName: "Hip Flexor Stretch",
      targetSets: 2,
      targetMetric: "duration",
      targetDurationSeconds: 45,
      loadType: "none",
      movementPattern: "mobility_stretch",
    });
    expect(projected[2]).toEqual({
      exerciseName: "Zone 2 Run",
      targetSets: 1,
      targetMetric: "distance",
      targetDistanceMeters: 5000,
      loadType: "none",
      movementPattern: "cardio",
    });
  });
});
