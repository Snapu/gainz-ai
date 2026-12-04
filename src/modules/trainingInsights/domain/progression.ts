import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import type { DeloadExcludeRange } from "./deloadPhase";
import {
  clusterLogsIntoSessions,
  type ExerciseCategory,
  filterWorkingWeightedLogs,
  isInExcludeRanges,
  normalizeExerciseName,
  resolveProgressionStepKg,
  roundToTwoDecimals,
} from "./exerciseMuscleMap";

export type ProgressionAction =
  | "increase_load"
  | "push_reps"
  | "hold"
  | "reduce_load"
  | "swap"
  | "deload";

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
  | "exceeded"
  | "met"
  | "missed_reps"
  | "missed_floor"
  | "weight_adjusted"
  | "no_prior_target";

export interface PriorPrescriptionTarget {
  targetReps?: string;
  targetWeightKg?: number;
  targetRpe?: number;
}

export interface ExerciseAdherence {
  status: AdherenceStatus;
  prescribedWeightKg?: number;
  prescribedReps?: string;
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
  excludeRanges?: readonly DeloadExcludeRange[];
  primaryGoal?: string;
  deloadActive?: boolean;
  isInPostDeloadReentry?: boolean;
  now?: Date;
  swapRecommended?: boolean;
  priorPrescription?: PriorPrescriptionTarget;
}

const REP_RANGE_RE = /(\d+)\s*[-–]\s*(\d+)/;
const SINGLE_REP_RE = /(\d+)/;

/** Parses a target rep string (e.g. "6-10", "8–12", "10") into numeric min/max bounds. */
export function parseRepRange(targetReps?: string): { min: number; max: number } | null {
  if (!targetReps) return null;
  const trimmed = targetReps.trim();
  if (!trimmed) return null;

  const rangeMatch = trimmed.match(REP_RANGE_RE);
  if (rangeMatch?.[1] && rangeMatch[2]) {
    const a = Number.parseInt(rangeMatch[1], 10);
    const b = Number.parseInt(rangeMatch[2], 10);
    if (a >= 1 && b >= 1 && a <= 100 && b <= 100) {
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
  }

  const singleMatch = trimmed.match(SINGLE_REP_RE);
  if (singleMatch?.[1]) {
    const n = Number.parseInt(singleMatch[1], 10);
    if (n >= 1 && n <= 100) {
      return { min: n, max: n };
    }
  }

  return null;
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

function roundToStep(value: number, stepKg: number): number {
  if (stepKg <= 0) return roundToTwoDecimals(value);
  return roundToTwoDecimals(Math.round(value / stepKg) * stepKg);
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

  return {
    status,
    ...(prescribedWeightKg != null ? { prescribedWeightKg } : {}),
    ...(priorPrescription.targetReps ? { prescribedReps: priorPrescription.targetReps } : {}),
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
const DELOAD_LIGHT_ISOLATION_STEP_RATIO = 0.15;

function isWeightedHistoricalLog(
  log: ExerciseLog,
  canonicalTarget: string,
  boundaryMs?: number,
  excludeRanges?: readonly DeloadExcludeRange[],
): boolean {
  return (
    !log.synthetic &&
    normalizeExerciseName(log.exerciseName) === canonicalTarget &&
    typeof log.weight === "number" &&
    Number.isFinite(log.weight) &&
    log.weight > 0 &&
    typeof log.reps === "number" &&
    Number.isFinite(log.reps) &&
    log.reps > 0 &&
    (boundaryMs == null || log.loggedAt.getTime() < boundaryMs) &&
    !isInExcludeRanges(log.loggedAt, excludeRanges)
  );
}

function extractLatestWorkingSession(input: ComputeProgressionInput): LatestWorkingSession | null {
  const canonicalTarget = normalizeExerciseName(input.exerciseName);
  const matchingLogs = input.logs
    .filter((log) =>
      isWeightedHistoricalLog(
        log,
        canonicalTarget,
        input.sessionStartBoundaryMs,
        input.excludeRanges,
      ),
    )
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

export function subtractSteppedLoad(lastWeightKg: number, ratio: number, stepKg: number): number {
  if (stepKg <= 0) return lastWeightKg;
  const drop = Math.max(stepKg, roundToStep(lastWeightKg * ratio, stepKg));
  return Math.max(stepKg, roundToTwoDecimals(lastWeightKg - drop));
}

/**
 * Computes deload load reduction (-10% quantized to equipment steps), holding weight unchanged on
 * light isolation lifts where a single minimum increment exceeds 15% of load.
 */
export function computeDeloadLoadKg(lastWeightKg: number, stepKg: number): number {
  if (lastWeightKg <= 0 || stepKg <= 0) return lastWeightKg;
  if (stepKg / lastWeightKg > DELOAD_LIGHT_ISOLATION_STEP_RATIO) {
    return roundToTwoDecimals(lastWeightKg);
  }
  return subtractSteppedLoad(lastWeightKg, 0.1, stepKg);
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
  } = params;

  if (deloadActive) {
    return {
      action: "deload",
      reasonCode: "active_deload",
      prescribedWeightKg: computeDeloadLoadKg(lastWeightKg, stepKg),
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
    parseRepRange(input.priorPrescription?.targetReps) ??
    defaultRepRangeForGoal(input.primaryGoal, input.category);
  const priorTargetRpe = input.priorPrescription?.targetRpe ?? 8.5;
  const targetRpe = input.deloadActive ? 6.5 : input.isInPostDeloadReentry ? 7.5 : priorTargetRpe;
  const stepKg = resolveProgressionStepKg(
    input.exerciseName,
    input.category,
    session.allExerciseWeights,
    session.lastWeightKg,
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

/**
 * Resolves the quantized progression increment from raw logs using per-session working-set
 * clustering and the latest top working weight.
 */
export function resolveProgressionStepKgFromLogs(
  exerciseName: string,
  category: ExerciseCategory,
  logs: readonly ExerciseLog[],
  sessionStartBoundaryMs?: number,
  excludeRanges?: readonly DeloadExcludeRange[],
  fallbackWeightKg?: number,
): number {
  const canonicalTarget = normalizeExerciseName(exerciseName);
  const matchingLogs = logs
    .filter((log) =>
      isWeightedHistoricalLog(log, canonicalTarget, sessionStartBoundaryMs, excludeRanges),
    )
    .sort((a, b) => a.loggedAt.getTime() - b.loggedAt.getTime());
  if (matchingLogs.length === 0) {
    return resolveProgressionStepKg(exerciseName, category, [], fallbackWeightKg);
  }
  const clusters = clusterLogsIntoSessions(matchingLogs);
  const workingWeights = clusters.flatMap((c) => filterWorkingWeightedLogs(c).map((l) => l.weight));
  const latestCluster = clusters[clusters.length - 1];
  const latestWorking = latestCluster ? filterWorkingWeightedLogs(latestCluster) : [];
  const latestWeightKg =
    latestWorking.length > 0 ? Math.max(...latestWorking.map((l) => l.weight)) : fallbackWeightKg;
  return resolveProgressionStepKg(exerciseName, category, workingWeights, latestWeightKg);
}
