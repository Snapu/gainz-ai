import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, ref } from "vue";
import type { FatigueTriggerId } from "@/modules/sharedKernel/domain";
import type { MuscleGroupInsight } from "@/modules/trainingInsights/presentation";

const evaluateInsightMock = vi.fn();
const classifyExercisesIfNeededMock = vi.fn();
const generateNewPlanMock = vi.fn().mockResolvedValue(undefined);
const routerPushMock = vi.fn();

const startDeloadMock = vi.fn();
const snoozeDeloadCheckInMock = vi.fn();
const completeDeloadEarlyMock = vi.fn();
const cancelDeloadMock = vi.fn();
const dismissPostDeloadTransitionMock = vi.fn();

const mockDeloadActive = ref(false);
const mockCanCompleteEarly = ref(false);
const mockIsReadyToComplete = ref(false);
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
    resolvedLandmarks: { mv: 4, mev: 8, mavLow: 12, mavHigh: 18, mrv: 22 },
    isTrendOverridden: false,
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
    get isReadyToComplete() {
      return mockIsReadyToComplete.value;
    },
    currentDay: 1,
    get showPostDeloadTransition() {
      return mockShowPostDeloadTransition.value;
    },
    daysRemaining: 0,
    progressPercent: 0,
    startDeload: startDeloadMock,
    snoozeDeloadCheckIn: snoozeDeloadCheckInMock,
    completeDeloadEarly: completeDeloadEarlyMock,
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
      avatar: "/assets/ranks/male/rank-1-standard.webp",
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

const mockEffectiveNow = ref(new Date("2026-06-01T12:00:00Z"));

vi.mock("@/modules/trainingInsights/presentation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/trainingInsights/presentation")>();
  return {
    ...actual,
    useTrainingInsightsStore: () => ({
      allLogs: [],
      effectiveNow: mockEffectiveNow,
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
    mockIsReadyToComplete.value = false;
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

    expect(evaluateInsightMock).toHaveBeenCalledWith(
      "Chest",
      {
        sets: 12,
        landmark: "at_MAV",
        trendStatus: "improving",
        baseline: { mavLow: 12, mavHigh: 18, mrv: 22 },
      },
      mockEffectiveNow.value,
    );
    unmount();
  });

  it("derives unified deloadFooterState in strict lifecycle precedence", () => {
    const { vm, unmount } = mountViewModel();
    expect(vm.deloadFooterState.value).toBe("normal");

    mockShowPostDeloadTransition.value = true;
    expect(vm.deloadFooterState.value).toBe("post-deload");

    mockDeloadCheckInDue.value = true;
    expect(vm.deloadFooterState.value).toBe("proactive");

    mockFatigueShouldDeload.value = true;
    expect(vm.deloadFooterState.value).toBe("reactive");

    mockDeloadActive.value = true;
    expect(vm.deloadFooterState.value).toBe("active");

    mockIsReadyToComplete.value = true;
    expect(vm.deloadFooterState.value).toBe("ready");

    mockDeloadActive.value = false;
    mockIsReadyToComplete.value = false;
    mockDeloadCheckInDue.value = false;
    mockFatigueShouldDeload.value = false;
    mockShowPostDeloadTransition.value = false;
    expect(vm.deloadFooterState.value).toBe("normal");
    unmount();
  });

  it("maps fatigue risk score to unified label, toneClass, and dotClass", () => {
    const { vm, unmount } = mountViewModel();

    mockFatigueRiskScore.value = 0;
    expect(vm.fatigueStatus.value.dotClass).toBe("bg-emerald-400");
    expect(vm.fatigueStatus.value.toneClass).toBe("text-foreground/85");

    mockFatigueRiskScore.value = 2;
    expect(vm.fatigueStatus.value.dotClass).toBe("bg-orange-400/80");
    expect(vm.fatigueStatus.value.toneClass).toBe("text-orange-400/80");

    mockFatigueRiskScore.value = 3;
    expect(vm.fatigueStatus.value.dotClass).toBe("bg-orange-400");
    expect(vm.fatigueStatus.value.toneClass).toBe("text-orange-400");

    mockFatigueRiskScore.value = 5;
    expect(vm.fatigueStatus.value.dotClass).toBe("bg-red-400");
    expect(vm.fatigueStatus.value.toneClass).toBe("text-red-400");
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

  it("routes post-deload transition actions through buildNewMesocycleWithCoach and dismiss", () => {
    const { vm, unmount } = mountViewModel();

    vm.dismissPostDeloadTransition();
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
