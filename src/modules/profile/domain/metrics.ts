import {
  computePersonalLandmarkBounds,
  type MuscleGroup,
  type VolumeLandmarkBaseline,
} from "@/modules/sharedKernel/domain";

/**
 * Physiological metric bounds representing empirical discoveries of an athlete's
 * true volume landmarks, overriding population averages.
 *
 * Based on the Volume Landmark theory codified by Dr. Mike Israetel (Renaissance Periodization).
 * References:
 * - Israetel, M., Hoffmann, J., & Smith, C. W. (2020). Scientific Principles of Hypertrophy Training.
 * - Israetel, M. (2017). How Much Should I Train? (MEV, MAV, MRV concepts).
 */
export interface PhysiologicalMetric {
  muscleGroup: MuscleGroup;

  /**
   * Maximum Adaptive Volume (MAV).
   * Empirically discovered when the athlete shows significant strength progression
   * (e1RM improving) while training at or above this volume threshold.
   */
  personalMAV?: number;

  /**
   * Maximum Recoverable Volume (MRV).
   * Empirically discovered when the athlete experiences a performance decline
   * (e1RM dropping) despite adequate recovery, indicating they have exceeded
   * their capacity to adapt to the stimulus.
   */
  personalMRV?: number;

  /** ISO 8601 Date string tracking when this metric was last discovered/updated. */
  lastUpdated: string;
}

export type PhysiologicalMetricsMap = Record<MuscleGroup, PhysiologicalMetric>;

/**
 * Structural population baseline passed from callers without coupling `profile`
 * to `trainingInsights`. Anchors discovery guardrails to static reference bounds.
 */
export type EmpiricalDiscoveryBaseline = VolumeLandmarkBaseline;

/**
 * Structural type for the insight required to run empirical discovery.
 * Uses primitive types to avoid tight coupling to the TrainingInsights bounded context.
 */
export interface EmpiricalDiscoveryInput {
  sets: number;
  landmark: string;
  trendStatus?: "improving" | "plateau" | "dropping" | "stable";
  baseline?: EmpiricalDiscoveryBaseline;
}

const DISCOVERY_MRV_EMA_ALPHA = 0.3;
const DISCOVERY_MRV_COOLDOWN_DAYS = 7;
const MS_PER_DAY = 86_400_000;

function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

function isWithinMrvCooldown(existingMetric?: PhysiologicalMetric, referenceDate?: Date): boolean {
  if (!existingMetric?.lastUpdated || existingMetric.personalMRV === undefined || !referenceDate) {
    return false;
  }
  const refMs = referenceDate.getTime();
  const updatedMs = Date.parse(existingMetric.lastUpdated);
  if (!Number.isFinite(refMs) || !Number.isFinite(updatedMs)) return false;
  const ageDays = (refMs - updatedMs) / MS_PER_DAY;
  return ageDays >= 0 && ageDays < DISCOVERY_MRV_COOLDOWN_DAYS;
}

function sanitizeExistingMrv(
  existingMrv?: number,
  baseline?: EmpiricalDiscoveryBaseline,
): number | undefined {
  if (existingMrv === undefined || !Number.isFinite(existingMrv) || existingMrv <= 0) {
    return undefined;
  }
  if (!baseline) return existingMrv;
  const bounds = computePersonalLandmarkBounds(baseline);
  if (existingMrv < baseline.mavLow || existingMrv > bounds.mrvCap) {
    return undefined;
  }
  return existingMrv;
}

function discoverPersonalMav(
  sets: number,
  existingMav?: number,
  baseline?: EmpiricalDiscoveryBaseline,
): Partial<Omit<PhysiologicalMetric, "muscleGroup">> | null {
  const bounds = baseline ? computePersonalLandmarkBounds(baseline) : null;
  const validExisting =
    existingMav !== undefined && Number.isFinite(existingMav) && existingMav > 0
      ? bounds
        ? Math.min(existingMav, bounds.mavHighCap)
        : existingMav
      : 0;
  const floor = Math.max(validExisting, baseline?.mavHigh ?? 0);
  const capped = bounds ? Math.min(sets, bounds.mavHighCap) : sets;
  const candidate = roundToTenth(capped);
  return candidate > floor ? { personalMAV: candidate } : null;
}

function discoverPersonalMrv(
  sets: number,
  existingMetric?: PhysiologicalMetric,
  baseline?: EmpiricalDiscoveryBaseline,
  referenceDate?: Date,
): Partial<Omit<PhysiologicalMetric, "muscleGroup">> | null {
  if (baseline && sets < baseline.mavLow) return null;
  if (isWithinMrvCooldown(existingMetric, referenceDate)) return null;

  const sanitizedExisting = sanitizeExistingMrv(existingMetric?.personalMRV, baseline);
  const anchor = sanitizedExisting ?? baseline?.mrv;
  const raw =
    anchor !== undefined
      ? (1 - DISCOVERY_MRV_EMA_ALPHA) * anchor + DISCOVERY_MRV_EMA_ALPHA * sets
      : sets;

  const bounds = baseline ? computePersonalLandmarkBounds(baseline) : null;
  const clamped = bounds ? Math.min(Math.max(raw, bounds.mrvFloor), bounds.mrvCap) : raw;
  const nextMrv = roundToTenth(clamped);

  if (sanitizedExisting !== undefined && nextMrv === sanitizedExisting) return null;
  return { personalMRV: nextMrv };
}

/**
 * Domain policy for Empirical Landmark Discovery.
 * Evaluates recent training insights against existing metrics to determine
 * if a new personal volume landmark has been discovered:
 * - `personalMAV`: only records progression above population `mavHigh` (capped at +30%).
 * - `personalMRV`: requires `sets >= baseline.mavLow`, enforces a 7-day cooldown when
 *   `referenceDate` is given, smooths via EMA (α = 0.3) from a sanitized anchor, and
 *   clamps within `[-25% (floor mavLow + 2), +30%]` of population `mrv`.
 */
export function calculateMetricUpdates(
  insight: EmpiricalDiscoveryInput,
  existingMetric?: PhysiologicalMetric,
  referenceDate?: Date,
): Partial<Omit<PhysiologicalMetric, "muscleGroup">> | null {
  if (insight.trendStatus === "improving" && insight.landmark === "at_MAV") {
    return discoverPersonalMav(insight.sets, existingMetric?.personalMAV, insight.baseline);
  }
  if (insight.trendStatus === "dropping" && insight.landmark === "above_MRV") {
    return discoverPersonalMrv(insight.sets, existingMetric, insight.baseline, referenceDate);
  }
  return null;
}
