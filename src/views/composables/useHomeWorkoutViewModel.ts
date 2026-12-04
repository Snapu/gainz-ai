import { useNow, useTimeoutPoll } from "@vueuse/core";
import { computed, getCurrentInstance, onMounted, readonly, ref, watch } from "vue";
import { useRouter } from "vue-router";
import {
  type DisplayExercise,
  type DisplayWorkoutGroup,
  groupWorkout,
  parseFirstRep,
  parseWeight,
  resolveTodaysCoachWorkoutWithMeta,
  useAiOrchestratorStore,
  useCoachChatStore,
  useTrainingPlanStore,
} from "@/modules/aiCoach/presentation";
import { useBillingStore } from "@/modules/billing/presentation";
import { useDeloadStore } from "@/modules/deload/presentation";
import { useExerciseMuscleMapStore, useRestTimerStore } from "@/modules/platform/presentation";
import { exerciseNameKey, isoDateString } from "@/modules/sharedKernel/presentation";
import {
  getMuscleActivation,
  normalizeExerciseName,
  projectDeloadWorkout,
  resolveDeloadRecommendationKind,
  useTrainingInsightsStore,
} from "@/modules/trainingInsights/presentation";
import type { ExerciseLog } from "@/modules/trainingLogs/presentation";
import {
  buildExerciseProgression,
  getSessionStartBoundary,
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
  const durationSec = exercise.targetDurationSeconds;
  return {
    targetReps:
      durationSec != null || exercise.targetDistanceMeters != null
        ? undefined
        : parseFirstRep(exercise.targetReps),
    targetDuration: durationSec != null ? Math.round((durationSec / 60) * 100) / 100 : undefined,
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
  const { targetReps, targetDuration } = resolveTargetRepsAndDuration(exercise);

  if (!lastLog) {
    return {
      reps: targetReps,
      duration: targetDuration,
      distance: exercise.targetDistanceMeters,
      weight: parseWeight(exercise.targetWeight),
      rpe: exercise.targetRpe,
    };
  }

  return {
    reps: lastLog.reps ?? targetReps,
    duration: lastLog.duration ?? targetDuration,
    distance: lastLog.distance ?? exercise.targetDistanceMeters,
    weight: lastLog.weight ?? parseWeight(exercise.targetWeight),
    rpe: lastLog.rpe,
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

  function editLog(log: ExerciseLog) {
    logSheet.openEditLog(log);
  }

  // ---------------------------------------------------------------------------
  // Today's Workout (from AI Coach logic)
  // ---------------------------------------------------------------------------
  const currentReactiveTime = useNow({ scheduler: (cb) => useTimeoutPoll(cb, 60000) });

  const currentSession = computed(() =>
    resolveCurrentSession(logsStore.exerciseLogs, currentReactiveTime.value.getTime()),
  );

  const currentSessionDateIso = computed(() => {
    if (currentSession.value) {
      return isoDateString(currentSession.value.startTime);
    }
    return isoDateString(currentReactiveTime.value);
  });

  const todaysLogs = computed<ExerciseLog[]>(() => {
    const boundary = getSessionStartBoundary(
      currentSession.value,
      currentReactiveTime.value.getTime(),
    );
    return logsStore.exerciseLogs.filter((log) => log.loggedAt.getTime() >= boundary);
  });

  const todayTargetSession = computed(() => {
    if (!planStore.activePlan) return undefined;
    const resolveMuscle = (name: string) =>
      getMuscleActivation(name, exerciseMuscleMapStore.learnedMap)?.primaryMuscle;
    return planStore.activePlan.getTodayTargetSession(
      planStore.completedSessions,
      todaysLogs.value,
      normalizeExerciseName,
      resolveMuscle,
    );
  });

  const planDerivedWorkout = computed<DisplayExercise[] | null>(() => {
    const session =
      todayTargetSession.value ??
      (planStore.activePlan?.isFullyCompleted(planStore.completedSessions)
        ? planStore.activePlan.sessions[0]
        : undefined);
    return (session?.exercises as DisplayExercise[]) ?? null;
  });

  /**
   * Today's latest coach-prescribed workout. An empty array means the coach explicitly
   * prescribed a rest day; `undefined` means no coach message set a workout today
   * (e.g. mid-workout Q&A omits the field), so callers should fall back to the plan.
   */
  const todaysCoachWorkoutMeta = computed(() =>
    resolveTodaysCoachWorkoutWithMeta({
      messages: chatStore.messages,
      todayIso: currentSessionDateIso.value,
      plan: planStore.activePlan,
      completedSessions: planStore.completedSessions,
      targetSession: todayTargetSession.value,
      ignoredWindows: deloadStore.closedDeloadWindows,
    }),
  );

  const todaysCoachWorkout = computed<DisplayExercise[] | undefined>(
    () => todaysCoachWorkoutMeta.value?.workout,
  );

  const isCoachRestDay = computed<boolean>(() => todaysCoachWorkout.value?.length === 0);

  const activeWorkout = computed<DisplayExercise[] | null>(() => {
    const coachMeta = todaysCoachWorkoutMeta.value;
    const raw = coachMeta?.workout ?? planDerivedWorkout.value;
    if (!raw || !deloadStore.active) return raw;

    // Never double-discount a Coach workout already generated during the active deload.
    if (coachMeta && deloadStore.isTimestampInActiveDeload(coachMeta.timestamp)) {
      return raw;
    }

    return projectDeloadWorkout(raw, {
      logs: logsStore.exerciseLogs,
      excludeRanges: deloadStore.excludeRanges,
      overrideMap: exerciseMuscleMapStore.learnedMap,
      sessionStartBoundaryMs: getSessionStartBoundary(
        currentSession.value,
        currentReactiveTime.value.getTime(),
      ),
    });
  });

  const isDeloadActive = computed(() => deloadStore.active);
  const deloadDaysRemaining = computed(() => deloadStore.daysRemaining ?? 0);
  const deloadProgressPercent = computed(() => deloadStore.progressPercent ?? 0);
  const deloadEndsAt = computed(() => deloadStore.targetEndsAt);
  const deloadCurrentDay = computed(() => deloadStore.currentDay);
  const isDeloadReadyToComplete = computed(() => deloadStore.isReadyToComplete);
  const canCompleteDeloadEarly = computed(() => deloadStore.canCompleteEarly);

  const deloadRecommendationKind = computed(() => {
    if (isDeloadPromptDismissed.value) return null;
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

  function continueCurrentPlanFromTransition() {
    planStore.restartCycle();
    deloadStore.dismissPostDeloadTransition();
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

  const completedSetsMap = computed<Map<string, number>>(() => {
    const map = new Map<string, number>();
    for (const log of todaysLogs.value) {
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

  const hasActivePlan = computed<boolean>(() =>
    Boolean(planStore.activePlan && planStore.activePlan.sessions.length > 0),
  );

  const isRestDay = computed<boolean>(() => {
    if (todaysCoachWorkout.value !== undefined) {
      return isCoachRestDay.value;
    }
    return hasActivePlan.value && !planDerivedWorkout.value?.length;
  });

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
    const sessionBoundary = getSessionStartBoundary(
      currentSession.value,
      currentReactiveTime.value.getTime(),
    );
    const key = exerciseNameKey(exerciseName);

    const pastLogs = logsStore.exerciseLogs.filter(
      (l) => exerciseNameKey(l.exerciseName) === key && l.loggedAt.getTime() < sessionBoundary,
    );

    if (!pastLogs.length) return null;

    pastLogs.sort((a, b) => b.loggedAt.getTime() - a.loggedAt.getTime());
    const lastLogTime = pastLogs[0].loggedAt.getTime();

    const lastSession = resolveCurrentSession(pastLogs, lastLogTime);

    let sessionLogs: ExerciseLog[] = [];
    if (lastSession) {
      sessionLogs = lastSession.logs;
    } else {
      const fallbackDateStr = pastLogs[0].loggedAt.toDateString();
      sessionLogs = pastLogs.filter((l) => l.loggedAt.toDateString() === fallbackDateStr);
      sessionLogs.reverse();
    }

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
      const sessions = buildExerciseProgression(pastLogs);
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
    const currentSession = resolveCurrentSession(
      logsStore.exerciseLogs,
      currentReactiveTime.value.getTime(),
    );
    if (currentSession) {
      return currentSession.logs
        .filter((l) => exerciseNameKey(l.exerciseName) === key)
        .sort((a, b) => a.loggedAt.getTime() - b.loggedAt.getTime());
    }

    const today = new Date(currentReactiveTime.value);
    today.setHours(0, 0, 0, 0);

    return logsStore.exerciseLogs
      .filter(
        (l) => exerciseNameKey(l.exerciseName) === key && l.loggedAt.getTime() >= today.getTime(),
      )
      .sort((a, b) => a.loggedAt.getTime() - b.loggedAt.getTime());
  }

  function handleLogExercise(exercise: DisplayExercise) {
    const todaysLogs = getTodaysLogsForExercise(exercise.exerciseName);
    const lastLog = todaysLogs[todaysLogs.length - 1];
    const metrics = resolvePrefillMetrics(exercise, lastLog);

    const planned = chatStore.currentWorkoutPlan?.find(
      (ex) => exerciseNameKey(ex.exerciseName) === exerciseNameKey(exercise.exerciseName),
    );
    const restSeconds = exercise.restSeconds ?? planned?.restSeconds ?? null;

    logSheet.openPrefilledLog(
      {
        exerciseName: exercise.exerciseName,
        ...metrics,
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

  function requestOffDayWorkout() {
    router.push({ name: "coach" });
    orchestratorStore.requestAdvice(t("home.offDayPrompt"));
  }

  const currentSessionElapsedText = computed<string | null>(() => {
    const session = resolveCurrentSession(
      logsStore.exerciseLogs,
      currentReactiveTime.value.getTime(),
    );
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
    requestOffDayWorkout,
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
    startDeloadFromHome,
    snoozeDeloadFromHome,
    dismissDeloadPrompt,
    completeDeloadEarly,
    cancelDeload,
    continueCurrentPlanFromTransition,
    buildNewMesocycleWithCoach,
    dismissPostDeloadTransition,
  };
}
