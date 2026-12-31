import {
  type EquipmentStation,
  type ExerciseMovementPattern,
  exerciseNameKey,
  formatDurationMinutes,
  formatDurationSeconds,
  type LoadType,
  type MusclePriority,
  type TargetMetric,
} from "@/modules/sharedKernel/domain";
import { t } from "@/shared/presentation/i18n";
import { formatNextUtcMidnightLocalTime } from "@/shared/presentation/i18n/formatters";
import {
  type CoachingAdvice,
  type CoachingAdviceError,
  type CoachingMessage,
  type CoachWorkoutContext,
  extractUserQuestion,
  isWorkoutSupersededByPlanAdoption,
  matchesCoachWorkoutContext,
  type PlannedSession,
  sanitizeSuggestedFollowUps,
  type TrainingPlan,
} from "../../domain";

export { extractUserQuestion, formatDurationMinutes, formatDurationSeconds };

// ---------------------------------------------------------------------------
// View-model types
// ---------------------------------------------------------------------------

export interface DisplayExercise {
  exerciseName: string;
  targetSets: number;
  targetMetric?: TargetMetric;
  targetRepsMin?: number;
  targetRepsMax?: number;
  targetDurationSeconds?: number;
  targetDistanceMeters?: number;
  loadType?: LoadType;
  targetWeightKg?: number;
  targetRpe?: number;
  restSeconds?: number;
  notes?: string;
  supersetId?: string;
  equipmentType?: EquipmentStation;
  movementPattern?: ExerciseMovementPattern;
  isPairedDumbbell?: boolean;
  isUnilateral?: boolean;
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
// Structured load formatting seam (zero weight-string regexes)
// ---------------------------------------------------------------------------

export interface FormattedExerciseLoad {
  value: string;
  unit: string;
  full: string;
  isPureBodyweight: boolean;
  isWeightedBodyweight: boolean;
  perHandLabel?: string;
}

/**
 * Formats a structured `{ loadType, targetWeightKg, isPairedDumbbell }` prescription
 * into localized display tokens for cards, plan rows, and share exports.
 */
export function formatExerciseLoad(
  ex: Pick<DisplayExercise, "loadType" | "targetWeightKg" | "isPairedDumbbell">,
): FormattedExerciseLoad | null {
  if (ex.loadType === "none") return null;
  if (ex.loadType === "bodyweight") {
    const bw = t("common.bw");
    return {
      value: bw,
      unit: "",
      full: bw,
      isPureBodyweight: true,
      isWeightedBodyweight: false,
    };
  }

  const hasKg =
    typeof ex.targetWeightKg === "number" &&
    Number.isFinite(ex.targetWeightKg) &&
    ex.targetWeightKg > 0;
  const kgUnit = t("common.kg");

  if (ex.loadType === "weighted_bodyweight") {
    const bw = t("common.bw");
    if (!hasKg || ex.targetWeightKg == null) {
      return {
        value: bw,
        unit: "",
        full: bw,
        isPureBodyweight: true,
        isWeightedBodyweight: false,
      };
    }
    return {
      value: `${bw} + ${ex.targetWeightKg}`,
      unit: kgUnit,
      full: `${bw} + ${ex.targetWeightKg} ${kgUnit}`,
      isPureBodyweight: false,
      isWeightedBodyweight: true,
    };
  }

  if (!hasKg || ex.targetWeightKg == null) return null;
  const perHandLabel =
    ex.isPairedDumbbell === true
      ? `(2 × ${Math.round((ex.targetWeightKg / 2) * 100) / 100} ${kgUnit})`
      : undefined;

  return {
    value: `${ex.targetWeightKg}`,
    unit: kgUnit,
    full: `${ex.targetWeightKg} ${kgUnit}`,
    isPureBodyweight: false,
    isWeightedBodyweight: false,
    ...(perHandLabel ? { perHandLabel } : {}),
  };
}

// ---------------------------------------------------------------------------
// Structured target-metric formatting seam (zero target-string regexes)
// ---------------------------------------------------------------------------

export interface FormattedExerciseTarget {
  kind: TargetMetric;
  label: string;
  value: string;
  unit: string;
  perSideSuffix?: string;
  /** Compact combined representation for list rows and share exports (e.g. "8–12 / side", "45 s / side", "40 m"). */
  display: string;
}

/**
 * Formats a structured `TargetMetric` exercise prescription into localized display tokens
 * for workout cards, plan rows, proposal previews, and plan sharing.
 * Appends a localized per-side cue (`/ side` / `/ Seite`) when `isUnilateral === true`
 * on `reps` or `duration` targets (never on `distance`).
 */
export function formatExerciseTarget(
  ex: Pick<
    DisplayExercise,
    | "targetMetric"
    | "targetRepsMin"
    | "targetRepsMax"
    | "targetDurationSeconds"
    | "targetDistanceMeters"
    | "isUnilateral"
  >,
): FormattedExerciseTarget | null {
  const isDistance =
    ex.targetMetric === "distance" || (ex.targetMetric == null && ex.targetDistanceMeters != null);
  if (
    isDistance &&
    typeof ex.targetDistanceMeters === "number" &&
    Number.isFinite(ex.targetDistanceMeters) &&
    ex.targetDistanceMeters > 0
  ) {
    const unit = t("common.m");
    const value = `${Math.round(ex.targetDistanceMeters)}`;
    return {
      kind: "distance",
      label: t("coach.card.setsDistance"),
      value,
      unit,
      display: `${value} ${unit}`,
    };
  }

  const isDurationMetric =
    ex.targetMetric === "duration" || (ex.targetMetric == null && ex.targetDurationSeconds != null);
  if (
    isDurationMetric &&
    typeof ex.targetDurationSeconds === "number" &&
    Number.isFinite(ex.targetDurationSeconds) &&
    ex.targetDurationSeconds > 0
  ) {
    const d = formatDurationSeconds(ex.targetDurationSeconds);
    const unit = d.unit === "min" ? t("common.min") : t("common.s");
    const perSideSuffix = ex.isUnilateral === true ? t("common.perSide") : undefined;
    const display = perSideSuffix ? `${d.value} ${unit} ${perSideSuffix}` : `${d.value} ${unit}`;
    return {
      kind: "duration",
      label: t("coach.card.setsTime"),
      value: d.value,
      unit,
      ...(perSideSuffix ? { perSideSuffix } : {}),
      display,
    };
  }

  const rawMin =
    typeof ex.targetRepsMin === "number" &&
    Number.isFinite(ex.targetRepsMin) &&
    ex.targetRepsMin > 0
      ? Math.round(ex.targetRepsMin)
      : undefined;
  const rawMax =
    typeof ex.targetRepsMax === "number" &&
    Number.isFinite(ex.targetRepsMax) &&
    ex.targetRepsMax > 0
      ? Math.round(ex.targetRepsMax)
      : undefined;
  const a = rawMin ?? rawMax;
  const b = rawMax ?? rawMin;
  if (a !== undefined && b !== undefined) {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const value = lo === hi ? `${lo}` : `${lo}–${hi}`;
    const perSideSuffix = ex.isUnilateral === true ? t("common.perSide") : undefined;
    const display = perSideSuffix ? `${value} ${perSideSuffix}` : value;
    return {
      kind: "reps",
      label: t("coach.card.setsReps"),
      value,
      unit: "",
      ...(perSideSuffix ? { perSideSuffix } : {}),
      display,
    };
  }

  return null;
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
    | "targetSets"
    | "targetMetric"
    | "targetRepsMin"
    | "targetRepsMax"
    | "targetDurationSeconds"
    | "targetDistanceMeters"
    | "isUnilateral"
  >,
): string {
  const target = formatExerciseTarget(ex);
  if (target) return `${ex.targetSets} × ${target.display}`;
  return t("coach.card.setsCount", { count: ex.targetSets }, ex.targetSets);
}

function sanitizeShareText(value: string, stripMarker?: "*" | "_"): string {
  const withoutMarker = stripMarker ? value.replaceAll(stripMarker, "") : value;
  return withoutMarker.replace(/\s+/g, " ").trim();
}

function formatShareExerciseLine(ex: DisplayExercise): string {
  const prescription = formatExercisePrescription(ex);
  const details = [prescription];
  const load = formatExerciseLoad(ex);
  if (load) {
    details.push(load.full);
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
  return `*${label} · ${weekLabel}*`;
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
