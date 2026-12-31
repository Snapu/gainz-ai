import { errAsync, okAsync } from "neverthrow";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrainingPlan } from "@/modules/aiCoach/domain";
import {
  useAiOrchestratorStore,
  useCoachChatStore,
  useTrainingPlanStore,
} from "@/modules/aiCoach/presentation";
import { useAuthStore } from "@/modules/auth/presentation";
import { useBillingStore } from "@/modules/billing/presentation";
import { useDeloadStore } from "@/modules/deload/presentation";
import { useExerciseLogsStore } from "@/modules/trainingLogs/presentation";
import { getCurrentLocale, setLocale } from "@/shared/presentation/i18n";
import { usePlanTabViewModel } from "./usePlanTabViewModel";

const mockToast = vi.fn();
const mockRouterPush = vi.fn();

vi.mock("vue-router", () => ({
  useRouter: () => ({
    push: mockRouterPush,
  }),
}));

vi.mock("@/shared/presentation/composables/useToast", () => ({
  useToast: () => ({
    toast: mockToast,
    dismiss: vi.fn(),
  }),
}));

describe("usePlanTabViewModel", () => {
  const initialLocale = getCurrentLocale();
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    useAuthStore().refreshToken = "test-refresh-token";
  });

  afterEach(() => {
    setLocale(initialLocale);
    if (originalClipboardDescriptor) {
      Object.defineProperty(navigator, "clipboard", originalClipboardDescriptor);
    } else {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("exposes starter counter during FreeAllowance and reacts cleanly to locked state", () => {
    const billingStore = useBillingStore();
    billingStore.applyEntitlement({
      source: "free_allowance",
      canUseCoach: true,
      canUseClassify: true,
      evaluatedAt: "2026-11-26T12:00:00.000Z",
      freeAllowance: { coachUsed: 9, coachLimit: 30, classifyUsed: 5, classifyLimit: 40 },
      subscription: null,
      inviteGrant: null,
      hasCustomerPortal: false,
    });

    const vm = usePlanTabViewModel();
    expect(vm.showStarterBadge.value).toBe(true);
    expect(vm.starterRemainingCount.value).toBe(21);
    expect(vm.starterLimitCount.value).toBe(30);
    expect(vm.isCoachLocked.value).toBe(false);

    billingStore.applyEntitlement({
      source: "none",
      canUseCoach: false,
      canUseClassify: true,
      evaluatedAt: "2026-11-26T12:05:00.000Z",
      freeAllowance: { coachUsed: 30, coachLimit: 30, classifyUsed: 5, classifyLimit: 40 },
      subscription: null,
      inviteGrant: null,
      hasCustomerPortal: false,
    });

    expect(vm.showStarterBadge.value).toBe(false);
    expect(vm.isCoachLocked.value).toBe(true);
  });

  it("guards regeneratePlan when already locked and suppresses destructive toast on payment-required", async () => {
    const billingStore = useBillingStore();
    const orchestrator = useAiOrchestratorStore();
    const generateSpy = vi
      .spyOn(orchestrator, "generateNewPlan")
      .mockReturnValueOnce(errAsync("payment-required"));

    const vm = usePlanTabViewModel();
    await vm.regeneratePlan();
    expect(generateSpy).toHaveBeenCalledTimes(1);
    expect(mockToast).not.toHaveBeenCalled();

    // When cached locked, regeneratePlan returns early without hitting orchestrator
    billingStore.applyEntitlement({
      source: "none",
      canUseCoach: false,
      canUseClassify: true,
      evaluatedAt: "2026-11-26T12:10:00.000Z",
      freeAllowance: { coachUsed: 30, coachLimit: 30, classifyUsed: 5, classifyLimit: 40 },
      subscription: null,
      inviteGrant: null,
      hasCustomerPortal: false,
    });
    generateSpy.mockReturnValue(okAsync(undefined));
    await vm.regeneratePlan();
    expect(generateSpy).toHaveBeenCalledTimes(1);
    expect(vm.isRegenerating.value).toBe(false);
  });

  it("copyPlan writes formatted messenger text (not JSON) to clipboard and shows success toast", async () => {
    setLocale("de");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const planStore = useTrainingPlanStore();
    planStore.setPlan(
      TrainingPlan.create("2026-11-15T00:00:00.000Z", 2, [
        {
          weekNumber: 1,
          sessionLabel: "Upper A",
          focusDescription: "Push & Pull",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 10,
              loadType: "external",
              targetWeightKg: 80,
              restSeconds: 120,
            },
          ],
        },
      ]),
    );

    const vm = usePlanTabViewModel();
    await vm.copyPlan();

    expect(writeText).toHaveBeenCalledTimes(1);
    const copiedText = writeText.mock.calls[0]?.[0] as string;
    expect(copiedText).not.toContain("{");
    expect(copiedText).toContain("*Trainingsplan (2 Wochen)*");
    expect(copiedText).toContain("*Upper A · Woche 1*  ");
    expect(copiedText).toContain("- Bench Press — 3 × 8–10 · 80 kg · 120 s Pause");
    expect(mockToast).toHaveBeenCalledWith({
      title: "Kopiert!",
      description: "Trainingsplan in die Zwischenablage kopiert.",
    });
  });

  it("copyPlan does nothing when activePlan is null", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const vm = usePlanTabViewModel();
    await vm.copyPlan();

    expect(writeText).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it("copyPlan shows destructive toast when clipboard rejects, throws synchronously, or is unavailable", async () => {
    setLocale("en");
    const planStore = useTrainingPlanStore();
    planStore.setPlan(
      TrainingPlan.create("2026-11-15T00:00:00.000Z", 1, [
        {
          weekNumber: 1,
          sessionLabel: "Full Body",
          focusDescription: "",
          exercises: [
            {
              exerciseName: "Squat",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 5,
              targetRepsMax: 5,
            },
          ],
        },
      ]),
    );

    const writeText = vi.fn().mockRejectedValue(new Error("clipboard denied"));
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const vm = usePlanTabViewModel();
    await vm.copyPlan();

    expect(mockToast).toHaveBeenCalledWith({
      title: "Error",
      description: "Failed to copy training plan.",
      variant: "destructive",
    });

    mockToast.mockClear();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn(() => {
          throw new Error("sync permission failure");
        }),
      },
    });

    await vm.copyPlan();
    expect(mockToast).toHaveBeenCalledWith({
      title: "Error",
      description: "Failed to copy training plan.",
      variant: "destructive",
    });

    mockToast.mockClear();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });

    await vm.copyPlan();
    expect(mockToast).toHaveBeenCalledWith({
      title: "Error",
      description: "Failed to copy training plan.",
      variant: "destructive",
    });
  });

  it("overlays displayedSessions during active deload while keeping activePlan and copyPlan un-overlaid", async () => {
    setLocale("en");
    const planStore = useTrainingPlanStore();
    const deloadStore = useDeloadStore();
    planStore.setPlan(
      TrainingPlan.create("2026-11-15T00:00:00.000Z", 2, [
        {
          weekNumber: 1,
          sessionLabel: "Upper A",
          focusDescription: "Push & Pull",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 4,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
              loadType: "external",
              targetWeightKg: 100,
              targetRpe: 8,
            },
          ],
        },
      ]),
    );
    deloadStore.startDeload(4, ["sustainedHighRpe"]);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const vm = usePlanTabViewModel();
    expect(vm.isDeloadActive.value).toBe(true);
    expect(vm.displayedSessions.value[0]?.session.exercises[0]?.targetSets).toBe(2);
    expect(vm.displayedSessions.value[0]?.session.exercises[0]?.targetWeightKg).toBe(90);
    expect(vm.displayedSessions.value[0]?.session.exercises[0]?.targetRpe).toBe(6.5);
    expect(vm.activePlan.value?.sessions[0]?.exercises[0]?.targetSets).toBe(4);
    expect(vm.activePlan.value?.sessions[0]?.exercises[0]?.targetWeightKg).toBe(100);

    await vm.copyPlan();
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("4 × 8 · 100 kg · RPE 8"));
  });

  it("guards buildNewMesocycle when coach locked and dismisses transition", async () => {
    const planStore = useTrainingPlanStore();
    const deloadStore = useDeloadStore();
    const billingStore = useBillingStore();
    const orchestrator = useAiOrchestratorStore();
    const generateSpy = vi
      .spyOn(orchestrator, "generateNewPlan")
      .mockReturnValue(errAsync("payment-required"));

    planStore.setPlan(
      TrainingPlan.create("2026-11-15T00:00:00.000Z", 2, [
        {
          weekNumber: 1,
          sessionLabel: "Upper A",
          focusDescription: "Push & Pull",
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

    const dismissSpy = vi.spyOn(deloadStore, "dismissPostDeloadTransition");
    const vm = usePlanTabViewModel();

    vm.dismissPostDeloadTransition();
    expect(dismissSpy).toHaveBeenCalledTimes(1);
    expect(generateSpy).not.toHaveBeenCalled();

    billingStore.applyEntitlement({
      source: "free_allowance",
      canUseCoach: false,
      canUseClassify: true,
      evaluatedAt: "2026-11-26T12:00:00.000Z",
      freeAllowance: { coachUsed: 30, coachLimit: 30, classifyUsed: 0, classifyLimit: 40 },
      subscription: null,
      inviteGrant: null,
      hasCustomerPortal: false,
    });

    await vm.buildNewMesocycle();
    expect(dismissSpy).toHaveBeenCalledTimes(2);
    expect(generateSpy).not.toHaveBeenCalled();
  });

  it("keeps pre-deload completed sessions un-overlaid, advances activeSessionIndex on deload-completed sessions, and anchors weights to pre-deload logs", () => {
    setLocale("en");
    const planStore = useTrainingPlanStore();
    const deloadStore = useDeloadStore();
    const logsStore = useExerciseLogsStore();

    const now = new Date();
    const deloadStart = new Date(now.getTime() - 2 * 86_400_000);
    const deloadEnd = new Date(now.getTime() + 5 * 86_400_000);

    // Pre-deload: W1 session (3 sets @ 62kg then 64kg on Incline DB Press); Deload session: 2 sets @ 58kg
    logsStore.exerciseLogs = [
      {
        id: "pre-0",
        exerciseName: "Incline DB Press",
        reps: 10,
        weight: 62,
        rpe: 8,
        loggedAt: new Date(now.getTime() - 10 * 86_400_000),
      },
      {
        id: "pre-1",
        exerciseName: "Incline DB Press",
        reps: 9,
        weight: 64,
        rpe: 8.5,
        loggedAt: new Date(now.getTime() - 4 * 86_400_000),
      },
      {
        id: "pre-2",
        exerciseName: "Incline DB Press",
        reps: 9,
        weight: 64,
        rpe: 8.5,
        loggedAt: new Date(now.getTime() - 4 * 86_400_000 + 180_000),
      },
      {
        id: "pre-3",
        exerciseName: "Incline DB Press",
        reps: 8,
        weight: 64,
        rpe: 8.5,
        loggedAt: new Date(now.getTime() - 4 * 86_400_000 + 360_000),
      },
      {
        id: "dl-1",
        exerciseName: "Incline DB Press",
        reps: 10,
        weight: 58,
        rpe: 6.5,
        loggedAt: new Date(now.getTime() - 86_400_000),
        isDeload: true,
      },
      {
        id: "dl-2",
        exerciseName: "Incline DB Press",
        reps: 10,
        weight: 58,
        rpe: 6.5,
        loggedAt: new Date(now.getTime() - 86_400_000 + 180_000),
        isDeload: true,
      },
    ];

    planStore.setPlan(
      TrainingPlan.create(new Date(now.getTime() - 11 * 86_400_000).toISOString(), 2, [
        {
          weekNumber: 1,
          sessionLabel: "Einheit 3",
          focusDescription: "Pre-deload done",
          exercises: [
            {
              exerciseName: "Incline DB Press",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 10,
              loadType: "external",
              targetWeightKg: 64,
              targetRpe: 8.5,
            },
          ],
        },
        {
          weekNumber: 2,
          sessionLabel: "Einheit 4",
          focusDescription: "Deload done",
          exercises: [
            {
              exerciseName: "Incline DB Press",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 10,
              loadType: "external",
              targetWeightKg: 66,
              targetRpe: 8.5,
            },
          ],
        },
        {
          weekNumber: 2,
          sessionLabel: "Einheit 5",
          focusDescription: "Up next",
          exercises: [
            {
              exerciseName: "Hip Flexor Stretch",
              targetSets: 2,
              targetMetric: "duration",
              targetDurationSeconds: 60,
              movementPattern: "mobility_stretch",
              loadType: "none",
            },
          ],
        },
      ]),
    );
    planStore.setCompletedSessions([
      {
        sessionId: "W1-S1",
        completedTrainingDay: "1970-01-01",
        completedAt: "1970-01-01T10:00:00.000Z",
        source: "auto",
      },
    ]);
    planStore.setDeloadCompletions({
      deloadStartedAt: deloadStart.toISOString(),
      planCreatedAt: planStore.activePlan!.createdAt,
      hasWrapped: false,
      records: [
        {
          sessionId: "W2-S1",
          completedTrainingDay: "1970-01-01",
          completedAt: new Date(now.getTime() - 2 * 86_400_000).toISOString(),
          source: "auto",
        },
      ],
    });

    deloadStore.history = [
      {
        startedAt: deloadStart.toISOString(),
        endsAt: deloadEnd.toISOString(),
        fatigueRiskScore: 4,
        triggeredBy: ["sustainedHighRpe"],
      },
    ];

    const vm = usePlanTabViewModel();
    expect(vm.isDeloadActive.value).toBe(true);
    expect(vm.displayedSessions.value[0]?.displayState).toBe("base_done");
    expect(vm.displayedSessions.value[1]?.displayState).toBe("deload_done");
    expect(vm.displayedSessions.value[2]?.displayState).toBe("up_next");
    expect(vm.activeSessionIndex.value).toBe(2); // Advances to Einheit 5!

    // Pre-deload completed Einheit 3 retains original targets and focusDescription
    expect(vm.displayedSessions.value[0]?.session.focusDescription).toBe("Pre-deload done");
    expect(vm.displayedSessions.value[0]?.session.exercises[0]).toMatchObject({
      targetSets: 3,
      targetWeightKg: 64,
      targetRpe: 8.5,
    });
    // Deload-completed Einheit 4 uses deload overlay anchored to pre-deload 64kg -> 58kg (not 66kg -> 60kg) and deload focusDescription
    expect(vm.displayedSessions.value[1]?.session.focusDescription).toBe(
      "Maintenance stimulus & technique focus — reduced volume at RPE 6.5.",
    );
    expect(vm.displayedSessions.value[1]?.session.exercises[0]).toMatchObject({
      targetSets: 2,
      targetWeightKg: 58,
      targetRpe: 6.5,
    });
    // Upcoming Einheit 5 timed bodyweight stretch remains 2 sets
    expect(vm.displayedSessions.value[2]?.session.exercises[0]).toMatchObject({
      targetSets: 2,
      targetDurationSeconds: 60,
      loadType: "none",
    });

    // Toggling to Base Plan shows raw base targets & original focusDescription without mutating copyPlan,
    // and keeps Basisplan Up Next anchored to unrotated base completedSessions (W2-D1 = index 1, not W2-D3 = index 2)
    vm.planViewMode.value = "base";
    expect(vm.isShowingDeloadOverlay.value).toBe(false);
    expect(vm.activeSessionIndex.value).toBe(1);
    expect(vm.displayedSessions.value[0]?.displayState).toBe("base_done");
    expect(vm.displayedSessions.value[1]?.displayState).toBe("up_next");
    expect(vm.displayedSessions.value[1]?.session.focusDescription).toBe("Deload done");
    expect(vm.displayedSessions.value[1]?.session.exercises[0]).toMatchObject({
      targetSets: 3,
      targetWeightKg: 66,
      targetRpe: 8.5,
    });
  });

  it("wraps activeSessionIndex back to 0 and keeps deload overlay on session 0 when all sessions are completed during an active deload", () => {
    setLocale("en");
    const planStore = useTrainingPlanStore();
    const deloadStore = useDeloadStore();
    const now = new Date();
    planStore.setPlan(
      TrainingPlan.create(new Date(now.getTime() - 10 * 86_400_000).toISOString(), 1, [
        {
          weekNumber: 1,
          sessionLabel: "Einheit 1",
          focusDescription: "Heavy Progressive Overload",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
              loadType: "external",
              targetWeightKg: 100,
              targetRpe: 8.5,
            },
          ],
        },
      ]),
    );
    planStore.setCompletedSessions([
      {
        sessionId: "W1-S1",
        completedTrainingDay: "1970-01-01",
        completedAt: "1970-01-01T10:00:00.000Z",
        source: "auto",
      },
    ]);
    deloadStore.history = [
      {
        startedAt: new Date(now.getTime() - 86_400_000).toISOString(),
        endsAt: new Date(now.getTime() + 6 * 86_400_000).toISOString(),
        fatigueRiskScore: 3,
        triggeredBy: ["manual"],
      },
    ];

    const vm = usePlanTabViewModel();
    expect(vm.activeSessionIndex.value).toBe(0);
    const [firstItem] = vm.displayedSessions.value;
    expect(firstItem).toBeDefined();
    if (!firstItem) return;
    expect(firstItem.displayState).toBe("up_next");
    expect(firstItem.session.focusDescription).toBe(
      "Maintenance stimulus & technique focus — reduced volume at RPE 6.5.",
    );
    expect(firstItem.session.exercises[0]).toMatchObject({
      targetSets: 2,
      targetWeightKg: 90,
      targetRpe: 6.5,
    });
    vm.planViewMode.value = "base";
    expect(vm.activeSessionIndex.value).toBe(-1);
    expect(vm.displayedSessions.value[0]?.displayState).toBe("base_done");
  });

  it("second-pass deload wrap marks wrapped session 0 deload_done and session 1 up_next instead of deload_done", () => {
    setLocale("en");
    const planStore = useTrainingPlanStore();
    const deloadStore = useDeloadStore();
    const logsStore = useExerciseLogsStore();
    const now = new Date();
    const deloadStart = new Date(now.getTime() - 6 * 86_400_000);
    const deloadEnd = new Date(now.getTime() + 8 * 86_400_000);

    logsStore.exerciseLogs = [
      // Pre-deload E1 + E2 done
      {
        id: "p1",
        exerciseName: "Bench Press",
        weight: 80,
        reps: 8,
        loggedAt: new Date(now.getTime() - 10 * 86_400_000),
      },
      {
        id: "p1b",
        exerciseName: "Bench Press",
        weight: 80,
        reps: 8,
        loggedAt: new Date(now.getTime() - 10 * 86_400_000 + 60_000),
      },
      {
        id: "p2",
        exerciseName: "Squat",
        weight: 100,
        reps: 6,
        loggedAt: new Date(now.getTime() - 8 * 86_400_000),
      },
      {
        id: "p2b",
        exerciseName: "Squat",
        weight: 100,
        reps: 6,
        loggedAt: new Date(now.getTime() - 8 * 86_400_000 + 60_000),
      },
      // Deload pass 2: completed E1 cleanly
      {
        id: "d1",
        exerciseName: "Bench Press",
        weight: 72.5,
        reps: 8,
        loggedAt: new Date(now.getTime() - 2 * 86_400_000),
        isDeload: true,
      },
      {
        id: "d1b",
        exerciseName: "Bench Press",
        weight: 72.5,
        reps: 8,
        loggedAt: new Date(now.getTime() - 2 * 86_400_000 + 60_000),
        isDeload: true,
      },
    ];
    planStore.setPlan(
      TrainingPlan.create(new Date(now.getTime() - 12 * 86_400_000).toISOString(), 1, [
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
        {
          weekNumber: 1,
          sessionLabel: "Einheit 2",
          focusDescription: "Legs",
          exercises: [
            {
              exerciseName: "Squat",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 6,
            },
          ],
        },
      ]),
    );
    planStore.setCompletedSessions([
      {
        sessionId: "W1-S1",
        completedTrainingDay: "1970-01-01",
        completedAt: "1970-01-01T10:00:00.000Z",
        source: "auto",
      },
      {
        sessionId: "W1-S2",
        completedTrainingDay: "1970-01-01",
        completedAt: "1970-01-01T11:00:00.000Z",
        source: "auto",
      },
    ]);
    planStore.setDeloadCompletions({
      deloadStartedAt: deloadStart.toISOString(),
      planCreatedAt: planStore.activePlan!.createdAt,
      hasWrapped: true,
      records: [
        {
          sessionId: "W1-S1",
          completedTrainingDay: "1970-01-01",
          completedAt: new Date(now.getTime() - 2 * 86_400_000).toISOString(),
          source: "auto",
        },
      ],
    });
    deloadStore.history = [
      {
        startedAt: deloadStart.toISOString(),
        endsAt: deloadEnd.toISOString(),
        fatigueRiskScore: 3,
        triggeredBy: ["manual"],
      },
    ];

    const vm = usePlanTabViewModel();
    expect(vm.activeSessionIndex.value).toBe(1);
    const [s0, s1] = vm.displayedSessions.value;
    expect(s0).toBeDefined();
    expect(s1).toBeDefined();
    if (!s0 || !s1) return;
    expect(s0.displayState).toBe("deload_done");
    expect(s1.displayState).toBe("up_next");
  });

  it("supports 1-tap trainSessionToday, manual markSessionDone/reopenSession, and strict read-only base preview during active deload", () => {
    setLocale("en");
    const planStore = useTrainingPlanStore();
    const deloadStore = useDeloadStore();
    const now = new Date();
    planStore.setPlan(
      TrainingPlan.create(new Date(now.getTime() - 5 * 86_400_000).toISOString(), 1, [
        {
          weekNumber: 1,
          sessionLabel: "Push A",
          focusDescription: "Chest",
          exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
        },
        {
          weekNumber: 1,
          sessionLabel: "Pull A",
          focusDescription: "Back",
          exercises: [{ exerciseName: "Barbell Row", targetSets: 3 }],
        },
      ]),
    );

    const vm = usePlanTabViewModel();
    expect(vm.activeSessionIndex.value).toBe(0);
    expect(vm.isSwappedSession.value).toBe(false);
    expect(vm.isReadOnlyBasePreview.value).toBe(false);

    // 1. Train Today swaps in 0ms and navigates directly to HomeTab
    vm.trainSessionToday("W1-S2");
    expect(vm.isSwappedSession.value).toBe(true);
    expect(vm.activeSessionIndex.value).toBe(1);
    expect(mockRouterPush).toHaveBeenCalledWith({ name: "home" });

    // 2. Manual Mark Done on W1-S2 clears the matching selection and advances back to open W1-S1
    vm.markSessionDone("W1-S2");
    expect(vm.isSwappedSession.value).toBe(false);
    expect(vm.activeSessionIndex.value).toBe(0);
    expect(vm.displayedSessions.value[1]?.displayState).toBe("base_done");

    // 3. Reopen restores W1-S2 to open status
    vm.reopenSession("W1-S2");
    expect(vm.displayedSessions.value[1]?.displayState).toBe("normal");

    // 4. During active deload with planViewMode === "base", all mutations are strictly blocked
    deloadStore.history = [
      {
        startedAt: new Date(now.getTime() - 86_400_000).toISOString(),
        endsAt: new Date(now.getTime() + 6 * 86_400_000).toISOString(),
        fatigueRiskScore: 3,
        triggeredBy: ["manual"],
      },
    ];
    vm.planViewMode.value = "base";
    expect(vm.isReadOnlyBasePreview.value).toBe(true);

    mockRouterPush.mockClear();
    vm.trainSessionToday("W1-S2");
    vm.markSessionDone("W1-S1");
    vm.reopenSession("W1-S1");
    expect(mockRouterPush).not.toHaveBeenCalled();
    expect(planStore.dailySelection).toBeNull();
    expect(planStore.completedSessions).toEqual([]);
  });

  it("exposes isOffPlanMode when dailySelection is off_plan and passes resolveCoachCard for live Coach-substituted evaluation", () => {
    setLocale("en");
    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();
    const logsStore = useExerciseLogsStore();
    const now = new Date();
    const plan = TrainingPlan.create(new Date(now.getTime() - 2 * 86_400_000).toISOString(), 1, [
      {
        weekNumber: 1,
        sessionLabel: "Push A",
        focusDescription: "Chest",
        exercises: [
          { exerciseName: "Bench Press", targetSets: 3 },
          { exerciseName: "Overhead Press", targetSets: 3 },
        ],
      },
      {
        weekNumber: 1,
        sessionLabel: "Pull A",
        focusDescription: "Back",
        exercises: [{ exerciseName: "Barbell Row", targetSets: 3 }],
      },
    ]);
    planStore.setPlan(plan);

    // Coach adapted today's W1-S1 to Cable Fly + Cable Row
    chatStore.addMessage({
      id: "coach-sub",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Substituted due to shoulder stiffness.",
        recommendedWorkout: [
          {
            exerciseName: "Cable Fly",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 12,
            targetRepsMax: 12,
          },
          {
            exerciseName: "Cable Row",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 12,
            targetRepsMax: 12,
          },
        ],
      }),
      timestamp: now.toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
      workoutContext: {
        trainingDay: chatStore.currentSessionId,
        planCreatedAt: plan.createdAt,
        sessionId: "W1-S1",
      },
    });
    logsStore.exerciseLogs = [1, 2, 3].map((i) => ({
      id: `cf-${i}`,
      exerciseName: "Cable Fly",
      weight: 20,
      reps: 12,
      loggedAt: new Date(now.getTime() - (5 - i) * 60_000),
    }));

    const vm = usePlanTabViewModel();
    expect(vm.isOffPlanMode.value).toBe(false);
    expect(vm.activeSessionIndex.value).toBe(0);

    // Switching to off_plan flips isOffPlanMode to true while keeping UP NEXT anchored to W1-S1
    planStore.selectSessionForToday({ kind: "off_plan" }, now);
    expect(vm.isOffPlanMode.value).toBe(true);
    expect(vm.isSwappedSession.value).toBe(false);
    expect(vm.displayedSessions.value[0]?.displayState).toBe("up_next");

    // 1-tap Train Today from off_plan restores W1-S1 and clears off_plan mode
    vm.trainSessionToday("W1-S1");
    expect(vm.isOffPlanMode.value).toBe(false);
    expect(mockRouterPush).toHaveBeenCalledWith({ name: "home" });
  });
});
