import { exerciseNameKey, isLoadType } from "@/modules/sharedKernel/domain";
import type {
  DeloadExcludeRange,
  PriorPrescriptionTarget,
} from "@/modules/trainingInsights/domain";
import type { TrainingPlan } from "./trainingPlan";
import type { CoachingMessage } from "./types";

interface RawPriorExercise {
  exerciseName?: unknown;
  targetMetric?: unknown;
  targetRepsMin?: unknown;
  targetRepsMax?: unknown;
  loadType?: unknown;
  targetWeightKg?: unknown;
  targetRpe?: unknown;
}

function resolveNumericPriorWeightKg(ex: RawPriorExercise): number | undefined {
  if (
    typeof ex.targetWeightKg !== "number" ||
    !Number.isFinite(ex.targetWeightKg) ||
    ex.targetWeightKg <= 0
  ) {
    return undefined;
  }
  if (isLoadType(ex.loadType) && (ex.loadType === "bodyweight" || ex.loadType === "none")) {
    return undefined;
  }
  return ex.targetWeightKg;
}

function resolveNumericPriorRepBounds(
  ex: RawPriorExercise,
): { targetRepsMin: number; targetRepsMax: number } | undefined {
  if (ex.targetMetric === "duration" || ex.targetMetric === "distance") {
    return undefined;
  }
  const rawMin =
    typeof ex.targetRepsMin === "number" &&
    Number.isFinite(ex.targetRepsMin) &&
    ex.targetRepsMin >= 1 &&
    ex.targetRepsMin <= 100
      ? Math.round(ex.targetRepsMin)
      : undefined;
  const rawMax =
    typeof ex.targetRepsMax === "number" &&
    Number.isFinite(ex.targetRepsMax) &&
    ex.targetRepsMax >= 1 &&
    ex.targetRepsMax <= 100
      ? Math.round(ex.targetRepsMax)
      : undefined;
  const a = rawMin ?? rawMax;
  const b = rawMax ?? rawMin;
  if (a === undefined || b === undefined) return undefined;
  return { targetRepsMin: Math.min(a, b), targetRepsMax: Math.max(a, b) };
}

function toPriorTarget(ex: RawPriorExercise): PriorPrescriptionTarget | null {
  if (typeof ex.exerciseName !== "string" || !ex.exerciseName.trim()) return null;
  const repBounds = resolveNumericPriorRepBounds(ex);
  const targetWeightKg = resolveNumericPriorWeightKg(ex);
  const targetRpe =
    typeof ex.targetRpe === "number" && Number.isFinite(ex.targetRpe) ? ex.targetRpe : undefined;

  return {
    ...(repBounds ?? {}),
    ...(targetWeightKg != null ? { targetWeightKg } : {}),
    ...(targetRpe != null ? { targetRpe } : {}),
  };
}

function parseRecommendedWorkout(content: string): RawPriorExercise[] {
  try {
    const parsed = JSON.parse(content) as { recommendedWorkout?: unknown };
    if (!Array.isArray(parsed?.recommendedWorkout)) return [];
    return parsed.recommendedWorkout.filter(
      (item): item is RawPriorExercise => Boolean(item) && typeof item === "object",
    );
  } catch {
    return [];
  }
}

function isPrescriptionPriorToLog(
  sessionDate: string,
  beforeSessionId: string,
  msgTimestampMs: number,
  latestLogMs: number | undefined,
): boolean {
  if (latestLogMs === undefined) {
    return sessionDate < beforeSessionId;
  }
  if (Number.isFinite(msgTimestampMs)) {
    return msgTimestampMs <= latestLogMs;
  }
  return sessionDate < beforeSessionId;
}

function recordExerciseTargetIfMissing(
  result: Record<string, PriorPrescriptionTarget>,
  ex: RawPriorExercise,
  sessionContext?: {
    sessionDate: string;
    beforeSessionId: string;
    msgTimestampMs: number;
    latestLogTimestampMsByExercise?: Record<string, number>;
  },
): void {
  if (typeof ex.exerciseName !== "string") return;
  const key = exerciseNameKey(ex.exerciseName);
  if (!key || result[key]) return;
  if (sessionContext) {
    const latestLogMs = sessionContext.latestLogTimestampMsByExercise?.[key];
    if (
      !isPrescriptionPriorToLog(
        sessionContext.sessionDate,
        sessionContext.beforeSessionId,
        sessionContext.msgTimestampMs,
        latestLogMs,
      )
    ) {
      return;
    }
  }
  const target = toPriorTarget(ex);
  if (target) {
    result[key] = target;
  }
}

function isTimestampExcluded(
  msgTimestampMs: number,
  excludeRanges?: readonly DeloadExcludeRange[],
): boolean {
  if (!excludeRanges || excludeRanges.length === 0 || !Number.isFinite(msgTimestampMs))
    return false;
  return excludeRanges.some(
    (range) => msgTimestampMs >= range.start.getTime() && msgTimestampMs <= range.end.getTime(),
  );
}

function collectSessionPrescriptions(
  messages: readonly CoachingMessage[] | undefined,
  sessionDate: string,
  beforeSessionId: string,
  latestLogTimestampMsByExercise: Record<string, number> | undefined,
  result: Record<string, PriorPrescriptionTarget>,
  excludeRanges?: readonly DeloadExcludeRange[],
): void {
  if (!Array.isArray(messages)) return;
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg?.role !== "coach") continue;
    const msgTimestampMs = Date.parse(msg.timestamp);
    if (isTimestampExcluded(msgTimestampMs, excludeRanges)) continue;
    for (const ex of parseRecommendedWorkout(msg.content)) {
      recordExerciseTargetIfMissing(result, ex, {
        sessionDate,
        beforeSessionId,
        msgTimestampMs,
        latestLogTimestampMsByExercise,
      });
    }
  }
}

/**
 * Extracts the most recent prescribed workout target per canonical exercise key
 * from past coach chat sessions timestamped on or before the exercise's latest logged set
 * (or strictly before `beforeSessionId` when no log timestamp map is provided),
 * skipping prescriptions written inside deload exclusion windows,
 * and falling back to `activePlan` targets when no matching chat prescription exists.
 */
export function extractPriorPrescriptions(
  sessionsByDate: Record<string, CoachingMessage[]>,
  beforeSessionId: string,
  activePlan?: TrainingPlan | null,
  latestLogTimestampMsByExercise?: Record<string, number>,
  excludeRanges?: readonly DeloadExcludeRange[],
): Record<string, PriorPrescriptionTarget> {
  const result: Record<string, PriorPrescriptionTarget> = {};

  const candidateSessionIds = Object.keys(sessionsByDate)
    .filter((id) => !id.startsWith("plan-") && id <= beforeSessionId)
    .sort((a, b) => b.localeCompare(a));

  for (const sessionId of candidateSessionIds) {
    collectSessionPrescriptions(
      sessionsByDate[sessionId],
      sessionId,
      beforeSessionId,
      latestLogTimestampMsByExercise,
      result,
      excludeRanges,
    );
  }

  for (const session of activePlan?.sessions ?? []) {
    for (const ex of session.exercises) {
      recordExerciseTargetIfMissing(result, ex);
    }
  }

  return result;
}
