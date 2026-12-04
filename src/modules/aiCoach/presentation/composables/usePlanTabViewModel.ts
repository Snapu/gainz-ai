import { computed, getCurrentInstance, onMounted, ref } from "vue";
import { type PlannedSession, TrainingPlan } from "@/modules/aiCoach/domain";
import {
  formatTrainingPlanForShare,
  getAiErrorDescription,
  useAiOrchestratorStore,
  useCoachChatStore,
  useTrainingPlanStore,
} from "@/modules/aiCoach/presentation";
import { useBillingStore } from "@/modules/billing/presentation";
import { useDeloadStore } from "@/modules/deload/presentation";
import { useExerciseMuscleMapStore } from "@/modules/platform/presentation";
import { projectDeloadWorkout } from "@/modules/trainingInsights/presentation";
import { useExerciseLogsStore } from "@/modules/trainingLogs/presentation";
import { useToast } from "@/shared/presentation/composables/useToast";
import { t } from "@/shared/presentation/i18n";

export function usePlanTabViewModel() {
  const orchestratorStore = useAiOrchestratorStore();
  const chatStore = useCoachChatStore();
  const planStore = useTrainingPlanStore();
  const billingStore = useBillingStore();
  const deloadStore = useDeloadStore();
  const logsStore = useExerciseLogsStore();
  const muscleMapStore = useExerciseMuscleMapStore();
  const { toast } = useToast();

  const activePlan = computed(() => planStore.activePlan);
  const displayedSessions = computed<PlannedSession[]>(() => {
    const plan = planStore.activePlan;
    if (!plan) return [];
    if (!deloadStore.active) return plan.sessions;
    return plan.sessions.map((session) => ({
      ...session,
      exercises: projectDeloadWorkout(session.exercises, {
        logs: logsStore.exerciseLogs,
        excludeRanges: deloadStore.excludeRanges,
        overrideMap: muscleMapStore.learnedMap,
      }),
    }));
  });
  const isDeloadActive = computed(() => deloadStore.active);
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

  const activeSessionIndex = computed<number>(() => {
    if (!planStore.activePlan) return -1;

    const session = planStore.activePlan.getNextUncompletedSession(planStore.completedSessions);
    if (!session) return -1;

    return planStore.activePlan.sessions.findIndex(
      (s) => s.dayOfWeek === session.dayOfWeek && s.weekNumber === session.weekNumber,
    );
  });

  const isPlanSessionCompleted = (weekNumber: number, dayOfWeek: number) => {
    return planStore.completedSessions.has(TrainingPlan.sessionKey(weekNumber, dayOfWeek));
  };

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

  function continueCurrentPlan() {
    planStore.restartCycle();
    deloadStore.dismissPostDeloadTransition();
  }

  async function buildNewMesocycle() {
    deloadStore.dismissPostDeloadTransition();
    await regeneratePlan();
  }

  function dismissPostDeloadTransition() {
    deloadStore.dismissPostDeloadTransition();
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
    activeSessionIndex,
    showStarterBadge,
    starterRemainingCount,
    starterLimitCount,
    isCoachLocked,
    isInPastDueGrace,
    isPollingCheckout,
    isPlanSessionCompleted,
    isRegenerating,
    regeneratePlan,
    copyPlan,
    isDeloadActive,
    deloadDaysRemaining,
    deloadEndsAt,
    deloadProgressPercent,
    deloadCurrentDay,
    isDeloadReadyToComplete,
    canCompleteDeloadEarly,
    showPostDeloadTransition,
    completeDeloadEarly,
    cancelDeload,
    continueCurrentPlan,
    buildNewMesocycle,
    dismissPostDeloadTransition,
  };
}
