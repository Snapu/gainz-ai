import { exerciseNameKey, getLocalDayIndex, type MuscleGroup } from "@/modules/sharedKernel/domain";
import type { DeloadExcludeRange } from "./deloadPhase";

// Re-export for backward compatibility
export type { MuscleGroup };

/** A secondary muscle contribution: the muscle group and a fractional credit (0–1). */
export interface SecondaryMuscleActivation {
  muscleGroup: MuscleGroup;
  /** Fraction of a set credited to this muscle (0.0–1.0). E.g. 0.5 means half a set. */
  contribution: number;
}

/** Full activation profile for an exercise: one primary muscle (full credit) + optional secondaries. */
export interface MuscleActivation {
  primaryMuscle: MuscleGroup;
  secondaryMuscles: SecondaryMuscleActivation[];
}

/**
 * Normalize an exercise name to a stable canonical key.
 * Used everywhere names are compared, grouped, or stored.
 */
export function normalizeExerciseName(name: string): string {
  return exerciseNameKey(name);
}

/** The functional category of an exercise, determining progressive overload rates. */
export type ExerciseCategory = "lower-compound" | "upper-compound" | "isolation";

/**
 * Classify an exercise based on its muscle activation profile.
 *
 * Compounds involve multi-joint movements (secondary muscles). Isolations involve single joints.
 * Lower-body compounds permit faster absolute weight progression due to larger muscle mass involved.
 *
 * Reference: ACSM (2009). Progression Models in Resistance Training for Healthy Adults.
 */
export function classifyExercise(
  exerciseName: string,
  overrideMap?: Record<string, MuscleActivation>,
): ExerciseCategory {
  const activation = getMuscleActivation(exerciseName, overrideMap);
  if (!activation) return "isolation"; // Conservative fallback

  const isCompound = activation.secondaryMuscles.length > 0;
  if (!isCompound) return "isolation";

  const hasLowerInvolvement =
    ["Quads", "Hamstrings", "Glutes"].includes(activation.primaryMuscle) ||
    activation.secondaryMuscles.some(
      (s) => ["Quads", "Hamstrings", "Glutes"].includes(s.muscleGroup) && s.contribution >= 0.5,
    );

  return hasLowerInvolvement ? "lower-compound" : "upper-compound";
}

/**
 * Returns the recommended progressive overload increment (in kg) for a given category.
 */
export function getProgressionIncrement(category: ExerciseCategory): number {
  switch (category) {
    case "lower-compound":
      return 5;
    case "upper-compound":
      return 2.5;
    case "isolation":
      return 1.25;
  }
}

export type ExerciseEquipmentType = "barbell" | "dumbbell" | "cable_machine" | "bodyweight";

const DUMBBELL_PATTERN = /\b(?:dumbbell|dumbbells|db|kh)\b|kurzhantel/i;
const INHERENT_DUMBBELL_PATTERN =
  /\b(?:arnold press|lateral raises?|seitheben|front raises?|frontheben|hammer curls?|concentration curls?|konzentrationscurls?|goblet squat)\b/i;
const SINGLE_DUMBBELL_PATTERN =
  /\b(?:one[- ]?arm|single[- ]?arm|unilateral|einarmig\w*|goblet|pullover|concentration|konzentrations\w*|suitcase|koffer|dumbbell row|kurzhantelrudern)\b|überz[üu]ge/i;
const BODYWEIGHT_PATTERN =
  /\b(pull-?ups?|chin-?ups?|klimmz[üu]ge|push-?ups?|liegest[üu]tze|dips|planks?|crunches?|ab wheel|hanging leg raise|leg raises|beinheben|nordic curl)\b/i;
const CABLE_MACHINE_PATTERN =
  /\b(?:cable|kabel\w*|machine|maschine\w*|latzug\w*|latziehen\w*|pulldowns?|seated rows?|leg press|beinpresse\w*|leg curls?|beinbeuger\w*|leg extensions?|beinstrecker\w*|butterfly|pec deck|chest press|hack squat|face pulls?|pushdowns?|trizepsdr[üu]cken\w*|smith|multipresse\w*)\b/i;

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

function isWeightedPositiveRepLog<T extends { weight?: number; reps?: number }>(
  log: T,
): log is T & { weight: number; reps: number } {
  return (
    typeof log.weight === "number" &&
    Number.isFinite(log.weight) &&
    log.weight > 0 &&
    typeof log.reps === "number" &&
    Number.isFinite(log.reps) &&
    log.reps > 0
  );
}

/**
 * Filters weighted, positive-rep logs down to working sets (>= 60% of the session's
 * maximum weight), falling back to all weighted sets if none meet the threshold.
 */
export function filterWorkingWeightedLogs<T extends { weight?: number; reps?: number }>(
  logs: readonly T[],
): Array<T & { weight: number; reps: number }> {
  const weighted = logs.filter(isWeightedPositiveRepLog);
  if (weighted.length === 0) return [];
  const maxWeight = Math.max(...weighted.map((l) => l.weight));
  const working = weighted.filter((l) => l.weight >= maxWeight * 0.6);
  return working.length > 0 ? working : weighted;
}

const MIN_STEP_BY_EQUIPMENT: Record<Exclude<ExerciseEquipmentType, "bodyweight">, number> = {
  dumbbell: 2,
  cable_machine: 1,
  barbell: 1.25,
};

function findSmallestObservedStep(
  loggedWeights: readonly number[],
  minObserved: number,
): number | null {
  const uniqueSorted = Array.from(
    new Set(loggedWeights.filter((w) => typeof w === "number" && Number.isFinite(w) && w > 0)),
  ).sort((a, b) => a - b);

  let smallestDiff: number | null = null;
  for (let i = 1; i < uniqueSorted.length; i++) {
    const prev = uniqueSorted[i - 1];
    const curr = uniqueSorted[i];
    if (prev == null || curr == null) continue;
    const diff = roundToTwoDecimals(curr - prev);
    if (diff >= minObserved && diff <= 10 && (smallestDiff === null || diff < smallestDiff)) {
      smallestDiff = diff;
    }
  }
  return smallestDiff;
}

function fallbackStepByEquipment(
  equipment: Exclude<ExerciseEquipmentType, "bodyweight">,
  category: ExerciseCategory,
  currentWeightKg = 0,
  isBilateralDb = true,
): number {
  if (equipment === "dumbbell") {
    const threshold = isBilateralDb ? 24 : 12;
    const baseStep = isBilateralDb ? 2 : 1;
    return currentWeightKg > threshold ? baseStep * 2 : baseStep;
  }
  if (equipment === "cable_machine") {
    return category === "lower-compound" && currentWeightKg >= 80 ? 5 : 2.5;
  }
  if (category === "lower-compound" && (currentWeightKg <= 0 || currentWeightKg >= 60)) {
    return 5;
  }
  return 2.5;
}

/**
 * Resolves the smallest realistic load step (in kg, total combined weight for bilateral dumbbells)
 * by prioritizing observed steps from the athlete's logged weight history and falling back
 * to equipment- and category-appropriate increments.
 */
export function resolveProgressionStepKg(
  exerciseName: string,
  category: ExerciseCategory,
  loggedWeights: readonly number[],
  currentWeightKg?: number,
): number {
  const equipment = inferExerciseEquipment(exerciseName);
  if (equipment === "bodyweight") {
    const hasAddedLoad =
      (currentWeightKg ?? 0) > 0 ||
      loggedWeights.some((w) => typeof w === "number" && Number.isFinite(w) && w > 0);
    if (!hasAddedLoad) return 0;
    const observed = findSmallestObservedStep(loggedWeights, 1.25);
    return observed ?? 2.5;
  }

  const isBilateralDb = equipment === "dumbbell" ? isBilateralDumbbellExercise(exerciseName) : true;
  const minObserved =
    equipment === "dumbbell" && !isBilateralDb ? 1 : MIN_STEP_BY_EQUIPMENT[equipment];

  const observed = findSmallestObservedStep(loggedWeights, minObserved);
  if (observed !== null) return observed;

  return fallbackStepByEquipment(equipment, category, currentWeightKg, isBilateralDb);
}

/** Helper to build a MuscleActivation entry concisely. */
function act(primary: MuscleGroup, ...secondaries: [MuscleGroup, number][]): MuscleActivation {
  return {
    primaryMuscle: primary,
    secondaryMuscles: secondaries.map(([muscleGroup, contribution]) => ({
      muscleGroup,
      contribution,
    })),
  };
}

/** Default activation mapping for all known exercises. */
const DEFAULT_EXERCISE_ACTIVATION_MAP: Record<string, MuscleActivation> = {
  // Chest
  "Bench Press": act("Chest", ["Triceps", 0.5], ["Front Delts", 0.3]),
  Bankdrücken: act("Chest", ["Triceps", 0.5], ["Front Delts", 0.3]),
  "Dumbbell Bench Press": act("Chest", ["Triceps", 0.5], ["Front Delts", 0.3]),
  "Kurzhantel Bankdrücken": act("Chest", ["Triceps", 0.5], ["Front Delts", 0.3]),
  "Incline Bench Press": act("Chest", ["Triceps", 0.5], ["Front Delts", 0.4]),
  Schrägbankdrücken: act("Chest", ["Triceps", 0.5], ["Front Delts", 0.4]),
  "Incline Dumbbell Press": act("Chest", ["Triceps", 0.5], ["Front Delts", 0.4]),
  "Schrägbankdrücken (Kurzhantel)": act("Chest", ["Triceps", 0.5], ["Front Delts", 0.4]),
  "Dumbbell Flyes": act("Chest"),
  "Incline Dumbbell Flyes": act("Chest"),
  "Cable Flyes": act("Chest"),
  "Kabelzug Flys": act("Chest"),
  Butterfly: act("Chest"),
  "Chest Press": act("Chest", ["Triceps", 0.4], ["Front Delts", 0.3]),
  "Push-Ups": act("Chest", ["Triceps", 0.5], ["Front Delts", 0.3]),
  Liegestütze: act("Chest", ["Triceps", 0.5], ["Front Delts", 0.3]),

  // Back
  "Pull-Ups": act("Lats", ["Biceps", 0.5], ["Upper Back", 0.3]),
  Klimmzüge: act("Lats", ["Biceps", 0.5], ["Upper Back", 0.3]),
  "Chin-Ups": act("Lats", ["Biceps", 0.7], ["Upper Back", 0.3]),
  "Barbell Row": act("Upper Back", ["Biceps", 0.4], ["Lats", 0.4]),
  Langhantelrudern: act("Upper Back", ["Biceps", 0.4], ["Lats", 0.4]),
  "Dumbbell Row": act("Upper Back", ["Biceps", 0.4], ["Lats", 0.4]),
  Kurzhantelrudern: act("Upper Back", ["Biceps", 0.4], ["Lats", 0.4]),
  "T-Bar Row": act("Upper Back", ["Biceps", 0.4], ["Lats", 0.4]),
  "T-Bar Rudern": act("Upper Back", ["Biceps", 0.4], ["Lats", 0.4]),
  "Lat Pulldown": act("Lats", ["Biceps", 0.5], ["Upper Back", 0.3]),
  Latzug: act("Lats", ["Biceps", 0.5], ["Upper Back", 0.3]),
  Latziehen: act("Lats", ["Biceps", 0.5], ["Upper Back", 0.3]),
  "Cable Row": act("Upper Back", ["Biceps", 0.4], ["Lats", 0.4]),
  "Seated Cable Row": act("Upper Back", ["Biceps", 0.4], ["Lats", 0.4]),
  Kabelrudern: act("Upper Back", ["Biceps", 0.4], ["Lats", 0.4]),
  "Sitzendes Kabelrudern": act("Upper Back", ["Biceps", 0.4], ["Lats", 0.4]),
  "Rudern am Kabelzug": act("Upper Back", ["Biceps", 0.4], ["Lats", 0.4]),
  "Seated Row": act("Upper Back", ["Biceps", 0.4], ["Lats", 0.4]),
  Deadlift: act("Glutes", ["Hamstrings", 0.8], ["Upper Back", 0.6], ["Lats", 0.4], ["Quads", 0.3]),
  Kreuzheben: act(
    "Glutes",
    ["Hamstrings", 0.8],
    ["Upper Back", 0.6],
    ["Lats", 0.4],
    ["Quads", 0.3],
  ),
  "Sumo Deadlift": act("Glutes", ["Quads", 0.6], ["Hamstrings", 0.6], ["Upper Back", 0.5]),

  // Shoulders
  "Overhead Press": act("Front Delts", ["Triceps", 0.5]),
  "Shoulder Press": act("Front Delts", ["Triceps", 0.5]),
  "Dumbbell Shoulder Press": act("Front Delts", ["Triceps", 0.5]),
  "Schulterdrücken (Kurzhantel)": act("Front Delts", ["Triceps", 0.5]),
  "Arnold Press": act("Front Delts", ["Side Delts", 0.4], ["Triceps", 0.4]),
  Schulterdrücken: act("Front Delts", ["Triceps", 0.5]),
  "Langhantel Schulterdrücken": act("Front Delts", ["Triceps", 0.5]),
  "Lateral Raises": act("Side Delts"),
  Seitheben: act("Side Delts"),
  "Seitheben (Kurzhantel)": act("Side Delts"),
  "Seitheben mit Kurzhanteln": act("Side Delts"),
  "Cable Lateral Raise": act("Side Delts"),
  "Upright Row": act("Side Delts", ["Upper Back", 0.4], ["Biceps", 0.3]),
  "Aufrechtes Rudern": act("Side Delts", ["Upper Back", 0.4], ["Biceps", 0.3]),
  "Front Raises": act("Front Delts"),
  "Face Pulls": act("Upper Back"),
  "Reverse Flyes": act("Upper Back"),
  "Rear Delt Fly": act("Upper Back"),
  "Butterfly Reverse": act("Upper Back"),
  Shrugs: act("Upper Back"),
  Schulterheben: act("Upper Back"),

  // Quads
  Squat: act("Quads", ["Glutes", 0.6], ["Hamstrings", 0.1]),
  Kniebeuge: act("Quads", ["Glutes", 0.6], ["Hamstrings", 0.1]),
  "Front Squat": act("Quads", ["Glutes", 0.4]),
  "Hack Squat": act("Quads", ["Glutes", 0.4]),
  "Goblet Squat": act("Quads", ["Glutes", 0.5]),
  "Leg Press": act("Quads", ["Glutes", 0.4], ["Hamstrings", 0.1]),
  Beinpresse: act("Quads", ["Glutes", 0.4], ["Hamstrings", 0.1]),
  "Leg Extension": act("Quads"),
  Beinstrecker: act("Quads"),
  Lunges: act("Quads", ["Glutes", 0.6], ["Hamstrings", 0.2]),
  Ausfallschritte: act("Quads", ["Glutes", 0.6], ["Hamstrings", 0.2]),
  "Bulgarian Split Squat": act("Quads", ["Glutes", 0.7], ["Hamstrings", 0.2]),

  // Hamstrings
  "Romanian Deadlift": act("Hamstrings", ["Glutes", 0.7], ["Upper Back", 0.4]),
  "Rumänisches Kreuzheben": act("Hamstrings", ["Glutes", 0.7], ["Upper Back", 0.4]),
  RDL: act("Hamstrings", ["Glutes", 0.7], ["Upper Back", 0.4]),
  "Leg Curl": act("Hamstrings"),
  "Seated Leg Curl": act("Hamstrings"),
  "Lying Leg Curl": act("Hamstrings"),
  Beinbeuger: act("Hamstrings"),
  "Nordic Curl": act("Hamstrings"),
  "Good Mornings": act("Hamstrings", ["Upper Back", 0.5]),

  // Biceps
  "Bicep Curl": act("Biceps"),
  Bizepscurls: act("Biceps"),
  "Bizepscurls mit Kurzhanteln": act("Biceps"),
  "Hammer Curl": act("Biceps"),
  "Hammer Curls": act("Biceps"),
  "Hammer Curls mit Kurzhanteln": act("Biceps"),
  "Preacher Curl": act("Biceps"),
  "Scott Curls": act("Biceps"),
  "SZ-Curls": act("Biceps"),
  "Concentration Curl": act("Biceps"),
  Konzentrationscurls: act("Biceps"),

  // Triceps
  "Tricep Extension": act("Triceps"),
  "Tricep Pushdown": act("Triceps"),
  "Cable Pushdown": act("Triceps"),
  "Kabelzug Trizeps": act("Triceps"),
  Trizepsdrücken: act("Triceps"),
  "French Press": act("Triceps"),
  "Skull Crushers": act("Triceps"),
  "Close Grip Bench Press": act("Triceps", ["Chest", 0.6], ["Front Delts", 0.2]),
  "Enges Bankdrücken": act("Triceps", ["Chest", 0.6], ["Front Delts", 0.2]),
  Dips: act("Triceps", ["Chest", 0.5], ["Front Delts", 0.2]),
  "Dips an den Ringen": act("Triceps", ["Chest", 0.5], ["Front Delts", 0.2]),

  // Glutes
  "Hip Thrust": act("Glutes", ["Hamstrings", 0.5]),
  "Glute Bridge": act("Glutes", ["Hamstrings", 0.4]),
  "Cable Kickback": act("Glutes"),

  // Abs
  Crunches: act("Abs"),
  Planks: act("Abs"),
  "Hanging Leg Raise": act("Abs"),
  "Leg Raises": act("Abs"),
  Beinheben: act("Abs"),
  "Cable Crunch": act("Abs"),
  "Ab Wheel": act("Abs"),
  "Russian Twist": act("Abs"),

  // Calves
  "Calf Raise": act("Calves"),
  "Seated Calf Raise": act("Calves"),
  "Standing Calf Raise": act("Calves"),
  Wadenheben: act("Calves"),
};

const NORMALIZED_DEFAULT_ACTIVATION_MAP = new Map<string, MuscleActivation>(
  Object.entries(DEFAULT_EXERCISE_ACTIVATION_MAP).map(([key, activation]) => [
    normalizeExerciseName(key),
    activation,
  ]),
);

/**
 * Look up the full muscle activation profile for an exercise name.
 * Uses case-insensitive matching with an optional override map.
 */
export function getMuscleActivation(
  exerciseName: string,
  overrideMap?: Record<string, MuscleActivation>,
): MuscleActivation | null {
  const normalized = normalizeExerciseName(exerciseName);

  // Check override map first
  if (overrideMap) {
    if (Object.hasOwn(overrideMap, exerciseName) && overrideMap[exerciseName]) {
      return overrideMap[exerciseName];
    }
    if (
      normalized !== exerciseName &&
      Object.hasOwn(overrideMap, normalized) &&
      overrideMap[normalized]
    ) {
      return overrideMap[normalized];
    }
    for (const [key, activation] of Object.entries(overrideMap)) {
      if (activation && normalizeExerciseName(key) === normalized) return activation;
    }
  }

  return NORMALIZED_DEFAULT_ACTIVATION_MAP.get(normalized) ?? null;
}

/**
 * Build a batch resolver that normalizes `overrideMap` once and memoizes
 * per-exercise lookups for the duration of a calculation pass.
 */
export function createMuscleActivationResolver(
  overrideMap?: Record<string, MuscleActivation>,
): (exerciseName: string) => MuscleActivation | null {
  let normalizedOverrides: Map<string, MuscleActivation> | null | undefined;
  const cache = new Map<string, MuscleActivation | null>();

  const getNormalizedOverrides = (): Map<string, MuscleActivation> | null => {
    if (normalizedOverrides !== undefined) return normalizedOverrides;
    normalizedOverrides = null;
    if (!overrideMap) return null;

    for (const [key, activation] of Object.entries(overrideMap)) {
      if (!activation) continue;
      normalizedOverrides ??= new Map();
      const normalizedKey = normalizeExerciseName(key);
      if (key === normalizedKey || !normalizedOverrides.has(normalizedKey)) {
        normalizedOverrides.set(normalizedKey, activation);
      }
    }
    return normalizedOverrides;
  };

  return (exerciseName: string): MuscleActivation | null => {
    const cached = cache.get(exerciseName);
    if (cached !== undefined) return cached;

    let resolved: MuscleActivation | null = null;
    if (overrideMap && Object.hasOwn(overrideMap, exerciseName) && overrideMap[exerciseName]) {
      resolved = overrideMap[exerciseName];
    } else {
      const normalized = normalizeExerciseName(exerciseName);
      resolved =
        getNormalizedOverrides()?.get(normalized) ??
        NORMALIZED_DEFAULT_ACTIVATION_MAP.get(normalized) ??
        null;
    }

    cache.set(exerciseName, resolved);
    return resolved;
  };
}

const CLUSTER_INACTIVITY_MS = 45 * 60 * 1000;
const CLUSTER_MAX_WINDOW_MS = 8 * 60 * 60 * 1000;

/** Clusters time-sorted exercise logs into distinct workout sessions (45m gap / 8h span). */
export function clusterLogsIntoSessions<T extends { loggedAt: Date }>(
  sortedLogs: readonly T[],
): T[][] {
  const clusters: T[][] = [];
  let current: T[] = [];

  for (const log of sortedLogs) {
    const first = current[0];
    const prev = current[current.length - 1];
    if (!first || !prev) {
      current.push(log);
      continue;
    }
    const gap = log.loggedAt.getTime() - prev.loggedAt.getTime();
    const span = log.loggedAt.getTime() - first.loggedAt.getTime();
    if (gap <= CLUSTER_INACTIVITY_MS && span <= CLUSTER_MAX_WINDOW_MS) {
      current.push(log);
    } else {
      clusters.push(current);
      current = [log];
    }
  }
  if (current.length > 0) clusters.push(current);
  return clusters;
}

/** True when a timestamp falls inside an active/completed deload exclusion window `(start, end]`. */
export function isInExcludeRanges(
  loggedAt: Date,
  excludeRanges?: readonly DeloadExcludeRange[],
): boolean {
  if (!excludeRanges || excludeRanges.length === 0) return false;
  return excludeRanges.some((range) => loggedAt > range.start && loggedAt <= range.end);
}

/**
 * Returns local calendar day indices in `[range.start, min(range.end, targetDay, start + maxDays - 1)]`
 * that should be baseline-imputed, preserving boundary days that already contain non-synthetic sets
 * logged before `range.start` or after `range.end`.
 */
export function getImputableDeloadDays(
  logs: readonly { loggedAt: Date; synthetic?: boolean }[],
  range: DeloadExcludeRange,
  targetDay: number,
  maxImputeDays = 10,
): number[] {
  const rangeStartDay = getLocalDayIndex(range.start);
  const rangeEndDay = getLocalDayIndex(range.end);
  const lastImputeDay = Math.min(rangeEndDay, targetDay, rangeStartDay + maxImputeDays - 1);
  if (lastImputeDay < rangeStartDay) return [];

  const preservedBoundaryDays = new Set<number>();
  for (const log of logs) {
    if (log.synthetic) continue;
    const dayIdx = getLocalDayIndex(log.loggedAt);
    if (dayIdx !== rangeStartDay && dayIdx !== rangeEndDay) continue;
    if (log.loggedAt <= range.start || log.loggedAt > range.end) {
      preservedBoundaryDays.add(dayIdx);
    }
  }

  const days: number[] = [];
  for (let d = rangeStartDay; d <= lastImputeDay; d++) {
    if (!preservedBoundaryDays.has(d)) {
      days.push(d);
    }
  }
  return days;
}
