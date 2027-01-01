import {
  computeDeloadLoadKg,
  computeDeloadTargetSets,
  isCardioOrMobilityExercise,
} from "@shared-edge/deloadMath";
import type { LoadType, TargetMetric } from "@/modules/sharedKernel/domain";
import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import {
  classifyExercise,
  type EquipmentStation,
  type ExerciseMovementPattern,
  type ExerciseStepMetadata,
  type MuscleActivation,
  resolveProgressionStepKg,
} from "./exerciseMuscleMap";
import { resolveLatestWorkingLoadFromLogs } from "./progression";

export const DELOAD_TARGET_RPE = 6.5;

export { computeDeloadTargetSets, isCardioOrMobilityExercise };

export interface DeloadOverlayExerciseShape {
  exerciseName: string;
  targetSets: number;
  targetMetric?: TargetMetric;
  targetRepsMin?: number;
  targetRepsMax?: number;
  targetDurationSeconds?: number;
  targetDistanceMeters?: number;
  loadType?: LoadType;
  targetWeightKg?: number;
  targetRpe?: number;
  equipmentType?: EquipmentStation;
  movementPattern?: ExerciseMovementPattern;
  isPairedDumbbell?: boolean;
  isUnilateral?: boolean;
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
  explicitMetadata?: ExerciseStepMetadata,
): { baseKg: number; stepKg: number } {
  const category = classifyExercise(exerciseName, options?.overrideMap, explicitMetadata);
  if (options?.logs && options.logs.length > 0) {
    const resolved = resolveLatestWorkingLoadFromLogs(
      exerciseName,
      category,
      options.logs,
      options.sessionStartBoundaryMs,
      fallbackKg,
      options.overrideMap,
      explicitMetadata,
    );
    return { baseKg: resolved.latestWeightKg ?? fallbackKg, stepKg: resolved.stepKg };
  }
  return {
    baseKg: fallbackKg,
    stepKg: resolveProgressionStepKg(
      exerciseName,
      category,
      [],
      fallbackKg,
      options?.overrideMap,
      explicitMetadata,
    ),
  };
}

/** Resolves the deload target load (kg) for manual exercise selection using non-deload working logs. */
export function resolveDeloadPrefillWeightKg(
  exerciseName: string,
  logs: readonly ExerciseLog[],
  overrideMap?: Record<string, MuscleActivation>,
  explicitMetadata?: ExerciseStepMetadata,
): number | null {
  const category = classifyExercise(exerciseName, overrideMap, explicitMetadata);
  const { latestWeightKg, stepKg } = resolveLatestWorkingLoadFromLogs(
    exerciseName,
    category,
    logs,
    undefined,
    undefined,
    overrideMap,
    explicitMetadata,
  );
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

function projectDeloadLoad(
  ex: DeloadOverlayExerciseShape,
  options?: ProjectDeloadWorkoutOptions,
  explicitMetadata?: ExerciseStepMetadata,
): { loadType?: LoadType; targetWeightKg?: number } {
  // Never backfill historical logged weights onto pure bodyweight or unloaded exercises.
  if (ex.loadType === "bodyweight" || ex.loadType === "none") {
    return { loadType: ex.loadType, targetWeightKg: undefined };
  }

  const hasNumericWeight =
    typeof ex.targetWeightKg === "number" &&
    Number.isFinite(ex.targetWeightKg) &&
    ex.targetWeightKg > 0;

  if (ex.loadType === "weighted_bodyweight") {
    if (!hasNumericWeight || ex.targetWeightKg == null) {
      return { loadType: "bodyweight", targetWeightKg: undefined };
    }
    const { baseKg, stepKg } = resolveBaseLoadAndStepKg(
      ex.exerciseName,
      ex.targetWeightKg,
      options,
      explicitMetadata,
    );
    // Bypass 15% light-isolation hold so low added loads (+5kg/+10kg) still step down toward 0kg (pure bodyweight)
    const scaled = computeDeloadLoadKg(baseKg, stepKg, {
      bypassLightHold: true,
      allowZeroFloor: true,
    });
    if (scaled <= 0) {
      return { loadType: "bodyweight", targetWeightKg: undefined };
    }
    return { loadType: "weighted_bodyweight", targetWeightKg: scaled };
  }

  // External load (or omitted loadType on legacy test fixtures): allow log-history backfill only when external
  if (!hasNumericWeight || ex.targetWeightKg == null) {
    if (!options?.logs || options.logs.length === 0) {
      return { ...(ex.loadType ? { loadType: ex.loadType } : {}), targetWeightKg: undefined };
    }
    const deloadKg = resolveDeloadPrefillWeightKg(
      ex.exerciseName,
      options.logs,
      options.overrideMap,
      explicitMetadata,
    );
    return {
      ...(ex.loadType ? { loadType: ex.loadType } : {}),
      ...(deloadKg != null && deloadKg > 0 ? { targetWeightKg: deloadKg } : {}),
    };
  }

  const { baseKg, stepKg } = resolveBaseLoadAndStepKg(
    ex.exerciseName,
    ex.targetWeightKg,
    options,
    explicitMetadata,
  );
  const scaled = computeDeloadLoadKg(baseKg, stepKg);
  return {
    ...(ex.loadType ? { loadType: ex.loadType } : {}),
    targetWeightKg: scaled,
  };
}

/**
 * Applies a non-destructive deload overlay (~-45% sets, ~-10% quantized load, RPE 6.5)
 * purely on structured `{ loadType, targetWeightKg }` while leaving unloaded cardio/mobility untouched.
 */
export function projectDeloadExercise<T extends DeloadOverlayExerciseShape>(
  ex: T,
  options?: ProjectDeloadWorkoutOptions,
): T {
  if (isCardioOrMobilityExercise(ex)) {
    return { ...ex };
  }

  const explicitMetadata: ExerciseStepMetadata = {
    equipmentType: ex.equipmentType,
    movementPattern: ex.movementPattern,
    isPairedDumbbell: ex.isPairedDumbbell,
    isUnilateral: ex.isUnilateral,
  };
  const nextLoad = projectDeloadLoad(ex, options, explicitMetadata);
  const { targetWeightKg: _prevWeight, ...rest } = ex;

  return {
    ...rest,
    targetSets: computeDeloadTargetSets(ex.targetSets),
    ...(nextLoad.loadType !== undefined ? { loadType: nextLoad.loadType } : {}),
    ...(nextLoad.targetWeightKg !== undefined ? { targetWeightKg: nextLoad.targetWeightKg } : {}),
    targetRpe: DELOAD_TARGET_RPE,
  } as T;
}

/** Projects a full planned session exercise list onto deload volume, load, and RPE targets. */
export function projectDeloadWorkout<T extends DeloadOverlayExerciseShape>(
  exercises: readonly T[],
  options?: ProjectDeloadWorkoutOptions,
): T[] {
  return exercises.map((ex) => projectDeloadExercise(ex, options));
}
