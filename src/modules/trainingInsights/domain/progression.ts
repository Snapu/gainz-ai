import { computeDeloadLoadKg, subtractSteppedLoad } from "@shared-edge/deloadMath";
import type { LoadType } from "@/modules/sharedKernel/domain";
import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import {
  clusterLogsIntoSessions,
  type ExerciseCategory,
  type ExerciseStepMetadata,
  filterWorkingWeightedLogs,
  type MuscleActivation,
  normalizeExerciseName,
  resolveProgressionStepKg,
  roundToTwoDecimals,
} from "./exerciseMuscleMap";

export { computeDeloadLoadKg, subtractSteppedLoad };

export type ProgressionAction =
  "increase_load" | "push_reps" | "hold" | "reduce_load" | "swap" | "deload";

export type ProgressionReasonCode =
  | "all_sets_at_ceiling"
  | "working_within_range"
  | "rpe_too_high_for_jump"
  | "floor_breach_hold"
  | "floor_breach_reduce"
  | "severe_fatigue_drop_reduce"
  | "plateau_swap"
  | "active_deload"
  | "post_deload_reentry";

export type AdherenceStatus =
  "exceeded" | "met" | "missed_reps" | "missed_floor" | "weight_adjusted" | "no_prior_target";

export interface PriorPrescriptionTarget {
  targetRepsMin?: number;
  targetRepsMax?: number;
  targetWeightKg?: number;
  targetRpe?: number;
}

export interface ExerciseAdherence {
  status: AdherenceStatus;
  prescribedWeightKg?: number;
  prescribedRepsMin?: number;
  prescribedRepsMax?: number;
}

export interface ProgressionPrescription {
  action: ProgressionAction;
  reasonCode: ProgressionReasonCode;
  lastWeightKg: number;
  lastReps: number[];
  lastMaxRpe?: number;
  targetRepMin: number;
  targetRepMax: number;
  targetRpe: number;
  stepKg: number;
  prescribedWeightKg: number;
  allowWeightIncrease: boolean;
  isIsolation: boolean;
  adherence: ExerciseAdherence;
}

export interface ComputeProgressionInput {
  exerciseName: string;
  category: ExerciseCategory;
  logs: readonly ExerciseLog[];
  sessionStartBoundaryMs?: number;
  primaryGoal?: string;
  deloadActive?: boolean;
  isInPostDeloadReentry?: boolean;
  now?: Date;
  swapRecommended?: boolean;
  priorPrescription?: PriorPrescriptionTarget;
  overrideMap?: Record<string, MuscleActivation>;
  explicitMetadata?: ExerciseStepMetadata;
}

function resolvePriorRepRange(
  prior?: PriorPrescriptionTarget,
): { min: number; max: number } | null {
  if (!prior) return null;
  const rawMin =
    typeof prior.targetRepsMin === "number" &&
    Number.isFinite(prior.targetRepsMin) &&
    prior.targetRepsMin >= 1 &&
    prior.targetRepsMin <= 100
      ? Math.round(prior.targetRepsMin)
      : undefined;
  const rawMax =
    typeof prior.targetRepsMax === "number" &&
    Number.isFinite(prior.targetRepsMax) &&
    prior.targetRepsMax >= 1 &&
    prior.targetRepsMax <= 100
      ? Math.round(prior.targetRepsMax)
      : undefined;
  const a = rawMin ?? rawMax;
  const b = rawMax ?? rawMin;
  if (a === undefined || b === undefined) return null;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

/** Returns a default target rep corridor based on primary training goal and exercise category. */
export function defaultRepRangeForGoal(
  primaryGoal: string | undefined,
  category: ExerciseCategory,
): { min: number; max: number } {
  switch (primaryGoal) {
    case "lose_fat":
      return category === "isolation" ? { min: 8, max: 15 } : { min: 6, max: 12 };
    case "improve_endurance":
      return category === "isolation" ? { min: 12, max: 20 } : { min: 8, max: 15 };
    case "general_fitness":
      return { min: 8, max: 15 };
    default:
      return category === "isolation" ? { min: 10, max: 15 } : { min: 6, max: 10 };
  }
}

interface EvaluateAdherenceInput {
  priorPrescription: PriorPrescriptionTarget | undefined;
  lastWeightKg: number;
  lastReps: readonly number[];
  lastMaxRpe: number | undefined;
  targetRepMin: number;
  targetRepMax: number;
  priorTargetRpe: number;
}

function evaluateAdherence(input: EvaluateAdherenceInput): ExerciseAdherence {
  const {
    priorPrescription,
    lastWeightKg,
    lastReps,
    lastMaxRpe,
    targetRepMin,
    targetRepMax,
    priorTargetRpe,
  } = input;
  if (!priorPrescription) {
    return { status: "no_prior_target" };
  }

  const belowFloorCount = lastReps.filter((r) => r < targetRepMin).length;
  const atCeilingCount = lastReps.filter((r) => r >= targetRepMax).length;
  const prescribedWeightKg = priorPrescription.targetWeightKg;
  const weightDiff = prescribedWeightKg != null ? lastWeightKg - prescribedWeightKg : 0;
  const withinCeilingRpe = lastMaxRpe == null || lastMaxRpe <= priorTargetRpe + 0.5;

  let status: AdherenceStatus;
  if (belowFloorCount / lastReps.length >= 0.5) {
    status = "missed_floor";
  } else if (belowFloorCount > 0) {
    status = "missed_reps";
  } else if (prescribedWeightKg != null && Math.abs(weightDiff) > 0.5) {
    status =
      weightDiff > 0 && atCeilingCount === lastReps.length && withinCeilingRpe
        ? "exceeded"
        : "weight_adjusted";
  } else if (atCeilingCount === lastReps.length && withinCeilingRpe) {
    status = "exceeded";
  } else {
    status = "met";
  }

  const prescribedRange = resolvePriorRepRange(priorPrescription);

  return {
    status,
    ...(prescribedWeightKg != null ? { prescribedWeightKg } : {}),
    ...(prescribedRange
      ? { prescribedRepsMin: prescribedRange.min, prescribedRepsMax: prescribedRange.max }
      : {}),
  };
}

interface LatestWorkingSession {
  allExerciseWeights: number[];
  lastWeightKg: number;
  lastReps: number[];
  lastMaxRpe?: number;
  latestLoggedAt: Date;
}

const REENTRY_DETRAIN_GAP_MS = 10 * 24 * 60 * 60 * 1000;

function matchesWeightedHistoricalScope(
  log: ExerciseLog,
  canonicalTarget: string,
  boundaryMs?: number,
): log is ExerciseLog & { weight: number } {
  return (
    !log.synthetic &&
    !log.isDeload &&
    normalizeExerciseName(log.exerciseName) === canonicalTarget &&
    typeof log.weight === "number" &&
    Number.isFinite(log.weight) &&
    log.weight > 0 &&
    (boundaryMs == null || log.loggedAt.getTime() < boundaryMs)
  );
}

function isWeightedHistoricalLog(
  log: ExerciseLog,
  canonicalTarget: string,
  boundaryMs?: number,
): boolean {
  return (
    matchesWeightedHistoricalScope(log, canonicalTarget, boundaryMs) &&
    typeof log.reps === "number" &&
    Number.isFinite(log.reps) &&
    log.reps > 0
  );
}

function extractLatestWorkingSession(input: ComputeProgressionInput): LatestWorkingSession | null {
  const canonicalTarget = normalizeExerciseName(input.exerciseName);
  const matchingLogs = input.logs
    .filter((log) => isWeightedHistoricalLog(log, canonicalTarget, input.sessionStartBoundaryMs))
    .sort((a, b) => a.loggedAt.getTime() - b.loggedAt.getTime());

  if (matchingLogs.length === 0) return null;

  const clusters = clusterLogsIntoSessions(matchingLogs);
  const latestCluster = clusters[clusters.length - 1];
  if (!latestCluster) return null;

  const allExerciseWeights = clusters.flatMap((c) =>
    filterWorkingWeightedLogs(c).map((l) => l.weight),
  );
  const workingLogs = filterWorkingWeightedLogs(latestCluster);
  const lastWeightKg = Math.max(...workingLogs.map((l) => l.weight));
  const targetWeightLogs = workingLogs.filter((l) => Math.abs(l.weight - lastWeightKg) < 0.01);
  const effectiveLogs = targetWeightLogs.length > 0 ? targetWeightLogs : workingLogs;

  const loggedRpes = effectiveLogs
    .map((l) => l.rpe)
    .filter((r): r is number => typeof r === "number" && Number.isFinite(r));
  const latestLoggedAt =
    effectiveLogs[effectiveLogs.length - 1]?.loggedAt ??
    latestCluster[latestCluster.length - 1]?.loggedAt ??
    new Date(0);

  return {
    allExerciseWeights,
    lastWeightKg,
    lastReps: effectiveLogs.map((l) => Math.round(l.reps)),
    lastMaxRpe: loggedRpes.length > 0 ? Math.max(...loggedRpes) : undefined,
    latestLoggedAt,
  };
}

function decideFloorBreach(
  lastWeightKg: number,
  lastReps: readonly number[],
  lastMaxRpe: number | undefined,
  targetRepMin: number,
  stepKg: number,
): {
  action: ProgressionAction;
  reasonCode: ProgressionReasonCode;
  prescribedWeightKg: number;
  allowWeightIncrease: boolean;
} {
  const minRep = Math.min(...lastReps);
  const maxRep = Math.max(...lastReps);
  const worstShortfall = targetRepMin - minRep;
  const interSetDropRatio = maxRep > 0 ? (maxRep - minRep) / maxRep : 0;
  const severe = worstShortfall >= 2 || (interSetDropRatio > 0.2 && (lastMaxRpe ?? 0) >= 9.5);
  return {
    action: severe ? "reduce_load" : "hold",
    reasonCode: severe
      ? worstShortfall >= 2
        ? "floor_breach_reduce"
        : "severe_fatigue_drop_reduce"
      : "floor_breach_hold",
    prescribedWeightKg: severe ? subtractSteppedLoad(lastWeightKg, 0.05, stepKg) : lastWeightKg,
    allowWeightIncrease: false,
  };
}

function decideProgressionAction(params: {
  deloadActive?: boolean;
  isInPostDeloadReentry?: boolean;
  gapSinceLatestMs?: number;
  swapRecommended?: boolean;
  lastWeightKg: number;
  lastReps: readonly number[];
  lastMaxRpe?: number;
  targetRepMin: number;
  targetRepMax: number;
  targetRpe: number;
  stepKg: number;
  loadType?: LoadType;
}): {
  action: ProgressionAction;
  reasonCode: ProgressionReasonCode;
  prescribedWeightKg: number;
  allowWeightIncrease: boolean;
} {
  const {
    deloadActive,
    isInPostDeloadReentry,
    gapSinceLatestMs,
    swapRecommended,
    lastWeightKg,
    lastReps,
    lastMaxRpe,
    targetRepMin,
    targetRepMax,
    targetRpe,
    stepKg,
    loadType,
  } = params;

  if (deloadActive) {
    const deloadOpts =
      loadType === "weighted_bodyweight"
        ? { bypassLightHold: true, allowZeroFloor: true }
        : undefined;
    return {
      action: "deload",
      reasonCode: "active_deload",
      prescribedWeightKg: computeDeloadLoadKg(lastWeightKg, stepKg, deloadOpts),
      allowWeightIncrease: false,
    };
  }
  if (isInPostDeloadReentry) {
    const applyReentryStepBack =
      gapSinceLatestMs != null && gapSinceLatestMs >= REENTRY_DETRAIN_GAP_MS;
    return {
      action: "hold",
      reasonCode: "post_deload_reentry",
      prescribedWeightKg: applyReentryStepBack
        ? subtractSteppedLoad(lastWeightKg, 0.05, stepKg)
        : lastWeightKg,
      allowWeightIncrease: false,
    };
  }
  if (swapRecommended) {
    return {
      action: "swap",
      reasonCode: "plateau_swap",
      prescribedWeightKg: lastWeightKg,
      allowWeightIncrease: false,
    };
  }

  const belowFloorCount = lastReps.filter((r) => r < targetRepMin).length;
  if (belowFloorCount / lastReps.length >= 0.5) {
    return decideFloorBreach(lastWeightKg, lastReps, lastMaxRpe, targetRepMin, stepKg);
  }

  const atCeilingCount = lastReps.filter((r) => r >= targetRepMax).length;
  if (atCeilingCount === lastReps.length) {
    if (lastMaxRpe != null && lastMaxRpe > targetRpe + 0.5) {
      return {
        action: "hold",
        reasonCode: "rpe_too_high_for_jump",
        prescribedWeightKg: lastWeightKg,
        allowWeightIncrease: false,
      };
    }
    if (stepKg <= 0) {
      return {
        action: "push_reps",
        reasonCode: "working_within_range",
        prescribedWeightKg: lastWeightKg,
        allowWeightIncrease: false,
      };
    }
    return {
      action: "increase_load",
      reasonCode: "all_sets_at_ceiling",
      prescribedWeightKg: roundToTwoDecimals(lastWeightKg + stepKg),
      allowWeightIncrease: true,
    };
  }

  return {
    action: "push_reps",
    reasonCode: "working_within_range",
    prescribedWeightKg: lastWeightKg,
    allowWeightIncrease: false,
  };
}

/**
 * Computes a deterministic per-exercise progressive overload decision (`ProgressionPrescription`)
 * and prior-target compliance (`ExerciseAdherence`) using Classic Double Progression with
 * a Floor-Breach Guard and RIR/RPE gating.
 */
export function computeProgressionPrescription(
  input: ComputeProgressionInput,
): ProgressionPrescription | null {
  const session = extractLatestWorkingSession(input);
  if (!session) return null;

  const repRange =
    resolvePriorRepRange(input.priorPrescription) ??
    defaultRepRangeForGoal(input.primaryGoal, input.category);
  const priorTargetRpe = input.priorPrescription?.targetRpe ?? 8.5;
  const targetRpe = input.deloadActive ? 6.5 : input.isInPostDeloadReentry ? 7.5 : priorTargetRpe;
  const stepKg = resolveProgressionStepKg(
    input.exerciseName,
    input.category,
    session.allExerciseWeights,
    session.lastWeightKg,
    input.overrideMap,
    input.explicitMetadata,
  );
  const referenceNow = input.now ?? new Date();
  const gapSinceLatestMs = Math.max(0, referenceNow.getTime() - session.latestLoggedAt.getTime());

  const adherence = evaluateAdherence({
    priorPrescription: input.priorPrescription,
    lastWeightKg: session.lastWeightKg,
    lastReps: session.lastReps,
    lastMaxRpe: session.lastMaxRpe,
    targetRepMin: repRange.min,
    targetRepMax: repRange.max,
    priorTargetRpe,
  });
  const decision = decideProgressionAction({
    deloadActive: input.deloadActive,
    isInPostDeloadReentry: input.isInPostDeloadReentry,
    gapSinceLatestMs,
    swapRecommended: input.swapRecommended,
    lastWeightKg: session.lastWeightKg,
    lastReps: session.lastReps,
    lastMaxRpe: session.lastMaxRpe,
    targetRepMin: repRange.min,
    targetRepMax: repRange.max,
    targetRpe,
    stepKg,
    loadType: input.explicitMetadata?.loadType,
  });

  return {
    ...decision,
    lastWeightKg: session.lastWeightKg,
    lastReps: session.lastReps,
    ...(session.lastMaxRpe != null ? { lastMaxRpe: session.lastMaxRpe } : {}),
    targetRepMin: repRange.min,
    targetRepMax: repRange.max,
    targetRpe,
    stepKg,
    isIsolation: input.category === "isolation",
    adherence,
  };
}

function hasPositiveDurationOrDistance(log: ExerciseLog): boolean {
  const hasDuration =
    typeof log.duration === "number" && Number.isFinite(log.duration) && log.duration > 0;
  const hasDistance =
    typeof log.distance === "number" && Number.isFinite(log.distance) && log.distance > 0;
  return hasDuration || hasDistance;
}

/** True for non-synthetic weighted exercise logs with positive reps, duration, or distance. */
export function isWeightedExerciseLog(log: ExerciseLog): boolean {
  if (log.synthetic) return false;
  if (typeof log.weight !== "number" || !Number.isFinite(log.weight) || log.weight <= 0) {
    return false;
  }
  const hasReps = typeof log.reps === "number" && Number.isFinite(log.reps) && log.reps > 0;
  return hasReps || hasPositiveDurationOrDistance(log);
}

function isWeightedTimedOrDistanceHistoricalLog(
  log: ExerciseLog,
  canonicalTarget: string,
  boundaryMs?: number,
): log is ExerciseLog & { weight: number } {
  return (
    matchesWeightedHistoricalScope(log, canonicalTarget, boundaryMs) &&
    hasPositiveDurationOrDistance(log)
  );
}

function resolveLoadAndStepFromSortedLogs<T extends ExerciseLog & { weight: number }>(
  exerciseName: string,
  category: ExerciseCategory,
  sortedLogs: readonly T[],
  extractClusterWorkingWeights: (cluster: readonly T[]) => number[],
  fallbackWeightKg?: number,
  overrideMap?: Record<string, MuscleActivation>,
  explicitMetadata?: ExerciseStepMetadata,
): { latestWeightKg: number | undefined; stepKg: number } {
  const clusters = clusterLogsIntoSessions(sortedLogs);
  const workingWeights = clusters.flatMap(extractClusterWorkingWeights);
  const latestCluster = clusters[clusters.length - 1];
  const latestWorkingWeights = latestCluster ? extractClusterWorkingWeights(latestCluster) : [];
  const latestWeightKg =
    latestWorkingWeights.length > 0 ? Math.max(...latestWorkingWeights) : fallbackWeightKg;
  return {
    latestWeightKg,
    stepKg: resolveProgressionStepKg(
      exerciseName,
      category,
      workingWeights,
      latestWeightKg,
      overrideMap,
      explicitMetadata,
    ),
  };
}

/**
 * Resolves both the latest pre-deload top working load (falling back to `fallbackWeightKg`)
 * and the quantized progression increment from raw logs using per-session working-set clustering.
 */
export function resolveLatestWorkingLoadFromLogs(
  exerciseName: string,
  category: ExerciseCategory,
  logs: readonly ExerciseLog[],
  sessionStartBoundaryMs?: number,
  fallbackWeightKg?: number,
  overrideMap?: Record<string, MuscleActivation>,
  explicitMetadata?: ExerciseStepMetadata,
): { latestWeightKg: number | undefined; stepKg: number } {
  const canonicalTarget = normalizeExerciseName(exerciseName);
  const repLogs = logs
    .filter((log): log is ExerciseLog & { weight: number; reps: number } =>
      isWeightedHistoricalLog(log, canonicalTarget, sessionStartBoundaryMs),
    )
    .sort((a, b) => a.loggedAt.getTime() - b.loggedAt.getTime());

  if (repLogs.length > 0) {
    return resolveLoadAndStepFromSortedLogs(
      exerciseName,
      category,
      repLogs,
      (cluster) => filterWorkingWeightedLogs(cluster).map((l) => l.weight),
      fallbackWeightKg,
      overrideMap,
      explicitMetadata,
    );
  }

  const weightedTimedOrDistanceLogs = logs
    .filter((log): log is ExerciseLog & { weight: number } =>
      isWeightedTimedOrDistanceHistoricalLog(log, canonicalTarget, sessionStartBoundaryMs),
    )
    .sort((a, b) => a.loggedAt.getTime() - b.loggedAt.getTime());

  if (weightedTimedOrDistanceLogs.length > 0) {
    return resolveLoadAndStepFromSortedLogs(
      exerciseName,
      category,
      weightedTimedOrDistanceLogs,
      (cluster) => cluster.map((l) => l.weight),
      fallbackWeightKg,
      overrideMap,
      explicitMetadata,
    );
  }

  return {
    latestWeightKg: fallbackWeightKg,
    stepKg: resolveProgressionStepKg(
      exerciseName,
      category,
      [],
      fallbackWeightKg,
      overrideMap,
      explicitMetadata,
    ),
  };
}

export interface ComputeWeightedTimedOrDistanceProgressionInput {
  exerciseName: string;
  category: ExerciseCategory;
  logs: readonly ExerciseLog[];
  sessionStartBoundaryMs?: number;
  deloadActive?: boolean;
  isInPostDeloadReentry?: boolean;
  overrideMap?: Record<string, MuscleActivation>;
  explicitMetadata?: ExerciseStepMetadata;
}

/**
 * Computes a deterministic progression prescription for weighted duration/distance movements
 * using pre-deload working load history and active-deload / re-entry phase rules.
 */
export function computeWeightedTimedOrDistanceProgression(
  input: ComputeWeightedTimedOrDistanceProgressionInput,
): ProgressionPrescription | null {
  const { latestWeightKg, stepKg } = resolveLatestWorkingLoadFromLogs(
    input.exerciseName,
    input.category,
    input.logs,
    input.sessionStartBoundaryMs,
    undefined,
    input.overrideMap,
    input.explicitMetadata,
  );
  if (!latestWeightKg || latestWeightKg <= 0) return null;

  const deloadActive = Boolean(input.deloadActive);
  const isInPostDeloadReentry = Boolean(input.isInPostDeloadReentry);
  const targetRpe = deloadActive ? 6.5 : isInPostDeloadReentry ? 7.5 : 8.5;
  const deloadOpts =
    input.explicitMetadata?.loadType === "weighted_bodyweight"
      ? { bypassLightHold: true, allowZeroFloor: true }
      : undefined;
  const prescribedWeightKg = deloadActive
    ? computeDeloadLoadKg(latestWeightKg, stepKg, deloadOpts)
    : latestWeightKg;

  return {
    action: deloadActive ? "deload" : "hold",
    reasonCode: deloadActive
      ? "active_deload"
      : isInPostDeloadReentry
        ? "post_deload_reentry"
        : "working_within_range",
    lastWeightKg: latestWeightKg,
    lastReps: [],
    targetRepMin: 1,
    targetRepMax: 1,
    targetRpe,
    stepKg,
    prescribedWeightKg,
    allowWeightIncrease: !deloadActive && !isInPostDeloadReentry,
    isIsolation: input.category === "isolation",
    adherence: { status: "no_prior_target" },
  };
}

/**
 * Resolves progression for exercises omitted from `insights.e1rm`:
 * first tries standard rep-based progression (covering high-rep sets >20 reps),
 * then falls back to weighted duration/distance progression.
 */
export function computeNonE1rmExerciseProgression(
  input: ComputeProgressionInput,
): ProgressionPrescription | null {
  return computeProgressionPrescription(input) ?? computeWeightedTimedOrDistanceProgression(input);
}
