import {
  exerciseNameKey,
  formatDurationMinutes,
  formatDurationSeconds,
  isoDateString,
} from "@/modules/sharedKernel/domain";
import { t } from "@/shared/presentation/i18n";
import { formatNextUtcMidnightLocalTime } from "@/shared/presentation/i18n/formatters";
import {
  type CoachingAdvice,
  type CoachingAdviceError,
  type CoachingMessage,
  extractUserQuestion,
  isDuration,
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

function isStaleAutomatedWorkout(
  workout: DisplayExercise[],
  prevMsg: CoachingMessage | undefined,
  plan: TrainingPlan | null | undefined,
  completedSessions: ReadonlySet<string>,
  targetSession: PlannedSession | undefined,
): boolean {
  const isAutomated = prevMsg?.role === "user" && extractUserQuestion(prevMsg.content) === null;
  if (!isAutomated || !plan) return false;
  return plan.isWorkoutFromCompletedSession(workout, completedSessions, targetSession);
}

interface TodayCoachWorkoutEntry {
  msg: CoachingMessage;
  prevMsg?: CoachingMessage;
  workout: DisplayExercise[];
  isStale: boolean;
}

function isTimestampInWindows(
  timestamp: string,
  windows?: readonly { start: Date; end: Date }[],
): boolean {
  if (!windows || windows.length === 0) return false;
  const tsMs = Date.parse(timestamp);
  if (!Number.isFinite(tsMs)) return false;
  return windows.some((w) => tsMs >= w.start.getTime() && tsMs <= w.end.getTime());
}

function* iterateTodayCoachWorkouts(options: {
  messages: readonly CoachingMessage[];
  todayIso: string;
  plan?: TrainingPlan | null;
  completedSessions: ReadonlySet<string>;
  targetSession?: PlannedSession;
  ignoredWindows?: readonly { start: Date; end: Date }[];
}): Generator<TodayCoachWorkoutEntry> {
  const { messages, todayIso, plan, completedSessions, targetSession, ignoredWindows } = options;

  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg?.role !== "coach") continue;
    if (isoDateString(new Date(msg.timestamp)) !== todayIso) break;
    if (isTimestampInWindows(msg.timestamp, ignoredWindows)) continue;

    const workout = tryParseCoachingAdvice(msg.content)?.recommendedWorkout as
      | DisplayExercise[]
      | undefined;
    if (!Array.isArray(workout)) continue;

    const prevMsg = messages[i - 1];
    const isStale = isStaleAutomatedWorkout(
      workout,
      prevMsg,
      plan,
      completedSessions,
      targetSession,
    );
    yield { msg, prevMsg, workout, isStale };
  }
}

/**
 * Returns the IDs of any automated user/coach message pairs from today whose prescribed
 * workout belongs to an already-completed session rather than the current target session.
 */
export function findStaleTodayMessageIds(options: {
  messages: readonly CoachingMessage[];
  todayIso: string;
  plan?: TrainingPlan | null;
  completedSessions: ReadonlySet<string>;
  targetSession?: PlannedSession;
}): string[] {
  const staleIds: string[] = [];

  for (const { msg, prevMsg, isStale } of iterateTodayCoachWorkouts(options)) {
    if (isStale) {
      staleIds.push(msg.id);
      if (prevMsg?.role === "user") {
        staleIds.push(prevMsg.id);
      }
    }
  }

  return staleIds;
}

/**
 * Extracts today's latest valid coach-prescribed workout and creation timestamp,
 * skipping stale completed sessions and any messages created inside closed deload windows.
 */
export function resolveTodaysCoachWorkoutWithMeta(options: {
  messages: readonly CoachingMessage[];
  todayIso: string;
  plan?: TrainingPlan | null;
  completedSessions: ReadonlySet<string>;
  targetSession?: PlannedSession;
  ignoredWindows?: readonly { start: Date; end: Date }[];
}): { workout: DisplayExercise[]; timestamp: string } | undefined {
  for (const { msg, workout, isStale } of iterateTodayCoachWorkouts(options)) {
    if (!isStale) {
      return { workout, timestamp: msg.timestamp };
    }
  }
  return undefined;
}

/**
 * Extracts today's latest valid coach-prescribed workout from the message history,
 * skipping automated responses that prescribed an already-completed session.
 */
export function resolveTodaysCoachWorkout(options: {
  messages: readonly CoachingMessage[];
  todayIso: string;
  plan?: TrainingPlan | null;
  completedSessions: ReadonlySet<string>;
  targetSession?: PlannedSession;
  ignoredWindows?: readonly { start: Date; end: Date }[];
}): DisplayExercise[] | undefined {
  return resolveTodaysCoachWorkoutWithMeta(options)?.workout;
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
 * Returns supersetId if there are 2 or more exercises sharing this id in the list,
 * preventing lonely/orphan single-exercise superset lines.
 */
export function getValidSupersetId(
  exercise: { supersetId?: string } | undefined,
  allExercises: Array<{ supersetId?: string }>,
): string | undefined {
  const supersetId = exercise?.supersetId?.trim();
  if (!supersetId) return undefined;
  const count = allExercises.filter((e) => e.supersetId?.trim() === supersetId).length;
  return count > 1 ? supersetId : undefined;
}

/**
 * Returns whether a session card should show a separate "Week X" badge,
 * avoiding duplicate labels like "Woche 1 - Einheit 1: Push Fokus" + "WEEK 1".
 */
export function shouldShowWeekBadge(sessionLabel?: string | null): boolean {
  if (!sessionLabel) return true;
  return !/\b(?:week|woche|w\d+)\b/i.test(sessionLabel);
}

/**
 * Returns the CSS position classes for the superset indicator vertical line.
 */
export function supersetConnectorClass(
  index: number,
  exercises: Array<{ supersetId?: string }>,
): string {
  const current = getValidSupersetId(exercises[index], exercises);
  if (!current) return "";
  const prev = getValidSupersetId(exercises[index - 1], exercises);
  const next = getValidSupersetId(exercises[index + 1], exercises);

  if (prev !== current && next === current) {
    return "top-2 bottom-0 rounded-t-full";
  }
  if (prev === current && next !== current) {
    return "top-0 bottom-2 rounded-b-full";
  }
  return "top-0 bottom-0";
}

/**
 * Returns whether the superset badge should be displayed on this exercise (first exercise of the pair/group).
 */
export function isSupersetStart(index: number, exercises: Array<{ supersetId?: string }>): boolean {
  const current = getValidSupersetId(exercises[index], exercises);
  if (!current) return false;
  const prev = getValidSupersetId(exercises[index - 1], exercises);
  return prev !== current;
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
