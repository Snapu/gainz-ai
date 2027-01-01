import { describe, expect, it } from "vitest";
import { buildPlannedMuscleVolumeMap } from "./plannedMuscleVolume";
import { TrainingPlan } from "./trainingPlan";

describe("buildPlannedMuscleVolumeMap (PlannedWeeklyVolume)", () => {
  it("populates all 12 canonical muscle groups, computes direct/indirect/effective sets, classifies static landmarks with personal overrides, and confirms maintain corridor", () => {
    const plan = TrainingPlan.create("2026-12-01T00:00:00.000Z", 1, [
      {
        weekNumber: 1,
        sessionLabel: "Unit A — Brust & Rücken",
        focusDescription: "Kompakter 45-Min-Plan",
        sessionFocus: "upper",
        exercises: [
          {
            exerciseName: "Schrägbankdrücken Kurzhanteln",
            targetSets: 6,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
            secondaryMuscles: [
              { muscleGroup: "Triceps", contribution: 0.5 },
              { muscleGroup: "Front Delts", contribution: 0.25 },
            ],
            movementPattern: "compound_push",
            equipmentType: "dumbbell",
            loadType: "external",
            targetWeightKg: 64,
          },
          {
            exerciseName: "Klimmzüge",
            targetSets: 6,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 10,
            primaryMuscle: "Lats",
            secondaryMuscles: [{ muscleGroup: "Biceps", contribution: 0.5 }],
            movementPattern: "compound_pull",
            equipmentType: "bodyweight",
            loadType: "bodyweight",
          },
          {
            exerciseName: "Rudern Kabel",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 12,
            primaryMuscle: "Upper Back",
            secondaryMuscles: [{ muscleGroup: "Lats", contribution: 0.5 }],
            movementPattern: "compound_pull",
            equipmentType: "cable",
            loadType: "external",
            targetWeightKg: 50,
          },
          {
            exerciseName: "Beinpresse",
            targetSets: 2,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 12,
            primaryMuscle: "Quads",
            movementPattern: "compound_squat",
            equipmentType: "machine",
            loadType: "external",
            targetWeightKg: 140,
          },
          {
            exerciseName: "Plank",
            targetSets: 2,
            targetMetric: "duration",
            targetDurationSeconds: 60,
            primaryMuscle: "Abs",
            movementPattern: "core",
            equipmentType: "bodyweight",
            loadType: "bodyweight",
          },
          {
            exerciseName: "Dehnen Hüfte",
            targetSets: 2,
            targetMetric: "duration",
            targetDurationSeconds: 45,
            primaryMuscle: "Glutes",
            movementPattern: "mobility_stretch",
            equipmentType: "bodyweight",
            loadType: "none",
          },
        ],
      },
    ]);

    const result = buildPlannedMuscleVolumeMap({
      plan,
      isDeloadOverlay: false,
      musclePriorities: { Chest: "focus", Quads: "maintain" },
      personalMetrics: {
        Chest: { personalMAV: 22, personalMRV: 26, lastUpdated: "2026-12-01T00:00:00.000Z" },
      },
      now: new Date("2026-12-10T00:00:00.000Z"),
    });

    // All 12 canonical muscle groups present
    expect(Object.keys(result.muscles)).toHaveLength(12);
    expect(result.totalWeeklyDirectSets).toBe(19);
    expect(result.hasVaryingWeeks).toBe(false);
    expect(result.isDeloadOverlay).toBe(false);

    // Lats: 6 direct + 1.5 indirect = 7.5 eff (MV=4, MEV=8 -> below_MEV, exact 0.1 rounding)
    expect(result.muscles.Lats.directSets).toBe(6);
    expect(result.muscles.Lats.indirectSets).toBe(1.5);
    expect(result.muscles.Lats.effectiveSets).toBe(7.5);
    expect(result.muscles.Lats.landmark).toBe("below_MEV");
    expect(result.muscles.Lats.tone).toBe("below_MEV");
    expect(result.muscles.Lats.contributors.exercises).toEqual([
      {
        exerciseName: "Klimmzüge",
        sets: 6,
        role: "primary",
        contribution: 1,
        effectiveSets: 6,
        targetMetric: "reps",
      },
      {
        exerciseName: "Rudern Kabel",
        sets: 3,
        role: "secondary",
        contribution: 0.5,
        effectiveSets: 1.5,
        targetMetric: "reps",
      },
    ]);

    // Chest: focus priority + personalMAV/MRV applied
    expect(result.muscles.Chest.priority).toBe("focus");
    expect(result.muscles.Chest.resolvedLandmarks.mavHigh).toBe(22);
    expect(result.muscles.Chest.resolvedLandmarks.mrv).toBe(26);

    // Quads: maintain priority with 2 sets (< MV=3, >= 2) -> positively confirmed maintain_met
    expect(result.muscles.Quads.priority).toBe("maintain");
    expect(result.muscles.Quads.effectiveSets).toBe(2);
    expect(result.muscles.Quads.tone).toBe("maintain_met");

    // Front Delts: 0 direct + 1.5 indirect (< MV=2) -> low (not unplanned)
    expect(result.muscles["Front Delts"].directSets).toBe(0);
    expect(result.muscles["Front Delts"].indirectSets).toBe(1.5);
    expect(result.muscles["Front Delts"].tone).toBe("low");

    // Glutes: only mobility_stretch -> excluded -> 0 sets -> unplanned
    expect(result.muscles.Glutes.effectiveSets).toBe(0);
    expect(result.muscles.Glutes.tone).toBe("unplanned");
    expect(result.muscles.Glutes.contributors.exercises).toEqual([]);

    // Isometric core hold retains duration metadata
    expect(result.muscles.Abs.contributors.exercises[0]).toMatchObject({
      exerciseName: "Plank",
      sets: 2,
      targetMetric: "duration",
      targetDurationSeconds: 60,
    });
  });

  it("averages alternating 2-week splits, exposes week span and per-week contributors, and filters indirect frequency below 1.0 eff sets", () => {
    const plan = TrainingPlan.create("2026-12-01T00:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Upper A",
        focusDescription: "Push/Pull",
        sessionFocus: "upper",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 4,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
            secondaryMuscles: [
              { muscleGroup: "Triceps", contribution: 0.5 }, // 2.0 eff -> counts as indirect session
              { muscleGroup: "Front Delts", contribution: 0.2 }, // 0.8 eff -> below 1.0 threshold!
            ],
            movementPattern: "compound_push",
          },
          {
            exerciseName: "Tricep Pushdown",
            targetSets: 2,
            targetMetric: "reps",
            targetRepsMin: 10,
            targetRepsMax: 12,
            primaryMuscle: "Triceps",
            movementPattern: "isolation",
          },
        ],
      },
      {
        weekNumber: 1,
        sessionLabel: "Upper B",
        focusDescription: "Incline",
        sessionFocus: "upper",
        exercises: [
          {
            exerciseName: "Incline Press",
            targetSets: 4,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
            secondaryMuscles: [
              { muscleGroup: "Triceps", contribution: 0.5 }, // 2.0 eff -> indirect-only session!
            ],
            movementPattern: "compound_push",
          },
        ],
      },
      {
        weekNumber: 2,
        sessionLabel: "Upper A (W2)",
        focusDescription: "Push/Pull",
        sessionFocus: "upper",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 4,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
            secondaryMuscles: [
              { muscleGroup: "Triceps", contribution: 0.5 }, // 2.0 eff -> indirect-only session!
              { muscleGroup: "Front Delts", contribution: 0.2 }, // 0.8 eff -> below 1.0 threshold!
            ],
            movementPattern: "compound_push",
          },
        ],
      },
    ]);

    const result = buildPlannedMuscleVolumeMap({ plan, isDeloadOverlay: false });

    // Chest: W1 = 8, W2 = 4 -> avg 6.0, weekSpan 4..8, frequency = (2 + 1) / 2 = 1.5
    expect(result.muscles.Chest.effectiveSets).toBe(6);
    expect(result.muscles.Chest.weekSpan).toEqual({
      minEffectiveSets: 4,
      maxEffectiveSets: 8,
      byWeek: [
        { weekNumber: 1, effectiveSets: 8 },
        { weekNumber: 2, effectiveSets: 4 },
      ],
    });
    expect(result.muscles.Chest.frequency).toEqual({
      directPerWeek: 1.5,
      indirectOnlyPerWeek: 0,
      totalPerWeek: 1.5,
    });
    expect(result.muscles.Chest.contributors.isIdenticalAcrossWeeks).toBe(false);
    expect(result.muscles.Chest.contributors.byWeek).toHaveLength(2);
    expect(result.hasVaryingWeeks).toBe(true);

    // Triceps: W1 has 1 direct session (Upper A, direct+secondary deduplicated to 1 direct) + 1 indirect-only (Upper B, 2.0 eff >= 1.0);
    // W2 has 1 indirect-only session (Upper A W2, 2.0 eff >= 1.0)
    // => directPerWeek = 0.5, indirectOnlyPerWeek = 1, totalPerWeek = 1.5
    expect(result.muscles.Triceps.frequency).toEqual({
      directPerWeek: 0.5,
      indirectOnlyPerWeek: 1,
      totalPerWeek: 1.5,
    });

    // Front Delts: 0.8 eff in Upper A (W1) and 0.8 eff in Upper A (W2) -> each < 1.0 threshold -> 0 indirect frequency
    expect(result.muscles["Front Delts"].effectiveSets).toBe(0.8);
    expect(result.muscles["Front Delts"].frequency).toEqual({
      directPerWeek: 0,
      indirectOnlyPerWeek: 0,
      totalPerWeek: 0,
    });
  });

  it("projects all plan sessions uniformly via projectDeloadWorkout during DeloadOverlay and provides base comparison", () => {
    const plan = TrainingPlan.create("2026-12-01T00:00:00.000Z", 1, [
      {
        weekNumber: 1,
        sessionLabel: "Upper A",
        focusDescription: "Push",
        sessionFocus: "upper",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 4,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
            secondaryMuscles: [{ muscleGroup: "Triceps", contribution: 0.5 }],
            movementPattern: "compound_push",
            equipmentType: "barbell",
            loadType: "external",
            targetWeightKg: 80,
          },
        ],
      },
      {
        weekNumber: 1,
        sessionLabel: "Upper B",
        focusDescription: "Push 2",
        sessionFocus: "upper",
        exercises: [
          {
            exerciseName: "Incline Press",
            targetSets: 4,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
            secondaryMuscles: [{ muscleGroup: "Triceps", contribution: 0.5 }],
            movementPattern: "compound_push",
            equipmentType: "dumbbell",
            loadType: "external",
            targetWeightKg: 60,
          },
        ],
      },
    ]);

    const result = buildPlannedMuscleVolumeMap({ plan, isDeloadOverlay: true });

    // Base Chest = 4 + 4 = 8; uniform deload projects BOTH sessions 4 -> 2 sets => 4 sets (-50%)
    expect(result.isDeloadOverlay).toBe(true);
    expect(result.totalWeeklyDirectSets).toBe(4);
    expect(result.muscles.Chest.effectiveSets).toBe(4);
    expect(result.muscles.Chest.tone).toBe("deload");
    expect(result.muscles.Chest.deloadComparison).toEqual({
      baseEffectiveSets: 8,
      baseDirectSets: 8,
      reductionPct: -50,
      targetRpe: 6.5,
    });
    expect(result.muscles.Triceps.effectiveSets).toBe(2);
    expect(result.muscles.Triceps.tone).toBe("deload");
    expect(result.muscles.Triceps.deloadComparison).toEqual({
      baseEffectiveSets: 4,
      baseDirectSets: 0,
      reductionPct: -50,
      targetRpe: 6.5,
    });
    // Untrained 0-set muscle stays neutral "unplanned" with no fake deload badge/RPE comparison
    expect(result.muscles.Calves.tone).toBe("unplanned");
    expect(result.muscles.Calves.deloadComparison).toBeNull();
  });

  it("aligns landmark classification with integer bar targets during personal decay and distinguishes duration progression across weeks", () => {
    const plan = TrainingPlan.create("2026-12-01T00:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Push W1",
        focusDescription: "Volume",
        sessionFocus: "upper",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 20,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Plank",
            targetSets: 2,
            targetMetric: "duration",
            targetDurationSeconds: 45,
            primaryMuscle: "Abs",
            movementPattern: "core",
          },
        ],
      },
      {
        weekNumber: 2,
        sessionLabel: "Push W2",
        focusDescription: "Volume",
        sessionFocus: "upper",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 19,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Plank",
            targetSets: 2,
            targetMetric: "duration",
            targetDurationSeconds: 60,
            primaryMuscle: "Abs",
            movementPattern: "core",
          },
        ],
      },
    ]);

    // 135 days since lastUpdated -> 50% decay of personalMAV 22 toward base 18 (raw mavHigh = 20.0),
    // use 144 days -> 40% freshness -> raw mavHigh = 18 + 4 * 0.4 = 19.6 -> rounds to 20 (matching bar)
    const result = buildPlannedMuscleVolumeMap({
      plan,
      isDeloadOverlay: false,
      personalMetrics: {
        Chest: { personalMAV: 22, personalMRV: 26, lastUpdated: "2026-07-20T00:00:00.000Z" },
      },
      now: new Date("2026-12-11T00:00:00.000Z"),
    });

    // Chest effectiveSets = 19.5 < rounded mavHigh (20) -> at_MAV (matches rounded bar, no orange drift)
    expect(result.muscles.Chest.effectiveSets).toBe(19.5);
    expect(result.muscles.Chest.resolvedLandmarks.mavHigh).toBe(20);
    expect(result.muscles.Chest.tone).toBe("at_MAV");

    // Abs differs only in targetDurationSeconds (45s vs 60s) -> must NOT deduplicate as identical
    expect(result.muscles.Abs.contributors.isIdenticalAcrossWeeks).toBe(false);
    expect(result.muscles.Abs.contributors.byWeek).toHaveLength(2);
  });
});
