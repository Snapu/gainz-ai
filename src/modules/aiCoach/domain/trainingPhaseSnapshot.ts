import type { DeloadPhaseContext, DeloadTimestampStaleReason } from "@/modules/deload/domain";
import {
  isPastTrainingDayCooldown,
  trainingDayIso,
  trainingDayStartMs,
} from "@/modules/sharedKernel/domain";
import {
  isPureCardioOrTimedExercise,
  type MuscleActivation,
  normalizeExerciseName,
  projectDeloadWorkout,
} from "@/modules/trainingInsights/domain";
import {
  type ExerciseLog,
  resolveCurrentSession,
  type WorkoutSession,
} from "@/modules/trainingLogs/domain";
import type { TrainingPlan } from "./trainingPlan";
import type {
  CoachWorkoutContext,
  DailySessionSelection,
  DeloadCompletionState,
  PlannedExercise,
  PlannedSession,
  SessionCompletion,
} from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;
const AUTO_COMPLETION_THRESHOLD = 0.5;
const COLD_RETURN_LAYOFF_DAYS = 14;

export type PlanSessionDisplayState =
  "up_next" | "deload_done" | "base_done" | "deload_upcoming" | "normal";

export type SessionSelectionMode = "default" | "swapped" | "off_plan";

export interface ProjectedPlanSession {
  session: PlannedSession;
  displayState: PlanSessionDisplayState;
  canMutate: boolean;
}

export interface SnapshotCoachCardInput {
  workout: readonly PlannedExercise[];
  timestamp: string;
  workoutContext?: CoachWorkoutContext;
}

export interface SnapshotCoachCardResolverContext {
  readonly trainingDay: string;
  readonly planCreatedAt: string | undefined;
  readonly activeSessionId: string | "off_plan" | undefined;
  readonly isTimestampStale: (timestampIso: string) => boolean;
}

export interface ResolveTrainingPhaseSnapshotInput {
  plan: TrainingPlan | null;
  baseCompletions: readonly SessionCompletion[];
  deloadCompletions?: DeloadCompletionState | null;
  dailySelection?: DailySessionSelection | null;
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
  readonly isReadOnlyBasePreview: boolean;
  readonly currentTrainingDay: string;
  readonly phaseLogs: readonly ExerciseLog[];
  readonly currentSession: WorkoutSession | null;
  readonly sessionStartBoundaryMs: number;
  readonly progressionBoundaryMs: number;
  readonly todaysLogs: readonly ExerciseLog[];
  readonly activeSessionLogs: readonly ExerciseLog[];
  readonly sessionSelection: SessionSelectionMode;
  readonly activeDailySelection: DailySessionSelection | null;
  readonly defaultSession: PlannedSession | undefined;
  readonly todayTargetSession: PlannedSession | undefined;
  readonly nextSession: PlannedSession | undefined;
  readonly activeSessionIndex: number;
  readonly currentWeekNumber: number;
  readonly effectiveBaseCompletions: readonly SessionCompletion[];
  readonly effectiveDeloadCompletions: DeloadCompletionState | null;
  readonly effectiveCompletedSessions: ReadonlySet<string>;
  readonly displayedSessions: readonly ProjectedPlanSession[];
  readonly coachCardStaleReason: DeloadTimestampStaleReason | null;
  readonly effectiveCoachWorkout: readonly PlannedExercise[] | undefined;
  readonly activeWorkout: readonly PlannedExercise[] | null;
  readonly isCycleCompleted: boolean;
  readonly isCycleCompleteView: boolean;
  readonly isCycleReadyForAutoRegeneration: boolean;
  readonly daysSinceLastLog: number | null;
  readonly isExtendedLayoff: boolean;
  readonly isColdReturnMidCycle: boolean;
}

function isCompletionFinalized(record: SessionCompletion, now: Date): boolean {
  if (record.source === "manual") return true;
  return isPastTrainingDayCooldown(record.completedTrainingDay, record.completedAt, now);
}

function latestCompletionByTimestamp(
  records: readonly SessionCompletion[],
  validSessionIds: ReadonlySet<string>,
): SessionCompletion | undefined {
  let latest: SessionCompletion | undefined;
  let latestMs = -Infinity;
  for (const record of records) {
    if (!validSessionIds.has(record.sessionId)) continue;
    const ms = Date.parse(record.completedAt);
    const effectiveMs = Number.isFinite(ms) ? ms : -Infinity;
    if (!latest || effectiveMs >= latestMs) {
      latest = record;
      latestMs = effectiveMs;
    }
  }
  return latest;
}

function isDailySelectionInvalidatedByClosedDeload(
  selectedAtMs: number,
  deloadContext: DeloadPhaseContext,
): boolean {
  const activeStartMs = deloadContext.activeRange?.start.getTime();
  return deloadContext.allDeloadWindows.some((win) => {
    if (activeStartMs !== undefined && win.start.getTime() === activeStartMs) {
      return false;
    }
    return win.end.getTime() > selectedAtMs;
  });
}

function resolveValidDailySelection(
  dailySelection: DailySessionSelection | null | undefined,
  plan: TrainingPlan | null,
  currentTrainingDay: string,
  deloadContext: DeloadPhaseContext,
  phaseRecords: readonly SessionCompletion[],
): DailySessionSelection | null {
  if (!dailySelection || !plan) return null;
  if (dailySelection.trainingDay !== currentTrainingDay) return null;
  if (dailySelection.planCreatedAt !== plan.createdAt) return null;

  const selectedAtMs = Date.parse(dailySelection.selectedAt);
  if (
    Number.isFinite(selectedAtMs) &&
    isDailySelectionInvalidatedByClosedDeload(selectedAtMs, deloadContext)
  ) {
    return null;
  }

  if (dailySelection.kind === "planned") {
    if (!plan.getSessionById(dailySelection.sessionId)) return null;
    const isManuallyCompleted = phaseRecords.some(
      (r) => r.sessionId === dailySelection.sessionId && r.source === "manual",
    );
    if (isManuallyCompleted) return null;
  }

  return dailySelection;
}

function resolveInitialDeloadState(
  plan: TrainingPlan | null,
  baseCompletions: readonly SessionCompletion[],
  persisted: DeloadCompletionState | null | undefined,
  deloadContext: DeloadPhaseContext,
): DeloadCompletionState | null {
  if (!deloadContext.isActive || !plan) return null;

  const deloadStartedAt =
    deloadContext.activeRange?.start.toISOString() ?? deloadContext.activePhase?.startedAt ?? "";
  let state: DeloadCompletionState =
    persisted &&
    persisted.deloadStartedAt === deloadStartedAt &&
    persisted.planCreatedAt === plan.createdAt
      ? { ...persisted, records: [...persisted.records] }
      : { deloadStartedAt, planCreatedAt: plan.createdAt, hasWrapped: false, records: [] };

  if (plan.sessions.length > 0) {
    const finalizedIds = new Set<string>();
    // Pre-deload base completions are frozen on deload entry; only in-deload records observe the active cooldown.
    if (!state.hasWrapped) {
      for (const r of baseCompletions) finalizedIds.add(r.sessionId);
    }
    for (const r of state.records) {
      if (isCompletionFinalized(r, deloadContext.now)) {
        finalizedIds.add(r.sessionId);
      }
    }
    if (plan.isFullyCompleted(finalizedIds)) {
      state = { deloadStartedAt, planCreatedAt: plan.createdAt, hasWrapped: true, records: [] };
    }
  }

  return state;
}

function resolveDefaultSession(
  plan: TrainingPlan | null,
  baseCompletions: readonly SessionCompletion[],
  deloadState: DeloadCompletionState | null,
  deloadContext: DeloadPhaseContext,
): PlannedSession | undefined {
  if (!plan || plan.sessions.length === 0) return undefined;
  const validIds = new Set(plan.sessions.map((s) => s.id));

  if (deloadContext.isActive && deloadState) {
    const pinnedAuto = latestCompletionByTimestamp(
      deloadState.records.filter((r) => !isCompletionFinalized(r, deloadContext.now)),
      validIds,
    );
    if (pinnedAuto) return plan.getSessionById(pinnedAuto.sessionId);

    const finalizedIds = new Set<string>();
    if (!deloadState.hasWrapped) {
      for (const r of baseCompletions) finalizedIds.add(r.sessionId);
    }
    for (const r of deloadState.records) {
      if (isCompletionFinalized(r, deloadContext.now)) finalizedIds.add(r.sessionId);
    }
    return plan.getNextSession(finalizedIds, { wrapWhenCompleted: true });
  }

  const allCompletedIds = new Set(baseCompletions.map((r) => r.sessionId));
  if (plan.isFullyCompleted(allCompletedIds)) {
    const latest = latestCompletionByTimestamp(baseCompletions, validIds);
    if (latest && !isCompletionFinalized(latest, deloadContext.now)) {
      return plan.getSessionById(latest.sessionId);
    }
    return undefined;
  }

  const pinnedAuto = latestCompletionByTimestamp(
    baseCompletions.filter((r) => !isCompletionFinalized(r, deloadContext.now)),
    validIds,
  );
  if (pinnedAuto) return plan.getSessionById(pinnedAuto.sessionId);

  const finalizedIds = new Set(
    baseCompletions
      .filter((r) => isCompletionFinalized(r, deloadContext.now))
      .map((r) => r.sessionId),
  );
  return plan.getNextUncompletedSession(finalizedIds);
}

/**
 * Single authoritative domain predicate verifying whether a Coach card's `workoutContext`
 * matches the active `(trainingDay, planCreatedAt, sessionId)` context.
 */
export function matchesCoachWorkoutContext(
  msgContext: CoachWorkoutContext | undefined,
  activeContext: {
    trainingDay: string;
    planCreatedAt?: string;
    sessionId?: string | "off_plan";
  },
): boolean {
  if (!msgContext) return false;
  if (msgContext.trainingDay !== activeContext.trainingDay) return false;
  if (
    activeContext.planCreatedAt !== undefined &&
    msgContext.planCreatedAt !== undefined &&
    msgContext.planCreatedAt !== activeContext.planCreatedAt
  ) {
    return false;
  }
  if (activeContext.sessionId === "off_plan") {
    return msgContext.sessionId === "off_plan";
  }
  if (activeContext.sessionId !== undefined) {
    return msgContext.sessionId === activeContext.sessionId;
  }
  return msgContext.sessionId === undefined;
}

function isCoachCardContextValid(
  coachCard: SnapshotCoachCardInput,
  currentTrainingDay: string,
  plan: TrainingPlan | null,
  sessionSelection: SessionSelectionMode,
  activeSessionId: string | undefined,
): boolean {
  return matchesCoachWorkoutContext(coachCard.workoutContext, {
    trainingDay: currentTrainingDay,
    planCreatedAt: plan?.createdAt,
    sessionId: sessionSelection === "off_plan" ? "off_plan" : activeSessionId,
  });
}

function isRestDayOverriddenBySelection(
  coachCard: SnapshotCoachCardInput,
  activeDailySelection: DailySessionSelection | null,
): boolean {
  if (coachCard.workout.length !== 0 || !activeDailySelection) return false;
  const selectedMs = Date.parse(activeDailySelection.selectedAt);
  const cardMs = Date.parse(coachCard.timestamp);
  return Number.isFinite(selectedMs) && Number.isFinite(cardMs) && selectedMs >= cardMs;
}

function resolveActiveWorkout(
  todayTargetSession: PlannedSession | undefined,
  sessionSelection: SessionSelectionMode,
  deloadContext: DeloadPhaseContext,
  coachCard: SnapshotCoachCardInput | null | undefined,
  effectiveCoachWorkout: readonly PlannedExercise[] | undefined,
  logs: readonly ExerciseLog[],
  learnedMuscleMap: Record<string, MuscleActivation> | undefined,
): readonly PlannedExercise[] | null {
  const fallbackPlanWorkout =
    sessionSelection === "off_plan" ? null : (todayTargetSession?.exercises ?? null);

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

function resolveMaxOtherTodayAutoCompletionMs(
  records: readonly SessionCompletion[],
  activeSessionId: string,
  currentTrainingDay: string,
): number {
  let maxMs = -Infinity;
  for (const record of records) {
    if (
      record.sessionId !== activeSessionId &&
      record.source === "auto" &&
      record.completedTrainingDay === currentTrainingDay
    ) {
      const ms = Date.parse(record.completedAt);
      if (Number.isFinite(ms) && ms > maxMs) {
        maxMs = ms;
      }
    }
  }
  return maxMs;
}

function evaluateCappedWorkingSetCompletion(
  workout: readonly PlannedExercise[],
  activeSessionLogs: readonly ExerciseLog[],
): { isSatisfied: boolean; latestMatchingLogMs: number } {
  if (workout.length === 0 || activeSessionLogs.length === 0) {
    return { isSatisfied: false, latestMatchingLogMs: -Infinity };
  }

  const resistance = workout.filter((ex) => !isPureCardioOrTimedExercise(ex));
  const scoringExercises = resistance.length > 0 ? resistance : workout;

  const plannedSetsByExercise = new Map<string, number>();
  for (const ex of scoringExercises) {
    const key = normalizeExerciseName(ex.exerciseName);
    if (!key) continue;
    plannedSetsByExercise.set(key, (plannedSetsByExercise.get(key) ?? 0) + ex.targetSets);
  }

  const allWorkoutKeys = new Set(
    workout.map((ex) => normalizeExerciseName(ex.exerciseName)).filter(Boolean),
  );

  const doneSetsByExercise = new Map<string, number>();
  let latestMatchingLogMs = -Infinity;
  for (const log of activeSessionLogs) {
    const key = normalizeExerciseName(log.exerciseName);
    if (!key) continue;
    if (allWorkoutKeys.has(key)) {
      const ms = log.loggedAt.getTime();
      if (ms > latestMatchingLogMs) latestMatchingLogMs = ms;
    }
    if (plannedSetsByExercise.has(key)) {
      doneSetsByExercise.set(key, (doneSetsByExercise.get(key) ?? 0) + 1);
    }
  }

  let totalPlannedSets = 0;
  let satisfiedSets = 0;
  for (const [key, plannedSets] of plannedSetsByExercise.entries()) {
    totalPlannedSets += plannedSets;
    satisfiedSets += Math.min(doneSetsByExercise.get(key) ?? 0, plannedSets);
  }

  const isSatisfied =
    totalPlannedSets > 0 &&
    satisfiedSets / totalPlannedSets >= AUTO_COMPLETION_THRESHOLD &&
    Number.isFinite(latestMatchingLogMs);

  return { isSatisfied, latestMatchingLogMs };
}

function applyLiveAutoCompletion(
  records: readonly SessionCompletion[],
  activeSessionId: string,
  currentTrainingDay: string,
  evaluation: { isSatisfied: boolean; latestMatchingLogMs: number },
): SessionCompletion[] {
  const existing = records.find((r) => r.sessionId === activeSessionId);

  // Never alter manual completions or past-day auto completions via live evaluation
  if (existing?.source === "manual") return [...records];
  if (existing && existing.completedTrainingDay !== currentTrainingDay) {
    return [...records];
  }

  if (evaluation.isSatisfied) {
    const updated: SessionCompletion = {
      sessionId: activeSessionId,
      completedTrainingDay: currentTrainingDay,
      completedAt: new Date(evaluation.latestMatchingLogMs).toISOString(),
      source: "auto",
    };
    if (existing) {
      return records.map((r) => (r.sessionId === activeSessionId ? updated : r));
    }
    return [...records, updated];
  }

  if (
    existing &&
    existing.source === "auto" &&
    existing.completedTrainingDay === currentTrainingDay
  ) {
    return records.filter((r) => r.sessionId !== activeSessionId);
  }

  return [...records];
}

function computeDaysSinceLastLog(logs: readonly ExerciseLog[], now: Date): number | null {
  let latestMs = -Infinity;
  for (const log of logs) {
    if (log.synthetic) continue;
    const ms = log.loggedAt.getTime();
    if (Number.isFinite(ms) && ms > latestMs) latestMs = ms;
  }
  if (!Number.isFinite(latestMs)) return null;
  return Math.max(0, Math.floor((now.getTime() - latestMs) / DAY_MS));
}

function resolveSessionDisplayState(
  session: PlannedSession,
  index: number,
  activeSessionIndex: number,
  isOverlayActive: boolean,
  baseCompletedIds: ReadonlySet<string>,
  deloadState: DeloadCompletionState | null,
): PlanSessionDisplayState {
  if (!isOverlayActive) {
    if (index === activeSessionIndex) return "up_next";
    if (baseCompletedIds.has(session.id)) return "base_done";
    return "normal";
  }
  if (index === activeSessionIndex) return "up_next";
  if (deloadState?.records.some((r) => r.sessionId === session.id)) return "deload_done";
  if (!deloadState?.hasWrapped && baseCompletedIds.has(session.id)) {
    return "base_done";
  }
  return "deload_upcoming";
}

function buildDisplayedSessions(
  plan: TrainingPlan | null,
  activeSessionIndex: number,
  isOverlayActive: boolean,
  isReadOnlyBasePreview: boolean,
  baseCompletedIds: ReadonlySet<string>,
  deloadState: DeloadCompletionState | null,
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
      baseCompletedIds,
      deloadState,
    );
    const canMutate = !isReadOnlyBasePreview && !(isOverlayActive && displayState === "base_done");
    if (!isOverlayActive || displayState === "base_done") {
      return { session, displayState, canMutate };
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
      canMutate,
    };
  });
}

/**
 * Single authoritative point-in-time read-model composing `DeloadPhaseContext`, `TrainingPlan`,
 * `SessionCompletion`, `DailySessionSelection`, exercise logs, and Coach workout validity
 * across HomeTab, PlanTab, CoachTab, and Coach DTO.
 */
export function resolveTrainingPhaseSnapshot(
  input: ResolveTrainingPhaseSnapshotInput,
): TrainingPhaseSnapshot {
  const {
    plan,
    baseCompletions,
    deloadCompletions: persistedDeloadCompletions,
    dailySelection,
    deloadContext,
    logs,
    learnedMuscleMap,
    coachCard: directCoachCard,
    resolveCoachCard,
    planViewMode = "deload",
    deloadSessionFocusDescription,
  } = input;

  const now = deloadContext.now;
  const nowMs = now.getTime();
  const currentTrainingDay = trainingDayIso(now);
  const phaseLogs = deloadContext.filterPhaseLogs(logs);
  const currentSession = resolveCurrentSession(phaseLogs, nowMs);
  const trainingDayStartBoundaryMs = deloadContext.clampSessionBoundary(
    trainingDayStartMs(currentTrainingDay),
  );
  const todaysLogs = phaseLogs.filter(
    (log) =>
      trainingDayIso(log.loggedAt) === currentTrainingDay &&
      log.loggedAt.getTime() >= trainingDayStartBoundaryMs,
  );

  const initialDeloadState = resolveInitialDeloadState(
    plan,
    baseCompletions,
    persistedDeloadCompletions,
    deloadContext,
  );
  const activePhaseRecords =
    deloadContext.isActive && initialDeloadState ? initialDeloadState.records : baseCompletions;

  const activeDailySelection = resolveValidDailySelection(
    dailySelection,
    plan,
    currentTrainingDay,
    deloadContext,
    activePhaseRecords,
  );

  const defaultSession = resolveDefaultSession(
    plan,
    baseCompletions,
    initialDeloadState,
    deloadContext,
  );

  let sessionSelection: SessionSelectionMode = "default";
  let todayTargetSession: PlannedSession | undefined = defaultSession;
  if (activeDailySelection?.kind === "off_plan") {
    sessionSelection = "off_plan";
    todayTargetSession = undefined;
  } else if (activeDailySelection?.kind === "planned") {
    todayTargetSession = plan?.getSessionById(activeDailySelection.sessionId);
    sessionSelection =
      todayTargetSession && todayTargetSession.id === defaultSession?.id ? "default" : "swapped";
  }

  const activeContextSessionId: string | "off_plan" | undefined =
    sessionSelection === "off_plan" ? "off_plan" : todayTargetSession?.id;

  const coachCard =
    directCoachCard !== undefined
      ? directCoachCard
      : (resolveCoachCard?.({
          trainingDay: currentTrainingDay,
          planCreatedAt: plan?.createdAt,
          activeSessionId: activeContextSessionId,
          isTimestampStale: (ts) => deloadContext.getTimestampStaleReason(ts) !== null,
        }) ?? null);

  const coachCardStaleReason = coachCard
    ? deloadContext.getTimestampStaleReason(coachCard.timestamp)
    : null;
  const effectiveCoachWorkout =
    coachCard &&
    coachCardStaleReason === null &&
    isCoachCardContextValid(
      coachCard,
      currentTrainingDay,
      plan,
      sessionSelection,
      todayTargetSession?.id,
    ) &&
    !isRestDayOverriddenBySelection(coachCard, activeDailySelection)
      ? coachCard.workout
      : undefined;

  const activeWorkout = resolveActiveWorkout(
    todayTargetSession,
    sessionSelection,
    deloadContext,
    coachCard,
    effectiveCoachWorkout,
    logs,
    learnedMuscleMap,
  );

  const maxOtherAutoMs = todayTargetSession
    ? resolveMaxOtherTodayAutoCompletionMs(
        activePhaseRecords,
        todayTargetSession.id,
        currentTrainingDay,
      )
    : -Infinity;

  const activeSessionLogs =
    plan && todayTargetSession && sessionSelection !== "off_plan"
      ? todaysLogs.filter(
          (log) =>
            !log.synthetic &&
            plan.isInCurrentCycle(log.loggedAt) &&
            log.loggedAt.getTime() > maxOtherAutoMs,
        )
      : [];

  let effectiveBaseCompletions: SessionCompletion[] = [...baseCompletions];
  let effectiveDeloadCompletions: DeloadCompletionState | null = initialDeloadState
    ? { ...initialDeloadState, records: [...initialDeloadState.records] }
    : null;

  if (plan && todayTargetSession && sessionSelection !== "off_plan" && activeWorkout) {
    const evaluation = evaluateCappedWorkingSetCompletion(activeWorkout, activeSessionLogs);
    if (deloadContext.isActive && effectiveDeloadCompletions) {
      effectiveDeloadCompletions = {
        ...effectiveDeloadCompletions,
        records: applyLiveAutoCompletion(
          effectiveDeloadCompletions.records,
          todayTargetSession.id,
          currentTrainingDay,
          evaluation,
        ),
      };
    } else if (!deloadContext.isActive) {
      effectiveBaseCompletions = applyLiveAutoCompletion(
        baseCompletions,
        todayTargetSession.id,
        currentTrainingDay,
        evaluation,
      );
    }
  }

  const baseCompletedIds = new Set(effectiveBaseCompletions.map((r) => r.sessionId));
  const isDeloadOverlayActive = deloadContext.isActive && planViewMode === "deload";

  const effectiveCompletedSessions = new Set<string>();
  if (isDeloadOverlayActive && effectiveDeloadCompletions) {
    if (!effectiveDeloadCompletions.hasWrapped) {
      for (const id of baseCompletedIds) effectiveCompletedSessions.add(id);
    }
    for (const r of effectiveDeloadCompletions.records) {
      effectiveCompletedSessions.add(r.sessionId);
    }
  } else {
    for (const id of baseCompletedIds) effectiveCompletedSessions.add(id);
  }

  let isCycleCompleted = false;
  let isCycleCompleteView = false;
  let isCycleReadyForAutoRegeneration = false;
  if (!deloadContext.isActive && plan && plan.sessions.length > 0) {
    isCycleCompleted = plan.isFullyCompleted(baseCompletedIds);
    if (isCycleCompleted) {
      const validIds = new Set(plan.sessions.map((s) => s.id));
      const latest = latestCompletionByTimestamp(effectiveBaseCompletions, validIds);
      const pastCooldown = latest
        ? isPastTrainingDayCooldown(latest.completedTrainingDay, latest.completedAt, now)
        : false;
      isCycleCompleteView = latest?.source === "manual" || pastCooldown;
      isCycleReadyForAutoRegeneration = pastCooldown;
    }
  }

  const nextSession =
    isDeloadOverlayActive || !deloadContext.isActive
      ? (todayTargetSession ?? (sessionSelection === "off_plan" ? defaultSession : undefined))
      : plan?.getNextUncompletedSession(baseCompletedIds);

  const activeSessionIndex =
    plan && nextSession ? plan.sessions.findIndex((s) => s.id === nextSession.id) : -1;

  const currentWeekNumber =
    plan?.getCurrentWeekNumber(effectiveCompletedSessions, todayTargetSession) ?? 1;

  const isReadOnlyBasePreview = deloadContext.isActive && planViewMode === "base";

  const displayedSessions = buildDisplayedSessions(
    plan,
    activeSessionIndex,
    isDeloadOverlayActive,
    isReadOnlyBasePreview,
    baseCompletedIds,
    effectiveDeloadCompletions,
    logs,
    learnedMuscleMap,
    deloadSessionFocusDescription,
  );

  const daysSinceLastLog = computeDaysSinceLastLog(logs, now);
  const isExtendedLayoff = (daysSinceLastLog ?? 0) >= COLD_RETURN_LAYOFF_DAYS;
  const isColdReturnMidCycle =
    !deloadContext.isActive &&
    Boolean(plan && plan.sessions.length > 0) &&
    !isCycleCompleteView &&
    effectiveCompletedSessions.size > 0 &&
    isExtendedLayoff;

  return {
    deload: deloadContext,
    basePlan: plan,
    isDeloadOverlayActive,
    isReadOnlyBasePreview,
    currentTrainingDay,
    phaseLogs,
    currentSession,
    sessionStartBoundaryMs: trainingDayStartBoundaryMs,
    progressionBoundaryMs: trainingDayStartBoundaryMs,
    todaysLogs,
    activeSessionLogs,
    sessionSelection,
    activeDailySelection,
    defaultSession,
    todayTargetSession,
    nextSession,
    activeSessionIndex,
    currentWeekNumber,
    effectiveBaseCompletions,
    effectiveDeloadCompletions,
    effectiveCompletedSessions,
    displayedSessions,
    coachCardStaleReason,
    effectiveCoachWorkout,
    activeWorkout,
    isCycleCompleted,
    isCycleCompleteView,
    isCycleReadyForAutoRegeneration,
    daysSinceLastLog,
    isExtendedLayoff,
    isColdReturnMidCycle,
  };
}
