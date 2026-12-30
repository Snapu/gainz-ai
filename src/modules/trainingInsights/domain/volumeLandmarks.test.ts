import { describe, expect, it } from "vitest";
import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import {
  createMuscleActivationResolver,
  getMuscleActivation,
  type MuscleActivation,
} from "./exerciseMuscleMap";
import {
  calculateMuscleGroupInsights,
  calculateWeeklyVolume,
  classifyLandmark,
  classifyStaticLandmark,
  getIsoWeekStart,
  isRecovered,
  resolveVolumeLandmarks,
  VOLUME_LANDMARKS,
} from "./volumeLandmarks";

describe("Volume Landmarks", () => {
  describe("classifyLandmark", () => {
    it("classifies below_MEV", () => {
      // For Chest, MEV is 8. MEV / 2 is 4. So 5 is between MEV/2 and MEV.
      expect(classifyLandmark(5, "Chest")).toBe("below_MEV");
    });
    it("classifies detraining", () => {
      expect(classifyLandmark(3, "Chest")).toBe("detraining");
    });
    it("classifies at_MEV", () => {
      expect(classifyLandmark(8, "Chest")).toBe("at_MEV");
      expect(classifyLandmark(10, "Chest")).toBe("at_MEV");
    });
    it("classifies at_MAV", () => {
      expect(classifyLandmark(15, "Chest")).toBe("at_MAV");
    });
    it("classifies approaching_MRV", () => {
      expect(classifyLandmark(20, "Chest")).toBe("approaching_MRV");
    });
    it("classifies above_MRV", () => {
      expect(classifyLandmark(25, "Chest")).toBe("above_MRV");
    });
    it("uses muscle-specific thresholds", () => {
      expect(classifyLandmark(4, "Biceps")).toBe("at_MEV");
      expect(classifyLandmark(4, "Chest")).toBe("below_MEV");
    });

    describe("Empirical Overrides", () => {
      it("forces at_MAV when improving regardless of high volume", () => {
        expect(classifyLandmark(30, "Chest", "improving")).toBe("at_MAV");
      });
      it("forces at_MEV when improving but below table MEV", () => {
        expect(classifyLandmark(5, "Chest", "improving")).toBe("at_MEV"); // Chest MEV = 8
      });
      it("forces above_MRV when dropping and volume is >= mavHigh, keeping moderate volume at_MAV", () => {
        expect(classifyLandmark(12, "Chest", "dropping")).toBe("at_MAV"); // Chest mavLow = 12, mavHigh = 18
        expect(classifyLandmark(18, "Chest", "dropping")).toBe("above_MRV");
      });
      it("forces below_MEV when dropping and volume is low (detraining)", () => {
        expect(classifyLandmark(10, "Chest", "dropping")).toBe("below_MEV"); // Chest mavLow = 12
      });
      it("forces approaching_MRV when plateauing at high volume", () => {
        expect(classifyLandmark(18, "Chest", "plateau")).toBe("approaching_MRV"); // Chest mavHigh = 18
      });
      it("forces below_MEV when plateauing at low volume", () => {
        expect(classifyLandmark(10, "Chest", "plateau")).toBe("below_MEV"); // Chest mavLow = 12
      });
    });
  });

  describe("isRecovered", () => {
    it("returns true when never trained (null hours)", () => {
      expect(isRecovered(null, 48)).toBe(true);
    });
    it("returns false within recovery window", () => {
      expect(isRecovered(24, 48)).toBe(false); // Chest (48)
      expect(isRecovered(24, 48)).toBe(false); // Lats (48)
      expect(isRecovered(48, 72)).toBe(false); // Glutes (72)
    });
    it("returns true after recovery threshold", () => {
      expect(isRecovered(48, 48)).toBe(true);
      expect(isRecovered(50, 48)).toBe(true);
      expect(isRecovered(72, 72)).toBe(true);
    });
    it("uses recovery hours threshold correctly", () => {
      expect(isRecovered(36, 24)).toBe(true);
      expect(isRecovered(36, 48)).toBe(false);
    });
  });

  describe("getIsoWeekStart", () => {
    it("returns Monday 00:00 for a Wednesday", () => {
      const wednesday = new Date("2024-01-10T15:30:00");
      const start = getIsoWeekStart(wednesday);
      expect(start.getFullYear()).toBe(2024);
      expect(start.getMonth()).toBe(0);
      expect(start.getDate()).toBe(8); // Monday Jan 8
      expect(start.getHours()).toBe(0);
      expect(start.getMinutes()).toBe(0);
    });

    it("returns same day 00:00 for a Monday", () => {
      const monday = new Date("2024-01-08T08:00:00");
      const start = getIsoWeekStart(monday);
      expect(start.getDate()).toBe(8);
      expect(start.getHours()).toBe(0);
    });

    it("returns previous Monday for a Sunday", () => {
      const sunday = new Date("2024-01-14T23:59:59");
      const start = getIsoWeekStart(sunday);
      expect(start.getDate()).toBe(8);
      expect(start.getHours()).toBe(0);
    });
  });

  describe("calculateWeeklyVolume", () => {
    // We use a Sunday night as baseDate so that logs from 1-6 days ago fall into the SAME ISO week.
    const baseDate = new Date("2024-01-14T23:00:00");

    function createLog(exerciseName: string, daysAgo: number, weight = 100, reps = 5): ExerciseLog {
      return {
        id: crypto.randomUUID(),
        exerciseName,
        loggedAt: new Date(baseDate.getTime() - daysAgo * 86400000),
        weight,
        reps,
      };
    }

    it("calculates primary muscle volume (isoWeekSets)", () => {
      const logs = [createLog("Bench Press", 2), createLog("Bench Press", 1)];
      const volumes = calculateWeeklyVolume(logs, baseDate);
      const chestVolume = volumes.find((v) => v.muscleGroup === "Chest");
      expect(chestVolume?.isoWeekSets).toBe(2);
      expect(chestVolume?.isoWeekDirectSets).toBe(2);
    });

    it("credits secondary muscles fractionally (isoWeekSets)", () => {
      const logs = [createLog("Bench Press", 2)];
      const volumes = calculateWeeklyVolume(logs, baseDate);
      const tricepsVolume = volumes.find((v) => v.muscleGroup === "Triceps");
      const shouldersVolume = volumes.find((v) => v.muscleGroup === "Front Delts");

      expect(tricepsVolume?.isoWeekSets).toBe(0.5);
      expect(tricepsVolume?.isoWeekDirectSets).toBe(0);
      expect(shouldersVolume?.isoWeekSets).toBe(0.3);
      expect(shouldersVolume?.isoWeekDirectSets).toBe(0);
    });

    it("combines direct and indirect volume for the same muscle (isoWeekSets)", () => {
      const logs = [
        createLog("Bench Press", 2), // Triceps +0.5 secondary
        createLog("Tricep Extension", 1), // Triceps +1 direct
      ];
      const volumes = calculateWeeklyVolume(logs, baseDate);
      const tricepsVolume = volumes.find((v) => v.muscleGroup === "Triceps");

      expect(tricepsVolume?.isoWeekSets).toBe(1.5);
      expect(tricepsVolume?.isoWeekDirectSets).toBe(1);
    });

    it("counts training frequency by distinct days in trailing 7d", () => {
      const logs = [createLog("Pull-Ups", 2), createLog("Pull-Ups", 2), createLog("Pull-Ups", 1)];
      const volumes = calculateWeeklyVolume(logs, baseDate);
      const backVolume = volumes.find((v) => v.muscleGroup === "Lats");
      const bicepsVolume = volumes.find((v) => v.muscleGroup === "Biceps");

      expect(backVolume?.frequencyPerWeek).toBe(2);
      expect(bicepsVolume?.frequencyPerWeek).toBe(2);
    });

    it("EWMA sets does not jump drastically at 7 day boundary", () => {
      const logs = [createLog("Squat", 6), createLog("Squat", 8)];
      const volumes = calculateWeeklyVolume(logs, baseDate);
      const quadsVolume = volumes.find((v) => v.muscleGroup === "Quads");

      // Raw 7 day window would exclude day 8 entirely.
      // With EWMA, both days contribute smoothed values.
      // Day 8: 1 set -> EWMA becomes something > 0
      // Day 6: 1 set -> EWMA increases again
      expect(quadsVolume?.sets).toBeGreaterThan(0);
      expect(quadsVolume?.sets).toBeLessThan(2);
    });

    it("isoWeekSets excludes logs before current ISO week", () => {
      // 8 days ago is the previous Saturday, which is before the current ISO week (started Monday)
      const logs = [createLog("Bench Press", 8), createLog("Bench Press", 1)];
      const volumes = calculateWeeklyVolume(logs, baseDate);
      const chestVolume = volumes.find((v) => v.muscleGroup === "Chest");
      // Only the 1-day-ago log is in the current ISO week
      expect(chestVolume?.isoWeekSets).toBe(1);
    });

    it("accepts exact override map matches", () => {
      const logs = [createLog("My Custom Push", 1)];
      const volumes = calculateWeeklyVolume(logs, baseDate, {
        "My Custom Push": {
          primaryMuscle: "Chest",
          secondaryMuscles: [{ muscleGroup: "Triceps", contribution: 0.5 }],
        },
      });

      const chestVolume = volumes.find((v) => v.muscleGroup === "Chest");
      const tricepsVolume = volumes.find((v) => v.muscleGroup === "Triceps");

      expect(chestVolume?.isoWeekSets).toBe(1);
      expect(tricepsVolume?.isoWeekSets).toBe(0.5);
    });

    it("tracks hours since last trained", () => {
      const logs = [createLog("Pull-Ups", 2)];
      const volumes = calculateWeeklyVolume(logs, baseDate);
      const backVolume = volumes.find((v) => v.muscleGroup === "Lats");

      expect(backVolume?.hoursSinceLastTrained).toBeCloseTo(48, 1);
    });

    it("tracks most recent training date", () => {
      const logs = [createLog("Squat", 5), createLog("Squat", 2)];
      const volumes = calculateWeeklyVolume(logs, baseDate);
      const quadsVolume = volumes.find((v) => v.muscleGroup === "Quads");

      expect(quadsVolume?.hoursSinceLastTrained).toBeCloseTo(48, 1);
    });

    it("returns empty array for empty logs", () => {
      expect(calculateWeeklyVolume([], baseDate)).toEqual([]);
    });

    it("enforces exact 29-day cutoff and same-day post-targetDate boundaries", () => {
      const exactCutoff = new Date(baseDate);
      exactCutoff.setDate(exactCutoff.getDate() - 28);
      exactCutoff.setHours(0, 0, 0, 0);

      const justBeforeCutoff = new Date(exactCutoff.getTime() - 1);

      const included = calculateWeeklyVolume(
        [{ id: "in", exerciseName: "Bench Press", loggedAt: exactCutoff, weight: 100, reps: 5 }],
        baseDate,
      );
      expect(included.find((v) => v.muscleGroup === "Chest")?.sets).toBeGreaterThan(0);

      const excluded = calculateWeeklyVolume(
        [
          {
            id: "out",
            exerciseName: "Bench Press",
            loggedAt: justBeforeCutoff,
            weight: 100,
            reps: 5,
          },
        ],
        baseDate,
      );
      expect(excluded).toEqual([]);

      const middayTarget = new Date("2024-01-14T12:00:00");
      const laterSameDay = new Date("2024-01-14T18:00:00");
      const nextDayStart = new Date("2024-01-15T00:00:00.000");

      const sameDayAfterTarget = calculateWeeklyVolume(
        [
          {
            id: "same-day-late",
            exerciseName: "Bench Press",
            loggedAt: laterSameDay,
            weight: 100,
            reps: 5,
          },
        ],
        middayTarget,
      );
      const chest = sameDayAfterTarget.find((v) => v.muscleGroup === "Chest");
      expect(chest?.sets).toBeGreaterThan(0);
      expect(chest?.isoWeekSets).toBe(0);
      expect(chest?.frequencyPerWeek).toBe(0);

      expect(
        calculateWeeklyVolume(
          [
            {
              id: "next-day",
              exerciseName: "Bench Press",
              loggedAt: nextDayStart,
              weight: 100,
              reps: 5,
            },
          ],
          middayTarget,
        ),
      ).toEqual([]);
    });

    it("ignores multi-year out-of-window and future logs regardless of log ordering", () => {
      const log20d = createLog("Bench Press", 20);
      const log14d = createLog("Squat", 14);
      const log2d = createLog("Bench Press", 2);
      const sameDayEarlier: ExerciseLog = {
        id: "day-1-10am",
        exerciseName: "Bench Press",
        loggedAt: new Date("2024-01-13T10:00:00"),
        weight: 100,
        reps: 5,
      };
      const sameDayLater: ExerciseLog = {
        id: "day-1-6pm",
        exerciseName: "Bench Press",
        loggedAt: new Date("2024-01-13T18:00:00"),
        weight: 100,
        reps: 5,
      };
      const log1d = createLog("Pull-Ups", 1);
      const log0d = createLog("Tricep Extension", 0);

      // Chronological order (earlier same-day log before later same-day log)
      const inWindowOnly: ExerciseLog[] = [
        log20d,
        log14d,
        log2d,
        sameDayEarlier,
        sameDayLater,
        log1d,
        log0d,
      ];

      // Shuffled/reversed in-window order (later 18:00 log BEFORE earlier 10:00 log)
      const multiYearAndFuture: ExerciseLog[] = [
        {
          id: "old-2021",
          exerciseName: "Bench Press",
          loggedAt: new Date("2021-03-10T10:00:00"),
          weight: 80,
          reps: 8,
        },
        log0d,
        sameDayLater,
        {
          id: "old-2022",
          exerciseName: "Squat",
          loggedAt: new Date("2022-09-01T18:00:00"),
          weight: 120,
          reps: 5,
        },
        log1d,
        {
          id: "future-2d",
          exerciseName: "Pull-Ups",
          loggedAt: new Date(baseDate.getTime() + 2 * 86400000),
          weight: 0,
          reps: 10,
        },
        sameDayEarlier,
        log14d,
        {
          id: "old-2023",
          exerciseName: "Deadlift",
          loggedAt: new Date("2023-11-20T12:00:00"),
          weight: 160,
          reps: 5,
        },
        log2d,
        {
          id: "future-30d",
          exerciseName: "Bench Press",
          loggedAt: new Date(baseDate.getTime() + 30 * 86400000),
          weight: 105,
          reps: 5,
        },
        log20d,
      ];

      const shuffledVolumes = calculateWeeklyVolume(multiYearAndFuture, baseDate);
      expect(shuffledVolumes).toEqual(calculateWeeklyVolume(inWindowOnly, baseDate));
      // baseDate is 2024-01-14T23:00:00 -> 29h after sameDayLater (2024-01-13T18:00:00)
      expect(shuffledVolumes.find((v) => v.muscleGroup === "Chest")?.hoursSinceLastTrained).toBe(
        29,
      );
    });

    it("resolves case/whitespace-insensitive default and override names safely", () => {
      const overrideMap: Record<string, MuscleActivation> = {
        "cable crossover": {
          primaryMuscle: "Chest",
          secondaryMuscles: [{ muscleGroup: "Front Delts", contribution: 0.25 }],
        },
        "Custom Cable Fly": {
          primaryMuscle: "Chest",
          secondaryMuscles: [{ muscleGroup: "Front Delts", contribution: 0.2 }],
        },
      };

      const logs = [
        createLog("  bench   press ", 1),
        createLog("Cable Crossover", 2), // hits lowercase override key via normalized fast path
        createLog("custom cable fly", 3), // hits mixed-case override fallback
      ];
      const volumes = calculateWeeklyVolume(logs, baseDate, overrideMap);

      const chest = volumes.find((v) => v.muscleGroup === "Chest");
      const frontDelts = volumes.find((v) => v.muscleGroup === "Front Delts");
      expect(chest?.isoWeekSets).toBe(3);
      expect(chest?.isoWeekDirectSets).toBe(3);
      expect(frontDelts?.isoWeekSets).toBeCloseTo(0.75, 5);
      expect(getMuscleActivation("Cable Crossover", overrideMap)?.primaryMuscle).toBe("Chest");
      expect(getMuscleActivation("custom cable fly", overrideMap)?.primaryMuscle).toBe("Chest");
    });

    it("falls through to defaults when override has undefined value and ignores prototype keys or unknown exercises", () => {
      const sparseOverride = {
        "bench press": undefined as unknown as MuscleActivation,
        "Bench Press": undefined as unknown as MuscleActivation,
      };
      const resolver = createMuscleActivationResolver(sparseOverride);

      expect(getMuscleActivation("Bench Press", sparseOverride)?.primaryMuscle).toBe("Chest");
      expect(getMuscleActivation("bench press", sparseOverride)?.primaryMuscle).toBe("Chest");
      expect(resolver("Bench Press")?.primaryMuscle).toBe("Chest");

      const fallbackVolumes = calculateWeeklyVolume(
        [createLog("Bench Press", 1)],
        baseDate,
        sparseOverride,
      );
      expect(fallbackVolumes.find((v) => v.muscleGroup === "Chest")?.isoWeekSets).toBe(1);

      expect(getMuscleActivation("toString")).toBeNull();
      expect(getMuscleActivation("constructor", sparseOverride)).toBeNull();
      expect(resolver("toString")).toBeNull();
      expect(resolver("constructor")).toBeNull();

      expect(
        calculateWeeklyVolume(
          [createLog("toString", 1), createLog("constructor", 1)],
          baseDate,
          sparseOverride,
        ),
      ).toEqual([]);

      expect(
        calculateWeeklyVolume([createLog("Unmapped Exercise XYZ", 1)], baseDate, sparseOverride),
      ).toEqual([]);
    });
  });

  describe("calculateMuscleGroupInsights", () => {
    const baseDate = new Date("2024-01-14T23:00:00"); // Sunday

    function createLog(exerciseName: string, daysAgo: number): ExerciseLog {
      return {
        id: crypto.randomUUID(),
        exerciseName,
        loggedAt: new Date(baseDate.getTime() - daysAgo * 86400000),
        weight: 100,
        reps: 5,
      };
    }

    it("returns empty object for no logs", () => {
      const insights = calculateMuscleGroupInsights([], baseDate);
      expect(Object.keys(insights)).toHaveLength(0);
    });

    it("calculates landmark for each muscle", () => {
      const logs = [createLog("Bench Press", 1)];
      const insights = calculateMuscleGroupInsights(logs, baseDate);
      // Because EWMA will smooth a single set, it will be well below MEV/2
      expect(insights.Chest?.landmark).toBe("detraining");
    });

    it("keeps direct and effective sets separate", () => {
      const logs = [createLog("Pull-Ups", 1), createLog("Pull-Ups", 1)];
      const insights = calculateMuscleGroupInsights(logs, baseDate);
      expect(insights.Lats?.isoWeekSets).toBe(2);
      expect(insights.Lats?.isoWeekDirectSets).toBe(2);
      expect(insights.Biceps?.isoWeekSets).toBe(1);
      expect(insights.Biceps?.isoWeekDirectSets).toBe(0);
    });

    it("determines recovery status adaptively based on volume", () => {
      // 8 sets = MEV for Chest = 1.0 ratio = 48h recovery required
      const heavyLogs = Array(8)
        .fill(null)
        .map(() => createLog("Bench Press", 1)); // 8 sets, 24h ago
      const insights = calculateMuscleGroupInsights(heavyLogs, baseDate);
      expect(insights.Chest?.recoveryReady).toBe(false); // requires 48h, only 24h passed

      // 1 set = 1/8 ratio = 6h recovery required
      const lightLogs = [createLog("Bench Press", 1)]; // 1 set, 24h ago
      const lightInsights = calculateMuscleGroupInsights(lightLogs, baseDate);
      expect(lightInsights.Chest?.recoveryReady).toBe(true); // requires 6h, 24h passed
    });

    it("rounds sets to 1 decimal", () => {
      const logs = [createLog("Bench Press", 1)];
      const insights = calculateMuscleGroupInsights(logs, baseDate);
      expect(Number.isInteger(insights.Chest!.sets * 10)).toBe(true);
    });

    it("applies personal MAV/MRV overrides with asymmetry, reference clamping, and 90-180d staleness decay", () => {
      const defaultLandmarks = resolveVolumeLandmarks("Chest");
      expect(defaultLandmarks.mrv).toBe(22);

      // Low personalMAV (e.g. polluted Sheet value 6 on Quads or 14 on Chest) NEVER shrinks mavHigh below base.
      expect(resolveVolumeLandmarks("Quads", { personalMAV: 6 })).toEqual(VOLUME_LANDMARKS.Quads);
      expect(resolveVolumeLandmarks("Chest", { personalMAV: 14 })).toEqual(VOLUME_LANDMARKS.Chest);

      // High personalMAV expands mavHigh monotonically (including values between mrv - 2 and mrv),
      // clamped at +30% above base.mavHigh (Chest: 18 * 1.3 = 23).
      expect(resolveVolumeLandmarks("Quads", { personalMAV: 19 })).toEqual({
        mv: 3,
        mev: 6,
        mavLow: 12,
        mavHigh: 19,
        mrv: 21,
      });
      const raisedMAV = resolveVolumeLandmarks("Chest", { personalMAV: 40 });
      expect(raisedMAV).toEqual({ mv: 4, mev: 8, mavLow: 12, mavHigh: 23, mrv: 25 });
      expect(classifyLandmark(22, "Chest", undefined, { personalMAV: 40 })).toBe("at_MAV");

      // Lower personalMRV is clamped at max(mavLow + 2, round(mrv * 0.75)) = 17 for Chest, preserving a 2-set gap.
      const loweredMRV = resolveVolumeLandmarks("Chest", { personalMRV: 15 });
      expect(loweredMRV).toEqual({ mv: 4, mev: 8, mavLow: 12, mavHigh: 15, mrv: 17 });
      expect(classifyLandmark(17, "Chest", undefined, { personalMRV: 15 })).toBe("above_MRV");
      expect(classifyLandmark(14, "Chest", undefined, { personalMRV: 15 })).toBe("at_MAV");

      // Corrupt personalMRV below base.mavLow is ignored completely.
      expect(resolveVolumeLandmarks("Quads", { personalMRV: 6 })).toEqual(VOLUME_LANDMARKS.Quads);

      // Staleness decay: full weight <= 90d, 50% at 135d, full fallback to base >= 180d,
      // future timestamps are ignored (no retroactive override), and Invalid Date never yields NaN.
      const refDate = new Date("2026-07-01T12:00:00Z");
      const fresh90 = new Date(refDate.getTime() - 90 * 86_400_000).toISOString();
      const mid135 = new Date(refDate.getTime() - 135 * 86_400_000).toISOString();
      const expired180 = new Date(refDate.getTime() - 180 * 86_400_000).toISOString();
      const futureDay = new Date(refDate.getTime() + 86_400_000).toISOString();

      expect(
        resolveVolumeLandmarks("Quads", { personalMRV: 15, lastUpdated: fresh90 }, refDate),
      ).toEqual({ mv: 3, mev: 6, mavLow: 12, mavHigh: 13, mrv: 15 });
      expect(
        resolveVolumeLandmarks("Quads", { personalMRV: 15, lastUpdated: mid135 }, refDate),
      ).toEqual({ mv: 3, mev: 6, mavLow: 12, mavHigh: 15.5, mrv: 17.5 });
      expect(
        resolveVolumeLandmarks("Quads", { personalMRV: 15, lastUpdated: expired180 }, refDate),
      ).toEqual(VOLUME_LANDMARKS.Quads);
      expect(
        resolveVolumeLandmarks("Quads", { personalMRV: 15, lastUpdated: futureDay }, refDate),
      ).toEqual(VOLUME_LANDMARKS.Quads);
      expect(
        resolveVolumeLandmarks(
          "Quads",
          { personalMRV: 15, lastUpdated: fresh90 },
          new Date("invalid"),
        ),
      ).toEqual({ mv: 3, mev: 6, mavLow: 12, mavHigh: 13, mrv: 15 });

      const logs = Array(13)
        .fill(null)
        .map(() => createLog("Bench Press", 1));
      const withoutOverride = calculateMuscleGroupInsights(logs, baseDate);
      const withPersonalMRV = calculateMuscleGroupInsights(logs, baseDate, undefined, undefined, {
        Chest: { personalMRV: 17 },
      });

      expect(withoutOverride.Chest?.landmark).toBe("at_MAV");
      expect(withPersonalMRV.Chest?.landmark).toBe("above_MRV");
      expect(withPersonalMRV.Chest?.resolvedLandmarks).toEqual({
        mv: 4,
        mev: 8,
        mavLow: 12,
        mavHigh: 15,
        mrv: 17,
      });
      expect(withPersonalMRV.Chest?.isTrendOverridden).toBe(false);
    });

    it("classifies static landmarks and flags e1RM trend overrides on MuscleGroupInsight", () => {
      expect(classifyStaticLandmark(0, VOLUME_LANDMARKS.Quads)).toBe("detraining");
      expect(classifyStaticLandmark(4, VOLUME_LANDMARKS.Quads)).toBe("below_MEV");
      expect(classifyStaticLandmark(6, VOLUME_LANDMARKS.Quads)).toBe("at_MEV");
      expect(classifyStaticLandmark(12, VOLUME_LANDMARKS.Quads)).toBe("at_MAV");
      expect(classifyStaticLandmark(18, VOLUME_LANDMARKS.Quads)).toBe("approaching_MRV");
      expect(classifyStaticLandmark(20, VOLUME_LANDMARKS.Quads)).toBe("above_MRV");

      // ~10.5 EWMA sets for Chest is statically at_MEV (mev=8, mavLow=12),
      // but an improving e1RM trend overrides it to at_MAV.
      const logs = Array(8)
        .fill(null)
        .map(() => createLog("Bench Press", 1));
      const improvingE1RM = {
        "Bench Press": {
          e1rm: 110,
          trend: [100, 110],
          trendDates: [baseDate, baseDate],
          plateau: false,
          rpeOverloadReady: false,
          unit: "kg" as const,
          targetWeightHyp: null,
          targetWeightStr: null,
          swapRecommended: false,
        },
      };

      const insights = calculateMuscleGroupInsights(logs, baseDate, undefined, improvingE1RM);
      expect(insights.Chest?.landmark).toBe("at_MAV");
      expect(insights.Chest?.isTrendOverridden).toBe(true);
      expect(insights.Chest?.resolvedLandmarks).toEqual(VOLUME_LANDMARKS.Chest);
    });

    it("requires 2-session >=4% e1RM drop for dropping and isolates EWMA excludeRanges from isoWeek/frequency/recovery", () => {
      const target = new Date("2026-05-10T18:00:00Z"); // Sunday
      const deloadStart = new Date("2026-05-01T09:00:00Z");
      const deloadEnd = new Date("2026-05-08T09:00:00Z");

      // Heavy pre-deload sets (Chest = 15 sets/wk across 3 days) + synthetic log ignored
      const logs: ExerciseLog[] = [
        {
          id: "synth",
          exerciseName: "Bench Press",
          loggedAt: new Date("2026-05-09T10:00:00Z"),
          weight: 100,
          reps: 8,
          synthetic: true,
        },
        ...Array.from({ length: 36 }, (_, i) => ({
          id: `pre-${i}`,
          exerciseName: "Bench Press",
          loggedAt: new Date(deloadStart.getTime() - (1 + (i % 18)) * 86_400_000),
          weight: 100,
          reps: 8,
        })),
        // Post-deload same-day session AFTER range.end on 2026-05-08
        {
          id: "post-end-day",
          exerciseName: "Bench Press",
          loggedAt: new Date("2026-05-08T18:00:00Z"),
          weight: 100,
          reps: 8,
        },
      ];

      // Single 4% drop should NOT mark trendStatus as dropping (needs 2 consecutive sessions)
      const singleDropE1RM = {
        "Bench Press": {
          e1rm: 114,
          trend: [120, 120, 120, 114],
          trendDates: [target, target, target, target],
          plateau: false,
          rpeOverloadReady: false,
          unit: "kg" as const,
          targetWeightHyp: null,
          targetWeightStr: null,
          swapRecommended: false,
        },
      };

      const insights = calculateMuscleGroupInsights(
        logs,
        target,
        undefined,
        singleDropE1RM,
        undefined,
        [{ start: deloadStart, end: deloadEnd }],
      );

      expect(insights.Chest?.trendStatus).toBe("stable");
      // Synthetic ignored + only real post-deload session counts for ISO week (Mon May 4 -> Sun May 10)
      expect(insights.Chest?.isoWeekSets).toBe(1);
      expect(insights.Chest?.frequencyPerWeek).toBe(1);
      // EWMA imputed sets remain preserved near pre-deload chronic volume (> 1)
      expect(insights.Chest?.sets).toBeGreaterThan(2);
    });

    it("enforces 2 <= mv <= 4 and mv <= mev <= mavLow <= mavHigh <= mrv across all muscles and satisfies Front Delts MEV via pressing without phantom 60h recovery", () => {
      for (const [, lm] of Object.entries(VOLUME_LANDMARKS)) {
        expect(lm.mv).toBeGreaterThanOrEqual(2);
        expect(lm.mv).toBeLessThanOrEqual(4);
        expect(lm.mv).toBeLessThanOrEqual(lm.mev);
        expect(lm.mev).toBeLessThanOrEqual(lm.mavLow);
        expect(lm.mavLow).toBeLessThanOrEqual(lm.mavHigh);
        expect(lm.mavHigh).toBeLessThanOrEqual(lm.mrv);
      }

      // Front Delts effective calibration: 0 sets = detraining, 2 = below_MEV (maintenance), 4 = at_MEV
      expect(classifyStaticLandmark(0, VOLUME_LANDMARKS["Front Delts"])).toBe("detraining");
      expect(classifyStaticLandmark(2, VOLUME_LANDMARKS["Front Delts"])).toBe("below_MEV");
      expect(classifyStaticLandmark(4, VOLUME_LANDMARKS["Front Delts"])).toBe("at_MEV");

      // 12 weekly horizontal + incline pressing sets (3x/wk on days 0, 2, 4) with 0 direct Front Delts sets
      // satisfy Front Delts effective MEV (4) automatically via secondary activation.
      const pressingLogs: ExerciseLog[] = [];
      for (let week = 0; week < 4; week++) {
        for (const dayOffset of [0, 2, 4]) {
          for (let s = 0; s < 2; s++) {
            pressingLogs.push(createLog("Incline Dumbbell Press", week * 7 + dayOffset));
            pressingLogs.push(createLog("Bench Press", week * 7 + dayOffset));
          }
        }
      }
      const pressingInsights = calculateMuscleGroupInsights(pressingLogs, baseDate);
      expect(pressingInsights["Front Delts"]?.isoWeekDirectSets).toBe(0);
      expect(pressingInsights["Front Delts"]?.isoWeekSets).toBeGreaterThanOrEqual(4);
      expect(pressingInsights["Front Delts"]?.landmark).toBe("at_MEV");

      // A single bench press set 24h ago must NOT produce 60h phantom Front Delts recovery
      const oneBenchSet = [createLog("Bench Press", 1)];
      const insights = calculateMuscleGroupInsights(oneBenchSet, baseDate);
      expect(insights["Front Delts"]?.recoveryHours).toBeLessThan(10);
      expect(insights["Front Delts"]?.recoveryReady).toBe(true);
    });
  });
});
