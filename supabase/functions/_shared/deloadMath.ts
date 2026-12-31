/**
 * Shared pure deload math — zero imports, zero runtime/platform dependencies.
 *
 * Lives under `supabase/functions/_shared/` so Supabase CLI bundles it directly with Edge
 * Functions while `src/modules/trainingInsights/domain` imports the exact same file via the
 * `@shared-edge/deloadMath` alias (ADR-0005).
 */

const DELOAD_LIGHT_ISOLATION_STEP_RATIO = 0.15;

export const DELOAD_EQUIPMENT_STATIONS = [
  "barbell",
  "dumbbell",
  "cable",
  "machine",
  "bodyweight",
  "other",
] as const;

export type DeloadEquipmentStation = (typeof DELOAD_EQUIPMENT_STATIONS)[number];

export const DELOAD_MOVEMENT_PATTERNS = [
  "compound_push",
  "compound_pull",
  "compound_squat",
  "compound_hinge",
  "isolation",
  "core",
  "mobility_stretch",
  "cardio",
] as const;

export type DeloadMovementPattern = (typeof DELOAD_MOVEMENT_PATTERNS)[number];

export const DELOAD_LOAD_TYPES = ["external", "bodyweight", "weighted_bodyweight", "none"] as const;

export type DeloadLoadType = (typeof DELOAD_LOAD_TYPES)[number];

export const DELOAD_TARGET_METRICS = ["reps", "duration", "distance"] as const;

export type DeloadTargetMetric = (typeof DELOAD_TARGET_METRICS)[number];

export interface DeloadStepMetadata {
  equipmentType?: DeloadEquipmentStation;
  movementPattern?: DeloadMovementPattern;
  isPairedDumbbell?: boolean;
  isUnilateral?: boolean;
}

export function isLowerCompoundMovementPattern(pattern?: DeloadMovementPattern): boolean {
  return pattern === "compound_squat" || pattern === "compound_hinge";
}

/** Rounds a numeric weight or increment to two decimal places. */
export function roundToTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundToStep(value: number, stepKg: number): number {
  if (stepKg <= 0) return roundToTwoDecimals(value);
  return roundToTwoDecimals(Math.round(value / stepKg) * stepKg);
}

export function subtractSteppedLoad(
  lastWeightKg: number,
  ratio: number,
  stepKg: number,
  allowZeroFloor = false,
): number {
  if (stepKg <= 0) return lastWeightKg;
  const drop = Math.max(stepKg, roundToStep(lastWeightKg * ratio, stepKg));
  const floor = allowZeroFloor ? 0 : stepKg;
  return Math.max(floor, roundToTwoDecimals(lastWeightKg - drop));
}

export function normalizeExerciseLookupKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Resolves fallback load increment tiers by equipment station, movement class, unilaterality, and load. */
export function resolveFallbackStepByEquipment(
  equipment: Exclude<DeloadEquipmentStation, "bodyweight">,
  isLowerCompound: boolean,
  currentWeightKg = 0,
  isPairedDumbbell = false,
  isUnilateral = false,
): number {
  if (equipment === "dumbbell") {
    const threshold = isPairedDumbbell ? 24 : 12;
    const baseStep = isPairedDumbbell ? 2 : 1;
    return currentWeightKg > threshold ? baseStep * 2 : baseStep;
  }
  if (equipment === "cable" || equipment === "machine") {
    return !isUnilateral && isLowerCompound && currentWeightKg >= 80 ? 5 : 2.5;
  }
  if (equipment === "barbell") {
    if (!isUnilateral && isLowerCompound && (currentWeightKg <= 0 || currentWeightKg >= 80)) {
      return 5;
    }
    return 2.5;
  }
  return 2.5;
}

/** Fallback equipment step when an exercise has no logged progression history yet. */
export function resolveFallbackDeloadStepKg(
  metadata: DeloadStepMetadata | undefined,
  weightKg: number,
): number {
  const equipment = metadata?.equipmentType;
  if (!equipment) {
    return 2.5;
  }
  if (equipment === "bodyweight") {
    return weightKg > 0 ? 2.5 : 0;
  }
  return resolveFallbackStepByEquipment(
    equipment,
    isLowerCompoundMovementPattern(metadata.movementPattern),
    weightKg,
    metadata.isPairedDumbbell === true,
    metadata.isUnilateral === true,
  );
}

/** True when an exercise prescribes positive external or added bodyweight load in kg. */
export function hasExternalTargetWeight(ex: {
  loadType?: DeloadLoadType;
  targetWeightKg?: number;
}): boolean {
  return (
    (ex.loadType === "external" || ex.loadType === "weighted_bodyweight") &&
    typeof ex.targetWeightKg === "number" &&
    Number.isFinite(ex.targetWeightKg) &&
    ex.targetWeightKg > 0
  );
}

/**
 * True strictly for unloaded conditioning (`cardio`) or mobility (`mobility_stretch`) work.
 * Unweighted isometric resistance holds (`core`/`isolation` with `loadType: "bodyweight"` and
 * `targetMetric: "duration"`) return `false` so they count in volume, completion, and deloads.
 */
export function isCardioOrMobilityExercise(ex: {
  movementPattern?: DeloadMovementPattern;
  loadType?: DeloadLoadType;
  targetWeightKg?: number;
}): boolean {
  if (ex.movementPattern !== "cardio" && ex.movementPattern !== "mobility_stretch") {
    return false;
  }
  if (ex.loadType === "external" || ex.loadType === "weighted_bodyweight") {
    return false;
  }
  return true;
}

export interface ComputeDeloadLoadOptions {
  /** Bypass the 15% light-isolation hold (used for weighted_bodyweight added loads). */
  bypassLightHold?: boolean;
  /** Permit stepping added load all the way down to 0 kg (transient pure bodyweight). */
  allowZeroFloor?: boolean;
}

/**
 * Computes deload load reduction (-10% quantized to equipment steps), holding weight unchanged on
 * light isolation lifts where a single minimum increment exceeds 15% of load (unless bypassed).
 */
export function computeDeloadLoadKg(
  lastWeightKg: number,
  stepKg: number,
  options?: ComputeDeloadLoadOptions,
): number {
  if (lastWeightKg <= 0 || stepKg <= 0) return lastWeightKg;
  if (!options?.bypassLightHold && stepKg / lastWeightKg > DELOAD_LIGHT_ISOLATION_STEP_RATIO) {
    return roundToTwoDecimals(lastWeightKg);
  }
  return subtractSteppedLoad(lastWeightKg, 0.1, stepKg, options?.allowZeroFloor === true);
}

/** Computes fallback deload load from a baseline working weight when progression history is absent. */
export function computeFallbackDeloadLoadKg(
  metadata: DeloadStepMetadata | undefined,
  weightKg: number,
  options?: ComputeDeloadLoadOptions,
): number {
  return computeDeloadLoadKg(weightKg, resolveFallbackDeloadStepKg(metadata, weightKg), options);
}

/** Reduces planned working sets by ~45% (min 2 sets, or 1 set if 1-2 sets planned). */
export function computeDeloadTargetSets(plannedSets: number): number {
  if (!Number.isFinite(plannedSets) || plannedSets <= 0) return 1;
  return plannedSets <= 2 ? 1 : Math.max(2, Math.round(plannedSets * 0.55));
}
