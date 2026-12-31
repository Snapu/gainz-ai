import { afterEach, describe, expect, it } from "vitest";
import { getCurrentLocale, setLocale } from "@/shared/presentation/i18n";
import {
  formatDurationMinutes,
  formatDurationRangeLabel,
  formatDurationSeconds,
  formatExerciseLoad,
  formatExercisePrescription,
  formatExerciseTarget,
  formatPlannedMuscleSets,
  formatTrainingPlanForShare,
  groupWorkout,
  priorityBadgeVariant,
  renderMarkdown,
  resolveTodaysCoachWorkoutWithMeta,
  setSegments,
  titleClass,
  tryParseCoachingAdvice,
} from "./aiCoachPageHelpers";

// ---------------------------------------------------------------------------
// tryParseCoachingAdvice
// ---------------------------------------------------------------------------
describe("tryParseCoachingAdvice", () => {
  it("returns parsed data when JSON contains coachMessage", () => {
    const content = JSON.stringify({ coachMessage: "Great job!", scratchpad: "thinking..." });
    const result = tryParseCoachingAdvice(content);
    expect(result).toEqual({ coachMessage: "Great job!", scratchpad: "thinking..." });
  });

  it("returns null when JSON is valid but missing coachMessage", () => {
    const content = JSON.stringify({ recommendedWorkout: [] });
    expect(tryParseCoachingAdvice(content)).toBeNull();
  });

  it("returns null for invalid JSON", () => {
    expect(tryParseCoachingAdvice("not json")).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(tryParseCoachingAdvice("")).toBeNull();
  });

  it("returns null when coachMessage is not a string", () => {
    const content = JSON.stringify({ coachMessage: 42 });
    expect(tryParseCoachingAdvice(content)).toBeNull();
  });

  it("safely parses and trims valid suggestedFollowUps", () => {
    const content = JSON.stringify({
      coachMessage: "Ready!",
      suggestedFollowUps: [{ label: "  Swap Squats  ", prompt: "  Can we use Leg Press?  " }],
    });
    const result = tryParseCoachingAdvice(content);
    expect(result?.suggestedFollowUps).toEqual([
      { label: "Swap Squats", prompt: "Can we use Leg Press?" },
    ]);
  });

  it("filters out empty or invalid items in suggestedFollowUps", () => {
    const content = JSON.stringify({
      coachMessage: "Ready!",
      suggestedFollowUps: [
        { label: "Valid", prompt: "Valid prompt" },
        { label: "   ", prompt: "Blank label" },
        { label: "Blank prompt", prompt: "   " },
        null,
        123,
      ],
    });
    const result = tryParseCoachingAdvice(content);
    expect(result?.suggestedFollowUps).toEqual([{ label: "Valid", prompt: "Valid prompt" }]);
  });

  it("deletes suggestedFollowUps when it is not an array", () => {
    const content = JSON.stringify({
      coachMessage: "Ready!",
      suggestedFollowUps: "none",
    });
    const result = tryParseCoachingAdvice(content);
    expect(result?.suggestedFollowUps).toBeUndefined();
  });

  it("sets suggestedFollowUps to undefined when array contains only empty items", () => {
    const content = JSON.stringify({
      coachMessage: "Ready!",
      suggestedFollowUps: [{ label: " ", prompt: " " }],
    });
    const result = tryParseCoachingAdvice(content);
    expect(result?.suggestedFollowUps).toBeUndefined();
  });

  it("deduplicates by label and caps at 4 items", () => {
    const content = JSON.stringify({
      coachMessage: "Ready!",
      suggestedFollowUps: [
        { label: "Swap 1", prompt: "Prompt 1" },
        { label: "swap 1", prompt: "Prompt 2" },
        { label: "Swap 2", prompt: "Prompt 3" },
        { label: "Swap 3", prompt: "Prompt 4" },
        { label: "Swap 4", prompt: "Prompt 5" },
        { label: "Swap 5", prompt: "Prompt 6" },
      ],
    });
    const result = tryParseCoachingAdvice(content);
    expect(result?.suggestedFollowUps).toHaveLength(4);
    expect(result?.suggestedFollowUps?.map((f) => f.label)).toEqual([
      "Swap 1",
      "Swap 2",
      "Swap 3",
      "Swap 4",
    ]);
  });
});

// ---------------------------------------------------------------------------
// groupWorkout
// ---------------------------------------------------------------------------
describe("groupWorkout", () => {
  it("returns null for undefined input", () => {
    expect(groupWorkout(undefined)).toBeNull();
  });

  it("returns null for empty array", () => {
    expect(groupWorkout([])).toBeNull();
  });

  it("groups standalone exercises as individual groups", () => {
    const workout = [
      {
        exerciseName: "Squat",
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 8,
        targetRepsMax: 8,
      },
      {
        exerciseName: "Bench Press",
        targetSets: 4,
        targetMetric: "reps" as const,
        targetRepsMin: 6,
        targetRepsMax: 6,
      },
    ];
    const groups = groupWorkout(workout);
    expect(groups).toHaveLength(2);
    expect(groups?.[0].isSuperset).toBe(false);
    expect(groups?.[0].exercises[0].exerciseName).toBe("Squat");
    expect(groups?.[1].isSuperset).toBe(false);
    expect(groups?.[1].exercises[0].exerciseName).toBe("Bench Press");
  });

  it("groups exercises sharing a supersetId into one superset group", () => {
    const workout = [
      {
        exerciseName: "Curl",
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 12,
        targetRepsMax: 12,
        supersetId: "ss-1",
      },
      {
        exerciseName: "Tricep Extension",
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 12,
        targetRepsMax: 12,
        supersetId: "ss-1",
      },
      {
        exerciseName: "Squat",
        targetSets: 4,
        targetMetric: "reps" as const,
        targetRepsMin: 8,
        targetRepsMax: 8,
      },
    ];
    const groups = groupWorkout(workout);
    expect(groups).toHaveLength(2);
    expect(groups?.[0].isSuperset).toBe(true);
    expect(groups?.[0].id).toBe("ss-1");
    expect(groups?.[0].exercises).toHaveLength(2);
    expect(groups?.[1].isSuperset).toBe(false);
  });

  it("gives each standalone exercise a unique group id", () => {
    const workout = [
      {
        exerciseName: "A",
        targetSets: 1,
        targetMetric: "reps" as const,
        targetRepsMin: 10,
        targetRepsMax: 10,
      },
      {
        exerciseName: "B",
        targetSets: 1,
        targetMetric: "reps" as const,
        targetRepsMin: 10,
        targetRepsMax: 10,
      },
    ];
    const groups = groupWorkout(workout);
    expect(groups?.[0].id).not.toBe(groups?.[1].id);
  });

  it("produces identical group ids when called twice with identical exercise sequences", () => {
    const createWorkout = () => [
      {
        exerciseName: "Squat",
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 8,
        targetRepsMax: 8,
      },
      {
        exerciseName: "Curl",
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 12,
        targetRepsMax: 12,
        supersetId: "ss-1",
      },
      {
        exerciseName: "Tricep Extension",
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 12,
        targetRepsMax: 12,
        supersetId: "ss-1",
      },
      {
        exerciseName: "Bench Press",
        targetSets: 4,
        targetMetric: "reps" as const,
        targetRepsMin: 6,
        targetRepsMax: 6,
      },
    ];

    const firstIds = groupWorkout(createWorkout())?.map((g) => g.id);
    const secondIds = groupWorkout(createWorkout())?.map((g) => g.id);

    expect(firstIds).toEqual(secondIds);
    expect(new Set(firstIds).size).toBe(3);
  });

  it("assigns unique deterministic ids when duplicate standalone exercises exist", () => {
    const createWorkout = () => [
      {
        exerciseName: "Bench Press",
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 5,
        targetRepsMax: 5,
      },
      {
        exerciseName: "  bench  press ",
        targetSets: 2,
        targetMetric: "reps" as const,
        targetRepsMin: 12,
        targetRepsMax: 12,
      },
    ];

    const firstIds = groupWorkout(createWorkout())?.map((g) => g.id);
    const secondIds = groupWorkout(createWorkout())?.map((g) => g.id);

    expect(firstIds).toHaveLength(2);
    expect(new Set(firstIds).size).toBe(2);
    expect(firstIds).toEqual(secondIds);
  });

  it("does not collide when a standalone exercise name matches a supersetId", () => {
    const workout = [
      {
        exerciseName: "ss-1",
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 10,
        targetRepsMax: 10,
      },
      {
        exerciseName: "Curl",
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 12,
        targetRepsMax: 12,
        supersetId: "ss-1",
      },
      {
        exerciseName: "Pushdown",
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 12,
        targetRepsMax: 12,
        supersetId: "ss-1",
      },
    ];

    const groups = groupWorkout(workout);
    expect(groups).toHaveLength(2);
    expect(groups?.[0].id).not.toBe(groups?.[1].id);
    expect(groups?.[1].id).toBe("ss-1");
  });
});

// ---------------------------------------------------------------------------
// formatExerciseTarget
// ---------------------------------------------------------------------------
describe("formatExerciseTarget", () => {
  const initialLocale = getCurrentLocale();

  afterEach(() => {
    setLocale(initialLocale);
  });

  it("formats fixed reps, en-dash rep ranges, durations, and distances", () => {
    setLocale("en");
    expect(
      formatExerciseTarget({ targetMetric: "reps", targetRepsMin: 5, targetRepsMax: 5 }),
    ).toEqual({
      kind: "reps",
      label: "Sets × Reps",
      value: "5",
      unit: "",
      display: "5",
    });
    expect(
      formatExerciseTarget({ targetMetric: "reps", targetRepsMin: 8, targetRepsMax: 12 }),
    ).toEqual({
      kind: "reps",
      label: "Sets × Reps",
      value: "8–12",
      unit: "",
      display: "8–12",
    });
    expect(formatExerciseTarget({ targetMetric: "duration", targetDurationSeconds: 45 })).toEqual({
      kind: "duration",
      label: "Sets × Time",
      value: "45",
      unit: "s",
      display: "45 s",
    });
    expect(formatExerciseTarget({ targetMetric: "distance", targetDistanceMeters: 40 })).toEqual({
      kind: "distance",
      label: "Sets × Distance",
      value: "40",
      unit: "m",
      display: "40 m",
    });
  });

  it("appends localized per-side cues for unilateral reps and duration targets but never distance", () => {
    setLocale("en");
    expect(
      formatExerciseTarget({
        targetMetric: "reps" as const,
        targetRepsMin: 8,
        targetRepsMax: 10,
        isUnilateral: true,
      }),
    ).toMatchObject({ value: "8–10", perSideSuffix: "/ side", display: "8–10 / side" });
    expect(
      formatExerciseTarget({
        targetMetric: "duration",
        targetDurationSeconds: 45,
        isUnilateral: true,
      }),
    ).toMatchObject({ value: "45", unit: "s", perSideSuffix: "/ side", display: "45 s / side" });
    expect(
      formatExerciseTarget({
        targetMetric: "distance",
        targetDistanceMeters: 30,
        isUnilateral: true,
      }),
    ).toEqual({
      kind: "distance",
      label: "Sets × Distance",
      value: "30",
      unit: "m",
      display: "30 m",
    });

    setLocale("de");
    expect(
      formatExerciseTarget({
        targetMetric: "reps" as const,
        targetRepsMin: 10,
        targetRepsMax: 10,
        isUnilateral: true,
      }),
    ).toMatchObject({ value: "10", perSideSuffix: "/ Seite", display: "10 / Seite" });
  });
});

// ---------------------------------------------------------------------------
// formatExerciseLoad
// ---------------------------------------------------------------------------
describe("formatExerciseLoad", () => {
  const initialLocale = getCurrentLocale();

  afterEach(() => {
    setLocale(initialLocale);
  });

  it("formats external load with optional paired-dumbbell per-hand label", () => {
    setLocale("en");
    expect(formatExerciseLoad({ loadType: "external", targetWeightKg: 80 })).toEqual({
      value: "80",
      unit: "kg",
      full: "80 kg",
      isPureBodyweight: false,
      isWeightedBodyweight: false,
    });
    expect(
      formatExerciseLoad({ loadType: "external", targetWeightKg: 30, isPairedDumbbell: true }),
    ).toEqual({
      value: "30",
      unit: "kg",
      full: "30 kg",
      isPureBodyweight: false,
      isWeightedBodyweight: false,
      perHandLabel: "(2 × 15 kg)",
    });
    expect(formatExerciseLoad({ loadType: "external" })).toBeNull();
    expect(formatExerciseLoad({ loadType: "external", targetWeightKg: 0 })).toBeNull();
  });

  it("formats pure and weighted bodyweight in English and German", () => {
    setLocale("en");
    expect(formatExerciseLoad({ loadType: "bodyweight" })).toEqual({
      value: "BW",
      unit: "",
      full: "BW",
      isPureBodyweight: true,
      isWeightedBodyweight: false,
    });
    expect(formatExerciseLoad({ loadType: "weighted_bodyweight", targetWeightKg: 15 })).toEqual({
      value: "BW + 15",
      unit: "kg",
      full: "BW + 15 kg",
      isPureBodyweight: false,
      isWeightedBodyweight: true,
    });
    expect(formatExerciseLoad({ loadType: "weighted_bodyweight" })).toEqual({
      value: "BW",
      unit: "",
      full: "BW",
      isPureBodyweight: true,
      isWeightedBodyweight: false,
    });

    setLocale("de");
    expect(formatExerciseLoad({ loadType: "bodyweight" })).toEqual({
      value: "Eigengew.",
      unit: "",
      full: "Eigengew.",
      isPureBodyweight: true,
      isWeightedBodyweight: false,
    });
    expect(formatExerciseLoad({ loadType: "weighted_bodyweight", targetWeightKg: 12.5 })).toEqual({
      value: "Eigengew. + 12.5",
      unit: "kg",
      full: "Eigengew. + 12.5 kg",
      isPureBodyweight: false,
      isWeightedBodyweight: true,
    });
  });

  it("returns null for loadType none", () => {
    expect(formatExerciseLoad({ loadType: "none" })).toBeNull();
    expect(formatExerciseLoad({ loadType: "none", targetWeightKg: 10 })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// formatDurationSeconds & formatDurationMinutes
// ---------------------------------------------------------------------------
describe("formatDurationSeconds", () => {
  it("formats zero, negative, non-finite, and sub-minute seconds", () => {
    expect(formatDurationSeconds(0)).toEqual({ value: "0", unit: "s" });
    expect(formatDurationSeconds(-10)).toEqual({ value: "0", unit: "s" });
    expect(formatDurationSeconds(Number.NaN)).toEqual({ value: "0", unit: "s" });
    expect(formatDurationSeconds(Number.POSITIVE_INFINITY)).toEqual({ value: "0", unit: "s" });
    expect(formatDurationSeconds(45)).toEqual({ value: "45", unit: "s" });
  });

  it("formats exact minute multiples without seconds", () => {
    expect(formatDurationSeconds(60)).toEqual({ value: "1", unit: "min" });
    expect(formatDurationSeconds(120)).toEqual({ value: "2", unit: "min" });
  });

  it("formats non-integer minute durations as m:ss min", () => {
    expect(formatDurationSeconds(65)).toEqual({ value: "1:05", unit: "min" });
    expect(formatDurationSeconds(90)).toEqual({ value: "1:30", unit: "min" });
  });
});

describe("formatDurationMinutes", () => {
  it("formats fractional and whole minutes consistently", () => {
    expect(formatDurationMinutes(0.75)).toEqual({ value: "45", unit: "s" });
    expect(formatDurationMinutes(1)).toEqual({ value: "1", unit: "min" });
    expect(formatDurationMinutes(1.08)).toEqual({ value: "1:05", unit: "min" });
    expect(formatDurationMinutes(1.5)).toEqual({ value: "1:30", unit: "min" });
    expect(formatDurationMinutes(2)).toEqual({ value: "2", unit: "min" });
  });
});

// ---------------------------------------------------------------------------
// renderMarkdown (re-export smoke check; full suite in shared/presentation/lib/markdown.test.ts)
// ---------------------------------------------------------------------------
describe("renderMarkdown", () => {
  it("re-exports shared renderMarkdown helper", () => {
    expect(renderMarkdown("**bold**")).toContain("<strong>bold</strong>");
  });
});

// ---------------------------------------------------------------------------
// titleClass
// ---------------------------------------------------------------------------
describe("titleClass", () => {
  it("returns muted style when completed", () => {
    const classes = titleClass(true);
    expect(classes[0]).toContain("text-muted-foreground");
  });

  it("returns bold style when not completed", () => {
    const classes = titleClass(false);
    expect(classes[0]).toContain("font-bold");
  });
});

// ---------------------------------------------------------------------------
// setSegments
// ---------------------------------------------------------------------------
describe("setSegments", () => {
  it("returns array of given length", () => {
    expect(setSegments(4)).toHaveLength(4);
  });

  it("returns at least 1 segment for 0 sets", () => {
    expect(setSegments(0)).toHaveLength(1);
  });

  it("returns at least 1 segment for negative sets", () => {
    expect(setSegments(-1)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// priorityBadgeVariant, duration & set formatting
// ---------------------------------------------------------------------------
describe("priorityBadgeVariant, formatDurationRangeLabel, and formatPlannedMuscleSets", () => {
  it("maps focus, maintain, and normal to info, warning, and surface", () => {
    expect(priorityBadgeVariant("focus")).toBe("info");
    expect(priorityBadgeVariant("maintain")).toBe("warning");
    expect(priorityBadgeVariant("normal")).toBe("surface");
  });

  it("formats single vs ranged session durations", () => {
    expect(formatDurationRangeLabel(42, 42)).toBe("42");
    expect(formatDurationRangeLabel(38, 45)).toBe("38–45");
  });

  it("shows direct and effective sets when secondary volume differs from direct sets", () => {
    setLocale("en");
    expect(formatPlannedMuscleSets({ directSets: 10, effectiveSets: 10 })).toContain("10");
    const withSecondary = formatPlannedMuscleSets({ directSets: 0, effectiveSets: 3.5 });
    expect(withSecondary).toContain("0");
    expect(withSecondary).toContain("3.5");
  });
});

// ---------------------------------------------------------------------------
// formatExercisePrescription & formatTrainingPlanForShare
// ---------------------------------------------------------------------------
describe("formatExercisePrescription & formatTrainingPlanForShare", () => {
  const initialLocale = getCurrentLocale();

  afterEach(() => {
    setLocale(initialLocale);
  });

  it("formats distance, duration, reps, unilateral cues, and sets-only fallback consistently", () => {
    setLocale("en");
    expect(
      formatExercisePrescription({
        targetSets: 3,
        targetMetric: "distance",
        targetDistanceMeters: 40,
      }),
    ).toBe("3 × 40 m");
    expect(
      formatExercisePrescription({
        targetSets: 3,
        targetMetric: "duration",
        targetDurationSeconds: 60,
      }),
    ).toBe("3 × 1 min");
    expect(
      formatExercisePrescription({
        targetSets: 3,
        targetMetric: "duration",
        targetDurationSeconds: 45,
        isUnilateral: true,
      }),
    ).toBe("3 × 45 s / side");
    expect(
      formatExercisePrescription({
        targetSets: 4,
        targetMetric: "reps" as const,
        targetRepsMin: 8,
        targetRepsMax: 10,
      }),
    ).toBe("4 × 8–10");
    expect(
      formatExercisePrescription({
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 8,
        targetRepsMax: 12,
        isUnilateral: true,
      }),
    ).toBe("3 × 8–12 / side");
    expect(formatExercisePrescription({ targetSets: 3 })).toBe("3 sets");
    expect(formatExercisePrescription({ targetSets: 1 })).toBe("1 set");
  });

  it("formats a German training plan with messenger markers, supersets, unconditional week labels, and no branding/notes", () => {
    setLocale("de");

    const output = formatTrainingPlanForShare({
      cycleWeeks: 2,
      sessions: [
        {
          id: "W1-S1",
          weekNumber: 1,
          sessionLabel: "Upper A",
          focusDescription: "Push & Pull Fokus",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 10,
              loadType: "external",
              targetWeightKg: 80,
              targetRpe: 8,
              restSeconds: 120,
              notes: "Pause 1s on chest",
            },
            {
              exerciseName: "Barbell Row",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 10,
              targetRepsMax: 12,
              restSeconds: 90,
              supersetId: "ss-1",
            },
            {
              exerciseName: "Face Pulls",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 15,
              targetRepsMax: 15,
              supersetId: "ss-1",
            },
          ],
        },
        {
          id: "W2-S1",
          weekNumber: 2,
          sessionLabel: "Conditioning",
          focusDescription: "  ",
          exercises: [
            {
              exerciseName: "Farmer's Walk",
              targetSets: 4,
              targetMetric: "distance",
              targetDistanceMeters: 40,
              restSeconds: 0,
              supersetId: "orphan-ss",
            },
            {
              exerciseName: "Plank",
              targetSets: 3,
              targetMetric: "duration",
              targetDurationSeconds: 60,
            },
          ],
        },
      ],
    });

    expect(output).toBe(
      [
        "*Trainingsplan (2 Wochen)*",
        "",
        "*Upper A · Woche 1*  ",
        "_Push & Pull Fokus_",
        "",
        "- Bench Press — 3 × 8–10 · 80 kg · RPE 8 · 120 s Pause",
        "- *Supersatz*",
        "  - Barbell Row — 3 × 10–12 · 90 s Pause",
        "  - Face Pulls — 3 × 15",
        "",
        "*Conditioning · Woche 2*",
        "",
        "- Farmer's Walk — 4 × 40 m",
        "- Plank — 3 × 1 Min.",
      ].join("\n"),
    );
    expect(output).not.toContain("Pause 1s on chest");
    expect(output).not.toMatch(/GainzAI|Erstellt mit/i);
  });

  it("formats an English training plan with singular cycle week and week fallback when label is blank", () => {
    setLocale("en");

    const output = formatTrainingPlanForShare({
      cycleWeeks: 1,
      sessions: [
        {
          id: "W1-S1",
          weekNumber: 1,
          sessionLabel: "  ",
          focusDescription: "Strength",
          exercises: [
            {
              exerciseName: "Deadlift",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 5,
              targetRepsMax: 5,
              loadType: "external",
              targetWeightKg: 140,
              targetRpe: 8.5,
              restSeconds: 180,
            },
          ],
        },
      ],
    });

    expect(output).toBe(
      [
        "*Training Plan (1 Week)*",
        "",
        "*Week 1*  ",
        "_Strength_",
        "",
        "- Deadlift — 3 × 5 · 140 kg · RPE 8.5 · 180 s rest",
      ].join("\n"),
    );
  });

  it("returns only the header without trailing blank lines when sessions are empty", () => {
    setLocale("en");
    expect(formatTrainingPlanForShare({ cycleWeeks: 2, sessions: [] })).toBe(
      "*Training Plan (2 Weeks)*",
    );
  });

  it("sanitizes markers and newlines, ignores non-positive/non-finite RPE and rest, and handles edge-case superset/empty sessions", () => {
    setLocale("en");

    const output = formatTrainingPlanForShare({
      cycleWeeks: 1,
      sessions: [
        {
          id: "W1-S1",
          weekNumber: 1,
          sessionLabel: "*Upper\nHeavy*",
          focusDescription: "_Push_\nFocus",
          exercises: [
            {
              exerciseName: "Bench\nPress",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 10,
              loadType: "external",
              targetWeightKg: 80,
              targetRpe: 0,
              restSeconds: Number.POSITIVE_INFINITY,
              supersetId: "ss-split",
            },
            {
              exerciseName: "Squat",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 5,
              targetRepsMax: 5,
              targetRpe: Number.NaN,
              supersetId: "   ",
            },
            {
              exerciseName: "Row",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 10,
              targetRepsMax: 10,
              supersetId: "ss-split",
            },
            {
              exerciseName: "Curl",
              targetSets: 2,
              targetMetric: "reps" as const,
              targetRepsMin: 12,
              targetRepsMax: 12,
              supersetId: "   ",
            },
          ],
        },
        {
          id: "W1-S2",
          weekNumber: 1,
          sessionLabel: "***",
          focusDescription: "___",
          exercises: [],
        },
      ],
    });

    expect(output).toBe(
      [
        "*Training Plan (1 Week)*",
        "",
        "*Upper Heavy · Week 1*  ",
        "_Push Focus_",
        "",
        "- *Superset*",
        "  - Bench Press — 3 × 8–10 · 80 kg",
        "  - Row — 3 × 10",
        "- Squat — 3 × 5",
        "- Curl — 2 × 12",
        "",
        "*Week 1*",
      ].join("\n"),
    );
  });
});

describe("resolveTodaysCoachWorkoutWithMeta", () => {
  it("skips coach workouts generated inside closed deload windows while returning workouts outside them", () => {
    const todayIso = "2026-12-03";
    const closedStart = new Date("2026-12-03T08:00:00.000Z");
    const closedEnd = new Date("2026-12-03T10:00:00.000Z");

    const messages = [
      {
        id: "coach-pre",
        role: "coach" as const,
        content: JSON.stringify({
          coachMessage: "Regular session",
          recommendedWorkout: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        }),
        timestamp: "2026-12-03T07:00:00.000Z",
        sessionId: "s1",
        logsCount: 0,
        workoutContext: { trainingDay: todayIso },
      },
      {
        id: "coach-deload",
        role: "coach" as const,
        content: JSON.stringify({
          coachMessage: "Deload session",
          recommendedWorkout: [
            {
              exerciseName: "Bench Press",
              targetSets: 2,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        }),
        timestamp: "2026-12-03T09:00:00.000Z",
        sessionId: "s1",
        logsCount: 0,
        workoutContext: { trainingDay: todayIso },
      },
    ];

    const withoutFilter = resolveTodaysCoachWorkoutWithMeta({
      messages,
      trainingDay: todayIso,
    });
    expect(withoutFilter?.workout[0]?.targetSets).toBe(2);
    expect(withoutFilter?.timestamp).toBe("2026-12-03T09:00:00.000Z");

    const withClosedWindow = resolveTodaysCoachWorkoutWithMeta({
      messages,
      trainingDay: todayIso,
      isTimestampStale: (ts) => {
        const ms = Date.parse(ts);
        return ms >= closedStart.getTime() && ms <= closedEnd.getTime();
      },
    });
    expect(withClosedWindow?.workout[0]?.targetSets).toBe(3);
    expect(withClosedWindow?.timestamp).toBe("2026-12-03T07:00:00.000Z");
  });

  it("supersedes earlier same-day recommendedWorkout after a non-structural PlanProposal is adopted", () => {
    const todayIso = "2026-12-30";
    const planCreatedAt = "2026-12-20T00:00:00.000Z";
    const messages = [
      {
        id: "coach-old-workout",
        role: "coach" as const,
        content: JSON.stringify({
          coachMessage: "Original today workout",
          recommendedWorkout: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        }),
        timestamp: "2026-12-30T09:00:00.000Z",
        sessionId: "W1-S1",
        logsCount: 0,
        workoutContext: { trainingDay: todayIso, planCreatedAt, sessionId: "W1-S1" },
      },
      {
        id: "coach-adopted-proposal",
        role: "coach" as const,
        content: JSON.stringify({
          coachMessage: "Adopted updated plan with supersets",
          trainingPlan: { cycleWeeks: 2, sessions: [] },
        }),
        timestamp: "2026-12-30T10:00:00.000Z",
        sessionId: "W1-S1",
        logsCount: 0,
        planProposalAppliedAt: "2026-12-30T10:05:00.000Z",
      },
    ];

    expect(
      resolveTodaysCoachWorkoutWithMeta({
        messages,
        trainingDay: todayIso,
        planCreatedAt,
        activeSessionId: "W1-S1",
      }),
    ).toBeUndefined();

    // A subsequent acute same-day coaching card after adoption still resolves normally
    const withPostAdoptionCard = [
      ...messages,
      {
        id: "coach-later-tweak",
        role: "coach" as const,
        content: JSON.stringify({
          coachMessage: "Lighter today due to mild soreness",
          recommendedWorkout: [
            {
              exerciseName: "Incline DB Press",
              targetSets: 2,
              targetMetric: "reps" as const,
              targetRepsMin: 10,
              targetRepsMax: 10,
            },
          ],
        }),
        timestamp: "2026-12-30T10:15:00.000Z",
        sessionId: "W1-S1",
        logsCount: 0,
        workoutContext: { trainingDay: todayIso, planCreatedAt, sessionId: "W1-S1" },
      },
    ];

    const resolved = resolveTodaysCoachWorkoutWithMeta({
      messages: withPostAdoptionCard,
      trainingDay: todayIso,
      planCreatedAt,
      activeSessionId: "W1-S1",
    });
    expect(resolved?.workout[0]?.exerciseName).toBe("Incline DB Press");
  });
});
