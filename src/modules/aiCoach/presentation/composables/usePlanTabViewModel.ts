import { computed, getCurrentInstance, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import {
  buildTrainingPlanSummary,
  estimateSessionDurationMinutes,
  type PlanSessionDisplayState,
  type ProjectedPlanSession,
  resolveTrainingPhaseSnapshot,
  type TrainingPlanSummary,
} from "@/modules/aiCoach/domain";
import {
  formatTrainingPlanForShare,
  getAiErrorDescription,
  resolveTodaysCoachWorkoutWithMeta,
  useAiOrchestratorStore,
  useCoachChatStore,
  useTrainingPlanStore,
} from "@/modules/aiCoach/presentation";
import { useBillingStore } from "@/modules/billing/presentation";
import { useDeloadStore } from "@/modules/deload/presentation";
import { useExerciseMuscleMapStore } from "@/modules/platform/presentation";
import { useUserProfileStore } from "@/modules/profile/presentation";
import { getMuscleActivation } from "@/modules/trainingInsights/presentation";
import { useExerciseLogsStore } from "@/modules/trainingLogs/presentation";
import { useToast } from "@/shared/presentation/composables/useToast";
import { t } from "@/shared/presentation/i18n";

export type { PlanSessionDisplayState };
export type DisplayedPlanSession = ProjectedPlanSession;

export function usePlanTabViewModel() {
  const router = useRouter();
  const orchestratorStore = useAiOrchestratorStore();
  const chatStore = useCoachChatStore();
  const planStore = useTrainingPlanStore();
  const billingStore = useBillingStore();
  const deloadStore = useDeloadStore();
  const logsStore = useExerciseLogsStore();
  const muscleMapStore = useExerciseMuscleMapStore();
  const userProfileStore = useUserProfileStore();
  const { toast } = useToast();

  const activePlan = computed(() => planStore.activePlan);
  const planViewMode = ref<"deload" | "base">("deload");
  watch(
    () => deloadStore.active,
    (active) => {
      if (active) {
        planViewMode.value = "deload";
      }
    },
  );

  const phaseSnapshot = computed(() =>
    resolveTrainingPhaseSnapshot({
      plan: planStore.activePlan,
      baseCompletions: planStore.completedSessions,
      deloadCompletions: planStore.deloadCompletions,
      dailySelection: planStore.dailySelection,
      deloadContext: deloadStore.phaseContext,
      logs: logsStore.exerciseLogs,
      learnedMuscleMap: muscleMapStore.learnedMap,
      resolveCoachCard: ({ trainingDay, planCreatedAt, activeSessionId, isTimestampStale }) =>
        resolveTodaysCoachWorkoutWithMeta({
          messages: chatStore.messages,
          trainingDay,
          planCreatedAt,
          activeSessionId,
          isTimestampStale,
        }),
      planViewMode: planViewMode.value,
      deloadSessionFocusDescription: t("deload.planSessionFocus"),
    }),
  );

  const isShowingDeloadOverlay = computed(() => phaseSnapshot.value.isDeloadOverlayActive);
  const isSwappedSession = computed(() => phaseSnapshot.value.sessionSelection === "swapped");
  const isOffPlanMode = computed(() => phaseSnapshot.value.sessionSelection === "off_plan");
  const activeSessionIndex = computed<number>(() => phaseSnapshot.value.activeSessionIndex);
  const displayedSessions = computed<DisplayedPlanSession[]>(() => [
    ...phaseSnapshot.value.displayedSessions,
  ]);

  const sessionEstimatedMinutesById = computed<Record<string, number>>(() => {
    const hint = userProfileStore.userProfile.workoutDurationMinutes;
    const map: Record<string, number> = {};
    for (const entry of displayedSessions.value) {
      map[entry.session.id] = estimateSessionDurationMinutes(entry.session, hint);
    }
    return map;
  });

  const weeklyVolumeSummary = computed<TrainingPlanSummary | null>(() => {
    const plan = planStore.activePlan;
    const sessions = displayedSessions.value.map((entry) => entry.session);
    if (!plan || sessions.length === 0) return null;
    return buildTrainingPlanSummary(
      { cycleWeeks: plan.cycleWeeks, sessions },
      {
        musclePriorities: userProfileStore.userProfile.musclePriorities,
        sessionMinsHint: userProfileStore.userProfile.workoutDurationMinutes,
        resolveFallback: (name) => getMuscleActivation(name, muscleMapStore.learnedMap) ?? null,
      },
    );
  });
  const isDeloadActive = computed(() => deloadStore.active);
  const isReadOnlyBasePreview = computed(() => phaseSnapshot.value.isReadOnlyBasePreview);
  const deloadDaysRemaining = computed(() => deloadStore.daysRemaining ?? 0);
  const deloadEndsAt = computed(() => deloadStore.targetEndsAt);
  const deloadProgressPercent = computed(() => deloadStore.progressPercent ?? 0);
  const deloadCurrentDay = computed(() => deloadStore.currentDay);
  const isDeloadReadyToComplete = computed(() => deloadStore.isReadyToComplete);
  const canCompleteDeloadEarly = computed(() => deloadStore.canCompleteEarly);
  const showPostDeloadTransition = computed(
    () => deloadStore.showPostDeloadTransition && !deloadStore.active,
  );
  const isLoading = computed(() => chatStore.isLoading);
  const showStarterBadge = computed<boolean>(
    () => billingStore.isFreeAllowance && billingStore.canUseCoach,
  );
  const starterRemainingCount = computed<number>(() => billingStore.freeCoachRemaining);
  const starterLimitCount = computed<number>(() => billingStore.freeCoachLimit);
  const isCoachLocked = computed<boolean>(() => !billingStore.canUseCoach);
  const isInPastDueGrace = computed<boolean>(() => billingStore.isInPastDueGrace);
  const isPollingCheckout = computed<boolean>(() => billingStore.isPollingCheckout);

  const isRegenerating = ref(false);

  async function regeneratePlan() {
    if (isCoachLocked.value) return;
    isRegenerating.value = true;
    try {
      const result = await orchestratorStore.generateNewPlan();
      result.match(
        () => {
          toast({
            title: t("plan.regeneratedTitle"),
            description: t("plan.regeneratedDesc"),
            variant: "default",
          });
        },
        (error) => {
          if (error === "payment-required") return;
          toast({
            title: t("coach.errorTitle"),
            description: getAiErrorDescription(error),
            variant: "destructive",
          });
        },
      );
    } finally {
      isRegenerating.value = false;
    }
  }

  async function copyPlan(): Promise<void> {
    if (!planStore.activePlan) return;
    try {
      if (!navigator?.clipboard?.writeText) {
        throw new Error("clipboard-unavailable");
      }
      await navigator.clipboard.writeText(formatTrainingPlanForShare(planStore.activePlan));
      toast({
        title: t("common.copied"),
        description: t("plan.copiedDesc"),
      });
    } catch {
      toast({
        title: t("common.error"),
        description: t("plan.copyFailedDesc"),
        variant: "destructive",
      });
    }
  }

  function completeDeloadEarly() {
    deloadStore.completeDeloadEarly();
  }

  function cancelDeload() {
    deloadStore.cancelDeload();
  }

  async function buildNewMesocycle() {
    deloadStore.dismissPostDeloadTransition();
    await regeneratePlan();
  }

  function dismissPostDeloadTransition() {
    deloadStore.dismissPostDeloadTransition();
  }

  function trainSessionToday(sessionId: string) {
    if (isReadOnlyBasePreview.value) return;
    planStore.selectSessionForToday({ kind: "planned", sessionId });
    void router?.push({ name: "home" });
  }

  function markSessionDone(sessionId: string) {
    if (isReadOnlyBasePreview.value) return;
    planStore.markSessionCompleted(sessionId, {
      isDeload: deloadStore.active,
      deloadStartedAt: deloadStore.phaseContext.activeRange?.start.toISOString(),
    });
  }

  function reopenSession(sessionId: string) {
    if (isReadOnlyBasePreview.value) return;
    planStore.reopenSession(sessionId, { isDeload: deloadStore.active });
  }

  if (getCurrentInstance()) {
    onMounted(() => {
      orchestratorStore.initialize();
    });
  }

  return {
    planStore,
    isLoading,
    activePlan,
    displayedSessions,
    sessionEstimatedMinutesById,
    weeklyVolumeSummary,
    activeSessionIndex,
    isSwappedSession,
    isOffPlanMode,
    isReadOnlyBasePreview,
    trainSessionToday,
    markSessionDone,
    reopenSession,
    showStarterBadge,
    starterRemainingCount,
    starterLimitCount,
    isCoachLocked,
    isInPastDueGrace,
    isPollingCheckout,
    isRegenerating,
    regeneratePlan,
    copyPlan,
    isDeloadActive,
    planViewMode,
    isShowingDeloadOverlay,
    deloadDaysRemaining,
    deloadEndsAt,
    deloadProgressPercent,
    deloadCurrentDay,
    isDeloadReadyToComplete,
    canCompleteDeloadEarly,
    showPostDeloadTransition,
    completeDeloadEarly,
    cancelDeload,
    buildNewMesocycle,
    dismissPostDeloadTransition,
  };
}
