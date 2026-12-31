/**
 * Canonical structural exercise taxonomy enums shared across bounded contexts
 * (`trainingInsights`, `aiCoach`, `trainingLogs`, `platform`).
 *
 * Parity with zero-import Edge shared modules (`_shared/planMath.ts` and `_shared/deloadMath.ts`)
 * is enforced by `src/modules/aiCoach/domain/contractParity.test.ts`.
 */

export const EQUIPMENT_STATIONS = [
  "barbell",
  "dumbbell",
  "cable",
  "machine",
  "bodyweight",
  "other",
] as const;

export type EquipmentStation = (typeof EQUIPMENT_STATIONS)[number];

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

export const LOAD_TYPES = ["external", "bodyweight", "weighted_bodyweight", "none"] as const;

export type LoadType = (typeof LOAD_TYPES)[number];

export const TARGET_METRICS = ["reps", "duration", "distance"] as const;

export type TargetMetric = (typeof TARGET_METRICS)[number];

const EQUIPMENT_STATION_SET: ReadonlySet<string> = new Set(EQUIPMENT_STATIONS);
const EXERCISE_MOVEMENT_PATTERN_SET: ReadonlySet<string> = new Set(EXERCISE_MOVEMENT_PATTERNS);
const LOAD_TYPE_SET: ReadonlySet<string> = new Set(LOAD_TYPES);
const TARGET_METRIC_SET: ReadonlySet<string> = new Set(TARGET_METRICS);

export function isEquipmentStation(value: unknown): value is EquipmentStation {
  return typeof value === "string" && EQUIPMENT_STATION_SET.has(value);
}

export function isExerciseMovementPattern(value: unknown): value is ExerciseMovementPattern {
  return typeof value === "string" && EXERCISE_MOVEMENT_PATTERN_SET.has(value);
}

export function isLoadType(value: unknown): value is LoadType {
  return typeof value === "string" && LOAD_TYPE_SET.has(value);
}

export function isTargetMetric(value: unknown): value is TargetMetric {
  return typeof value === "string" && TARGET_METRIC_SET.has(value);
}
