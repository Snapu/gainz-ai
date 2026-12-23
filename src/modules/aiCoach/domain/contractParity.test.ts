import { describe, expect, it } from "vitest";
import {
  classifyExercise,
  computeDeloadLoadKg,
  computeDeloadTargetSets,
  projectDeloadWorkout,
  resolveProgressionStepKg,
} from "@/modules/trainingInsights/domain";
import {
  computeDeloadLoadKg as edgeComputeDeloadLoadKg,
  computeDeloadTargetSets as edgeComputeDeloadTargetSets,
  computeFallbackDeloadLoadKg as edgeComputeFallbackDeloadLoadKg,
  parseNumericTargetWeightKg as edgeParseNumericTargetWeightKg,
  resolveFallbackDeloadStepKg as edgeResolveFallbackDeloadStepKg,
} from "../../../../supabase/functions/_shared/deloadMath";
import {
  isDuration as edgeIsDuration,
  parseFirstRep as edgeParseFirstRep,
  splitReps as edgeSplitReps,
  upcastLegacyExercise as edgeUpcastLegacyExercise,
} from "../../../../supabase/functions/ai-coach/postProcess";
import { sanitizeSuggestedFollowUps as edgeSanitizeSuggestedFollowUps } from "../../../../supabase/functions/ai-coach/schemas";
import {
  isDuration,
  parseFirstRep,
  sanitizeSuggestedFollowUps,
  splitReps,
  upcastLegacyExercise,
} from "./index";

describe("aiCoach Client & Edge cross-boundary contract parity", () => {
  const repEdgeCases: Array<string | undefined> = [
    "45s",
    "8-12",
    "0m",
    "30 secs",
    "1 min",
    "30 sec hold",
    "500m",
    "10",
    "AMRAP",
    "to failure",
    "10 reps",
    "",
    undefined,
  ];

  it("maintains 100% parity on isDuration across all rep and duration edge cases", () => {
    for (const input of repEdgeCases) {
      expect(isDuration(input)).toBe(edgeIsDuration(input));
    }
  });

  it("maintains 100% parity on parseFirstRep across all rep range and duration edge cases", () => {
    for (const input of repEdgeCases) {
      expect(parseFirstRep(input)).toBe(edgeParseFirstRep(input));
    }
  });

  it("maintains 100% parity on splitReps across all rep and unit edge cases", () => {
    for (const input of repEdgeCases) {
      expect(splitReps(input)).toEqual(edgeSplitReps(input));
    }
  });

  it("maintains 100% parity on upcastLegacyExercise across all rep, distance, and duration cases", () => {
    for (const targetReps of [...repEdgeCases, "0s", "2 hr", "1.5 min"]) {
      const legacy = { exerciseName: "Plank", targetReps };
      expect(upcastLegacyExercise(legacy)).toEqual(edgeUpcastLegacyExercise(legacy));
    }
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

  it("maintains 100% parity on resolveFallbackDeloadStepKg vs client resolveProgressionStepKg across equipment and movement categories", () => {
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
      ["Hip Adduction", 85],
    ];
    for (const [name, weight] of cases) {
      expect(edgeResolveFallbackDeloadStepKg(name, weight)).toBe(
        resolveProgressionStepKg(name, classifyExercise(name), [], weight),
      );
    }
    expect(edgeResolveFallbackDeloadStepKg("Hip Abduction", 85)).toBe(2.5);
    expect(edgeResolveFallbackDeloadStepKg("Hip Adduction", 85)).toBe(2.5);
  });

  it("maintains 100% parity between client projectDeloadWorkout and Edge parseNumericTargetWeightKg on annotated weights", () => {
    const [clientProjected] = projectDeloadWorkout([
      {
        exerciseName: "Barbell Row",
        targetSets: 3,
        targetReps: "8-10",
        targetWeight: "80kg total",
      },
    ]);
    const parsedEdgeKg = edgeParseNumericTargetWeightKg("80kg total");
    expect(parsedEdgeKg).toBe(80);
    const edgeProjectedKg = edgeComputeFallbackDeloadLoadKg("Barbell Row", parsedEdgeKg ?? 0);
    expect(edgeProjectedKg).toBe(72.5);
    expect(clientProjected?.targetWeight).toBe(`${edgeProjectedKg}kg`);
  });
});
