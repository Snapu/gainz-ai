import { describe, expect, it } from "vitest";
import {
  type GuardrailOverride,
  postProcessCoachingAdvice,
  userExplicitlyRequestedHeavierWeight,
} from "./postProcess";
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
      },
      {
        exerciseName: "Bench Press",
        targetSets: 3,
        targetReps: "5",
        restSeconds: 120,
      },
      {
        exerciseName: "Squat",
        targetSets: 3,
        targetReps: "8-12",
        restSeconds: 200,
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
            dayOfWeek: 3,
            weekNumber: 1,
            sessionLabel: "Day 2",
            focusDescription: "Chest",
            exercises: [{ exerciseName: "Bench Press", targetSets: 3, targetReps: "8" }],
          },
          {
            dayOfWeek: 1,
            weekNumber: 1,
            sessionLabel: "Day 1",
            focusDescription: "Legs",
            exercises: [{ exerciseName: "Squat", targetSets: 3, targetReps: "5" }],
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
      new Set(["W1-D1"]),
    );
    expect(nextInQueue.recommendedWorkout?.[0]?.exerciseName).toBe("Bench Press");

    const oldActivePlan: CoachActionRequestDto["activePlan"] = {
      createdAt: "2026-10-01T00:00:00.000Z",
      cycleWeeks: 1,
      currentWeekNumber: 1,
      sessions: [
        {
          dayOfWeek: 1,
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
      new Set(["W1-D1"]),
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
            dayOfWeek: 1,
            weekNumber: 1,
            sessionLabel: "Push",
            focusDescription: "Chest",
            exercises: [{ exerciseName: "Bench Press", targetSets: 3, targetReps: "8" }],
          },
          {
            // Collides with dayOfWeek: 1 -> normalized to W1-D2 cleanly
            dayOfWeek: 1,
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
          dayOfWeek: 1,
          weekNumber: 1,
          sessionLabel: "Push",
          focusDescription: "Chest",
          exercises: [{ exerciseName: "Bench Press", targetSets: 3, targetReps: "8" }],
        },
        {
          dayOfWeek: 2,
          weekNumber: 1,
          sessionLabel: "Pull",
          focusDescription: "Back",
          exercises: [{ exerciseName: "Barbell Row", targetSets: 3, targetReps: "8" }],
        },
      ],
    };

    const nextAfterCollisionShift = postProcessCoachingAdvice(
      collidingPlanAdvice,
      "planning",
      "none",
      new Set(["W1-D1"]),
      matchingActivePlan,
    );
    expect(nextAfterCollisionShift.recommendedWorkout?.[0]?.exerciseName).toBe("Barbell Row");

    const eightSessionWeekAdvice: CoachingAdvice = {
      coachMessage: "Overstuffed week capped cleanly.",
      trainingPlan: {
        cycleWeeks: 9,
        sessions: Array.from({ length: 8 }, (_, idx) => ({
          dayOfWeek: 1,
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
    expect(new Set(capped.trainingPlan?.sessions.map((s) => s.dayOfWeek)).size).toBe(7);

    const collidingRestored = postProcessCoachingAdvice(collidingPlanAdvice, "planning", "none");
    expect(collidingRestored.trainingPlan?.sessions.map((s) => s.dayOfWeek)).toEqual([1, 2]);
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
    expect(userExplicitlyRequestedHeavierWeight(skepticalQuestion)).toBe(false);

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

    // Explicit heavier-weight request bypasses clamp
    const explicitRequest = "Bitte mach Bankdrücken heute schwerer!";
    expect(userExplicitlyRequestedHeavierWeight(explicitRequest)).toBe(true);
    const notClamped = postProcessCoachingAdvice(advice, "planning", "none", new Set(), undefined, {
      e1rm,
      question: explicitRequest,
    });
    expect(notClamped.recommendedWorkout?.[0]?.targetWeight).toBe("80.5kg");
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

    expect(userExplicitlyRequestedHeavierWeight("Ich will nicht mehr Gewicht")).toBe(false);
    expect(userExplicitlyRequestedHeavierWeight("Why did you increase to a higher weight?")).toBe(
      false,
    );
    expect(userExplicitlyRequestedHeavierWeight("Erhöhe Bankdrücken auf mehr Gewicht")).toBe(true);

    const overrides: GuardrailOverride[] = [];
    const advice: CoachingAdvice = {
      coachMessage: "Plan",
      recommendedWorkout: [
        {
          exerciseName: "Bankdrücken",
          targetSets: 3,
          targetReps: "6-10",
          targetWeight: "2 × 42 kg", // pair notation 84kg -> clamped to 78kg unless allowed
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
            dayOfWeek: 1,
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
            dayOfWeek: 1,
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

    // Negation does NOT bypass pair-notation clamp, and Week 2 in trainingPlan stays 80.5kg without duplicate overrides
    const clampedAll = postProcessCoachingAdvice(advice, "planning", "none", new Set(), undefined, {
      e1rm,
      question: "Ich will nicht mehr Gewicht",
      overridesOut: overrides,
    });
    expect(clampedAll.recommendedWorkout?.[0]?.targetWeight).toBe("78kg");
    expect(clampedAll.recommendedWorkout?.[1]?.targetWeight).toBe("70kg");
    expect(clampedAll.trainingPlan?.sessions[1]?.exercises[0]?.targetWeight).toBe("80.5kg");
    expect(overrides).toHaveLength(2);

    // Explicit per-exercise request unlocks ONLY Bankdrücken, keeping Seated Cable Row clamped
    const scoped = postProcessCoachingAdvice(advice, "planning", "none", new Set(), undefined, {
      e1rm,
      question: "Erhöhe Bankdrücken auf mehr Gewicht",
    });
    expect(scoped.recommendedWorkout?.[0]?.targetWeight).toBe("2 × 42 kg");
    expect(scoped.recommendedWorkout?.[1]?.targetWeight).toBe("70kg");
  });

  it("handles weighted bodyweight (BW + 25kg), polite questions, substring scoping (Incline Bench Press vs Bench Press), and German isolations", () => {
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

    expect(userExplicitlyRequestedHeavierWeight("Can we make Bench Press heavier?")).toBe(true);
    expect(
      userExplicitlyRequestedHeavierWeight("Können wir Bankdrücken heute schwerer machen?"),
    ).toBe(true);
    expect(userExplicitlyRequestedHeavierWeight("Kannst du Bankdrücken schwerer machen?")).toBe(
      true,
    );
    expect(userExplicitlyRequestedHeavierWeight("Könnten wir mehr Gewicht nehmen?")).toBe(true);
    expect(userExplicitlyRequestedHeavierWeight("Why did you make Bench Press heavier?")).toBe(
      false,
    );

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
          restSeconds: 150,
        },
        {
          exerciseName: "Bizepscurls",
          targetSets: 3,
          targetReps: "10-12",
          restSeconds: 60,
        },
        {
          exerciseName: "Kabelzug Flys",
          targetSets: 3,
          targetReps: "12-15",
          restSeconds: 60,
        },
      ],
    };

    const result = postProcessCoachingAdvice(advice, "planning", "none", new Set(), undefined, {
      e1rm,
      question: "Can we make Incline Bench Press heavier?",
    });

    expect(result.recommendedWorkout?.[0]?.targetWeight).toBe("BW + 20kg");
    // Incline Bench Press unlocked, flat Bench Press stays clamped!
    expect(result.recommendedWorkout?.[1]?.targetWeight).toBe("78kg");
    expect(result.recommendedWorkout?.[2]?.targetWeight).toBe("67.5kg");
    // German compound isolations preserve 60s rest
    expect(result.recommendedWorkout?.[3]?.restSeconds).toBe(60);
    expect(result.recommendedWorkout?.[4]?.restSeconds).toBe(60);
  });
});
