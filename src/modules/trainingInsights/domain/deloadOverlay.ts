import {
  computeDeloadLoadKg,
  computeDeloadTargetSets,
  EXACT_BODYWEIGHT_TARGET_RE,
  formatClampedTargetWeight,
  isPureCardioOrTimedExercise,
  parseNumericTargetWeightKg,
} from "@shared-edge/deloadMath";
import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import {
  classifyExercise,
  type MuscleActivation,
  resolveProgressionStepKg,
} from "./exerciseMuscleMap";
import { resolveLatestWorkingLoadFromLogs } from "./progression";

export { computeDeloadTargetSets, isPureCardioOrTimedExercise };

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
  overrideMap?: Record<string, MuscleActivation>;
  sessionStartBoundaryMs?: number;
}

function resolveBaseLoadAndStepKg(
  exerciseName: string,
  fallbackKg: number,
  options?: ProjectDeloadWorkoutOptions,
): { baseKg: number; stepKg: number } {
  const category = classifyExercise(exerciseName, options?.overrideMap);
  if (options?.logs && options.logs.length > 0) {
    const resolved = resolveLatestWorkingLoadFromLogs(
      exerciseName,
      category,
      options.logs,
      options.sessionStartBoundaryMs,
      fallbackKg,
    );
    return { baseKg: resolved.latestWeightKg ?? fallbackKg, stepKg: resolved.stepKg };
  }
  return {
    baseKg: fallbackKg,
    stepKg: resolveProgressionStepKg(exerciseName, category, [], fallbackKg),
  };
}

/** Resolves the deload target load (kg) for manual exercise selection using non-deload working logs. */
export function resolveDeloadPrefillWeightKg(
  exerciseName: string,
  logs: readonly ExerciseLog[],
  overrideMap?: Record<string, MuscleActivation>,
): number | null {
  const category = classifyExercise(exerciseName, overrideMap);
  const { latestWeightKg, stepKg } = resolveLatestWorkingLoadFromLogs(exerciseName, category, logs);
  if (latestWeightKg == null || latestWeightKg <= 0) return null;
  return computeDeloadLoadKg(latestWeightKg, stepKg);
}

export interface ManualDeloadPrefillMetrics {
  reps?: number;
  weight?: number;
  distance?: number;
  duration?: number;
  rpe?: number;
}

function isPureTimedOrDistanceLog(baseLog: ManualDeloadPrefillMetrics): boolean {
  return (
    ((baseLog.duration != null && baseLog.duration > 0) ||
      (baseLog.distance != null && baseLog.distance > 0)) &&
    !(baseLog.reps != null && baseLog.reps > 0) &&
    !(baseLog.weight != null && baseLog.weight > 0)
  );
}

/**
 * Resolves manual LogExerciseSheet prefill metrics during an active deload:
 * leaves pure timed/distance movements untouched (no forced RPE) and otherwise
 * fills -10% pre-deload load quantized to observed steps + RPE 6.5.
 */
export function resolveManualDeloadPrefill(
  exerciseName: string,
  baseLog: ManualDeloadPrefillMetrics | undefined,
  logs: readonly ExerciseLog[],
  overrideMap?: Record<string, MuscleActivation>,
): ManualDeloadPrefillMetrics {
  if (baseLog && isPureTimedOrDistanceLog(baseLog)) {
    return baseLog;
  }

  const deloadWeightKg = resolveDeloadPrefillWeightKg(exerciseName, logs, overrideMap);
  if (baseLog == null && deloadWeightKg == null) {
    return {};
  }
  return {
    ...baseLog,
    ...(deloadWeightKg != null ? { weight: deloadWeightKg } : {}),
    rpe: 6.5,
  };
}

/**
 * Resolves manual LogExerciseSheet prefill metrics for the current client mode:
 * - Active deload: -10% quantized pre-deload load at RPE 6.5 (pure timed/distance untouched).
 * - Normal mode: base working log unchanged.
 */
export function resolveManualPhasePrefill(
  exerciseName: string,
  baseLog: ManualDeloadPrefillMetrics | undefined,
  logs: readonly ExerciseLog[],
  isDeloadActive: boolean,
  overrideMap?: Record<string, MuscleActivation>,
): ManualDeloadPrefillMetrics | undefined {
  if (isDeloadActive) {
    return resolveManualDeloadPrefill(exerciseName, baseLog, logs, overrideMap);
  }
  return baseLog;
}

function projectDeloadTargetWeight(
  exerciseName: string,
  targetWeight: string | undefined,
  options?: ProjectDeloadWorkoutOptions,
): string | undefined {
  const trimmed = targetWeight?.trim() ?? "";
  if (!trimmed) {
    if (!options?.logs || options.logs.length === 0) return targetWeight;
    const deloadKg = resolveDeloadPrefillWeightKg(exerciseName, options.logs, options.overrideMap);
    return deloadKg != null && deloadKg > 0 ? `${deloadKg}kg` : targetWeight;
  }
  if (EXACT_BODYWEIGHT_TARGET_RE.test(trimmed)) return targetWeight;

  const parsedKg = parseNumericTargetWeightKg(trimmed);
  if (parsedKg === null) return targetWeight;
  const { baseKg, stepKg } = resolveBaseLoadAndStepKg(exerciseName, parsedKg, options);
  const scaled = computeDeloadLoadKg(baseKg, stepKg);
  return formatClampedTargetWeight(trimmed, scaled);
}

/**
 * Applies a non-destructive deload overlay (-40-50% sets, -10% quantized load, RPE 6.5)
 * while preserving bodyweight prefixes and leaving pure cardio/time/distance items untouched.
 */
export function projectDeloadExercise<T extends DeloadOverlayExerciseShape>(
  ex: T,
  options?: ProjectDeloadWorkoutOptions,
): T {
  if (isPureCardioOrTimedExercise(ex)) {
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
