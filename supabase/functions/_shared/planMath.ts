/**
 * Shared pure training-plan math — zero imports, zero runtime/platform dependencies.
 *
 * Lives under `supabase/functions/_shared/` so Supabase CLI bundles it directly with Edge
 * Functions while `src/modules/aiCoach/domain` imports the exact same file via the
 * `@shared-edge/planMath` alias (ADR-0008).
 *
 * Language-agnostic by design: every semantic domain property (movement mechanics, muscle groups,
 * equipment station, unilateral flag, session focus) is evaluated strictly from canonical enums
 * and numeric/structural fields — never reverse-engineered from localized display strings.
 */

export const CANONICAL_MUSCLE_GROUPS = [
  "Chest",
  "Lats",
  "Upper Back",
  "Front Delts",
  "Side Delts",
  "Quads",
  "Hamstrings",
  "Glutes",
  "Biceps",
  "Triceps",
  "Abs",
  "Calves",
] as const;

export type PlanMathMuscleGroup = (typeof CANONICAL_MUSCLE_GROUPS)[number];
export type PlanMathMusclePriority = "focus" | "maintain";
export type PlanMathMusclePriorities = Partial<Record<string, PlanMathMusclePriority>>;
export type PlanMathWorkoutLocation = "gym" | "home" | "both";

export const EXERCISE_MOVEMENT_PATTERNS = [
  "compound_push",
  "compound_pull",
  "compound_squat",
  "compound_hinge",
  "isolation",
  "core",
  "mobility_stretch",
  "cardio",
] as const;

export type ExerciseMovementPattern = (typeof EXERCISE_MOVEMENT_PATTERNS)[number];

export const EQUIPMENT_STATIONS = [
  "barbell",
  "dumbbell",
  "cable",
  "machine",
  "bodyweight",
  "other",
] as const;

export type EquipmentStation = (typeof EQUIPMENT_STATIONS)[number];

export const LOAD_TYPES = ["external", "bodyweight", "weighted_bodyweight", "none"] as const;

export type LoadType = (typeof LOAD_TYPES)[number];

export const TARGET_METRICS = ["reps", "duration", "distance"] as const;

export type TargetMetric = (typeof TARGET_METRICS)[number];

function cleanPositiveTargetInt(value: number | null | undefined, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  return rounded >= 1 && rounded <= max ? rounded : undefined;
}

/** True when an exercise holds a valid positive numeric value for its declared `targetMetric`. */
export function hasValidTargetMetricValue(ex: {
  targetMetric?: TargetMetric;
  targetRepsMin?: number;
  targetRepsMax?: number;
  targetDurationSeconds?: number;
  targetDistanceMeters?: number;
}): boolean {
  if (ex.targetMetric === "reps") {
    return (
      typeof ex.targetRepsMin === "number" &&
      ex.targetRepsMin >= 1 &&
      typeof ex.targetRepsMax === "number" &&
      ex.targetRepsMax >= ex.targetRepsMin
    );
  }
  if (ex.targetMetric === "duration") {
    return typeof ex.targetDurationSeconds === "number" && ex.targetDurationSeconds >= 1;
  }
  if (ex.targetMetric === "distance") {
    return typeof ex.targetDistanceMeters === "number" && ex.targetDistanceMeters >= 1;
  }
  return false;
}

/**
 * Normalizes mutually exclusive target-metric fields:
 * strips non-matching metric fields, backfills single-sided rep bounds and sorts ascending,
 * and deterministically recovers `targetMetric` when the declared metric is unpopulated
 * but exactly one other valid metric value exists.
 */
export function normalizeTargetMetricFields(input: {
  targetMetric: TargetMetric;
  targetRepsMin?: number | null;
  targetRepsMax?: number | null;
  targetDurationSeconds?: number | null;
  targetDistanceMeters?: number | null;
}): {
  targetMetric: TargetMetric;
  targetRepsMin?: number;
  targetRepsMax?: number;
  targetDurationSeconds?: number;
  targetDistanceMeters?: number;
} {
  const rawMin = cleanPositiveTargetInt(input.targetRepsMin, 100);
  const rawMax = cleanPositiveTargetInt(input.targetRepsMax, 100);
  const hasReps = rawMin !== undefined || rawMax !== undefined;
  const repsA = rawMin ?? rawMax;
  const repsB = rawMax ?? rawMin;
  const repsMin = repsA !== undefined && repsB !== undefined ? Math.min(repsA, repsB) : undefined;
  const repsMax = repsA !== undefined && repsB !== undefined ? Math.max(repsA, repsB) : undefined;
  const durationSec = cleanPositiveTargetInt(input.targetDurationSeconds, 14400);
  const distanceM = cleanPositiveTargetInt(input.targetDistanceMeters, 100000);

  const declared = input.targetMetric;
  if (declared === "reps" && hasReps && repsMin !== undefined && repsMax !== undefined) {
    return { targetMetric: "reps", targetRepsMin: repsMin, targetRepsMax: repsMax };
  }
  if (declared === "duration" && durationSec !== undefined) {
    return { targetMetric: "duration", targetDurationSeconds: durationSec };
  }
  if (declared === "distance" && distanceM !== undefined) {
    return { targetMetric: "distance", targetDistanceMeters: distanceM };
  }

  const populated: TargetMetric[] = [];
  if (hasReps && repsMin !== undefined && repsMax !== undefined) populated.push("reps");
  if (durationSec !== undefined) populated.push("duration");
  if (distanceM !== undefined) populated.push("distance");

  if (populated.length === 1) {
    const recovered = populated[0];
    if (recovered === "reps") {
      return { targetMetric: "reps", targetRepsMin: repsMin, targetRepsMax: repsMax };
    }
    if (recovered === "duration") {
      return { targetMetric: "duration", targetDurationSeconds: durationSec };
    }
    if (recovered === "distance") {
      return { targetMetric: "distance", targetDistanceMeters: distanceM };
    }
  }

  return { targetMetric: declared };
}

/**
 * Shared loose-parse-then-normalize helper for structured exercise fields across Edge and client ACLs:
 * normalizes `targetMetric` + mutually exclusive metric bounds, `loadType` + `targetWeightKg`
 * (stripping weight on `bodyweight`/`none`, demoting `weighted_bodyweight` <= 0 kg to `bodyweight`),
 * and `isPairedDumbbell` (retained strictly on `dumbbell` station when `true`).
 */
export function normalizeStructuredExerciseFields<
  T extends {
    equipmentType?: EquipmentStation;
    isPairedDumbbell?: boolean | null;
    loadType: LoadType;
    targetWeightKg?: number | null;
    targetMetric: TargetMetric;
    targetRepsMin?: number | null;
    targetRepsMax?: number | null;
    targetDurationSeconds?: number | null;
    targetDistanceMeters?: number | null;
  },
>(
  ex: T,
): Omit<
  T,
  | "isPairedDumbbell"
  | "targetWeightKg"
  | "loadType"
  | "targetMetric"
  | "targetRepsMin"
  | "targetRepsMax"
  | "targetDurationSeconds"
  | "targetDistanceMeters"
> & {
  targetMetric: TargetMetric;
  targetRepsMin?: number;
  targetRepsMax?: number;
  targetDurationSeconds?: number;
  targetDistanceMeters?: number;
  loadType: LoadType;
  targetWeightKg?: number;
  isPairedDumbbell?: boolean;
} {
  const {
    isPairedDumbbell,
    targetWeightKg,
    loadType,
    targetMetric,
    targetRepsMin,
    targetRepsMax,
    targetDurationSeconds,
    targetDistanceMeters,
    ...rest
  } = ex;
  const normalizedTarget = normalizeTargetMetricFields({
    targetMetric,
    targetRepsMin,
    targetRepsMax,
    targetDurationSeconds,
    targetDistanceMeters,
  });

  const cleanKg =
    typeof targetWeightKg === "number" && Number.isFinite(targetWeightKg) && targetWeightKg > 0
      ? Math.round(targetWeightKg * 100) / 100
      : undefined;

  let normalizedLoadType: LoadType = loadType;
  let normalizedWeightKg: number | undefined;
  if (loadType === "bodyweight" || loadType === "none") {
    normalizedWeightKg = undefined;
  } else if (loadType === "weighted_bodyweight") {
    if (cleanKg === undefined) {
      normalizedLoadType = "bodyweight";
      normalizedWeightKg = undefined;
    } else {
      normalizedWeightKg = cleanKg;
    }
  } else {
    normalizedWeightKg = cleanKg;
  }

  return {
    ...rest,
    ...normalizedTarget,
    loadType: normalizedLoadType,
    ...(normalizedWeightKg !== undefined ? { targetWeightKg: normalizedWeightKg } : {}),
    ...(ex.equipmentType === "dumbbell" && isPairedDumbbell === true
      ? { isPairedDumbbell: true }
      : {}),
  };
}

export const SESSION_FOCUS_TYPES = ["upper", "lower", "full_body", "cardio_mobility"] as const;

export type SessionFocusType = (typeof SESSION_FOCUS_TYPES)[number];

export const MAX_FOCUS_MUSCLES = 3;
export const MAX_MAINTAIN_MUSCLES = 6;

export interface PlanVolumeBaseline {
  mv: number;
  mev: number;
  mavLow: number;
}

/**
 * Mirrors `VOLUME_LANDMARKS` (mv/mev/mavLow) in `trainingInsights/domain/volumeLandmarks.ts`.
 * Locked 1:1 via `src/modules/aiCoach/domain/contractParity.test.ts`.
 */
export const PLAN_VOLUME_BASELINES: Record<PlanMathMuscleGroup, PlanVolumeBaseline> = {
  Chest: { mv: 4, mev: 8, mavLow: 12 },
  Lats: { mv: 4, mev: 8, mavLow: 14 },
  "Upper Back": { mv: 4, mev: 8, mavLow: 14 },
  Quads: { mv: 3, mev: 6, mavLow: 12 },
  Hamstrings: { mv: 3, mev: 6, mavLow: 10 },
  "Front Delts": { mv: 2, mev: 4, mavLow: 8 },
  "Side Delts": { mv: 4, mev: 8, mavLow: 16 },
  Biceps: { mv: 2, mev: 4, mavLow: 8 },
  Triceps: { mv: 2, mev: 4, mavLow: 8 },
  Abs: { mv: 2, mev: 2, mavLow: 8 },
  Calves: { mv: 3, mev: 6, mavLow: 10 },
  Glutes: { mv: 3, mev: 6, mavLow: 8 },
};

export interface PlanMathExercise {
  exerciseName: string;
  targetSets: number;
  targetMetric?: TargetMetric;
  targetRepsMin?: number;
  targetRepsMax?: number;
  targetDurationSeconds?: number;
  targetDistanceMeters?: number;
  loadType?: LoadType;
  targetWeightKg?: number;
  restSeconds?: number;
  supersetId?: string;
  isMetabolicProtocol?: boolean;
  primaryMuscle?: string;
  secondaryMuscles?: Array<{ muscleGroup: string; contribution?: number }>;
  movementPattern?: ExerciseMovementPattern;
  equipmentType?: EquipmentStation;
  isPairedDumbbell?: boolean;
  isUnilateral?: boolean;
}

export interface PlanMathSession {
  weekNumber: number;
  exercises: readonly PlanMathExercise[];
}

export interface PlanMathMuscleTotals {
  directSets: number;
  effectiveSets: number;
}

export interface PlanMathActivationFallback {
  primaryMuscle: string;
  secondaryMuscles?: Array<{ muscleGroup: string; contribution?: number }>;
}

export type SupersetHardIssueKind = "superset_set_count_mismatch" | "superset_unsafe_pairing";

export type SupersetSoftIssueKind = "superset_gym_logistics";

export interface SupersetAuditIssue {
  supersetId: string;
  kind: SupersetHardIssueKind | SupersetSoftIssueKind;
  detail: string;
}

export interface SupersetAuditResult {
  hardIssues: SupersetAuditIssue[];
  softIssues: SupersetAuditIssue[];
}

const CANONICAL_BY_LOWER = new Map<string, PlanMathMuscleGroup>(
  CANONICAL_MUSCLE_GROUPS.map((m) => [m.toLowerCase(), m]),
);

const COMPOUND_PATTERNS: ReadonlySet<ExerciseMovementPattern> = new Set([
  "compound_push",
  "compound_pull",
  "compound_squat",
  "compound_hinge",
]);

export function resolveCanonicalMuscleName(raw?: string): PlanMathMuscleGroup | null {
  if (!raw) return null;
  return CANONICAL_BY_LOWER.get(raw.trim().toLowerCase()) ?? null;
}

export function splitCanonicalMusclePriorities(priorities?: PlanMathMusclePriorities): {
  focus: PlanMathMuscleGroup[];
  maintain: PlanMathMuscleGroup[];
} {
  const focus: PlanMathMuscleGroup[] = [];
  const maintain: PlanMathMuscleGroup[] = [];
  if (!priorities) return { focus, maintain };
  for (const [rawMuscle, prio] of Object.entries(priorities)) {
    const muscle = resolveCanonicalMuscleName(rawMuscle);
    if (!muscle) continue;
    if (prio === "focus") focus.push(muscle);
    else if (prio === "maintain") maintain.push(muscle);
  }
  return { focus, maintain };
}

/** Language-independent check for a positive numeric external or added bodyweight load. */
export function hasNumericExternalWeight(
  ex: Pick<PlanMathExercise, "loadType" | "targetWeightKg">,
): boolean {
  return (
    (ex.loadType === "external" || ex.loadType === "weighted_bodyweight") &&
    typeof ex.targetWeightKg === "number" &&
    Number.isFinite(ex.targetWeightKg) &&
    ex.targetWeightKg > 0
  );
}

export function isIsolationExercise(ex: Pick<PlanMathExercise, "movementPattern">): boolean {
  return ex.movementPattern === "isolation";
}

export function usesShortHypertrophyRest(ex: Pick<PlanMathExercise, "movementPattern">): boolean {
  return ex.movementPattern === "isolation" || ex.movementPattern === "core";
}

export function isCompoundExercise(ex: Pick<PlanMathExercise, "movementPattern">): boolean {
  return ex.movementPattern != null && COMPOUND_PATTERNS.has(ex.movementPattern);
}

export function isHeavyAxialCompound(
  ex: Pick<PlanMathExercise, "movementPattern" | "equipmentType">,
): boolean {
  if (ex.equipmentType === "machine" || ex.equipmentType === "bodyweight") {
    return false;
  }
  if (ex.movementPattern === "compound_squat" || ex.movementPattern === "compound_hinge") {
    return true;
  }
  return ex.movementPattern === "compound_pull" && ex.equipmentType === "barbell";
}

export function isUnilateralExercise(ex: Pick<PlanMathExercise, "isUnilateral">): boolean {
  return ex.isUnilateral === true;
}

export function isStaticStretchExercise(ex: Pick<PlanMathExercise, "movementPattern">): boolean {
  return ex.movementPattern === "mobility_stretch";
}

/**
 * True strictly for unloaded conditioning (`cardio`) or mobility (`mobility_stretch`) work.
 * Decouples modality (`movementPattern`) from measurement unit (`targetMetric`), so unweighted
 * isometric holds (`core`/`isolation` with `targetMetric: "duration"`) count as resistance work.
 */
export function isCardioOrMobilityExercise(
  ex: Pick<PlanMathExercise, "movementPattern" | "loadType" | "targetWeightKg">,
): boolean {
  if (ex.movementPattern !== "cardio" && ex.movementPattern !== "mobility_stretch") {
    return false;
  }
  if (ex.loadType === "external" || ex.loadType === "weighted_bodyweight") {
    return false;
  }
  return true;
}

function estimateSingleSetExecSeconds(ex: PlanMathExercise): number {
  if (ex.targetDurationSeconds != null && ex.targetDurationSeconds > 0) {
    return isUnilateralExercise(ex)
      ? Math.round(ex.targetDurationSeconds * 2 + 10)
      : ex.targetDurationSeconds;
  }
  if (ex.targetDistanceMeters != null && ex.targetDistanceMeters > 0) {
    if (hasNumericExternalWeight(ex)) {
      return Math.max(15, Math.min(120, Math.round(ex.targetDistanceMeters * 0.8)));
    }
    return Math.max(30, Math.round(ex.targetDistanceMeters * 0.33));
  }
  const maxRep = ex.targetRepsMax ?? ex.targetRepsMin ?? 10;
  const baseExec = maxRep <= 5 ? 35 : maxRep <= 12 ? 40 : 45;
  // Unilateral multiplier (~1.9x) applies strictly to execution time + side-switch, never restSeconds.
  return isUnilateralExercise(ex) ? Math.round(baseExec * 1.9) : baseExec;
}

function resolveDefaultRestSeconds(ex: PlanMathExercise, inSuperset: boolean): number {
  if (typeof ex.restSeconds === "number" && Number.isFinite(ex.restSeconds)) {
    return Math.max(0, ex.restSeconds);
  }
  if (isCardioOrMobilityExercise(ex)) return 45;
  const isShortRest = usesShortHypertrophyRest(ex);
  const maxRep = ex.targetRepsMax ?? ex.targetRepsMin ?? 10;
  if (inSuperset) {
    if (isShortRest) return 45;
    return maxRep <= 5 ? 75 : 60;
  }
  if (isShortRest) return 75;
  return maxRep <= 5 ? 180 : 120;
}

/** Collects superset IDs that have at least 2 exercises in the exercise list. */
export function collectValidSupersetIds(
  exercises: readonly { supersetId?: string }[],
): Set<string> {
  const counts = new Map<string, number>();
  for (const ex of exercises) {
    const id = ex.supersetId?.trim().toUpperCase();
    if (!id) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const valid = new Set<string>();
  for (const [id, count] of counts.entries()) {
    if (count >= 2) valid.add(id);
  }
  return valid;
}

/**
 * Estimates total session duration in minutes including scaled warm-up/ramp-up overhead,
 * equipment transitions, unilateral execution multiplier (on execution only), timed/distance
 * exercises, and Antagonist Paired Set (APS) rest overlap.
 */
export function estimateSessionDurationMinutes(
  session: PlanMathSession,
  sessionMinsHint?: number,
): number {
  const exercises = session.exercises;
  if (exercises.length === 0) return 0;

  const hasResistance = exercises.some((ex) => !isCardioOrMobilityExercise(ex));
  const hasHeavyAxialLower = exercises.some((ex) => isHeavyAxialCompound(ex));

  let warmupMinutes = 2;
  if (hasResistance) {
    const baseWarmup = sessionMinsHint !== undefined && sessionMinsHint <= 30 ? 4 : 5;
    warmupMinutes = baseWarmup + (hasHeavyAxialLower ? 2 : 0);
  }

  const validSupersetIds = collectValidSupersetIds(exercises);
  const consumedSupersetIds = new Set<string>();
  let totalSeconds = warmupMinutes * 60 + Math.max(0, exercises.length - 1) * 60;

  for (const ex of exercises) {
    const ssId = ex.supersetId?.trim().toUpperCase();
    if (ssId && validSupersetIds.has(ssId)) {
      if (consumedSupersetIds.has(ssId)) continue;
      consumedSupersetIds.add(ssId);

      const group = exercises.filter((item) => item.supersetId?.trim().toUpperCase() === ssId);
      let groupSeconds = 0;
      let lastRest = 0;
      for (const member of group) {
        const sets = Math.max(1, member.targetSets);
        const exec = estimateSingleSetExecSeconds(member);
        const rest = resolveDefaultRestSeconds(member, true);
        groupSeconds += sets * (exec + rest);
        lastRest = rest;
      }
      totalSeconds += Math.max(0, groupSeconds - lastRest);
      continue;
    }

    const sets = Math.max(1, ex.targetSets);
    const exec = estimateSingleSetExecSeconds(ex);
    const rest = resolveDefaultRestSeconds(ex, false);
    totalSeconds += sets * exec + Math.max(0, sets - 1) * rest;
  }

  return Math.max(1, Math.round(totalSeconds / 60));
}

export function resolveExerciseActivation(
  ex: PlanMathExercise,
  resolveFallback?: (exerciseName: string) => PlanMathActivationFallback | null,
): {
  primary: PlanMathMuscleGroup | null;
  secondaries: Array<{ muscle: PlanMathMuscleGroup; contribution: number }>;
} {
  const fallback = resolveFallback?.(ex.exerciseName) ?? null;
  const primary =
    resolveCanonicalMuscleName(ex.primaryMuscle) ??
    resolveCanonicalMuscleName(fallback?.primaryMuscle);

  const rawSecondaries =
    ex.secondaryMuscles && ex.secondaryMuscles.length > 0
      ? ex.secondaryMuscles
      : (fallback?.secondaryMuscles ?? []);

  const secondaries: Array<{ muscle: PlanMathMuscleGroup; contribution: number }> = [];
  for (const sec of rawSecondaries) {
    const muscle = resolveCanonicalMuscleName(sec.muscleGroup);
    if (!muscle || muscle === primary) continue;
    const contribution =
      typeof sec.contribution === "number" &&
      Number.isFinite(sec.contribution) &&
      sec.contribution > 0 &&
      sec.contribution <= 1
        ? sec.contribution
        : 0.5;
    secondaries.push({ muscle, contribution });
  }

  return { primary, secondaries };
}

function accumulateSessionMuscleSets(
  sessions: readonly PlanMathSession[],
  resolveFallback?: (exerciseName: string) => PlanMathActivationFallback | null,
): Map<PlanMathMuscleGroup, { direct: number; effective: number }> {
  const totals = new Map<PlanMathMuscleGroup, { direct: number; effective: number }>();

  const add = (muscle: PlanMathMuscleGroup, directDelta: number, effectiveDelta: number) => {
    const entry = totals.get(muscle) ?? { direct: 0, effective: 0 };
    entry.direct += directDelta;
    entry.effective += effectiveDelta;
    totals.set(muscle, entry);
  };

  for (const session of sessions) {
    for (const ex of session.exercises) {
      if (isCardioOrMobilityExercise(ex) || isStaticStretchExercise(ex)) continue;
      const sets = Math.max(0, ex.targetSets);
      if (sets <= 0) continue;

      const { primary, secondaries } = resolveExerciseActivation(ex, resolveFallback);
      if (primary) {
        add(primary, sets, sets);
      }
      for (const sec of secondaries) {
        add(sec.muscle, 0, sets * sec.contribution);
      }
    }
  }

  return totals;
}

function finalizeSparseMuscleTotals(
  totals: Map<PlanMathMuscleGroup, { direct: number; effective: number }>,
  divisor: number,
): Partial<Record<PlanMathMuscleGroup, PlanMathMuscleTotals>> {
  const result: Partial<Record<PlanMathMuscleGroup, PlanMathMuscleTotals>> = {};
  for (const muscle of CANONICAL_MUSCLE_GROUPS) {
    const entry = totals.get(muscle);
    if (!entry) continue;
    result[muscle] = {
      directSets: Math.round((entry.direct / divisor) * 10) / 10,
      effectiveSets: Math.round((entry.effective / divisor) * 10) / 10,
    };
  }
  return result;
}

/**
 * Computes planned direct and effective sets per canonical muscle group for each distinct
 * `weekNumber` present in `sessions` (sparse output; omits untrained muscles).
 */
export function computePlannedWeeklyMuscleSetsByWeek(
  sessions: readonly PlanMathSession[],
  resolveFallback?: (exerciseName: string) => PlanMathActivationFallback | null,
): Record<number, Partial<Record<PlanMathMuscleGroup, PlanMathMuscleTotals>>> {
  if (sessions.length === 0) return {};

  const byWeekSessions = new Map<number, PlanMathSession[]>();
  for (const session of sessions) {
    const list = byWeekSessions.get(session.weekNumber) ?? [];
    list.push(session);
    byWeekSessions.set(session.weekNumber, list);
  }

  const result: Record<number, Partial<Record<PlanMathMuscleGroup, PlanMathMuscleTotals>>> = {};
  for (const [weekNumber, weekSessions] of byWeekSessions.entries()) {
    result[weekNumber] = finalizeSparseMuscleTotals(
      accumulateSessionMuscleSets(weekSessions, resolveFallback),
      1,
    );
  }
  return result;
}

/**
 * Computes cycle-averaged planned weekly direct and effective sets per canonical muscle group
 * across all distinct cycle weeks (`total / distinctWeeks`, sparse output).
 */
export function computePlannedWeeklyMuscleSets(
  sessions: readonly PlanMathSession[],
  resolveFallback?: (exerciseName: string) => PlanMathActivationFallback | null,
): Partial<Record<PlanMathMuscleGroup, PlanMathMuscleTotals>> {
  if (sessions.length === 0) return {};

  const distinctWeeks = Math.max(1, new Set(sessions.map((s) => s.weekNumber)).size);
  return finalizeSparseMuscleTotals(
    accumulateSessionMuscleSets(sessions, resolveFallback),
    distinctWeeks,
  );
}

const FIXED_EQUIPMENT_STATIONS: ReadonlySet<EquipmentStation> = new Set([
  "barbell",
  "cable",
  "machine",
]);

function isDistinctFixedStationPair(a: PlanMathExercise, b: PlanMathExercise): boolean {
  return (
    a.equipmentType !== undefined &&
    b.equipmentType !== undefined &&
    a.equipmentType !== b.equipmentType &&
    FIXED_EQUIPMENT_STATIONS.has(a.equipmentType) &&
    FIXED_EQUIPMENT_STATIONS.has(b.equipmentType)
  );
}

function checkSupersetPairSafety(
  ssId: string,
  a: PlanMathExercise,
  b: PlanMathExercise,
  hasMetabolic: boolean,
  workoutLocation?: PlanMathWorkoutLocation,
): { hard?: SupersetAuditIssue; soft?: SupersetAuditIssue } {
  const aHeavyAxial = isHeavyAxialCompound(a);
  const bHeavyAxial = isHeavyAxialCompound(b);
  const aCompound = isCompoundExercise(a);
  const bCompound = isCompoundExercise(b);
  const aStretch = isStaticStretchExercise(a);
  const bStretch = isStaticStretchExercise(b);

  if (aHeavyAxial && bHeavyAxial) {
    return {
      hard: {
        supersetId: ssId,
        kind: "superset_unsafe_pairing",
        detail: `Superset ${ssId}: heavy axial compound pair (${a.exerciseName} + ${b.exerciseName})`,
      },
    };
  }

  if ((aStretch && bCompound) || (bStretch && aCompound)) {
    return {
      hard: {
        supersetId: ssId,
        kind: "superset_unsafe_pairing",
        detail: `Superset ${ssId}: static stretch paired with compound (${a.exerciseName} + ${b.exerciseName})`,
      },
    };
  }

  const aHinge = a.movementPattern === "compound_hinge";
  const bHinge = b.movementPattern === "compound_hinge";
  const aPull = a.movementPattern === "compound_pull";
  const bPull = b.movementPattern === "compound_pull";
  if ((aHinge && bPull) || (bHinge && aPull)) {
    return {
      hard: {
        supersetId: ssId,
        kind: "superset_unsafe_pairing",
        detail: `Superset ${ssId}: grip collision between hinge and compound pull (${a.exerciseName} + ${b.exerciseName})`,
      },
    };
  }

  if (!hasMetabolic && aCompound && bCompound) {
    const aPrimary = resolveCanonicalMuscleName(a.primaryMuscle);
    const bPrimary = resolveCanonicalMuscleName(b.primaryMuscle);
    if (aPrimary && bPrimary && aPrimary === bPrimary) {
      return {
        hard: {
          supersetId: ssId,
          kind: "superset_unsafe_pairing",
          detail: `Superset ${ssId}: agonist compound pair targeting ${aPrimary} (${a.exerciseName} + ${b.exerciseName})`,
        },
      };
    }
  }

  if (
    (workoutLocation === "gym" || workoutLocation === "both") &&
    isDistinctFixedStationPair(a, b)
  ) {
    return {
      soft: {
        supersetId: ssId,
        kind: "superset_gym_logistics",
        detail: `Superset ${ssId}: cross-station commercial gym pair (${a.exerciseName} + ${b.exerciseName})`,
      },
    };
  }

  return {};
}

/**
 * Validates superset hygiene within a session using structured movement/equipment enums:
 * - Cardinality k === 2 (orphan k === 1 and compound tri-sets k > 2 without metabolic protocol flagged as hard)
 * - Set-count parity N_A === N_B
 * - Prohibition of heavy axial pairs, compound+static stretch, grip-collision hinge+pull,
 *   and agonist compound pairs
 * - Commercial gym cross-station soft warning when workoutLocation is "gym" or "both"
 */
export function auditSupersets(
  session: PlanMathSession,
  workoutLocation?: PlanMathWorkoutLocation,
): SupersetAuditResult {
  const groups = new Map<string, PlanMathExercise[]>();
  for (const ex of session.exercises) {
    const ssId = ex.supersetId?.trim().toUpperCase();
    if (!ssId) continue;
    const list = groups.get(ssId) ?? [];
    list.push(ex);
    groups.set(ssId, list);
  }

  const hardIssues: SupersetAuditIssue[] = [];
  const softIssues: SupersetAuditIssue[] = [];

  for (const [ssId, members] of groups.entries()) {
    if (members.length < 2) {
      hardIssues.push({
        supersetId: ssId,
        kind: "superset_unsafe_pairing",
        detail: `Superset ${ssId}: orphan single-exercise superset (${members[0]?.exerciseName ?? "unknown"})`,
      });
      continue;
    }

    const hasMetabolic = members.some((m) => m.isMetabolicProtocol === true);
    if (members.length > 2 && !hasMetabolic && members.some((m) => isCompoundExercise(m))) {
      hardIssues.push({
        supersetId: ssId,
        kind: "superset_unsafe_pairing",
        detail: `Superset ${ssId}: ${members.length}-exercise compound circuit without metabolic protocol`,
      });
    }

    const distinctSets = new Set(members.map((m) => m.targetSets));
    if (distinctSets.size > 1) {
      const desc = members.map((m) => `${m.exerciseName} (${m.targetSets})`).join(" vs ");
      hardIssues.push({
        supersetId: ssId,
        kind: "superset_set_count_mismatch",
        detail: `Superset ${ssId}: mismatched set counts (${desc})`,
      });
    }

    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const a = members[i];
        const b = members[j];
        if (!a || !b) continue;
        const pair = checkSupersetPairSafety(ssId, a, b, hasMetabolic, workoutLocation);
        if (pair.hard) hardIssues.push(pair.hard);
        if (pair.soft) softIssues.push(pair.soft);
      }
    }
  }

  return { hardIssues, softIssues };
}

/**
 * Formats compact `session_est_mins` and `planned_weekly_sets` header lines shared by
 * `# program`, `# pending_proposal`, and `# plan_audit_repair`.
 */
export function formatPlanMetricsLines(
  sessionEstimatedMinutes: Record<string, number>,
  weeklyMuscleSets: Partial<Record<PlanMathMuscleGroup, PlanMathMuscleTotals>>,
): string[] {
  const lines: string[] = [];
  const estParts = Object.entries(sessionEstimatedMinutes).map(
    ([slotId, mins]) => `${slotId}: ${mins}m`,
  );
  if (estParts.length > 0) {
    lines.push(`session_est_mins: {${estParts.join(", ")}}`);
  }
  const volumeParts = Object.entries(weeklyMuscleSets).map(
    ([muscle, totals]) => `${muscle}: ${totals.directSets}d/${totals.effectiveSets}e`,
  );
  if (volumeParts.length > 0) {
    lines.push(`planned_weekly_sets: {${volumeParts.join(", ")}}`);
  }
  return lines;
}

/**
 * Computes the budget-scaled direct weekly set floor for a `focus` muscle group.
 */
export function computeFocusWeeklyDirectFloor(
  muscle: PlanMathMuscleGroup,
  workoutDaysPerWeek: number,
  workoutDurationMinutes: number,
  focusCount: number,
): number {
  const days = Math.max(1, workoutDaysPerWeek);
  const sessionMins = Math.max(20, workoutDurationMinutes);
  const usableMins = days * Math.max(15, sessionMins - 6);
  const maxWeeklySets = usableMins / (sessionMins <= 45 ? 2.4 : 2.9);
  const mavLow = PLAN_VOLUME_BASELINES[muscle].mavLow;
  const unconstrainedFloor = Math.max(8, Math.round(mavLow * 0.85));
  const budgetScaledCap = Math.max(4, Math.floor((maxWeeklySets * 0.65) / Math.max(1, focusCount)));
  return Math.min(unconstrainedFloor, budgetScaledCap);
}
