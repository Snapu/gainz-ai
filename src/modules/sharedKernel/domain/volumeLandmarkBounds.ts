export interface VolumeLandmarkBaseline {
  mavLow: number;
  mavHigh: number;
  mrv: number;
}

export interface PersonalLandmarkBounds {
  mavHighCap: number;
  mrvFloor: number;
  mrvCap: number;
  minMavMrvGap: number;
}

const PERSONAL_UPPER_MULTIPLIER = 1.3;
const PERSONAL_MRV_FLOOR_MULTIPLIER = 0.75;
const MIN_MAV_MRV_GAP = 2;

/**
 * Computes physiological clamping bounds around population volume landmarks.
 * Shared across `profile` (discovery write-side) and `trainingInsights` (resolution read-side)
 * so both contexts enforce identical guardrails without cross-module coupling.
 */
export function computePersonalLandmarkBounds(
  baseline: VolumeLandmarkBaseline,
): PersonalLandmarkBounds {
  return {
    mavHighCap: Math.round(baseline.mavHigh * PERSONAL_UPPER_MULTIPLIER),
    mrvFloor: Math.max(
      baseline.mavLow + MIN_MAV_MRV_GAP,
      Math.round(baseline.mrv * PERSONAL_MRV_FLOOR_MULTIPLIER),
    ),
    mrvCap: Math.round(baseline.mrv * PERSONAL_UPPER_MULTIPLIER),
    minMavMrvGap: MIN_MAV_MRV_GAP,
  };
}
