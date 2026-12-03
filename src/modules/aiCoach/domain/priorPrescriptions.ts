import { exerciseNameKey } from "@/modules/sharedKernel/domain";
import type {
  DeloadExcludeRange,
  PriorPrescriptionTarget,
} from "@/modules/trainingInsights/domain";
import type { TrainingPlan } from "./trainingPlan";
import type { CoachingMessage } from "./types";

const EXACT_BODYWEIGHT_RE = /^(?:bodyweight|bw|körpergewicht|eigengewicht|eigengew\.?)$/i;
const WEIGHTED_BODYWEIGHT_RE =
  /^(?:bodyweight|bw|körpergewicht|eigengewicht|eigengew\.?)\s*\+\s*(\d+(?:[.,]\d+)?)/i;
const PAIR_WEIGHT_RE = /^2\s*[×x*]\s*(\d+(?:[.,]\d+)?)/i;
const RANGE_WEIGHT_RE = /(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)/;
const NUMERIC_WEIGHT_RE = /(\d+(?:[.,]\d+)?)/;

function parseTargetWeightKg(targetWeight?: string): number | undefined {
  if (!targetWeight) return undefined;
  const trimmed = targetWeight.trim();
  if (!trimmed || EXACT_BODYWEIGHT_RE.test(trimmed)) return undefined;

  const bwPlusMatch = trimmed.match(WEIGHTED_BODYWEIGHT_RE);
  if (bwPlusMatch?.[1]) {
    const addedKg = Number.parseFloat(bwPlusMatch[1].replace(",", "."));
    return Number.isFinite(addedKg) && addedKg > 0 ? addedKg : undefined;
  }

  const pairMatch = trimmed.match(PAIR_WEIGHT_RE);
  if (pairMatch?.[1]) {
    const perHand = Number.parseFloat(pairMatch[1].replace(",", "."));
    return Number.isFinite(perHand) && perHand > 0
      ? Math.round(perHand * 2 * 100) / 100
      : undefined;
  }

  const rangeMatch = trimmed.match(RANGE_WEIGHT_RE);
  if (rangeMatch?.[2]) {
    const upper = Number.parseFloat(rangeMatch[2].replace(",", "."));
    return Number.isFinite(upper) && upper > 0 ? upper : undefined;
  }

  const match = trimmed.match(NUMERIC_WEIGHT_RE);
  if (!match?.[1]) return undefined;
  const parsed = Number.parseFloat(match[1].replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

interface RawPriorExercise {
  exerciseName?: unknown;
  targetReps?: unknown;
  targetWeight?: unknown;
  targetRpe?: unknown;
}

function toPriorTarget(ex: RawPriorExercise): PriorPrescriptionTarget | null {
  if (typeof ex.exerciseName !== "string" || !ex.exerciseName.trim()) return null;
  const targetReps =
    typeof ex.targetReps === "string" && ex.targetReps.trim() ? ex.targetReps.trim() : undefined;
  const targetWeightKg =
    typeof ex.targetWeight === "string" ? parseTargetWeightKg(ex.targetWeight) : undefined;
  const targetRpe =
    typeof ex.targetRpe === "number" && Number.isFinite(ex.targetRpe) ? ex.targetRpe : undefined;

  return {
    ...(targetReps ? { targetReps } : {}),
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
