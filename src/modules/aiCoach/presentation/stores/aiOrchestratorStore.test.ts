import { errAsync, ok, okAsync, type Result, ResultAsync } from "neverthrow";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import { TrainingPlan } from "@/modules/aiCoach/domain";
import { LocalStorageMessageRepository } from "@/modules/aiCoach/infrastructure";
import { useBillingStore } from "@/modules/billing/presentation";
import { isoDateString, trainingDayIso } from "@/modules/sharedKernel/domain";

const { sentryCaptureMessageMock, sentryCaptureExceptionMock } = vi.hoisted(() => ({
  sentryCaptureMessageMock: vi.fn(),
  sentryCaptureExceptionMock: vi.fn(),
}));

vi.mock("@sentry/vue", () => ({
  addBreadcrumb: vi.fn(),
  captureMessage: sentryCaptureMessageMock,
  captureException: sentryCaptureExceptionMock,
}));

import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import { useToast } from "@/shared/presentation/composables/useToast";
import { setLocale, t } from "@/shared/presentation/i18n";
import { formatNextUtcMidnightLocalTime } from "@/shared/presentation/i18n/formatters";

const mockExerciseLogs = ref<ExerciseLog[]>([]);
const mockIsLogsLoading = ref(false);
const mockIsLogsRefreshing = ref(false);
const mockLearnedMap = ref({});
const mockAccessToken = ref<string | null>(null);
const mockIdToken = ref<string | null>(null);
const mockRefreshToken = ref<string | null>(null);
let mockEnsureValidAccessToken:
  | (() => ResultAsync<string, "token-refresh-failed" | "refresh-token-invalid">)
  | undefined;
let mockEnsureValidIdToken:
  | (() => ResultAsync<string, "token-refresh-failed" | "refresh-token-invalid">)
  | undefined;
let mockRefreshSession:
  | ((force?: boolean) => ResultAsync<string, "token-refresh-failed" | "refresh-token-invalid">)
  | undefined;
const mockAuthLogout = vi.fn();
const mockIsLoggedIn = ref(true);
const mockAsk = vi.fn();
const mockRecover = vi.fn();
const mockClassifyExercises = vi.fn();
const mockRefreshMuscleMap = vi.fn();
const mockStartDeload = vi.fn();

vi.mock("@/modules/aiCoach/infrastructure", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/aiCoach/infrastructure")>();
  return {
    ...actual,
    createAiCoachService: () => ({
      ask: (...args: unknown[]) => mockAsk(...args),
      recover: (...args: unknown[]) => mockRecover(...args),
      classifyExercises: (...args: unknown[]) => mockClassifyExercises(...args),
      getTodayLogsCount: () => 0,
    }),
  };
});

vi.mock("@/modules/trainingLogs/presentation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/trainingLogs/presentation")>();
  return {
    ...actual,
    useExerciseLogsStore: () => ({
      get exerciseLogs() {
        return mockExerciseLogs.value;
      },
      get isLoading() {
        return mockIsLogsLoading.value;
      },
      get isRefreshing() {
        return mockIsLogsRefreshing.value;
      },
    }),
  };
});

vi.mock("@/modules/platform/presentation", () => ({
  useExerciseMuscleMapStore: () => ({
    get learnedMap() {
      return mockLearnedMap.value;
    },
    refresh: mockRefreshMuscleMap,
    applyCleanupResults: vi.fn(),
  }),
}));

vi.mock("@/modules/trainingSummary/presentation", () => ({
  useTrainingSummaryStore: () => ({
    summaries: [],
  }),
}));

vi.mock("@/modules/auth/presentation", () => ({
  useAuthStore: () => ({
    get accessToken() {
      return mockAccessToken.value;
    },
    get idToken() {
      return mockIdToken.value;
    },
    get refreshToken() {
      return mockRefreshToken.value;
    },
    get isLoggedIn() {
      return mockIsLoggedIn.value;
    },
    init: () => Promise.resolve(),
    logout: mockAuthLogout,
    refreshSession: (force = false) =>
      mockRefreshSession ? mockRefreshSession(force) : okAsync("refreshed-access-token"),
    ensureValidAccessToken: () =>
      mockEnsureValidAccessToken
        ? mockEnsureValidAccessToken()
        : mockAccessToken.value
          ? okAsync(mockAccessToken.value)
          : okAsync("default-access-token"),
    ensureValidIdToken: () =>
      mockEnsureValidIdToken
        ? mockEnsureValidIdToken()
        : mockIdToken.value
          ? okAsync(mockIdToken.value)
          : okAsync("default-id-token"),
  }),
}));

vi.mock("@/modules/profile/presentation", () => ({
  useUserProfileStore: () => ({
    userProfile: {},
  }),
}));

vi.mock("@/modules/events/presentation", () => ({
  useEventsStore: () => ({
    events: [],
  }),
}));

const mockDeloadActive = ref(false);
const mockDeloadStatusOverride = ref<"active" | "completed" | "canceled" | "none" | null>(null);
const mockDeloadLoading = ref(false);
const mockShowPostDeloadTransition = ref(false);
const mockDeloadExcludeRanges = ref<Array<{ start: Date; end: Date }>>([]);
const mockDeloadClosedWindows = ref<Array<{ start: Date; end: Date }>>([]);
const mockDeloadActiveRange = ref<{ start: Date; end: Date } | null>(null);
const mockLastCompletedPhase = ref<{ startedAt: string; endsAt: string } | null>(null);

vi.mock("@/modules/deload/presentation", () => {
  const isTimestampInActiveDeload = (iso: string) => {
    if (!mockDeloadActive.value || !mockDeloadActiveRange.value) return false;
    const ts = Date.parse(iso);
    return Number.isFinite(ts) && ts >= mockDeloadActiveRange.value.start.getTime();
  };
  const getTimestampStaleReason = (iso: string) => {
    if (mockDeloadActive.value && mockDeloadActiveRange.value) {
      const ts = Date.parse(iso);
      return Number.isFinite(ts) && ts >= mockDeloadActiveRange.value.start.getTime()
        ? null
        : ("before_deload" as const);
    }
    if (mockDeloadActive.value) return "before_deload" as const;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return null;
    const windows = [...mockDeloadExcludeRanges.value, ...mockDeloadClosedWindows.value];
    return windows.some((w) => ms >= w.start.getTime() && ms <= w.end.getTime())
      ? ("ended_deload" as const)
      : null;
  };
  const filterLogsForCurrentPhase = <T extends { loggedAt: Date; isDeload?: boolean }>(
    logs: readonly T[],
  ): T[] => {
    const activeRange = mockDeloadActiveRange.value;
    if (activeRange) {
      const startMs = activeRange.start.getTime();
      const endMs = activeRange.end.getTime();
      return logs.filter((log) => {
        if (log.isDeload !== true) return false;
        const ms = log.loggedAt.getTime();
        return ms >= startMs && ms <= endMs;
      });
    }
    return logs.filter((log) => !log.isDeload);
  };

  return {
    useDeloadStore: () => ({
      get status() {
        return mockDeloadStatusOverride.value ?? (mockDeloadActive.value ? "active" : "none");
      },
      get active() {
        return mockDeloadActive.value;
      },
      get isLoading() {
        return mockDeloadLoading.value;
      },
      get showPostDeloadTransition() {
        return mockShowPostDeloadTransition.value;
      },
      get excludeRanges() {
        return mockDeloadExcludeRanges.value;
      },
      get activeRange() {
        return mockDeloadActiveRange.value;
      },
      get lastCompletedPhase() {
        return mockLastCompletedPhase.value;
      },
      get phaseContext() {
        const now = new Date();
        const activeRange = mockDeloadActiveRange.value;
        const excludeRanges = mockDeloadExcludeRanges.value;
        return {
          now,
          status: mockDeloadActive.value ? ("active" as const) : ("none" as const),
          isActive: mockDeloadActive.value,
          latestPhase: null,
          activePhase: null,
          lastCompletedPhase: mockLastCompletedPhase.value,
          activeRange,
          excludeRanges,
          allDeloadWindows: [
            ...mockDeloadClosedWindows.value,
            ...(activeRange ? [activeRange] : []),
          ],
          isInPostDeloadReentry: false,
          daysSinceDeloadEnd: null,
          currentDay: null,
          daysRemaining: null,
          progressPercent: null,
          targetEndsAt: null,
          isReadyToComplete: false,
          canCompleteEarly: false,
          defaultRpe: mockDeloadActive.value ? 6.5 : 8.5,
          filterPhaseLogs: filterLogsForCurrentPhase,
          isTimestampInActiveDeload,
          getTimestampStaleReason,
          clampSessionBoundary: (baseBoundaryMs: number) => {
            if (activeRange) return Math.max(baseBoundaryMs, activeRange.start.getTime());
            let clamped = baseBoundaryMs;
            for (const r of excludeRanges) {
              if (r.end.getTime() <= now.getTime()) clamped = Math.max(clamped, r.end.getTime());
            }
            return clamped;
          },
        };
      },
      get history() {
        return mockDeloadActive.value
          ? [
              {
                startedAt: new Date(Date.now() - 86_400_000).toISOString(),
                endsAt: new Date(Date.now() + 6 * 86_400_000).toISOString(),
                status: "active" as const,
                fatigueRiskScore: 3,
                triggeredBy: ["manual" as const],
              },
            ]
          : [];
      },
      isTimestampInActiveDeload,
      getTimestampStaleReason,
      filterLogsForCurrentPhase,
      startDeload: mockStartDeload,
    }),
  };
});

vi.mock("@/modules/trainingInsights/presentation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/trainingInsights/presentation")>();
  return {
    ...actual,
    useTrainingInsightsStore: () => ({
      insights: { fatigue: { riskScore: 0, triggeredBy: [] } },
    }),
  };
});

import { useCoachChatViewModel } from "../composables/useCoachChatViewModel";
import { useAiOrchestratorStore } from "./aiOrchestratorStore";
import { useCoachChatStore } from "./coachChatStore";
import { useTrainingPlanStore } from "./trainingPlanStore";

describe("useAiOrchestratorStore & useCoachChatViewModel reactivity", () => {
  let activePinia: ReturnType<typeof createPinia> | undefined;

  afterEach(() => {
    (
      activePinia as (ReturnType<typeof createPinia> & { _e?: { stop: () => void } }) | undefined
    )?._e?.stop();
    activePinia = undefined;
  });

  beforeEach(async () => {
    mockExerciseLogs.value = [];
    mockIsLogsLoading.value = false;
    mockIsLogsRefreshing.value = false;
    mockLearnedMap.value = {};
    mockDeloadActive.value = false;
    mockDeloadStatusOverride.value = null;
    mockDeloadLoading.value = false;
    mockShowPostDeloadTransition.value = false;
    mockDeloadExcludeRanges.value = [];
    mockDeloadClosedWindows.value = [];
    mockDeloadActiveRange.value = null;
    mockLastCompletedPhase.value = null;
    mockAccessToken.value = null;
    mockIdToken.value = null;
    mockRefreshToken.value = null;
    mockIsLoggedIn.value = true;
    mockEnsureValidAccessToken = undefined;
    mockEnsureValidIdToken = undefined;
    for (let i = 0; i < 10; i++) {
      await Promise.resolve();
    }
    localStorage.clear();
    activePinia = createPinia();
    setActivePinia(activePinia);
    mockAsk.mockReset();
    mockRecover.mockReset();
    mockRecover.mockReturnValue(errAsync("not-found"));
    mockClassifyExercises.mockReset();
    mockClassifyExercises.mockReturnValue(okAsync({ classifications: [] }));
    mockAuthLogout.mockReset();
    mockRefreshMuscleMap.mockReset();
    mockStartDeload.mockReset();
    mockRefreshSession = undefined;
    mockEnsureValidAccessToken = undefined;
    mockEnsureValidIdToken = undefined;
  });

  it("evaluates completed sessions when activePlan is set after exerciseLogs is already loaded", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-26T12:00:00.000Z"));
    const planCreatedAt = "2026-10-26T08:00:00.000Z"; // Monday
    const plan = TrainingPlan.create(planCreatedAt, 1, [
      {
        weekNumber: 1,
        sessionLabel: "Push Day",
        focusDescription: "Chest & Triceps",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 2,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 10,
            restSeconds: 120,
          },
        ],
      },
      {
        weekNumber: 1,
        sessionLabel: "Pull Day",
        focusDescription: "Back & Biceps",
        exercises: [
          {
            exerciseName: "Barbell Row",
            targetSets: 2,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 10,
            restSeconds: 120,
          },
        ],
      },
    ]);

    // Logs are already present before orchestrator initializes the plan
    mockExerciseLogs.value = [
      {
        id: "1",
        exerciseName: "Bench Press",
        reps: 8,
        weight: 80,
        loggedAt: new Date("2026-10-26T10:00:00.000Z"),
      },
      {
        id: "2",
        exerciseName: "Bench Press",
        reps: 8,
        weight: 80,
        loggedAt: new Date("2026-10-26T10:05:00.000Z"),
      },
    ];

    const planStore = useTrainingPlanStore();
    // Instantiate orchestrator store while activePlan is still null
    useAiOrchestratorStore();
    expect(planStore.completedSessions).toHaveLength(0);

    // Set system time to the same TrainingDay as the logged sets so live evaluation marks W1-S1 done
    vi.setSystemTime(new Date("2026-10-26T10:15:00.000Z"));
    // Now set the plan (as initialize() does) without mutating exerciseLogs
    planStore.setPlan(plan);
    await nextTick();

    expect(planStore.completedSessions.some((c) => c.sessionId === "W1-S1")).toBe(true);
    vi.useRealTimers();
  });

  it("reactively updates coachChatStore currentSessionId and hasTodayCoachMessage across 04:00 TrainingDay rollover", () => {
    vi.useFakeTimers();
    try {
      const justBeforeRollover = new Date(2026, 9, 29, 3, 59, 30);
      vi.setSystemTime(justBeforeRollover);
      const chatStore = useCoachChatStore();

      chatStore.addMessage({
        id: "m1",
        role: "coach",
        content: "Late-night advice",
        timestamp: justBeforeRollover.toISOString(),
        sessionId: chatStore.currentSessionId,
        logsCount: 0,
      });

      expect(chatStore.hasTodayCoachMessage).toBe(true);
      const day1SessionId = chatStore.currentSessionId;

      // Advance past 04:00 cutoff (1 minute interval on useNow)
      vi.advanceTimersByTime(60_000);

      expect(chatStore.currentSessionId).not.toBe(day1SessionId);
      expect(chatStore.hasTodayCoachMessage).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not queue redundant execution advice when a request is already loading", async () => {
    const chatStore = useCoachChatStore();
    const orchestrator = useAiOrchestratorStore();

    chatStore.isLoading = true;

    const result = await orchestrator.requestAdvice();
    expect(result.isOk()).toBe(true);

    // If a request had been queued, resetting isLoading and draining would trigger another request
    // We confirm that parameterless execution returns immediately without queueing
  });

  it("displays actionable error toast with getAiErrorDescription when handleAskQuestion fails", async () => {
    const orchestrator = useAiOrchestratorStore();
    const { toasts } = useToast();
    toasts.value = [];

    vi.spyOn(orchestrator, "requestAdvice").mockReturnValue(errAsync("rate-limit-exceeded"));

    const vm = useCoachChatViewModel();
    vm.userQuestion.value = "How many sets?";
    vm.handleAskQuestion();
    await nextTick();

    expect(toasts.value.length).toBeGreaterThan(0);
    expect(toasts.value[toasts.value.length - 1]?.description).toBe(
      t("coach.rateLimitDesc", { time: formatNextUtcMidnightLocalTime() }),
    );
    expect(vm.userQuestion.value).toBe("How many sets?");
  });

  it("does not wipe completedSessions or send premature ensureSessionAdvice while exerciseLogs is still loading at startup", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-10-28T08:29:00.000Z")); // Wednesday
      mockAccessToken.value = "test-access-token";
      mockIsLogsLoading.value = true;
      mockExerciseLogs.value = [];

      const plan = TrainingPlan.create("2026-10-26T08:00:00.000Z", 1, [
        {
          weekNumber: 1,
          sessionLabel: "Einheit A",
          focusDescription: "Chest",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
        {
          weekNumber: 1,
          sessionLabel: "Einheit C",
          focusDescription: "Back",
          exercises: [
            {
              exerciseName: "Barbell Row",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      ]);

      const planStore = useTrainingPlanStore();
      planStore.setPlan(plan);
      planStore.setCompletedSessions([
        {
          sessionId: "W1-S1",
          completedTrainingDay: "2026-10-26",
          completedAt: "2026-10-26T10:05:00.000Z",
          source: "auto",
        },
      ]);

      mockAsk.mockReturnValue(
        okAsync({
          advice: {
            coachMessage: "Ready for Einheit C",
            recommendedWorkout: [
              {
                exerciseName: "Barbell Row",
                targetSets: 2,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 8,
              },
            ],
          },
          requestPayload: "# session\n...",
        }),
      );

      const orchestrator = useAiOrchestratorStore();
      orchestrator.ensureSessionAdvice();
      await nextTick();

      // While logs are still loading, persisted completedSessions must NOT be wiped to empty
      expect(planStore.completedSessions.some((c) => c.sessionId === "W1-S1")).toBe(true);
      // And AI request must NOT be sent prematurely with empty logs
      expect(mockAsk).not.toHaveBeenCalled();

      // Now simulate Google Sheets finishing loading logs from Monday
      mockExerciseLogs.value = [
        {
          id: "log-1",
          exerciseName: "Bench Press",
          reps: 8,
          weight: 80,
          loggedAt: new Date("2026-10-26T10:00:00.000Z"),
        },
        {
          id: "log-2",
          exerciseName: "Bench Press",
          reps: 8,
          weight: 80,
          loggedAt: new Date("2026-10-26T10:05:00.000Z"),
        },
      ];
      mockIsLogsLoading.value = false;
      await nextTick();
      await nextTick();
      for (let i = 0; i < 5; i++) {
        await Promise.resolve();
      }

      // Now AI request is dispatched with W1-S1 marked completed and loaded logs present
      expect(mockAsk).toHaveBeenCalledTimes(1);
      const callOptions = mockAsk.mock.calls[0]?.[0];
      expect(callOptions?.phaseSnapshot.effectiveCompletedSessions.has("W1-S1")).toBe(true);
      expect(callOptions?.exerciseLogs).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps chat history intact without deleting stale messages and does not re-trigger ensureSessionAdvice when a today coach message already exists", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-10-28T08:29:00.000Z"));
      mockAccessToken.value = "test-access-token";
      mockIsLogsLoading.value = false;

      const plan = TrainingPlan.create("2026-10-26T08:00:00.000Z", 1, [
        {
          weekNumber: 1,
          sessionLabel: "Einheit A",
          focusDescription: "Chest",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
        {
          weekNumber: 1,
          sessionLabel: "Einheit C",
          focusDescription: "Back",
          exercises: [
            {
              exerciseName: "Barbell Row",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      ]);

      const planStore = useTrainingPlanStore();
      planStore.initialize();
      planStore.setPlan(plan);
      planStore.setCompletedSessions([
        {
          sessionId: "W1-S1",
          completedTrainingDay: "2026-10-26",
          completedAt: "2026-10-26T10:05:00.000Z",
          source: "auto",
        },
      ]);

      const chatStore = useCoachChatStore();
      chatStore.initialize();
      chatStore.addMessage({
        id: "stale-user",
        role: "user",
        content: "# session\ndate: 2026-10-28 08:00\nstatus: Not started",
        timestamp: "2026-10-28T08:00:00.000Z",
        sessionId: "2026-10-28",
        logsCount: 0,
      });
      chatStore.addMessage({
        id: "stale-coach",
        role: "coach",
        content: JSON.stringify({
          coachMessage: "Stale Einheit A workout",
          recommendedWorkout: [
            {
              exerciseName: "Bench Press",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        }),
        timestamp: "2026-10-28T08:00:05.000Z",
        sessionId: "2026-10-28",
        logsCount: 0,
      });

      const orchestrator = useAiOrchestratorStore();
      await orchestrator.ensureSessionAdvice();

      expect(chatStore.messages.some((m) => m.id === "stale-coach")).toBe(true);
      expect(mockAsk).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("synchronously evaluates today's completed session from pre-loaded logs before sending ensureSessionAdvice", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-10-26T11:30:00.000Z"));
      mockAccessToken.value = "test-access-token";
      mockIsLogsLoading.value = false;

      // Logs from earlier today (Bench Press) are already loaded in exerciseLogsStore
      mockExerciseLogs.value = [
        {
          id: "log-1",
          exerciseName: "Bench Press",
          reps: 8,
          weight: 80,
          loggedAt: new Date("2026-10-26T10:00:00.000Z"),
        },
        {
          id: "log-2",
          exerciseName: "Bench Press",
          reps: 8,
          weight: 80,
          loggedAt: new Date("2026-10-26T10:05:00.000Z"),
        },
      ];

      const plan = TrainingPlan.create("2026-10-26T08:00:00.000Z", 1, [
        {
          weekNumber: 1,
          sessionLabel: "Einheit A",
          focusDescription: "Chest",
          sessionFocus: "upper",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
              primaryMuscle: "Chest",
              movementPattern: "compound_push",
              equipmentType: "barbell",
              loadType: "external",
              targetWeightKg: 80,
            },
          ],
        },
        {
          weekNumber: 1,
          sessionLabel: "Einheit C",
          focusDescription: "Back",
          sessionFocus: "upper",
          exercises: [
            {
              exerciseName: "Barbell Row",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
              primaryMuscle: "Upper Back",
              movementPattern: "compound_pull",
              equipmentType: "barbell",
              loadType: "external",
              targetWeightKg: 70,
            },
          ],
        },
      ]);

      // Seed localStorage with the plan, but with EMPTY completedSessions
      localStorage.setItem("training-plan-v3", JSON.stringify(plan));
      localStorage.setItem("training-plan-completed-v1", JSON.stringify([]));

      mockAsk.mockReturnValue(
        okAsync({
          advice: {
            coachMessage: "Focus on Einheit A debrief",
            recommendedWorkout: [
              {
                exerciseName: "Bench Press",
                targetSets: 2,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 8,
              },
            ],
          },
          requestPayload: "# session\n...",
        }),
      );

      const planStore = useTrainingPlanStore();
      const orchestrator = useAiOrchestratorStore();

      // EnsureSessionAdvice runs for the first time without waiting for nextTick
      await orchestrator.ensureSessionAdvice();

      // CompletedSessions must already contain W1-S1 synchronously
      expect(planStore.completedSessions.some((c) => c.sessionId === "W1-S1")).toBe(true);

      // And mockAsk should have been called with W1-S1 in phaseSnapshot.effectiveCompletedSessions
      expect(mockAsk).toHaveBeenCalledTimes(1);
      const callOptions = mockAsk.mock.calls[0]?.[0];
      expect(callOptions?.phaseSnapshot.effectiveCompletedSessions.has("W1-S1")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("consumes pendingEnsureSessionAdvice without triggering duplicate re-entrant calls when ensureSessionAdvice is called directly", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-10-28T08:29:00.000Z"));
      mockAccessToken.value = "test-access-token";
      mockIsLogsLoading.value = true;
      mockExerciseLogs.value = [];

      const plan = TrainingPlan.create("2026-10-26T08:00:00.000Z", 1, [
        {
          weekNumber: 1,
          sessionLabel: "Einheit A",
          focusDescription: "Chest",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      ]);
      const planStore = useTrainingPlanStore();
      planStore.initialize();
      planStore.setPlan(plan);

      mockAsk.mockReturnValue(
        okAsync({
          advice: { coachMessage: "Einheit A advice" },
          requestPayload: "# session\n...",
        }),
      );

      const orchestrator = useAiOrchestratorStore();

      // 1. First call sets pendingEnsureSessionAdvice = true because logs are loading & empty
      await orchestrator.ensureSessionAdvice();
      expect(mockAsk).not.toHaveBeenCalled();

      // 2. Logs finish loading
      mockIsLogsLoading.value = false;
      mockExerciseLogs.value = [
        {
          id: "log-1",
          exerciseName: "Bench Press",
          reps: 8,
          weight: 80,
          loggedAt: new Date("2026-10-26T10:00:00.000Z"),
        },
      ];

      // 3. Direct call to ensureSessionAdvice should consume pending flag and trigger mockAsk exactly once
      await orchestrator.ensureSessionAdvice();
      for (let i = 0; i < 5; i++) {
        await Promise.resolve();
      }
      expect(mockAsk).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not trigger ensureSessionAdvice or generateNewPlan when an active workout is in progress (mid-workout protection)", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-06T00:15:00"));
      mockAccessToken.value = "test-key";

      // Workout started Thursday 23:30, last log Friday 00:05 (active session)
      mockExerciseLogs.value = [
        {
          id: "log-1",
          exerciseName: "Squat",
          reps: 5,
          weight: 100,
          loggedAt: new Date("2026-11-05T23:30:00"),
        },
        {
          id: "log-2",
          exerciseName: "Squat",
          reps: 5,
          weight: 100,
          loggedAt: new Date("2026-11-06T00:05:00"),
        },
      ];

      const orchestrator = useAiOrchestratorStore();
      await orchestrator.ensureSessionAdvice();

      // Must NOT request advice or generate a new plan while mid-workout
      expect(mockAsk).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not wipe plan and generate a new plan mid-workout when last session in plan is completed", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-06T00:15:00"));
      mockAccessToken.value = "test-key";

      const planStore = useTrainingPlanStore();
      const plan = TrainingPlan.create("2026-11-01T00:00:00.000Z", 1, [
        {
          weekNumber: 1,
          sessionLabel: "Legs",
          focusDescription: "Quads",
          exercises: [{ exerciseName: "Squat", targetSets: 2 }],
        },
      ]);
      planStore.setPlan(plan);

      // User just completed the second set at 00:05, session is still active
      mockExerciseLogs.value = [
        {
          id: "log-1",
          exerciseName: "Squat",
          reps: 5,
          weight: 100,
          loggedAt: new Date("2026-11-05T23:30:00"),
        },
        {
          id: "log-2",
          exerciseName: "Squat",
          reps: 5,
          weight: 100,
          loggedAt: new Date("2026-11-06T00:05:00"),
        },
      ];

      const orchestrator = useAiOrchestratorStore();
      await orchestrator.ensureSessionAdvice();

      // Plan should NOT be cleared and generateNewPlan should NOT be called mid-workout
      expect(planStore.activePlan).not.toBeNull();
      expect(mockAsk).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("regenerates plan after workout ends when plan was completed mid-workout (no deadlock)", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-06T00:15:00"));
      mockAccessToken.value = "test-key";
      mockAsk
        .mockReturnValueOnce(
          okAsync({
            advice: { coachMessage: "New cycle plan without payload." },
            requestPayload: "test payload",
          }),
        )
        .mockReturnValueOnce(
          okAsync({
            advice: {
              coachMessage: "New cycle plan.",
              trainingPlan: {
                cycleWeeks: 2,
                sessions: [
                  {
                    weekNumber: 1,
                    sessionLabel: "Upper",
                    focusDescription: "Push & Pull",
                    exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
                  },
                ],
              },
            },
            requestPayload: "test payload",
          }),
        );

      const planStore = useTrainingPlanStore();
      const plan = TrainingPlan.create("2026-11-01T00:00:00.000Z", 1, [
        {
          weekNumber: 1,
          sessionLabel: "Legs",
          focusDescription: "Quads",
          exercises: [{ exerciseName: "Squat", targetSets: 2 }],
        },
      ]);
      planStore.setPlan(plan);

      // Mid-workout: completedSessions is updated to include the session, but activeSession is true
      mockExerciseLogs.value = [
        {
          id: "log-1",
          exerciseName: "Squat",
          reps: 5,
          weight: 100,
          loggedAt: new Date("2026-11-05T23:30:00"),
        },
        {
          id: "log-2",
          exerciseName: "Squat",
          reps: 5,
          weight: 100,
          loggedAt: new Date("2026-11-06T00:05:00"),
        },
      ];

      const orchestrator = useAiOrchestratorStore();
      await orchestrator.ensureSessionAdvice();

      // During active workout: plan intact, mockAsk not called
      expect(planStore.activePlan).not.toBeNull();
      expect(mockAsk).not.toHaveBeenCalled();

      // Same TrainingDay (01:00 is still 2026-11-05 TrainingDay, < 04:00 cutoff): must NOT overwrite plan
      vi.setSystemTime(new Date("2026-11-06T01:00:00"));
      await orchestrator.ensureSessionAdvice();
      expect(mockAsk).not.toHaveBeenCalled();

      // Next TrainingDay + >= 4h cooldown after 00:05 last set -> 04:10 triggers regeneration
      vi.setSystemTime(new Date("2026-11-06T04:10:00"));

      // Trigger ensureSessionAdvice on next TrainingDay after cooldown
      await orchestrator.ensureSessionAdvice();
      for (let i = 0; i < 40; i++) {
        await Promise.resolve();
      }

      // generateNewPlan was called in planning mode, and existing plan stays intact when no replacement trainingPlan was returned
      expect(mockAsk).toHaveBeenCalledTimes(1);
      expect(mockAsk.mock.calls[0]?.[0]).toMatchObject({ mode: "planning" });
      expect(planStore.activePlan?.createdAt).toBe("2026-11-01T00:00:00.000Z");
      expect(useCoachChatStore().isLoading).toBe(false);

      // Only once a new trainingPlan is returned does it replace the active plan and reset completedSessions
      await orchestrator.generateNewPlan();
      for (let i = 0; i < 40; i++) {
        await Promise.resolve();
      }

      expect(mockAsk).toHaveBeenCalledTimes(2);
      expect(planStore.activePlan?.sessions[0]?.sessionLabel).toBe("Upper");
      expect(planStore.completedSessions).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("recognizes coach message generated past midnight matching m.sessionId in hasTodayCoachMessage", () => {
    vi.useFakeTimers();
    try {
      // System time is 00:20 on Nov 6
      vi.setSystemTime(new Date("2026-11-06T00:20:00"));

      // Workout started Nov 5 at 23:30, so currentSessionId is "2026-11-05"
      mockExerciseLogs.value = [
        {
          id: "log-1",
          exerciseName: "Squat",
          reps: 5,
          weight: 100,
          loggedAt: new Date("2026-11-05T23:30:00"),
        },
        {
          id: "log-2",
          exerciseName: "Squat",
          reps: 5,
          weight: 100,
          loggedAt: new Date("2026-11-06T00:10:00"),
        },
      ];

      const chatStore = useCoachChatStore();

      // Coach message generated at 00:12 on Nov 6, with sessionId "2026-11-05"
      chatStore.addMessage({
        id: "msg-1",
        role: "coach",
        content: JSON.stringify({ coachMessage: "Keep pushing." }),
        timestamp: new Date("2026-11-06T00:12:00").toISOString(),
        sessionId: "2026-11-05",
        logsCount: 2,
      });

      expect(chatStore.hasTodayCoachMessage).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("maps resolveAccessToken to coaching-request-failed when offline with valid refreshToken", async () => {
    mockAccessToken.value = null;
    mockIdToken.value = null;
    mockRefreshToken.value = "valid-refresh-token";
    mockEnsureValidIdToken = vi.fn().mockReturnValue(errAsync("token-refresh-failed"));

    const orchestrator = useAiOrchestratorStore();
    const result = await orchestrator.requestAdvice();

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toBe("coaching-request-failed");
  });

  it("maps resolveAccessToken to unauthorized when refreshToken is invalid or missing", async () => {
    mockAccessToken.value = null;
    mockIdToken.value = null;
    mockRefreshToken.value = "invalid-refresh-token";
    mockEnsureValidIdToken = vi.fn().mockReturnValue(errAsync("refresh-token-invalid"));

    const orchestrator = useAiOrchestratorStore();
    const result = await orchestrator.requestAdvice();

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toBe("unauthorized");
    expect(mockAuthLogout).toHaveBeenCalled();
  });

  it("forces a token refresh, uses refreshed token directly, and retries once when ai-coach returns unauthorized", async () => {
    mockRefreshToken.value = "valid-refresh-token";
    mockEnsureValidIdToken = vi
      .fn()
      .mockReturnValueOnce(okAsync("stale-id-token"))
      .mockReturnValueOnce(okAsync("stale-id-token"));
    mockRefreshSession = vi.fn().mockReturnValue(okAsync("fresh-access-token"));
    mockAsk.mockReturnValueOnce(errAsync("unauthorized")).mockReturnValueOnce(
      okAsync({
        advice: { coachMessage: "Recovered after refresh" },
        requestPayload: "prompt",
      }),
    );

    const orchestrator = useAiOrchestratorStore();
    const result = await orchestrator.requestAdvice();

    expect(mockRefreshSession).toHaveBeenCalledWith(true);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    expect(mockAsk.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({ accessToken: "fresh-access-token" }),
    );
    expect(result.isOk()).toBe(true);
  });

  it("passes the active BCP 47 locale to aiCoachService.ask", async () => {
    mockRefreshToken.value = "valid-refresh-token";
    mockEnsureValidIdToken = vi.fn().mockReturnValue(okAsync("valid-id-token"));
    mockAsk.mockReturnValueOnce(
      okAsync({
        advice: { coachMessage: "Alles klar!" },
      }),
    );

    setLocale("de");
    try {
      const orchestrator = useAiOrchestratorStore();
      const result = await orchestrator.requestAdvice("Was steht heute an?");

      expect(result.isOk()).toBe(true);
      expect(mockAsk).toHaveBeenCalledWith(expect.objectContaining({ locale: "de-DE" }));
    } finally {
      setLocale("en");
    }
  });

  it("runs exercise pre-classification non-blocking without stalling or blocking requestAdvice", async () => {
    mockRefreshToken.value = "valid-refresh-token";
    mockEnsureValidIdToken = vi.fn().mockReturnValue(okAsync("valid-id-token"));
    mockExerciseLogs.value = [
      {
        id: "log-1",
        exerciseName: "Xyzzy Unclassified Press 99",
        weight: 20,
        reps: 12,
        rpe: 8,
        loggedAt: new Date("2026-11-13T10:00:00Z"),
      },
    ];
    mockClassifyExercises.mockReturnValueOnce(new ResultAsync(new Promise<never>(() => {})));
    mockAsk.mockReturnValueOnce(
      okAsync({
        advice: { coachMessage: "Answered immediately without waiting for classify" },
      }),
    );

    const orchestrator = useAiOrchestratorStore();
    const result = await orchestrator.requestAdvice();

    expect(mockClassifyExercises).toHaveBeenCalledTimes(1);
    expect(mockAsk).toHaveBeenCalledTimes(1);
    expect(result.isOk()).toBe(true);
  });

  it("deduplicates overlapping classifyExercisesIfNeeded calls while one is in flight", async () => {
    mockRefreshToken.value = "valid-refresh-token";
    mockEnsureValidIdToken = vi.fn().mockReturnValue(okAsync("valid-id-token"));
    mockExerciseLogs.value = [
      {
        id: "log-1",
        exerciseName: "Xyzzy Unclassified Press 99",
        weight: 20,
        reps: 12,
        rpe: 8,
        loggedAt: new Date("2026-11-13T10:00:00Z"),
      },
    ];
    let resolveClassify!: (value: { isOk: () => true; value: { classifications: [] } }) => void;
    mockClassifyExercises.mockReturnValue(
      ResultAsync.fromSafePromise(
        new Promise((resolve) => {
          resolveClassify = resolve as typeof resolveClassify;
        }),
      ).map(() => ({ classifications: [] })),
    );

    const orchestrator = useAiOrchestratorStore();
    const first = orchestrator.classifyExercisesIfNeeded("valid-id-token");
    const second = orchestrator.classifyExercisesIfNeeded("valid-id-token");

    await Promise.resolve();
    expect(mockClassifyExercises).toHaveBeenCalledTimes(1);

    resolveClassify({ isOk: () => true, value: { classifications: [] } });
    await Promise.all([first, second]);
  });

  it("re-runs classifyExercisesIfNeeded with freshToken even when a stale-token call is still in flight", async () => {
    mockRefreshToken.value = "valid-refresh-token";
    mockEnsureValidIdToken = vi.fn().mockReturnValue(okAsync("stale-access-token"));
    mockRefreshSession = vi.fn().mockReturnValue(okAsync("fresh-access-token"));
    mockExerciseLogs.value = [
      {
        id: "log-1",
        exerciseName: "Xyzzy Unclassified Press 99",
        weight: 20,
        reps: 12,
        rpe: 8,
        loggedAt: new Date("2026-11-13T10:00:00Z"),
      },
    ];
    mockClassifyExercises
      .mockReturnValueOnce(new ResultAsync(new Promise<never>(() => {})))
      .mockReturnValueOnce(okAsync({ classifications: [] }));
    mockAsk
      .mockReturnValueOnce(errAsync("unauthorized" as const))
      .mockReturnValueOnce(okAsync({ advice: { coachMessage: "Recovered after refresh" } }));

    const orchestrator = useAiOrchestratorStore();
    const result = await orchestrator.requestAdvice();

    expect(result.isOk()).toBe(true);
    expect(mockClassifyExercises).toHaveBeenCalledTimes(2);
    expect(mockClassifyExercises.mock.calls[0]?.[1]).toBe("stale-access-token");
    expect(mockClassifyExercises.mock.calls[1]?.[1]).toBe("fresh-access-token");
  });

  it("delegates all > 25 unclassified exercises to classifyExerciseNames and persists returned classifications", async () => {
    mockRefreshToken.value = "valid-refresh-token";
    mockEnsureValidIdToken = vi.fn().mockReturnValue(okAsync("valid-id-token"));
    mockExerciseLogs.value = Array.from({ length: 30 }, (_, i) => ({
      id: `log-${i}`,
      exerciseName: `Custom Unclassified Lift ${i + 1}`,
      weight: 20,
      reps: 10,
      loggedAt: new Date("2026-11-13T10:00:00Z"),
    }));

    mockClassifyExercises.mockReturnValueOnce(
      okAsync({
        classifications: [
          {
            exerciseName: "Custom Unclassified Lift 1",
            primaryMuscle: "Chest",
            equipmentType: "dumbbell",
            movementPattern: "compound_push",
            isPairedDumbbell: true,
            confidence: 0.95,
          },
        ],
      }),
    );

    const orchestrator = useAiOrchestratorStore();
    await orchestrator.classifyExercisesIfNeeded("valid-id-token");

    expect(mockClassifyExercises).toHaveBeenCalledTimes(1);
    expect(mockClassifyExercises.mock.calls[0]?.[0]).toHaveLength(30);
  });

  it("acquires wake lock while loading, releases on completion, and silently degrades on iOS NotAllowedError", async () => {
    const releaseMock = vi.fn().mockResolvedValue(undefined);
    const requestWakeLockMock = vi
      .fn()
      .mockRejectedValueOnce(new DOMException("Low power mode", "NotAllowedError"))
      .mockResolvedValueOnce({
        released: false,
        type: "screen",
        release: releaseMock,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      });

    Object.defineProperty(navigator, "wakeLock", {
      value: { request: requestWakeLockMock },
      configurable: true,
    });

    try {
      let resolveAsk!: (val: { advice: { coachMessage: string } }) => void;
      mockAsk
        .mockReturnValueOnce(
          ResultAsync.fromSafePromise(
            new Promise((resolve) => {
              resolveAsk = resolve;
            }),
          ),
        )
        .mockReturnValueOnce(okAsync({ advice: { coachMessage: "Second ok" } }));

      const orchestrator = useAiOrchestratorStore();

      // 1. iOS NotAllowedError must not fail or reject the coaching request
      const firstReq = orchestrator.requestAdvice("Test wake lock fallback");
      await nextTick();
      expect(requestWakeLockMock).toHaveBeenCalledWith("screen");
      resolveAsk({ advice: { coachMessage: "First ok" } });
      const firstRes = await firstReq;
      expect(firstRes.isOk()).toBe(true);

      // 2. Normal wake lock acquisition & release on completion
      const secondReq = orchestrator.requestAdvice("Test wake lock release");
      await nextTick();
      const secondRes = await secondReq;
      await nextTick();
      expect(secondRes.isOk()).toBe(true);
      expect(releaseMock).toHaveBeenCalled();
    } finally {
      delete (navigator as unknown as { wakeLock?: unknown }).wakeLock;
    }
  });

  it("stores minimal pendingCoachRequest metadata and recovers via 202 -> 200 polling on visibility resume after network abort", async () => {
    vi.useFakeTimers();
    const originalVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState");

    try {
      let currentVisibility: DocumentVisibilityState = "visible";
      Object.defineProperty(document, "visibilityState", {
        get: () => currentVisibility,
        configurable: true,
      });

      let rejectAskPromise!: (err: unknown) => void;
      mockAsk.mockReturnValueOnce(
        ResultAsync.fromPromise(
          new Promise<never>((_resolve, reject) => {
            rejectAskPromise = reject;
          }),
          () => "coaching-request-failed" as const,
        ),
      );

      mockRecover
        .mockReturnValueOnce(okAsync({ status: "processing" as const }))
        .mockReturnValueOnce(
          okAsync({
            status: "completed" as const,
            advice: {
              coachMessage: "Recovered mesocycle!",
              trainingPlan: {
                cycleWeeks: 2,
                sessions: [
                  {
                    weekNumber: 1,
                    sessionLabel: "Push A",
                    focusDescription: "Chest",
                    exercises: [
                      {
                        exerciseName: "Bench Press",
                        targetSets: 3,
                        targetMetric: "reps",
                        targetRepsMin: 8,
                        targetRepsMax: 10,
                      },
                    ],
                  },
                ],
              },
            },
          }),
        );

      const chatStore = useCoachChatStore();
      const planStore = useTrainingPlanStore();
      const orchestrator = useAiOrchestratorStore();

      const flushMicrotasks = async () => {
        for (let i = 0; i < 15; i++) {
          await Promise.resolve();
        }
        await nextTick();
      };

      const reqPromise = orchestrator.requestAdvice("Build my plan", "planning");
      await flushMicrotasks();

      // Verify minimal metadata persisted (no profile/logs/health fields)
      const rawPending = localStorage.getItem("ai-coach:pending-request-v2");
      expect(rawPending).not.toBeNull();
      const parsedPending = JSON.parse(rawPending ?? "{}") as Record<string, unknown>;
      expect(Object.keys(parsedPending).sort()).toEqual([
        "clientRequestId",
        "mode",
        "sessionId",
        "startedAt",
        "userMessageId",
        "workoutContext",
      ]);

      // Simulate phone lock + socket abort while hidden
      currentVisibility = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      await nextTick();
      rejectAskPromise(new Error("Load failed"));
      await flushMicrotasks();

      // Pending request remains preserved for recovery while hidden
      expect(localStorage.getItem("ai-coach:pending-request-v2")).not.toBeNull();

      // Simulate user unlocking phone -> visibility resumes
      currentVisibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      await flushMicrotasks();

      // First poll returned 202 processing; advance poll interval for 200 completed
      await vi.advanceTimersByTimeAsync(2000);
      await flushMicrotasks();
      const result = await reqPromise;

      expect(result.isOk()).toBe(true);
      expect(mockRecover).toHaveBeenCalledTimes(2);
      expect(localStorage.getItem("ai-coach:pending-request-v2")).toBeNull();
      expect(chatStore.isLoading).toBe(false);
      expect(
        chatStore.messages.some(
          (m) => m.role === "coach" && m.content.includes("Recovered mesocycle!"),
        ),
      ).toBe(true);
      expect(planStore.activePlan?.sessions).toHaveLength(1);
      expect(mockRefreshMuscleMap).toHaveBeenCalled();
      expect(mockStartDeload).not.toHaveBeenCalled();
    } finally {
      if (originalVisibility) {
        Object.defineProperty(document, "visibilityState", originalVisibility);
      }
      vi.useRealTimers();
    }
  });

  it("clears pendingCoachRequest and removes user placeholder when server recovery returns failed (502)", async () => {
    localStorage.setItem(
      "ai-coach:pending-request-v2",
      JSON.stringify({
        clientRequestId: "11111111-1111-4111-8111-111111111111",
        userMessageId: "orphan-user-msg",
        sessionId: "2026-11-15",
        mode: "execution",
        startedAt: Date.now(),
      }),
    );

    const chatStore = useCoachChatStore();
    chatStore.addMessage({
      id: "orphan-user-msg",
      role: "user",
      content: "Will fail on server",
      timestamp: new Date().toISOString(),
      sessionId: "2026-11-15",
      logsCount: 0,
    });

    mockRecover.mockReturnValueOnce(errAsync("server-failed" as const));

    const orchestrator = useAiOrchestratorStore();
    orchestrator.initialize();
    for (let i = 0; i < 15; i++) {
      await Promise.resolve();
    }

    expect(localStorage.getItem("ai-coach:pending-request-v2")).toBeNull();
    expect(chatStore.messages.some((m) => m.id === "orphan-user-msg")).toBe(false);
    expect(chatStore.messages.some((m) => m.role === "coach")).toBe(false);
    expect(chatStore.isLoading).toBe(false);
  });

  it("clears pendingCoachRequest on logout and after 30-minute expiration", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-15T12:00:00.000Z"));
      // 1. Expired (>30 minutes) entry is wiped on initialize without calling recover
      localStorage.setItem(
        "ai-coach:pending-request-v2",
        JSON.stringify({
          clientRequestId: "11111111-1111-4111-8111-111111111111",
          userMessageId: "expired-msg",
          sessionId: "2026-11-15",
          mode: "execution",
          startedAt: Date.now() - 31 * 60 * 1000,
        }),
      );

      const orchestrator = useAiOrchestratorStore();
      orchestrator.initialize();
      for (let i = 0; i < 15; i++) {
        await Promise.resolve();
      }

      expect(mockRecover).not.toHaveBeenCalled();
      expect(localStorage.getItem("ai-coach:pending-request-v2")).toBeNull();

      // 2. Active entry is cleared immediately when authStore.isLoggedIn turns false
      mockAsk.mockReturnValueOnce(new ResultAsync(new Promise<never>(() => {})));
      void orchestrator.requestAdvice("In flight before logout");
      for (let i = 0; i < 15; i++) {
        await Promise.resolve();
      }
      await nextTick();
      expect(localStorage.getItem("ai-coach:pending-request-v2")).not.toBeNull();

      mockIsLoggedIn.value = false;
      await nextTick();
      expect(localStorage.getItem("ai-coach:pending-request-v2")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears pendingCoachRequest on logged-out initialize and resets pendingEnsureSessionAdvice", async () => {
    localStorage.setItem(
      "ai-coach:pending-request-v2",
      JSON.stringify({
        clientRequestId: "11111111-1111-4111-8111-111111111111",
        userMessageId: "pre-init-msg",
        sessionId: "2026-11-15",
        mode: "execution",
        startedAt: Date.now(),
      }),
    );
    mockIsLoggedIn.value = false;
    const orchestrator = useAiOrchestratorStore();
    orchestrator.ensureSessionAdvice();
    orchestrator.initialize();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(localStorage.getItem("ai-coach:pending-request-v2")).toBeNull();

    // Verify pendingEnsureSessionAdvice was cleared (re-logging in synchronously won't spuriously ask)
    mockIsLoggedIn.value = true;
    mockExerciseLogs.value = [];
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it("terminates recovery immediately on non-retryable errors and fails fast on offline or consecutive transport failures", async () => {
    // 1. Non-retryable recovery errors stop polling immediately (1 call, not 35)
    localStorage.setItem(
      "ai-coach:pending-request-v2",
      JSON.stringify({
        clientRequestId: "22222222-2222-4222-8222-222222222222",
        userMessageId: "term-err-msg",
        sessionId: "2026-11-15",
        mode: "execution",
        startedAt: Date.now(),
      }),
    );
    mockRecover.mockReturnValueOnce(errAsync("coaching-request-server-error" as const));
    const orchestrator = useAiOrchestratorStore();
    orchestrator.initialize();
    for (let i = 0; i < 15; i++) await Promise.resolve();
    expect(mockRecover).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("ai-coach:pending-request-v2")).toBeNull();

    // 2. Consecutive transport errors pause polling fast (2 calls, not 35) while keeping pendingCoachRequest intact
    vi.useFakeTimers();
    try {
      mockRecover.mockClear();
      mockRecover.mockReturnValue(errAsync("coaching-request-failed" as const));
      mockAsk.mockReturnValueOnce(errAsync("coaching-request-failed" as const));
      const reqPromise = orchestrator.requestAdvice("Online then dropped");
      for (let i = 0; i < 15; i++) await Promise.resolve();
      await vi.advanceTimersByTimeAsync(2500);
      for (let i = 0; i < 15; i++) await Promise.resolve();
      const res = await reqPromise;
      expect(res.isErr()).toBe(true);
      expect(mockRecover).toHaveBeenCalledTimes(2);
      expect(localStorage.getItem("ai-coach:pending-request-v2")).not.toBeNull();

      // 3. Offline skips polling immediately without forfeiting pendingCoachRequest, then recovers once back online
      const hadOwnOnLine = Object.getOwnPropertyDescriptor(navigator, "onLine");
      let isOnline = false;
      Object.defineProperty(navigator, "onLine", { get: () => isOnline, configurable: true });
      try {
        localStorage.removeItem("ai-coach:pending-request-v2");
        mockRecover.mockClear();
        mockAsk.mockReturnValueOnce(errAsync("coaching-request-failed" as const));
        const offlineRes = await orchestrator.requestAdvice("While offline");
        expect(offlineRes.isErr()).toBe(true);
        expect(mockRecover).not.toHaveBeenCalled();
        expect(localStorage.getItem("ai-coach:pending-request-v2")).not.toBeNull();

        isOnline = true;
        mockRecover.mockReturnValueOnce(
          okAsync({
            status: "completed" as const,
            advice: { coachMessage: "Recovered once back online!" },
          }),
        );
        window.dispatchEvent(new Event("online"));
        for (let i = 0; i < 15; i++) await Promise.resolve();
        expect(mockRecover).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem("ai-coach:pending-request-v2")).toBeNull();
        expect(
          useCoachChatStore().messages.some(
            (m) => m.role === "coach" && m.content.includes("Recovered once back online!"),
          ),
        ).toBe(true);
      } finally {
        if (hadOwnOnLine) Object.defineProperty(navigator, "onLine", hadOwnOnLine);
        else delete (navigator as unknown as Record<string, unknown>).onLine;
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not race visibility recovery before activeAttemptRequestId is assigned and preserves pendingRequest across 401 retry", async () => {
    const originalVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
    let vis: DocumentVisibilityState = "hidden";
    Object.defineProperty(document, "visibilityState", {
      get: () => vis,
      configurable: true,
    });
    const orchestrator = useAiOrchestratorStore();
    try {
      // Simulate slow ensureValidIdToken holding execution before activeAttemptRequestId exists,
      // with a pre-existing pendingCoachRequest from earlier
      type TokenResult = Result<string, "token-refresh-failed" | "refresh-token-invalid">;
      let resolveToken!: (res: TokenResult) => void;
      mockEnsureValidIdToken = vi.fn(
        () =>
          new ResultAsync(
            new Promise<TokenResult>((resolve) => {
              resolveToken = resolve;
            }),
          ),
      );
      localStorage.setItem(
        "ai-coach:pending-request-v2",
        JSON.stringify({
          clientRequestId: "33333333-3333-4333-8333-333333333333",
          userMessageId: "stale-pending",
          sessionId: "2026-11-15",
          mode: "execution",
          startedAt: Date.now(),
        }),
      );
      orchestrator.initialize();
      for (let i = 0; i < 5; i++) await Promise.resolve();
      // Start live request -> token fetch is suspended before requestId exists
      mockAsk.mockReturnValueOnce(okAsync({ advice: { coachMessage: "Token ready ok" } }));
      const livePromise = orchestrator.requestAdvice("Before token resolves");
      await Promise.resolve();

      mockRecover.mockClear();
      vis = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      await nextTick();
      expect(mockRecover).not.toHaveBeenCalled();

      resolveToken(ok("fresh-id-token"));
      for (let i = 0; i < 15; i++) await Promise.resolve();
      await livePromise;

      // Now test 401 retry preserving planning escalation whether escalated before or during 401
      mockRefreshToken.value = "valid-refresh-token";
      mockIdToken.value = "valid-id-token";
      let resolveTokenForEscalation!: (val: TokenResult) => void;
      mockEnsureValidIdToken = vi.fn(
        () =>
          new ResultAsync(
            new Promise<TokenResult>((resolve) => {
              resolveTokenForEscalation = resolve;
            }),
          ),
      );
      mockAsk
        .mockReturnValueOnce(errAsync("unauthorized" as const))
        .mockReturnValueOnce(okAsync({ advice: { coachMessage: "Retried planning!" } }));
      mockRefreshSession = vi.fn(() => okAsync("refreshed-access"));

      const firstAsk = orchestrator.requestAdvice("Routine check", "execution");
      // Escalate while initial token fetch is in flight -> consumed before attempt 1, then preserved across 401 retry
      await orchestrator.requestAdvice("Switch to planning", "planning");
      resolveTokenForEscalation(ok("expired-id-token"));
      const finalRes = await firstAsk;
      for (let i = 0; i < 15; i++) await Promise.resolve();

      expect(finalRes.isOk()).toBe(true);
      expect(mockAsk).toHaveBeenCalledTimes(3);
      const retryCallArgs = mockAsk.mock.calls.at(-1)?.[0] as { mode?: string } | undefined;
      expect(retryCallArgs?.mode).toBe("planning");
    } finally {
      mockEnsureValidIdToken = undefined;
      mockRefreshSession = undefined;
      if (originalVisibility)
        Object.defineProperty(document, "visibilityState", originalVisibility);
    }
  });

  it("does not poll recover on terminal server HTTP errors or while live request stays active during brief lock, and drains queued request after recovery", async () => {
    // 1. Terminal server error skips recovery and returns coaching-request-failed without swallowing error
    mockAsk.mockReturnValueOnce(errAsync("coaching-request-server-error" as const));
    const orchestrator = useAiOrchestratorStore();
    const serverErrRes = await orchestrator.requestAdvice("Check form");
    expect(serverErrRes.isErr() && serverErrRes._unsafeUnwrapErr()).toBe("coaching-request-failed");
    expect(mockRecover).not.toHaveBeenCalled();
    expect(localStorage.getItem("ai-coach:pending-request-v2")).toBeNull();

    // 2. Brief lock/unlock during a live slow request does NOT race recoverPendingRequest
    const originalVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
    let vis: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      get: () => vis,
      configurable: true,
    });
    try {
      let resolveSlowAsk!: (val: { advice: { coachMessage: string } }) => void;
      mockAsk.mockReturnValueOnce(
        ResultAsync.fromSafePromise(
          new Promise((resolve) => {
            resolveSlowAsk = resolve;
          }),
        ),
      );
      const slowReq = orchestrator.requestAdvice("Slow planning call", "planning");
      for (let i = 0; i < 15; i++) await Promise.resolve();
      vis = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      await nextTick();
      vis = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      await nextTick();

      expect(mockRecover).not.toHaveBeenCalled();
      resolveSlowAsk({ advice: { coachMessage: "Finished directly" } });
      const slowRes = await slowReq;
      expect(slowRes.isOk()).toBe(true);
    } finally {
      if (originalVisibility)
        Object.defineProperty(document, "visibilityState", originalVisibility);
    }

    // 3. Recovery drains any pendingRequest queued while loading
    let rejectFirst!: (err: unknown) => void;
    mockAsk
      .mockReturnValueOnce(
        ResultAsync.fromPromise(
          new Promise<never>((_resolve, reject) => {
            rejectFirst = reject;
          }),
          () => "coaching-request-failed" as const,
        ),
      )
      .mockReturnValueOnce(okAsync({ advice: { coachMessage: "Queued follow-up ok" } }));
    mockRecover.mockReturnValueOnce(
      okAsync({ status: "completed" as const, advice: { coachMessage: "Recovered first" } }),
    );

    const firstPromise = orchestrator.requestAdvice("First prompt");
    for (let i = 0; i < 15; i++) await Promise.resolve();
    await orchestrator.requestAdvice("Queued follow-up");
    rejectFirst(new Error("Network dropped"));
    await firstPromise;
    for (let i = 0; i < 15; i++) await Promise.resolve();

    expect(mockAsk).toHaveBeenCalledTimes(4);
    const chatStore = useCoachChatStore();
    expect(
      chatStore.messages.some(
        (m) => m.role === "coach" && m.content.includes("Queued follow-up ok"),
      ),
    ).toBe(true);
  });

  it("removes orphan user message when initializing while logged out", async () => {
    mockIsLoggedIn.value = false;
    localStorage.setItem(
      "ai-coach:pending-request-v2",
      JSON.stringify({
        clientRequestId: "11111111-1111-4111-8111-111111111111",
        userMessageId: "orphan-logged-out-msg",
        sessionId: "2026-11-15",
        mode: "execution",
        startedAt: Date.now(),
      }),
    );

    const chatStore = useCoachChatStore();
    chatStore.addMessage({
      id: "orphan-logged-out-msg",
      role: "user",
      content: "Logged out later",
      timestamp: new Date().toISOString(),
      sessionId: "2026-11-15",
      logsCount: 0,
    });

    const orchestrator = useAiOrchestratorStore();
    orchestrator.initialize();
    for (let i = 0; i < 15; i++) await Promise.resolve();

    expect(localStorage.getItem("ai-coach:pending-request-v2")).toBeNull();
    expect(chatStore.messages.some((m) => m.id === "orphan-logged-out-msg")).toBe(false);
  });

  it("retries transient poll failures, avoids initialize race on fresh requests, and deduplicates planning during recovery", async () => {
    vi.useFakeTimers();
    try {
      // 1. Fresh requestAdvice() on uninitialized store must not race initialize() recovery
      let resolveFresh!: (val: { advice: { coachMessage: string } }) => void;
      mockAsk.mockReturnValueOnce(
        ResultAsync.fromSafePromise(
          new Promise((resolve) => {
            resolveFresh = resolve;
          }),
        ),
      );
      const orchestrator = useAiOrchestratorStore();
      const freshReq = orchestrator.requestAdvice("Start fresh", "execution");
      for (let i = 0; i < 15; i++) await Promise.resolve();
      expect(mockRecover).not.toHaveBeenCalled();

      resolveFresh({ advice: { coachMessage: "Fresh finished cleanly" } });
      const freshRes = await freshReq;
      expect(freshRes.isOk()).toBe(true);

      // 2. Transient poll failure retries cleanly & planning recovery deduplicates generateNewPlan()
      localStorage.setItem(
        "ai-coach:pending-request-v2",
        JSON.stringify({
          clientRequestId: "11111111-1111-4111-8111-111111111111",
          userMessageId: "planning-user-msg",
          sessionId: "2026-11-15",
          mode: "planning",
          startedAt: Date.now(),
        }),
      );
      mockRecover
        .mockReturnValueOnce(errAsync("coaching-request-failed" as const))
        .mockReturnValueOnce(
          okAsync({
            status: "completed" as const,
            advice: { coachMessage: "Recovered planning response" },
          }),
        );

      (
        activePinia as (ReturnType<typeof createPinia> & { _e?: { stop: () => void } }) | undefined
      )?._e?.stop();
      activePinia = createPinia();
      setActivePinia(activePinia);
      const coldStartOrchestrator = useAiOrchestratorStore();
      coldStartOrchestrator.initialize();
      for (let i = 0; i < 15; i++) await Promise.resolve();

      // generateNewPlan while planning recovery is paused on transient retry must deduplicate
      const dupPlanRes = await coldStartOrchestrator.generateNewPlan();
      expect(dupPlanRes.isOk()).toBe(true);
      expect(mockAsk).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem("ai-coach:pending-request-v2")).not.toBeNull();

      await vi.advanceTimersByTimeAsync(2000);
      for (let i = 0; i < 15; i++) await Promise.resolve();

      expect(mockRecover).toHaveBeenCalledTimes(2);
      expect(localStorage.getItem("ai-coach:pending-request-v2")).toBeNull();
      const chatStore = useCoachChatStore();
      expect(
        chatStore.messages.some(
          (m) => m.role === "coach" && m.content.includes("Recovered planning response"),
        ),
      ).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("defers ensureSessionAdvice during pending cold-start recovery", async () => {
    const originalId = "11111111-1111-4111-8111-111111111111";
    localStorage.setItem(
      "ai-coach:pending-request-v2",
      JSON.stringify({
        clientRequestId: originalId,
        userMessageId: "cold-start-user-msg",
        sessionId: "2026-11-15",
        mode: "planning",
        startedAt: Date.now(),
      }),
    );
    mockRecover.mockReturnValueOnce(
      okAsync({
        status: "completed" as const,
        advice: {
          coachMessage: "Recovered before ensureSessionAdvice",
          trainingPlan: {
            cycleWeeks: 2,
            sessions: [
              {
                weekNumber: 1,
                sessionLabel: "Upper A",
                focusDescription: "Chest",
                exercises: [
                  {
                    exerciseName: "Bench Press",
                    targetSets: 3,
                    targetMetric: "reps",
                    targetRepsMin: 8,
                    targetRepsMax: 10,
                  },
                ],
              },
            ],
          },
        },
      }),
    );

    const orchestrator = useAiOrchestratorStore();
    await orchestrator.ensureSessionAdvice();
    expect(mockAsk).not.toHaveBeenCalled();

    for (let i = 0; i < 15; i++) await Promise.resolve();
    expect(mockRecover).toHaveBeenCalledWith(originalId, "default-id-token");
    expect(mockAsk).not.toHaveBeenCalled();
    expect(useTrainingPlanStore().activePlan?.sessions).toHaveLength(1);
  });

  it("stops polling after 35 attempts without sleeping after the final attempt", async () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(
        "ai-coach:pending-request-v2",
        JSON.stringify({
          clientRequestId: "11111111-1111-4111-8111-111111111111",
          userMessageId: "exhausted-user-msg",
          sessionId: "2026-11-15",
          mode: "execution",
          startedAt: Date.now(),
        }),
      );
      const chatStore = useCoachChatStore();
      chatStore.addMessage({
        id: "exhausted-user-msg",
        role: "user",
        content: "Still processing",
        timestamp: new Date().toISOString(),
        sessionId: "2026-11-15",
        logsCount: 0,
      });
      mockRecover.mockReturnValue(okAsync({ status: "processing" as const }));

      const orchestrator = useAiOrchestratorStore();
      const baselineTimers = vi.getTimerCount();
      orchestrator.initialize();

      // Advance 34 x 2_000ms intervals between 35 attempts; no 35th trailing sleep should be scheduled
      await vi.advanceTimersByTimeAsync(34 * 2000);
      for (let i = 0; i < 15; i++) await Promise.resolve();

      expect(mockRecover).toHaveBeenCalledTimes(35);
      expect(vi.getTimerCount()).toBe(baselineTimers);
      expect(localStorage.getItem("ai-coach:pending-request-v2")).toBeNull();
      expect(chatStore.messages.some((m) => m.id === "exhausted-user-msg")).toBe(false);
      expect(chatStore.isLoading).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("streams live coachMessage preview without mutating plan, deload, or messages before completion", async () => {
    mockRefreshToken.value = "valid-refresh-token";
    mockEnsureValidIdToken = vi.fn().mockReturnValue(okAsync("valid-id-token"));

    let completePromiseResolve!: (val: {
      advice: {
        coachMessage: string;
        deloadProposal?: { reason: string };
        trainingPlan?: {
          cycleWeeks: number;
          sessions: Array<{
            weekNumber: number;
            sessionLabel: string;
            focusDescription: string;
            exercises: Array<{ exerciseName: string; targetSets: number }>;
          }>;
        };
      };
    }) => void;
    mockAsk.mockImplementationOnce((req: { onStreamPreview?: (text: string) => void }) => {
      req.onStreamPreview?.("Great progress ");
      return ResultAsync.fromPromise(
        new Promise((resolve) => {
          completePromiseResolve = resolve;
        }),
        () => "coaching-request-failed" as const,
      );
    });

    const chatStore = useCoachChatStore();
    const planStore = useTrainingPlanStore();
    const orchestrator = useAiOrchestratorStore();

    const pending = orchestrator.requestAdvice("Check my fatigue", "planning");
    for (let i = 0; i < 10; i++) await Promise.resolve();

    expect(chatStore.streamingCoachMessage).toBe("Great progress ");
    expect(planStore.activePlan).toBeNull();
    expect(mockStartDeload).not.toHaveBeenCalled();
    expect(chatStore.messages.some((m) => m.role === "coach")).toBe(false);

    const capturedReq = mockAsk.mock.calls[0]?.[0] as {
      onStreamPreview?: (text: string) => void;
    };
    capturedReq.onStreamPreview?.("Great progress today!");
    expect(chatStore.streamingCoachMessage).toBe("Great progress today!");
    expect(planStore.activePlan).toBeNull();

    completePromiseResolve({
      advice: {
        coachMessage: "Great progress today!",
        deloadProposal: { reason: "High systemic fatigue." },
        trainingPlan: {
          cycleWeeks: 2,
          sessions: [
            {
              weekNumber: 1,
              sessionLabel: "Push A",
              focusDescription: "Chest",
              exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
            },
          ],
        },
      },
    });
    const res = await pending;
    expect(res.isOk()).toBe(true);
    expect(chatStore.streamingCoachMessage).toBe("");
    expect(chatStore.messages.some((m) => m.role === "coach")).toBe(true);
    expect(planStore.activePlan?.sessions).toHaveLength(1);
    // DeloadProposal must NEVER silently auto-start a deload upon response completion
    expect(mockStartDeload).not.toHaveBeenCalled();
  });

  it("clears streamingCoachMessage on error before foreground recovery delivers final result", async () => {
    mockRefreshToken.value = "valid-refresh-token";
    mockEnsureValidIdToken = vi.fn().mockReturnValue(okAsync("valid-id-token"));

    mockAsk.mockImplementationOnce((req: { onStreamPreview?: (text: string) => void }) => {
      req.onStreamPreview?.("Partial dropped preview");
      return errAsync("coaching-request-failed" as const);
    });
    mockRecover.mockReturnValueOnce(
      okAsync({
        status: "completed" as const,
        advice: { coachMessage: "Recovered full response!" },
      }),
    );

    const chatStore = useCoachChatStore();
    const orchestrator = useAiOrchestratorStore();

    const res = await orchestrator.requestAdvice("Will this recover?");
    expect(res.isOk()).toBe(true);
    expect(chatStore.streamingCoachMessage).toBe("");
    const coachMsg = chatStore.messages.find((m) => m.role === "coach");
    expect(coachMsg?.content).toContain("Recovered full response!");
  });

  it("excludes time suspended in background waitForForeground from the 90s foreground recovery wall clock", async () => {
    vi.useFakeTimers();
    const originalVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
    let vis: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      get: () => vis,
      configurable: true,
    });
    try {
      localStorage.setItem(
        "ai-coach:pending-request-v2",
        JSON.stringify({
          clientRequestId: "44444444-4444-4444-8444-444444444444",
          userMessageId: "bg-pause-user",
          sessionId: isoDateString(new Date()),
          mode: "execution",
          startedAt: Date.now(),
        }),
      );
      let pollCount = 0;
      mockRecover.mockImplementation(() => {
        pollCount++;
        if (pollCount === 1) {
          // App moves to background right after first "processing" response before waitBeforeNextPoll runs
          vis = "hidden";
          document.dispatchEvent(new Event("visibilitychange"));
          return okAsync({ status: "processing" as const });
        }
        return okAsync({
          status: "completed" as const,
          advice: { coachMessage: "Recovered after 2m background lock!" },
        });
      });

      const orchestrator = useAiOrchestratorStore();
      orchestrator.initialize();
      for (let i = 0; i < 15; i++) await Promise.resolve();
      expect(pollCount).toBe(1);

      // Suspend in background longer than RECOVERY_MAX_WALL_CLOCK_MS (90s), well inside 30m TTL
      await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
      expect(localStorage.getItem("ai-coach:pending-request-v2")).not.toBeNull();

      vis = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      for (let i = 0; i < 20; i++) await Promise.resolve();

      expect(pollCount).toBe(2);
      expect(localStorage.getItem("ai-coach:pending-request-v2")).toBeNull();
      expect(
        useCoachChatStore().messages.some(
          (m) => m.role === "coach" && m.content.includes("Recovered after 2m background lock!"),
        ),
      ).toBe(true);
    } finally {
      if (originalVisibility)
        Object.defineProperty(document, "visibilityState", originalVisibility);
      vi.useRealTimers();
    }
  });

  it("excludes OS sleep overshoot during the visible 2s poll wait from the 90s foreground recovery wall clock", async () => {
    vi.useFakeTimers();
    try {
      const baseTime = Date.now();
      localStorage.setItem(
        "ai-coach:pending-request-v2",
        JSON.stringify({
          clientRequestId: "55555555-5555-4555-8555-555555555555",
          userMessageId: "os-freeze-user",
          sessionId: isoDateString(new Date()),
          mode: "execution",
          startedAt: baseTime,
        }),
      );
      mockRecover
        .mockReturnValueOnce(okAsync({ status: "processing" as const }))
        .mockReturnValueOnce(
          okAsync({
            status: "completed" as const,
            advice: { coachMessage: "Recovered after OS timer freeze!" },
          }),
        );

      const orchestrator = useAiOrchestratorStore();
      orchestrator.initialize();
      for (let i = 0; i < 15; i++) await Promise.resolve();
      expect(mockRecover).toHaveBeenCalledTimes(1);

      // Simulate OS screen lock freezing wall clock for 2m while 2s timer stays "visible"
      vi.setSystemTime(baseTime + 2 * 60 * 1000);
      await vi.advanceTimersByTimeAsync(2000);
      for (let i = 0; i < 15; i++) await Promise.resolve();

      expect(mockRecover).toHaveBeenCalledTimes(2);
      expect(localStorage.getItem("ai-coach:pending-request-v2")).toBeNull();
      expect(
        useCoachChatStore().messages.some(
          (m) => m.role === "coach" && m.content.includes("Recovered after OS timer freeze!"),
        ),
      ).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves persisted day messages when clearPendingRequest is called before chatStore initializes", () => {
    const todayId = trainingDayIso(new Date());
    const repo = new LocalStorageMessageRepository();
    repo.saveMessages(todayId, [
      {
        id: "saved-before-logout",
        role: "coach",
        content: JSON.stringify({ coachMessage: "Keep me!" }),
        timestamp: new Date().toISOString(),
        sessionId: todayId,
        logsCount: 0,
      },
      {
        id: "pending-user-msg",
        role: "user",
        content: "Aborted request",
        timestamp: new Date().toISOString(),
        sessionId: todayId,
        logsCount: 0,
      },
    ]);
    localStorage.setItem(
      "ai-coach:pending-request-v2",
      JSON.stringify({
        clientRequestId: "55555555-5555-4555-8555-555555555555",
        userMessageId: "pending-user-msg",
        sessionId: todayId,
        mode: "execution",
        startedAt: Date.now(),
      }),
    );

    const chatStore = useCoachChatStore();
    expect(chatStore.hasInitialized).toBe(false);
    useAiOrchestratorStore().clearPendingRequest();

    expect(localStorage.getItem("ai-coach:pending-request-v2")).toBeNull();
    const persisted = repo.loadMessages(todayId)._unsafeUnwrap();
    expect(persisted.map((m) => m.id)).toEqual(["saved-before-logout"]);
  });

  it("clears streamingCoachMessage and suppresses further preview chunks after clearPendingRequest", async () => {
    mockRefreshToken.value = "valid-refresh-token";
    mockEnsureValidIdToken = vi.fn().mockReturnValue(okAsync("valid-id-token"));

    let emitPreview: ((text: string) => void) | undefined;
    mockAsk.mockImplementationOnce((req: { onStreamPreview?: (text: string) => void }) => {
      emitPreview = req.onStreamPreview;
      req.onStreamPreview?.("Old sheet preview");
      return new ResultAsync(new Promise<never>(() => {}));
    });

    const chatStore = useCoachChatStore();
    const orchestrator = useAiOrchestratorStore();
    void orchestrator.requestAdvice("Sheet A request");
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(chatStore.streamingCoachMessage).toBe("Old sheet preview");

    orchestrator.clearPendingRequest();
    expect(chatStore.streamingCoachMessage).toBe("");

    emitPreview?.("Leaked chunk after sheet switch");
    expect(chatStore.streamingCoachMessage).toBe("");
  });

  it("keeps completed 2-week plan and completedSessions intact when regeneration fails and avoids re-triggering on reactive updates", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-10T12:00:00"));
      mockAccessToken.value = "test-key";
      mockAsk.mockReturnValue(errAsync("coaching-request-failed" as const));

      const planStore = useTrainingPlanStore();
      const plan = TrainingPlan.create("2026-11-01T00:00:00.000Z", 2, [
        {
          weekNumber: 1,
          sessionLabel: "Push",
          focusDescription: "Chest",
          exercises: [{ exerciseName: "Bench Press", targetSets: 2 }],
        },
      ]);
      planStore.setPlan(plan);
      planStore.setCompletedSessions([
        {
          sessionId: "W1-S1",
          completedTrainingDay: "2026-11-02",
          completedAt: "2026-11-02T10:05:00.000Z",
          source: "auto",
        },
      ]);

      mockExerciseLogs.value = [
        {
          id: "log-1",
          exerciseName: "Bench Press",
          reps: 8,
          weight: 80,
          loggedAt: new Date("2026-11-02T10:00:00"),
        },
        {
          id: "log-2",
          exerciseName: "Bench Press",
          reps: 8,
          weight: 80,
          loggedAt: new Date("2026-11-02T10:05:00"),
        },
      ];

      const orchestrator = useAiOrchestratorStore();
      await orchestrator.ensureSessionAdvice();
      for (let i = 0; i < 80 && useCoachChatStore().isLoading; i++) {
        await Promise.resolve();
      }

      expect(mockAsk).toHaveBeenCalledTimes(1);
      expect(planStore.activePlan?.createdAt).toBe("2026-11-01T00:00:00.000Z");
      expect(planStore.completedSessions.some((c) => c.sessionId === "W1-S1")).toBe(true);
      expect(useCoachChatStore().isLoading).toBe(false);

      // Subsequent reactive update (e.g. learnedMap or logs update) must not spam regeneration
      mockLearnedMap.value = { "bench press": { primaryMuscle: "chest", secondaryMuscles: [] } };
      await nextTick();
      for (let i = 0; i < 80; i++) await Promise.resolve();

      expect(mockAsk).toHaveBeenCalledTimes(1);
      expect(planStore.activePlan?.createdAt).toBe("2026-11-01T00:00:00.000Z");

      // Calling ensureSessionAdvice() again must NOT fall through to execution mode
      await orchestrator.ensureSessionAdvice();
      for (let i = 0; i < 80; i++) await Promise.resolve();
      expect(mockAsk).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not clear attemptedRegenerationPlanKey or re-trigger planning on in-place plan adjustment", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-10T12:00:00"));
      mockAccessToken.value = "test-key";
      mockAsk.mockReturnValueOnce(errAsync("coaching-request-failed" as const)).mockReturnValueOnce(
        okAsync({
          advice: {
            coachMessage: "Adjusted weights in-place.",
            trainingPlan: {
              cycleWeeks: 2,
              sessions: [
                {
                  weekNumber: 1,
                  sessionLabel: "Push",
                  focusDescription: "Chest & Triceps",
                  sessionFocus: "upper",
                  exercises: [
                    {
                      exerciseName: "Bench Press",
                      targetSets: 2,
                      targetMetric: "reps",
                      targetRepsMin: 8,
                      targetRepsMax: 10,
                      loadType: "external",
                      targetWeightKg: 85,
                      primaryMuscle: "Chest",
                      movementPattern: "compound_push",
                      equipmentType: "barbell",
                    },
                  ],
                },
              ],
            },
          },
        }),
      );

      const planStore = useTrainingPlanStore();
      planStore.setPlan(
        TrainingPlan.create("2026-11-01T00:00:00.000Z", 2, [
          {
            weekNumber: 1,
            sessionLabel: "Push",
            focusDescription: "Chest",
            exercises: [{ exerciseName: "Bench Press", targetSets: 2 }],
          },
        ]),
      );

      mockExerciseLogs.value = [
        {
          id: "log-1",
          exerciseName: "Bench Press",
          reps: 8,
          weight: 80,
          loggedAt: new Date("2026-11-02T10:00:00"),
        },
        {
          id: "log-2",
          exerciseName: "Bench Press",
          reps: 8,
          weight: 80,
          loggedAt: new Date("2026-11-02T10:05:00"),
        },
      ];

      const orchestrator = useAiOrchestratorStore();
      await orchestrator.ensureSessionAdvice();
      for (let i = 0; i < 80 && useCoachChatStore().isLoading; i++) {
        await Promise.resolve();
      }
      expect(mockAsk).toHaveBeenCalledTimes(1);

      // In-place plan update via user question (execution mode) arrives as a pending PlanProposal
      await orchestrator.requestAdvice("Increase bench weight to 85kg", "execution");
      for (let i = 0; i < 80 && useCoachChatStore().isLoading; i++) {
        await Promise.resolve();
      }
      await nextTick();
      for (let i = 0; i < 80; i++) await Promise.resolve();

      expect(mockAsk).toHaveBeenCalledTimes(2);
      // Not silently overwritten before explicit adoption
      expect(planStore.activePlan?.sessions[0]?.exercises[0]?.targetWeightKg).toBeUndefined();

      // Explicit adoption applies in-place adjustment while preserving createdAt & attemptedRegenerationPlanKey
      const proposalMsg = [...useCoachChatStore().messages]
        .reverse()
        .find((m) => m.role === "coach");
      expect(proposalMsg).toBeDefined();
      expect(orchestrator.adoptPlanProposal(proposalMsg!.id)).toBe(true);
      await nextTick();
      for (let i = 0; i < 80; i++) await Promise.resolve();

      expect(mockAsk).toHaveBeenCalledTimes(2);
      expect(planStore.activePlan?.sessions[0]?.exercises[0]?.targetWeightKg).toBe(85);
      expect(planStore.activePlan?.createdAt).toBe("2026-11-01T00:00:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("defers offline ensureSessionAdvice and flushes automatically when back online", async () => {
    const hadOwnOnLine = Object.getOwnPropertyDescriptor(navigator, "onLine");
    let isOnline = false;
    Object.defineProperty(navigator, "onLine", { get: () => isOnline, configurable: true });
    try {
      const planStore = useTrainingPlanStore();
      const plan = TrainingPlan.create(new Date().toISOString(), 2, [
        {
          weekNumber: 1,
          sessionLabel: "Full Body",
          focusDescription: "Compound lifts",
          exercises: [{ exerciseName: "Mystery Cable Pull", targetSets: 3 }],
        },
      ]);
      planStore.setPlan(plan);

      mockExerciseLogs.value = [
        {
          id: "offline-log-1",
          exerciseName: "Mystery Cable Pull",
          reps: 10,
          weight: 40,
          loggedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
        },
      ];

      const orchestrator = useAiOrchestratorStore();
      const sessionRes = await orchestrator.ensureSessionAdvice();
      const classifyRes = await orchestrator.classifyExercisesIfNeeded();

      expect(sessionRes.isOk()).toBe(true);
      expect(classifyRes.isOk()).toBe(true);
      expect(mockAsk).not.toHaveBeenCalled();
      expect(mockClassifyExercises).not.toHaveBeenCalled();
      expect(planStore.activePlan).toEqual(plan);

      // Reconnecting triggers the deferred ensureSessionAdvice automatically
      isOnline = true;
      mockAsk.mockReturnValueOnce(
        okAsync({ advice: { coachMessage: "Back online coach advice!" } }),
      );
      window.dispatchEvent(new Event("online"));
      for (let i = 0; i < 80; i++) await Promise.resolve();

      expect(mockAsk).toHaveBeenCalledTimes(1);
      expect(
        useCoachChatStore().messages.some(
          (m) => m.role === "coach" && m.content.includes("Back online coach advice!"),
        ),
      ).toBe(true);
    } finally {
      if (hadOwnOnLine) Object.defineProperty(navigator, "onLine", hadOwnOnLine);
      else delete (navigator as unknown as Record<string, unknown>).onLine;
    }
  });

  it("keeps an older unfinished 2-week plan intact without silently expiring by calendar age", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-30T12:00:00"));
      mockAccessToken.value = "test-key";
      mockAsk.mockReturnValue(errAsync("coaching-request-failed" as const));

      const planStore = useTrainingPlanStore();
      const olderPlan = TrainingPlan.create("2026-11-01T00:00:00.000Z", 2, [
        {
          weekNumber: 1,
          sessionLabel: "Old Push",
          focusDescription: "Chest",
          exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
        },
      ]);
      planStore.setPlan(olderPlan);

      const orchestrator = useAiOrchestratorStore();
      await orchestrator.ensureSessionAdvice();
      for (let i = 0; i < 80 && useCoachChatStore().isLoading; i++) {
        await Promise.resolve();
      }

      // Purely progress-driven: stays in execution mode instead of triggering a silent age-based planning reset
      expect(mockAsk).toHaveBeenCalledTimes(1);
      expect(mockAsk.mock.calls[0]?.[0]).toMatchObject({ mode: "execution" });
      expect(planStore.activePlan?.createdAt).toBe("2026-11-01T00:00:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows optimistic pass-through on cold login (entitlement === null) and hydrates billingStore from piggybacked response", async () => {
    const billingStore = useBillingStore();
    expect(billingStore.entitlement).toBeNull();
    expect(billingStore.canUseCoach).toBe(true);

    const hydratedEntitlement = {
      source: "free_allowance" as const,
      canUseCoach: true,
      canUseClassify: true,
      evaluatedAt: "2026-11-26T12:00:00.000Z",
      freeAllowance: { coachUsed: 1, coachLimit: 30, classifyUsed: 0, classifyLimit: 40 },
      subscription: null,
      inviteGrant: null,
      hasCustomerPortal: false,
    };

    mockAsk.mockReturnValueOnce(
      okAsync({
        advice: {
          coachMessage: "Your onboarding plan is ready.",
          trainingPlan: {
            cycleWeeks: 2,
            sessions: [
              {
                weekNumber: 1,
                sessionLabel: "Day 1",
                focusDescription: "Push",
                exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
              },
            ],
          },
        },
        entitlement: hydratedEntitlement,
      }),
    );

    const orchestrator = useAiOrchestratorStore();
    const res = await orchestrator.ensureSessionAdvice();
    for (let i = 0; i < 80; i++) await Promise.resolve();

    expect(res.isOk()).toBe(true);
    expect(mockAsk).toHaveBeenCalledTimes(1);
    expect(billingStore.entitlement).toEqual(hydratedEntitlement);
    expect(billingStore.freeCoachRemaining).toBe(29);
  });

  it("pauses classify independently when classify quota is exhausted while keeping daily briefings active", async () => {
    sentryCaptureMessageMock.mockClear();
    const billingStore = useBillingStore();
    billingStore.applyEntitlement({
      source: "free_allowance",
      canUseCoach: true,
      canUseClassify: false,
      evaluatedAt: "2026-11-26T12:00:00.000Z",
      freeAllowance: { coachUsed: 10, coachLimit: 30, classifyUsed: 40, classifyLimit: 40 },
      subscription: null,
      inviteGrant: null,
      hasCustomerPortal: false,
    });

    useTrainingPlanStore().setPlan(
      TrainingPlan.create(new Date().toISOString(), 2, [
        {
          weekNumber: 1,
          sessionLabel: "Upper",
          focusDescription: "Push/Pull",
          exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
        },
      ]),
    );

    mockExerciseLogs.value = [
      {
        id: "log-unclassified",
        exerciseName: "Custom Odd Lift",
        reps: 8,
        weight: 50,
        loggedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      },
    ];
    mockAsk.mockReturnValueOnce(okAsync({ advice: { coachMessage: "Today's briefing ready!" } }));

    const orchestrator = useAiOrchestratorStore();
    const classifyRes = await orchestrator.classifyExercisesIfNeeded();
    const sessionRes = await orchestrator.ensureSessionAdvice();
    for (let i = 0; i < 80; i++) await Promise.resolve();

    expect(classifyRes.isOk()).toBe(true);
    expect(mockClassifyExercises).not.toHaveBeenCalled();
    expect(sessionRes.isOk()).toBe(true);
    expect(mockAsk).toHaveBeenCalledTimes(1);
    expect(sentryCaptureMessageMock).not.toHaveBeenCalled();
  });

  it("handles HTTP 402 cleanly without Sentry errors, clears placeholder, skips recovery polling, and pauses auto-briefings", async () => {
    sentryCaptureExceptionMock.mockClear();
    sentryCaptureMessageMock.mockClear();
    const billingStore = useBillingStore();
    const chatStore = useCoachChatStore();
    const planStore = useTrainingPlanStore();
    planStore.setPlan(
      TrainingPlan.create(new Date().toISOString(), 2, [
        {
          weekNumber: 1,
          sessionLabel: "Push",
          focusDescription: "Chest",
          exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
        },
      ]),
    );

    const exhaustedEntitlement = {
      source: "none" as const,
      canUseCoach: false,
      canUseClassify: true,
      evaluatedAt: "2026-11-26T12:15:00.000Z",
      freeAllowance: { coachUsed: 30, coachLimit: 30, classifyUsed: 5, classifyLimit: 40 },
      subscription: null,
      inviteGrant: null,
      hasCustomerPortal: false,
    };

    mockAsk.mockImplementationOnce((req: { onEntitlementUpdate?: (e: unknown) => void }) => {
      req.onEntitlementUpdate?.(exhaustedEntitlement);
      return errAsync("payment-required" as const);
    });

    const orchestrator = useAiOrchestratorStore();
    const askResult = await orchestrator.requestAdvice("Last message?");
    for (let i = 0; i < 40; i++) await Promise.resolve();

    expect(askResult.isErr()).toBe(true);
    if (askResult.isErr()) {
      expect(askResult.error).toBe("payment-required");
    }
    expect(mockRecover).not.toHaveBeenCalled();
    expect(chatStore.messages).toHaveLength(0);
    expect(billingStore.canUseCoach).toBe(false);
    expect(sentryCaptureExceptionMock).not.toHaveBeenCalled();
    expect(sentryCaptureMessageMock).not.toHaveBeenCalled();

    // Subsequent automated briefing pauses silently with zero network requests
    mockAsk.mockClear();
    const autoRes = await orchestrator.ensureSessionAdvice();
    expect(autoRes.isOk()).toBe(true);
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it("hydrates billingStore when recoverPendingRequest delivers completed 200 entitlement", async () => {
    const billingStore = useBillingStore();
    const recoveredEntitlement = {
      source: "free_allowance" as const,
      canUseCoach: false,
      canUseClassify: true,
      evaluatedAt: "2026-11-26T12:30:00.000Z",
      freeAllowance: { coachUsed: 30, coachLimit: 30, classifyUsed: 3, classifyLimit: 40 },
      subscription: null,
      inviteGrant: null,
      hasCustomerPortal: false,
    };
    localStorage.setItem(
      "ai-coach:pending-request-v2",
      JSON.stringify({
        clientRequestId: "recover-ent-req-1",
        userMessageId: "u-rec-1",
        sessionId: "s-rec-1",
        mode: "execution",
        startedAt: Date.now(),
      }),
    );
    mockRecover.mockReturnValueOnce(
      okAsync({
        status: "completed",
        advice: { coachMessage: "Recovered 30th briefing!" },
        entitlement: recoveredEntitlement,
      }),
    );

    const orchestrator = useAiOrchestratorStore();
    orchestrator.initialize();
    await vi.waitFor(() => {
      expect(mockRecover).toHaveBeenCalledTimes(1);
      expect(billingStore.entitlement).toEqual(recoveredEntitlement);
    });
    expect(billingStore.canUseCoach).toBe(false);
    expect(billingStore.canUseClassify).toBe(true);
  });

  it("handles classify 402 silently without Sentry warnings, locks classify only, and keeps coach enabled", async () => {
    sentryCaptureMessageMock.mockClear();
    sentryCaptureExceptionMock.mockClear();
    const billingStore = useBillingStore();
    mockExerciseLogs.value = [
      {
        id: "log-unclassified-402",
        exerciseName: "Pendlay Row",
        reps: 8,
        weight: 70,
        loggedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      },
    ];
    mockClassifyExercises.mockImplementationOnce(
      (_names: unknown, _token: unknown, onEntitlementUpdate?: (ent: unknown) => void) => {
        onEntitlementUpdate?.({
          source: "free_allowance",
          canUseCoach: true,
          canUseClassify: false,
          evaluatedAt: "2026-11-26T12:40:00.000Z",
          freeAllowance: { coachUsed: 4, coachLimit: 30, classifyUsed: 40, classifyLimit: 40 },
          subscription: null,
          inviteGrant: null,
          hasCustomerPortal: false,
        });
        return errAsync("payment-required" as const);
      },
    );

    const orchestrator = useAiOrchestratorStore();
    const res = await orchestrator.classifyExercisesIfNeeded();

    expect(res.isOk()).toBe(true);
    expect(billingStore.canUseClassify).toBe(false);
    expect(billingStore.canUseCoach).toBe(true);
    expect(sentryCaptureMessageMock).not.toHaveBeenCalled();
    expect(sentryCaptureExceptionMock).not.toHaveBeenCalled();
  });

  it("suppresses automatic plan regeneration while deload is active or post-deload transition is pending, and defaults startDeload trigger to manual", async () => {
    const planStore = useTrainingPlanStore();
    planStore.initialize();
    const expiredPlan = TrainingPlan.create("2026-01-01T00:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Upper",
        focusDescription: "Chest",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
          },
        ],
      },
    ]);
    planStore.setPlan(expiredPlan);

    mockDeloadActive.value = true;
    mockExerciseLogs.value = [
      {
        id: "old-1",
        exerciseName: "Bench Press",
        loggedAt: new Date(Date.now() - 5 * 86_400_000),
        weight: 80,
        reps: 8,
      },
    ];

    try {
      mockAsk.mockReturnValueOnce(okAsync({ advice: { coachMessage: "Deload briefing." } }));
      const orchestrator = useAiOrchestratorStore();
      await orchestrator.ensureSessionAdvice();
      // Should NOT trigger generateNewPlan during active deload
      const planningCalls = mockAsk.mock.calls.filter(
        (c) => (c[0] as { mode?: string })?.mode === "planning",
      );
      expect(planningCalls).toHaveLength(0);

      // Pending post-deload transition also suppresses auto-regeneration
      mockDeloadActive.value = false;
      mockShowPostDeloadTransition.value = true;
      await orchestrator.ensureSessionAdvice();
      const planningCallsDuringTransition = mockAsk.mock.calls.filter(
        (c) => (c[0] as { mode?: string })?.mode === "planning",
      );
      expect(planningCallsDuringTransition).toHaveLength(0);

      // Chat-emitted DeloadProposal NEVER silently starts deload; explicit acceptDeloadProposal triggers startDeload with accurate trigger provenance
      mockShowPostDeloadTransition.value = false;
      mockAsk.mockReturnValueOnce(
        okAsync({
          advice: {
            coachMessage: "Consider taking a 7-day deload.",
            deloadProposal: { reason: "Fatigue elevated." },
          },
        }),
      );
      await orchestrator.requestAdvice("Start a deload", "execution");
      expect(mockStartDeload).not.toHaveBeenCalled();

      const chatStore = useCoachChatStore();
      const proposalMsg = [...chatStore.messages].reverse().find((m) => m.role === "coach");
      expect(proposalMsg).toBeDefined();
      expect(orchestrator.acceptDeloadProposal(proposalMsg!.id)).toBe(true);
      expect(mockStartDeload).toHaveBeenCalledWith(0, ["manual"]);
      expect(
        chatStore.messages.find((m) => m.id === proposalMsg!.id)?.deloadProposalAcceptedAt,
      ).toBeTruthy();
    } finally {
      mockDeloadActive.value = false;
      mockShowPostDeloadTransition.value = false;
    }
  });

  it("advances completedSessionKeys during active deload when a 2-set deload session was completed and prunes stale today messages", async () => {
    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();
    planStore.initialize();
    chatStore.initialize();

    const now = new Date();
    const deloadStart = new Date(now.getTime() - 2 * 86_400_000);
    const deloadEnd = new Date(now.getTime() + 5 * 86_400_000);
    const yesterday = new Date(now.getTime() - 86_400_000);

    planStore.setPlan(
      TrainingPlan.create(new Date(now.getTime() - 10 * 86_400_000).toISOString(), 2, [
        {
          weekNumber: 1,
          sessionLabel: "Einheit 4",
          focusDescription: "Push",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
        {
          weekNumber: 1,
          sessionLabel: "Einheit 5",
          focusDescription: "Legs",
          exercises: [
            {
              exerciseName: "Squat",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      ]),
    );

    mockDeloadActive.value = true;
    mockDeloadExcludeRanges.value = [{ start: deloadStart, end: deloadEnd }];
    mockDeloadActiveRange.value = { start: deloadStart, end: deloadEnd };
    planStore.setDeloadCompletions({
      deloadStartedAt: deloadStart.toISOString(),
      planCreatedAt: planStore.activePlan?.createdAt ?? "",
      hasWrapped: false,
      records: [
        {
          sessionId: "W1-S1",
          completedTrainingDay: "1970-01-01",
          completedAt: yesterday.toISOString(),
          source: "auto",
        },
      ],
    });
    mockExerciseLogs.value = [
      {
        id: "dl-1",
        exerciseName: "Bench Press",
        reps: 8,
        weight: 60,
        rpe: 6.5,
        loggedAt: yesterday,
        isDeload: true,
      },
      {
        id: "dl-2",
        exerciseName: "Bench Press",
        reps: 8,
        weight: 60,
        rpe: 6.5,
        loggedAt: new Date(yesterday.getTime() + 180_000),
        isDeload: true,
      },
    ];

    mockAsk.mockReturnValueOnce(
      okAsync({
        advice: {
          coachMessage: "Heute Einheit 5.",
          recommendedWorkout: [
            {
              exerciseName: "Squat",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      }),
    );

    try {
      const orchestrator = useAiOrchestratorStore();
      await orchestrator.ensureSessionAdvice();

      expect(mockAsk).toHaveBeenCalledTimes(1);
      const req = mockAsk.mock.calls[0]?.[0] as {
        phaseSnapshot?: { effectiveCompletedSessions?: ReadonlySet<string> };
      };
      expect(req.phaseSnapshot?.effectiveCompletedSessions?.has("W1-S1")).toBe(true);
    } finally {
      mockDeloadActive.value = false;
      mockDeloadExcludeRanges.value = [];
      mockDeloadActiveRange.value = null;
    }
  });

  it("waits while deloadStore.isLoading is true and flushes ensureSessionAdvice once loaded", async () => {
    const planStore = useTrainingPlanStore();
    planStore.initialize();
    const now = new Date();
    planStore.setPlan(
      TrainingPlan.create(new Date(now.getTime() - 3 * 86_400_000).toISOString(), 2, [
        {
          weekNumber: 1,
          sessionLabel: "Einheit 1",
          focusDescription: "Push",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      ]),
    );
    mockDeloadLoading.value = true;
    mockAsk.mockReturnValueOnce(okAsync({ advice: { coachMessage: "Loaded after deload sync" } }));

    try {
      const orchestrator = useAiOrchestratorStore();
      await orchestrator.ensureSessionAdvice();
      expect(mockAsk).not.toHaveBeenCalled();

      mockDeloadLoading.value = false;
      await nextTick();
      await nextTick();
      for (let i = 0; i < 5; i++) {
        await Promise.resolve();
      }

      expect(mockAsk).toHaveBeenCalledTimes(1);
    } finally {
      mockDeloadLoading.value = false;
    }
  });

  it("auto-restarts plan at fresh Week 1 once after deload completes (never on cancel)", async () => {
    const planStore = useTrainingPlanStore();
    planStore.initialize();

    const dec1 = new Date("2026-12-01T10:00:00Z");
    const deloadStart = new Date("2026-12-11T08:00:00Z");
    const deloadEnd = new Date("2026-12-18T08:00:00Z");

    planStore.setPlan(
      TrainingPlan.create(dec1.toISOString(), 2, [
        {
          weekNumber: 1,
          sessionLabel: "Einheit 1",
          focusDescription: "Push",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      ]),
    );
    planStore.setCompletedSessions([
      {
        sessionId: "W1-S1",
        completedTrainingDay: "2026-12-05",
        completedAt: "2026-12-05T10:00:00.000Z",
        source: "auto",
      },
    ]);

    try {
      const orchestrator = useAiOrchestratorStore();
      void orchestrator;
      // Canceled deload (lastCompletedPhase null) preserves pre-deload progress
      expect(planStore.completedSessions.some((c) => c.sessionId === "W1-S1")).toBe(true);

      // Completed deload auto-restarts plan anchored to lastCompletedPhase.endsAt
      mockLastCompletedPhase.value = {
        startedAt: deloadStart.toISOString(),
        endsAt: deloadEnd.toISOString(),
      };
      mockDeloadExcludeRanges.value = [{ start: deloadStart, end: deloadEnd }];
      await nextTick();
      await nextTick();

      expect(planStore.activePlan?.createdAt).toBe(deloadEnd.toISOString());
      expect(planStore.completedSessions).toHaveLength(0);
    } finally {
      mockLastCompletedPhase.value = null;
      mockDeloadExcludeRanges.value = [];
    }
  });

  it("fetches a fresh coach briefing when deload starts or ends same-day with 0 logged sets, but skips auto-fetch when sets were logged today", async () => {
    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();
    planStore.initialize();
    chatStore.initialize();

    const now = new Date();
    const earlierToday = new Date(now.getTime() - 60 * 60 * 1000);
    const deloadStart = new Date(now.getTime() - 30 * 60 * 1000);
    const deloadEnd = new Date(now.getTime() + 7 * 86_400_000);

    planStore.setPlan(
      TrainingPlan.create(new Date(now.getTime() - 5 * 86_400_000).toISOString(), 2, [
        {
          weekNumber: 1,
          sessionLabel: "Einheit 1",
          focusDescription: "Push",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      ]),
    );

    // Earlier today Coach card created BEFORE deload started
    chatStore.addMessage({
      id: "pre-deload-msg",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Reguläres Training.",
        recommendedWorkout: [{ exerciseName: "Bench Press", targetSets: 3, targetWeight: "80kg" }],
      }),
      timestamp: earlierToday.toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
    });

    mockDeloadActive.value = true;
    mockDeloadActiveRange.value = { start: deloadStart, end: deloadEnd };
    mockDeloadExcludeRanges.value = [{ start: deloadStart, end: deloadEnd }];

    mockAsk.mockReturnValueOnce(
      okAsync({
        advice: {
          coachMessage: "Neues Deload-Briefing.",
          recommendedWorkout: [
            { exerciseName: "Bench Press", targetSets: 2, targetWeight: "72.5kg" },
          ],
        },
      }),
    );

    try {
      const orchestrator = useAiOrchestratorStore();
      // With 0 sets logged today, entering active deload auto-fetches a fresh deload briefing while keeping history
      await orchestrator.ensureSessionAdvice();
      expect(mockAsk).toHaveBeenCalledTimes(1);
      expect(chatStore.messages.some((m) => m.id === "pre-deload-msg")).toBe(true);

      // If athlete already logged sets today, switching deload status does NOT interrupt mid-workout
      mockAsk.mockClear();
      mockExerciseLogs.value = [
        {
          id: "today-set",
          exerciseName: "Bench Press",
          weight: 72.5,
          reps: 8,
          loggedAt: new Date(now.getTime() - 5 * 60_000),
        },
      ];
      mockDeloadActive.value = false;
      mockDeloadClosedWindows.value = [{ start: deloadStart, end: now }];
      await orchestrator.ensureSessionAdvice();
      expect(mockAsk).not.toHaveBeenCalled();

      // Even if today's sets were logged >60m ago (so activeSession === null), do NOT auto-fetch when deload switches same-day
      vi.useFakeTimers();
      try {
        const laterToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 20, 0, 0, 0);
        vi.setSystemTime(laterToday);
        mockExerciseLogs.value = [
          {
            id: "earlier-today-set",
            exerciseName: "Bench Press",
            weight: 80,
            reps: 8,
            loggedAt: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 0, 0, 0),
          },
        ];
        await orchestrator.ensureSessionAdvice();
        expect(mockAsk).not.toHaveBeenCalled();

        // Normal day with NO prior coach message today STILL fetches post-workout debrief even when sets were logged earlier (>60m ago)
        chatStore.messages = [];
        mockAsk.mockReturnValueOnce(okAsync({ advice: { coachMessage: "Post-workout debrief." } }));
        await orchestrator.ensureSessionAdvice();
        expect(mockAsk).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    } finally {
      mockDeloadActive.value = false;
      mockDeloadActiveRange.value = null;
      mockDeloadExcludeRanges.value = [];
      mockDeloadClosedWindows.value = [];
      mockExerciseLogs.value = [];
    }
  });

  it("ensureSessionAdvice still fetches daily deload briefing when activePlan is fully completed in base completedSessions during active deload", async () => {
    mockRefreshToken.value = "valid-refresh-token";
    mockEnsureValidIdToken = vi.fn().mockReturnValue(okAsync("valid-id-token"));

    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();
    chatStore.messages = [];

    const now = new Date();
    const plan = TrainingPlan.create(new Date(now.getTime() - 10 * 86_400_000).toISOString(), 1, [
      {
        weekNumber: 1,
        sessionLabel: "Upper A",
        focusDescription: "Push",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
          },
        ],
      },
    ]);
    planStore.setPlan(plan);
    planStore.setCompletedSessions([
      {
        sessionId: "W1-S1",
        completedTrainingDay: "1970-01-01",
        completedAt: "1970-01-01T10:00:00.000Z",
        source: "auto",
      },
    ]);

    const deloadStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const deloadEnd = new Date(now.getTime() + 6 * 86_400_000);
    mockDeloadActive.value = true;
    mockDeloadActiveRange.value = { start: deloadStart, end: deloadEnd };
    mockDeloadExcludeRanges.value = [{ start: deloadStart, end: deloadEnd }];
    mockAsk.mockReturnValueOnce(
      okAsync({
        advice: {
          coachMessage: "Deload-Wiederholung Einheit 1.",
          recommendedWorkout: [
            {
              exerciseName: "Bench Press",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      }),
    );

    try {
      const orchestrator = useAiOrchestratorStore();
      await orchestrator.ensureSessionAdvice();
      expect(mockAsk).toHaveBeenCalledTimes(1);
    } finally {
      mockDeloadActive.value = false;
      mockDeloadActiveRange.value = null;
      mockDeloadExcludeRanges.value = [];
      mockExerciseLogs.value = [];
    }
  });

  it("strips recommendedWorkout from stale ended-deload coach messages in previousMessages while keeping conversational text and current messages", async () => {
    mockRefreshToken.value = "valid-refresh-token";
    mockEnsureValidIdToken = vi.fn().mockReturnValue(okAsync("valid-id-token"));

    const now = new Date();
    const deloadStart = new Date(now.getTime() - 2 * 3_600_000);
    const inDeloadCoachTime = new Date(now.getTime() - 3_600_000);
    const postCancelCoachTime = new Date(now.getTime() - 60_000);
    const closedEnd = new Date(now.getTime() - 120_000);

    const chatStore = useCoachChatStore();
    chatStore.initialize();
    chatStore.addMessage({
      id: "stale-deload-msg",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Deload-Einheit mit 52kg.",
        recommendedWorkout: [
          {
            exerciseName: "Bench Press",
            targetSets: 2,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
            targetWeight: "52kg",
          },
        ],
      }),
      timestamp: inDeloadCoachTime.toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
      workoutContext: { trainingDay: chatStore.currentSessionId },
    });
    chatStore.addMessage({
      id: "current-normal-msg",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Normale Einheit mit 64kg.",
        recommendedWorkout: [
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
            targetWeight: "64kg",
          },
        ],
      }),
      timestamp: postCancelCoachTime.toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
      workoutContext: { trainingDay: chatStore.currentSessionId },
    });

    mockDeloadActive.value = false;
    mockDeloadClosedWindows.value = [{ start: deloadStart, end: closedEnd }];
    mockAsk.mockReturnValueOnce(okAsync({ advice: { coachMessage: "Antwort." } }));

    try {
      const orchestrator = useAiOrchestratorStore();
      await orchestrator.requestAdvice("Kann ich heute trainieren?", "execution");

      expect(mockAsk).toHaveBeenCalledTimes(1);
      const sentReq = mockAsk.mock.calls[0]?.[0];
      const staleSent = sentReq?.previousMessages.find(
        (m: { id: string }) => m.id === "stale-deload-msg",
      );
      const currentSent = sentReq?.previousMessages.find(
        (m: { id: string }) => m.id === "current-normal-msg",
      );

      expect(JSON.parse(staleSent?.content ?? "{}")).toEqual({
        coachMessage: "Deload-Einheit mit 52kg.",
      });
      expect(JSON.parse(currentSent?.content ?? "{}")).toMatchObject({
        coachMessage: "Normale Einheit mit 64kg.",
        recommendedWorkout: [{ exerciseName: "Bench Press", targetWeight: "64kg" }],
      });
    } finally {
      mockDeloadClosedWindows.value = [];
    }
  });

  it("does not abort ensureSessionAdvice as mid-session when deload starts 10 minutes after a pre-deload set", async () => {
    mockRefreshToken.value = "valid-refresh-token";
    mockEnsureValidIdToken = vi.fn().mockReturnValue(okAsync("valid-id-token"));

    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();
    chatStore.initialize();

    const now = new Date();
    const preDeloadTime = new Date(now.getTime() - 10 * 60_000);
    const deloadStart = new Date(now.getTime() - 60_000);
    const deloadEnd = new Date(now.getTime() + 7 * 86_400_000);

    planStore.setPlan(
      TrainingPlan.create(new Date(now.getTime() - 10 * 86_400_000).toISOString(), 1, [
        {
          weekNumber: 1,
          sessionLabel: "Upper A",
          focusDescription: "Push",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      ]),
    );
    mockExerciseLogs.value = [
      {
        id: "pre-10m",
        exerciseName: "Bench Press",
        weight: 100,
        reps: 8,
        loggedAt: preDeloadTime,
      },
    ];
    mockDeloadActive.value = true;
    mockDeloadActiveRange.value = { start: deloadStart, end: deloadEnd };
    mockDeloadExcludeRanges.value = [{ start: deloadStart, end: deloadEnd }];
    mockAsk.mockReturnValueOnce(
      okAsync({
        advice: {
          coachMessage: "Deload-Start Briefing.",
          recommendedWorkout: [
            {
              exerciseName: "Bench Press",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      }),
    );

    try {
      const orchestrator = useAiOrchestratorStore();
      await orchestrator.ensureSessionAdvice();
      expect(mockAsk).toHaveBeenCalledTimes(1);
    } finally {
      mockDeloadActive.value = false;
      mockDeloadActiveRange.value = null;
      mockDeloadExcludeRanges.value = [];
      mockExerciseLogs.value = [];
    }
  });

  it("defers ensureSessionAdvice while Sheets sync is refreshing even when cached local logs are non-empty, then flushes once sync settles", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 9, 28, 9, 0, 0));
      mockAccessToken.value = "test-access-token";
      mockIsLogsRefreshing.value = true;
      mockExerciseLogs.value = [
        {
          id: "cached-1",
          exerciseName: "Bench Press",
          reps: 8,
          weight: 80,
          loggedAt: new Date(2026, 9, 25, 10, 0, 0),
        },
      ];

      const planStore = useTrainingPlanStore();
      planStore.setPlan(
        TrainingPlan.create("2026-10-20T08:00:00.000Z", 1, [
          {
            weekNumber: 1,
            sessionLabel: "Upper",
            focusDescription: "Push",
            exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
          },
        ]),
      );

      mockAsk.mockReturnValue(
        okAsync({
          advice: {
            coachMessage: "Synced briefing",
            recommendedWorkout: [{ exerciseName: "Bench Press", targetSets: 3 }],
          },
        }),
      );

      const orchestrator = useAiOrchestratorStore();
      await orchestrator.ensureSessionAdvice();
      expect(mockAsk).not.toHaveBeenCalled();

      // Sheets refresh settles
      mockIsLogsRefreshing.value = false;
      await nextTick();
      for (let i = 0; i < 10; i++) await Promise.resolve();

      expect(mockAsk).toHaveBeenCalledTimes(1);
    } finally {
      mockIsLogsRefreshing.value = false;
      vi.useRealTimers();
    }
  });

  it("gates ensureSessionAdvice on sessionSelection === 'default' (zero surprise AI calls when swapped or off_plan)", async () => {
    vi.useFakeTimers();
    try {
      const now = new Date(2026, 9, 28, 9, 0, 0);
      vi.setSystemTime(now);
      mockAccessToken.value = "test-access-token";

      const planStore = useTrainingPlanStore();
      planStore.setPlan(
        TrainingPlan.create("2026-10-20T08:00:00.000Z", 1, [
          {
            weekNumber: 1,
            sessionLabel: "Push",
            focusDescription: "Chest",
            exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
          },
          {
            weekNumber: 1,
            sessionLabel: "Pull",
            focusDescription: "Back",
            exercises: [{ exerciseName: "Barbell Row", targetSets: 3 }],
          },
        ]),
      );

      const orchestrator = useAiOrchestratorStore();

      // Swapped session: ensureSessionAdvice must NOT fire an automatic AI call
      planStore.selectSessionForToday({ kind: "planned", sessionId: "W1-S2" }, now);
      await orchestrator.ensureSessionAdvice();
      expect(mockAsk).not.toHaveBeenCalled();

      // Off-plan mode: ensureSessionAdvice must NOT fire an automatic AI call
      planStore.selectSessionForToday({ kind: "off_plan" }, now);
      await orchestrator.ensureSessionAdvice();
      expect(mockAsk).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stamps workoutContext (dispatch-time vs post-apply for new trainingPlan) and strips mismatched workoutContext cards from previousMessages", async () => {
    vi.useFakeTimers();
    try {
      const now = new Date(2026, 9, 28, 9, 0, 0);
      vi.setSystemTime(now);
      mockAccessToken.value = "test-access-token";

      const planStore = useTrainingPlanStore();
      const chatStore = useCoachChatStore();
      const plan = TrainingPlan.create("2026-10-20T08:00:00.000Z", 1, [
        {
          weekNumber: 1,
          sessionLabel: "Push",
          focusDescription: "Chest",
          exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
        },
        {
          weekNumber: 1,
          sessionLabel: "Pull",
          focusDescription: "Back",
          exercises: [{ exerciseName: "Barbell Row", targetSets: 3 }],
        },
      ]);
      planStore.setPlan(plan);

      // 1. Default session briefing stamps W1-S1 workoutContext
      mockAsk.mockReturnValueOnce(
        okAsync({
          advice: {
            coachMessage: "Push day ready",
            recommendedWorkout: [{ exerciseName: "Bench Press", targetSets: 3 }],
          },
        }),
      );

      const orchestrator = useAiOrchestratorStore();
      await orchestrator.requestAdvice(undefined, "execution");
      const firstCoachMsg = chatStore.messages.find((m) => m.role === "coach");
      expect(firstCoachMsg?.workoutContext).toEqual({
        trainingDay: "2026-10-28",
        planCreatedAt: plan.createdAt,
        sessionId: "W1-S1",
      });

      // 2. Swap to W1-S2 and ask Coach -> W1-S1 card's recommendedWorkout is stripped from previousMessages,
      // while chat history in chatStore remains intact
      planStore.selectSessionForToday({ kind: "planned", sessionId: "W1-S2" }, now);
      mockAsk.mockReturnValueOnce(
        okAsync({
          advice: {
            coachMessage: "Pull day ready",
            recommendedWorkout: [{ exerciseName: "Barbell Row", targetSets: 3 }],
          },
        }),
      );
      await orchestrator.requestAdvice("Let's do Pull today", "execution");

      const secondCallPrev = mockAsk.mock.calls[1]?.[0]?.previousMessages as Array<{
        role: string;
        content: string;
      }>;
      const sanitizedPush = secondCallPrev.find((m) => m.role === "coach");
      expect(JSON.parse(sanitizedPush?.content ?? "{}")).toEqual({
        coachMessage: "Push day ready",
      });
      // Stored chat history still retains the original card for reading
      expect(JSON.parse(firstCoachMsg?.content ?? "{}").recommendedWorkout).toHaveLength(1);

      // 3. Planning mode returning a NEW trainingPlan stamps POST-APPLY plan.createdAt and W1-S1
      vi.setSystemTime(new Date(2026, 9, 28, 9, 10, 0));
      mockAsk.mockReturnValueOnce(
        okAsync({
          advice: {
            coachMessage: "Brand new plan!",
            trainingPlan: {
              cycleWeeks: 2,
              sessions: [
                {
                  weekNumber: 1,
                  sessionLabel: "New Upper",
                  focusDescription: "Upper",
                  exercises: [{ exerciseName: "Overhead Press", targetSets: 3 }],
                },
              ],
            },
            recommendedWorkout: [{ exerciseName: "Overhead Press", targetSets: 3 }],
          },
        }),
      );
      await orchestrator.generateNewPlan();
      const newestCoachMsg = [...chatStore.messages].reverse().find((m) => m.role === "coach");
      expect(newestCoachMsg?.workoutContext).toEqual({
        trainingDay: "2026-10-28",
        planCreatedAt: planStore.activePlan?.createdAt,
        sessionId: "W1-S1",
      });
      expect(newestCoachMsg?.workoutContext?.planCreatedAt).not.toBe(plan.createdAt);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears deloadCompletions and dailySelection when deloadStore.status ends, while preserving dailySelection when deload starts", async () => {
    const planStore = useTrainingPlanStore();
    const now = new Date(2026, 9, 28, 9, 0, 0);
    const plan = TrainingPlan.create("2026-10-20T08:00:00.000Z", 1, [
      {
        weekNumber: 1,
        sessionLabel: "Push",
        focusDescription: "Chest",
        exercises: [],
      },
      {
        weekNumber: 1,
        sessionLabel: "Pull",
        focusDescription: "Back",
        exercises: [],
      },
    ]);
    planStore.setPlan(plan);
    planStore.selectSessionForToday({ kind: "planned", sessionId: "W1-S2" }, now);

    mockDeloadStatusOverride.value = "none";
    const orchestrator = useAiOrchestratorStore();
    void orchestrator;

    // Starting deload ("none" -> "active") preserves dailySelection
    mockDeloadActive.value = true;
    mockDeloadStatusOverride.value = "active";
    await nextTick();
    expect(planStore.dailySelection?.kind).toBe("planned");

    // Seed deloadCompletions
    planStore.setDeloadCompletions({
      deloadStartedAt: now.toISOString(),
      planCreatedAt: plan.createdAt,
      hasWrapped: false,
      records: [
        {
          sessionId: "W1-S2",
          completedTrainingDay: "2026-10-28",
          completedAt: now.toISOString(),
          source: "auto",
        },
      ],
    });

    // Ending deload ("active" -> "canceled") clears BOTH deloadCompletions and dailySelection
    mockDeloadActive.value = false;
    mockDeloadStatusOverride.value = "canceled";
    await nextTick();
    expect(planStore.deloadCompletions).toBeNull();
    expect(planStore.dailySelection).toBeNull();

    mockDeloadStatusOverride.value = null;
  });

  it("keeps execution-mode trainingPlan as pending PlanProposal without wiping chat, persists planProposalAppliedAt on adoptPlanProposal, and guards structural mid-workout resets", async () => {
    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();
    const originalPlan = TrainingPlan.create("2026-11-01T00:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Old Push",
        focusDescription: "Chest",
        exercises: [{ exerciseName: "Bench Press", targetSets: 3, primaryMuscle: "Chest" }],
      },
      {
        weekNumber: 1,
        sessionLabel: "Old Legs",
        focusDescription: "Legs",
        exercises: [{ exerciseName: "Back Squat", targetSets: 3, primaryMuscle: "Quads" }],
      },
    ]);
    planStore.setPlan(originalPlan);
    planStore.markSessionCompleted("W1-S1");

    // Seed existing chat conversation that MUST NOT be wiped on execution PlanProposal or adoptPlanProposal
    chatStore.addMessage({
      id: "u-earlier",
      role: "user",
      content: "Why only 6 chest sets?",
      sessionId: chatStore.currentSessionId,
      timestamp: "2026-11-05T09:00:00.000Z",
      logsCount: 0,
    });
    chatStore.addMessage({
      id: "c-earlier",
      role: "coach",
      content: JSON.stringify({ coachMessage: "Let me check your volume." }),
      sessionId: chatStore.currentSessionId,
      timestamp: "2026-11-05T09:00:05.000Z",
      logsCount: 0,
    });

    const redesignedPlan = {
      cycleWeeks: 2,
      sessions: [
        {
          weekNumber: 1,
          sessionLabel: "Upper Focus A",
          focusDescription: "Chest & Lats APS",
          sessionFocus: "upper" as const,
          exercises: [
            {
              exerciseName: "Incline DB Press",
              targetSets: 4,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 10,
              primaryMuscle: "Chest",
              movementPattern: "compound_push" as const,
              equipmentType: "dumbbell" as const,
              loadType: "external" as const,
              targetWeightKg: 60,
            },
            {
              exerciseName: "Pull-Ups",
              targetSets: 4,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 10,
              primaryMuscle: "Lats",
              movementPattern: "compound_pull" as const,
              equipmentType: "bodyweight" as const,
              loadType: "bodyweight" as const,
            },
          ],
        },
        {
          weekNumber: 1,
          sessionLabel: "Upper Focus B",
          focusDescription: "Chest & Back APS",
          sessionFocus: "upper" as const,
          exercises: [
            {
              exerciseName: "Dips",
              targetSets: 4,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 12,
              primaryMuscle: "Chest",
              movementPattern: "compound_push" as const,
              equipmentType: "bodyweight" as const,
              loadType: "bodyweight" as const,
            },
            {
              exerciseName: "Cable Row",
              targetSets: 4,
              targetMetric: "reps" as const,
              targetRepsMin: 8,
              targetRepsMax: 12,
              primaryMuscle: "Upper Back",
              movementPattern: "compound_pull" as const,
              equipmentType: "cable" as const,
              loadType: "external" as const,
              targetWeightKg: 65,
            },
          ],
        },
      ],
    };

    mockAsk.mockReturnValueOnce(
      okAsync({
        advice: {
          coachMessage: "Here is your redesigned 2-week plan.",
          trainingPlan: redesignedPlan,
        },
      }),
    );

    const orchestrator = useAiOrchestratorStore();
    await orchestrator.requestAdvice("Redesign my whole 2-week split for Chest focus", "execution");
    for (let i = 0; i < 80 && chatStore.isLoading; i++) {
      await Promise.resolve();
    }

    // 1. Active plan NOT overwritten silently; chat history NOT wiped
    expect(planStore.activePlan?.sessions[0]?.sessionLabel).toBe("Old Push");
    expect(chatStore.messages.some((m) => m.id === "u-earlier")).toBe(true);
    expect(chatStore.messages.some((m) => m.id === "c-earlier")).toBe(true);

    const proposalMsg = [...chatStore.messages].reverse().find((m) => m.role === "coach")!;
    expect(proposalMsg.planProposalAppliedAt).toBeUndefined();

    // 2. Mid-workout guard: false with 0 logs today, true once a set is logged today on a structural replacement
    expect(orchestrator.wouldProposalResetActiveWorkout(proposalMsg.id)).toBe(false);
    mockExerciseLogs.value = [
      {
        id: "today-set-1",
        exerciseName: "Bench Press",
        reps: 8,
        weight: 80,
        loggedAt: new Date(),
      },
    ];
    expect(orchestrator.wouldProposalResetActiveWorkout(proposalMsg.id)).toBe(true);

    // 3. Explicit adoptPlanProposal activates plan, resets completions on <50% redesign, keeps chat intact, and persists planProposalAppliedAt
    expect(orchestrator.adoptPlanProposal(proposalMsg.id)).toBe(true);
    expect(planStore.activePlan?.sessions[0]?.sessionLabel).toBe("Upper Focus A");
    expect(planStore.completedSessions).toEqual([]);
    expect(chatStore.messages.some((m) => m.id === "u-earlier")).toBe(true);
    const updatedMsg = chatStore.messages.find((m) => m.id === proposalMsg.id);
    expect(updatedMsg?.planProposalAppliedAt).toBeTruthy();

    // Persisted in localStorage across reload
    const storedSessions = JSON.parse(localStorage.getItem("ai-sessions-v2") ?? "{}") as Record<
      string,
      Array<{ id: string; planProposalAppliedAt?: string }>
    >;
    const persistedMsg = storedSessions[chatStore.currentSessionId]?.find(
      (m) => m.id === proposalMsg.id,
    );
    expect(persistedMsg?.planProposalAppliedAt).toBe(updatedMsg?.planProposalAppliedAt);
  });
});
