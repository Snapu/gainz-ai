import { describe, expect, it } from "vitest";
import { type GuardrailOverride, postProcessCoachingAdvice } from "./postProcess";
import type { CoachActionRequestDto, CoachingAdvice } from "./schemas";

describe("postProcessCoachingAdvice", () => {
  const baseResponse: CoachingAdvice = {
    coachMessage: "Here is your workout.",
    recommendedWorkout: [
      {
        exerciseName: "Bicep Curls",
        targetSets: 3,
        targetReps: "10",
        restSeconds: 60,
        movementPattern: "isolation",
      },
      {
        exerciseName: "Bench Press",
        targetSets: 3,
        targetReps: "5",
        restSeconds: 120,
        movementPattern: "compound_push",
      },
      {
        exerciseName: "Squat",
        targetSets: 3,
        targetReps: "8-12",
        restSeconds: 200,
        movementPattern: "compound_squat",
      },
    ],
    startDeload: true,
  };

  it("removes recommendedWorkout during post-workout phase", () => {
    const result = postProcessCoachingAdvice(baseResponse, "post-workout", "none");
    expect(result.recommendedWorkout).toBeUndefined();
    expect(result.coachMessage).toBe("Here is your workout.");
  });

  it("enforces user-authorized startDeload boundaries and records typed deload_strip overrides", () => {
    const activeOverrides: GuardrailOverride[] = [];
    expect(
      postProcessCoachingAdvice(baseResponse, "planning", "active", new Set(), undefined, {
        question: "Start a deload please",
        overridesOut: activeOverrides,
      }).startDeload,
    ).toBeUndefined();
    expect(activeOverrides).toEqual([{ kind: "deload_strip", reasonCode: "active_deload" }]);

    // Automated/missing question even when workoutPhase === "planning" -> strip unsolicited startDeload
    const unsolicitedOverrides: GuardrailOverride[] = [];
    expect(
      postProcessCoachingAdvice(baseResponse, "planning", "none", new Set(), undefined, {
        overridesOut: unsolicitedOverrides,
      }).startDeload,
    ).toBeUndefined();
    expect(unsolicitedOverrides).toEqual([
      { kind: "deload_strip", reasonCode: "unsolicited_start_deload" },
    ]);

    // Pre-workout user chat message uses workoutPhase === "planning" -> explicit deload request MUST NOT be stripped!
    const preWorkoutConsent = postProcessCoachingAdvice(
      {
        coachMessage: "Starting your deload.",
        recommendedWorkout: [{ exerciseName: "Bench Press", targetSets: 2, targetReps: "8" }],
        startDeload: true,
      },
      "planning",
      "none",
      new Set(),
      undefined,
      { question: "Yes, let's start a deload week today" },
    );
    expect(preWorkoutConsent.startDeload).toBe(true);
    expect(preWorkoutConsent.recommendedWorkout?.[0]?.targetRpe).toBe(6.5);

    // Negated or skeptical question -> stripped with typed override
    const negatedOverrides: GuardrailOverride[] = [];
    expect(
      postProcessCoachingAdvice(baseResponse, "mid-workout", "none", new Set(), undefined, {
        question: "Why should I deload right now?",
        overridesOut: negatedOverrides,
      }).startDeload,
    ).toBeUndefined();
    expect(negatedOverrides).toEqual([
      { kind: "deload_strip", reasonCode: "negated_or_skeptical_deload" },
    ]);
  });

  it("defaults omitted targetRpe to 6.5 during deload, 7.5 during post_deload_reentry, and 8.5 normally", () => {
    const workoutAdvice: CoachingAdvice = {
      coachMessage: "Workout",
      recommendedWorkout: [{ exerciseName: "Bench Press", targetSets: 3, targetReps: "8" }],
    };
    expect(
      postProcessCoachingAdvice(workoutAdvice, "planning", "completed", new Set(), undefined, {
        isInPostDeloadReentry: true,
      }).recommendedWorkout?.[0]?.targetRpe,
    ).toBe(7.5);
  });

  it("clamps rest periods based on rep ranges while respecting isolations and metabolic protocols", () => {
    const result = postProcessCoachingAdvice(baseResponse, "planning", "none");
    const workout = result.recommendedWorkout ?? [];
    expect(workout.find((e) => e.exerciseName === "Bicep Curls")?.restSeconds).toBe(60);
    expect(workout.find((e) => e.exerciseName === "Bench Press")?.restSeconds).toBe(180);
    expect(workout.find((e) => e.exerciseName === "Squat")?.restSeconds).toBe(180);

    const metabolic = postProcessCoachingAdvice(
      {
        coachMessage: "Burnout!",
        recommendedWorkout: [
          {
            exerciseName: "Lateral Raises",
            targetSets: 1,
            targetReps: "15",
            restSeconds: 15,
            isMetabolicProtocol: true,
          },
        ],
      },
      "planning",
      "none",
    );
    expect(metabolic.recommendedWorkout?.[0]?.restSeconds).toBe(15);
  });

  it("normalizes and defaults targetRpe for resistance exercises", () => {
    const advice: CoachingAdvice = {
      coachMessage: "Workout",
      recommendedWorkout: [
        { exerciseName: "Squat", targetSets: 3, targetReps: "5" },
        { exerciseName: "Bench Press", targetSets: 3, targetReps: "8", targetRpe: 8.3 },
        { exerciseName: "Plank", targetSets: 3, targetDurationSeconds: 60 },
      ],
    };

    const normal = postProcessCoachingAdvice(advice, "planning", "none");
    expect(normal.recommendedWorkout?.[0]?.targetRpe).toBe(8.5);
    expect(normal.recommendedWorkout?.[1]?.targetRpe).toBe(8.5);
    expect(normal.recommendedWorkout?.[2]?.targetRpe).toBeUndefined();

    const deload = postProcessCoachingAdvice(advice, "planning", "active");
    expect(deload.recommendedWorkout?.[0]?.targetRpe).toBe(6.5);
  });

  it("upcasts legacy string duration/distance in targetReps into explicit numeric fields", () => {
    const legacy: CoachingAdvice = {
      coachMessage: "Conditioning",
      recommendedWorkout: [
        { exerciseName: "Plank", targetSets: 3, targetReps: "45 secs" },
        { exerciseName: "Rowing", targetSets: 1, targetReps: "500m" },
      ],
    };

    const result = postProcessCoachingAdvice(legacy, "planning", "none");
    expect(result.recommendedWorkout?.[0]?.targetDurationSeconds).toBe(45);
    expect(result.recommendedWorkout?.[0]?.targetReps).toBeUndefined();
    expect(result.recommendedWorkout?.[1]?.targetDistanceMeters).toBe(500);
    expect(result.recommendedWorkout?.[1]?.targetReps).toBeUndefined();
  });

  it("backfills today's workout in planning phase when omitted, respecting completed keys & structural replacement", () => {
    const planAdvice: CoachingAdvice = {
      coachMessage: "Here is your plan.",
      trainingPlan: {
        cycleWeeks: 1,
        sessions: [
          {
            weekNumber: 1,
            sessionLabel: "Day 1",
            focusDescription: "Legs",
            exercises: [{ exerciseName: "Squat", targetSets: 3, targetReps: "5" }],
          },
          {
            weekNumber: 1,
            sessionLabel: "Day 2",
            focusDescription: "Chest",
            exercises: [{ exerciseName: "Bench Press", targetSets: 3, targetReps: "8" }],
          },
        ],
      },
    };

    const fromStart = postProcessCoachingAdvice(planAdvice, "planning", "none", new Set());
    expect(fromStart.recommendedWorkout?.[0]?.exerciseName).toBe("Squat");

    const nextInQueue = postProcessCoachingAdvice(
      planAdvice,
      "planning",
      "none",
      new Set(["W1-S1"]),
    );
    expect(nextInQueue.recommendedWorkout?.[0]?.exerciseName).toBe("Bench Press");

    const oldActivePlan: CoachActionRequestDto["activePlan"] = {
      createdAt: "2026-10-01T00:00:00.000Z",
      cycleWeeks: 1,
      currentWeekNumber: 1,
      sessions: [
        {
          weekNumber: 1,
          sessionLabel: "Old",
          focusDescription: "Pull",
          exercises: [{ exerciseName: "Deadlift", targetSets: 3, targetReps: "5" }],
        },
      ],
    };
    const structuralReset = postProcessCoachingAdvice(
      planAdvice,
      "planning",
      "none",
      new Set(["W1-S1"]),
      oldActivePlan,
    );
    expect(structuralReset.recommendedWorkout?.[0]?.exerciseName).toBe("Squat");

    const explicitRest = postProcessCoachingAdvice(
      { ...planAdvice, recommendedWorkout: [] },
      "planning",
      "none",
    );
    expect(explicitRest.recommendedWorkout).toEqual([]);

    const midWorkout = postProcessCoachingAdvice(planAdvice, "mid-workout", "none");
    expect(midWorkout.recommendedWorkout).toBeUndefined();

    const collidingPlanAdvice: CoachingAdvice = {
      coachMessage: "Updated colliding sessions.",
      trainingPlan: {
        cycleWeeks: 1,
        sessions: [
          {
            weekNumber: 1,
            sessionLabel: "Push",
            focusDescription: "Chest",
            exercises: [{ exerciseName: "Bench Press", targetSets: 3, targetReps: "8" }],
          },
          {
            // Collides with dayOfWeek: 1 -> normalized to W1-D2 cleanly
            weekNumber: 1,
            sessionLabel: "Pull",
            focusDescription: "Back",
            exercises: [{ exerciseName: "Barbell Row", targetSets: 3, targetReps: "8" }],
          },
        ],
      },
    };
    const matchingActivePlan: CoachActionRequestDto["activePlan"] = {
      createdAt: "2026-11-01T00:00:00.000Z",
      cycleWeeks: 1,
      currentWeekNumber: 1,
      sessions: [
        {
          weekNumber: 1,
          sessionLabel: "Push",
          focusDescription: "Chest",
          exercises: [{ exerciseName: "Bench Press", targetSets: 3, targetReps: "8" }],
        },
        {
          weekNumber: 1,
          sessionLabel: "Pull",
          focusDescription: "Back",
          exercises: [{ exerciseName: "Barbell Row", targetSets: 3, targetReps: "8" }],
        },
      ],
    };

    const nextAfterSlotShift = postProcessCoachingAdvice(
      collidingPlanAdvice,
      "planning",
      "none",
      new Set(["W1-S1"]),
      matchingActivePlan,
    );
    expect(nextAfterSlotShift.recommendedWorkout?.[0]?.exerciseName).toBe("Barbell Row");

    const eightSessionWeekAdvice: CoachingAdvice = {
      coachMessage: "Overstuffed week capped cleanly.",
      trainingPlan: {
        cycleWeeks: 9,
        sessions: Array.from({ length: 8 }, (_, idx) => ({
          weekNumber: 1,
          sessionLabel: `Day ${idx + 1}`,
          focusDescription: "Full Body",
          exercises: [{ exerciseName: `Exercise ${idx + 1}`, targetSets: 3, targetReps: "8" }],
        })),
      },
    };
    const capped = postProcessCoachingAdvice(eightSessionWeekAdvice, "planning", "none");
    expect(capped.recommendedWorkout?.[0]?.exerciseName).toBe("Exercise 1");
    expect(capped.trainingPlan?.sessions).toHaveLength(7);
  });

  it("does not coerce zero duration or zero distance strings into invalid zero targets", () => {
    const zeroAdvice: CoachingAdvice = {
      coachMessage: "Keep moving",
      recommendedWorkout: [
        { exerciseName: "Rowing", targetSets: 1, targetReps: "0m" },
        { exerciseName: "Plank", targetSets: 3, targetReps: "0 secs" },
      ],
    };

    const result = postProcessCoachingAdvice(zeroAdvice, "planning", "none");
    expect(result.recommendedWorkout?.[0]?.targetDistanceMeters).toBeUndefined();
    expect(result.recommendedWorkout?.[1]?.targetDurationSeconds).toBeUndefined();
  });

  it("clamps disallowed weight increases when progression.allowWeightIncrease is false, even on skeptical questions", () => {
    const progression = {
      action: "hold" as const,
      reasonCode: "floor_breach_hold" as const,
      lastWeightKg: 78,
      lastReps: [6, 5, 5],
      lastMaxRpe: 9.5,
      targetRepMin: 6,
      targetRepMax: 10,
      targetRpe: 8.5,
      stepKg: 2.5,
      prescribedWeightKg: 78,
      allowWeightIncrease: false,
      isIsolation: false,
      adherence: {
        status: "missed_floor" as const,
        prescribedWeightKg: 78,
        prescribedReps: "6-10",
      },
    };

    const e1rm: CoachActionRequestDto["insights"]["e1rm"] = {
      Bankdrücken: {
        e1rm: 95,
        trend: [95],
        trendDates: ["2026-11-28"],
        plateau: false,
        rpeOverloadReady: false,
        targetWeightHyp: { low: 65, high: 75 },
        targetWeightStr: { low: 80, high: 90 },
        swapRecommended: false,
        progressionIncrementKg: 2.5,
        progression,
      },
    };

    const advice: CoachingAdvice = {
      coachMessage: "Weiter geht's.",
      recommendedWorkout: [
        {
          exerciseName: "Bankdrücken",
          targetSets: 3,
          targetReps: "6-10",
          targetWeight: "80.5kg",
          targetRpe: 8.5,
          restSeconds: 150,
        },
      ],
    };

    const skepticalQuestion = "warum denkst du sollte ich bei bankdrücken gewicht erhöhen?";

    const overrides: GuardrailOverride[] = [];
    const clamped = postProcessCoachingAdvice(advice, "planning", "none", new Set(), undefined, {
      e1rm,
      question: skepticalQuestion,
      overridesOut: overrides,
    });

    expect(clamped.recommendedWorkout?.[0]?.targetWeight).toBe("78kg");
    expect(overrides).toEqual([
      {
        exerciseName: "Bankdrücken",
        originalWeightKg: 80.5,
        clampedWeightKg: 78,
        action: "hold",
        reasonCode: "floor_breach_hold",
      },
    ]);

    // Explicit user_override PrescriptionMode bypasses normal progression ceiling clamp
    const userOverrideAdvice: CoachingAdvice = {
      ...advice,
      recommendedWorkout: [
        {
          ...advice.recommendedWorkout![0],
          prescriptionMode: "user_override",
        },
      ],
    };
    const notClamped = postProcessCoachingAdvice(
      userOverrideAdvice,
      "planning",
      "none",
      new Set(),
      undefined,
      {
        e1rm,
        question: "Bitte mach Bankdrücken heute schwerer!",
      },
    );
    expect(notClamped.recommendedWorkout?.[0]?.targetWeight).toBe("80.5kg");

    // pain_modified outside deload ALWAYS caps upward at prescribedWeightKg, even when allowWeightIncrease is true
    const allowIncreaseE1rm: CoachActionRequestDto["insights"]["e1rm"] = {
      Bankdrücken: {
        ...e1rm.Bankdrücken,
        progression: {
          ...progression,
          action: "increase_load",
          reasonCode: "all_sets_at_ceiling",
          prescribedWeightKg: 80.5,
          allowWeightIncrease: true,
        },
      },
    };
    const painCappedOutsideDeload = postProcessCoachingAdvice(
      {
        coachMessage: "Schulter schonen.",
        recommendedWorkout: [
          {
            ...advice.recommendedWorkout![0],
            targetWeight: "85kg",
            prescriptionMode: "pain_modified",
          },
        ],
      },
      "planning",
      "none",
      new Set(),
      undefined,
      { e1rm: allowIncreaseE1rm },
    );
    expect(painCappedOutsideDeload.recommendedWorkout?.[0]?.targetWeight).toBe("80.5kg");
  });

  it("allows 60-120s rest intervals for isolation exercises while keeping 120-180s for compounds", () => {
    const e1rm: CoachActionRequestDto["insights"]["e1rm"] = {
      "Seitheben mit Kurzhanteln": {
        e1rm: 40,
        trend: [40],
        trendDates: ["2026-11-28"],
        plateau: false,
        rpeOverloadReady: false,
        targetWeightHyp: { low: 28, high: 32 },
        targetWeightStr: null,
        swapRecommended: false,
        progressionIncrementKg: 4,
        progression: {
          action: "push_reps",
          reasonCode: "working_within_range",
          lastWeightKg: 30,
          lastReps: [11, 11, 10],
          targetRepMin: 10,
          targetRepMax: 12,
          targetRpe: 8.5,
          stepKg: 4,
          prescribedWeightKg: 30,
          allowWeightIncrease: false,
          isIsolation: true,
          adherence: { status: "met" },
        },
      },
    };

    const advice: CoachingAdvice = {
      coachMessage: "Tight 45m session",
      recommendedWorkout: [
        {
          exerciseName: "Seitheben mit Kurzhanteln",
          targetSets: 3,
          targetReps: "10-12",
          targetWeight: "30kg",
          restSeconds: 75,
        },
      ],
    };

    const result = postProcessCoachingAdvice(advice, "planning", "none", new Set(), undefined, {
      e1rm,
    });
    expect(result.recommendedWorkout?.[0]?.restSeconds).toBe(75);
  });

  it("rejects negations/questions in bypass check, scopes explicit overrides to the named exercise, parses pair weights, and preserves trainingPlan Week 2+ progression", () => {
    const benchProg = {
      action: "hold" as const,
      reasonCode: "floor_breach_hold" as const,
      lastWeightKg: 78,
      lastReps: [6, 5, 5],
      targetRepMin: 6,
      targetRepMax: 10,
      targetRpe: 8.5,
      stepKg: 2.5,
      prescribedWeightKg: 78,
      allowWeightIncrease: false,
      isIsolation: false,
      adherence: { status: "missed_floor" as const },
    };
    const rowProg = {
      ...benchProg,
      lastWeightKg: 70,
      prescribedWeightKg: 70,
    };

    const e1rm: CoachActionRequestDto["insights"]["e1rm"] = {
      Bankdrücken: {
        e1rm: 95,
        trend: [95],
        trendDates: ["2026-11-28"],
        plateau: false,
        rpeOverloadReady: false,
        targetWeightHyp: null,
        targetWeightStr: null,
        swapRecommended: false,
        progressionIncrementKg: 2.5,
        progression: benchProg,
      },
      "Seated Cable Row": {
        e1rm: 85,
        trend: [85],
        trendDates: ["2026-11-28"],
        plateau: false,
        rpeOverloadReady: false,
        targetWeightHyp: null,
        targetWeightStr: null,
        swapRecommended: false,
        progressionIncrementKg: 2.5,
        progression: rowProg,
      },
    };

    const overrides: GuardrailOverride[] = [];
    const advice: CoachingAdvice = {
      coachMessage: "Plan",
      recommendedWorkout: [
        {
          exerciseName: "Bankdrücken",
          targetSets: 3,
          targetReps: "6-10",
          targetWeight: "2 × 42 kg", // pair notation 84kg -> clamped to 78kg in standard mode
          restSeconds: 150,
        },
        {
          exerciseName: "Seated Cable Row",
          targetSets: 3,
          targetReps: "6-10",
          targetWeight: "75kg",
          restSeconds: 150,
        },
      ],
      trainingPlan: {
        cycleWeeks: 2,
        sessions: [
          {
            weekNumber: 1,
            sessionLabel: "W1",
            focusDescription: "Upper",
            exercises: [
              {
                exerciseName: "Bankdrücken",
                targetSets: 3,
                targetReps: "6-10",
                targetWeight: "78kg",
              },
            ],
          },
          {
            weekNumber: 2,
            sessionLabel: "W2",
            focusDescription: "Upper",
            exercises: [
              {
                exerciseName: "Bankdrücken",
                targetSets: 3,
                targetReps: "6-10",
                targetWeight: "80.5kg",
              },
            ],
          },
        ],
      },
    };

    // Standard mode clamps pair notation regardless of free-text question; Week 2 in trainingPlan stays 80.5kg
    const clampedAll = postProcessCoachingAdvice(advice, "planning", "none", new Set(), undefined, {
      e1rm,
      question: "Erhöhe Bankdrücken auf mehr Gewicht",
      overridesOut: overrides,
    });
    expect(clampedAll.recommendedWorkout?.[0]?.targetWeight).toBe("78kg");
    expect(clampedAll.recommendedWorkout?.[1]?.targetWeight).toBe("70kg");
    expect(clampedAll.trainingPlan?.sessions[1]?.exercises[0]?.targetWeight).toBe("80.5kg");
    expect(overrides).toHaveLength(2);

    // Per-exercise prescriptionMode='user_override' unlocks ONLY Bankdrücken, keeping Seated Cable Row clamped
    const scoped = postProcessCoachingAdvice(
      {
        ...advice,
        recommendedWorkout: [
          { ...advice.recommendedWorkout![0], prescriptionMode: "user_override" },
          advice.recommendedWorkout![1],
        ],
      },
      "planning",
      "none",
      new Set(),
      undefined,
      { e1rm },
    );
    expect(scoped.recommendedWorkout?.[0]?.targetWeight).toBe("2 × 42 kg");
    expect(scoped.recommendedWorkout?.[1]?.targetWeight).toBe("70kg");
  });

  it("handles weighted bodyweight (BW + 25kg), per-exercise user_override scoping, and German isolations", () => {
    const baseProg = {
      action: "hold" as const,
      reasonCode: "floor_breach_hold" as const,
      lastWeightKg: 20,
      lastReps: [6, 5, 5],
      targetRepMin: 6,
      targetRepMax: 10,
      targetRpe: 8.5,
      stepKg: 2.5,
      prescribedWeightKg: 20,
      allowWeightIncrease: false,
      isIsolation: false,
      adherence: { status: "missed_floor" as const },
    };

    const e1rm: CoachActionRequestDto["insights"]["e1rm"] = {
      "Pull-Ups": {
        e1rm: 30,
        trend: [30],
        trendDates: ["2026-11-28"],
        plateau: false,
        rpeOverloadReady: false,
        targetWeightHyp: null,
        targetWeightStr: null,
        swapRecommended: false,
        progressionIncrementKg: 2.5,
        progression: baseProg,
      },
      "Bench Press": {
        e1rm: 95,
        trend: [95],
        trendDates: ["2026-11-28"],
        plateau: false,
        rpeOverloadReady: false,
        targetWeightHyp: null,
        targetWeightStr: null,
        swapRecommended: false,
        progressionIncrementKg: 2.5,
        progression: { ...baseProg, lastWeightKg: 78, prescribedWeightKg: 78 },
      },
      "Incline Bench Press": {
        e1rm: 80,
        trend: [80],
        trendDates: ["2026-11-28"],
        plateau: false,
        rpeOverloadReady: false,
        targetWeightHyp: null,
        targetWeightStr: null,
        swapRecommended: false,
        progressionIncrementKg: 2.5,
        progression: { ...baseProg, lastWeightKg: 65, prescribedWeightKg: 65 },
      },
    };

    const advice: CoachingAdvice = {
      coachMessage: "Session",
      recommendedWorkout: [
        {
          exerciseName: "Pull-Ups",
          targetSets: 3,
          targetReps: "6-10",
          targetWeight: "BW + 25kg",
          restSeconds: 150,
        },
        {
          exerciseName: "Bench Press",
          targetSets: 3,
          targetReps: "6-10",
          targetWeight: "80.5kg",
          restSeconds: 150,
        },
        {
          exerciseName: "Incline Bench Press",
          targetSets: 3,
          targetReps: "6-10",
          targetWeight: "67.5kg",
          prescriptionMode: "user_override",
          restSeconds: 150,
        },
        {
          exerciseName: "Bizepscurls",
          targetSets: 3,
          targetReps: "10-12",
          restSeconds: 60,
          movementPattern: "isolation",
        },
        {
          exerciseName: "Kabelzug Flys",
          targetSets: 3,
          targetReps: "12-15",
          restSeconds: 60,
          movementPattern: "isolation",
        },
      ],
    };

    const result = postProcessCoachingAdvice(advice, "planning", "none", new Set(), undefined, {
      e1rm,
    });

    expect(result.recommendedWorkout?.[0]?.targetWeight).toBe("BW + 20kg");
    // Incline Bench Press unlocked via prescriptionMode='user_override', flat Bench Press stays clamped!
    expect(result.recommendedWorkout?.[1]?.targetWeight).toBe("78kg");
    expect(result.recommendedWorkout?.[2]?.targetWeight).toBe("67.5kg");
    // German compound isolations preserve 60s rest
    expect(result.recommendedWorkout?.[3]?.restSeconds).toBe(60);
    expect(result.recommendedWorkout?.[4]?.restSeconds).toBe(60);
  });

  it("snaps double-discounted deload weights back to NEXT:DELOAD, clamps deload sets & RPE ceiling, and preserves trainingPlan + explicit overrides", () => {
    const e1rm: CoachActionRequestDto["insights"]["e1rm"] = {
      "Schrägbankdrücken Kurzhanteln": {
        e1rm: 80,
        trend: [80],
        trendDates: ["2026-12-10"],
        plateau: false,
        rpeOverloadReady: false,
        targetWeightHyp: null,
        targetWeightStr: null,
        swapRecommended: false,
        progressionIncrementKg: 2,
        progression: {
          action: "deload",
          reasonCode: "active_deload",
          lastWeightKg: 64,
          lastReps: [9, 9, 8],
          lastMaxRpe: 8.5,
          targetRepMin: 6,
          targetRepMax: 10,
          targetRpe: 6.5,
          stepKg: 2,
          prescribedWeightKg: 58,
          allowWeightIncrease: false,
          isIsolation: false,
          adherence: { status: "met" },
        },
      },
    };

    const activePlan: CoachActionRequestDto["activePlan"] = {
      createdAt: "2026-12-01T00:00:00.000Z",
      cycleWeeks: 2,
      currentWeekNumber: 2,
      nextUncompletedSessionKey: "W2-S1",
      sessions: [
        {
          weekNumber: 2,
          sessionLabel: "Einheit 4",
          focusDescription: "Push",
          exercises: [
            {
              exerciseName: "Schrägbankdrücken Kurzhanteln",
              targetSets: 3,
              targetReps: "6-10",
              targetWeight: "66kg",
            },
            {
              exerciseName: "Hip Flexor Stretch",
              targetSets: 2,
              targetDurationSeconds: 60,
              targetWeight: "Bodyweight",
            },
          ],
        },
      ],
    };

    const advice: CoachingAdvice = {
      coachMessage: "Deload heute.",
      recommendedWorkout: [
        {
          exerciseName: "Schrägbankdrücken Kurzhanteln",
          targetSets: 3, // unreduced -> must clamp to 2
          targetReps: "6-10",
          targetWeight: "52kg", // double-discounted -> must snap back to 58kg
          targetRpe: 8, // must cap at 6.5
          restSeconds: 120,
        },
        {
          exerciseName: "Hip Flexor Stretch",
          targetSets: 2, // pure timed bodyweight stretch -> stays 2
          targetDurationSeconds: 60,
          targetWeight: "Bodyweight",
        },
      ],
      trainingPlan: {
        cycleWeeks: 2,
        sessions: [
          {
            weekNumber: 2,
            sessionLabel: "Einheit 4",
            focusDescription: "Push",
            exercises: [
              {
                exerciseName: "Schrägbankdrücken Kurzhanteln",
                targetSets: 3,
                targetReps: "6-10",
                targetWeight: "66kg",
                targetRpe: 8.5,
              },
            ],
          },
        ],
      },
    };

    const overrides: GuardrailOverride[] = [];
    const snapped = postProcessCoachingAdvice(advice, "planning", "active", new Set(), activePlan, {
      e1rm,
      question: "warum hast du sie heute noch mal angepasst?",
      overridesOut: overrides,
    });

    expect(snapped.recommendedWorkout?.[0]).toMatchObject({
      targetSets: 2,
      targetWeight: "58kg",
      targetRpe: 6.5,
    });
    expect(snapped.deloadAdjusted).toBe(true);
    expect(snapped.recommendedWorkout?.[1]).toMatchObject({
      targetSets: 2,
      targetDurationSeconds: 60,
      targetWeight: "Bodyweight",
    });
    expect(overrides).toEqual([
      {
        exerciseName: "Schrägbankdrücken Kurzhanteln",
        originalWeightKg: 52,
        clampedWeightKg: 58,
        action: "deload",
        reasonCode: "active_deload",
      },
    ]);
    // Base trainingPlan stays untouched!
    expect(snapped.trainingPlan?.sessions[0]?.exercises[0]).toMatchObject({
      targetSets: 3,
      targetWeight: "66kg",
      targetRpe: 8.5,
    });

    // Explicit user_override allows lighter weight (52kg) + 3 base sets (capped at base working sets/weight)
    const overrideOutputs: GuardrailOverride[] = [];
    const allowedOverride = postProcessCoachingAdvice(
      {
        ...advice,
        recommendedWorkout: [
          {
            ...advice.recommendedWorkout![0],
            prescriptionMode: "user_override",
          },
        ],
      },
      "planning",
      "active",
      new Set(),
      activePlan,
      {
        e1rm,
        overridesOut: overrideOutputs,
      },
    );
    expect(allowedOverride.recommendedWorkout?.[0]?.targetWeight).toBe("52kg");
    expect(allowedOverride.recommendedWorkout?.[0]?.targetSets).toBe(3);
    expect(overrideOutputs).toEqual([]);

    // user_override still caps upward at base working load (64kg) and base working sets (3)
    const overCapped = postProcessCoachingAdvice(
      {
        coachMessage: "Zu schwer im Deload.",
        recommendedWorkout: [
          {
            exerciseName: "Schrägbankdrücken Kurzhanteln",
            targetSets: 5,
            targetReps: "6-10",
            targetWeight: "70kg",
            targetRpe: 9.5,
            prescriptionMode: "user_override",
          },
        ],
      },
      "planning",
      "active",
      new Set(),
      activePlan,
      { e1rm },
    );
    expect(overCapped.deloadAdjusted).toBe(true);
    expect(overCapped.recommendedWorkout?.[0]).toMatchObject({
      targetSets: 3,
      targetWeight: "64kg",
      targetRpe: 8.5,
    });
  });

  it("enforces deterministic deload targets on the first turn when startDeload=true, keeps exact matches without deloadAdjusted, hardens regex scoping, and preserves base-plan RPE 8.5", () => {
    const e1rm: CoachActionRequestDto["insights"]["e1rm"] = {
      "Schrägbankdrücken Kurzhanteln": {
        e1rm: 80,
        trend: [80],
        trendDates: ["2026-12-10"],
        plateau: false,
        rpeOverloadReady: false,
        targetWeightHyp: null,
        targetWeightStr: null,
        swapRecommended: false,
        progressionIncrementKg: 2,
        progression: {
          action: "hold",
          reasonCode: "working_within_range",
          lastWeightKg: 64,
          lastReps: [9, 8],
          targetRepMin: 6,
          targetRepMax: 10,
          targetRpe: 8.5,
          stepKg: 2,
          prescribedWeightKg: 64,
          allowWeightIncrease: false,
          isIsolation: false,
          adherence: { status: "met" },
        },
      },
      "Lat Pulldown": {
        e1rm: 70,
        trend: [70],
        trendDates: ["2026-12-10"],
        plateau: false,
        rpeOverloadReady: false,
        targetWeightHyp: null,
        targetWeightStr: null,
        swapRecommended: false,
        progressionIncrementKg: 2.5,
        progression: {
          action: "hold",
          reasonCode: "working_within_range",
          lastWeightKg: 60,
          lastReps: [8, 8],
          targetRepMin: 6,
          targetRepMax: 10,
          targetRpe: 8.5,
          stepKg: 2.5,
          prescribedWeightKg: 60,
          allowWeightIncrease: false,
          isIsolation: false,
          adherence: { status: "met" },
        },
      },
    };

    const activePlan: CoachActionRequestDto["activePlan"] = {
      createdAt: "2026-12-01T00:00:00.000Z",
      cycleWeeks: 2,
      currentWeekNumber: 2,
      nextUncompletedSessionKey: "W2-S1",
      sessions: [
        {
          weekNumber: 2,
          sessionLabel: "Einheit 4",
          focusDescription: "Push/Pull",
          exercises: [
            {
              exerciseName: "Schrägbankdrücken Kurzhanteln",
              targetSets: 3,
              targetReps: "6-10",
              targetWeight: "64kg",
            },
            {
              exerciseName: "Lat Pulldown",
              targetSets: 4,
              targetReps: "6-10",
              targetWeight: "60kg",
            },
          ],
        },
      ],
    };

    // 1. First-turn chat-initiated deload (deloadStatus='none', startDeload=true)
    const firstTurnOverrides: GuardrailOverride[] = [];
    const firstTurn = postProcessCoachingAdvice(
      {
        coachMessage: "Wir starten den Deload.",
        startDeload: true,
        recommendedWorkout: [
          {
            exerciseName: "Schrägbankdrücken Kurzhanteln",
            targetSets: 3,
            targetReps: "6-10",
            targetWeight: "64kg",
            targetRpe: 8.5,
          },
          {
            exerciseName: "Lat Pulldown",
            targetSets: 4,
            targetReps: "6-10",
            targetWeight: "60kg",
            targetRpe: 8.5,
          },
        ],
      },
      "planning",
      "none",
      new Set(),
      activePlan,
      {
        e1rm,
        question: "Bitte starte jetzt meine Deload-Woche.",
        overridesOut: firstTurnOverrides,
      },
    );

    expect(firstTurn.startDeload).toBe(true);
    expect(firstTurn.deloadAdjusted).toBe(true);
    expect(firstTurn.recommendedWorkout?.[0]).toMatchObject({
      targetSets: 2,
      targetWeight: "58kg",
      targetRpe: 6.5,
    });
    expect(firstTurn.recommendedWorkout?.[1]).toMatchObject({
      targetSets: 2,
      targetWeight: "55kg",
      targetRpe: 6.5,
    });

    // 2. Exact deload targets from LLM do not set deloadAdjusted
    const exactMatch = postProcessCoachingAdvice(
      {
        coachMessage: "Deload läuft.",
        recommendedWorkout: [
          {
            exerciseName: "Schrägbankdrücken Kurzhanteln",
            targetSets: 2,
            targetReps: "6-10",
            targetWeight: "58kg",
            targetRpe: 6.5,
          },
        ],
      },
      "planning",
      "active",
      new Set(),
      activePlan,
      {
        e1rm: {
          "Schrägbankdrücken Kurzhanteln": {
            ...e1rm["Schrägbankdrücken Kurzhanteln"],
            progression: {
              ...e1rm["Schrägbankdrücken Kurzhanteln"].progression!,
              action: "deload",
              reasonCode: "active_deload",
              prescribedWeightKg: 58,
              targetRpe: 6.5,
            },
          },
        },
        question: "Was trainiere ich heute?",
      },
    );
    expect(exactMatch.deloadAdjusted).toBeUndefined();

    // 3. Per-exercise prescriptionMode='user_override' vs 'standard': user_override permits 3 base sets & custom 50kg on Exercise 1 while Exercise 2 (standard) is strictly clamped to 2 sets; base trainingPlan preserves RPE 8.5
    const activeE1rm: CoachActionRequestDto["insights"]["e1rm"] = {
      ...e1rm,
      "Schrägbankdrücken Kurzhanteln": {
        ...e1rm["Schrägbankdrücken Kurzhanteln"],
        progression: {
          ...e1rm["Schrägbankdrücken Kurzhanteln"].progression!,
          action: "deload",
          reasonCode: "active_deload",
          prescribedWeightKg: 58,
          targetRpe: 6.5,
        },
      },
    };
    const scopedSets = postProcessCoachingAdvice(
      {
        coachMessage: "Angepasst.",
        recommendedWorkout: [
          {
            exerciseName: "Schrägbankdrücken Kurzhanteln",
            targetSets: 3,
            targetReps: "6-10",
            targetWeight: "58kg",
            targetRpe: 6.5,
            prescriptionMode: "user_override",
          },
          {
            exerciseName: "Lat Pulldown",
            targetSets: 4,
            targetReps: "6-10",
            targetWeight: "55kg",
            targetRpe: 6.5,
          },
        ],
        trainingPlan: {
          cycleWeeks: 2,
          sessions: [
            {
              weekNumber: 1,
              sessionLabel: "Plan A",
              focusDescription: "Build",
              exercises: [
                {
                  exerciseName: "Schrägbankdrücken Kurzhanteln",
                  targetSets: 3,
                  targetReps: "6-10",
                  targetWeight: "64kg",
                },
              ],
            },
          ],
        },
      },
      "planning",
      "active",
      new Set(),
      activePlan,
      {
        e1rm: activeE1rm,
      },
    );

    expect(scopedSets.recommendedWorkout?.[0]?.targetWeight).toBe("58kg");
    expect(scopedSets.recommendedWorkout?.[0]?.targetSets).toBe(3);
    expect(scopedSets.recommendedWorkout?.[1]?.targetSets).toBe(2);
    // Base-plan invariant: newly created trainingPlan during active deload defaults RPE to 8.5, never 6.5
    expect(scopedSets.trainingPlan?.sessions[0]?.exercises[0]?.targetRpe).toBe(8.5);
  });

  it("clamps unlogged active-plan exercises via plannedWeightLookup during active deload", () => {
    const activePlan: CoachActionRequestDto["activePlan"] = {
      createdAt: "2026-12-01T00:00:00.000Z",
      cycleWeeks: 2,
      currentWeekNumber: 2,
      nextUncompletedSessionKey: "W2-S1",
      sessions: [
        {
          weekNumber: 2,
          sessionLabel: "Einheit 4",
          focusDescription: "Push",
          exercises: [
            {
              exerciseName: "Barbell Row",
              targetSets: 3,
              targetReps: "6-10",
              targetWeight: "80kg",
            },
          ],
        },
      ],
    };

    const res = postProcessCoachingAdvice(
      {
        coachMessage: "Deload heute.",
        recommendedWorkout: [
          {
            exerciseName: "Barbell Row",
            targetSets: 3,
            targetReps: "6-10",
            targetWeight: "80kg",
            targetRpe: 8,
          },
        ],
      },
      "planning",
      "active",
      new Set(),
      activePlan,
      { e1rm: {} },
    );

    expect(res.deloadAdjusted).toBe(true);
    expect(res.recommendedWorkout?.[0]).toMatchObject({
      targetSets: 2,
      targetWeight: "72.5kg",
      targetRpe: 6.5,
    });
  });

  it("uses cleaned.trainingPlan for planning-mode deload clamping when activePlan is absent while keeping trainingPlan at working targets", () => {
    const res = postProcessCoachingAdvice(
      {
        coachMessage: "Neuer Plan erstellt, heute aber Deload.",
        trainingPlan: {
          cycleWeeks: 2,
          sessions: [
            {
              weekNumber: 1,
              sessionLabel: "Tag 1",
              focusDescription: "Upper",
              exercises: [
                {
                  exerciseName: "Barbell Row",
                  targetSets: 3,
                  targetReps: "6-10",
                  targetWeight: "80kg",
                },
              ],
            },
          ],
        },
        recommendedWorkout: [
          {
            exerciseName: "Barbell Row",
            targetSets: 3,
            targetReps: "6-10",
            targetWeight: "80kg",
            targetRpe: 8.5,
          },
        ],
      },
      "planning",
      "active",
      new Set(),
      undefined,
      { e1rm: {} },
    );

    expect(res.deloadAdjusted).toBe(true);
    expect(res.recommendedWorkout?.[0]).toMatchObject({
      targetSets: 2,
      targetWeight: "72.5kg",
      targetRpe: 6.5,
    });
    expect(res.trainingPlan?.sessions[0]?.exercises[0]).toMatchObject({
      targetSets: 3,
      targetWeight: "80kg",
      targetRpe: 8.5,
    });
  });

  it("prefers cleaned.trainingPlan over stale activePlan when clamping recommendedWorkout during mid-deload plan updates", () => {
    const staleActivePlan: CoachActionRequestDto["activePlan"] = {
      createdAt: "2026-12-01T00:00:00.000Z",
      cycleWeeks: 2,
      currentWeekNumber: 2,
      nextUncompletedSessionKey: "W2-S1",
      sessions: [
        {
          weekNumber: 2,
          sessionLabel: "Alt A",
          focusDescription: "Push",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 4,
              targetReps: "6-8",
              targetWeight: "100kg",
            },
          ],
        },
      ],
    };

    const res = postProcessCoachingAdvice(
      {
        coachMessage: "Plan im Deload angepasst.",
        trainingPlan: {
          cycleWeeks: 2,
          sessions: [
            {
              weekNumber: 1,
              sessionLabel: "Neu A",
              focusDescription: "Upper",
              exercises: [
                {
                  exerciseName: "Incline Dumbbell Press",
                  targetSets: 3,
                  targetReps: "8-10",
                  targetWeight: "60kg",
                },
              ],
            },
          ],
        },
        recommendedWorkout: [
          {
            exerciseName: "Incline Dumbbell Press",
            targetSets: 3,
            targetReps: "8-10",
            targetWeight: "60kg",
            targetRpe: 8.5,
          },
        ],
      },
      "planning",
      "active",
      new Set(),
      staleActivePlan,
      { e1rm: {} },
    );

    expect(res.deloadAdjusted).toBe(true);
    expect(res.recommendedWorkout?.[0]).toMatchObject({
      targetSets: 2,
      targetWeight: "52kg",
      targetRpe: 6.5,
    });
    expect(res.trainingPlan?.sessions[0]?.exercises[0]).toMatchObject({
      targetSets: 3,
      targetWeight: "60kg",
      targetRpe: 8.5,
    });
  });

  it("scopes pain/lighter overrides by exercise, snaps double-discounted sets upward unless explicitly reduced, and caps RPE 6.5 on weighted timed/distance lifts", () => {
    const activePlan: CoachActionRequestDto["activePlan"] = {
      createdAt: "2026-12-01T00:00:00.000Z",
      cycleWeeks: 2,
      currentWeekNumber: 2,
      nextUncompletedSessionKey: "W2-S1",
      sessions: [
        {
          weekNumber: 2,
          sessionLabel: "Einheit 4",
          focusDescription: "Upper & Carry",
          exercises: [
            {
              exerciseName: "Schrägbankdrücken Kurzhanteln",
              targetSets: 3,
              targetReps: "6-10",
              targetWeight: "64kg",
            },
            {
              exerciseName: "Lat Pulldown",
              targetSets: 3,
              targetReps: "8-10",
              targetWeight: "60kg",
            },
            {
              exerciseName: "Farmer's Carry",
              targetSets: 3,
              targetDistanceMeters: 40,
              targetWeight: "40kg",
            },
            {
              exerciseName: "Plank",
              targetSets: 2,
              targetDurationSeconds: 60,
            },
          ],
        },
      ],
    };

    // 1. prescriptionMode='pain_modified' on Schrägbankdrücken allows lighter load (50kg), while standard Lat Pulldown still snaps up (45kg -> 55kg, 1 -> 2 sets) and weighted timed lifts cap RPE at 6.5
    const painScoped = postProcessCoachingAdvice(
      {
        coachMessage: "Angepasst.",
        recommendedWorkout: [
          {
            exerciseName: "Schrägbankdrücken Kurzhanteln",
            targetSets: 2,
            targetReps: "6-10",
            targetWeight: "50kg",
            targetRpe: 6.5,
            prescriptionMode: "pain_modified",
          },
          {
            exerciseName: "Lat Pulldown",
            targetSets: 1,
            targetReps: "8-10",
            targetWeight: "45kg",
            targetRpe: 6.5,
          },
          {
            exerciseName: "Farmer's Carry",
            targetSets: 2,
            targetDistanceMeters: 40,
            targetWeight: "35kg",
            targetRpe: 8.5,
          },
          {
            exerciseName: "Plank",
            targetSets: 2,
            targetDurationSeconds: 60,
          },
        ],
      },
      "planning",
      "active",
      new Set(),
      activePlan,
      { e1rm: {} },
    );

    expect(painScoped.deloadAdjusted).toBe(true);
    expect(painScoped.recommendedWorkout?.[0]?.targetWeight).toBe("50kg");
    expect(painScoped.recommendedWorkout?.[1]).toMatchObject({
      targetSets: 2,
      targetWeight: "55kg",
    });
    expect(painScoped.recommendedWorkout?.[2]).toMatchObject({
      targetWeight: "35kg",
      targetRpe: 6.5,
    });
    expect(painScoped.recommendedWorkout?.[3]?.targetRpe).toBeUndefined();

    // 2. Explicit pain_modified 1-set reduction on Lat Pulldown is honored without overriding standard exercises
    const explicitOneSet = postProcessCoachingAdvice(
      {
        coachMessage: "Nur 1 Satz Latzug.",
        recommendedWorkout: [
          {
            exerciseName: "Schrägbankdrücken Kurzhanteln",
            targetSets: 1,
            targetReps: "6-10",
            targetWeight: "58kg",
          },
          {
            exerciseName: "Lat Pulldown",
            targetSets: 1,
            targetReps: "8-10",
            targetWeight: "55kg",
            prescriptionMode: "pain_modified",
          },
        ],
      },
      "planning",
      "active",
      new Set(),
      activePlan,
      { e1rm: {} },
    );

    expect(explicitOneSet.deloadAdjusted).toBe(true);
    expect(explicitOneSet.recommendedWorkout?.[0]?.targetSets).toBe(2);
    expect(explicitOneSet.recommendedWorkout?.[1]?.targetSets).toBe(1);
  });

  it("clears prior completedSessionKeys for structurally replaced trainingPlan during mid-deload lookup clamping", () => {
    const oldActivePlan: CoachActionRequestDto["activePlan"] = {
      createdAt: "2026-12-01T00:00:00.000Z",
      cycleWeeks: 2,
      currentWeekNumber: 1,
      sessions: [
        {
          weekNumber: 1,
          sessionLabel: "Old W1",
          focusDescription: "Push",
          exercises: [
            { exerciseName: "Bench Press", targetSets: 3, targetReps: "8", targetWeight: "80kg" },
          ],
        },
        {
          weekNumber: 1,
          sessionLabel: "Old W1B",
          focusDescription: "Pull",
          exercises: [
            { exerciseName: "Row", targetSets: 3, targetReps: "8", targetWeight: "80kg" },
          ],
        },
      ],
    };

    const res = postProcessCoachingAdvice(
      {
        coachMessage: "Neuer 1-Wochen-Plan erstellt.",
        trainingPlan: {
          cycleWeeks: 1,
          sessions: [
            {
              weekNumber: 1,
              sessionLabel: "Neu S0",
              focusDescription: "Upper A",
              exercises: [
                {
                  exerciseName: "Incline Dumbbell Press",
                  targetSets: 3,
                  targetReps: "8-10",
                  targetWeight: "60kg",
                },
              ],
            },
            {
              weekNumber: 1,
              sessionLabel: "Neu S1",
              focusDescription: "Upper B",
              exercises: [
                {
                  exerciseName: "Incline Dumbbell Press",
                  targetSets: 5,
                  targetReps: "8-10",
                  targetWeight: "70kg",
                },
              ],
            },
          ],
        },
        recommendedWorkout: [
          {
            exerciseName: "Incline Dumbbell Press",
            targetSets: 3,
            targetReps: "8-10",
            targetWeight: "60kg",
            targetRpe: 8.5,
          },
        ],
      },
      "planning",
      "active",
      new Set(["W1-S1"]),
      oldActivePlan,
      { e1rm: {} },
    );

    expect(res.deloadAdjusted).toBe(true);
    // Session 0 (3 sets @ 60kg -> 2 sets @ 52kg) governs over Session 1 (5 sets @ 70kg -> 3 sets @ 64kg) because structural replacement cleared old W1-D1 completion
    expect(res.recommendedWorkout?.[0]).toMatchObject({
      targetSets: 2,
      targetWeight: "52kg",
      targetRpe: 6.5,
    });
  });

  it("wraps recordPlanLookups to sessions[0] on non-structural mid-deload updates when all sessions are completed, and keeps upper set clamp on numeric set reductions", () => {
    const activePlan: CoachActionRequestDto["activePlan"] = {
      createdAt: "2026-12-01T00:00:00.000Z",
      cycleWeeks: 1,
      currentWeekNumber: 1,
      sessions: [
        {
          weekNumber: 1,
          sessionLabel: "S0",
          focusDescription: "Upper A",
          exercises: [
            {
              exerciseName: "Incline Dumbbell Press",
              targetSets: 3,
              targetReps: "8-10",
              targetWeight: "60kg",
            },
          ],
        },
        {
          weekNumber: 1,
          sessionLabel: "S1",
          focusDescription: "Upper B",
          exercises: [
            {
              exerciseName: "Incline Dumbbell Press",
              targetSets: 5,
              targetReps: "8-10",
              targetWeight: "70kg",
            },
            {
              exerciseName: "Lat Pulldown",
              targetSets: 3,
              targetReps: "8-10",
              targetWeight: "60kg",
            },
          ],
        },
      ],
    };

    // 1. Non-structural update with all sessions already completed wraps priority to sessions[0] (3 sets @ 60kg -> 2 sets @ 52kg)
    const wrappedUpdate = postProcessCoachingAdvice(
      {
        coachMessage: "Deload Session 0 wiederholt.",
        trainingPlan: {
          cycleWeeks: 1,
          sessions: activePlan.sessions,
        },
        recommendedWorkout: [
          {
            exerciseName: "Incline Dumbbell Press",
            targetSets: 3,
            targetReps: "8-10",
            targetWeight: "60kg",
          },
        ],
      },
      "planning",
      "active",
      new Set(["W1-S1", "W1-S2"]),
      activePlan,
      { e1rm: {} },
    );

    expect(wrappedUpdate.deloadAdjusted).toBe(true);
    expect(wrappedUpdate.recommendedWorkout?.[0]).toMatchObject({
      targetSets: 2,
      targetWeight: "52kg",
      targetRpe: 6.5,
    });

    // 2. pain_modified caps upward at deload target (sets <= 2, weight <= 55kg, RPE <= 6.5) while permitting lower values
    const painUpperClamp = postProcessCoachingAdvice(
      {
        coachMessage: "Angepasst.",
        recommendedWorkout: [
          {
            exerciseName: "Lat Pulldown",
            targetSets: 4,
            targetReps: "8-10",
            targetWeight: "60kg",
            targetRpe: 8,
            prescriptionMode: "pain_modified",
          },
        ],
      },
      "planning",
      "active",
      new Set(),
      activePlan,
      { e1rm: {} },
    );

    expect(painUpperClamp.deloadAdjusted).toBe(true);
    expect(painUpperClamp.recommendedWorkout?.[0]).toMatchObject({
      targetSets: 2,
      targetWeight: "55kg",
      targetRpe: 6.5,
    });

    // Omitted targetWeight under pain_modified stays omitted instead of injecting deloadTargetKg
    const painBodyweight = postProcessCoachingAdvice(
      {
        coachMessage: "Ohne Zusatzgewicht wegen Schulter.",
        recommendedWorkout: [
          {
            exerciseName: "Lat Pulldown",
            targetSets: 1,
            targetReps: "8-10",
            targetRpe: 6,
            prescriptionMode: "pain_modified",
          },
        ],
      },
      "planning",
      "active",
      new Set(),
      activePlan,
    );
    expect(painBodyweight.deloadAdjusted).toBeUndefined();
    expect(painBodyweight.recommendedWorkout?.[0]?.targetWeight).toBeUndefined();

    // 3. Standard mode enforces deterministic deload targets regardless of free-text phrasing
    const e1rmForDeload: CoachActionRequestDto["insights"]["e1rm"] = {
      "Lat Pulldown": {
        e1rm: 80,
        trend: [80],
        trendDates: ["2026-12-10"],
        plateau: false,
        rpeOverloadReady: false,
        targetWeightHyp: null,
        targetWeightStr: null,
        swapRecommended: false,
        progressionIncrementKg: 2.5,
        progression: {
          action: "deload",
          reasonCode: "active_deload",
          lastWeightKg: 64,
          lastReps: [8, 8, 8],
          targetRepMin: 8,
          targetRepMax: 10,
          targetRpe: 6.5,
          stepKg: 2.5,
          prescribedWeightKg: 57.5,
          allowWeightIncrease: false,
          isIsolation: false,
          adherence: { status: "no_prior_target" },
        },
      },
    };
    const doubleDiscountedAdvice = {
      coachMessage: "Angepasst.",
      recommendedWorkout: [
        {
          exerciseName: "Lat Pulldown",
          targetSets: 1,
          targetReps: "8-10",
          targetWeight: "50kg",
        },
      ],
    };

    for (const q of [
      "No pain today",
      "Don't make it lighter",
      "Keine Schmerzen heute",
      "Kein Knieschmerz, aber Schulter tut weh",
    ]) {
      const clamped = postProcessCoachingAdvice(
        doubleDiscountedAdvice,
        "planning",
        "active",
        new Set(),
        activePlan,
        { e1rm: e1rmForDeload, question: q },
      );
      expect(clamped.deloadAdjusted).toBe(true);
      expect(clamped.recommendedWorkout?.[0]?.targetWeight).toBe("57.5kg");
      expect(clamped.recommendedWorkout?.[0]?.targetSets).toBe(2);
    }

    // 4. Explicit pain_modified permits lower weight and fewer sets cleanly without regexes
    const painModified = postProcessCoachingAdvice(
      {
        coachMessage: "Schonend angepasst.",
        recommendedWorkout: [
          {
            exerciseName: "Lat Pulldown",
            targetSets: 1,
            targetReps: "8-10",
            targetWeight: "50kg",
            targetRpe: 6,
            prescriptionMode: "pain_modified",
          },
        ],
      },
      "planning",
      "active",
      new Set(),
      activePlan,
      { e1rm: e1rmForDeload },
    );
    expect(painModified.deloadAdjusted).toBeUndefined();
    expect(painModified.recommendedWorkout?.[0]).toMatchObject({
      targetSets: 1,
      targetWeight: "50kg",
      targetRpe: 6,
    });

    // 5. Mid-deload trainingPlan without explicit recommendedWorkout (backfill) projects deload
    // recommendedWorkout cleanly without falsely flagging deloadAdjusted=true, and restores any
    // leaked deload RPE/weight inside the persisted base trainingPlan
    const midDeloadPlanResponse = postProcessCoachingAdvice(
      {
        coachMessage: "Plan aktualisiert.",
        trainingPlan: {
          cycleWeeks: 2,
          sessions: [
            {
              weekNumber: 1,
              sessionLabel: "Pull A",
              focusDescription: "Back",
              exercises: [
                {
                  exerciseName: "Lat Pulldown",
                  targetSets: 3,
                  targetReps: "8-10",
                  targetWeight: "57.5kg",
                  targetRpe: 6.5,
                },
              ],
            },
          ],
        },
      },
      "planning",
      "active",
      new Set(),
      undefined,
      { e1rm: e1rmForDeload },
    );

    expect(midDeloadPlanResponse.trainingPlan?.sessions[0]?.exercises[0]).toMatchObject({
      exerciseName: "Lat Pulldown",
      targetSets: 3,
      targetWeight: "64kg",
      targetRpe: 8.5,
    });
    expect(midDeloadPlanResponse.recommendedWorkout?.[0]).toMatchObject({
      exerciseName: "Lat Pulldown",
      targetSets: 2,
      targetWeight: "57.5kg",
      targetRpe: 6.5,
    });
    expect(midDeloadPlanResponse.deloadAdjusted).toBeUndefined();

    // 6. Mid-deload trainingPlan update against an existing activePlan restores leaked deload
    // targetSets (2 -> 4) and leaked unlogged targetWeight (55kg -> 60kg) back to base plan targets
    const priorActivePlan: CoachActionRequestDto["activePlan"] = {
      createdAt: "2026-12-01T00:00:00.000Z",
      cycleWeeks: 2,
      currentWeekNumber: 2,
      nextUncompletedSessionKey: "W2-S1",
      sessions: [
        {
          weekNumber: 2,
          sessionLabel: "Arms",
          focusDescription: "Push",
          exercises: [
            {
              exerciseName: "Cable Pushdown",
              targetSets: 4,
              targetReps: "10-12",
              targetWeight: "60kg",
              targetRpe: 8.5,
            },
          ],
        },
      ],
    };
    const leakedPlanUpdate = postProcessCoachingAdvice(
      {
        coachMessage: "Plan aktualisiert.",
        trainingPlan: {
          cycleWeeks: 2,
          sessions: [
            {
              weekNumber: 2,
              sessionLabel: "Arms",
              focusDescription: "Push",
              exercises: [
                {
                  exerciseName: "Cable Pushdown",
                  targetSets: 2,
                  targetReps: "10-12",
                  targetWeight: "55kg",
                  targetRpe: 6.5,
                },
              ],
            },
          ],
        },
      },
      "planning",
      "active",
      new Set(),
      priorActivePlan,
      { e1rm: {} },
    );
    expect(leakedPlanUpdate.trainingPlan?.sessions[0]?.exercises[0]).toMatchObject({
      exerciseName: "Cable Pushdown",
      targetSets: 4,
      targetWeight: "60kg",
      targetRpe: 8.5,
    });

    // 7. Omitting targetWeight on weighted exercises during deload backfills deterministic deload
    // targetWeight (57.5kg from progression, 55kg from plannedWeightLookup) with deloadAdjusted=true,
    // while leaving pure timed exercises (Plank) without targetWeight
    const omittedWeightDeload = postProcessCoachingAdvice(
      {
        coachMessage: "Deload-Einheit.",
        recommendedWorkout: [
          { exerciseName: "Lat Pulldown", targetSets: 2, targetReps: "8-10" },
          { exerciseName: "Cable Pushdown", targetSets: 2, targetReps: "10-12" },
          { exerciseName: "Plank", targetSets: 2, targetDurationSeconds: 60 },
        ],
      },
      "planning",
      "active",
      new Set(),
      priorActivePlan,
      { e1rm: e1rmForDeload },
    );
    expect(omittedWeightDeload.deloadAdjusted).toBe(true);
    expect(omittedWeightDeload.recommendedWorkout?.[0]?.targetWeight).toBe("57.5kg");
    expect(omittedWeightDeload.recommendedWorkout?.[1]?.targetWeight).toBe("55kg");
    expect(omittedWeightDeload.recommendedWorkout?.[2]?.targetWeight).toBeUndefined();

    // 8. Explicit user_override on trainingPlan preserves 2 sets while still restoring leaked weight/RPE
    const explicitReducedPlanSets = postProcessCoachingAdvice(
      {
        coachMessage: "Plan auf 2 Sätze angepasst.",
        trainingPlan: {
          cycleWeeks: 2,
          sessions: [
            {
              weekNumber: 2,
              sessionLabel: "Arms",
              focusDescription: "Push",
              exercises: [
                {
                  exerciseName: "Cable Pushdown",
                  targetSets: 2,
                  targetReps: "10-12",
                  targetWeight: "55kg",
                  targetRpe: 6.5,
                  prescriptionMode: "user_override",
                },
              ],
            },
          ],
        },
      },
      "planning",
      "active",
      new Set(),
      priorActivePlan,
      { e1rm: {} },
    );
    expect(explicitReducedPlanSets.trainingPlan?.sessions[0]?.exercises[0]).toMatchObject({
      exerciseName: "Cable Pushdown",
      targetSets: 2,
      targetWeight: "60kg",
      targetRpe: 8.5,
    });

    // 9. Omitted targetWeight on weighted bodyweight exercises preserves the "BW + " prefix
    const bwPlusPlan: CoachActionRequestDto["activePlan"] = {
      createdAt: "2026-12-01T00:00:00.000Z",
      cycleWeeks: 1,
      currentWeekNumber: 1,
      nextUncompletedSessionKey: "W1-S1",
      sessions: [
        {
          weekNumber: 1,
          sessionLabel: "Upper",
          focusDescription: "Push",
          exercises: [
            {
              exerciseName: "Weighted Dips",
              targetSets: 3,
              targetReps: "8-10",
              targetWeight: "BW + 20kg",
            },
          ],
        },
      ],
    };
    const omittedBwPlusWeight = postProcessCoachingAdvice(
      {
        coachMessage: "Deload-Einheit.",
        recommendedWorkout: [{ exerciseName: "Weighted Dips", targetSets: 2, targetReps: "8-10" }],
      },
      "planning",
      "active",
      new Set(),
      bwPlusPlan,
      { e1rm: {} },
    );
    expect(omittedBwPlusWeight.deloadAdjusted).toBe(true);
    expect(omittedBwPlusWeight.recommendedWorkout?.[0]?.targetWeight).toBe("BW + 17.5kg");
  });

  it("guards recordPlanLookups against falling back to W1-S1 during off_plan sessions and matches W{w}-S{n} keys", () => {
    const activePlan: CoachActionRequestDto["activePlan"] = {
      createdAt: "2026-12-01T00:00:00.000Z",
      cycleWeeks: 1,
      currentWeekNumber: 1,
      sessions: [
        {
          id: "W1-S1",
          weekNumber: 1,
          sessionLabel: "Push",
          focusDescription: "Chest",
          exercises: [
            { exerciseName: "Bench Press", targetSets: 5, targetReps: "8", targetWeight: "100kg" },
          ],
        },
        {
          id: "W1-S2",
          weekNumber: 1,
          sessionLabel: "Pull",
          focusDescription: "Back",
          exercises: [
            { exerciseName: "Barbell Row", targetSets: 3, targetReps: "8", targetWeight: "80kg" },
          ],
        },
      ],
    };

    // During off_plan in active deload, an ad-hoc Bench Press with 2 sets must NOT be forced to W1-S1's 5->3 deload sets
    const offPlanDeload = postProcessCoachingAdvice(
      {
        coachMessage: "Freies Deload-Workout.",
        recommendedWorkout: [
          {
            exerciseName: "Bench Press",
            targetSets: 2,
            targetReps: "8",
            targetWeight: "90kg",
            targetRpe: 6.5,
          },
        ],
      },
      "planning",
      "active",
      new Set(),
      activePlan,
      { e1rm: {}, sessionSelection: "off_plan" },
    );
    expect(offPlanDeload.recommendedWorkout?.[0]?.targetSets).toBe(2);

    // Dual-key backfill matches W1-S1 in completedSessionKeys and picks W1-S2
    const backfilled = postProcessCoachingAdvice(
      {
        coachMessage: "Updated plan",
        trainingPlan: {
          cycleWeeks: 1,
          sessions: [
            {
              weekNumber: 1,
              sessionLabel: "Push",
              focusDescription: "Chest",
              exercises: [{ exerciseName: "Bench Press", targetSets: 5, targetReps: "8" }],
            },
            {
              weekNumber: 1,
              sessionLabel: "Pull",
              focusDescription: "Back",
              exercises: [{ exerciseName: "Barbell Row", targetSets: 3, targetReps: "8" }],
            },
          ],
        },
      },
      "planning",
      "none",
      new Set(["W1-S1"]),
      activePlan,
    );
    expect(backfilled.recommendedWorkout?.[0]?.exerciseName).toBe("Barbell Row");
  });

  it("classifies compounds before empty secondaryMuscles, clamps superset rests symmetrically, strips orphan supersets, and strips recommendedWorkout on execution-mode PlanProposals", () => {
    const res = postProcessCoachingAdvice(
      {
        coachMessage: "2-Wochen-Plan Vorschlag.",
        trainingPlan: {
          cycleWeeks: 2,
          sessions: [
            {
              weekNumber: 1,
              sessionLabel: "Tag 1",
              focusDescription: "Upper + Hinge",
              exercises: [
                {
                  // Empty secondaryMuscles on heavy RDL must STILL clamp to >=120s straight compound rest (not 90s!)
                  exerciseName: "Rumänische Deadlifts",
                  targetSets: 3,
                  targetReps: "8-10",
                  restSeconds: 90,
                  secondaryMuscles: [],
                  movementPattern: "compound_hinge",
                },
                {
                  // French Press must stay isolation (60-120s) via movementPattern regardless of language
                  exerciseName: "French Press",
                  targetSets: 3,
                  targetReps: "10-12",
                  restSeconds: 60,
                  movementPattern: "isolation",
                },
                {
                  // Valid superset pair: compound clamps 30s -> 60s and 180s -> 120s
                  exerciseName: "Bench Press",
                  targetSets: 3,
                  targetReps: "8-10",
                  restSeconds: 30,
                  supersetId: "A",
                  movementPattern: "compound_push",
                },
                {
                  exerciseName: "Seated Cable Row",
                  targetSets: 3,
                  targetReps: "8-10",
                  restSeconds: 180,
                  supersetId: "A",
                  movementPattern: "compound_pull",
                },
                {
                  // Valid isolation superset pair: clamps 20s -> 35s and 120s -> 75s
                  exerciseName: "Incline Bench Curl",
                  targetSets: 3,
                  targetReps: "10-15",
                  restSeconds: 20,
                  supersetId: "B",
                  movementPattern: "isolation",
                },
                {
                  exerciseName: "Cable Lateral Raise",
                  targetSets: 3,
                  targetReps: "10-15",
                  restSeconds: 120,
                  supersetId: "B",
                  movementPattern: "isolation",
                },
                {
                  // Orphan supersetId ("Z" alone) is stripped and falls back to straight compound rest (>=120s)
                  exerciseName: "Pull-Ups",
                  targetSets: 3,
                  targetReps: "8-10",
                  restSeconds: 60,
                  supersetId: "Z",
                  movementPattern: "compound_pull",
                },
                {
                  // Rep-based core accessory keeps 60s rest instead of being clamped up to 120s compound rest
                  exerciseName: "Hanging Leg Raise",
                  targetSets: 3,
                  targetReps: "10-15",
                  restSeconds: 60,
                  movementPattern: "core",
                },
              ],
            },
          ],
        },
        recommendedWorkout: [
          { exerciseName: "Bench Press", targetSets: 3, targetReps: "8-10", restSeconds: 60 },
        ],
      },
      "planning",
      "none",
      new Set(),
      undefined,
      { mode: "execution" },
    );

    // Unconfirmed execution-mode PlanProposal must NOT emit or backfill recommendedWorkout
    expect(res.recommendedWorkout).toBeUndefined();

    const exercises = res.trainingPlan?.sessions[0]?.exercises ?? [];
    expect(exercises[0]?.restSeconds).toBe(120); // RDL compound floor
    expect(exercises[1]?.restSeconds).toBe(60); // French Press stays isolation
    expect(exercises[2]?.restSeconds).toBe(60); // Valid APS compound floor
    expect(exercises[3]?.restSeconds).toBe(120); // Valid APS compound ceiling
    expect(exercises[4]?.restSeconds).toBe(35); // Valid APS isolation floor (Incline Bench Curl)
    expect(exercises[5]?.restSeconds).toBe(75); // Valid APS isolation ceiling
    expect(exercises[6]?.supersetId).toBeUndefined(); // Orphan stripped
    expect(exercises[6]?.restSeconds).toBe(120); // Reverted to straight compound floor
    expect(exercises[7]?.restSeconds).toBe(60); // Core accessory keeps short hypertrophy rest
  });
});
