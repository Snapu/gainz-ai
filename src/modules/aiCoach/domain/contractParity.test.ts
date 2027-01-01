import { describe, expect, it } from "vitest";
import {
  EQUIPMENT_STATIONS as CLIENT_EQUIPMENT_STATIONS,
  EXERCISE_MOVEMENT_PATTERNS as CLIENT_EXERCISE_MOVEMENT_PATTERNS,
  LOAD_TYPES as CLIENT_LOAD_TYPES,
  MAX_FOCUS_MUSCLES as CLIENT_MAX_FOCUS_MUSCLES,
  MAX_MAINTAIN_MUSCLES as CLIENT_MAX_MAINTAIN_MUSCLES,
  TARGET_METRICS as CLIENT_TARGET_METRICS,
  MUSCLE_GROUPS_ORDERED,
} from "@/modules/sharedKernel/domain";
import {
  classifyExercise,
  computeDeloadLoadKg,
  computeDeloadTargetSets,
  getMuscleActivation,
  projectDeloadWorkout,
  resolveProgressionStepKg,
  VOLUME_LANDMARKS,
} from "@/modules/trainingInsights/domain";
import {
  DELOAD_EQUIPMENT_STATIONS,
  DELOAD_LOAD_TYPES,
  DELOAD_MOVEMENT_PATTERNS,
  DELOAD_TARGET_METRICS,
  computeDeloadLoadKg as edgeComputeDeloadLoadKg,
  computeDeloadTargetSets as edgeComputeDeloadTargetSets,
  computeFallbackDeloadLoadKg as edgeComputeFallbackDeloadLoadKg,
  resolveFallbackDeloadStepKg as edgeResolveFallbackDeloadStepKg,
} from "../../../../supabase/functions/_shared/deloadMath";
import {
  isStructuralReplacement as edgeIsStructuralReplacement,
  normalizePlanSessions as edgeNormalizePlanSessions,
} from "../../../../supabase/functions/ai-coach/postProcess";
import { sanitizeSuggestedFollowUps as edgeSanitizeSuggestedFollowUps } from "../../../../supabase/functions/ai-coach/schemas";
import {
  auditSupersets,
  CANONICAL_MUSCLE_GROUPS,
  computeFocusWeeklyDirectFloor,
  computePlannedWeeklyMuscleSets,
  computePlannedWeeklyMuscleSetsByWeek,
  EQUIPMENT_STATIONS,
  EXERCISE_MOVEMENT_PATTERNS,
  estimateSessionDurationMinutes,
  LOAD_TYPES,
  MAX_FOCUS_MUSCLES,
  MAX_MAINTAIN_MUSCLES,
  PLAN_VOLUME_BASELINES,
  sanitizeSuggestedFollowUps,
  TARGET_METRICS,
  TrainingPlan,
} from "./index";

describe("aiCoach Client & Edge cross-boundary contract parity", () => {
  it("maintains 100% parity across TARGET_METRICS, LOAD_TYPES, EQUIPMENT_STATIONS, and EXERCISE_MOVEMENT_PATTERNS", () => {
    expect([...TARGET_METRICS]).toEqual([...CLIENT_TARGET_METRICS]);
    expect([...DELOAD_TARGET_METRICS]).toEqual([...CLIENT_TARGET_METRICS]);
    expect([...LOAD_TYPES]).toEqual([...CLIENT_LOAD_TYPES]);
    expect([...DELOAD_LOAD_TYPES]).toEqual([...CLIENT_LOAD_TYPES]);
    expect([...EQUIPMENT_STATIONS]).toEqual([...CLIENT_EQUIPMENT_STATIONS]);
    expect([...DELOAD_EQUIPMENT_STATIONS]).toEqual([...CLIENT_EQUIPMENT_STATIONS]);
    expect([...EXERCISE_MOVEMENT_PATTERNS]).toEqual([...CLIENT_EXERCISE_MOVEMENT_PATTERNS]);
    expect([...DELOAD_MOVEMENT_PATTERNS]).toEqual([...CLIENT_EXERCISE_MOVEMENT_PATTERNS]);
  });

  it("maintains 100% parity on sanitizeSuggestedFollowUps across edge cases and sanitization boundaries", () => {
    const testCases: unknown[] = [
      null,
      undefined,
      123,
      "string",
      {},
      [],
      [{ label: "", prompt: "" }],
      [{ label: "   ", prompt: "   " }],
      [null, undefined, 42],
      [{ label: "45s", prompt: "Should I hold for 45s?" }],
      [{ label: "8-12", prompt: "Should I target 8-12 reps?" }],
      [{ label: "0m", prompt: "Zero meter warm-up?" }],
      [
        { label: "  Swap Bench  ", prompt: "  Can we use dumbbells?  " },
        { label: "Valid Label", prompt: "Valid Prompt" },
        { label: "Missing prompt" },
        { prompt: "Missing label" },
        { label: "   ", prompt: "Has prompt" },
        { label: "Has label", prompt: "   " },
      ],
      [
        { label: "Bench Swap", prompt: "Can we swap bench?" },
        { label: "Different Label", prompt: "can we swap bench?" },
      ],
      [
        { label: "Warmup Sets", prompt: "How should I structure warmup sets for Bench?" },
        { label: "warmup sets", prompt: "How should I structure warmup sets for Incline?" },
      ],
      [
        { label: "Item 1", prompt: "Prompt 1" },
        { label: "Item 2", prompt: "Prompt 2" },
        { label: "Item 3", prompt: "Prompt 3" },
        { label: "Item 4", prompt: "Prompt 4" },
        { label: "Item 5", prompt: "Prompt 5" },
      ],
    ];

    for (const tc of testCases) {
      expect(sanitizeSuggestedFollowUps(tc)).toEqual(edgeSanitizeSuggestedFollowUps(tc));
    }
  });

  it("maintains 100% parity on computeDeloadTargetSets across all set counts", () => {
    for (const plannedSets of [-1, 0, 1, 2, 3, 4, 5, 6, 8, Number.NaN]) {
      expect(computeDeloadTargetSets(plannedSets)).toBe(edgeComputeDeloadTargetSets(plannedSets));
    }
  });

  it("maintains 100% parity on computeDeloadLoadKg across equipment step and weight edge cases", () => {
    const cases: Array<[number, number]> = [
      [64, 2],
      [64, 4],
      [100, 2.5],
      [12, 2],
      [20, 2],
      [0, 2.5],
      [82.5, 1.25],
    ];
    for (const [weight, step] of cases) {
      expect(computeDeloadLoadKg(weight, step)).toBe(edgeComputeDeloadLoadKg(weight, step));
    }
  });

  it("maintains 100% parity on resolveFallbackDeloadStepKg vs client resolveProgressionStepKg across structured metadata", () => {
    const cases: Array<[string, number]> = [
      ["Squat", 85],
      ["Bench Press", 80],
      ["Lateral Raises", 16],
      ["Seitheben", 16],
      ["Kurzhantelbankdrücken", 64],
      ["Bicep Curl", 15],
      ["Leg Press", 100],
      ["Dips", 20],
      ["One-Arm Dumbbell Row", 20],
      ["Hip Abduction", 85],
    ];
    for (const [name, weight] of cases) {
      const metadata = getMuscleActivation(name) ?? undefined;
      expect(edgeResolveFallbackDeloadStepKg(metadata, weight)).toBe(
        resolveProgressionStepKg(name, classifyExercise(name), [], weight),
      );
    }
    expect(
      edgeResolveFallbackDeloadStepKg(getMuscleActivation("Hip Abduction") ?? undefined, 85),
    ).toBe(2.5);
    expect(
      edgeResolveFallbackDeloadStepKg(getMuscleActivation("Hip Adduction") ?? undefined, 85),
    ).toBe(2.5);
  });

  it("maintains 100% parity between client projectDeloadWorkout and Edge deloadMath on structured LoadPrescription", () => {
    const [clientProjected] = projectDeloadWorkout([
      {
        exerciseName: "Barbell Row",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 10,
        loadType: "external",
        targetWeightKg: 80,
        equipmentType: "barbell",
        movementPattern: "compound_pull",
      },
    ]);
    const edgeProjectedKg = edgeComputeFallbackDeloadLoadKg(
      { equipmentType: "barbell", movementPattern: "compound_pull" },
      80,
    );
    expect(edgeProjectedKg).toBe(72.5);
    expect(clientProjected?.loadType).toBe("external");
    expect(clientProjected?.targetWeightKg).toBe(edgeProjectedKg);
  });

  it("maintains 100% parity between TrainingPlan.isStructuralReplacementFor and Edge isStructuralReplacement", () => {
    const baseSessions = [
      {
        weekNumber: 1,
        sessionLabel: "Push",
        focusDescription: "Chest",
        exercises: [
          { exerciseName: "Bench Press", targetSets: 4 },
          { exerciseName: "Overhead Press", targetSets: 3 },
          { exerciseName: "Incline DB Press", targetSets: 3 },
          { exerciseName: "Lateral Raise", targetSets: 3 },
        ],
      },
      {
        weekNumber: 1,
        sessionLabel: "Pull",
        focusDescription: "Back",
        exercises: [
          { exerciseName: "Barbell Row", targetSets: 4 },
          { exerciseName: "Pull-Up", targetSets: 3 },
          { exerciseName: "Face Pull", targetSets: 3 },
          { exerciseName: "Bicep Curl", targetSets: 3 },
        ],
      },
    ];
    const baseClientPlan = TrainingPlan.create("2026-11-01T08:00:00.000Z", 2, baseSessions);
    const baseEdgePlan = {
      createdAt: baseClientPlan.createdAt,
      cycleWeeks: baseClientPlan.cycleWeeks,
      currentWeekNumber: 1,
      sessions: baseClientPlan.sessions,
    };

    const cases = [
      {
        name: "minor in-place edit (preserves progress)",
        cycleWeeks: 2,
        sessions: [
          {
            ...baseSessions[0]!,
            exercises: [
              { exerciseName: "Bench Press", targetSets: 4 },
              { exerciseName: "Overhead Press", targetSets: 3 },
              { exerciseName: "Cable Fly", targetSets: 3 },
              { exerciseName: "Lateral Raise", targetSets: 3 },
            ],
          },
          { ...baseSessions[1]! },
        ],
        expected: false,
      },
      {
        name: "same-frequency split redesign PPL -> Full Body (< 0.5 overlap resets)",
        cycleWeeks: 2,
        sessions: [
          {
            weekNumber: 1,
            sessionLabel: "FB A",
            focusDescription: "Full",
            exercises: [
              { exerciseName: "Back Squat", targetSets: 4 },
              { exerciseName: "Bench Press", targetSets: 3 },
              { exerciseName: "Romanian Deadlift", targetSets: 3 },
              { exerciseName: "Plank", targetSets: 3 },
            ],
          },
          {
            weekNumber: 1,
            sessionLabel: "FB B",
            focusDescription: "Full",
            exercises: [
              { exerciseName: "Front Squat", targetSets: 4 },
              { exerciseName: "Weighted Dip", targetSets: 3 },
              { exerciseName: "Hip Thrust", targetSets: 3 },
              { exerciseName: "Calf Raise", targetSets: 3 },
            ],
          },
        ],
        expected: true,
      },
      {
        name: "cycleWeeks change resets",
        cycleWeeks: 3,
        sessions: baseSessions,
        expected: true,
      },
    ];

    for (const tc of cases) {
      const candidateClient = TrainingPlan.create(
        "2026-11-10T08:00:00.000Z",
        tc.cycleWeeks,
        tc.sessions,
      );
      const normalizedEdge = edgeNormalizePlanSessions(tc.sessions);
      const clientResult = candidateClient.isStructuralReplacementFor(baseClientPlan);
      const edgeResult = edgeIsStructuralReplacement(tc.cycleWeeks, normalizedEdge, baseEdgePlan);

      expect(clientResult).toBe(tc.expected);
      expect(edgeResult).toBe(clientResult);
    }
  });

  it("maintains 100% parity between shared-edge planMath volume baselines, caps, and canonical muscles vs client domain", () => {
    expect(MAX_FOCUS_MUSCLES).toBe(CLIENT_MAX_FOCUS_MUSCLES);
    expect(MAX_MAINTAIN_MUSCLES).toBe(CLIENT_MAX_MAINTAIN_MUSCLES);
    expect([...CANONICAL_MUSCLE_GROUPS]).toEqual([...MUSCLE_GROUPS_ORDERED]);
    for (const muscle of CANONICAL_MUSCLE_GROUPS) {
      expect(PLAN_VOLUME_BASELINES[muscle]).toEqual({
        mv: VOLUME_LANDMARKS[muscle].mv,
        mev: VOLUME_LANDMARKS[muscle].mev,
        mavLow: VOLUME_LANDMARKS[muscle].mavLow,
      });
    }

    const sampleSession = {
      weekNumber: 1,
      sessionLabel: "Upper APS",
      focusDescription: "Chest & Lats",
      exercises: [
        {
          exerciseName: "Barbell Bench Press",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 6,
          targetRepsMax: 8,
          restSeconds: 75,
          supersetId: "A",
          primaryMuscle: "Chest",
          secondaryMuscles: [
            { muscleGroup: "Triceps", contribution: 0.5 },
            { muscleGroup: "Front Delts", contribution: 0.3 },
          ],
        },
        {
          exerciseName: "Seated Cable Row",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 8,
          targetRepsMax: 10,
          restSeconds: 75,
          supersetId: "A",
          primaryMuscle: "Upper Back",
          secondaryMuscles: [
            { muscleGroup: "Lats", contribution: 0.5 },
            { muscleGroup: "Biceps", contribution: 0.5 },
          ],
        },
      ],
    };

    expect(estimateSessionDurationMinutes(sampleSession, 45)).toBeGreaterThan(10);
    expect(estimateSessionDurationMinutes(sampleSession, 45)).toBeLessThan(25);
    expect(computePlannedWeeklyMuscleSets([sampleSession]).Chest).toEqual({
      directSets: 3,
      effectiveSets: 3,
    });
    expect(computePlannedWeeklyMuscleSets([sampleSession]).Triceps).toEqual({
      directSets: 0,
      effectiveSets: 1.5,
    });
    const week2Session = {
      ...sampleSession,
      weekNumber: 2,
      exercises: [sampleSession.exercises[0]],
    };
    expect(computePlannedWeeklyMuscleSets([sampleSession, week2Session]).Chest).toEqual({
      directSets: 3,
      effectiveSets: 3,
    });
    expect(computePlannedWeeklyMuscleSets([sampleSession, week2Session])["Upper Back"]).toEqual({
      directSets: 1.5,
      effectiveSets: 1.5,
    });
    expect(
      computePlannedWeeklyMuscleSetsByWeek([sampleSession, week2Session])[2]?.["Upper Back"],
    ).toBeUndefined();
    expect(auditSupersets(sampleSession, "home").hardIssues).toEqual([]);
    expect(computeFocusWeeklyDirectFloor("Chest", 3, 45, 3)).toBe(10);
  });
});
