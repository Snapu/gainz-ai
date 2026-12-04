/**
 * Training Science — barrel index.
 *
 * Composes ACWR, e1RM, fatigue detection, and volume landmarks into a single
 * `calculateTrainingInsights()` call consumed by the AI service, views, and stores.
 *
 * Deload phase integration:
 * - When an active DeloadPhase is provided, fatigue detection is suppressed
 *   (isCurrentWeekDeload=true) preventing the deadlock where a deload-induced
 *   performance drop re-triggers another deload recommendation.
 * - e1RM calculations exclude the deload date range so reduced training loads
 *   don't corrupt the strength trend baseline.
 *
 * References:
 * - Meeusen R et al. (2013). Med Sci Sports Exerc, 45(1), 186-205.
 * - Gabbett TJ (2016). Br J Sports Med, 50(5), 273-280.
 */

import type { FitnessLevel } from "@/modules/profile/domain";
import type { MuscleGroup } from "@/modules/sharedKernel/domain";
import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import { computeEWMAACWR } from "./acwr";
import {
  type DeloadPhase,
  type DeloadStatus,
  getDaysSinceDeloadEnd,
  getDeloadExcludeRanges,
  getDeloadStatus,
  getDeloadTargetEndsAt,
  getLatestDeloadPhase,
  isDeloadActive,
  isInPostDeloadReentry,
} from "./deloadPhase";
import { calculateE1RMInsights, type ExerciseE1RM } from "./e1rm";
import type { MuscleActivation } from "./exerciseMuscleMap";
import { calculateFatigueInsight } from "./fatigueDetection";
import {
  calculateMuscleGroupInsights,
  type MuscleGroupInsight,
  type PersonalLandmarkOverride,
} from "./volumeLandmarks";

export * from "./acwr";
export * from "./deloadOverlay";
export * from "./deloadPhase";
export * from "./e1rm";
// Re-export sub-modules so consumers can import types from the barrel.
export * from "./ewma";
export * from "./exerciseMuscleMap";
export * from "./fatigueDetection";
export * from "./progression";
export * from "./volumeLandmarks";

/** High-level training phase shown in the UI. */
type SystemicPhase = "Build" | "Maintain" | "Deload" | "Inactive";

/**
 * Derive the high-level systemic phase from available signals.
 *
 * Research basis (Gabbett 2016; Meeusen et al. 2013):
 * - active deload or shouldDeload → "Deload"
 * - ACWR < 0.6 → "Inactive" (stimulus below MEV)
 * - ≥ 40% muscle groups at MAV or approaching MRV → "Build"
 * - Otherwise → "Maintain"
 */
function derivePhase(
  acwr: number | null,
  shouldDeload: boolean,
  deloadStatus: DeloadStatus,
  muscleGroups: ReturnType<typeof calculateMuscleGroupInsights>,
): SystemicPhase {
  if (deloadStatus === "active" || shouldDeload) return "Deload";

  const muscleList = Object.values(muscleGroups).filter(Boolean) as MuscleGroupInsight[];
  if (muscleList.length === 0) return "Inactive";
  if (acwr !== null && acwr < 0.6) return "Inactive";

  const buildCount = muscleList.filter(
    (m) => m.landmark === "at_MAV" || m.landmark === "approaching_MRV",
  ).length;

  if (buildCount / muscleList.length >= 0.4) return "Build";
  return "Maintain";
}

export interface CalculateTrainingInsightsOptions {
  fitnessLevel?: FitnessLevel;
  snoozedUntil?: string | null;
}

/** Full training insights aggregate returned by calculateTrainingInsights(). */
export interface TrainingInsights {
  phase: SystemicPhase;
  acwr: number | null;
  fatigue: ReturnType<typeof calculateFatigueInsight>;
  e1rm: Record<string, ExerciseE1RM>;
  muscleGroups: Partial<Record<string, MuscleGroupInsight>>;
  deloadStatus: DeloadStatus;
  deloadEndsAt: string | null;
  deloadTimeRemainingMs: number | null;
  isInPostDeloadReentry: boolean;
  daysSinceDeloadEnd: number | null;
  /** True when e1RM trend tracking is suppressed due to active deload. */
  e1rmPaused: boolean;
  /** True when plateau detection is suppressed due to active deload. */
  plateauPaused: boolean;
  /** Snapshot of triggers for the most recent deload, shown in the UI. */
  deloadTriggerSnapshot: { triggeredBy: string[]; riskScore: number } | null;
}

/**
 * Compose all training science signals into a single insights object.
 *
 * @param logs - All exercise logs (historical + current)
 * @param targetDate - Reference date (defaults to now)
 * @param overrideMap - Learned muscle-group overrides from AI classification
 * @param bodyWeightKg - Optional body weight (reserved for relative-load metrics)
 * @param deloadPhaseOrHistory - Active/latest DeloadPhase or full append-only DeloadPhase[] history
 * @param personalMetrics - Discovered per-muscle MAV/MRV overrides
 * @param options - Profile fitness level & check-in snooze metadata
 */
export function calculateTrainingInsights(
  logs: ExerciseLog[],
  targetDate: Date = new Date(),
  overrideMap?: Record<string, MuscleActivation>,
  _bodyWeightKg?: number,
  deloadPhaseOrHistory?: DeloadPhase | readonly DeloadPhase[] | null,
  personalMetrics?: Partial<Record<MuscleGroup, PersonalLandmarkOverride>>,
  options?: CalculateTrainingInsightsOptions,
): TrainingInsights {
  const history: readonly DeloadPhase[] = Array.isArray(deloadPhaseOrHistory)
    ? deloadPhaseOrHistory
    : deloadPhaseOrHistory
      ? [deloadPhaseOrHistory]
      : [];
  const phase = getLatestDeloadPhase(history);
  const deloadActive = isDeloadActive(phase, targetDate);
  const deloadStatus = getDeloadStatus(phase, targetDate);
  const reentryActive = isInPostDeloadReentry(history, targetDate);
  const daysSinceEnd = getDaysSinceDeloadEnd(history, targetDate);

  // Only active and completed phases form exclusion windows; canceled deloads remain excluded from masking.
  const excludeRanges = getDeloadExcludeRanges(history, targetDate);

  const e1rm = calculateE1RMInsights(logs, excludeRanges, targetDate);
  const acwr = computeEWMAACWR(logs, targetDate, undefined, undefined, excludeRanges);
  const muscleGroups = calculateMuscleGroupInsights(
    logs,
    targetDate,
    overrideMap,
    e1rm,
    personalMetrics,
    excludeRanges,
  );
  // Evaluate muscleGroups BEFORE fatigue so above_MRV signals flow cleanly into fatigueDetection.
  const fatigue = calculateFatigueInsight(logs, e1rm, deloadActive, targetDate, excludeRanges, {
    muscleGroups,
    overrideMap,
    personalMetrics,
    deloadHistory: history,
    fitnessLevel: options?.fitnessLevel,
    snoozedUntil: options?.snoozedUntil,
    isInPostDeloadReentry: reentryActive,
  });
  const systemicPhase = derivePhase(acwr, fatigue.shouldDeload, deloadStatus, muscleGroups);

  const deloadEndsAt = phase
    ? deloadActive
      ? getDeloadTargetEndsAt(phase).toISOString()
      : phase.endsAt
    : null;
  const deloadTimeRemainingMs =
    deloadActive && phase
      ? Math.max(0, getDeloadTargetEndsAt(phase).getTime() - targetDate.getTime())
      : null;

  const deloadTriggerSnapshot =
    phase && (deloadStatus === "active" || deloadStatus === "completed")
      ? { triggeredBy: [...phase.triggeredBy], riskScore: phase.fatigueRiskScore }
      : null;

  return {
    phase: systemicPhase,
    acwr,
    fatigue,
    e1rm,
    muscleGroups,
    deloadStatus,
    deloadEndsAt,
    deloadTimeRemainingMs,
    isInPostDeloadReentry: reentryActive,
    daysSinceDeloadEnd: daysSinceEnd,
    e1rmPaused: deloadActive,
    plateauPaused: deloadActive,
    deloadTriggerSnapshot,
  };
}
