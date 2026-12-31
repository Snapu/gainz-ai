import { useNow, useOnline, useTimeoutPoll } from "@vueuse/core";
import { computed, getCurrentInstance, onMounted, readonly, ref, watch } from "vue";
import { useRouter } from "vue-router";
import {
  type DisplayExercise,
  type DisplayWorkoutGroup,
  groupWorkout,
  resolveTodaysCoachWorkoutWithMeta,
  resolveTrainingPhaseSnapshot,
  type SessionSwitcherCompletedRow,
  type SessionSwitcherRecoveryHint,
  type SessionSwitcherRow,
  type SessionSwitcherWeekGroup,
  useAiOrchestratorStore,
  useCoachChatStore,
  useTrainingPlanStore,
} from "@/modules/aiCoach/presentation";
import { useBillingStore } from "@/modules/billing/presentation";
import { resolveDeloadPhaseContext, useDeloadStore } from "@/modules/deload/presentation";
import { useExerciseMuscleMapStore, useRestTimerStore } from "@/modules/platform/presentation";
import { exerciseNameKey } from "@/modules/sharedKernel/presentation";
import {
  type MuscleActivation,
  resolveDeloadRecommendationKind,
  resolveSessionRecoveryStatus,
  type SessionRecoveryExerciseShape,
  useTrainingInsightsStore,
} from "@/modules/trainingInsights/presentation";
import type { ExerciseLog } from "@/modules/trainingLogs/presentation";
import {
  buildExerciseProgression,
  resolveCurrentSession,
  useExerciseLogsStore,
} from "@/modules/trainingLogs/presentation";
import type { ProgressionSessionItem } from "@/shared/presentation/components/ui/UiProgressionLine.vue";
import { useLogSheet } from "@/shared/presentation/composables/useLogSheet";
import { t } from "@/shared/presentation/i18n";

function findNextExerciseIndexInGroup(
  group: DisplayWorkoutGroup,
  getProgress: (name: string, targetSets: number) => { done: number; isCompleted: boolean },
): number {
  let minDone = Infinity;
  for (const ex of group.exercises) {
    const { done, isCompleted } = getProgress(ex.exerciseName, ex.targetSets);
    if (!isCompleted && done < minDone) {
      minDone = done;
    }
  }

  return group.exercises.findIndex((ex: DisplayExercise) => {
    const { done, isCompleted } = getProgress(ex.exerciseName, ex.targetSets);
    return !isCompleted && done === minDone;
  });
}

function resolveTargetRepsAndDuration(exercise: DisplayExercise) {
  const isDurationMetric =
    exercise.targetMetric === "duration" ||
    (exercise.targetMetric == null && exercise.targetDurationSeconds != null);
  const isDistanceMetric =
    exercise.targetMetric === "distance" ||
    (exercise.targetMetric == null && exercise.targetDistanceMeters != null);
  const durationSec = isDurationMetric ? exercise.targetDurationSeconds : undefined;
  return {
    targetReps:
      isDurationMetric || isDistanceMetric
        ? undefined
        : (exercise.targetRepsMin ?? exercise.targetRepsMax),
    targetDuration: durationSec != null ? Math.round((durationSec / 60) * 100) / 100 : undefined,
    targetDistance: isDistanceMetric ? exercise.targetDistanceMeters : undefined,
  };
}

function resolvePrefillMetrics(
  exercise: DisplayExercise,
  lastLog?: ExerciseLog,
): {
  reps?: number;
  duration?: number;
  distance?: number;
  weight?: number;
  rpe?: number;
} {
  const { targetReps, targetDuration, targetDistance } = resolveTargetRepsAndDuration(exercise);

  const plannedWeightKg =
    exercise.loadType === "bodyweight" || exercise.loadType === "none"
      ? undefined
      : exercise.targetWeightKg;

  if (!lastLog) {
    return {
      reps: targetReps,
      duration: targetDuration,
      distance: targetDistance,
      weight: plannedWeightKg,
      rpe: exercise.targetRpe,
    };
  }

  return {
    reps: lastLog.reps ?? targetReps,
    duration: lastLog.duration ?? targetDuration,
    distance: lastLog.distance ?? targetDistance,
    weight: lastLog.weight ?? plannedWeightKg,
    rpe: lastLog.rpe,
  };
}

export interface FreeTrainingExerciseGroup {
  key: string;
  exerciseName: string;
  logs: ExerciseLog[];
}

function translateMuscleName(muscle: string): string {
  const key = `muscles.${muscle}`;
  const translated = t(key);
  return translated === key ? muscle : translated;
}

function resolveSessionRecoveryHint(
  exercises: readonly SessionRecoveryExerciseShape[],
  muscleGroups: Record<string, { recoveryReady: boolean; landmark: string } | undefined>,
  learnedMuscleMap: Record<string, MuscleActivation>,
): SessionSwitcherRecoveryHint | null {
  const status = resolveSessionRecoveryStatus(exercises, muscleGroups, learnedMuscleMap);
  if (!status) return null;
  const muscles = status.muscles.slice(0, 2).map(translateMuscleName).join(", ");
  return {
    kind: status.kind,
    label:
      status.kind === "above_mrv"
        ? t("home.recoveryHintAboveMrv", { muscles })
        : t("home.recoveryHintRecovering", { muscles }),
  };
}

export function useHomeWorkoutViewModel() {
  const router = useRouter();
  const logsStore = useExerciseLogsStore();

  const orchestratorStore = useAiOrchestratorStore();
  const chatStore = useCoachChatStore();
  const planStore = useTrainingPlanStore();
  const billingStore = useBillingStore();
  const deloadStore = useDeloadStore();
  const insightsStore = useTrainingInsightsStore();

  const logSheet = useLogSheet();
  const restTimerStore = useRestTimerStore();
  const exerciseMuscleMapStore = useExerciseMuscleMapStore();
  const isDeloadPromptDismissed = ref(false);
  const isColdReturnDismissed = ref(false);
  const isOnline = useOnline();

  function editLog(log: ExerciseLog) {
    logSheet.openEditLog(log);
  }

  // ---------------------------------------------------------------------------
  // Today's Workout (from AI Coach logic)
  // ---------------------------------------------------------------------------
  const currentReactiveTime = useNow({ scheduler: (cb) => useTimeoutPoll(cb, 60000) });

  const effectiveNow = computed(() =>
    currentReactiveTime.value.getTime() >= deloadStore.clockNow.getTime()
      ? currentReactiveTime.value
      : deloadStore.clockNow,
  );

  const deloadContext = computed(() =>
    resolveDeloadPhaseContext(deloadStore.history, effectiveNow.value),
  );

  const phaseSnapshot = computed(() =>
    resolveTrainingPhaseSnapshot({
      plan: planStore.activePlan,
      baseCompletions: planStore.completedSessions,
      deloadCompletions: planStore.deloadCompletions,
      dailySelection: planStore.dailySelection,
      deloadContext: deloadContext.value,
      logs: logsStore.exerciseLogs,
      learnedMuscleMap: exerciseMuscleMapStore.learnedMap,
      resolveCoachCard: ({ trainingDay, planCreatedAt, activeSessionId, isTimestampStale }) =>
        resolveTodaysCoachWorkoutWithMeta({
          messages: chatStore.messages,
          trainingDay,
          planCreatedAt,
          activeSessionId,
          isTimestampStale,
        }),
    }),
  );

  const currentSession = computed(() => phaseSnapshot.value.currentSession);
  const todaysLogs = computed<ExerciseLog[]>(() => [...phaseSnapshot.value.todaysLogs]);
  const sessionSelection = computed(() => phaseSnapshot.value.sessionSelection);
  const isOffPlanMode = computed(() => phaseSnapshot.value.sessionSelection === "off_plan");
  const isSwappedSession = computed(() => phaseSnapshot.value.sessionSelection === "swapped");
  const isCycleCompleted = computed(() => phaseSnapshot.value.isCycleCompleted);
  const isCycleCompleteView = computed(() => phaseSnapshot.value.isCycleCompleteView);
  const daysSinceLastLog = computed(() => phaseSnapshot.value.daysSinceLastLog);

  const isCoachRestDay = computed<boolean>(
    () => phaseSnapshot.value.effectiveCoachWorkout?.length === 0,
  );

  const activeWorkout = computed<DisplayExercise[] | null>(
    () => (phaseSnapshot.value.activeWorkout as DisplayExercise[] | null) ?? null,
  );

  const isDeloadActive = computed(() => deloadContext.value.isActive);
  const deloadDaysRemaining = computed(() => deloadContext.value.daysRemaining ?? 0);
  const deloadProgressPercent = computed(() => deloadContext.value.progressPercent ?? 0);
  const deloadEndsAt = computed(() => deloadContext.value.targetEndsAt);
  const deloadCurrentDay = computed(() => deloadContext.value.currentDay ?? 1);
  const isDeloadReadyToComplete = computed(() => deloadContext.value.isReadyToComplete);
  const canCompleteDeloadEarly = computed(() => deloadContext.value.canCompleteEarly);

  const hasActivePlan = computed<boolean>(() =>
    Boolean(planStore.activePlan && planStore.activePlan.sessions.length > 0),
  );

  const showColdReturnReentry = computed<boolean>(
    () => !isColdReturnDismissed.value && phaseSnapshot.value.isColdReturnMidCycle,
  );

  const deloadRecommendationKind = computed(() => {
    if (isDeloadPromptDismissed.value || phaseSnapshot.value.isExtendedLayoff) return null;
    return resolveDeloadRecommendationKind(insightsStore.insights.fatigue, isDeloadActive.value);
  });
  const accumulatedWeeks = computed(
    () => insightsStore.insights.fatigue.deloadCheckIn?.accumulatedWeeks ?? 0,
  );
  const thresholdWeeks = computed(
    () => insightsStore.insights.fatigue.deloadCheckIn?.thresholdWeeks ?? 6,
  );
  const showPostDeloadTransition = computed(
    () => deloadStore.showPostDeloadTransition && !isDeloadActive.value,
  );
  const isCoachLocked = computed(() => !billingStore.canUseCoach);

  const activeSessionLabel = computed<string>(() => {
    if (isOffPlanMode.value) return t("home.freeTraining");
    if (isCycleCompleteView.value) return t("home.cycleCompleteTitle");
    return phaseSnapshot.value.todayTargetSession?.sessionLabel || t("home.todaysWorkout");
  });

  const sessionPickerWeeks = computed<SessionSwitcherWeekGroup[]>(() => {
    const snapshot = phaseSnapshot.value;
    if (!snapshot.basePlan) return [];

    const byWeek = new Map<number, SessionSwitcherRow[]>();
    const defaultId = snapshot.defaultSession?.id;
    const activeId = snapshot.todayTargetSession?.id;
    const muscleGroups = insightsStore.insights.muscleGroups;
    const learnedMap = exerciseMuscleMapStore.learnedMap;

    for (const item of snapshot.displayedSessions) {
      if (item.displayState === "base_done" || item.displayState === "deload_done") continue;
      const s = item.session;
      const list = byWeek.get(s.weekNumber) ?? [];
      list.push({
        id: s.id,
        weekNumber: s.weekNumber,
        sessionLabel: s.sessionLabel,
        focusDescription: s.focusDescription,
        isUpNext: s.id === defaultId,
        isActive: !isOffPlanMode.value && s.id === activeId,
        recoveryHint: resolveSessionRecoveryHint(s.exercises, muscleGroups, learnedMap),
      });
      byWeek.set(s.weekNumber, list);
    }

    const currentWeek = snapshot.currentWeekNumber;
    return [...byWeek.entries()]
      .sort(([a], [b]) => {
        if (a === currentWeek) return -1;
        if (b === currentWeek) return 1;
        return a - b;
      })
      .map(([weekNumber, sessions]) => ({ weekNumber, sessions }));
  });

  const completedPickerSessions = computed<SessionSwitcherCompletedRow[]>(() => {
    const snapshot = phaseSnapshot.value;
    if (!snapshot.basePlan) return [];
    return snapshot.displayedSessions
      .filter((item) => item.displayState === "base_done" || item.displayState === "deload_done")
      .map(({ session, canMutate }) => ({
        id: session.id,
        weekNumber: session.weekNumber,
        sessionLabel: session.sessionLabel,
        focusDescription: session.focusDescription,
        canReopen: canMutate,
      }));
  });

  function dismissColdReturnReentry() {
    isColdReturnDismissed.value = true;
  }

  function restartCycleFromHome() {
    isColdReturnDismissed.value = true;
    planStore.restartCycle(new Date());
    visibleGroupIndex.value = 0;
  }

  function generateNewPlanFromHome() {
    if (isCoachLocked.value || !isOnline.value) return;
    void orchestratorStore.generateNewPlan();
  }

  function resetVisibleGroupToFirstIncomplete() {
    const groups = allWorkoutGroups.value;
    if (!groups || groups.length === 0) {
      visibleGroupIndex.value = 0;
      return;
    }
    const idx = groups.findIndex((g) =>
      g.exercises.some((ex) => !getExerciseProgress(ex.exerciseName, ex.targetSets).isCompleted),
    );
    visibleGroupIndex.value = idx === -1 ? 0 : idx;
  }

  function selectSessionForToday(sessionId: string) {
    planStore.selectSessionForToday({ kind: "planned", sessionId }, new Date());
    resetVisibleGroupToFirstIncomplete();
  }

  function selectOffPlanForToday() {
    planStore.selectSessionForToday({ kind: "off_plan" }, new Date());
    visibleGroupIndex.value = 0;
  }

  function resetSessionToDefault() {
    planStore.clearDailySelection();
    resetVisibleGroupToFirstIncomplete();
  }

  function overrideRestDayLocally() {
    const targetId =
      phaseSnapshot.value.todayTargetSession?.id ?? phaseSnapshot.value.defaultSession?.id;
    if (!targetId) return;
    planStore.selectSessionForToday({ kind: "planned", sessionId: targetId }, new Date());
    resetVisibleGroupToFirstIncomplete();
  }

  function reopenCompletedSession(sessionId: string) {
    planStore.reopenSession(sessionId, { isDeload: isDeloadActive.value });
  }

  function startDeloadFromHome() {
    const fatigue = insightsStore.insights.fatigue;
    const fallback = deloadRecommendationKind.value === "proactive" ? "accumulatedWeeks" : "manual";
    deloadStore.startDeload(
      fatigue.riskScore,
      fatigue.triggeredBy.length > 0 ? fatigue.triggeredBy : [fallback],
    );
  }

  function snoozeDeloadFromHome() {
    deloadStore.snoozeDeloadCheckIn();
  }

  function dismissDeloadPrompt() {
    isDeloadPromptDismissed.value = true;
  }

  function completeDeloadEarly() {
    deloadStore.completeDeloadEarly();
  }

  function cancelDeload() {
    deloadStore.cancelDeload();
  }

  function buildNewMesocycleWithCoach() {
    deloadStore.dismissPostDeloadTransition();
    if (!isCoachLocked.value) {
      void orchestratorStore.generateNewPlan();
    }
    void router.push({ name: "plan" });
  }

  function dismissPostDeloadTransition() {
    deloadStore.dismissPostDeloadTransition();
  }

  const eligibleProgressLogs = computed<ExerciseLog[]>(() =>
    hasActivePlan.value && !isOffPlanMode.value
      ? [...phaseSnapshot.value.activeSessionLogs]
      : todaysLogs.value,
  );

  const completedSetsMap = computed<Map<string, number>>(() => {
    const map = new Map<string, number>();
    for (const log of eligibleProgressLogs.value) {
      const key = exerciseNameKey(log.exerciseName);
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  });

  function getExerciseProgress(exerciseName: string, targetSets: number) {
    const done = completedSetsMap.value.get(exerciseNameKey(exerciseName)) || 0;
    const isCompleted = done >= targetSets;
    const progressPercent = Math.min(100, Math.round((done / targetSets) * 100));
    return { done, isCompleted, progressPercent };
  }

  const completedExercises = computed(() => {
    if (!activeWorkout.value) return [] as DisplayExercise[];
    return activeWorkout.value.filter(
      (ex) => getExerciseProgress(ex.exerciseName, ex.targetSets).isCompleted,
    );
  });

  const remainingExercises = computed(() => {
    if (!activeWorkout.value) return [] as DisplayExercise[];
    return activeWorkout.value.filter(
      (ex) => !getExerciseProgress(ex.exerciseName, ex.targetSets).isCompleted,
    );
  });

  const activeWorkoutGroups = computed<DisplayWorkoutGroup[] | null>(() => {
    return groupWorkout(remainingExercises.value);
  });

  const allWorkoutGroups = computed<DisplayWorkoutGroup[] | null>(() => {
    if (!activeWorkout.value) return null;
    return groupWorkout(activeWorkout.value);
  });

  const isWorkoutComplete = computed<boolean>(() => {
    return Boolean(
      allWorkoutGroups.value?.length &&
        !activeWorkoutGroups.value?.length &&
        completedExercises.value.length,
    );
  });

  const isRestDay = computed<boolean>(() => {
    if (isOffPlanMode.value || isCycleCompleteView.value) return false;
    if (phaseSnapshot.value.effectiveCoachWorkout !== undefined) {
      return isCoachRestDay.value;
    }
    return hasActivePlan.value && !phaseSnapshot.value.activeWorkout?.length;
  });

  const activeWorkoutNameSet = computed<ReadonlySet<string>>(() => {
    if (!activeWorkout.value) return new Set();
    return new Set(activeWorkout.value.map((ex) => exerciseNameKey(ex.exerciseName)));
  });

  const otherTodaysLogs = computed<ExerciseLog[]>(() => {
    if (isOffPlanMode.value || !activeWorkout.value?.length) return [];
    const activeNames = activeWorkoutNameSet.value;
    return eligibleProgressLogs.value
      .filter((log) => !log.synthetic && !activeNames.has(exerciseNameKey(log.exerciseName)))
      .sort((a, b) => a.loggedAt.getTime() - b.loggedAt.getTime());
  });

  const showForgottenSwapHint = computed<boolean>(() => {
    if (isOffPlanMode.value || !activeWorkout.value?.length) return false;
    const activeNames = activeWorkoutNameSet.value;
    const activeSetsCount = eligibleProgressLogs.value.filter(
      (log) => !log.synthetic && activeNames.has(exerciseNameKey(log.exerciseName)),
    ).length;
    return activeSetsCount === 0 && otherTodaysLogs.value.length >= 2;
  });

  const freeTrainingGroups = computed<FreeTrainingExerciseGroup[]>(() => {
    if (!isOffPlanMode.value) return [];
    const sorted = todaysLogs.value
      .filter((log) => !log.synthetic)
      .sort((a, b) => a.loggedAt.getTime() - b.loggedAt.getTime());
    const byKey = new Map<string, FreeTrainingExerciseGroup>();
    for (const log of sorted) {
      const key = exerciseNameKey(log.exerciseName);
      let group = byKey.get(key);
      if (!group) {
        group = { key, exerciseName: log.exerciseName, logs: [] };
        byKey.set(key, group);
      }
      group.logs.push(log);
    }
    return [...byKey.values()];
  });

  const lastLoggedFreeExercise = computed<string | null>(() => {
    if (!isOffPlanMode.value) return null;
    const realLogs = todaysLogs.value.filter((log) => !log.synthetic);
    if (realLogs.length === 0) return null;
    let latest = realLogs[0];
    for (const log of realLogs) {
      if (latest && log.loggedAt.getTime() >= latest.loggedAt.getTime()) {
        latest = log;
      }
    }
    return latest?.exerciseName ?? null;
  });

  function handleAddFreeSet(exerciseName: string) {
    const todaysExerciseLogs = getTodaysLogsForExercise(exerciseName);
    const lastLog = todaysExerciseLogs[todaysExerciseLogs.length - 1];
    logSheet.openPrefilledLog(
      {
        exerciseName,
        reps: lastLog?.reps,
        duration: lastLog?.duration,
        distance: lastLog?.distance,
        weight: lastLog?.weight,
        rpe: lastLog?.rpe,
      },
      null,
    );
  }

  function handleDeckLogLastFree() {
    if (lastLoggedFreeExercise.value) {
      handleAddFreeSet(lastLoggedFreeExercise.value);
    } else {
      handleLogArbitrary();
    }
  }

  function isHighlighted(gIndex: number, exIndex: number) {
    if (restTimerStore.isResting || gIndex !== visibleGroupIndex.value) return false;
    const exercise = allWorkoutGroups.value?.[gIndex]?.exercises[exIndex];
    if (!exercise || getExerciseProgress(exercise.exerciseName, exercise.targetSets).isCompleted) {
      return false;
    }
    const active = activeExerciseForDeck.value;
    if (!active) return false;
    return exerciseNameKey(exercise.exerciseName) === exerciseNameKey(active.exerciseName);
  }

  function getLastSessionSummary(exerciseName: string): string | null {
    const sessionBoundary = phaseSnapshot.value.sessionStartBoundaryMs;
    const key = exerciseNameKey(exerciseName);

    const pastLogs = logsStore.exerciseLogs.filter(
      (l) =>
        !l.isDeload &&
        exerciseNameKey(l.exerciseName) === key &&
        l.loggedAt.getTime() < sessionBoundary,
    );

    if (!pastLogs.length) return null;

    pastLogs.sort((a, b) => b.loggedAt.getTime() - a.loggedAt.getTime());
    const lastLogTime = pastLogs[0].loggedAt.getTime();

    const lastSession = resolveCurrentSession(pastLogs, lastLogTime);
    if (!lastSession) return null;
    const sessionLogs = lastSession.logs;

    const reps = sessionLogs.map((l) => l.reps).filter((r): r is number => r != null);
    const weights = sessionLogs.map((l) => l.weight).filter((w): w is number => w != null);
    const durations = sessionLogs.map((l) => l.duration).filter((d): d is number => d != null);

    if (reps.length === 0 && durations.length > 0) {
      return t("home.lastSessionSetsDuration", {
        count: sessionLogs.length,
        minutes: Math.max(...durations),
      });
    }

    let text = "";
    if (reps.length > 0) {
      text += reps.join(", ");
    } else {
      text += t("home.lastSessionSets", { count: sessionLogs.length });
    }

    if (weights.length > 0) {
      const maxWeight = Math.max(...weights);
      text += ` @ ${maxWeight}${t("common.kg")}`;
    }

    return text;
  }

  const exerciseProgressions = computed(() => {
    const map = new Map<string, ProgressionSessionItem[]>();
    const logs = logsStore.exerciseLogs;
    if (!logs.length) return map;

    const byExercise = new Map<string, ExerciseLog[]>();
    for (const log of logs) {
      const key = exerciseNameKey(log.exerciseName);
      let list = byExercise.get(key);
      if (!list) {
        list = [];
        byExercise.set(key, list);
      }
      list.push(log);
    }

    for (const [exerciseKey, pastLogs] of byExercise.entries()) {
      const sessions = buildExerciseProgression(pastLogs, 24);
      if (sessions.length > 0) {
        map.set(exerciseKey, sessions);
      }
    }

    return map;
  });

  function getExerciseProgression(exerciseName: string): ProgressionSessionItem[] | null {
    return exerciseProgressions.value.get(exerciseNameKey(exerciseName)) ?? null;
  }

  function getTodaysLogsForExercise(exerciseName: string): ExerciseLog[] {
    const key = exerciseNameKey(exerciseName);
    return eligibleProgressLogs.value
      .filter((l) => exerciseNameKey(l.exerciseName) === key)
      .sort((a, b) => a.loggedAt.getTime() - b.loggedAt.getTime());
  }

  function handleLogExercise(exercise: DisplayExercise) {
    const todaysExerciseLogs = getTodaysLogsForExercise(exercise.exerciseName);
    const lastLog = todaysExerciseLogs[todaysExerciseLogs.length - 1];
    const metrics = resolvePrefillMetrics(exercise, lastLog);

    const planned = chatStore.currentWorkoutPlan?.find(
      (ex) => exerciseNameKey(ex.exerciseName) === exerciseNameKey(exercise.exerciseName),
    );
    const restSeconds = exercise.restSeconds ?? planned?.restSeconds ?? null;

    logSheet.openPrefilledLog(
      {
        exerciseName: exercise.exerciseName,
        ...metrics,
        ...(exercise.loadType ? { loadType: exercise.loadType } : {}),
        ...(exercise.isUnilateral ? { isUnilateral: true } : {}),
        ...(exercise.isPairedDumbbell !== undefined
          ? { isPairedDumbbell: exercise.isPairedDumbbell }
          : exercise.equipmentType !== undefined
            ? { isPairedDumbbell: false }
            : {}),
      },
      restSeconds,
    );
  }

  function openGoogleSearch(exerciseName?: string) {
    if (!exerciseName) return;
    window.open(
      `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${exerciseName} ${t("home.searchSuffix")}`)}`,
      "_blank",
      "noopener,noreferrer",
    );
  }

  const currentSessionElapsedText = computed<string | null>(() => {
    const session = currentSession.value;
    if (!session) return null;

    const diffMs = Math.max(0, currentReactiveTime.value.getTime() - session.startTime.getTime());
    const minutes = Math.floor(diffMs / 60000);

    return `${minutes} ${t("common.min")}`;
  });

  const visibleGroupIndex = ref(0);
  const selectedSupersetExerciseName = ref<string | null>(null);

  watch([visibleGroupIndex, () => logsStore.exerciseLogs.length], () => {
    selectedSupersetExerciseName.value = null;
  });

  watch(
    [() => phaseSnapshot.value.todayTargetSession?.id, () => phaseSnapshot.value.sessionSelection],
    () => {
      resetVisibleGroupToFirstIncomplete();
    },
  );

  function getActiveExerciseInGroup(group?: DisplayWorkoutGroup): DisplayExercise | null {
    if (!group?.exercises?.length) return null;
    const idx = findNextExerciseIndexInGroup(group, getExerciseProgress);
    return idx === -1 ? (group.exercises[0] ?? null) : (group.exercises[idx] ?? null);
  }

  const activeGroupForDeck = computed(() => {
    if (!allWorkoutGroups.value || allWorkoutGroups.value.length === 0) return null;
    return allWorkoutGroups.value[visibleGroupIndex.value] ?? null;
  });

  const activeExerciseForDeck = computed(() => {
    const group = activeGroupForDeck.value;
    if (!group) return null;
    if (group.isSuperset && selectedSupersetExerciseName.value) {
      const selectedKey = exerciseNameKey(selectedSupersetExerciseName.value);
      const selected = group.exercises.find(
        (ex) => exerciseNameKey(ex.exerciseName) === selectedKey,
      );
      if (selected) return selected;
    }
    return getActiveExerciseInGroup(group);
  });

  function selectSupersetExercise(exerciseName: string) {
    selectedSupersetExerciseName.value = exerciseName;
  }

  const activeExerciseProgress = computed(() => {
    if (!activeExerciseForDeck.value) return null;
    return getExerciseProgress(
      activeExerciseForDeck.value.exerciseName,
      activeExerciseForDeck.value.targetSets,
    );
  });

  function handleDeckLogCurrent() {
    if (activeExerciseForDeck.value) {
      handleLogExercise(activeExerciseForDeck.value);
    }
  }

  function handleLogArbitrary() {
    logSheet.openNewLog();
  }

  function skipRest() {
    restTimerStore.reset();
  }

  if (getCurrentInstance()) {
    onMounted(() => {
      orchestratorStore.ensureSessionAdvice();
    });
  }

  return {
    router,
    logsStore,
    chatStore,
    hasActivePlan,
    isRestDay,
    isWorkoutComplete,
    sessionSelection,
    isOffPlanMode,
    isSwappedSession,
    isCycleCompleted,
    isCycleCompleteView,
    daysSinceLastLog,
    activeSessionLabel,
    sessionPickerWeeks,
    completedPickerSessions,
    showColdReturnReentry,
    otherTodaysLogs,
    showForgottenSwapHint,
    freeTrainingGroups,
    lastLoggedFreeExercise,
    selectSessionForToday,
    selectOffPlanForToday,
    resetSessionToDefault,
    overrideRestDayLocally,
    reopenCompletedSession,
    dismissColdReturnReentry,
    restartCycleFromHome,
    generateNewPlanFromHome,
    handleAddFreeSet,
    handleDeckLogLastFree,
    editLog,
    allWorkoutGroups,
    isCoachRestDay,
    currentSessionElapsedText,
    getExerciseProgress,
    getExerciseProgression,
    isHighlighted,
    getLastSessionSummary,
    getTodaysLogsForExercise,
    handleLogExercise,
    visibleGroupIndex,
    activeExerciseForDeck,
    activeExerciseProgress,
    selectedSupersetExerciseName: readonly(selectedSupersetExerciseName),
    selectSupersetExercise,
    handleDeckLogCurrent,
    handleLogArbitrary,
    skipRest,
    openGoogleSearch,
    restTimerStore,
    isDeloadActive,
    deloadDaysRemaining,
    deloadProgressPercent,
    deloadEndsAt,
    deloadCurrentDay,
    isDeloadReadyToComplete,
    canCompleteDeloadEarly,
    deloadRecommendationKind,
    accumulatedWeeks,
    thresholdWeeks,
    showPostDeloadTransition,
    isCoachLocked,
    isOnline,
    startDeloadFromHome,
    snoozeDeloadFromHome,
    dismissDeloadPrompt,
    completeDeloadEarly,
    cancelDeload,
    buildNewMesocycleWithCoach,
    dismissPostDeloadTransition,
  };
}
