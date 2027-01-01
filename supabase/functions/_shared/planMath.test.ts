import { describe, expect, it } from "vitest";
import {
  auditSupersets,
  collectValidSupersetIds,
  computeFocusWeeklyDirectFloor,
  computePlannedWeeklyMuscleSets,
  computePlannedWeeklyMuscleSetsByWeek,
  estimateSessionDurationMinutes,
  hasNumericExternalWeight,
  isCompoundExercise,
  isHeavyAxialCompound,
  isIsolationExercise,
  isStaticStretchExercise,
  isUnilateralExercise,
  splitCanonicalMusclePriorities,
} from "./planMath.ts";

describe("planMath (language-agnostic structured enums)", () => {
  describe("exercise classification from canonical enums across any display language", () => {
    it("classifies compounds vs isolations purely from movementPattern (FR/ES/DE/JA/TR)", () => {
      for (const ex of [
        {
          exerciseName: "Développé couché incliné haltères",
          movementPattern: "compound_push" as const,
        },
        { exerciseName: "Remada curvada com barra", movementPattern: "compound_pull" as const },
        { exerciseName: "フロントスクワット", movementPattern: "compound_squat" as const },
        { exerciseName: "Rumänisches Kreuzheben", movementPattern: "compound_hinge" as const },
      ]) {
        expect(isIsolationExercise(ex)).toBe(false);
        expect(isCompoundExercise(ex)).toBe(true);
      }

      for (const ex of [
        { exerciseName: "Kabel Trizepsdrücken", movementPattern: "isolation" as const },
        { exerciseName: "French Press", movementPattern: "isolation" as const },
        { exerciseName: "Écartés poulie vis-à-vis", movementPattern: "isolation" as const },
        { exerciseName: "サイドレイズ", movementPattern: "isolation" as const },
      ]) {
        expect(isIsolationExercise(ex)).toBe(true);
        expect(isCompoundExercise(ex)).toBe(false);
      }
    });

    it("identifies heavy axial compounds from movementPattern + equipmentType", () => {
      expect(isHeavyAxialCompound({ movementPattern: "compound_squat" })).toBe(true);
      expect(isHeavyAxialCompound({ movementPattern: "compound_hinge" })).toBe(true);
      expect(
        isHeavyAxialCompound({ movementPattern: "compound_pull", equipmentType: "barbell" }),
      ).toBe(true);
      expect(
        isHeavyAxialCompound({ movementPattern: "compound_pull", equipmentType: "cable" }),
      ).toBe(false);
      expect(
        isHeavyAxialCompound({ movementPattern: "compound_push", equipmentType: "dumbbell" }),
      ).toBe(false);
    });

    it("identifies static stretches strictly via movementPattern === 'mobility_stretch' and decouples isometric core resistance", () => {
      expect(isStaticStretchExercise({ movementPattern: "mobility_stretch" })).toBe(true);
      expect(isStaticStretchExercise({})).toBe(false);
      expect(isStaticStretchExercise({ movementPattern: "core" })).toBe(false);
      expect(isStaticStretchExercise({ movementPattern: "isolation" })).toBe(false);
      expect(hasNumericExternalWeight({ loadType: "bodyweight" })).toBe(false);
      expect(hasNumericExternalWeight({ loadType: "none" })).toBe(false);
      expect(hasNumericExternalWeight({ loadType: "external" })).toBe(false);
      expect(hasNumericExternalWeight({ loadType: "external", targetWeightKg: 22.5 })).toBe(true);
      expect(
        hasNumericExternalWeight({ loadType: "weighted_bodyweight", targetWeightKg: 15 }),
      ).toBe(true);
    });

    it("detects unilateral exercises from explicit isUnilateral flag", () => {
      expect(isUnilateralExercise({ isUnilateral: true })).toBe(true);
      expect(isUnilateralExercise({ isUnilateral: false })).toBe(false);
      expect(isUnilateralExercise({})).toBe(false);
    });
  });

  describe("estimateSessionDurationMinutes", () => {
    it("scales unilateral overhead strictly on execution time, never restSeconds", () => {
      const bilateral = estimateSessionDurationMinutes(
        {
          weekNumber: 1,
          exercises: [
            {
              exerciseName: "Sentadilla",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 10,
              restSeconds: 120,
              movementPattern: "compound_squat",
              isUnilateral: false,
            },
          ],
        },
        45,
      );
      const unilateral = estimateSessionDurationMinutes(
        {
          weekNumber: 1,
          exercises: [
            {
              exerciseName: "Fentes bulgares haltères",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 10,
              restSeconds: 120,
              movementPattern: "compound_squat",
              isUnilateral: true,
            },
          ],
        },
        45,
      );
      // 3 sets * (76s - 40s) = 108s (~2 min), NOT doubling 2 * 120s rest (+4 min)
      expect(unilateral - bilateral).toBe(2);
    });

    it("estimates distance cardio exercises via targetDistanceMeters", () => {
      const mins = estimateSessionDurationMinutes(
        {
          weekNumber: 1,
          exercises: [
            {
              exerciseName: "Rameur",
              targetSets: 2,
              targetDistanceMeters: 1000,
              restSeconds: 60,
              movementPattern: "cardio",
            },
          ],
        },
        30,
      );
      // 2m warmup + 2*330s + 60s = 840s = 14m
      expect(mins).toBe(14);

      // Loaded carry paces slower (~0.8 s/m) than unloaded running/rowing (0.33 s/m)
      const unloaded100m = estimateSessionDurationMinutes(
        {
          weekNumber: 1,
          exercises: [
            {
              exerciseName: "Shuttle Run",
              targetSets: 4,
              targetMetric: "distance",
              targetDistanceMeters: 100,
              loadType: "none",
              restSeconds: 90,
              movementPattern: "core",
            },
          ],
        },
        30,
      );
      const carry100m = estimateSessionDurationMinutes(
        {
          weekNumber: 1,
          exercises: [
            {
              exerciseName: "Farmer's Carry",
              targetSets: 4,
              targetMetric: "distance",
              targetDistanceMeters: 100,
              loadType: "external",
              targetWeightKg: 48,
              restSeconds: 90,
              movementPattern: "core",
            },
          ],
        },
        30,
      );
      // 4 sets * (80s - 33s) = 188s (~3 min slower)
      expect(carry100m - unloaded100m).toBe(3);
    });

    it("models APS superset rest overlap faster than straight sets", () => {
      const straight = estimateSessionDurationMinutes(
        {
          weekNumber: 1,
          exercises: [
            {
              exerciseName: "Schrägbankdrücken Kurzhanteln",
              targetSets: 4,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 10,
              restSeconds: 120,
              movementPattern: "compound_push",
            },
            {
              exerciseName: "Klimmzüge",
              targetSets: 4,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 10,
              restSeconds: 120,
              movementPattern: "compound_pull",
            },
          ],
        },
        45,
      );
      const aps = estimateSessionDurationMinutes(
        {
          weekNumber: 1,
          exercises: [
            {
              exerciseName: "Schrägbankdrücken Kurzhanteln",
              targetSets: 4,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 10,
              restSeconds: 75,
              supersetId: "A",
              movementPattern: "compound_push",
            },
            {
              exerciseName: "Klimmzüge",
              targetSets: 4,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 10,
              restSeconds: 75,
              supersetId: "A",
              movementPattern: "compound_pull",
            },
          ],
        },
        45,
      );
      expect(aps).toBeLessThan(straight);
    });
  });

  describe("computePlannedWeeklyMuscleSets", () => {
    it("counts unweighted isometric core holds in planned weekly sets while skipping unloaded cardio/mobility stretches", () => {
      const totals = computePlannedWeeklyMuscleSets(
        [
          {
            weekNumber: 1,
            exercises: [
              {
                exerciseName: "Développé incliné",
                targetSets: 4,
                targetMetric: "reps",
                targetRepsMin: 6,
                targetRepsMax: 10,
                primaryMuscle: "Chest",
                movementPattern: "compound_push",
              },
              {
                exerciseName: "Custom Cable Row",
                targetSets: 3,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 12,
              },
              {
                exerciseName: "Planche",
                targetSets: 2,
                targetMetric: "duration",
                targetDurationSeconds: 60,
                loadType: "bodyweight",
                primaryMuscle: "Abs",
                movementPattern: "core",
              },
              {
                exerciseName: "Étirement psoas",
                targetSets: 2,
                targetMetric: "duration",
                targetDurationSeconds: 45,
                loadType: "none",
                primaryMuscle: "Glutes",
                movementPattern: "mobility_stretch",
              },
              {
                exerciseName: "Jogging",
                targetSets: 1,
                targetMetric: "duration",
                targetDurationSeconds: 1800,
                loadType: "none",
                primaryMuscle: "Quads",
                movementPattern: "cardio",
              },
            ],
          },
        ],
        (name) =>
          name === "Custom Cable Row"
            ? {
                primaryMuscle: "Upper Back",
                secondaryMuscles: [
                  { muscleGroup: "Lats", contribution: 0.5 },
                  { muscleGroup: "Biceps", contribution: 0.5 },
                ],
              }
            : null,
      );

      expect(totals.Chest).toEqual({ directSets: 4, effectiveSets: 4 });
      expect(totals["Upper Back"]).toEqual({ directSets: 3, effectiveSets: 3 });
      expect(totals.Lats).toEqual({ directSets: 0, effectiveSets: 1.5 });
      expect(totals.Abs).toEqual({ directSets: 2, effectiveSets: 2 });
      expect(totals.Glutes).toBeUndefined();
      expect(totals.Quads).toBeUndefined();
    });

    it("falls back to averaged weekly sets when Week 1 sessions are absent", () => {
      const totals = computePlannedWeeklyMuscleSets([
        {
          weekNumber: 2,
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 4,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
              primaryMuscle: "Chest",
            },
          ],
        },
        {
          weekNumber: 3,
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 6,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
              primaryMuscle: "Chest",
            },
          ],
        },
      ]);

      expect(totals.Chest).toEqual({ directSets: 5, effectiveSets: 5 });
    });

    it("averages direct and effective sets across all distinct cycle weeks for alternating splits while staying sparse", () => {
      const sessions = [
        {
          weekNumber: 1,
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 8,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 10,
              primaryMuscle: "Chest",
              secondaryMuscles: [{ muscleGroup: "Triceps", contribution: 0.5 }],
            },
            {
              exerciseName: "Squat",
              targetSets: 4,
              targetMetric: "reps" as const,
              targetRepsMin: 6,
              targetRepsMax: 8,
              primaryMuscle: "Quads",
            },
          ],
        },
        {
          weekNumber: 2,
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 4,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 10,
              primaryMuscle: "Chest",
              secondaryMuscles: [{ muscleGroup: "Triceps", contribution: 0.5 }],
            },
            {
              exerciseName: "Squat",
              targetSets: 8,
              targetMetric: "reps" as const,
              targetRepsMin: 6,
              targetRepsMax: 8,
              primaryMuscle: "Quads",
            },
          ],
        },
      ];

      const totals = computePlannedWeeklyMuscleSets(sessions);
      expect(totals.Chest).toEqual({ directSets: 6, effectiveSets: 6 });
      expect(totals.Quads).toEqual({ directSets: 6, effectiveSets: 6 });
      expect(totals.Triceps).toEqual({ directSets: 0, effectiveSets: 3 });
      expect(totals.Calves).toBeUndefined();

      const byWeek = computePlannedWeeklyMuscleSetsByWeek(sessions);
      expect(byWeek[1]?.Chest).toEqual({ directSets: 8, effectiveSets: 8 });
      expect(byWeek[2]?.Chest).toEqual({ directSets: 4, effectiveSets: 4 });
      expect(byWeek[1]?.Quads).toEqual({ directSets: 4, effectiveSets: 4 });
      expect(byWeek[2]?.Quads).toEqual({ directSets: 8, effectiveSets: 8 });
    });
  });

  describe("auditSupersets & collectValidSupersetIds", () => {
    it("flags orphan k === 1 supersets as hard unsafe pairings", () => {
      const session = {
        weekNumber: 1,
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 10,
            supersetId: "A",
            movementPattern: "compound_push" as const,
          },
        ],
      };

      expect(collectValidSupersetIds(session.exercises).size).toBe(0);
      const result = auditSupersets(session, "home");
      expect(result.hardIssues).toHaveLength(1);
      expect(result.hardIssues[0]?.kind).toBe("superset_unsafe_pairing");
      expect(result.hardIssues[0]?.detail).toContain("orphan");
    });

    it("flags compound tri-sets unless isMetabolicProtocol is set", () => {
      const baseExercises = [
        {
          exerciseName: "Développé couché",
          targetSets: 3,
          supersetId: "A",
          primaryMuscle: "Chest",
          movementPattern: "compound_push" as const,
        },
        {
          exerciseName: "Tractions",
          targetSets: 3,
          supersetId: "A",
          primaryMuscle: "Lats",
          movementPattern: "compound_pull" as const,
        },
        {
          exerciseName: "Élévations latérales",
          targetSets: 3,
          supersetId: "A",
          primaryMuscle: "Side Delts",
          movementPattern: "isolation" as const,
        },
      ];
      expect(
        auditSupersets({ weekNumber: 1, exercises: baseExercises }, "home").hardIssues.some(
          (i) => i.kind === "superset_unsafe_pairing",
        ),
      ).toBe(true);

      const metabolic = baseExercises.map((e) => ({ ...e, isMetabolicProtocol: true }));
      expect(auditSupersets({ weekNumber: 1, exercises: metabolic }, "home").hardIssues).toEqual(
        [],
      );
    });

    it("flags mobility stretches or timed unweighted holds >= 30s paired with compounds in any language", () => {
      const result = auditSupersets(
        {
          weekNumber: 1,
          exercises: [
            {
              exerciseName: "ルーマニアンデッドリフト",
              targetSets: 3,
              supersetId: "A",
              movementPattern: "compound_hinge",
            },
            {
              exerciseName: "90/90 ヒップホールド",
              targetSets: 3,
              targetDurationSeconds: 60,
              supersetId: "A",
              movementPattern: "mobility_stretch",
            },
          ],
        },
        "home",
      );
      expect(result.hardIssues.some((i) => i.kind === "superset_unsafe_pairing")).toBe(true);
    });

    it("flags agonist compound pairs, hinge+pull grip collisions, and heavy axial pairs from structured enums", () => {
      expect(
        auditSupersets({
          weekNumber: 1,
          exercises: [
            {
              exerciseName: "Press inclinado",
              targetSets: 3,
              supersetId: "A",
              primaryMuscle: "Chest",
              movementPattern: "compound_push",
            },
            {
              exerciseName: "Press banca",
              targetSets: 3,
              supersetId: "A",
              primaryMuscle: "Chest",
              movementPattern: "compound_push",
            },
          ],
        }).hardIssues,
      ).toHaveLength(1);

      expect(
        auditSupersets({
          weekNumber: 1,
          exercises: [
            {
              exerciseName: "Peso muerto rumano",
              targetSets: 3,
              supersetId: "A",
              movementPattern: "compound_hinge",
            },
            {
              exerciseName: "Dominadas",
              targetSets: 3,
              supersetId: "A",
              movementPattern: "compound_pull",
            },
          ],
        }).hardIssues,
      ).toHaveLength(1);

      expect(
        auditSupersets({
          weekNumber: 1,
          exercises: [
            {
              exerciseName: "Frontkniebeugen",
              targetSets: 3,
              supersetId: "A",
              movementPattern: "compound_squat",
              equipmentType: "barbell",
            },
            {
              exerciseName: "Langhantelrudern",
              targetSets: 3,
              supersetId: "A",
              movementPattern: "compound_pull",
              equipmentType: "barbell",
            },
          ],
        }).hardIssues,
      ).toHaveLength(1);
    });

    it("flags cross-station gym logistics via equipmentType for 'gym' and 'both', but allows it at 'home'", () => {
      const session = {
        weekNumber: 1,
        exercises: [
          {
            exerciseName: "Développé couché barre",
            targetSets: 3,
            supersetId: "A",
            movementPattern: "compound_push" as const,
            equipmentType: "barbell" as const,
          },
          {
            exerciseName: "Tirage horizontal poulie",
            targetSets: 3,
            supersetId: "A",
            movementPattern: "compound_pull" as const,
            equipmentType: "cable" as const,
          },
        ],
      };

      expect(auditSupersets(session, "home").softIssues).toEqual([]);
      expect(auditSupersets(session, "gym").softIssues).toHaveLength(1);
      expect(auditSupersets(session, "both").softIssues).toHaveLength(1);

      const cableMachinePair = {
        weekNumber: 1,
        exercises: [
          {
            exerciseName: "Cable Row",
            targetSets: 3,
            supersetId: "B",
            movementPattern: "compound_pull" as const,
            equipmentType: "cable" as const,
          },
          {
            exerciseName: "Chest Press Machine",
            targetSets: 3,
            supersetId: "B",
            movementPattern: "compound_push" as const,
            equipmentType: "machine" as const,
          },
        ],
      };
      expect(auditSupersets(cableMachinePair, "home").softIssues).toEqual([]);
      expect(auditSupersets(cableMachinePair, "gym").softIssues).toHaveLength(1);
      expect(auditSupersets(cableMachinePair, "both").softIssues).toHaveLength(1);

      // Same fixed station (cable + cable) is conflict-free in a commercial gym
      const sameCableStation = {
        weekNumber: 1,
        exercises: [
          {
            exerciseName: "Cable Triceps Pushdown",
            targetSets: 3,
            supersetId: "C",
            movementPattern: "isolation" as const,
            equipmentType: "cable" as const,
          },
          {
            exerciseName: "Cable Biceps Curl",
            targetSets: 3,
            supersetId: "C",
            movementPattern: "isolation" as const,
            equipmentType: "cable" as const,
          },
        ],
      };
      expect(auditSupersets(sameCableStation, "gym").softIssues).toEqual([]);
    });
  });

  describe("splitCanonicalMusclePriorities & computeFocusWeeklyDirectFloor", () => {
    it("splits canonical priorities and ignores unknown keys", () => {
      expect(
        splitCanonicalMusclePriorities({
          Chest: "focus",
          quads: "maintain",
          UnknownMuscle: "focus",
        }),
      ).toEqual({ focus: ["Chest"], maintain: ["Quads"] });
    });

    it("scales focus direct floors gracefully under tight 2x30m budgets", () => {
      expect(computeFocusWeeklyDirectFloor("Chest", 3, 45, 3)).toBe(10);
      expect(computeFocusWeeklyDirectFloor("Chest", 2, 30, 3)).toBeLessThan(10);
      expect(computeFocusWeeklyDirectFloor("Chest", 2, 30, 3)).toBeGreaterThanOrEqual(4);
    });

    it("excludes machine and bodyweight stations from heavy axial compound pairing bans", () => {
      const legPressAndBack = {
        weekNumber: 1,
        exercises: [
          {
            exerciseName: "Leg Press",
            targetSets: 3,
            supersetId: "A",
            movementPattern: "compound_squat" as const,
            equipmentType: "machine" as const,
          },
          {
            exerciseName: "Barbell Row",
            targetSets: 3,
            supersetId: "A",
            movementPattern: "compound_pull" as const,
            equipmentType: "barbell" as const,
          },
        ],
      };
      // Machine Leg Press is NOT a spinal-loading axial compound
      expect(auditSupersets(legPressAndBack, "home").hardIssues).toEqual([]);
    });
  });
});
