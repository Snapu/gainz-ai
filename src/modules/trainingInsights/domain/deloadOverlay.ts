import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import type { DeloadExcludeRange } from "./deloadPhase";
import {
  classifyExercise,
  type MuscleActivation,
  resolveProgressionStepKg,
} from "./exerciseMuscleMap";
import { computeDeloadLoadKg, resolveProgressionStepKgFromLogs } from "./progression";

export interface DeloadOverlayExerciseShape {
  exerciseName: string;
  targetSets: number;
  targetReps?: string;
  targetDurationSeconds?: number;
  targetDistanceMeters?: number;
  targetWeight?: string;
  targetRpe?: number;
}

export interface ProjectDeloadWorkoutOptions {
  logs?: readonly ExerciseLog[];
  excludeRanges?: readonly DeloadExcludeRange[];
  overrideMap?: Record<string, MuscleActivation>;
  sessionStartBoundaryMs?: number;
}

const EXACT_BODYWEIGHT_RE = /^(?:bodyweight|bw|körpergewicht|eigengewicht|eigengew\.?)$/i;
const WEIGHTED_BODYWEIGHT_RE =
  /^(?:bodyweight|bw|körpergewicht|eigengewicht|eigengew\.?)\s*\+\s*(\d+(?:[.,]\d+)?)/i;
const PAIR_WEIGHT_RE = /^2\s*[×x*]\s*(\d+(?:[.,]\d+)?)/i;
const RANGE_WEIGHT_RE = /(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)/;
const NUMERIC_WEIGHT_RE = /^(\d+(?:[.,]\d+)?)\s*(?:kg)?$/i;

/** Reduces planned working sets by ~45% (min 2 sets, or 1 set if 1-2 sets planned). */
export function computeDeloadTargetSets(plannedSets: number): number {
  if (!Number.isFinite(plannedSets) || plannedSets <= 0) return 1;
  return plannedSets <= 2 ? 1 : Math.max(2, Math.round(plannedSets * 0.55));
}

function resolveStepKgForWeight(
  exerciseName: string,
  weightKg: number,
  options?: ProjectDeloadWorkoutOptions,
): number {
  const category = classifyExercise(exerciseName, options?.overrideMap);
  if (options?.logs && options.logs.length > 0) {
    return resolveProgressionStepKgFromLogs(
      exerciseName,
      category,
      options.logs,
      options.sessionStartBoundaryMs,
      options.excludeRanges,
      weightKg,
    );
  }
  return resolveProgressionStepKg(exerciseName, category, [], weightKg);
}

function projectDeloadTargetWeight(
  exerciseName: string,
  targetWeight: string | undefined,
  options?: ProjectDeloadWorkoutOptions,
): string | undefined {
  if (!targetWeight) return targetWeight;
  const trimmed = targetWeight.trim();
  if (!trimmed || EXACT_BODYWEIGHT_RE.test(trimmed)) return targetWeight;

  const bwPlusMatch = trimmed.match(WEIGHTED_BODYWEIGHT_RE);
  if (bwPlusMatch?.[1]) {
    const addedKg = Number.parseFloat(bwPlusMatch[1].replace(",", "."));
    if (!Number.isFinite(addedKg) || addedKg <= 0) return targetWeight;
    const stepKg = resolveStepKgForWeight(exerciseName, addedKg, options);
    const scaled = computeDeloadLoadKg(addedKg, stepKg);
    return `BW + ${scaled}kg`;
  }

  let parsedKg: number | null = null;
  const pairMatch = trimmed.match(PAIR_WEIGHT_RE);
  if (pairMatch?.[1]) {
    const perHand = Number.parseFloat(pairMatch[1].replace(",", "."));
    if (Number.isFinite(perHand) && perHand > 0) parsedKg = Math.round(perHand * 2 * 100) / 100;
  } else {
    const rangeMatch = trimmed.match(RANGE_WEIGHT_RE);
    if (rangeMatch?.[2]) {
      const upper = Number.parseFloat(rangeMatch[2].replace(",", "."));
      if (Number.isFinite(upper) && upper > 0) parsedKg = upper;
    } else {
      const numericMatch = trimmed.match(NUMERIC_WEIGHT_RE);
      if (numericMatch?.[1]) {
        const val = Number.parseFloat(numericMatch[1].replace(",", "."));
        if (Number.isFinite(val) && val > 0) parsedKg = val;
      }
    }
  }

  if (parsedKg === null) return targetWeight;
  const stepKg = resolveStepKgForWeight(exerciseName, parsedKg, options);
  const scaled = computeDeloadLoadKg(parsedKg, stepKg);
  return `${scaled}kg`;
}

/**
 * Applies a non-destructive deload overlay (-40-50% sets, -10% quantized load, RPE 6.5)
 * while preserving bodyweight prefixes and leaving pure cardio/time/distance items untouched.
 */
export function projectDeloadExercise<T extends DeloadOverlayExerciseShape>(
  ex: T,
  options?: ProjectDeloadWorkoutOptions,
): T {
  const isPureCardioOrTimed =
    (ex.targetDurationSeconds != null || ex.targetDistanceMeters != null) &&
    !ex.targetReps &&
    !ex.targetWeight;
  if (isPureCardioOrTimed) {
    return { ...ex };
  }

  const nextWeight = projectDeloadTargetWeight(ex.exerciseName, ex.targetWeight, options);
  return {
    ...ex,
    targetSets: computeDeloadTargetSets(ex.targetSets),
    ...(nextWeight !== undefined ? { targetWeight: nextWeight } : {}),
    targetRpe: 6.5,
  };
}

/** Projects a full planned session exercise list onto deload volume, load, and RPE targets. */
export function projectDeloadWorkout<T extends DeloadOverlayExerciseShape>(
  exercises: readonly T[],
  options?: ProjectDeloadWorkoutOptions,
): T[] {
  return exercises.map((ex) => projectDeloadExercise(ex, options));
}
