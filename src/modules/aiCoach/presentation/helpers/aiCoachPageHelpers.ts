import {
  exerciseNameKey,
  formatDurationMinutes,
  formatDurationSeconds,
  type MusclePriority,
} from "@/modules/sharedKernel/domain";
import { t } from "@/shared/presentation/i18n";
import { formatNextUtcMidnightLocalTime } from "@/shared/presentation/i18n/formatters";
import {
  type CoachingAdvice,
  type CoachingAdviceError,
  type CoachingMessage,
  type CoachWorkoutContext,
  extractUserQuestion,
  isDuration,
  isWorkoutSupersededByPlanAdoption,
  matchesCoachWorkoutContext,
  type PlannedSession,
  parseFirstRep,
  sanitizeSuggestedFollowUps,
  splitReps,
  type TrainingPlan,
  upcastLegacyExercise,
} from "../../domain";

export {
  extractUserQuestion,
  formatDurationMinutes,
  formatDurationSeconds,
  isDuration,
  parseFirstRep,
  splitReps,
};

// ---------------------------------------------------------------------------
// View-model types
// ---------------------------------------------------------------------------

export interface DisplayExercise {
  exerciseName: string;
  targetSets: number;
  targetReps?: string;
  targetDurationSeconds?: number;
  targetDistanceMeters?: number;
  targetWeight?: string;
  targetRpe?: number;
  restSeconds?: number;
  notes?: string;
  supersetId?: string;
}

export interface DisplayWorkoutGroup {
  id: string;
  isSuperset: boolean;
  exercises: DisplayExercise[];
}

// ---------------------------------------------------------------------------
// AI response parsing
// ---------------------------------------------------------------------------

/** Tries to parse raw AI message content as structured CoachingAdvice. Returns null on failure. */
export function tryParseCoachingAdvice(content: string): CoachingAdvice | null {
  try {
    const parsed = JSON.parse(content);
    if (parsed && typeof parsed.coachMessage === "string") {
      const advice = parsed as CoachingAdvice;
      if (Array.isArray(advice.recommendedWorkout)) {
        // TODO(TechDebt): Remove `upcastLegacyExercise` once all legacy AI messages have
        // been cycled out of history (typically ~14 days) and we are confident the AI won't hallucinate.
        advice.recommendedWorkout = advice.recommendedWorkout.map((ex) => upcastLegacyExercise(ex));
      }
      if (advice.suggestedFollowUps !== undefined) {
        advice.suggestedFollowUps = sanitizeSuggestedFollowUps(advice.suggestedFollowUps);
      }
      return advice;
    }
    return null;
  } catch {
    return null;
  }
}

export function getAiErrorDescription(error: CoachingAdviceError | string): string {
  if (error === "rate-limit-exceeded") {
    return t("coach.rateLimitDesc", { time: formatNextUtcMidnightLocalTime() });
  }
  if (error === "unauthorized") {
    return t("auth.sessionExpiredDesc");
  }
  return t("coach.genericErrorDesc");
}

/**
 * Extracts today's latest valid coach-prescribed workout and creation metadata,
 * matching the current TrainingDay and workoutContext while skipping deload-stale cards.
 */
export function resolveTodaysCoachWorkoutWithMeta(options: {
  messages: readonly CoachingMessage[];
  trainingDay: string;
  planCreatedAt?: string;
  activeSessionId?: string | "off_plan";
  isTimestampStale?: (timestamp: string) => boolean;
}):
  | { workout: DisplayExercise[]; timestamp: string; workoutContext?: CoachWorkoutContext }
  | undefined {
  const { messages, trainingDay, planCreatedAt, activeSessionId, isTimestampStale } = options;

  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg?.role !== "coach") continue;
    if (isTimestampStale?.(msg.timestamp)) continue;
    if (isWorkoutSupersededByPlanAdoption(messages, i)) continue;
    if (
      !matchesCoachWorkoutContext(msg.workoutContext, {
        trainingDay,
        planCreatedAt,
        sessionId: activeSessionId,
      })
    ) {
      continue;
    }

    const workout = tryParseCoachingAdvice(msg.content)?.recommendedWorkout as
      | DisplayExercise[]
      | undefined;
    if (!Array.isArray(workout)) continue;

    return {
      workout,
      timestamp: msg.timestamp,
      ...(msg.workoutContext ? { workoutContext: msg.workoutContext } : {}),
    };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Workout grouping
// ---------------------------------------------------------------------------

/** Groups a flat workout exercise list into superset groups and standalone exercises. */
export function groupWorkout(workout: DisplayExercise[] | undefined): DisplayWorkoutGroup[] | null {
  if (!workout || workout.length === 0) return null;

  const groups: DisplayWorkoutGroup[] = [];
  const standaloneCounts = new Map<string, number>();

  workout.forEach((ex) => {
    const supersetId = ex.supersetId?.trim();
    if (supersetId) {
      const existing = groups.find((g) => g.isSuperset && g.id === supersetId);
      if (existing) {
        existing.exercises.push(ex);
      } else {
        groups.push({ id: supersetId, isSuperset: true, exercises: [ex] });
      }
    } else {
      const normalized = exerciseNameKey(ex.exerciseName);
      const occurrence = standaloneCounts.get(normalized) ?? 0;
      standaloneCounts.set(normalized, occurrence + 1);
      groups.push({
        id: `exercise:${normalized}:${occurrence}`,
        isSuperset: false,
        exercises: [ex],
      });
    }
  });
  return groups;
}

// ---------------------------------------------------------------------------
// Weight string parsing
// ---------------------------------------------------------------------------

/** Extracts numeric weight in kg from strings like "80kg", "80.5 kg", "80,5kg". */
export function parseWeight(targetWeight?: string): number | undefined {
  if (!targetWeight) return undefined;
  const match = targetWeight.match(/(\d+(?:[.,]\d+)?)\s*kg/i);
  return match?.[1] ? parseFloat(match[1].replace(",", ".")) : undefined;
}

const BODYWEIGHT_EXACT_RE = /^(?:bodyweight|bw|körpergewicht|eigengewicht|eigengew\.?)$/;
const BODYWEIGHT_PLUS_RE =
  /^(?:bodyweight|bw|körpergewicht|eigengewicht|eigengew\.?)\s*\+\s*(\d+[.,]?\d*)\s*(.*)$/;

/** Splits a weight string like "80.5kg" into `{ value: "80.5", unit: "kg" }`. Also handles English/German bodyweight terms. */
export function splitWeight(weightStr?: string): { value: string; unit: string } {
  if (!weightStr) return { value: "", unit: "" };

  const lower = weightStr.toLowerCase().trim();

  if (BODYWEIGHT_EXACT_RE.test(lower)) {
    return { value: "BW", unit: "" };
  }

  const bwPlusMatch = lower.match(BODYWEIGHT_PLUS_RE);
  if (bwPlusMatch) {
    return { value: `BW + ${bwPlusMatch[1]}`, unit: bwPlusMatch[2] || "kg" };
  }

  const match = weightStr.match(/^(\d+[.,]?\d*)\s*(.*)$/);
  if (match) {
    return { value: match[1], unit: match[2] || "kg" };
  }
  return { value: weightStr, unit: "" };
}

// ---------------------------------------------------------------------------
// Markdown rendering
// ---------------------------------------------------------------------------

export { renderMarkdown } from "@/shared/presentation/lib/markdown";

// ---------------------------------------------------------------------------
// Exercise card helpers
// ---------------------------------------------------------------------------

/** Returns the Tailwind classes for an exercise card title depending on completion state. */
export function titleClass(isCompleted: boolean): string[] {
  return [
    isCompleted
      ? "text-sm font-semibold text-muted-foreground truncate"
      : "text-base font-bold tracking-tight break-words leading-tight",
  ];
}

/** Returns an array of the given length to drive a segmented progress bar. */
export function setSegments(targetSets: number): unknown[] {
  return Array.from({ length: Math.max(1, targetSets) });
}

/**
 * Returns whether a session card should show a separate "Week X" badge,
 * avoiding duplicate labels like "Woche 1 - Einheit 1: Push Fokus" + "WEEK 1".
 */
export function shouldShowWeekBadge(sessionLabel?: string | null): boolean {
  if (!sessionLabel) return true;
  return !/\b(?:week|woche|w\d+)\b/i.test(sessionLabel);
}

/** Maps a muscle priority level to its canonical `UiBadge` variant. */
export function priorityBadgeVariant(priority: MusclePriority): "info" | "warning" | "surface" {
  if (priority === "focus") return "info";
  if (priority === "maintain") return "warning";
  return "surface";
}

/** Formats a min–max estimated session duration range (e.g. `"42"` or `"40–45"`). */
export function formatDurationRangeLabel(minMinutes: number, maxMinutes: number): string {
  return minMinutes === maxMinutes ? `${minMinutes}` : `${minMinutes}–${maxMinutes}`;
}

/** Formats weekly planned sets for a muscle badge, showing effective sets when they differ from direct sets. */
export function formatPlannedMuscleSets(item: {
  directSets: number;
  effectiveSets: number;
}): string {
  if (item.effectiveSets !== item.directSets) {
    return t("plan.weeklyVolumeDirectEffective", {
      direct: item.directSets,
      effective: item.effectiveSets,
    });
  }
  return t("coach.proposal.weeklySets", { sets: item.directSets });
}

// ---------------------------------------------------------------------------
// Plan sharing / prescription formatting
// ---------------------------------------------------------------------------

/** Formats sets and target (distance, duration, reps, or set count) for display and sharing. */
export function formatExercisePrescription(
  ex: Pick<
    DisplayExercise,
    "targetSets" | "targetReps" | "targetDurationSeconds" | "targetDistanceMeters"
  >,
): string {
  if (ex.targetDistanceMeters != null) {
    return `${ex.targetSets} × ${ex.targetDistanceMeters} ${t("common.m")}`;
  }
  if (ex.targetDurationSeconds != null) {
    const d = formatDurationSeconds(ex.targetDurationSeconds);
    const unit = d.unit === "min" ? t("common.min") : t("common.s");
    return `${ex.targetSets} × ${d.value} ${unit}`;
  }
  const trimmedReps = ex.targetReps?.trim();
  if (trimmedReps) return `${ex.targetSets} × ${trimmedReps}`;
  return t("coach.card.setsCount", { count: ex.targetSets }, ex.targetSets);
}

function sanitizeShareText(value: string, stripMarker?: "*" | "_"): string {
  const withoutMarker = stripMarker ? value.replaceAll(stripMarker, "") : value;
  return withoutMarker.replace(/\s+/g, " ").trim();
}

function formatShareExerciseLine(ex: DisplayExercise): string {
  const prescription = formatExercisePrescription({
    ...ex,
    targetReps: ex.targetReps ? sanitizeShareText(ex.targetReps) : ex.targetReps,
  });
  const details = [prescription];
  const weight = ex.targetWeight ? sanitizeShareText(ex.targetWeight) : "";
  if (weight) {
    details.push(weight);
  }
  if (ex.targetRpe != null && Number.isFinite(ex.targetRpe) && ex.targetRpe > 0) {
    details.push(`${t("coach.card.rpe")} ${ex.targetRpe}`);
  }
  if (ex.restSeconds != null && Number.isFinite(ex.restSeconds) && ex.restSeconds > 0) {
    details.push(t("plan.shareRest", { seconds: ex.restSeconds }));
  }
  return `${sanitizeShareText(ex.exerciseName)} — ${details.join(" · ")}`;
}

function formatShareSessionHeading(session: PlannedSession): string {
  const label = sanitizeShareText(session.sessionLabel, "*");
  const weekLabel = t("plan.weekLabel", { week: session.weekNumber });

  if (!label) return `*${weekLabel}*`;
  return shouldShowWeekBadge(label) ? `*${label} · ${weekLabel}*` : `*${label}*`;
}

function formatShareWorkoutGroup(group: DisplayWorkoutGroup): string[] {
  if (group.isSuperset && group.exercises.length > 1) {
    return [
      `- *${t("coach.card.superset")}*`,
      ...group.exercises.map((ex) => `  - ${formatShareExerciseLine(ex)}`),
    ];
  }
  return group.exercises.map((ex) => `- ${formatShareExerciseLine(ex)}`);
}

function formatShareSessionBlock(session: PlannedSession): string {
  const heading = formatShareSessionHeading(session);
  const focus = session.focusDescription ? sanitizeShareText(session.focusDescription, "_") : "";
  const headerBlock = focus ? `${heading}  \n_${focus}_` : heading;

  const exerciseLines = (groupWorkout(session.exercises) ?? []).flatMap(formatShareWorkoutGroup);
  if (exerciseLines.length === 0) return headerBlock;

  return `${headerBlock}\n\n${exerciseLines.join("\n")}`;
}

/** Formats a TrainingPlan into messenger-ready plain text with bold/italic markdown markers. */
export function formatTrainingPlanForShare(
  plan: Pick<TrainingPlan, "cycleWeeks" | "sessions">,
): string {
  const header = `*${t("plan.shareTitle")} (${t("plan.cycleWeeks", { count: plan.cycleWeeks }, plan.cycleWeeks)})*`;
  const sessionBlocks = plan.sessions.map(formatShareSessionBlock);
  return [header, ...sessionBlocks].join("\n\n");
}
