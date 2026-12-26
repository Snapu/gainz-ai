import {
  type DeloadPhaseContext,
  type DeloadTimestampStaleReason,
  isDateInDeloadRanges,
} from "@/modules/deload/domain";
import { isoDateString } from "@/modules/sharedKernel/domain";
import {
  clusterLogsIntoSessions,
  getMuscleActivation,
  type MuscleActivation,
  normalizeExerciseName,
  projectDeloadWorkout,
} from "@/modules/trainingInsights/domain";
import {
  type ExerciseLog,
  getSessionStartBoundary,
  resolveCurrentSession,
  type WorkoutSession,
} from "@/modules/trainingLogs/domain";
import { type CyclePauseRange, TrainingPlan } from "./trainingPlan";
import type { PlannedExercise, PlannedSession } from "./types";

export interface EvaluateSessionLog {
  loggedAt: Date;
  exerciseName: string;
  isDeload?: boolean;
}

export interface ActiveDeloadCompletionResult {
  deloadCompletedSessions: Set<string>;
  effectiveCompletedSessions: Set<string>;
  deloadProjectedPlan: TrainingPlan;
  hasWrapped: boolean;
}

export type PlanSessionDisplayState =
  "up_next" | "deload_done" | "base_done" | "deload_upcoming" | "normal";

export interface ProjectedPlanSession {
  session: PlannedSession;
  displayState: PlanSessionDisplayState;
}

export interface SnapshotCoachCardInput {
  workout: readonly PlannedExercise[];
  timestamp: string;
}

export interface SnapshotCoachCardResolverContext {
  readonly todayIso: string;
  readonly completedSessions: ReadonlySet<string>;
  readonly targetSession: PlannedSession | undefined;
  readonly isTimestampStale: (timestampIso: string) => boolean;
}

export interface ResolveTrainingPhaseSnapshotInput {
  plan: TrainingPlan | null;
  baseCompletedSessions: ReadonlySet<string>;
  deloadContext: DeloadPhaseContext;
  logs: readonly ExerciseLog[];
  learnedMuscleMap?: Record<string, MuscleActivation>;
  coachCard?: SnapshotCoachCardInput | null;
  resolveCoachCard?: (
    ctx: SnapshotCoachCardResolverContext,
  ) => SnapshotCoachCardInput | null | undefined;
  planViewMode?: "deload" | "base";
  deloadSessionFocusDescription?: string;
}

export interface TrainingPhaseSnapshot {
  readonly deload: DeloadPhaseContext;
  readonly basePlan: TrainingPlan | null;
  readonly isDeloadOverlayActive: boolean;
  readonly phaseLogs: readonly ExerciseLog[];
  readonly currentSession: WorkoutSession | null;
  readonly sessionStartBoundaryMs: number;
  readonly progressionBoundaryMs: number | undefined;
  readonly currentSessionDateIso: string;
  readonly todaysLogs: readonly ExerciseLog[];
  readonly deloadRotation: ActiveDeloadCompletionResult | null;
  readonly effectiveCompletedSessions: ReadonlySet<string>;
  readonly nextSession: PlannedSession | undefined;
  readonly todayTargetSession: PlannedSession | undefined;
  readonly activeSessionIndex: number;
  readonly displayedSessions: readonly ProjectedPlanSession[];
  readonly coachCardStaleReason: DeloadTimestampStaleReason | null;
  readonly effectiveCoachWorkout: readonly PlannedExercise[] | undefined;
  readonly activeWorkout: readonly PlannedExercise[] | null;
}

export function clusterSessionLogs(
  logs: readonly EvaluateSessionLog[],
): { date: Date; logs: EvaluateSessionLog[] }[] {
  if (logs.length === 0) return [];
  const sorted = [...logs].sort((a, b) => a.loggedAt.getTime() - b.loggedAt.getTime());
  return clusterLogsIntoSessions(sorted).flatMap((cluster) =>
    cluster[0] ? [{ date: cluster[0].loggedAt, logs: cluster }] : [],
  );
}

/**
 * Evaluates workouts completed during an active deload phase against deload-projected set counts
 * so split rotation (`UP NEXT` / `[NEXT_SESSION]`) advances without altering persisted pre-deload progress.
 */
export function evaluateActiveDeloadCompletedSessions(
  plan: TrainingPlan,
  baseCompletedSessions: ReadonlySet<string>,
  logs: readonly EvaluateSessionLog[],
  activeDeloadRange: CyclePauseRange | null | undefined,
  normalizeFn: (name: string) => string = normalizeExerciseName,
  resolveMuscle?: (name: string) => string | undefined,
): ActiveDeloadCompletionResult {
  const deloadProjectedPlan = TrainingPlan.reconstitute({
    createdAt: plan.createdAt,
    cycleWeeks: plan.cycleWeeks,
    sessions: plan.sessions.map((s) => ({
      ...s,
      exercises: projectDeloadWorkout(s.exercises),
    })),
  });

  if (!activeDeloadRange) {
    return {
      deloadCompletedSessions: new Set(),
      effectiveCompletedSessions: new Set(baseCompletedSessions),
      deloadProjectedPlan,
      hasWrapped: false,
    };
  }

  const activeWindow = [activeDeloadRange];
  const deloadLogs = logs.filter(
    (log) => log.isDeload === true && isDateInDeloadRanges(log.loggedAt, activeWindow),
  );
  const chronologicalGroups = clusterSessionLogs(deloadLogs);
  const workingCompleted = new Set(baseCompletedSessions);
  const deloadCompletedSessions = new Set<string>();
  let hasWrapped = false;

  for (const { date, logs: dayLogs } of chronologicalGroups) {
    if (deloadProjectedPlan.isFullyCompleted(workingCompleted)) {
      hasWrapped = true;
      workingCompleted.clear();
      deloadCompletedSessions.clear();
    }

    const satisfiedSession = deloadProjectedPlan.findSatisfiedSession(
      date,
      dayLogs,
      workingCompleted,
      normalizeFn,
      resolveMuscle,
      [activeDeloadRange],
    );

    if (satisfiedSession) {
      const key = TrainingPlan.sessionKey(satisfiedSession.weekNumber, satisfiedSession.dayOfWeek);
      workingCompleted.add(key);
      deloadCompletedSessions.add(key);
    }
  }

  return {
    deloadCompletedSessions,
    effectiveCompletedSessions: workingCompleted,
    deloadProjectedPlan,
    hasWrapped: hasWrapped || deloadProjectedPlan.isFullyCompleted(workingCompleted),
  };
}

/**
 * Resolves today's base (un-discounted) target session during an active deload by matching
 * deload-scaled completion against `deloadProjectedPlan` and mapping back via `TrainingPlan`.
 */
export function resolveActiveDeloadTodayBaseSession(
  plan: TrainingPlan,
  deloadCompletion: ActiveDeloadCompletionResult,
  todaysLogs: readonly { exerciseName: string }[],
  normalizeFn: (name: string) => string = normalizeExerciseName,
  resolveMuscle?: (name: string) => string | undefined,
): PlannedSession | undefined {
  const projectedTarget = deloadCompletion.deloadProjectedPlan.getTodayTargetSession(
    deloadCompletion.effectiveCompletedSessions,
    [...todaysLogs],
    normalizeFn,
    resolveMuscle,
    { wrapWhenCompleted: true },
  );
  if (!projectedTarget) return undefined;
  return (
    plan.getPlannedSessionForDay(projectedTarget.dayOfWeek, projectedTarget.weekNumber) ??
    projectedTarget
  );
}

function resolveSessionDisplayState(
  session: PlannedSession,
  index: number,
  activeSessionIndex: number,
  isOverlayActive: boolean,
  baseCompletedSessions: ReadonlySet<string>,
  deloadRotation: ActiveDeloadCompletionResult | null,
): PlanSessionDisplayState {
  const key = TrainingPlan.sessionKey(session.weekNumber, session.dayOfWeek);
  if (!isOverlayActive) {
    if (baseCompletedSessions.has(key)) return "base_done";
    if (index === activeSessionIndex) return "up_next";
    return "normal";
  }
  if (index === activeSessionIndex) return "up_next";
  if (deloadRotation?.deloadCompletedSessions.has(key)) return "deload_done";
  if (!deloadRotation?.hasWrapped && baseCompletedSessions.has(key)) {
    return "base_done";
  }
  return "deload_upcoming";
}

function buildDisplayedSessions(
  plan: TrainingPlan | null,
  activeSessionIndex: number,
  isOverlayActive: boolean,
  baseCompletedSessions: ReadonlySet<string>,
  deloadRotation: ActiveDeloadCompletionResult | null,
  logs: readonly ExerciseLog[],
  learnedMuscleMap: Record<string, MuscleActivation> | undefined,
  deloadFocusDescription: string | undefined,
): ProjectedPlanSession[] {
  if (!plan) return [];
  return plan.sessions.map((session, index) => {
    const displayState = resolveSessionDisplayState(
      session,
      index,
      activeSessionIndex,
      isOverlayActive,
      baseCompletedSessions,
      deloadRotation,
    );
    if (!isOverlayActive || displayState === "base_done") {
      return { session, displayState };
    }
    return {
      session: {
        ...session,
        focusDescription: deloadFocusDescription ?? session.focusDescription,
        exercises: projectDeloadWorkout(session.exercises, {
          logs,
          overrideMap: learnedMuscleMap,
        }),
      },
      displayState,
    };
  });
}

function resolveTodayTargetSessionForSnapshot(
  plan: TrainingPlan | null,
  deloadContext: DeloadPhaseContext,
  deloadRotation: ActiveDeloadCompletionResult | null,
  baseCompletedSessions: ReadonlySet<string>,
  todaysLogs: readonly ExerciseLog[],
  resolveMuscle: (name: string) => string | undefined,
): PlannedSession | undefined {
  if (!plan) return undefined;
  if (deloadContext.isActive && deloadRotation) {
    return resolveActiveDeloadTodayBaseSession(
      plan,
      deloadRotation,
      todaysLogs,
      normalizeExerciseName,
      resolveMuscle,
    );
  }
  return plan.getTodayTargetSession(
    baseCompletedSessions,
    [...todaysLogs],
    normalizeExerciseName,
    resolveMuscle,
  );
}

function resolveActiveWorkoutForSnapshot(
  plan: TrainingPlan | null,
  todayTargetSession: PlannedSession | undefined,
  effectiveCompletedSessions: ReadonlySet<string>,
  deloadContext: DeloadPhaseContext,
  coachCard: SnapshotCoachCardInput | null | undefined,
  effectiveCoachWorkout: readonly PlannedExercise[] | undefined,
  logs: readonly ExerciseLog[],
  learnedMuscleMap: Record<string, MuscleActivation> | undefined,
): readonly PlannedExercise[] | null {
  const fallbackPlanWorkout =
    todayTargetSession?.exercises ??
    plan?.getNextSession(effectiveCompletedSessions, { wrapWhenCompleted: true })?.exercises ??
    null;

  const rawWorkout = effectiveCoachWorkout ?? fallbackPlanWorkout;
  if (!rawWorkout || !deloadContext.isActive) return rawWorkout;

  if (
    coachCard &&
    effectiveCoachWorkout !== undefined &&
    deloadContext.isTimestampInActiveDeload(coachCard.timestamp)
  ) {
    return rawWorkout;
  }

  return projectDeloadWorkout(rawWorkout, {
    logs,
    overrideMap: learnedMuscleMap,
  });
}

/**
 * Single authoritative point-in-time read-model composing `DeloadPhaseContext`, `TrainingPlan`,
 * exercise logs, and coach workout validity across HomeTab, PlanTab, CoachTab, and Coach DTO.
 */
export function resolveTrainingPhaseSnapshot(
  input: ResolveTrainingPhaseSnapshotInput,
): TrainingPhaseSnapshot {
  const {
    plan,
    baseCompletedSessions,
    deloadContext,
    logs,
    learnedMuscleMap,
    coachCard: directCoachCard,
    resolveCoachCard,
    planViewMode = "deload",
    deloadSessionFocusDescription,
  } = input;

  const nowMs = deloadContext.now.getTime();
  const phaseLogs = deloadContext.filterPhaseLogs(logs);
  const currentSession = resolveCurrentSession(phaseLogs, nowMs);
  const sessionStartBoundaryMs = deloadContext.clampSessionBoundary(
    getSessionStartBoundary(currentSession, nowMs),
  );
  const progressionBoundaryMs = currentSession?.startTime.getTime();
  const currentSessionDateIso = currentSession
    ? isoDateString(currentSession.startTime)
    : isoDateString(deloadContext.now);
  const todaysLogs = phaseLogs.filter((log) => log.loggedAt.getTime() >= sessionStartBoundaryMs);

  const resolveMuscle = (name: string) =>
    getMuscleActivation(name, learnedMuscleMap)?.primaryMuscle;
  const deloadRotation =
    plan && deloadContext.activeRange
      ? evaluateActiveDeloadCompletedSessions(
          plan,
          baseCompletedSessions,
          logs,
          deloadContext.activeRange,
          normalizeExerciseName,
          resolveMuscle,
        )
      : null;

  const effectiveCompletedSessions =
    deloadRotation?.effectiveCompletedSessions ?? baseCompletedSessions;
  const isDeloadOverlayActive = deloadContext.isActive && planViewMode === "deload";

  const nextSession = plan?.getNextSession(
    isDeloadOverlayActive ? effectiveCompletedSessions : baseCompletedSessions,
    { wrapWhenCompleted: isDeloadOverlayActive },
  );

  const todayTargetSession = resolveTodayTargetSessionForSnapshot(
    plan,
    deloadContext,
    deloadRotation,
    baseCompletedSessions,
    todaysLogs,
    resolveMuscle,
  );

  const activeSessionIndex =
    plan && nextSession
      ? plan.sessions.findIndex(
          (s) => s.dayOfWeek === nextSession.dayOfWeek && s.weekNumber === nextSession.weekNumber,
        )
      : -1;

  const displayedSessions = buildDisplayedSessions(
    plan,
    activeSessionIndex,
    isDeloadOverlayActive,
    baseCompletedSessions,
    deloadRotation,
    logs,
    learnedMuscleMap,
    deloadSessionFocusDescription,
  );

  const coachCard =
    directCoachCard !== undefined
      ? directCoachCard
      : (resolveCoachCard?.({
          todayIso: currentSessionDateIso,
          completedSessions: effectiveCompletedSessions,
          targetSession: todayTargetSession,
          isTimestampStale: (ts) => deloadContext.getTimestampStaleReason(ts) !== null,
        }) ?? null);

  const coachCardStaleReason = coachCard
    ? deloadContext.getTimestampStaleReason(coachCard.timestamp)
    : null;
  const effectiveCoachWorkout =
    coachCard && coachCardStaleReason === null ? coachCard.workout : undefined;

  const activeWorkout = resolveActiveWorkoutForSnapshot(
    plan,
    todayTargetSession,
    effectiveCompletedSessions,
    deloadContext,
    coachCard,
    effectiveCoachWorkout,
    logs,
    learnedMuscleMap,
  );

  return {
    deload: deloadContext,
    basePlan: plan,
    isDeloadOverlayActive,
    phaseLogs,
    currentSession,
    sessionStartBoundaryMs,
    progressionBoundaryMs,
    currentSessionDateIso,
    todaysLogs,
    deloadRotation,
    effectiveCompletedSessions,
    nextSession,
    todayTargetSession,
    activeSessionIndex,
    displayedSessions,
    coachCardStaleReason,
    effectiveCoachWorkout,
    activeWorkout,
  };
}
