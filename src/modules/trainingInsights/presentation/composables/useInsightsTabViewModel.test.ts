import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, ref } from "vue";
import type { FatigueTriggerId } from "@/modules/sharedKernel/domain";
import type { MuscleGroupInsight } from "@/modules/trainingInsights/presentation";

const evaluateInsightMock = vi.fn();
const classifyExercisesIfNeededMock = vi.fn();
const generateNewPlanMock = vi.fn().mockResolvedValue(undefined);
const restartCycleMock = vi.fn();
const routerPushMock = vi.fn();

const startDeloadMock = vi.fn();
const snoozeDeloadCheckInMock = vi.fn();
const completeDeloadEarlyMock = vi.fn();
const extendDeloadMock = vi.fn();
const cancelDeloadMock = vi.fn();
const dismissPostDeloadTransitionMock = vi.fn();

const mockDeloadActive = ref(false);
const mockCanCompleteEarly = ref(false);
const mockCanExtend = ref(true);
const mockShowPostDeloadTransition = ref(false);
const mockCanUseCoach = ref(true);

const mockFatigueShouldDeload = ref(false);
const mockFatigueRiskScore = ref(0);
const mockFatigueTriggeredBy = ref<FatigueTriggerId[]>([]);
const mockDeloadCheckInDue = ref(false);
const mockAccumulatedWeeks = ref(2);
const mockThresholdWeeks = ref(6);

const mockMuscleGroups = ref<Record<string, MuscleGroupInsight | undefined>>({
  Chest: {
    sets: 12,
    directSets: 12,
    isoWeekSets: 12,
    isoWeekDirectSets: 12,
    landmark: "at_MAV",
    trendStatus: "improving",
    volumeTrend: "up",
    frequencyPerWeek: 2,
    hoursSinceLastTrained: 24,
    recoveryHours: 48,
    recoveryReady: false,
  },
});

const mockMetricsLoading = ref(true);

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: routerPushMock }),
}));

vi.mock("@/modules/aiCoach/presentation", () => ({
  useAiOrchestratorStore: () => ({
    classifyExercisesIfNeeded: classifyExercisesIfNeededMock,
    generateNewPlan: generateNewPlanMock,
  }),
  useTrainingPlanStore: () => ({
    restartCycle: restartCycleMock,
  }),
}));

vi.mock("@/modules/billing/presentation", () => ({
  useBillingStore: () => ({
    get canUseCoach() {
      return mockCanUseCoach.value;
    },
  }),
}));

vi.mock("@/modules/deload/presentation", () => ({
  useDeloadStore: () => ({
    get active() {
      return mockDeloadActive.value;
    },
    get canCompleteEarly() {
      return mockCanCompleteEarly.value;
    },
    get canExtend() {
      return mockCanExtend.value;
    },
    get showPostDeloadTransition() {
      return mockShowPostDeloadTransition.value;
    },
    daysRemaining: 0,
    progressPercent: 0,
    startDeload: startDeloadMock,
    snoozeDeloadCheckIn: snoozeDeloadCheckInMock,
    completeDeloadEarly: completeDeloadEarlyMock,
    extendDeload: extendDeloadMock,
    cancelDeload: cancelDeloadMock,
    dismissPostDeloadTransition: dismissPostDeloadTransitionMock,
  }),
}));

vi.mock("@/modules/platform/presentation", () => ({
  useExerciseMuscleMapStore: () => ({
    resolveMuscleActivation: () => null,
  }),
  useUserProgressStore: () => ({
    userProgress: {
      level: 1,
      title: "Iron Initiate",
      progressPercent: 0,
      avatar: "/assets/ranks/rank-1.png",
      totalXp: 0,
      currentLevelXp: 0,
      targetLevelXp: 100,
    },
  }),
}));

vi.mock("@/modules/profile/presentation", () => ({
  useMetricsStore: () => ({
    get isLoading() {
      return mockMetricsLoading.value;
    },
    evaluateInsight: evaluateInsightMock,
  }),
}));

vi.mock("@/modules/trainingInsights/presentation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/trainingInsights/presentation")>();
  return {
    ...actual,
    useTrainingInsightsStore: () => ({
      allLogs: [],
      insights: ref({
        get muscleGroups() {
          return mockMuscleGroups.value;
        },
        acwr: 1.0,
        phase: "Build",
        deloadStatus: "none",
        deloadEndsAt: null,
        plateauPaused: false,
        fatigue: {
          get riskScore() {
            return mockFatigueRiskScore.value;
          },
          get shouldDeload() {
            return mockFatigueShouldDeload.value;
          },
          hasSufficientHistory: true,
          reason: "",
          get triggeredBy() {
            return mockFatigueTriggeredBy.value;
          },
          get deloadCheckIn() {
            return {
              due: mockDeloadCheckInDue.value,
              accumulatedWeeks: mockAccumulatedWeeks.value,
              thresholdWeeks: mockThresholdWeeks.value,
            };
          },
          loadWindow: {
            sets: {
              weekMinus3: 10,
              weekMinus2: 10,
              weekMinus1: 10,
              current: 12,
              prior3WeekAvg: 10,
            },
            tonnage: {
              weekMinus3: 1000,
              weekMinus2: 1000,
              weekMinus1: 1000,
              current: 1200,
              prior3WeekAvg: 1000,
            },
          },
        },
        e1rm: {},
      }),
    }),
  };
});

import { useInsightsTabViewModel } from "./useInsightsTabViewModel";

function mountViewModel() {
  let vm!: ReturnType<typeof useInsightsTabViewModel>;
  const Harness = defineComponent({
    setup() {
      vm = useInsightsTabViewModel();
      return () => h("div");
    },
  });
  const container = document.createElement("div");
  const app = createApp(Harness);
  app.mount(container);
  return { vm, unmount: () => app.unmount() };
}

describe("useInsightsTabViewModel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMetricsLoading.value = true;
    mockDeloadActive.value = false;
    mockCanCompleteEarly.value = false;
    mockCanExtend.value = true;
    mockShowPostDeloadTransition.value = false;
    mockCanUseCoach.value = true;
    mockFatigueShouldDeload.value = false;
    mockFatigueRiskScore.value = 0;
    mockFatigueTriggeredBy.value = [];
    mockDeloadCheckInDue.value = false;
    mockAccumulatedWeeks.value = 2;
    mockThresholdWeeks.value = 6;
  });

  it("waits until metricsStore finishes loading before evaluating pre-existing insights", async () => {
    const { unmount } = mountViewModel();
    await nextTick();

    // Should NOT evaluate while metricsStore.isLoading is true
    expect(evaluateInsightMock).not.toHaveBeenCalled();

    // Once metricsStore finishes loading, it should evaluate insights even if muscleGroups did not change
    mockMetricsLoading.value = false;
    await nextTick();

    expect(evaluateInsightMock).toHaveBeenCalledWith("Chest", {
      sets: 12,
      landmark: "at_MAV",
      trendStatus: "improving",
    });
    unmount();
  });

  it("derives reactive vs proactive recommendation kind and manual trigger visibility", () => {
    const { vm, unmount } = mountViewModel();
    expect(vm.fatigueRecommendationKind.value).toBeNull();
    expect(vm.showManualDeloadTrigger.value).toBe(true);

    mockDeloadCheckInDue.value = true;
    expect(vm.fatigueRecommendationKind.value).toBe("proactive");
    expect(vm.showManualDeloadTrigger.value).toBe(false);

    mockFatigueShouldDeload.value = true;
    expect(vm.fatigueRecommendationKind.value).toBe("reactive");

    mockDeloadActive.value = true;
    expect(vm.fatigueRecommendationKind.value).toBeNull();
    expect(vm.showManualDeloadTrigger.value).toBe(false);
    unmount();
  });

  it("starts reactive, proactive, and manual deloads with appropriate fallback triggers", () => {
    const { vm, unmount } = mountViewModel();

    mockFatigueRiskScore.value = 5;
    mockFatigueTriggeredBy.value = ["sustainedHighRpe", "aboveMrv"];
    vm.startReactiveDeload();
    expect(startDeloadMock).toHaveBeenCalledWith(5, ["sustainedHighRpe", "aboveMrv"]);

    startDeloadMock.mockClear();
    mockFatigueRiskScore.value = 1;
    mockFatigueTriggeredBy.value = [];
    vm.startProactiveDeload();
    expect(startDeloadMock).toHaveBeenCalledWith(1, ["accumulatedWeeks"]);

    startDeloadMock.mockClear();
    vm.startManualDeload();
    expect(startDeloadMock).toHaveBeenCalledWith(1, ["manual"]);

    vm.snoozeDeloadCheckIn();
    expect(snoozeDeloadCheckInMock).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("routes post-deload transition actions through continueCurrentPlan and buildNewMesocycleWithCoach", () => {
    const { vm, unmount } = mountViewModel();

    vm.continueCurrentPlan();
    expect(restartCycleMock).toHaveBeenCalledTimes(1);
    expect(dismissPostDeloadTransitionMock).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    mockCanUseCoach.value = true;
    vm.buildNewMesocycleWithCoach();
    expect(dismissPostDeloadTransitionMock).toHaveBeenCalledTimes(1);
    expect(generateNewPlanMock).toHaveBeenCalledTimes(1);
    expect(routerPushMock).toHaveBeenCalledWith({ name: "plan" });

    vi.clearAllMocks();
    mockCanUseCoach.value = false;
    vm.buildNewMesocycleWithCoach();
    expect(dismissPostDeloadTransitionMock).toHaveBeenCalledTimes(1);
    expect(generateNewPlanMock).not.toHaveBeenCalled();
    expect(routerPushMock).toHaveBeenCalledWith({ name: "plan" });
    unmount();
  });
});
