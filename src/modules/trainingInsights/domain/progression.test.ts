import { describe, expect, it } from "vitest";
import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import {
  computeProgressionPrescription,
  computeWeightedTimedOrDistanceProgression,
  isWeightedExerciseLog,
  resolveLatestWorkingLoadFromLogs,
} from "./progression";

function makeLog(
  exerciseName: string,
  isoDate: string,
  weight: number,
  reps: number,
  rpe?: number,
): ExerciseLog {
  return {
    id: crypto.randomUUID(),
    exerciseName,
    loggedAt: new Date(isoDate),
    weight,
    reps,
    rpe,
  };
}

describe("computeProgressionPrescription", () => {
  it("normalizes single-sided and reversed numeric rep bounds from PriorPrescriptionTarget", () => {
    const logs = [
      makeLog("Bench Press", "2026-11-28T10:00:00Z", 80, 10, 8),
      makeLog("Bench Press", "2026-11-28T10:03:00Z", 80, 10, 8.5),
    ];

    const singleSided = computeProgressionPrescription({
      exerciseName: "Bench Press",
      category: "upper-compound",
      logs,
      priorPrescription: { targetRepsMin: 10, targetWeightKg: 80 },
    });
    expect(singleSided?.targetRepMin).toBe(10);
    expect(singleSided?.targetRepMax).toBe(10);
    expect(singleSided?.adherence.prescribedRepsMin).toBe(10);
    expect(singleSided?.adherence.prescribedRepsMax).toBe(10);

    const reversed = computeProgressionPrescription({
      exerciseName: "Bench Press",
      category: "upper-compound",
      logs,
      priorPrescription: { targetRepsMin: 12, targetRepsMax: 8, targetWeightKg: 80 },
    });
    expect(reversed?.targetRepMin).toBe(8);
    expect(reversed?.targetRepMax).toBe(12);
    expect(reversed?.adherence.prescribedRepsMin).toBe(8);
    expect(reversed?.adherence.prescribedRepsMax).toBe(12);
  });

  it("forbids weight increase on 6-5-5 @ 78kg in 6-10 range (screenshot regression)", () => {
    const logs = [
      makeLog("Bankdrücken", "2026-11-28T10:00:00Z", 78, 6, 8.5),
      makeLog("Bankdrücken", "2026-11-28T10:03:00Z", 78, 5, 9),
      makeLog("Bankdrücken", "2026-11-28T10:06:00Z", 78, 5, 9.5),
    ];

    const prescription = computeProgressionPrescription({
      exerciseName: "Bankdrücken",
      category: "upper-compound",
      logs,
      primaryGoal: "build_muscle",
      priorPrescription: {
        targetRepsMin: 6,
        targetRepsMax: 10,
        targetWeightKg: 78,
        targetRpe: 8.5,
      },
    });

    expect(prescription).not.toBeNull();
    expect(prescription?.action).toBe("hold");
    expect(prescription?.reasonCode).toBe("floor_breach_hold");
    expect(prescription?.prescribedWeightKg).toBe(78);
    expect(prescription?.allowWeightIncrease).toBe(false);
    expect(prescription?.lastWeightKg).toBe(78);
    expect(prescription?.lastReps).toEqual([6, 5, 5]);
    expect(prescription?.adherence.status).toBe("missed_floor");
  });

  it("reduces load on severe floor breach (6-4-4 @ 78kg in 6-10 range)", () => {
    const logs = [
      makeLog("Bankdrücken", "2026-11-21T10:00:00Z", 75.5, 8, 8),
      makeLog("Bankdrücken", "2026-11-28T10:00:00Z", 78, 6, 9),
      makeLog("Bankdrücken", "2026-11-28T10:03:00Z", 78, 4, 9.5),
      makeLog("Bankdrücken", "2026-11-28T10:06:00Z", 78, 4, 10),
    ];

    const prescription = computeProgressionPrescription({
      exerciseName: "Bankdrücken",
      category: "upper-compound",
      logs,
      priorPrescription: {
        targetRepsMin: 6,
        targetRepsMax: 10,
        targetWeightKg: 78,
        targetRpe: 8.5,
      },
    });

    expect(prescription?.action).toBe("reduce_load");
    expect(prescription?.reasonCode).toBe("floor_breach_reduce");
    // 5% of 78 = 3.9 -> nearest 2.5kg step is 5kg -> 78 - 5 = 73kg
    expect(prescription?.prescribedWeightKg).toBe(73);
    expect(prescription?.allowWeightIncrease).toBe(false);
  });

  it("earns load jump when all sets hit rep ceiling within RPE cap (10-10-10 @ 78kg @ RPE 8.5)", () => {
    const logs = [
      makeLog("Bankdrücken", "2026-11-21T10:00:00Z", 75.5, 10, 8),
      makeLog("Bankdrücken", "2026-11-28T10:00:00Z", 78, 10, 8),
      makeLog("Bankdrücken", "2026-11-28T10:03:00Z", 78, 10, 8.5),
      makeLog("Bankdrücken", "2026-11-28T10:06:00Z", 78, 10, 8.5),
    ];

    const prescription = computeProgressionPrescription({
      exerciseName: "Bankdrücken",
      category: "upper-compound",
      logs,
      priorPrescription: {
        targetRepsMin: 6,
        targetRepsMax: 10,
        targetWeightKg: 78,
        targetRpe: 8.5,
      },
    });

    expect(prescription?.action).toBe("increase_load");
    expect(prescription?.reasonCode).toBe("all_sets_at_ceiling");
    expect(prescription?.prescribedWeightKg).toBe(80.5);
    expect(prescription?.allowWeightIncrease).toBe(true);
    expect(prescription?.adherence.status).toBe("exceeded");
  });

  it("holds load when rep ceiling is hit at excessive RPE (RPE 10 vs target 8.5)", () => {
    const logs = [
      makeLog("Bankdrücken", "2026-11-28T10:00:00Z", 78, 10, 9),
      makeLog("Bankdrücken", "2026-11-28T10:03:00Z", 78, 10, 9.5),
      makeLog("Bankdrücken", "2026-11-28T10:06:00Z", 78, 10, 10),
    ];

    const prescription = computeProgressionPrescription({
      exerciseName: "Bankdrücken",
      category: "upper-compound",
      logs,
      priorPrescription: {
        targetRepsMin: 6,
        targetRepsMax: 10,
        targetWeightKg: 78,
        targetRpe: 8.5,
      },
    });

    expect(prescription?.action).toBe("hold");
    expect(prescription?.reasonCode).toBe("rpe_too_high_for_jump");
    expect(prescription?.prescribedWeightKg).toBe(78);
    expect(prescription?.allowWeightIncrease).toBe(false);
  });

  it("treats missing RPE as neutral and allows load progression at ceiling", () => {
    const logs = [
      makeLog("Bankdrücken", "2026-11-21T10:00:00Z", 75.5, 10),
      makeLog("Bankdrücken", "2026-11-28T10:00:00Z", 78, 10),
      makeLog("Bankdrücken", "2026-11-28T10:03:00Z", 78, 10),
      makeLog("Bankdrücken", "2026-11-28T10:06:00Z", 78, 10),
    ];

    const prescription = computeProgressionPrescription({
      exerciseName: "Bankdrücken",
      category: "upper-compound",
      logs,
      priorPrescription: {
        targetRepsMin: 6,
        targetRepsMax: 10,
        targetWeightKg: 78,
      },
    });

    expect(prescription?.action).toBe("increase_load");
    expect(prescription?.prescribedWeightKg).toBe(80.5);
  });

  it("quantizes dumbbell lateral raises by >= 4kg total (>24kg) instead of 1.25kg", () => {
    const logs = [
      makeLog("Seitheben mit Kurzhanteln", "2026-11-28T10:00:00Z", 30, 12, 8),
      makeLog("Seitheben mit Kurzhanteln", "2026-11-28T10:02:00Z", 30, 12, 8.5),
      makeLog("Seitheben mit Kurzhanteln", "2026-11-28T10:04:00Z", 30, 12, 8.5),
    ];

    const prescription = computeProgressionPrescription({
      exerciseName: "Seitheben mit Kurzhanteln",
      category: "isolation",
      logs,
      priorPrescription: {
        targetRepsMin: 10,
        targetRepsMax: 12,
        targetWeightKg: 30,
        targetRpe: 8.5,
      },
    });

    expect(prescription?.action).toBe("increase_load");
    expect(prescription?.stepKg).toBe(4);
    expect(prescription?.prescribedWeightKg).toBe(34);
  });

  it("uses 1kg observed step on pin-loaded cable/machine history", () => {
    const logs = [
      makeLog("Seated Cable Row", "2026-11-14T10:00:00Z", 68, 10, 8),
      makeLog("Seated Cable Row", "2026-11-21T10:00:00Z", 69, 10, 8),
      makeLog("Seated Cable Row", "2026-11-28T10:00:00Z", 70, 10, 8),
      makeLog("Seated Cable Row", "2026-11-28T10:03:00Z", 70, 10, 8.5),
    ];

    const prescription = computeProgressionPrescription({
      exerciseName: "Seated Cable Row",
      category: "upper-compound",
      logs,
      priorPrescription: {
        targetRepsMin: 6,
        targetRepsMax: 10,
        targetWeightKg: 70,
        targetRpe: 8.5,
      },
    });

    expect(prescription?.stepKg).toBe(1);
    expect(prescription?.prescribedWeightKg).toBe(71);
  });

  it("flags weight_adjusted adherence when athlete lowered weight from prior prescription", () => {
    const logs = [
      makeLog("Bankdrücken", "2026-11-28T10:00:00Z", 75, 8, 8.5),
      makeLog("Bankdrücken", "2026-11-28T10:03:00Z", 75, 8, 8.5),
      makeLog("Bankdrücken", "2026-11-28T10:06:00Z", 75, 8, 9),
    ];

    const prescription = computeProgressionPrescription({
      exerciseName: "Bankdrücken",
      category: "upper-compound",
      logs,
      priorPrescription: {
        targetRepsMin: 6,
        targetRepsMax: 10,
        targetWeightKg: 80,
        targetRpe: 8.5,
      },
    });

    expect(prescription?.adherence.status).toBe("weight_adjusted");
    expect(prescription?.action).toBe("push_reps");
    expect(prescription?.prescribedWeightKg).toBe(75);
  });

  it("filters out warmup sets (<60% of max weight) and today's in-progress logs", () => {
    const boundaryMs = Date.parse("2026-12-03T08:00:00Z");
    const logs = [
      makeLog("Bankdrücken", "2026-11-28T10:00:00Z", 40, 10, 5), // warmup
      makeLog("Bankdrücken", "2026-11-28T10:03:00Z", 78, 8, 8),
      makeLog("Bankdrücken", "2026-11-28T10:06:00Z", 78, 8, 8.5),
      makeLog("Bankdrücken", "2026-12-03T08:15:00Z", 80.5, 4, 10), // today's session -> excluded
    ];

    const prescription = computeProgressionPrescription({
      exerciseName: "Bankdrücken",
      category: "upper-compound",
      logs,
      sessionStartBoundaryMs: boundaryMs,
    });

    expect(prescription?.lastWeightKg).toBe(78);
    expect(prescription?.lastReps).toEqual([8, 8]);
    expect(prescription?.action).toBe("push_reps");
  });

  it("evaluates adherence against prior targetRpe (8.5 -> exceeded) while outputting deload targetRpe 6.5", () => {
    const logs = [
      makeLog("Bankdrücken", "2026-11-28T10:00:00Z", 78, 10, 8.5),
      makeLog("Bankdrücken", "2026-11-28T10:03:00Z", 78, 10, 8.5),
    ];

    const prescription = computeProgressionPrescription({
      exerciseName: "Bankdrücken",
      category: "upper-compound",
      logs,
      deloadActive: true,
      priorPrescription: {
        targetRepsMin: 6,
        targetRepsMax: 10,
        targetWeightKg: 78,
        targetRpe: 8.5,
      },
    });

    expect(prescription?.action).toBe("deload");
    expect(prescription?.targetRpe).toBe(6.5);
    expect(prescription?.adherence.status).toBe("exceeded");
  });

  it("keeps cross-midnight sessions together, excludes warmups from stepKg, and anchors to top working set", () => {
    const logs = [
      makeLog("Squat", "2026-11-21T23:45:00Z", 60, 10, 5), // warmup (< 60% of 120)
      makeLog("Squat", "2026-11-21T23:55:00Z", 115, 5, 8),
      makeLog("Squat", "2026-11-28T23:50:00Z", 80, 5, 5), // heavy feeder (>= 60% of 120)
      makeLog("Squat", "2026-11-28T23:54:00Z", 80, 5, 5), // second feeder
      makeLog("Squat", "2026-11-28T23:58:00Z", 120, 5, 8.5),
      makeLog("Squat", "2026-11-29T00:04:00Z", 120, 5, 8.5), // after midnight -> same session!
      makeLog("Squat", "2026-11-29T00:09:00Z", 95, 8, 7), // back-off set
    ];

    const prescription = computeProgressionPrescription({
      exerciseName: "Squat",
      category: "lower-compound",
      logs,
      priorPrescription: {
        targetRepsMin: 5,
        targetRepsMax: 5,
        targetWeightKg: 120,
        targetRpe: 8.5,
      },
    });

    expect(prescription?.lastWeightKg).toBe(120); // never overridden by 2 feeder sets at 80kg
    expect(prescription?.lastReps).toEqual([5, 5]);
    expect(prescription?.stepKg).toBe(5);
    expect(prescription?.action).toBe("increase_load");
    expect(prescription?.prescribedWeightKg).toBe(125);
  });

  it("flags upward weight_adjusted adherence and gives weighted Pull-Ups a 2.5kg step", () => {
    const logs = [
      makeLog("Pull-Ups", "2026-11-28T10:00:00Z", 15, 7, 8.5),
      makeLog("Pull-Ups", "2026-11-28T10:03:00Z", 15, 7, 9),
    ];

    const prescription = computeProgressionPrescription({
      exerciseName: "Pull-Ups",
      category: "upper-compound",
      logs,
      priorPrescription: {
        targetRepsMin: 6,
        targetRepsMax: 10,
        targetWeightKg: 10,
        targetRpe: 8.5,
      },
    });

    expect(prescription?.adherence.status).toBe("weight_adjusted");
    expect(prescription?.stepKg).toBe(2.5);
  });

  it("resolveLatestWorkingLoadFromLogs clusters per session and respects sessionStartBoundaryMs", () => {
    // Earlier session had lighter working weight (38kg < 60% of current 80kg) -> per-session clustering
    // keeps it as working history so observed 1kg machine pin increments are preserved.
    const logs = [
      makeLog("Kabelrudern", "2026-10-01T10:00:00Z", 38, 10, 8),
      makeLog("Kabelrudern", "2026-10-08T10:00:00Z", 39, 10, 8),
      makeLog("Kabelrudern", "2026-11-28T10:00:00Z", 80, 10, 8.5),
      makeLog("Kabelrudern", "2026-12-03T08:00:00Z", 82.5, 6, 9), // at boundary -> excluded
    ];

    const { stepKg } = resolveLatestWorkingLoadFromLogs(
      "Kabelrudern",
      "upper-compound",
      logs,
      Date.parse("2026-12-03T08:00:00Z"),
    );
    expect(stepKg).toBe(1);
  });

  it("ignores explicit isDeload logs for prescription and progression step lookup", () => {
    const logs = [
      makeLog("Bench Press", "2026-11-18T10:00:00Z", 80, 10, 8.5),
      makeLog("Bench Press", "2026-11-18T10:03:00Z", 80, 10, 8.5),
      { ...makeLog("Bench Press", "2026-11-25T10:00:00Z", 60, 8, 6), isDeload: true }, // explicit deload -> excluded!
    ];

    const reentry = computeProgressionPrescription({
      exerciseName: "Bench Press",
      category: "upper-compound",
      logs,
      isInPostDeloadReentry: true,
      now: new Date("2026-11-30T10:00:00Z"), // > 10d gap since Nov 18 (12d) -> -5% step-back
    });

    expect(reentry?.reasonCode).toBe("post_deload_reentry");
    expect(reentry?.allowWeightIncrease).toBe(false);
    expect(reentry?.targetRpe).toBe(7.5);
    expect(reentry?.lastWeightKg).toBe(80); // Ignored 60kg deload sets
    expect(reentry?.prescribedWeightKg).toBe(75); // -5% quantized from 80kg after >= 10d gap
  });

  it("prescribes -10% quantized deload load and holds light isolations where min step > 15% of load", () => {
    const benchLogs = [makeLog("Bench Press", "2026-11-28T10:00:00Z", 100, 8, 8.5)];
    const benchDeload = computeProgressionPrescription({
      exerciseName: "Bench Press",
      category: "upper-compound",
      logs: benchLogs,
      deloadActive: true,
    });
    expect(benchDeload?.prescribedWeightKg).toBe(90); // -10% of 100kg
    expect(benchDeload?.targetRpe).toBe(6.5);

    // Dumbbell Lateral Raise at 12kg total (min pair step 2kg -> 2/12 = 16.7% > 15%) -> hold 12kg
    const lateralLogs = [makeLog("Dumbbell Lateral Raise", "2026-11-28T10:00:00Z", 12, 12, 8.5)];
    const lateralDeload = computeProgressionPrescription({
      exerciseName: "Dumbbell Lateral Raise",
      category: "isolation",
      logs: lateralLogs,
      deloadActive: true,
    });
    expect(lateralDeload?.prescribedWeightKg).toBe(12);
    expect(lateralDeload?.targetRpe).toBe(6.5);
  });

  it("classifies weighted timed/distance logs and computes deload, re-entry, and normal prescriptions in domain", () => {
    const preDeloadLog = {
      id: "plank-pre",
      exerciseName: "Weighted Plank",
      weight: 20,
      duration: 60,
      loggedAt: new Date("2026-12-08T10:00:00Z"),
    };
    const inDeloadLog = {
      id: "plank-deload",
      exerciseName: "Weighted Plank",
      weight: 17.5,
      duration: 60,
      loggedAt: new Date("2026-12-12T10:00:00Z"),
      isDeload: true,
    };
    const repLog = {
      id: "bench",
      exerciseName: "Bench Press",
      weight: 80,
      reps: 8,
      loggedAt: new Date("2026-12-08T10:00:00Z"),
    };
    const bodyweightTimedLog = {
      id: "bw-plank",
      exerciseName: "Plank",
      duration: 60,
      loggedAt: new Date("2026-12-08T10:00:00Z"),
    };
    const syntheticTimedLog = {
      ...preDeloadLog,
      id: "plank-synth",
      synthetic: true,
    };

    expect(isWeightedExerciseLog(preDeloadLog)).toBe(true);
    expect(isWeightedExerciseLog(repLog)).toBe(true);
    expect(isWeightedExerciseLog(bodyweightTimedLog)).toBe(false);
    expect(isWeightedExerciseLog(syntheticTimedLog)).toBe(false);

    expect(
      computeWeightedTimedOrDistanceProgression({
        exerciseName: "Weighted Plank",
        category: "isolation",
        logs: [preDeloadLog, inDeloadLog],
        deloadActive: true,
      }),
    ).toMatchObject({
      action: "deload",
      reasonCode: "active_deload",
      lastWeightKg: 20,
      lastReps: [],
      targetRpe: 6.5,
      prescribedWeightKg: 17.5,
      allowWeightIncrease: false,
    });

    expect(
      computeWeightedTimedOrDistanceProgression({
        exerciseName: "Weighted Plank",
        category: "isolation",
        logs: [preDeloadLog, inDeloadLog],
        isInPostDeloadReentry: true,
      }),
    ).toMatchObject({
      action: "hold",
      reasonCode: "post_deload_reentry",
      lastWeightKg: 20,
      targetRpe: 7.5,
      prescribedWeightKg: 20,
      allowWeightIncrease: false,
    });

    expect(
      computeWeightedTimedOrDistanceProgression({
        exerciseName: "Weighted Plank",
        category: "isolation",
        logs: [preDeloadLog],
      }),
    ).toMatchObject({
      action: "hold",
      targetRpe: 8.5,
      prescribedWeightKg: 20,
      allowWeightIncrease: true,
    });

    expect(
      computeWeightedTimedOrDistanceProgression({
        exerciseName: "Weighted Plank",
        category: "isolation",
        logs: [inDeloadLog],
        deloadActive: true,
      }),
    ).toBeNull();
  });

  it("bypasses the 15% light-load hold for weighted_bodyweight deloads so # exercises matches # program and DeloadOverlay", () => {
    const logs = [
      makeLog("Weighted Pull-Ups", "2026-12-10T10:00:00Z", 10, 8, 8.5),
      makeLog("Weighted Pull-Ups", "2026-12-10T10:03:00Z", 10, 8, 8.5),
    ];

    const prescription = computeProgressionPrescription({
      exerciseName: "Weighted Pull-Ups",
      category: "upper-compound",
      logs,
      deloadActive: true,
      explicitMetadata: {
        equipmentType: "bodyweight",
        movementPattern: "compound_pull",
        loadType: "weighted_bodyweight",
      },
    });
    expect(prescription).toMatchObject({
      action: "deload",
      lastWeightKg: 10,
      prescribedWeightKg: 7.5,
      targetRpe: 6.5,
    });
  });
});
