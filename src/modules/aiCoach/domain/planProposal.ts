import {
  collectValidSupersetIds,
  computePlannedWeeklyMuscleSets,
  estimateSessionDurationMinutes,
  type PlanMathActivationFallback,
  type PlanMathMuscleGroup,
  SESSION_FOCUS_TYPES,
  splitCanonicalMusclePriorities,
} from "@shared-edge/planMath";
import {
  isEquipmentStation,
  isExerciseMovementPattern,
  isLoadType,
  isTargetMetric,
  type MusclePriorities,
  type MusclePriority,
} from "@/modules/sharedKernel/domain";
import type { CoachingAdvice, CoachingMessage, DeloadProposal, PlannedSessionInput } from "./types";

const VALID_SESSION_FOCUS: ReadonlySet<string> = new Set(SESSION_FOCUS_TYPES);

export type PlanProposalStatus = "pending" | "applied" | "superseded";
export type DeloadProposalStatus = "pending" | "accepted" | "superseded";

export interface TrainingPlanSessionRow {
  id: string;
  weekNumber: number;
  sessionLabel: string;
  estimatedMinutes: number;
  exerciseCount: number;
  hasSupersets: boolean;
}

export interface TrainingPlanMuscleVolume {
  muscle: PlanMathMuscleGroup;
  directSets: number;
  effectiveSets: number;
  priority: MusclePriority;
}

export interface TrainingPlanSummary {
  cycleWeeks: number;
  sessionsPerWeek: number;
  minSessionMinutes: number;
  maxSessionMinutes: number;
  week1Sessions: TrainingPlanSessionRow[];
  weeklyVolumePreview: TrainingPlanMuscleVolume[];
  allWeeklyMuscles: TrainingPlanMuscleVolume[];
  totalWeeklyDirectSets: number;
}

function isStructuredTrainingPlan(
  plan: CoachingAdvice["trainingPlan"],
): plan is NonNullable<CoachingAdvice["trainingPlan"]> {
  if (
    !plan ||
    typeof plan.cycleWeeks !== "number" ||
    !Number.isFinite(plan.cycleWeeks) ||
    plan.cycleWeeks < 1 ||
    !Array.isArray(plan.sessions) ||
    plan.sessions.length === 0
  ) {
    return false;
  }
  return plan.sessions.every(
    (session) =>
      typeof session.weekNumber === "number" &&
      Number.isFinite(session.weekNumber) &&
      session.weekNumber >= 1 &&
      typeof session.sessionFocus === "string" &&
      VALID_SESSION_FOCUS.has(session.sessionFocus) &&
      Array.isArray(session.exercises) &&
      session.exercises.every(
        (ex) =>
          typeof ex.exerciseName === "string" &&
          ex.exerciseName.trim().length > 0 &&
          typeof ex.targetSets === "number" &&
          Number.isFinite(ex.targetSets) &&
          ex.targetSets >= 1 &&
          typeof ex.primaryMuscle === "string" &&
          ex.primaryMuscle.trim().length > 0 &&
          isExerciseMovementPattern(ex.movementPattern) &&
          isEquipmentStation(ex.equipmentType) &&
          isLoadType(ex.loadType) &&
          isTargetMetric(ex.targetMetric),
      ),
  );
}

/** Extracts a valid v2 structured `trainingPlan` from raw serialized coach message JSON, or null. */
export function extractTrainingPlanFromMessageContent(
  content: string,
): NonNullable<CoachingAdvice["trainingPlan"]> | null {
  try {
    const parsed = JSON.parse(content) as { trainingPlan?: CoachingAdvice["trainingPlan"] };
    if (parsed && typeof parsed === "object" && isStructuredTrainingPlan(parsed.trainingPlan)) {
      return parsed.trainingPlan;
    }
    return null;
  } catch {
    return null;
  }
}

function hasNewerCoachMessageMatching(
  message: CoachingMessage,
  allMessages: readonly CoachingMessage[],
  predicate: (candidate: CoachingMessage) => boolean,
): boolean {
  const messageIdx = allMessages.findIndex((m) => m.id === message.id);
  const messageMs = Date.parse(message.timestamp);

  for (let i = 0; i < allMessages.length; i++) {
    const candidate = allMessages[i];
    if (!candidate || candidate.id === message.id || candidate.role !== "coach") continue;

    const candidateMs = Date.parse(candidate.timestamp);
    const isNewer =
      messageIdx >= 0
        ? i > messageIdx ||
          (Number.isFinite(messageMs) && Number.isFinite(candidateMs) && candidateMs > messageMs)
        : Number.isFinite(messageMs) && Number.isFinite(candidateMs) && candidateMs > messageMs;

    if (isNewer && predicate(candidate)) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves the lifecycle state of a coach message's `PlanProposal`:
 * - `"applied"` when `planProposalAppliedAt` is persisted on the message
 * - `"superseded"` when a newer coach message carries a `trainingPlan` or `activePlanCreatedAt > message.timestamp`
 * - `"pending"` otherwise
 */
export function resolvePlanProposalStatus(
  message: CoachingMessage,
  allMessages: readonly CoachingMessage[],
  activePlanCreatedAt?: string,
): PlanProposalStatus {
  if (message.planProposalAppliedAt) {
    return "applied";
  }

  if (
    hasNewerCoachMessageMatching(message, allMessages, (c) =>
      Boolean(extractTrainingPlanFromMessageContent(c.content)),
    )
  ) {
    return "superseded";
  }

  const messageMs = Date.parse(message.timestamp);
  if (activePlanCreatedAt) {
    const activeMs = Date.parse(activePlanCreatedAt);
    if (Number.isFinite(activeMs) && Number.isFinite(messageMs) && activeMs > messageMs) {
      return "superseded";
    }
  }

  return "pending";
}

/** Finds the latest unapplied `"pending"` `PlanProposal` in chat history for multi-turn refinement. */
export function findLatestPendingPlanProposal(
  messages: readonly CoachingMessage[],
  activePlanCreatedAt?: string,
): NonNullable<CoachingAdvice["trainingPlan"]> | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg?.role !== "coach") continue;
    const plan = extractTrainingPlanFromMessageContent(msg.content);
    if (!plan) continue;
    if (resolvePlanProposalStatus(msg, messages, activePlanCreatedAt) === "pending") {
      return plan;
    }
    return null;
  }
  return null;
}

/** Extracts a valid `DeloadProposal` from raw serialized coach message JSON, or null. */
export function extractDeloadProposalFromMessageContent(content: string): DeloadProposal | null {
  try {
    const parsed = JSON.parse(content) as { deloadProposal?: unknown };
    if (
      parsed &&
      typeof parsed === "object" &&
      parsed.deloadProposal &&
      typeof parsed.deloadProposal === "object"
    ) {
      const reason = (parsed.deloadProposal as { reason?: unknown }).reason;
      if (typeof reason === "string" && reason.trim().length > 0) {
        return { reason: reason.trim() };
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolves the lifecycle state of a coach message's `DeloadProposal`:
 * - `"accepted"` when `deloadProposalAcceptedAt` is persisted on the message
 * - `"superseded"` when a newer coach message carries a `deloadProposal`, a `DeloadPhase` is
 *   currently active, or any `DeloadPhase` (active, completed, or canceled) has `startedAt >= message.timestamp`
 * - `"pending"` otherwise
 */
export function resolveDeloadProposalStatus(
  message: CoachingMessage,
  allMessages: readonly CoachingMessage[],
  deloadHistory: ReadonlyArray<{ startedAt: string }>,
  isDeloadActive: boolean,
): DeloadProposalStatus {
  if (message.deloadProposalAcceptedAt) {
    return "accepted";
  }

  if (
    hasNewerCoachMessageMatching(message, allMessages, (c) =>
      Boolean(extractDeloadProposalFromMessageContent(c.content)),
    )
  ) {
    return "superseded";
  }

  if (isDeloadActive) {
    return "superseded";
  }

  const messageMs = Date.parse(message.timestamp);
  if (Number.isFinite(messageMs)) {
    for (const phase of deloadHistory) {
      const startedMs = Date.parse(phase.startedAt);
      if (Number.isFinite(startedMs) && startedMs >= messageMs) {
        return "superseded";
      }
    }
  }

  return "pending";
}

/**
 * Returns true when a coach message's `recommendedWorkout` predates an explicitly adopted
 * `PlanProposal`, so non-structural plan updates (which preserve `planCreatedAt` and chat
 * history) immediately supersede earlier same-day workout cards on `HomeTab`/`PlanTab`.
 */
export function isWorkoutSupersededByPlanAdoption(
  messages: readonly CoachingMessage[],
  messageIndex: number,
): boolean {
  const msg = messages[messageIndex];
  if (msg?.role !== "coach") return false;

  let latestAppliedAt: string | undefined;
  let latestAppliedIndex = -1;
  for (let i = 0; i < messages.length; i++) {
    const candidate = messages[i];
    if (candidate?.role !== "coach" || !candidate.planProposalAppliedAt) continue;
    if (
      latestAppliedAt === undefined ||
      candidate.planProposalAppliedAt > latestAppliedAt ||
      (candidate.planProposalAppliedAt === latestAppliedAt && i > latestAppliedIndex)
    ) {
      latestAppliedAt = candidate.planProposalAppliedAt;
      latestAppliedIndex = i;
    }
  }

  if (!latestAppliedAt || messageIndex === latestAppliedIndex) return false;
  if (msg.timestamp < latestAppliedAt) return true;
  return msg.timestamp === latestAppliedAt && messageIndex < latestAppliedIndex;
}

/**
 * Projects a compact deterministic summary for both Chat `PlanProposalCard` and `PlanTab`
 * weekly volume telemetry using `@shared-edge/planMath`.
 */
export function buildTrainingPlanSummary(
  plan: { cycleWeeks: number; sessions: readonly PlannedSessionInput[] },
  options: {
    musclePriorities?: MusclePriorities;
    sessionMinsHint?: number;
    resolveFallback?: (exerciseName: string) => PlanMathActivationFallback | null;
  } = {},
): TrainingPlanSummary {
  const week1 = plan.sessions.filter((s) => s.weekNumber === 1);
  const templateSessions = week1.length > 0 ? week1 : plan.sessions;

  const week1Sessions: TrainingPlanSessionRow[] = templateSessions.map((session, idx) => {
    const id = session.id?.trim() || `W${session.weekNumber}-S${idx + 1}`;
    const estimatedMinutes = estimateSessionDurationMinutes(session, options.sessionMinsHint);
    const hasSupersets = collectValidSupersetIds(session.exercises).size > 0;
    return {
      id,
      weekNumber: session.weekNumber,
      sessionLabel: session.sessionLabel,
      estimatedMinutes,
      exerciseCount: session.exercises.length,
      hasSupersets,
    };
  });

  const durations = week1Sessions.map((s) => s.estimatedMinutes).filter((m) => m > 0);
  const minSessionMinutes = durations.length > 0 ? Math.min(...durations) : 0;
  const maxSessionMinutes = durations.length > 0 ? Math.max(...durations) : 0;

  const weeklyTotals = computePlannedWeeklyMuscleSets(plan.sessions, options.resolveFallback);
  const { focus, maintain } = splitCanonicalMusclePriorities(options.musclePriorities);
  const focusSet = new Set<PlanMathMuscleGroup>(focus);
  const maintainSet = new Set<PlanMathMuscleGroup>(maintain);

  const priorityFor = (muscle: PlanMathMuscleGroup): MusclePriority => {
    if (focusSet.has(muscle)) return "focus";
    if (maintainSet.has(muscle)) return "maintain";
    return "normal";
  };

  const priorityRank = (p: MusclePriority): number =>
    p === "focus" ? 0 : p === "maintain" ? 1 : 2;

  const allWeeklyMuscles: TrainingPlanMuscleVolume[] = (
    Object.entries(weeklyTotals) as Array<
      [PlanMathMuscleGroup, { directSets: number; effectiveSets: number }]
    >
  )
    .map(([muscle, totals]) => ({
      muscle,
      directSets: totals.directSets,
      effectiveSets: totals.effectiveSets,
      priority: priorityFor(muscle),
    }))
    .sort(
      (a, b) =>
        priorityRank(a.priority) - priorityRank(b.priority) ||
        b.directSets - a.directSets ||
        b.effectiveSets - a.effectiveSets,
    );

  // Include configured focus/maintain muscles even if 0 sets so gaps are visible, otherwise top 4 trained muscles.
  let weeklyVolumePreview: TrainingPlanMuscleVolume[];
  if (focus.length > 0 || maintain.length > 0) {
    const orderedPriorities: PlanMathMuscleGroup[] = [...focus, ...maintain];
    weeklyVolumePreview = orderedPriorities.map((muscle) => {
      const totals = weeklyTotals[muscle];
      return {
        muscle,
        directSets: totals?.directSets ?? 0,
        effectiveSets: totals?.effectiveSets ?? 0,
        priority: priorityFor(muscle),
      };
    });
  } else {
    weeklyVolumePreview = allWeeklyMuscles.slice(0, 4);
  }

  const totalWeeklyDirectSets =
    Math.round(allWeeklyMuscles.reduce((sum, item) => sum + item.directSets, 0) * 10) / 10;

  return {
    cycleWeeks: plan.cycleWeeks,
    sessionsPerWeek: templateSessions.length,
    minSessionMinutes,
    maxSessionMinutes,
    week1Sessions,
    weeklyVolumePreview,
    allWeeklyMuscles,
    totalWeeklyDirectSets,
  };
}
