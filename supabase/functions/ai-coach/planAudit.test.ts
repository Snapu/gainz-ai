import { describe, expect, it } from "vitest";
import {
  buildCycleAuditAndPreviousCycleSections,
  validateTrainingPlanIntegrity,
} from "./planAudit.ts";
import type { CoachActionRequestDto, PlannedSession } from "./schemas.ts";

function makeValidFiveDayWeek(weekNumber: number): PlannedSession[] {
  return [
    {
      weekNumber,
      sessionLabel: `Woche ${weekNumber} — Einheit 1: Oberkörper A`,
      focusDescription: "Fokus auf Brust, Rücken und Schultern",
      exercises: [
        {
          exerciseName: "Barbell Bench Press",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 8,
          targetRepsMax: 10,
          primaryMuscle: "Chest",
        },
        {
          exerciseName: "Pull-Up",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 6,
          targetRepsMax: 8,
          primaryMuscle: "Lats",
        },
        {
          exerciseName: "Cable Row",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 10,
          targetRepsMax: 12,
          primaryMuscle: "Upper Back",
        },
        {
          exerciseName: "Cable Lateral Raise",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 12,
          targetRepsMax: 15,
          primaryMuscle: "Side Delts",
        },
      ],
    },
    {
      weekNumber,
      sessionLabel: `Woche ${weekNumber} — Einheit 2: Unterkörper A`,
      focusDescription: "Fokus auf Beine, Quads und Rumpf",
      exercises: [
        {
          exerciseName: "Barbell Squat",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 6,
          targetRepsMax: 8,
          primaryMuscle: "Quads",
        },
        {
          exerciseName: "Barbell Romanian Deadlift",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 8,
          targetRepsMax: 10,
          primaryMuscle: "Hamstrings",
        },
        {
          exerciseName: "Bulgarian Split Squat",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 10,
          targetRepsMax: 12,
          primaryMuscle: "Quads",
        },
        {
          exerciseName: "Hanging Leg Raise",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 10,
          targetRepsMax: 15,
          primaryMuscle: "Abs",
        },
      ],
    },
    {
      weekNumber,
      sessionLabel: `Woche ${weekNumber} — Einheit 3: Push`,
      focusDescription: "Brust, Schultern und Trizeps",
      exercises: [
        {
          exerciseName: "Barbell Overhead Press",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 6,
          targetRepsMax: 8,
          primaryMuscle: "Front Delts",
        },
        {
          exerciseName: "Dip",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 8,
          targetRepsMax: 12,
          primaryMuscle: "Chest",
        },
        {
          exerciseName: "Cable Crossover",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 12,
          targetRepsMax: 15,
          primaryMuscle: "Chest",
        },
        {
          exerciseName: "Cable Tricep Pushdown",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 10,
          targetRepsMax: 12,
          primaryMuscle: "Triceps",
        },
      ],
    },
    {
      weekNumber,
      sessionLabel: `Woche ${weekNumber} — Einheit 4: Pull`,
      focusDescription: "Rücken, hintere Schulter und Bizeps",
      exercises: [
        {
          exerciseName: "Barbell Row",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 8,
          targetRepsMax: 10,
          primaryMuscle: "Upper Back",
        },
        {
          exerciseName: "Lat Pulldown",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 8,
          targetRepsMax: 12,
          primaryMuscle: "Lats",
        },
        {
          exerciseName: "Face Pull",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 12,
          targetRepsMax: 15,
          primaryMuscle: "Upper Back",
        },
        {
          exerciseName: "Cable Bicep Curl",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 10,
          targetRepsMax: 12,
          primaryMuscle: "Biceps",
        },
      ],
    },
    {
      weekNumber,
      sessionLabel: `Woche ${weekNumber} — Einheit 5: Unterkörper B`,
      focusDescription: "Fokus auf Beinbeuger, Gesäß und Waden",
      exercises: [
        {
          exerciseName: "Barbell Romanian Deadlift",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 8,
          targetRepsMax: 10,
          primaryMuscle: "Hamstrings",
        },
        {
          exerciseName: "Front Squat",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 8,
          targetRepsMax: 10,
          primaryMuscle: "Quads",
        },
        {
          exerciseName: "Barbell Hip Thrust",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 10,
          targetRepsMax: 12,
          primaryMuscle: "Glutes",
        },
        {
          exerciseName: "Standing Barbell Calf Raise",
          targetSets: 3,
          targetMetric: "reps" as const,
          targetRepsMin: 12,
          targetRepsMax: 15,
          primaryMuscle: "Calves",
        },
      ],
    },
  ];
}

function makeBaseDto(overrides: Partial<CoachActionRequestDto> = {}): CoachActionRequestDto {
  return {
    action: "coach",
    mode: "planning",
    muscleGroups: [
      "Chest",
      "Lats",
      "Upper Back",
      "Front Delts",
      "Side Delts",
      "Biceps",
      "Triceps",
      "Quads",
      "Hamstrings",
      "Glutes",
      "Calves",
      "Abs",
    ],
    locale: "de-DE",
    localDate: "2026-12-29",
    nowIso: "2026-12-29T14:45:00.000Z",
    workoutPhase: "planning",
    workoutStatus: "Not started",
    sessionStartBoundaryMs: Date.parse("2026-12-29T04:00:00.000Z"),
    userProfile: {
      fitnessGoal: ["build_muscle"],
      fitnessLevel: "beginner",
      workoutDaysPerWeek: 5,
      workoutDurationMinutes: 60,
      equipmentAccess: ["barbell_rack", "bench", "cable_machine", "pull_up_bar", "dip_bar"],
    },
    insights: {
      acwr: null,
      deloadStatus: "none",
      deloadEndsAt: null,
      deloadTimeRemainingMs: null,
      deloadTriggerSnapshot: null,
      fatigue: {
        shouldDeload: false,
        hasSufficientHistory: false,
        decliningExercises: 0,
        riskScore: 0,
        loadWindow: {
          sets: {
            weekMinus3: 0,
            weekMinus2: 0,
            weekMinus1: 0,
            current: 0,
            prior3WeekAvg: 0,
            ratioVsPriorAvg: null,
          },
          tonnage: {
            weekMinus3: 0,
            weekMinus2: 0,
            weekMinus1: 0,
            current: 0,
            prior3WeekAvg: 0,
            ratioVsPriorAvg: null,
          },
        },
      },
      muscleGroups: {},
      e1rm: {},
    },
    recentLogs: [],
    trainingSummaries: [],
    previousMessages: [],
    ...overrides,
  };
}

describe("validateTrainingPlanIntegrity", () => {
  it("accepts a well-structured 2-week 5-day hypertrophy plan with Week 2 mirroring Week 1", () => {
    const plan = {
      cycleWeeks: 2,
      sessions: [...makeValidFiveDayWeek(1), ...makeValidFiveDayWeek(2)],
    };
    const result = validateTrainingPlanIntegrity(plan, {
      workoutDaysPerWeek: 5,
      workoutDurationMinutes: 60,
      fitnessGoal: ["build_muscle"],
    });
    expect(result).toMatchObject({
      ok: true,
      hardOk: true,
      violations: [],
      hardViolations: [],
      softViolations: [],
    });
  });

  it("rejects the exact production Plan #2 incident (upper-body lifts on Unterkörper & Rumpf + 4 recycled exercises across 5 days)", () => {
    const brokenWeek = (weekNumber: number): PlannedSession[] => [
      {
        weekNumber,
        sessionLabel: `Woche ${weekNumber} — Einheit 1: Push & Pull Basis`,
        focusDescription: "Fokus auf Brust, Rücken und mechanische Grundspannung.",
        exercises: [
          {
            exerciseName: "Barbell Bench Press",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Dip",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 12,
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Pull-Up",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 8,
            primaryMuscle: "Lats",
          },
          {
            exerciseName: "Cable Row",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 10,
            targetRepsMax: 12,
            primaryMuscle: "Upper Back",
          },
        ],
      },
      {
        weekNumber,
        sessionLabel: `Woche ${weekNumber} — Einheit 2: Unterkörper & Rumpf`,
        focusDescription: "Fokus auf Beine und Stabilität.",
        sessionFocus: "lower",
        exercises: [
          {
            exerciseName: "Barbell Bench Press",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Cable Row",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 10,
            targetRepsMax: 12,
            primaryMuscle: "Upper Back",
          },
        ],
      },
      {
        weekNumber,
        sessionLabel: `Woche ${weekNumber} — Einheit 3: Oberkörper Hypertrophie`,
        focusDescription: "Volumen für Brust und Rücken.",
        exercises: [
          {
            exerciseName: "Pull-Up",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 8,
            primaryMuscle: "Lats",
          },
          {
            exerciseName: "Dip",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 12,
            primaryMuscle: "Chest",
          },
        ],
      },
      {
        weekNumber,
        sessionLabel: `Woche ${weekNumber} — Einheit 4: Kraftfokus`,
        focusDescription: "Schwerere Sätze im Grundübungsbereich.",
        exercises: [
          {
            exerciseName: "Barbell Bench Press",
            targetSets: 4,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 8,
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Pull-Up",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 8,
            primaryMuscle: "Lats",
          },
        ],
      },
      {
        weekNumber,
        sessionLabel: `Woche ${weekNumber} — Einheit 5: Ganzkörper Abschluss`,
        focusDescription: "Ausgiebiger Abschluss der Woche.",
        exercises: [
          {
            exerciseName: "Cable Row",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 10,
            targetRepsMax: 12,
            primaryMuscle: "Upper Back",
          },
          {
            exerciseName: "Dip",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 12,
            primaryMuscle: "Chest",
          },
        ],
      },
    ];

    const result = validateTrainingPlanIntegrity(
      { cycleWeeks: 2, sessions: [...brokenWeek(1), ...brokenWeek(2)] },
      { workoutDaysPerWeek: 5, workoutDurationMinutes: 60, fitnessGoal: ["build_muscle"] },
    );

    expect(result.ok).toBe(false);
    expect(result.violations).toContain("focus_muscle_mismatch");
    expect(result.violations).toContain("intra_week_duplicate_sessions");
    expect(result.violations).toContain("under_dosed_resistance_session");
  });

  it("rejects the exact production Plan #1 incident (2-exercise / 6-set sessions on Days 2-5)", () => {
    const plan1Week = (weekNumber: number): PlannedSession[] => [
      {
        weekNumber,
        sessionLabel: "Oberkörper A",
        focusDescription: "Brust & Rücken",
        exercises: [
          {
            exerciseName: "Barbell Bench Press",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 10,
          },
          {
            exerciseName: "Pull-Up",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 8,
          },
          {
            exerciseName: "Cable Row",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 10,
            targetRepsMax: 12,
          },
          {
            exerciseName: "Dip",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 12,
          },
        ],
      },
      {
        weekNumber,
        sessionLabel: "Unterkörper A",
        focusDescription: "Beine",
        exercises: [
          {
            exerciseName: "Barbell Squat",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 8,
          },
          {
            exerciseName: "Barbell Romanian Deadlift",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 10,
          },
        ],
      },
      {
        weekNumber,
        sessionLabel: "Push",
        focusDescription: "Schultern & Brust",
        exercises: [
          {
            exerciseName: "Barbell Overhead Press",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 10,
          },
          {
            exerciseName: "Cable Crossover",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 12,
            targetRepsMax: 15,
          },
        ],
      },
      {
        weekNumber,
        sessionLabel: "Pull",
        focusDescription: "Rücken",
        exercises: [
          {
            exerciseName: "Pull-Up",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 8,
          },
          {
            exerciseName: "Cable Row",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 10,
            targetRepsMax: 12,
          },
        ],
      },
      {
        weekNumber,
        sessionLabel: "Unterkörper B",
        focusDescription: "Beine",
        exercises: [
          {
            exerciseName: "Barbell Romanian Deadlift",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 10,
          },
          {
            exerciseName: "Barbell Squat",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 8,
          },
        ],
      },
    ];

    const result = validateTrainingPlanIntegrity(
      { cycleWeeks: 2, sessions: [...plan1Week(1), ...plan1Week(2)] },
      { workoutDaysPerWeek: 5, workoutDurationMinutes: 60, fitnessGoal: ["build_muscle"] },
    );

    expect(result.ok).toBe(false);
    expect(result.violations).toContain("under_dosed_resistance_session");
    expect(result.violations).not.toContain("focus_muscle_mismatch");
  });

  it("detects focus_muscle_mismatch via canonical sessionFocus and primaryMuscle across any language (EN/DE/FR/ES/JA/TR)", () => {
    const cases: Array<{
      label: string;
      focus: string;
      sessionFocus: "lower" | "upper";
      exercises: PlannedSession["exercises"];
    }> = [
      {
        label: "Séance Jambes (FR)",
        focus: "Force jambes",
        sessionFocus: "lower",
        exercises: [
          {
            exerciseName: "Développé couché",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Tirage horizontal",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 10,
            targetRepsMax: 12,
            primaryMuscle: "Upper Back",
          },
          {
            exerciseName: "Tractions",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 8,
            primaryMuscle: "Lats",
          },
        ],
      },
      {
        label: "脚の日 (JA)",
        focus: "下半身強化",
        sessionFocus: "lower",
        exercises: [
          {
            exerciseName: "ベンチプレス",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "ディップス",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 12,
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "シーテッドロウ",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 10,
            targetRepsMax: 12,
            primaryMuscle: "Upper Back",
          },
        ],
      },
      {
        label: "Bacak Günü (TR)",
        focus: "Alt vücut",
        sessionFocus: "lower",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Dips",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 12,
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Barfiks",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 8,
            primaryMuscle: "Lats",
          },
        ],
      },
      {
        label: "Tren Superior (ES)",
        focus: "Hipertrofia",
        sessionFocus: "upper",
        exercises: [
          {
            exerciseName: "Sentadilla",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 8,
            primaryMuscle: "Quads",
          },
          {
            exerciseName: "Peso muerto rumano",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Hamstrings",
          },
          {
            exerciseName: "Elevación de talones",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 12,
            targetRepsMax: 15,
            primaryMuscle: "Calves",
          },
        ],
      },
    ];

    for (const tc of cases) {
      const result = validateTrainingPlanIntegrity(
        {
          cycleWeeks: 1,
          sessions: [
            {
              weekNumber: 1,
              sessionLabel: tc.label,
              focusDescription: tc.focus,
              sessionFocus: tc.sessionFocus,
              exercises: tc.exercises,
            },
          ],
        },
        { workoutDaysPerWeek: 1, workoutDurationMinutes: 45 },
      );
      expect(result.violations, tc.label).toContain("focus_muscle_mismatch");
    }
  });

  it("rejects duplicate non-Full-Body sessions with generic or identical labels even on a 2-day split", () => {
    const sharedUpper = [
      {
        exerciseName: "Barbell Bench Press",
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 8,
        targetRepsMax: 10,
        primaryMuscle: "Chest",
      },
      {
        exerciseName: "Cable Row",
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 10,
        targetRepsMax: 12,
        primaryMuscle: "Upper Back",
      },
      {
        exerciseName: "Pull-Up",
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 6,
        targetRepsMax: 8,
        primaryMuscle: "Lats",
      },
    ];
    const genericLabelsResult = validateTrainingPlanIntegrity(
      {
        cycleWeeks: 1,
        sessions: [
          {
            weekNumber: 1,
            sessionLabel: "Tag 1",
            focusDescription: "Basis",
            exercises: sharedUpper,
          },
          {
            weekNumber: 1,
            sessionLabel: "Tag 2",
            focusDescription: "Basis",
            exercises: sharedUpper,
          },
        ],
      },
      { workoutDaysPerWeek: 2, workoutDurationMinutes: 45 },
    );
    expect(genericLabelsResult.violations).toContain("intra_week_duplicate_sessions");

    const repeatedUpperLabelsResult = validateTrainingPlanIntegrity(
      {
        cycleWeeks: 1,
        sessions: [
          {
            weekNumber: 1,
            sessionLabel: "Einheit 1: Oberkörper",
            focusDescription: "Brust",
            exercises: sharedUpper,
          },
          {
            weekNumber: 1,
            sessionLabel: "Einheit 2: Oberkörper",
            focusDescription: "Brust",
            exercises: sharedUpper,
          },
        ],
      },
      { workoutDaysPerWeek: 2, workoutDurationMinutes: 45 },
    );
    expect(repeatedUpperLabelsResult.violations).toContain("intra_week_duplicate_sessions");
  });

  it("rejects plans whose per-week session count does not match workoutDaysPerWeek", () => {
    const result = validateTrainingPlanIntegrity(
      { cycleWeeks: 2, sessions: makeValidFiveDayWeek(1).slice(0, 3) },
      { workoutDaysPerWeek: 5, workoutDurationMinutes: 60 },
    );
    expect(result.ok).toBe(false);
    expect(result.violations).toContain("session_count_mismatch");
  });

  it("does NOT false-positive on legitimate 2-day minimalist Full Body, 20-min express, dedicated LISS cardio, or injury/maintenance plans", () => {
    const twoDayFullBody = {
      cycleWeeks: 2,
      sessions: [1, 2].flatMap((weekNumber) => [
        {
          weekNumber,
          sessionLabel: `Full Body A`,
          focusDescription: "Ganzkörper Fokus",
          exercises: [
            {
              exerciseName: "Barbell Squat",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 6,
              targetRepsMax: 8,
              primaryMuscle: "Quads",
            },
            {
              exerciseName: "Barbell Bench Press",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 10,
              primaryMuscle: "Chest",
            },
            {
              exerciseName: "Barbell Row",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 10,
              primaryMuscle: "Upper Back",
            },
          ],
        },
        {
          weekNumber,
          sessionLabel: `Full Body B`,
          focusDescription: "Ganzkörper Fokus",
          exercises: [
            {
              exerciseName: "Barbell Romanian Deadlift",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 10,
              primaryMuscle: "Hamstrings",
            },
            {
              exerciseName: "Barbell Overhead Press",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 10,
              primaryMuscle: "Front Delts",
            },
            {
              exerciseName: "Pull-Up",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 6,
              targetRepsMax: 8,
              primaryMuscle: "Lats",
            },
          ],
        },
      ]),
    };
    expect(
      validateTrainingPlanIntegrity(twoDayFullBody, {
        workoutDaysPerWeek: 2,
        workoutDurationMinutes: 45,
        fitnessGoal: ["build_muscle"],
      }).ok,
    ).toBe(true);

    const express20Min = {
      cycleWeeks: 1,
      sessions: [
        {
          weekNumber: 1,
          sessionLabel: "Express Full Body",
          focusDescription: "Quick compound superset",
          exercises: [
            {
              exerciseName: "Barbell Squat",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 10,
              primaryMuscle: "Quads",
            },
            {
              exerciseName: "Barbell Bench Press",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 10,
              primaryMuscle: "Chest",
            },
          ],
        },
      ],
    };
    expect(
      validateTrainingPlanIntegrity(express20Min, {
        workoutDaysPerWeek: 1,
        workoutDurationMinutes: 20,
      }).ok,
    ).toBe(true);

    const dedicatedCardioAndLifting = {
      cycleWeeks: 1,
      sessions: [
        {
          weekNumber: 1,
          sessionLabel: "Full Body Strength",
          focusDescription: "Compound base",
          exercises: [
            {
              exerciseName: "Barbell Squat",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 6,
              targetRepsMax: 8,
              primaryMuscle: "Quads",
            },
            {
              exerciseName: "Barbell Bench Press",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 10,
              primaryMuscle: "Chest",
            },
            {
              exerciseName: "Cable Row",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 10,
              targetRepsMax: 12,
              primaryMuscle: "Upper Back",
            },
          ],
        },
        {
          weekNumber: 1,
          sessionLabel: "LISS Cardio",
          focusDescription: "Aerobic conditioning",
          sessionFocus: "cardio_mobility" as const,
          exercises: [
            {
              exerciseName: "Jogging",
              targetSets: 1,
              targetMetric: "duration" as const,
              targetDurationSeconds: 2400,
              movementPattern: "cardio" as const,
              loadType: "none" as const,
            },
          ],
        },
      ],
    };
    expect(
      validateTrainingPlanIntegrity(dedicatedCardioAndLifting, {
        workoutDaysPerWeek: 2,
        workoutDurationMinutes: 60,
        fitnessGoal: ["lose_fat"],
      }).ok,
    ).toBe(true);

    const injuryExempt = {
      cycleWeeks: 1,
      sessions: [
        {
          weekNumber: 1,
          sessionLabel: "Light Upper Rehab",
          focusDescription: "Gentle upper body",
          exercises: [
            {
              exerciseName: "Cable Row",
              targetSets: 2,
              targetMetric: "reps" as const,
              targetRepsMin: 12,
              targetRepsMax: 15,
              primaryMuscle: "Upper Back",
            },
            {
              exerciseName: "Cable Crossover",
              targetSets: 2,
              targetMetric: "reps" as const,
              targetRepsMin: 12,
              targetRepsMax: 15,
              primaryMuscle: "Chest",
            },
          ],
        },
      ],
    };
    expect(
      validateTrainingPlanIntegrity(injuryExempt, {
        workoutDaysPerWeek: 1,
        workoutDurationMinutes: 60,
        localDate: "2026-12-29",
        events: [{ type: "injury", dates: ["2026-12-29"] }],
        musclePriorities: { Chest: "focus", Quads: "maintain" },
      }).ok,
    ).toBe(true);

    // Months-old historical sickness/injury events must NOT permanently disable under-dosing checks
    expect(
      validateTrainingPlanIntegrity(injuryExempt, {
        workoutDaysPerWeek: 1,
        workoutDurationMinutes: 60,
        localDate: "2026-12-29",
        events: [{ type: "sickness", dates: ["2026-09-10"] }],
      }).violations,
    ).toContain("under_dosed_resistance_session");

    // Dedicated mobility/conditioning sessions with sessionFocus="cardio_mobility" are exempt from resistance floor
    const dedicatedMobilitySession = {
      cycleWeeks: 1,
      sessions: [
        {
          weekNumber: 1,
          sessionLabel: "Mobility & Active Recovery",
          focusDescription: "Hip and thoracic mobility flow",
          sessionFocus: "cardio_mobility" as const,
          exercises: [
            {
              exerciseName: "Hip 90/90 Switch",
              targetSets: 2,
              targetMetric: "reps" as const,
              targetRepsMin: 10,
              targetRepsMax: 10,
              movementPattern: "mobility_stretch" as const,
            },
            {
              exerciseName: "Thoracic Rotation",
              targetSets: 2,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 8,
              movementPattern: "mobility_stretch" as const,
            },
          ],
        },
      ],
    };
    expect(
      validateTrainingPlanIntegrity(dedicatedMobilitySession, {
        workoutDaysPerWeek: 1,
        workoutDurationMinutes: 60,
      }).ok,
    ).toBe(true);
  });

  it("flags missing_target_metric as a hard violation when an exercise declares targetMetric without a valid value", () => {
    const result = validateTrainingPlanIntegrity(
      {
        cycleWeeks: 1,
        sessions: [
          {
            weekNumber: 1,
            sessionLabel: "Upper A",
            focusDescription: "Push & Pull",
            sessionFocus: "upper",
            exercises: [
              {
                exerciseName: "Barbell Bench Press",
                targetSets: 3,
                targetMetric: "reps" as const,
                primaryMuscle: "Chest",
                movementPattern: "compound_push",
              },
              {
                exerciseName: "Pull-Up",
                targetSets: 3,
                targetMetric: "reps" as const,
                targetRepsMin: 8,
                targetRepsMax: 10,
                primaryMuscle: "Lats",
                movementPattern: "compound_pull",
              },
              {
                exerciseName: "Cable Row",
                targetSets: 3,
                targetMetric: "reps" as const,
                targetRepsMin: 10,
                targetRepsMax: 12,
                primaryMuscle: "Upper Back",
                movementPattern: "compound_pull",
              },
            ],
          },
        ],
      },
      { workoutDaysPerWeek: 1, workoutDurationMinutes: 45 },
    );

    expect(result.hardOk).toBe(false);
    expect(result.hardViolations).toContain("missing_target_metric");
  });
});

describe("buildCycleAuditAndPreviousCycleSections", () => {
  it("emits neither section on a clean cold-start (no previousCycle, no logs)", () => {
    const result = buildCycleAuditAndPreviousCycleSections(makeBaseDto());
    expect(result).toEqual({ cycleAuditSection: null, previousCycleSection: null });
  });

  it("discards a structurally defective previousCycle without leaking its exercises and flags violations in # cycle_audit", () => {
    const dto = makeBaseDto({
      previousCycle: {
        createdAt: "2026-12-29T14:39:00.000Z",
        cycleWeeks: 2,
        currentWeekNumber: 1,
        completedCount: 0,
        sessions: [1, 2].flatMap((weekNumber) => [
          {
            id: `W${weekNumber}-S1`,
            weekNumber,
            sessionLabel: "Push & Pull",
            focusDescription: "Brust & Rücken",
            exercises: [
              {
                exerciseName: "Barbell Bench Press",
                targetSets: 3,
                targetMetric: "reps" as const,
                targetRepsMin: 8,
                targetRepsMax: 10,
                primaryMuscle: "Chest",
              },
              {
                exerciseName: "Cable Row",
                targetSets: 3,
                targetMetric: "reps" as const,
                targetRepsMin: 10,
                targetRepsMax: 12,
                primaryMuscle: "Upper Back",
              },
            ],
          },
          {
            id: `W${weekNumber}-S2`,
            weekNumber,
            sessionLabel: "Unterkörper & Rumpf",
            focusDescription: "Beine",
            exercises: [
              {
                exerciseName: "Barbell Bench Press",
                targetSets: 3,
                targetMetric: "reps" as const,
                targetRepsMin: 8,
                targetRepsMax: 10,
                primaryMuscle: "Chest",
              },
              {
                exerciseName: "Cable Row",
                targetSets: 3,
                targetMetric: "reps" as const,
                targetRepsMin: 10,
                targetRepsMax: 12,
                primaryMuscle: "Upper Back",
              },
            ],
          },
        ]),
      },
    });

    const { cycleAuditSection, previousCycleSection } =
      buildCycleAuditAndPreviousCycleSections(dto);

    expect(previousCycleSection).toBeNull();
    expect(cycleAuditSection).toContain("# cycle_audit");
    expect(cycleAuditSection).toContain("priorPlan: discarded");
    expect(cycleAuditSection).toContain("defective");
    expect(cycleAuditSection).not.toContain("Barbell Bench Press");
    expect(cycleAuditSection).not.toContain("Cable Row");
  });

  it("withholds # previous_cycle when a valid plan was abandoned before completing 1 full rotation, while surfacing untrained 0-set muscles", () => {
    const validSessions = [...makeValidFiveDayWeek(1), ...makeValidFiveDayWeek(2)].map((s, i) => ({
      ...s,
      id: `W${s.weekNumber}-S${(i % 5) + 1}`,
    }));
    const dto = makeBaseDto({
      recentLogs: [
        {
          exerciseName: "Barbell Bench Press",
          reps: 8,
          weight: 60,
          rpe: 8,
          loggedAt: "2026-12-28T10:00:00.000Z",
          localDate: "2026-12-28",
        },
      ],
      insights: {
        ...makeBaseDto().insights,
        muscleGroups: {
          Chest: {
            sets: 6,
            directSets: 6,
            landmark: "below_MEV",
            frequencyPerWeek: 1,
            hoursSinceLastTrained: 24,
            recoveryReady: true,
          },
        },
      },
      previousCycle: {
        createdAt: "2026-12-20T08:00:00.000Z",
        cycleWeeks: 2,
        currentWeekNumber: 1,
        completedCount: 2,
        sessions: validSessions,
      },
    });

    const { cycleAuditSection, previousCycleSection } =
      buildCycleAuditAndPreviousCycleSections(dto);

    expect(previousCycleSection).toBeNull();
    expect(cycleAuditSection).toContain("priorPlan: discarded (incomplete: 2/10)");
    expect(cycleAuditSection).toContain("untrained_muscles:");
    expect(cycleAuditSection).toContain("Quads");
    expect(cycleAuditSection).toContain("Side Delts");
    expect(cycleAuditSection).toContain("below_mev: [Chest]");
  });

  it("emits skeleton-only # previous_cycle (no sets/weights) + metric audit when a valid cycle reached >= 1 full rotation", () => {
    const validSessions = [...makeValidFiveDayWeek(1), ...makeValidFiveDayWeek(2)].map((s, i) => ({
      ...s,
      id: `W${s.weekNumber}-S${(i % 5) + 1}`,
      exercises: s.exercises.map((ex) => ({ ...ex, targetWeight: "80kg", targetRpe: 8.5 })),
    }));
    const dto = makeBaseDto({
      recentLogs: [
        {
          exerciseName: "Barbell Bench Press",
          reps: 8,
          weight: 80,
          rpe: 8,
          loggedAt: "2026-12-28T10:00:00.000Z",
          localDate: "2026-12-28",
        },
      ],
      insights: {
        ...makeBaseDto().insights,
        muscleGroups: {
          Chest: {
            sets: 22,
            directSets: 22,
            landmark: "above_MRV",
            frequencyPerWeek: 2,
            hoursSinceLastTrained: 48,
            recoveryReady: true,
          },
          Quads: {
            sets: 12,
            directSets: 12,
            landmark: "at_MAV",
            frequencyPerWeek: 2,
            hoursSinceLastTrained: 48,
            recoveryReady: true,
          },
        },
        e1rm: {
          "Barbell Bench Press": {
            e1rm: 100,
            trend: [100, 100, 100],
            trendDates: ["2026-12-10", "2026-12-18", "2026-12-28"],
            plateau: true,
            rpeOverloadReady: false,
            targetWeightHyp: { low: 70, high: 80 },
            targetWeightStr: { low: 85, high: 95 },
            swapRecommended: true,
            primaryMuscle: "Chest",
            progressionIncrementKg: 2.5,
          },
        },
      },
      previousCycle: {
        createdAt: "2026-12-15T08:00:00.000Z",
        cycleWeeks: 2,
        currentWeekNumber: 2,
        completedCount: 8,
        sessions: validSessions,
      },
    });

    const { cycleAuditSection, previousCycleSection } =
      buildCycleAuditAndPreviousCycleSections(dto);

    expect(previousCycleSection).not.toBeNull();
    expect(previousCycleSection).toContain("# previous_cycle");
    expect(previousCycleSection).toContain("completed: 8/10 | audit: pass");
    expect(previousCycleSection).toContain("Barbell Bench Press");
    expect(previousCycleSection).toContain("Barbell Squat");
    // Skeleton-only: must NOT leak old weights, sets, or RPE
    expect(previousCycleSection).not.toContain("80kg");
    expect(previousCycleSection).not.toContain("RPE");
    expect(previousCycleSection).not.toContain("3×");

    expect(cycleAuditSection).toContain("# cycle_audit");
    expect(cycleAuditSection).toContain("above_mrv: [Chest]");
    expect(cycleAuditSection).toContain("swap: [Barbell Bench Press]");
    expect(cycleAuditSection).toContain("untrained_muscles:");
  });

  it("discards # previous_cycle when workoutDaysPerWeek changed between cycles", () => {
    const validSessions = [...makeValidFiveDayWeek(1), ...makeValidFiveDayWeek(2)].map((s, i) => ({
      ...s,
      id: `W${s.weekNumber}-S${(i % 5) + 1}`,
    }));
    const dto = makeBaseDto({
      userProfile: {
        ...makeBaseDto().userProfile,
        workoutDaysPerWeek: 3,
      },
      previousCycle: {
        createdAt: "2026-12-15T08:00:00.000Z",
        cycleWeeks: 2,
        currentWeekNumber: 2,
        completedCount: 8,
        sessions: validSessions,
      },
    });

    const { cycleAuditSection, previousCycleSection } =
      buildCycleAuditAndPreviousCycleSections(dto);

    expect(previousCycleSection).toBeNull();
    expect(cycleAuditSection).toContain("days_changed: 5->3");
  });

  it("does not flag maintain-priority muscles as below_mev in # cycle_audit", () => {
    const dto = makeBaseDto({
      userProfile: {
        ...makeBaseDto().userProfile,
        musclePriorities: { Quads: "maintain", Hamstrings: "maintain", Chest: "focus" },
      },
      insights: {
        ...makeBaseDto().insights,
        muscleGroups: {
          Quads: {
            sets: 3,
            directSets: 3,
            landmark: "below_MEV",
            frequencyPerWeek: 1,
            hoursSinceLastTrained: 72,
            recoveryReady: true,
          },
          Chest: {
            sets: 6,
            directSets: 6,
            landmark: "below_MEV",
            frequencyPerWeek: 2,
            hoursSinceLastTrained: 48,
            recoveryReady: true,
          },
        },
      },
    });

    const { cycleAuditSection } = buildCycleAuditAndPreviousCycleSections(dto);
    expect(cycleAuditSection).toContain("below_mev: [Chest]");
    expect(cycleAuditSection).not.toContain("Quads");
  });
});

describe("validateTrainingPlanIntegrity two-tier PlanAudit (ADR-0008)", () => {
  it("catches every defect from the 3x45m production incident (4x/3x superset, RDL+stretch, dedicated legs maintenance day, 6-set chest focus, and removes freeUserInput maintain bypass)", () => {
    const incidentWeek = (weekNumber: number): PlannedSession[] => [
      {
        weekNumber,
        sessionLabel: "Unit A — Brust & Rücken",
        focusDescription: "Oberkörper",
        exercises: [
          {
            exerciseName: "Schrägbankdrücken Kurzhanteln",
            targetSets: 4,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 10,
            restSeconds: 120,
            supersetId: "A",
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Klimmzüge",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 10,
            restSeconds: 120,
            supersetId: "A",
            primaryMuscle: "Lats",
          },
          {
            exerciseName: "Seitheben mit Kurzhanteln",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 10,
            targetRepsMax: 15,
            restSeconds: 60,
            supersetId: "B",
            primaryMuscle: "Side Delts",
          },
          {
            exerciseName: "Kabel Trizepsdrücken",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 10,
            targetRepsMax: 15,
            restSeconds: 60,
            supersetId: "B",
            primaryMuscle: "Triceps",
          },
        ],
      },
      {
        weekNumber,
        sessionLabel: "Unit B — Beine Erhalt",
        focusDescription: "Beine & Haltung",
        exercises: [
          {
            exerciseName: "Rumänische Deadlifts",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 12,
            restSeconds: 90,
            supersetId: "A",
            primaryMuscle: "Hamstrings",
            secondaryMuscles: [{ muscleGroup: "Glutes", contribution: 0.5 }],
            movementPattern: "compound_hinge",
            equipmentType: "barbell",
          },
          {
            exerciseName: "Hip Flexor Stretch",
            targetSets: 2,
            targetDurationSeconds: 60,
            restSeconds: 45,
            supersetId: "A",
            primaryMuscle: "Glutes",
            movementPattern: "mobility_stretch",
            equipmentType: "bodyweight",
          },
          {
            exerciseName: "Bulgarian Split Squat mit Kurzhanteln",
            targetSets: 2,
            targetMetric: "reps" as const,
            targetRepsMin: 10,
            targetRepsMax: 15,
            restSeconds: 120,
            primaryMuscle: "Quads",
            secondaryMuscles: [{ muscleGroup: "Glutes", contribution: 0.5 }],
          },
          {
            exerciseName: "Plank",
            targetSets: 2,
            targetDurationSeconds: 60,
            restSeconds: 60,
            primaryMuscle: "Abs",
          },
        ],
      },
      {
        weekNumber,
        sessionLabel: "Unit C — Push & Arme",
        focusDescription: "Brust & Arme",
        exercises: [
          {
            exerciseName: "Bankdrücken",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 10,
            restSeconds: 120,
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Seated Cable Row",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 10,
            restSeconds: 120,
            primaryMuscle: "Upper Back",
          },
          {
            exerciseName: "Hammer Curls mit Kurzhanteln",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 12,
            restSeconds: 90,
            primaryMuscle: "Biceps",
          },
        ],
      },
    ];

    const result = validateTrainingPlanIntegrity(
      { cycleWeeks: 2, sessions: [...incidentWeek(1), ...incidentWeek(2)] },
      {
        workoutDaysPerWeek: 3,
        workoutDurationMinutes: 45,
        workoutLocation: "home",
        fitnessGoal: ["build_muscle"],
        musclePriorities: {
          Chest: "focus",
          Lats: "focus",
          "Side Delts": "focus",
          Quads: "maintain",
          Hamstrings: "maintain",
          Glutes: "maintain",
        },
      },
    );

    expect(result.ok).toBe(false);
    expect(result.hardOk).toBe(false);
    expect(result.hardViolations).toContain("superset_set_count_mismatch");
    expect(result.hardViolations).toContain("superset_unsafe_pairing");
    // Even with "Erhalt/maintenance" in freeUserInput, under-dosing is NOT globally bypassed!
    expect(result.hardViolations).toContain("under_dosed_resistance_session");
    expect(result.softViolations).toContain("focus_muscle_under_dosed");
    expect(result.softViolations).toContain("dedicated_maintenance_day");
    expect(result.softViolations).toContain("maintain_muscle_under_dosed");
    expect(result.diagnostics.length).toBeGreaterThan(0);
  });

  it("validates realistic 45m APS timing, flags commercial gym cross-station supersets as soft, and avoids false-positive dedicated_maintenance_day when a focus muscle is trained", () => {
    const clean3x45mWeek = (weekNumber: number): PlannedSession[] => [
      {
        weekNumber,
        sessionLabel: "Tag 1 — Brust Kraft & Quads Erhalt",
        focusDescription: "Oberkörper + Quads",
        exercises: [
          {
            exerciseName: "Barbell Bench Press",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 4,
            targetRepsMax: 6,
            restSeconds: 75,
            supersetId: "A",
            primaryMuscle: "Chest",
            movementPattern: "compound_push",
            equipmentType: "barbell",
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
            secondaryMuscles: [{ muscleGroup: "Lats", contribution: 0.5 }],
            movementPattern: "compound_pull",
            equipmentType: "cable",
          },
          {
            exerciseName: "Incline Dumbbell Press",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 12,
            restSeconds: 60,
            supersetId: "B",
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Pull-Ups",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 10,
            restSeconds: 60,
            supersetId: "B",
            primaryMuscle: "Lats",
          },
          {
            exerciseName: "Barbell Back Squat",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 8,
            restSeconds: 60,
            supersetId: "C",
            primaryMuscle: "Quads",
            secondaryMuscles: [{ muscleGroup: "Glutes", contribution: 0.5 }],
          },
          {
            exerciseName: "Dumbbell Lateral Raise",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 12,
            targetRepsMax: 15,
            restSeconds: 60,
            supersetId: "C",
            primaryMuscle: "Side Delts",
          },
        ],
      },
      {
        weekNumber,
        sessionLabel: "Tag 2 — Oberkörper Hypertrophie",
        focusDescription: "Brust, V-Taper & Arme",
        exercises: [
          {
            exerciseName: "Dumbbell Bench Press",
            targetSets: 4,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 12,
            restSeconds: 60,
            supersetId: "A",
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Lat Pulldown",
            targetSets: 4,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 12,
            restSeconds: 60,
            supersetId: "A",
            primaryMuscle: "Lats",
          },
          {
            exerciseName: "Cable Flyes",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 10,
            targetRepsMax: 15,
            restSeconds: 45,
            supersetId: "B",
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Dumbbell Lateral Raise",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 12,
            targetRepsMax: 15,
            restSeconds: 45,
            supersetId: "B",
            primaryMuscle: "Side Delts",
          },
          {
            exerciseName: "Cable Tricep Pushdown",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 10,
            targetRepsMax: 15,
            restSeconds: 45,
            supersetId: "C",
            primaryMuscle: "Triceps",
          },
          {
            exerciseName: "Hammer Curls",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 10,
            targetRepsMax: 15,
            restSeconds: 45,
            supersetId: "C",
            primaryMuscle: "Biceps",
          },
        ],
      },
      {
        weekNumber,
        sessionLabel: "Tag 3 — Posterior Chain Erhalt & Brust",
        focusDescription: "RDL + Oberkörper",
        exercises: [
          {
            exerciseName: "Romanian Deadlift",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 6,
            targetRepsMax: 8,
            restSeconds: 150,
            primaryMuscle: "Hamstrings",
            secondaryMuscles: [{ muscleGroup: "Glutes", contribution: 0.5 }],
          },
          {
            exerciseName: "Incline Dumbbell Press",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 10,
            restSeconds: 60,
            supersetId: "A",
            primaryMuscle: "Chest",
          },
          {
            exerciseName: "Pull-Ups",
            targetSets: 3,
            targetMetric: "reps" as const,
            targetRepsMin: 8,
            targetRepsMax: 10,
            restSeconds: 60,
            supersetId: "A",
            primaryMuscle: "Lats",
          },
          {
            exerciseName: "Cable Lateral Raise",
            targetSets: 4,
            targetMetric: "reps" as const,
            targetRepsMin: 12,
            targetRepsMax: 15,
            restSeconds: 45,
            supersetId: "B",
            primaryMuscle: "Side Delts",
          },
          {
            exerciseName: "Face Pulls",
            targetSets: 4,
            targetMetric: "reps" as const,
            targetRepsMin: 12,
            targetRepsMax: 15,
            restSeconds: 45,
            supersetId: "B",
            primaryMuscle: "Upper Back",
          },
        ],
      },
    ];

    const homeResult = validateTrainingPlanIntegrity(
      { cycleWeeks: 2, sessions: [...clean3x45mWeek(1), ...clean3x45mWeek(2)] },
      {
        workoutDaysPerWeek: 3,
        workoutDurationMinutes: 45,
        workoutLocation: "home",
        fitnessGoal: ["build_muscle"],
        musclePriorities: {
          Chest: "focus",
          Lats: "focus",
          "Side Delts": "focus",
          Quads: "maintain",
          Hamstrings: "maintain",
          Glutes: "maintain",
        },
      },
    );

    expect(homeResult.ok).toBe(true);
    expect(homeResult.hardViolations).toEqual([]);
    expect(homeResult.softViolations).toEqual([]);
    expect(homeResult.metrics.weeklyMuscleSets.Chest?.directSets).toBe(16);
    expect(homeResult.metrics.weeklyMuscleSets.Glutes?.effectiveSets).toBe(3);

    // Same plan in a commercial gym triggers soft superset_gym_logistics on Bench + Seated Cable Row
    const gymResult = validateTrainingPlanIntegrity(
      { cycleWeeks: 2, sessions: [...clean3x45mWeek(1), ...clean3x45mWeek(2)] },
      {
        workoutDaysPerWeek: 3,
        workoutDurationMinutes: 45,
        workoutLocation: "gym",
        fitnessGoal: ["build_muscle"],
        musclePriorities: {
          Chest: "focus",
          Lats: "focus",
          "Side Delts": "focus",
          Quads: "maintain",
          Hamstrings: "maintain",
          Glutes: "maintain",
        },
      },
    );
    expect(gymResult.hardOk).toBe(true);
    expect(gymResult.softViolations).toContain("superset_gym_logistics");
  });

  it("flags peak-week maintain_muscle_over_dosed and Week 2 dedicated_maintenance_day despite cycle averaging", () => {
    const result = validateTrainingPlanIntegrity(
      {
        cycleWeeks: 2,
        sessions: [
          {
            weekNumber: 1,
            sessionLabel: "Full Body 1",
            focusDescription: "Focus + heavy quads spike",
            sessionFocus: "full_body",
            exercises: [
              {
                exerciseName: "Bench Press",
                targetSets: 6,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 10,
                primaryMuscle: "Chest",
              },
              {
                exerciseName: "Back Squat",
                targetSets: 4,
                targetMetric: "reps",
                targetRepsMin: 6,
                targetRepsMax: 8,
                primaryMuscle: "Quads",
              },
              {
                exerciseName: "Leg Press",
                targetSets: 4,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 12,
                primaryMuscle: "Quads",
              },
            ],
          },
          {
            weekNumber: 2,
            sessionLabel: "Leg Maintenance Day",
            focusDescription: "Hidden Week 2 maintenance day",
            sessionFocus: "lower",
            exercises: [
              {
                exerciseName: "Romanian Deadlift",
                targetSets: 4,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 10,
                primaryMuscle: "Hamstrings",
              },
              {
                exerciseName: "Calf Raise",
                targetSets: 3,
                targetMetric: "reps",
                targetRepsMin: 10,
                targetRepsMax: 15,
                primaryMuscle: "Calves",
              },
            ],
          },
        ],
      },
      {
        workoutDaysPerWeek: 1,
        workoutDurationMinutes: 60,
        fitnessGoal: ["build_muscle"],
        musclePriorities: {
          Chest: "focus",
          Quads: "maintain",
          Hamstrings: "maintain",
          Calves: "maintain",
        },
      },
    );

    // Cycle avg for Quads is 4.0 (8 in W1, 0 in W2), but peak week (8) exceeds MAX_MAINTAIN_DIRECT_SETS (4)
    expect(result.metrics.weeklyMuscleSets.Quads?.directSets).toBe(4);
    expect(result.softViolations).toContain("maintain_muscle_over_dosed");
    // Week 2 is 100% maintain-only non-core sets with 0 focus sets
    expect(result.softViolations).toContain("dedicated_maintenance_day");
  });
});
