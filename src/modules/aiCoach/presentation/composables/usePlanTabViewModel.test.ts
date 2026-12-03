import { errAsync, okAsync } from "neverthrow";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrainingPlan } from "@/modules/aiCoach/domain";
import { useAiOrchestratorStore, useTrainingPlanStore } from "@/modules/aiCoach/presentation";
import { useAuthStore } from "@/modules/auth/presentation";
import { useBillingStore } from "@/modules/billing/presentation";
import { useDeloadStore } from "@/modules/deload/presentation";
import { getCurrentLocale, setLocale } from "@/shared/presentation/i18n";
import { usePlanTabViewModel } from "./usePlanTabViewModel";

const mockToast = vi.fn();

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
          dayOfWeek: 1,
          sessionLabel: "Upper A",
          focusDescription: "Push & Pull",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetReps: "8-10",
              targetWeight: "80kg",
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
    expect(copiedText).toContain("- Bench Press — 3 × 8-10 · 80kg · 120 s Pause");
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
          dayOfWeek: 1,
          sessionLabel: "Full Body",
          focusDescription: "",
          exercises: [{ exerciseName: "Squat", targetSets: 3, targetReps: "5" }],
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
          dayOfWeek: 1,
          sessionLabel: "Upper A",
          focusDescription: "Push & Pull",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 4,
              targetReps: "8",
              targetWeight: "100 kg",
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
    expect(vm.displayedSessions.value[0]?.exercises[0]?.targetSets).toBe(2);
    expect(vm.displayedSessions.value[0]?.exercises[0]?.targetWeight).toBe("90kg");
    expect(vm.displayedSessions.value[0]?.exercises[0]?.targetRpe).toBe(6.5);
    expect(vm.activePlan.value?.sessions[0]?.exercises[0]?.targetSets).toBe(4);
    expect(vm.activePlan.value?.sessions[0]?.exercises[0]?.targetWeight).toBe("100 kg");

    await vm.copyPlan();
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("4 × 8 · 100 kg · RPE 8"));
  });

  it("supports offline continueCurrentPlan restartCycle and guards buildNewMesocycle when coach locked", async () => {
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
          dayOfWeek: 1,
          sessionLabel: "Upper A",
          focusDescription: "Push & Pull",
          exercises: [{ exerciseName: "Bench Press", targetSets: 3, targetReps: "8" }],
        },
      ]),
    );
    planStore.setCompletedSessions(new Set([TrainingPlan.sessionKey(1, 1)]));
    expect(planStore.completedSessions.size).toBe(1);

    const dismissSpy = vi.spyOn(deloadStore, "dismissPostDeloadTransition");
    const vm = usePlanTabViewModel();

    vm.continueCurrentPlan();
    expect(planStore.completedSessions.size).toBe(0);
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
});
