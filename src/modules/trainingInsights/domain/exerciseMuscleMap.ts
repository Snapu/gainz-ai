import { resolveFallbackStepByEquipment, roundToTwoDecimals } from "@shared-edge/deloadMath";
import {
  type EquipmentStation,
  type ExerciseMovementPattern,
  exerciseNameKey,
  getLocalDayIndex,
  type LoadType,
  type MuscleGroup,
} from "@/modules/sharedKernel/domain";
import type { DeloadExcludeRange } from "./deloadPhase";

export type { EquipmentStation, ExerciseMovementPattern, MuscleGroup };
export { roundToTwoDecimals };

/** A secondary muscle contribution: the muscle group and a fractional credit (0–1). */
export interface SecondaryMuscleActivation {
  muscleGroup: MuscleGroup;
  /** Fraction of a set credited to this muscle (0.0–1.0). E.g. 0.5 means half a set. */
  contribution: number;
}

/** Full canonical biomechanical & equipment profile for an exercise. */
export interface ExerciseMetadata {
  primaryMuscle: MuscleGroup;
  secondaryMuscles: SecondaryMuscleActivation[];
  equipmentType?: EquipmentStation;
  movementPattern?: ExerciseMovementPattern;
  isPairedDumbbell?: boolean;
}

/** Backward-compatible alias for muscle activation consumers. */
export type MuscleActivation = ExerciseMetadata;

/** Explicit per-instance equipment/mechanics metadata overriding catalog lookups. */
export interface ExerciseStepMetadata {
  equipmentType?: EquipmentStation;
  movementPattern?: ExerciseMovementPattern;
  isPairedDumbbell?: boolean;
  isUnilateral?: boolean;
  loadType?: LoadType;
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

function classifyByMovementPattern(pattern: ExerciseMovementPattern): ExerciseCategory {
  if (pattern === "compound_squat" || pattern === "compound_hinge") {
    return "lower-compound";
  }
  if (pattern === "compound_push" || pattern === "compound_pull") {
    return "upper-compound";
  }
  return "isolation";
}

/**
 * Classify an exercise based on its canonical movementPattern (active instance first, then catalog)
 * or muscle activation profile.
 *
 * Compounds involve multi-joint movements. Lower-body compounds permit faster absolute weight
 * progression due to larger muscle mass involved.
 *
 * Reference: ACSM (2009). Progression Models in Resistance Training for Healthy Adults.
 */
export function classifyExercise(
  exerciseName: string,
  overrideMap?: Record<string, MuscleActivation>,
  explicitMetadata?: ExerciseStepMetadata,
): ExerciseCategory {
  if (explicitMetadata?.movementPattern) {
    return classifyByMovementPattern(explicitMetadata.movementPattern);
  }

  const activation = getMuscleActivation(exerciseName, overrideMap);
  if (!activation) return "isolation";

  if (activation.movementPattern) {
    return classifyByMovementPattern(activation.movementPattern);
  }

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

const MIN_STEP_BY_EQUIPMENT: Record<Exclude<EquipmentStation, "bodyweight">, number> = {
  barbell: 1.25,
  dumbbell: 1,
  cable: 1,
  machine: 1,
  other: 1,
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

/**
 * Resolves the smallest realistic load step (in kg, total combined weight for paired dumbbells)
 * by prioritizing observed steps from the athlete's logged weight history and falling back
 * to structured equipment- and movement-appropriate increments (zero exercise-name regexes).
 */
export function resolveProgressionStepKg(
  exerciseName: string,
  category: ExerciseCategory,
  loggedWeights: readonly number[],
  currentWeightKg?: number,
  overrideMap?: Record<string, MuscleActivation>,
  explicitMetadata?: ExerciseStepMetadata,
): number {
  const catalog = getMuscleActivation(exerciseName, overrideMap);
  const equipment = explicitMetadata?.equipmentType ?? catalog?.equipmentType;

  if (!equipment) {
    const observed = findSmallestObservedStep(loggedWeights, 1.25);
    return observed ?? 2.5;
  }

  if (equipment === "bodyweight") {
    const hasAddedLoad =
      (currentWeightKg ?? 0) > 0 ||
      loggedWeights.some((w) => typeof w === "number" && Number.isFinite(w) && w > 0);
    if (!hasAddedLoad) return 0;
    const observed = findSmallestObservedStep(loggedWeights, 1.25);
    return observed ?? 2.5;
  }

  const isPairedDb =
    equipment === "dumbbell"
      ? explicitMetadata?.equipmentType !== undefined
        ? explicitMetadata.isPairedDumbbell === true
        : (explicitMetadata?.isPairedDumbbell ?? catalog?.isPairedDumbbell) === true
      : false;
  const isUnilateral = explicitMetadata?.isUnilateral === true;
  const movementPattern = explicitMetadata?.movementPattern ?? catalog?.movementPattern;
  const isLowerCompound = movementPattern
    ? movementPattern === "compound_squat" || movementPattern === "compound_hinge"
    : category === "lower-compound";

  const minObserved = equipment === "dumbbell" && isPairedDb ? 2 : MIN_STEP_BY_EQUIPMENT[equipment];

  const observed = findSmallestObservedStep(loggedWeights, minObserved);
  if (observed !== null) return observed;

  return resolveFallbackStepByEquipment(
    equipment,
    isLowerCompound,
    currentWeightKg,
    isPairedDb,
    isUnilateral,
  );
}

/** Helper to build a typed ExerciseMetadata seed entry concisely. */
function meta(
  primary: MuscleGroup,
  equipmentType: EquipmentStation,
  movementPattern: ExerciseMovementPattern,
  isPairedDumbbell: boolean,
  ...secondaries: [MuscleGroup, number][]
): ExerciseMetadata {
  return {
    primaryMuscle: primary,
    secondaryMuscles: secondaries.map(([muscleGroup, contribution]) => ({
      muscleGroup,
      contribution,
    })),
    equipmentType,
    movementPattern,
    ...(equipmentType === "dumbbell" && isPairedDumbbell ? { isPairedDumbbell: true } : {}),
  };
}

/** Default typed metadata seed cache for common exercises (zero regexes). */
const DEFAULT_EXERCISE_ACTIVATION_MAP: Record<string, ExerciseMetadata> = {
  // Chest
  "Bench Press": meta(
    "Chest",
    "barbell",
    "compound_push",
    false,
    ["Triceps", 0.5],
    ["Front Delts", 0.3],
  ),
  Bankdrücken: meta(
    "Chest",
    "barbell",
    "compound_push",
    false,
    ["Triceps", 0.5],
    ["Front Delts", 0.3],
  ),
  "Dumbbell Bench Press": meta(
    "Chest",
    "dumbbell",
    "compound_push",
    true,
    ["Triceps", 0.5],
    ["Front Delts", 0.3],
  ),
  "Kurzhantel Bankdrücken": meta(
    "Chest",
    "dumbbell",
    "compound_push",
    true,
    ["Triceps", 0.5],
    ["Front Delts", 0.3],
  ),
  Kurzhantelbankdrücken: meta(
    "Chest",
    "dumbbell",
    "compound_push",
    true,
    ["Triceps", 0.5],
    ["Front Delts", 0.3],
  ),
  "Incline Bench Press": meta(
    "Chest",
    "barbell",
    "compound_push",
    false,
    ["Triceps", 0.5],
    ["Front Delts", 0.4],
  ),
  Schrägbankdrücken: meta(
    "Chest",
    "barbell",
    "compound_push",
    false,
    ["Triceps", 0.5],
    ["Front Delts", 0.4],
  ),
  "Incline Dumbbell Press": meta(
    "Chest",
    "dumbbell",
    "compound_push",
    true,
    ["Triceps", 0.5],
    ["Front Delts", 0.4],
  ),
  "Schrägbankdrücken (Kurzhantel)": meta(
    "Chest",
    "dumbbell",
    "compound_push",
    true,
    ["Triceps", 0.5],
    ["Front Delts", 0.4],
  ),
  "Schrägbankdrücken Kurzhanteln": meta(
    "Chest",
    "dumbbell",
    "compound_push",
    true,
    ["Triceps", 0.5],
    ["Front Delts", 0.4],
  ),
  "Dumbbell Flyes": meta("Chest", "dumbbell", "isolation", true),
  "Incline Dumbbell Flyes": meta("Chest", "dumbbell", "isolation", true),
  "Kurzhantel Fliegende": meta("Chest", "dumbbell", "isolation", true),
  "Cable Flyes": meta("Chest", "cable", "isolation", false),
  "Kabelzug Flys": meta("Chest", "cable", "isolation", false),
  Butterfly: meta("Chest", "machine", "isolation", false),
  "Chest Press": meta(
    "Chest",
    "machine",
    "compound_push",
    false,
    ["Triceps", 0.4],
    ["Front Delts", 0.3],
  ),
  "Push-Ups": meta(
    "Chest",
    "bodyweight",
    "compound_push",
    false,
    ["Triceps", 0.5],
    ["Front Delts", 0.3],
  ),
  Liegestütze: meta(
    "Chest",
    "bodyweight",
    "compound_push",
    false,
    ["Triceps", 0.5],
    ["Front Delts", 0.3],
  ),

  // Back
  "Pull-Ups": meta(
    "Lats",
    "bodyweight",
    "compound_pull",
    false,
    ["Biceps", 0.5],
    ["Upper Back", 0.3],
  ),
  Klimmzüge: meta(
    "Lats",
    "bodyweight",
    "compound_pull",
    false,
    ["Biceps", 0.5],
    ["Upper Back", 0.3],
  ),
  "Chin-Ups": meta(
    "Lats",
    "bodyweight",
    "compound_pull",
    false,
    ["Biceps", 0.7],
    ["Upper Back", 0.3],
  ),
  "Barbell Row": meta(
    "Upper Back",
    "barbell",
    "compound_pull",
    false,
    ["Biceps", 0.4],
    ["Lats", 0.4],
  ),
  Langhantelrudern: meta(
    "Upper Back",
    "barbell",
    "compound_pull",
    false,
    ["Biceps", 0.4],
    ["Lats", 0.4],
  ),
  "Dumbbell Row": meta(
    "Upper Back",
    "dumbbell",
    "compound_pull",
    false,
    ["Biceps", 0.4],
    ["Lats", 0.4],
  ),
  "One-Arm Dumbbell Row": meta(
    "Upper Back",
    "dumbbell",
    "compound_pull",
    false,
    ["Biceps", 0.4],
    ["Lats", 0.4],
  ),
  Kurzhantelrudern: meta(
    "Upper Back",
    "dumbbell",
    "compound_pull",
    false,
    ["Biceps", 0.4],
    ["Lats", 0.4],
  ),
  "T-Bar Row": meta(
    "Upper Back",
    "barbell",
    "compound_pull",
    false,
    ["Biceps", 0.4],
    ["Lats", 0.4],
  ),
  "T-Bar Rudern": meta(
    "Upper Back",
    "barbell",
    "compound_pull",
    false,
    ["Biceps", 0.4],
    ["Lats", 0.4],
  ),
  "Lat Pulldown": meta(
    "Lats",
    "cable",
    "compound_pull",
    false,
    ["Biceps", 0.5],
    ["Upper Back", 0.3],
  ),
  Latzug: meta("Lats", "cable", "compound_pull", false, ["Biceps", 0.5], ["Upper Back", 0.3]),
  Latziehen: meta("Lats", "cable", "compound_pull", false, ["Biceps", 0.5], ["Upper Back", 0.3]),
  "Cable Row": meta("Upper Back", "cable", "compound_pull", false, ["Biceps", 0.4], ["Lats", 0.4]),
  "Seated Cable Row": meta(
    "Upper Back",
    "cable",
    "compound_pull",
    false,
    ["Biceps", 0.4],
    ["Lats", 0.4],
  ),
  Kabelrudern: meta("Upper Back", "cable", "compound_pull", false, ["Biceps", 0.4], ["Lats", 0.4]),
  "Sitzendes Kabelrudern": meta(
    "Upper Back",
    "cable",
    "compound_pull",
    false,
    ["Biceps", 0.4],
    ["Lats", 0.4],
  ),
  "Rudern am Kabelzug": meta(
    "Upper Back",
    "cable",
    "compound_pull",
    false,
    ["Biceps", 0.4],
    ["Lats", 0.4],
  ),
  "Seated Row": meta(
    "Upper Back",
    "machine",
    "compound_pull",
    false,
    ["Biceps", 0.4],
    ["Lats", 0.4],
  ),
  Deadlift: meta(
    "Glutes",
    "barbell",
    "compound_hinge",
    false,
    ["Hamstrings", 0.8],
    ["Upper Back", 0.6],
    ["Lats", 0.4],
    ["Quads", 0.3],
  ),
  Kreuzheben: meta(
    "Glutes",
    "barbell",
    "compound_hinge",
    false,
    ["Hamstrings", 0.8],
    ["Upper Back", 0.6],
    ["Lats", 0.4],
    ["Quads", 0.3],
  ),
  "Sumo Deadlift": meta(
    "Glutes",
    "barbell",
    "compound_hinge",
    false,
    ["Quads", 0.6],
    ["Hamstrings", 0.6],
    ["Upper Back", 0.5],
  ),

  // Shoulders
  "Overhead Press": meta("Front Delts", "barbell", "compound_push", false, ["Triceps", 0.5]),
  "Shoulder Press": meta("Front Delts", "barbell", "compound_push", false, ["Triceps", 0.5]),
  "Dumbbell Shoulder Press": meta("Front Delts", "dumbbell", "compound_push", true, [
    "Triceps",
    0.5,
  ]),
  "Kurzhantel Schulterdrücken": meta("Front Delts", "dumbbell", "compound_push", true, [
    "Triceps",
    0.5,
  ]),
  "Schulterdrücken (Kurzhantel)": meta("Front Delts", "dumbbell", "compound_push", true, [
    "Triceps",
    0.5,
  ]),
  "Arnold Press": meta(
    "Front Delts",
    "dumbbell",
    "compound_push",
    true,
    ["Side Delts", 0.4],
    ["Triceps", 0.4],
  ),
  Schulterdrücken: meta("Front Delts", "barbell", "compound_push", false, ["Triceps", 0.5]),
  "Langhantel Schulterdrücken": meta("Front Delts", "barbell", "compound_push", false, [
    "Triceps",
    0.5,
  ]),
  "Lateral Raises": meta("Side Delts", "dumbbell", "isolation", true),
  Seitheben: meta("Side Delts", "dumbbell", "isolation", true),
  "Seitheben (Kurzhantel)": meta("Side Delts", "dumbbell", "isolation", true),
  "Seitheben mit Kurzhanteln": meta("Side Delts", "dumbbell", "isolation", true),
  "Cable Lateral Raise": meta("Side Delts", "cable", "isolation", false),
  Kabelseitheben: meta("Side Delts", "cable", "isolation", false),
  "Upright Row": meta(
    "Side Delts",
    "barbell",
    "compound_pull",
    false,
    ["Upper Back", 0.4],
    ["Biceps", 0.3],
  ),
  "Aufrechtes Rudern": meta(
    "Side Delts",
    "barbell",
    "compound_pull",
    false,
    ["Upper Back", 0.4],
    ["Biceps", 0.3],
  ),
  "Front Raises": meta("Front Delts", "dumbbell", "isolation", true),
  "Face Pulls": meta("Upper Back", "cable", "isolation", false),
  "Reverse Flyes": meta("Upper Back", "dumbbell", "isolation", true),
  "Rear Delt Fly": meta("Upper Back", "dumbbell", "isolation", true),
  "Butterfly Reverse": meta("Upper Back", "machine", "isolation", false),
  Shrugs: meta("Upper Back", "dumbbell", "isolation", true),
  Schulterheben: meta("Upper Back", "dumbbell", "isolation", true),

  // Quads
  Squat: meta("Quads", "barbell", "compound_squat", false, ["Glutes", 0.6], ["Hamstrings", 0.1]),
  Kniebeuge: meta(
    "Quads",
    "barbell",
    "compound_squat",
    false,
    ["Glutes", 0.6],
    ["Hamstrings", 0.1],
  ),
  "Front Squat": meta("Quads", "barbell", "compound_squat", false, ["Glutes", 0.4]),
  "Hack Squat": meta("Quads", "machine", "compound_squat", false, ["Glutes", 0.4]),
  "Goblet Squat": meta("Quads", "dumbbell", "compound_squat", false, ["Glutes", 0.5]),
  "Dumbbell Goblet Squat": meta("Quads", "dumbbell", "compound_squat", false, ["Glutes", 0.5]),
  "Leg Press": meta(
    "Quads",
    "machine",
    "compound_squat",
    false,
    ["Glutes", 0.4],
    ["Hamstrings", 0.1],
  ),
  Beinpresse: meta(
    "Quads",
    "machine",
    "compound_squat",
    false,
    ["Glutes", 0.4],
    ["Hamstrings", 0.1],
  ),
  "Leg Extension": meta("Quads", "machine", "isolation", false),
  Beinstrecker: meta("Quads", "machine", "isolation", false),
  Lunges: meta("Quads", "dumbbell", "compound_squat", true, ["Glutes", 0.6], ["Hamstrings", 0.2]),
  "Dumbbell Lunges": meta(
    "Quads",
    "dumbbell",
    "compound_squat",
    true,
    ["Glutes", 0.6],
    ["Hamstrings", 0.2],
  ),
  Ausfallschritte: meta(
    "Quads",
    "dumbbell",
    "compound_squat",
    true,
    ["Glutes", 0.6],
    ["Hamstrings", 0.2],
  ),
  "Kurzhantel Ausfallschritte": meta(
    "Quads",
    "dumbbell",
    "compound_squat",
    true,
    ["Glutes", 0.6],
    ["Hamstrings", 0.2],
  ),
  "Bulgarian Split Squat": meta(
    "Quads",
    "dumbbell",
    "compound_squat",
    true,
    ["Glutes", 0.7],
    ["Hamstrings", 0.2],
  ),
  "Bulgarian Split Squat mit Kurzhanteln": meta(
    "Quads",
    "dumbbell",
    "compound_squat",
    true,
    ["Glutes", 0.7],
    ["Hamstrings", 0.2],
  ),

  // Hamstrings
  "Romanian Deadlift": meta(
    "Hamstrings",
    "barbell",
    "compound_hinge",
    false,
    ["Glutes", 0.7],
    ["Upper Back", 0.4],
  ),
  "Rumänisches Kreuzheben": meta(
    "Hamstrings",
    "barbell",
    "compound_hinge",
    false,
    ["Glutes", 0.7],
    ["Upper Back", 0.4],
  ),
  "Rumänische Deadlifts": meta(
    "Hamstrings",
    "barbell",
    "compound_hinge",
    false,
    ["Glutes", 0.7],
    ["Upper Back", 0.4],
  ),
  RDL: meta("Hamstrings", "barbell", "compound_hinge", false, ["Glutes", 0.7], ["Upper Back", 0.4]),
  "Leg Curl": meta("Hamstrings", "machine", "isolation", false),
  "Seated Leg Curl": meta("Hamstrings", "machine", "isolation", false),
  "Lying Leg Curl": meta("Hamstrings", "machine", "isolation", false),
  Beinbeuger: meta("Hamstrings", "machine", "isolation", false),
  "Nordic Curl": meta("Hamstrings", "bodyweight", "isolation", false),
  "Good Mornings": meta("Hamstrings", "barbell", "compound_hinge", false, ["Upper Back", 0.5]),

  // Biceps
  "Bicep Curl": meta("Biceps", "dumbbell", "isolation", true),
  Bizepscurls: meta("Biceps", "dumbbell", "isolation", true),
  "Bizepscurls mit Kurzhanteln": meta("Biceps", "dumbbell", "isolation", true),
  "Alternating Dumbbell Curls": meta("Biceps", "dumbbell", "isolation", true),
  "Hammer Curl": meta("Biceps", "dumbbell", "isolation", true),
  "Hammer Curls": meta("Biceps", "dumbbell", "isolation", true),
  "Hammer Curls mit Kurzhanteln": meta("Biceps", "dumbbell", "isolation", true),
  "Preacher Curl": meta("Biceps", "barbell", "isolation", false),
  "Scott Curls": meta("Biceps", "barbell", "isolation", false),
  "SZ-Curls": meta("Biceps", "barbell", "isolation", false),
  "Concentration Curl": meta("Biceps", "dumbbell", "isolation", false),
  Konzentrationscurls: meta("Biceps", "dumbbell", "isolation", false),

  // Triceps
  "Tricep Extension": meta("Triceps", "cable", "isolation", false),
  "Tricep Pushdown": meta("Triceps", "cable", "isolation", false),
  "Cable Pushdown": meta("Triceps", "cable", "isolation", false),
  "Kabelzug Trizeps": meta("Triceps", "cable", "isolation", false),
  "Kabel Trizepsdrücken": meta("Triceps", "cable", "isolation", false),
  Trizepsdrücken: meta("Triceps", "cable", "isolation", false),
  "French Press": meta("Triceps", "barbell", "isolation", false),
  "Skull Crushers": meta("Triceps", "barbell", "isolation", false),
  "Close Grip Bench Press": meta(
    "Triceps",
    "barbell",
    "compound_push",
    false,
    ["Chest", 0.6],
    ["Front Delts", 0.2],
  ),
  "Enges Bankdrücken": meta(
    "Triceps",
    "barbell",
    "compound_push",
    false,
    ["Chest", 0.6],
    ["Front Delts", 0.2],
  ),
  Dips: meta("Triceps", "bodyweight", "compound_push", false, ["Chest", 0.5], ["Front Delts", 0.2]),
  "Dips an den Ringen": meta(
    "Triceps",
    "bodyweight",
    "compound_push",
    false,
    ["Chest", 0.5],
    ["Front Delts", 0.2],
  ),

  // Glutes
  "Hip Thrust": meta("Glutes", "barbell", "compound_hinge", false, ["Hamstrings", 0.5]),
  "Glute Bridge": meta("Glutes", "bodyweight", "compound_hinge", false, ["Hamstrings", 0.4]),
  "Cable Kickback": meta("Glutes", "cable", "isolation", false),
  "Hip Abduction": meta("Glutes", "machine", "isolation", false),

  // Abs
  Crunches: meta("Abs", "bodyweight", "core", false),
  Plank: meta("Abs", "bodyweight", "core", false),
  Planks: meta("Abs", "bodyweight", "core", false),
  "Hanging Leg Raise": meta("Abs", "bodyweight", "core", false),
  "Leg Raises": meta("Abs", "bodyweight", "core", false),
  Beinheben: meta("Abs", "bodyweight", "core", false),
  "Cable Crunch": meta("Abs", "cable", "core", false),
  "Ab Wheel": meta("Abs", "bodyweight", "core", false),
  "Russian Twist": meta("Abs", "bodyweight", "core", false),
  "Farmer's Carry": meta("Upper Back", "dumbbell", "core", true),

  // Calves
  "Calf Raise": meta("Calves", "machine", "isolation", false),
  "Seated Calf Raise": meta("Calves", "machine", "isolation", false),
  "Standing Calf Raise": meta("Calves", "machine", "isolation", false),
  "Standing Dumbbell Calf Raises": meta("Calves", "dumbbell", "isolation", true),
  Wadenheben: meta("Calves", "machine", "isolation", false),
};

const NORMALIZED_DEFAULT_ACTIVATION_MAP = new Map<string, ExerciseMetadata>(
  Object.entries(DEFAULT_EXERCISE_ACTIVATION_MAP).map(([key, activation]) => [
    normalizeExerciseName(key),
    activation,
  ]),
);

/**
 * Look up the full ExerciseMetadata / MuscleActivation profile for an exercise name.
 * Uses case-insensitive matching with an optional learned override map.
 */
export function getMuscleActivation(
  exerciseName: string,
  overrideMap?: Record<string, MuscleActivation>,
): ExerciseMetadata | null {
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
): (exerciseName: string) => ExerciseMetadata | null {
  let normalizedOverrides: Map<string, ExerciseMetadata> | null | undefined;
  const cache = new Map<string, ExerciseMetadata | null>();

  const getNormalizedOverrides = (): Map<string, ExerciseMetadata> | null => {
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

  return (exerciseName: string): ExerciseMetadata | null => {
    const cached = cache.get(exerciseName);
    if (cached !== undefined) return cached;

    let resolved: ExerciseMetadata | null = null;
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

/**
 * Returns local calendar day indices in `[range.start, min(range.end, targetDay, start + maxDays - 1)]`
 * that should be baseline-imputed, preserving boundary days that already contain non-synthetic sets
 * logged before `range.start` or after `range.end`.
 */
export function getImputableDeloadDays(
  logs: readonly { loggedAt: Date; synthetic?: boolean; isDeload?: boolean }[],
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
    if (log.synthetic || log.isDeload) continue;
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
