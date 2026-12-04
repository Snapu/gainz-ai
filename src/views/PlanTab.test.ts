import { createPinia } from "pinia";
import { describe, expect, it, vi } from "vitest";
import { computed, createApp, defineComponent, ref } from "vue";
import { TrainingPlan } from "@/modules/aiCoach/domain";
import { setLocale } from "@/shared/presentation/i18n";

const samplePlan = TrainingPlan.create("2026-11-15T00:00:00.000Z", 2, [
  {
    weekNumber: 1,
    dayOfWeek: 1,
    sessionLabel: "Upper A",
    focusDescription: "Push & Pull",
    exercises: [{ exerciseName: "Bench Press", targetSets: 3, targetReps: "8-10" }],
  },
]);

const activePlanRef = ref<TrainingPlan | null>(samplePlan);
const isDeloadActiveRef = ref(false);
const deloadDaysRemainingRef = ref(0);
const deloadProgressPercentRef = ref(0);
const deloadCurrentDayRef = ref(1);
const isDeloadReadyToCompleteRef = ref(false);
const canCompleteDeloadEarlyRef = ref(false);
const showPostDeloadTransitionRef = ref(false);

const mockPlanVm = {
  isLoading: ref(false),
  isRegenerating: ref(false),
  activePlan: activePlanRef,
  displayedSessions: computed(() => activePlanRef.value?.sessions ?? []),
  activeSessionIndex: ref(0),
  showStarterBadge: ref(false),
  starterRemainingCount: ref(30),
  starterLimitCount: ref(30),
  isCoachLocked: ref(false),
  isInPastDueGrace: ref(false),
  isPollingCheckout: ref(false),
  isPlanSessionCompleted: vi.fn(() => false),
  regeneratePlan: vi.fn(),
  copyPlan: vi.fn(),
  isDeloadActive: isDeloadActiveRef,
  deloadDaysRemaining: deloadDaysRemainingRef,
  deloadEndsAt: ref<Date | null>(null),
  deloadProgressPercent: deloadProgressPercentRef,
  deloadCurrentDay: deloadCurrentDayRef,
  isDeloadReadyToComplete: isDeloadReadyToCompleteRef,
  canCompleteDeloadEarly: canCompleteDeloadEarlyRef,
  showPostDeloadTransition: showPostDeloadTransitionRef,
  completeDeloadEarly: vi.fn(),
  cancelDeload: vi.fn(),
  continueCurrentPlan: vi.fn(),
  buildNewMesocycle: vi.fn(),
  dismissPostDeloadTransition: vi.fn(),
};

vi.mock("@/modules/aiCoach/presentation", () => ({
  usePlanTabViewModel: () => mockPlanVm,
  shouldShowWeekBadge: () => true,
  WorkoutExerciseList: defineComponent({ template: '<div data-testid="exercise-list" />' }),
}));

vi.mock("@/modules/deload/presentation", () => ({
  DeloadEndSheet: defineComponent({
    props: ["open", "canCompleteEarly"],
    template: '<div data-testid="deload-end-sheet" />',
  }),
}));

import { UpgradeCard } from "@/modules/billing/presentation";
import PlanTab from "./PlanTab.vue";

function mountPlanTab() {
  const host = document.createElement("div");
  const app = createApp(PlanTab);
  app.use(createPinia());
  app.component("EmptyState", defineComponent({ template: "<div><slot /></div>" }));
  app.component("UiBadge", defineComponent({ template: "<span><slot /></span>" }));
  app.component("UiButton", defineComponent({ template: "<button><slot /></button>" }));
  app.component("UiCard", defineComponent({ template: "<div><slot /></div>" }));
  app.mount(host);
  return {
    host,
    text: host.textContent ?? "",
    unmount: () => app.unmount(),
  };
}

describe("PlanTab.vue & UpgradeCard.vue", () => {
  it("displays starter counter badge while FreeAllowance is active and keeps active plan visible when locked", () => {
    setLocale("en");
    mockPlanVm.showStarterBadge.value = true;
    mockPlanVm.starterRemainingCount.value = 14;
    mockPlanVm.starterLimitCount.value = 30;
    mockPlanVm.isCoachLocked.value = false;

    const badgeMount = mountPlanTab();
    try {
      expect(badgeMount.text).toContain("14 / 30");
      expect(badgeMount.text).toContain("Upper A");
    } finally {
      badgeMount.unmount();
    }

    mockPlanVm.showStarterBadge.value = false;
    mockPlanVm.isCoachLocked.value = true;
    const lockedMount = mountPlanTab();
    try {
      expect(lockedMount.text).toContain("Upper A");
      expect(lockedMount.text).toContain("7.99");
      expect(lockedMount.text).toContain("LINK.COM*");
      expect(lockedMount.text).toContain("Always Free Without Pro");
    } finally {
      mockPlanVm.isCoachLocked.value = false;
      lockedMount.unmount();
    }
  });

  it("renders localized UpgradeCard copy in German and English without any fantasy jargon", () => {
    const mountCard = () => {
      const host = document.createElement("div");
      const app = createApp(UpgradeCard);
      app.use(createPinia());
      app.component("UiBadge", defineComponent({ template: "<span><slot /></span>" }));
      app.component("UiCard", defineComponent({ template: "<div><slot /></div>" }));
      app.mount(host);
      const text = host.textContent ?? "";
      app.unmount();
      return text;
    };

    setLocale("de");
    const deText = mountCard();
    expect(deText).toContain("Mit GainzAI Pro");
    expect(deText).toContain("Ohne Pro immer kostenlos");
    expect(deText).toContain("7,99 € / Monat inkl. MwSt.");
    expect(deText).toContain("Stripe / Link");
    expect(deText).not.toMatch(/Hunter|Dungeon|Awakening|Quest/i);

    setLocale("en");
    const enText = mountCard();
    expect(enText).toContain("With GainzAI Pro");
    expect(enText).toContain("Always Free Without Pro");
    expect(enText).toContain("€7.99 / month incl. VAT");
    expect(enText).toContain("Stripe / Link");
    expect(enText).not.toMatch(/Hunter|Dungeon|Awakening|Quest/i);
  });

  it("renders plan loading UiTelemetryLoader flush at the top of main without padding", () => {
    const initialPlan = mockPlanVm.activePlan.value;
    mockPlanVm.activePlan.value = null;
    mockPlanVm.isLoading.value = true;
    mockPlanVm.showStarterBadge.value = true;

    const loadingMount = mountPlanTab();
    try {
      const mainEl = loadingMount.host.querySelector("main");
      const loader = loadingMount.host.querySelector('[role="status"]');
      expect(mainEl).not.toBeNull();
      expect(loader).not.toBeNull();
      expect(mainEl?.firstElementChild).toBe(loader);
      expect(mainEl?.classList.contains("pt-4")).toBe(false);
      expect(mainEl?.classList.contains("px-4")).toBe(false);
      expect(mainEl?.classList.contains("max-w-2xl")).toBe(false);
      expect(loadingMount.text).not.toContain("30 / 30");
    } finally {
      mockPlanVm.activePlan.value = initialPlan;
      mockPlanVm.isLoading.value = false;
      mockPlanVm.showStarterBadge.value = false;
      loadingMount.unmount();
    }

    mockPlanVm.isRegenerating.value = true;
    const regenMount = mountPlanTab();
    try {
      const mainEl = regenMount.host.querySelector("main");
      const loader = regenMount.host.querySelector('[role="status"]');
      expect(mainEl?.firstElementChild).toBe(loader);
      expect(regenMount.text).not.toContain("Upper A");
    } finally {
      mockPlanVm.isRegenerating.value = false;
      regenMount.unmount();
    }
  });

  it("renders checkout polling loader flush at the top of main without duplicating plan loader or showing empty state", () => {
    mockPlanVm.isPollingCheckout.value = true;
    mockPlanVm.isCoachLocked.value = true;
    const withPlanMount = mountPlanTab();
    try {
      const mainEl = withPlanMount.host.querySelector("main");
      const loaders = withPlanMount.host.querySelectorAll('[role="status"]');
      expect(loaders).toHaveLength(1);
      expect(mainEl?.firstElementChild).toBe(loaders[0]);
      expect(loaders[0].textContent).toContain("Confirming subscription status...");
      expect(withPlanMount.text).toContain("Upper A");
      expect(withPlanMount.text).not.toContain("Always Free Without Pro");
    } finally {
      mockPlanVm.isPollingCheckout.value = false;
      mockPlanVm.isCoachLocked.value = false;
      withPlanMount.unmount();
    }

    const initialPlan = mockPlanVm.activePlan.value;
    mockPlanVm.activePlan.value = null;
    mockPlanVm.isLoading.value = true;
    mockPlanVm.isPollingCheckout.value = true;
    const overlapMount = mountPlanTab();
    try {
      const mainEl = overlapMount.host.querySelector("main");
      const loaders = overlapMount.host.querySelectorAll('[role="status"]');
      expect(loaders).toHaveLength(1);
      expect(mainEl?.firstElementChild).toBe(loaders[0]);
      expect(loaders[0].textContent).toContain("Confirming subscription status...");
      expect(overlapMount.text).not.toContain("No Training Plan Yet");
    } finally {
      mockPlanVm.activePlan.value = initialPlan;
      mockPlanVm.isLoading.value = false;
      mockPlanVm.isPollingCheckout.value = false;
      overlapMount.unmount();
    }
  });

  it("renders Ready-to-Complete banner on Day 7+ with 1-tap complete and discard actions", () => {
    setLocale("en");
    isDeloadActiveRef.value = true;
    isDeloadReadyToCompleteRef.value = true;
    deloadCurrentDayRef.value = 9;
    mockPlanVm.completeDeloadEarly.mockClear();

    const mounted = mountPlanTab();
    try {
      const readyBanner = mounted.host.querySelector('[data-testid="plan-deload-ready-banner"]');
      expect(readyBanner).not.toBeNull();
      expect(readyBanner?.textContent).toContain("Day 9");
      expect(mounted.host.querySelector('[data-testid="plan-discard-deload-btn"]')).not.toBeNull();

      const completeBtn = mounted.host.querySelector<HTMLButtonElement>(
        '[data-testid="plan-complete-deload-btn"]',
      );
      expect(completeBtn).not.toBeNull();
      completeBtn?.click();
      expect(mockPlanVm.completeDeloadEarly).toHaveBeenCalledTimes(1);
    } finally {
      isDeloadActiveRef.value = false;
      isDeloadReadyToCompleteRef.value = false;
      deloadCurrentDayRef.value = 1;
      mounted.unmount();
    }
  });
});
