import * as Sentry from "@sentry/vue";
import { err, ok, Result } from "neverthrow";
import { z } from "zod";
import {
  type DailySessionSelection,
  type DeloadCompletionState,
  EQUIPMENT_STATIONS,
  EXERCISE_MOVEMENT_PATTERNS,
  SESSION_FOCUS_TYPES,
  type SessionCompletion,
  TrainingPlan,
} from "../domain";

const LEGACY_PLAN_STORAGE_KEY = "training-plan-v1";
const PLAN_STORAGE_KEY = "training-plan-v2";
const COMPLETED_SESSIONS_STORAGE_KEY = "training-plan-completed-v1";
const DELOAD_COMPLETED_STORAGE_KEY = "training-plan-deload-completed-v1";
const DAILY_SELECTION_STORAGE_KEY = "training-plan-daily-selection-v1";

const plannedExerciseSchema = z
  .object({
    exerciseName: z.string(),
    targetSets: z.number(),
    targetReps: z.string().optional(),
    targetDurationSeconds: z.number().optional(),
    targetDistanceMeters: z.number().optional(),
    targetWeight: z.string().optional(),
    targetRpe: z.number().optional(),
    restSeconds: z.number().optional(),
    notes: z.string().optional(),
    supersetId: z.string().optional(),
    isMetabolicProtocol: z.boolean().optional(),
    primaryMuscle: z.string().trim().min(1),
    secondaryMuscles: z
      .array(
        z.object({
          muscleGroup: z.string(),
          contribution: z.number().optional(),
        }),
      )
      .optional(),
    movementPattern: z.enum(EXERCISE_MOVEMENT_PATTERNS),
    equipmentType: z.enum(EQUIPMENT_STATIONS),
    isUnilateral: z.boolean().optional(),
    prescriptionMode: z.enum(["standard", "pain_modified", "user_override"]).optional(),
  })
  .passthrough();

const plannedSessionSchema = z.object({
  id: z.string().min(1).optional(),
  weekNumber: z.number().int().min(1),
  sessionLabel: z.string(),
  focusDescription: z.string(),
  sessionFocus: z.enum(SESSION_FOCUS_TYPES),
  exercises: z.array(plannedExerciseSchema),
});

const storedPlanSchema = z.object({
  createdAt: z.string(),
  cycleWeeks: z.number().int().min(1),
  sessions: z.array(plannedSessionSchema),
});

const sessionCompletionSchema = z.object({
  sessionId: z.string().min(1),
  completedTrainingDay: z.string().min(1),
  completedAt: z.string().min(1),
  source: z.enum(["auto", "manual"]),
});

const deloadCompletionStateSchema = z.object({
  deloadStartedAt: z.string(),
  planCreatedAt: z.string(),
  hasWrapped: z.boolean(),
  records: z.array(sessionCompletionSchema),
});

const dailySessionSelectionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("planned"),
    sessionId: z.string().min(1),
    trainingDay: z.string().min(1),
    planCreatedAt: z.string(),
    selectedAt: z.string().min(1),
  }),
  z.object({
    kind: z.literal("off_plan"),
    trainingDay: z.string().min(1),
    planCreatedAt: z.string(),
    selectedAt: z.string().min(1),
  }),
]);

const completedSessionsSchema = z.array(sessionCompletionSchema);

function parseJson(raw: string): Result<unknown, "storage-error"> {
  return Result.fromThrowable(
    () => JSON.parse(raw) as unknown,
    () => "storage-error" as const,
  )();
}

function readStorageItem(key: string): Result<string | null, "storage-error"> {
  return Result.fromThrowable(
    () => localStorage.getItem(key),
    () => "storage-error" as const,
  )();
}

function writeStorageItem(key: string, value: unknown): Result<void, "storage-error"> {
  return Result.fromThrowable(
    () => {
      localStorage.setItem(key, JSON.stringify(value));
    },
    () => "storage-error" as const,
  )().orTee(() => {
    Sentry.captureMessage(`Failed to persist ${key} to localStorage`, {
      level: "warning",
      tags: { scope: "ai-store", feature: "plan-storage-save", storageKey: key },
    });
  });
}

function removeStorageItem(key: string): Result<void, "storage-error"> {
  return Result.fromThrowable(
    () => {
      localStorage.removeItem(key);
    },
    () => "storage-error" as const,
  )();
}

function validateWithSchema<T>(schema: z.ZodType<T>, data: unknown): Result<T, "storage-error"> {
  const parsed = schema.safeParse(data);
  return parsed.success ? ok(parsed.data) : err("storage-error");
}

export class LocalStoragePlanRepository {
  loadPlan(): Result<TrainingPlan | null, "storage-error"> {
    return readStorageItem(PLAN_STORAGE_KEY).andThen((raw) => {
      // Clean cutover from pre-v2 legacy plans lacking structured enums: discard v1 + stale completions
      // so users generate a fresh audited v2 plan rather than running degraded fallbacks.
      const legacyRaw = readStorageItem(LEGACY_PLAN_STORAGE_KEY).unwrapOr(null);
      if (legacyRaw !== null) {
        removeStorageItem(LEGACY_PLAN_STORAGE_KEY);
        if (!raw) {
          removeStorageItem(COMPLETED_SESSIONS_STORAGE_KEY);
          removeStorageItem(DELOAD_COMPLETED_STORAGE_KEY);
          removeStorageItem(DAILY_SELECTION_STORAGE_KEY);
        }
      }

      if (!raw) return ok(null);
      return parseJson(raw)
        .andThen((data) => validateWithSchema(storedPlanSchema, data))
        .map((validated) => {
          if (!validated.createdAt) {
            removeStorageItem(PLAN_STORAGE_KEY);
            return null;
          }
          return TrainingPlan.reconstitute(validated);
        });
    });
  }

  savePlan(plan: TrainingPlan): Result<void, "storage-error"> {
    return writeStorageItem(PLAN_STORAGE_KEY, plan);
  }

  clearPlan(): Result<void, "storage-error"> {
    return removeStorageItem(PLAN_STORAGE_KEY);
  }

  loadCompletedSessions(): Result<SessionCompletion[], "storage-error"> {
    return readStorageItem(COMPLETED_SESSIONS_STORAGE_KEY).andThen((raw) => {
      if (!raw) return ok([]);
      return parseJson(raw).andThen((data) => validateWithSchema(completedSessionsSchema, data));
    });
  }

  saveCompletedSessions(records: readonly SessionCompletion[]): Result<void, "storage-error"> {
    return writeStorageItem(COMPLETED_SESSIONS_STORAGE_KEY, records);
  }

  clearCompletedSessions(): Result<void, "storage-error"> {
    return removeStorageItem(COMPLETED_SESSIONS_STORAGE_KEY);
  }

  loadDeloadCompletions(): Result<DeloadCompletionState | null, "storage-error"> {
    return readStorageItem(DELOAD_COMPLETED_STORAGE_KEY).andThen((raw) => {
      if (!raw) return ok(null);
      return parseJson(raw).andThen((data) =>
        validateWithSchema(deloadCompletionStateSchema, data),
      );
    });
  }

  saveDeloadCompletions(state: DeloadCompletionState): Result<void, "storage-error"> {
    return writeStorageItem(DELOAD_COMPLETED_STORAGE_KEY, state);
  }

  clearDeloadCompletions(): Result<void, "storage-error"> {
    return removeStorageItem(DELOAD_COMPLETED_STORAGE_KEY);
  }

  loadDailySelection(): Result<DailySessionSelection | null, "storage-error"> {
    return readStorageItem(DAILY_SELECTION_STORAGE_KEY).andThen((raw) => {
      if (!raw) return ok(null);
      return parseJson(raw).andThen((data) =>
        validateWithSchema(dailySessionSelectionSchema, data),
      );
    });
  }

  saveDailySelection(selection: DailySessionSelection): Result<void, "storage-error"> {
    return writeStorageItem(DAILY_SELECTION_STORAGE_KEY, selection);
  }

  clearDailySelection(): Result<void, "storage-error"> {
    return removeStorageItem(DAILY_SELECTION_STORAGE_KEY);
  }
}
