import * as Sentry from "@sentry/vue";
import { Result } from "neverthrow";
import { z } from "zod";
import {
  EQUIPMENT_STATIONS,
  type EquipmentStation,
  EXERCISE_MOVEMENT_PATTERNS,
  type ExerciseMovementPattern,
  isEquipmentStation,
  isExerciseMovementPattern,
  isMuscleGroup,
  VALID_MUSCLE_GROUPS,
} from "@/modules/sharedKernel/domain";
import {
  type ExerciseMetadata,
  getMuscleActivation,
  type MuscleActivation,
  type MuscleGroup,
  normalizeExerciseName,
  type SecondaryMuscleActivation,
} from "@/modules/trainingInsights/domain";

/** Maximum number of learned exercise metadata entries kept in localStorage. */
const MAX_MAP_ENTRIES = 200;

/** Minimum AI confidence to accept an exercise classification into the learned map. */
const MIN_CLASSIFICATION_CONFIDENCE = 0.8;
/** Fractional set credit applied to a secondary muscle when the AI omits the contribution field. */
const DEFAULT_SECONDARY_CONTRIBUTION = 0.5;

/** All valid muscle groups for validation. */
export { VALID_MUSCLE_GROUPS };

export interface ExerciseMuscleMapRepository {
  load(): Record<string, unknown>;
  save(map: Record<string, unknown>): void;
  clear(): void;
}

interface StoredEntry {
  primaryMuscle: MuscleGroup;
  secondaryMuscles: SecondaryMuscleActivation[];
  equipmentType?: EquipmentStation;
  movementPattern?: ExerciseMovementPattern;
  isPairedDumbbell?: boolean;
  updatedAt: number; // epoch ms, used for eviction
}

type StoredMap = Record<string, StoredEntry>;

const storedSecondaryMuscleSchema = z.object({
  muscleGroup: z.string().refine(isMuscleGroup),
  contribution: z.unknown().optional(),
});

const storedEntryRawSchema = z
  .object({
    primaryMuscle: z.unknown().optional(),
    muscleGroup: z.unknown().optional(),
    secondaryMuscles: z.unknown().optional(),
    equipmentType: z.unknown().optional(),
    movementPattern: z.unknown().optional(),
    isPairedDumbbell: z.unknown().optional(),
    updatedAt: z.unknown().optional(),
  })
  .passthrough();

const storedEquipmentSchema = z.enum(EQUIPMENT_STATIONS);
const storedMovementPatternSchema = z.enum(EXERCISE_MOVEMENT_PATTERNS);

function isValidMuscleGroup(value: unknown): value is MuscleGroup {
  return typeof value === "string" && isMuscleGroup(value);
}

function sanitizeSecondaryMuscles(raw: unknown): SecondaryMuscleActivation[] {
  if (!Array.isArray(raw)) return [];
  const result: SecondaryMuscleActivation[] = [];
  for (const item of raw) {
    const parsed = storedSecondaryMuscleSchema.safeParse(item);
    if (!parsed.success) continue;
    const rawContribution = parsed.data.contribution;
    const contribution =
      typeof rawContribution === "number" && Number.isFinite(rawContribution)
        ? Math.min(1, Math.max(0, rawContribution))
        : DEFAULT_SECONDARY_CONTRIBUTION;
    result.push({ muscleGroup: parsed.data.muscleGroup, contribution });
  }
  return result;
}

function parseStoredEntry(raw: unknown): StoredEntry | null {
  const parsed = storedEntryRawSchema.safeParse(raw);
  if (!parsed.success) return null;
  const e = parsed.data;
  const primary = isValidMuscleGroup(e.primaryMuscle)
    ? e.primaryMuscle
    : isValidMuscleGroup(e.muscleGroup)
      ? e.muscleGroup
      : null;
  if (!primary) return null;

  const parsedEquip = storedEquipmentSchema.safeParse(e.equipmentType);
  const equipmentType = parsedEquip.success ? parsedEquip.data : undefined;
  const parsedPattern = storedMovementPatternSchema.safeParse(e.movementPattern);
  const movementPattern = parsedPattern.success ? parsedPattern.data : undefined;
  const isPairedDumbbell =
    equipmentType === "dumbbell" && e.isPairedDumbbell === true ? true : undefined;
  const updatedAt =
    typeof e.updatedAt === "number" && Number.isFinite(e.updatedAt) ? e.updatedAt : Date.now();

  return {
    primaryMuscle: primary,
    secondaryMuscles: sanitizeSecondaryMuscles(e.secondaryMuscles),
    ...(equipmentType ? { equipmentType } : {}),
    ...(movementPattern ? { movementPattern } : {}),
    ...(isPairedDumbbell ? { isPairedDumbbell } : {}),
    updatedAt,
  };
}

const loadStoredMap = Result.fromThrowable(
  (repository: ExerciseMuscleMapRepository) => repository.load(),
  () => "load-failed" as const,
);

const saveStoredMap = Result.fromThrowable(
  (repository: ExerciseMuscleMapRepository, map: StoredMap) =>
    repository.save(map as Record<string, unknown>),
  () => "save-failed" as const,
);

/** Load and validate the learned ExerciseMetadata map from storage at the ACL boundary. */
function loadMap(repository: ExerciseMuscleMapRepository): StoredMap {
  return loadStoredMap(repository)
    .map((parsed) => {
      const result: StoredMap = {};
      for (const [key, rawEntry] of Object.entries(parsed as Record<string, unknown>)) {
        const validated = parseStoredEntry(rawEntry);
        if (validated) {
          result[key] = validated;
        }
      }
      return result;
    })
    .unwrapOr({});
}

function saveMap(map: StoredMap, repository: ExerciseMuscleMapRepository): void {
  void saveStoredMap(repository, map);
}

/** Evict oldest entries from the learned map if it exceeds MAX_MAP_ENTRIES. */
function evictMapIfNeeded(map: StoredMap): StoredMap {
  const keys = Object.keys(map);
  if (keys.length <= MAX_MAP_ENTRIES) return map;

  const sorted = keys.sort((a, b) => (map[a]?.updatedAt ?? 0) - (map[b]?.updatedAt ?? 0));
  const excessCount = keys.length - MAX_MAP_ENTRIES;
  const toRemove = sorted.slice(0, excessCount);
  for (const key of toRemove) {
    delete map[key];
  }

  Sentry.addBreadcrumb({
    category: "muscle-map",
    message: `Evicted ${toRemove.length} oldest learned entries (cap: ${MAX_MAP_ENTRIES})`,
    level: "info",
  });

  return map;
}

/**
 * Learn full ExerciseMetadata mappings from an AI coaching response (`TrainingPlan` / `recommendedWorkout`).
 * Call this after each successful AI response.
 */
export function learnFromCoachingAdvice(
  exercises: Array<{
    exerciseName: string;
    primaryMuscle?: string;
    secondaryMuscles?: Array<{ muscleGroup: string; contribution?: number }>;
    equipmentType?: string;
    movementPattern?: string;
    isPairedDumbbell?: boolean;
    /** @deprecated Legacy field - use primaryMuscle instead. */
    muscleGroup?: string;
  }>,
  repository: ExerciseMuscleMapRepository,
): void {
  if (exercises.length === 0) return;

  const map = loadMap(repository);
  const now = Date.now();
  let learnedCount = 0;
  let skippedCount = 0;

  for (const ex of exercises) {
    if (!ex.exerciseName) continue;

    const rawPrimary = ex.primaryMuscle ?? ex.muscleGroup;
    if (!rawPrimary) continue;

    if (!isValidMuscleGroup(rawPrimary)) {
      skippedCount++;
      Sentry.addBreadcrumb({
        category: "muscle-map",
        message: `Rejected invalid primaryMuscle "${rawPrimary}" for "${ex.exerciseName}"`,
        level: "warning",
      });
      continue;
    }

    const key = normalizeExerciseName(ex.exerciseName);
    if (!key) continue;

    // Never overwrite hand-verified static seed entries.
    if (getMuscleActivation(ex.exerciseName)) {
      skippedCount++;
      continue;
    }

    const equipmentType = isEquipmentStation(ex.equipmentType) ? ex.equipmentType : undefined;
    const movementPattern = isExerciseMovementPattern(ex.movementPattern)
      ? ex.movementPattern
      : undefined;
    const isPairedDumbbell =
      equipmentType === "dumbbell" && ex.isPairedDumbbell === true ? true : undefined;

    map[key] = {
      primaryMuscle: rawPrimary,
      secondaryMuscles: sanitizeSecondaryMuscles(ex.secondaryMuscles),
      ...(equipmentType ? { equipmentType } : {}),
      ...(movementPattern ? { movementPattern } : {}),
      ...(isPairedDumbbell ? { isPairedDumbbell } : {}),
      updatedAt: now,
    };
    learnedCount++;
  }

  if (learnedCount > 0) {
    saveMap(evictMapIfNeeded(map), repository);
    Sentry.addBreadcrumb({
      category: "muscle-map",
      message: `Learned ${learnedCount} mappings, skipped ${skippedCount}, total: ${Object.keys(map).length}`,
      level: "info",
      data: {
        learnedCount,
        skippedCount,
        totalEntries: Object.keys(map).length,
      },
    });
  }
}

/**
 * Get the learned ExerciseMetadata map, formatted for use as
 * the `overrideMap` parameter in `calculateTrainingInsights()`.
 */
export function getLearnedMuscleMap(
  repository: ExerciseMuscleMapRepository,
): Record<string, ExerciseMetadata> {
  const stored = loadMap(repository);
  const result: Record<string, ExerciseMetadata> = {};

  for (const [key, entry] of Object.entries(stored)) {
    if (entry?.primaryMuscle && isValidMuscleGroup(entry.primaryMuscle)) {
      result[key] = {
        primaryMuscle: entry.primaryMuscle,
        secondaryMuscles: entry.secondaryMuscles ?? [],
        ...(entry.equipmentType ? { equipmentType: entry.equipmentType } : {}),
        ...(entry.movementPattern ? { movementPattern: entry.movementPattern } : {}),
        ...(entry.equipmentType === "dumbbell" && entry.isPairedDumbbell === true
          ? { isPairedDumbbell: true }
          : {}),
      };
    }
  }

  return result;
}

/** Get the number of entries in the learned map (for diagnostics). */
export function getLearnedMapSize(repository: ExerciseMuscleMapRepository): number {
  return Object.keys(loadMap(repository)).length;
}

/** Clear the entire learned map (for testing or reset). */
export function clearLearnedMap(repository: ExerciseMuscleMapRepository): void {
  repository.clear();
}

/** Apply the results of an AI exercise classification run (`confidence >= 0.8`). */
export function applyAiCleanupResults(
  classifications: Array<{
    exerciseName: string;
    primaryMuscle: string;
    secondaryMuscles?: Array<{ muscleGroup: string; contribution?: number }>;
    equipmentType?: string;
    movementPattern?: string;
    isPairedDumbbell?: boolean;
    confidence: number;
  }>,
  repository: ExerciseMuscleMapRepository,
): void {
  const map = loadMap(repository);
  const now = Date.now();
  let classifiedCount = 0;

  for (const item of classifications) {
    if (item.confidence < MIN_CLASSIFICATION_CONFIDENCE) continue;
    if (!item.exerciseName) continue;
    if (!isValidMuscleGroup(item.primaryMuscle)) continue;

    const key = normalizeExerciseName(item.exerciseName);
    if (!key) continue;

    if (getMuscleActivation(item.exerciseName)) continue;

    const equipmentType = isEquipmentStation(item.equipmentType) ? item.equipmentType : undefined;
    const movementPattern = isExerciseMovementPattern(item.movementPattern)
      ? item.movementPattern
      : undefined;
    const isPairedDumbbell =
      equipmentType === "dumbbell" && item.isPairedDumbbell === true ? true : undefined;

    map[key] = {
      primaryMuscle: item.primaryMuscle,
      secondaryMuscles: sanitizeSecondaryMuscles(item.secondaryMuscles),
      ...(equipmentType ? { equipmentType } : {}),
      ...(movementPattern ? { movementPattern } : {}),
      ...(isPairedDumbbell ? { isPairedDumbbell } : {}),
      updatedAt: now,
    };
    classifiedCount++;
  }

  if (classifiedCount > 0) {
    saveMap(evictMapIfNeeded(map), repository);
    Sentry.addBreadcrumb({
      category: "muscle-map",
      message: `AI cleanup applied ${classifiedCount} classifications`,
      level: "info",
    });
  }
}

export type { ExerciseMetadata, MuscleActivation };
