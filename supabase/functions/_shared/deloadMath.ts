/**
 * Shared pure deload math — zero imports, zero runtime/platform dependencies.
 *
 * Lives under `supabase/functions/_shared/` so Supabase CLI bundles it directly with Edge
 * Functions while `src/modules/trainingInsights/domain` imports the exact same file via the
 * `@shared-edge/deloadMath` alias (ADR-0005).
 */

export const EXACT_BODYWEIGHT_TARGET_RE =
  /^(?:bodyweight|bw|körpergewicht|eigengewicht|eigengew\.?)$/i;
export const WEIGHTED_BODYWEIGHT_TARGET_RE =
  /^(?:bodyweight|bw|körpergewicht|eigengewicht|eigengew\.?)\s*\+\s*(\d+(?:[.,]\d+)?)/i;
export const PAIR_WEIGHT_RE = /^2\s*[×x*]\s*(\d+(?:[.,]\d+)?)/i;
export const RANGE_WEIGHT_RE = /(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)/;

const DELOAD_LIGHT_ISOLATION_STEP_RATIO = 0.15;
const DUMBBELL_PATTERN = /\b(?:dumbbell|dumbbells|db|kh)\b|kurzhantel/i;
const INHERENT_DUMBBELL_PATTERN =
  /\b(?:arnold press|lateral raises?|seitheben|front raises?|frontheben|hammer curls?|concentration curls?|konzentrationscurls?|goblet squat)\b/i;
const SINGLE_DUMBBELL_PATTERN =
  /\b(?:one[- ]?arm|single[- ]?arm|unilateral|einarmig\w*|goblet|pullover|concentration|konzentrations\w*|suitcase|koffer|dumbbell row|kurzhantelrudern)\b|überz[üu]ge/i;
const BODYWEIGHT_PATTERN =
  /\b(pull-?ups?|chin-?ups?|klimmz[üu]ge|push-?ups?|liegest[üu]tze|dips|planks?|crunches?|ab wheel|hanging leg raise|leg raises|beinheben|nordic curl)\b/i;
const CABLE_MACHINE_PATTERN =
  /\b(?:cable|kabel\w*|machine|maschine\w*|latzug\w*|latziehen\w*|pulldowns?|seated rows?|leg press|beinpresse\w*|leg curls?|beinbeuger\w*|leg extensions?|beinstrecker\w*|butterfly|pec deck|chest press|hack squat|face pulls?|pushdowns?|trizepsdr[üu]cken\w*|smith|multipresse\w*)\b/i;
const LOWER_COMPOUND_RE =
  /\b(?:squat\w*|kniebeug\w*|deadlift\w*|kreuzheben|rdl|leg press|beinpresse\w*|hip thrust\w*|glute bridge\w*|lunge\w*|ausfallschritte?|split squat\w*|good mornings?|step[- ]?ups?)\b/i;

export type ExerciseEquipmentType = "barbell" | "dumbbell" | "cable_machine" | "bodyweight";

/** Infers the equipment category from an exercise name for load quantization. */
export function inferExerciseEquipment(exerciseName: string): ExerciseEquipmentType {
  if (DUMBBELL_PATTERN.test(exerciseName)) return "dumbbell";
  if (BODYWEIGHT_PATTERN.test(exerciseName)) return "bodyweight";
  if (CABLE_MACHINE_PATTERN.test(exerciseName)) return "cable_machine";
  if (INHERENT_DUMBBELL_PATTERN.test(exerciseName)) return "dumbbell";
  return "barbell";
}

/** Returns true when an exercise uses dumbbells. */
export function isDumbbellExercise(exerciseName: string): boolean {
  return inferExerciseEquipment(exerciseName) === "dumbbell";
}

/** Returns true when an exercise uses a pair of dumbbells (internally stored as total weight). */
export function isBilateralDumbbellExercise(exerciseName: string): boolean {
  return isDumbbellExercise(exerciseName) && !SINGLE_DUMBBELL_PATTERN.test(exerciseName);
}

/** Rounds a numeric weight or increment to two decimal places. */
export function roundToTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundToStep(value: number, stepKg: number): number {
  if (stepKg <= 0) return roundToTwoDecimals(value);
  return roundToTwoDecimals(Math.round(value / stepKg) * stepKg);
}

export function subtractSteppedLoad(lastWeightKg: number, ratio: number, stepKg: number): number {
  if (stepKg <= 0) return lastWeightKg;
  const drop = Math.max(stepKg, roundToStep(lastWeightKg * ratio, stepKg));
  return Math.max(stepKg, roundToTwoDecimals(lastWeightKg - drop));
}

export function normalizeExerciseLookupKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Resolves fallback load increment tiers by equipment type, movement class, and load. */
export function resolveFallbackStepByEquipment(
  equipment: Exclude<ExerciseEquipmentType, "bodyweight">,
  isLowerCompound: boolean,
  currentWeightKg = 0,
  isBilateralDb = true,
): number {
  if (equipment === "dumbbell") {
    const threshold = isBilateralDb ? 24 : 12;
    const baseStep = isBilateralDb ? 2 : 1;
    return currentWeightKg > threshold ? baseStep * 2 : baseStep;
  }
  if (equipment === "cable_machine") {
    return isLowerCompound && currentWeightKg >= 80 ? 5 : 2.5;
  }
  if (isLowerCompound && (currentWeightKg <= 0 || currentWeightKg >= 60)) {
    return 5;
  }
  return 2.5;
}

/** Fallback equipment step when an exercise has no logged progression history yet. */
export function resolveFallbackDeloadStepKg(exerciseName: string, weightKg: number): number {
  const equipment = inferExerciseEquipment(exerciseName);
  if (equipment === "bodyweight") {
    return weightKg > 0 ? 2.5 : 0;
  }
  const isBilateralDb = equipment === "dumbbell" ? isBilateralDumbbellExercise(exerciseName) : true;
  return resolveFallbackStepByEquipment(
    equipment,
    LOWER_COMPOUND_RE.test(exerciseName),
    weightKg,
    isBilateralDb,
  );
}

export function hasExternalTargetWeight(targetWeight?: string): boolean {
  return Boolean(targetWeight && !EXACT_BODYWEIGHT_TARGET_RE.test(targetWeight.trim()));
}

/** True for pure timed/distance conditioning or mobility exercises without reps or external load. */
export function isPureCardioOrTimedExercise(ex: {
  targetReps?: string;
  targetDurationSeconds?: number;
  targetDistanceMeters?: number;
  targetWeight?: string;
}): boolean {
  return (
    (ex.targetDurationSeconds != null || ex.targetDistanceMeters != null) &&
    !ex.targetReps &&
    !hasExternalTargetWeight(ex.targetWeight)
  );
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

/** Computes fallback deload load from a baseline working weight when progression history is absent. */
export function computeFallbackDeloadLoadKg(exerciseName: string, weightKg: number): number {
  return computeDeloadLoadKg(weightKg, resolveFallbackDeloadStepKg(exerciseName, weightKg));
}

/** Reduces planned working sets by ~45% (min 2 sets, or 1 set if 1-2 sets planned). */
export function computeDeloadTargetSets(plannedSets: number): number {
  if (!Number.isFinite(plannedSets) || plannedSets <= 0) return 1;
  return plannedSets <= 2 ? 1 : Math.max(2, Math.round(plannedSets * 0.55));
}

export function parseNumericTargetWeightKg(targetWeight?: string): number | null {
  if (!targetWeight) return null;
  const trimmed = targetWeight.trim();
  if (!trimmed || EXACT_BODYWEIGHT_TARGET_RE.test(trimmed)) return null;

  const bwPlusMatch = trimmed.match(WEIGHTED_BODYWEIGHT_TARGET_RE);
  if (bwPlusMatch?.[1]) {
    const addedKg = Number.parseFloat(bwPlusMatch[1].replace(",", "."));
    return Number.isFinite(addedKg) && addedKg > 0 ? addedKg : null;
  }

  const pairMatch = trimmed.match(PAIR_WEIGHT_RE);
  if (pairMatch?.[1]) {
    const perHand = Number.parseFloat(pairMatch[1].replace(",", "."));
    return Number.isFinite(perHand) && perHand > 0 ? Math.round(perHand * 2 * 100) / 100 : null;
  }

  const rangeMatch = trimmed.match(RANGE_WEIGHT_RE);
  if (rangeMatch?.[2]) {
    const upper = Number.parseFloat(rangeMatch[2].replace(",", "."));
    return Number.isFinite(upper) && upper > 0 ? upper : null;
  }

  const match = trimmed.match(/(\d+(?:[.,]\d+)?)/);
  if (!match?.[1]) return null;
  const parsed = Number.parseFloat(match[1].replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function formatClampedTargetWeight(
  rawWeight: string | undefined,
  prescribedWeightKg: number,
): string {
  return rawWeight && WEIGHTED_BODYWEIGHT_TARGET_RE.test(rawWeight.trim())
    ? `BW + ${prescribedWeightKg}kg`
    : `${prescribedWeightKg}kg`;
}
