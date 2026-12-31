import { createPinia } from "pinia";
import { describe, expect, it, vi } from "vitest";
import { computed, createApp, defineComponent, h, KeepAlive, nextTick, onMounted, ref } from "vue";
import { TrainingPlan } from "@/modules/aiCoach/domain";
import { setLocale } from "@/shared/presentation/i18n";

const samplePlan = TrainingPlan.create("2026-11-15T00:00:00.000Z", 2, [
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
      },
    ],
  },
]);

const activePlanRef = ref<TrainingPlan | null>(samplePlan);
const isDeloadActiveRef = ref(false);
const hasWrappedMock = ref(false);
const planViewModeRef = ref<"deload" | "base">("deload");
const deloadDaysRemainingRef = ref(0);
const deloadProgressPercentRef = ref(0);
const deloadCurrentDayRef = ref(1);
const isDeloadReadyToCompleteRef = ref(false);
const canCompleteDeloadEarlyRef = ref(false);
const showPostDeloadTransitionRef = ref(false);

const isPlanSessionCompletedMock = vi.fn((_id: string) => false);
const isDeloadSessionCompletedMock = vi.fn((_id: string) => false);
const isShowingDeloadOverlayMock = computed(
  () => isDeloadActiveRef.value && planViewModeRef.value === "deload",
);

const activeSessionIndexRef = ref(0);
const getSessionDisplayStateMock = (session: { id: string }, index: number) => {
  const baseDone = isPlanSessionCompletedMock(session.id);
  const deloadDone = isDeloadSessionCompletedMock(session.id);
  if (!isShowingDeloadOverlayMock.value) {
    if (baseDone) return "base_done" as const;
    if (index === activeSessionIndexRef.value) return "up_next" as const;
    return "normal" as const;
  }
  if (index === activeSessionIndexRef.value) return "up_next" as const;
  if (deloadDone) return "deload_done" as const;
  if (!hasWrappedMock.value && baseDone) return "base_done" as const;
  return "deload_upcoming" as const;
};

const mockIsSwappedSession = ref(false);
const mockIsOffPlanMode = ref(false);
const mockIsReadOnlyBasePreview = computed(
  () => isDeloadActiveRef.value && planViewModeRef.value === "base",
);
const mockTrainSessionToday = vi.fn();
const mockMarkSessionDone = vi.fn();
const mockReopenSession = vi.fn();

const mockPlanVm = {
  isLoading: ref(false),
  isRegenerating: ref(false),
  activePlan: activePlanRef,
  displayedSessions: computed(() =>
    (activePlanRef.value?.sessions ?? []).map((session, index) => {
      const displayState = getSessionDisplayStateMock(session, index);
      const canMutate =
        !mockIsReadOnlyBasePreview.value &&
        !(isShowingDeloadOverlayMock.value && displayState === "base_done");
      return {
        session,
        displayState,
        canMutate,
      };
    }),
  ),
  sessionEstimatedMinutesById: computed<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const s of activePlanRef.value?.sessions ?? []) {
      map[s.id] = 42;
    }
    return map;
  }),
  weeklyVolumeSummary: computed(() =>
    activePlanRef.value
      ? {
          cycleWeeks: activePlanRef.value.cycleWeeks,
          sessionsPerWeek: 1,
          minSessionMinutes: 42,
          maxSessionMinutes: 42,
          week1Sessions: [],
          weeklyVolumePreview: [
            {
              muscle: "Chest" as const,
              directSets: 12,
              effectiveSets: 12,
              priority: "focus" as const,
            },
          ],
          allWeeklyMuscles: [
            {
              muscle: "Chest" as const,
              directSets: 12,
              effectiveSets: 12,
              priority: "focus" as const,
            },
            {
              muscle: "Triceps" as const,
              directSets: 3,
              effectiveSets: 7.5,
              priority: "normal" as const,
            },
            {
              muscle: "Quads" as const,
              directSets: 3,
              effectiveSets: 3,
              priority: "maintain" as const,
            },
          ],
          totalWeeklyDirectSets: 18,
        }
      : null,
  ),
  activeSessionIndex: activeSessionIndexRef,
  isSwappedSession: mockIsSwappedSession,
  isOffPlanMode: mockIsOffPlanMode,
  isReadOnlyBasePreview: mockIsReadOnlyBasePreview,
  trainSessionToday: mockTrainSessionToday,
  markSessionDone: mockMarkSessionDone,
  reopenSession: mockReopenSession,
  showStarterBadge: ref(false),
  starterRemainingCount: ref(30),
  starterLimitCount: ref(30),
  isCoachLocked: ref(false),
  isInPastDueGrace: ref(false),
  isPollingCheckout: ref(false),
  isPlanSessionCompleted: isPlanSessionCompletedMock,
  isDeloadSessionCompleted: isDeloadSessionCompletedMock,
  regeneratePlan: vi.fn(),
  copyPlan: vi.fn(),
  isDeloadActive: isDeloadActiveRef,
  planViewMode: planViewModeRef,
  isShowingDeloadOverlay: isShowingDeloadOverlayMock,
  deloadDaysRemaining: deloadDaysRemainingRef,
  deloadEndsAt: ref<Date | null>(null),
  deloadProgressPercent: deloadProgressPercentRef,
  deloadCurrentDay: deloadCurrentDayRef,
  isDeloadReadyToComplete: isDeloadReadyToCompleteRef,
  canCompleteDeloadEarly: canCompleteDeloadEarlyRef,
  showPostDeloadTransition: showPostDeloadTransitionRef,
  completeDeloadEarly: vi.fn(),
  cancelDeload: vi.fn(),
  buildNewMesocycle: vi.fn(),
  dismissPostDeloadTransition: vi.fn(),
};

let onMountedPlanInit: (() => void) | null = null;

vi.mock("@/modules/aiCoach/presentation", () => ({
  usePlanTabViewModel: () => {
    onMounted(() => {
      onMountedPlanInit?.();
    });
    return mockPlanVm;
  },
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
  app.component("UiToggleGroup", defineComponent({ template: "<div><slot /></div>" }));
  app.component(
    "UiToggleGroupItem",
    defineComponent({ props: ["value"], template: "<button><slot /></button>" }),
  );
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

  it("renders per-session Deload and Deload-done badges on session cards when deload is active", () => {
    setLocale("de");
    const initialPlan = activePlanRef.value;
    activePlanRef.value = TrainingPlan.create("2026-11-15T00:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Einheit 3",
        focusDescription: "Pre-deload",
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
      {
        weekNumber: 2,
        sessionLabel: "Einheit 4",
        focusDescription: "Deload done",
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
        weekNumber: 2,
        sessionLabel: "Einheit 5",
        focusDescription: "Up next",
        exercises: [
          {
            exerciseName: "RDL",
            targetSets: 2,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
          },
        ],
      },
    ]);
    mockPlanVm.activeSessionIndex.value = 2;
    mockPlanVm.isPlanSessionCompleted.mockImplementation((id: string) => id === "W1-S1");
    mockPlanVm.isDeloadSessionCompleted.mockImplementation((id: string) => id === "W2-S1");
    isDeloadActiveRef.value = true;

    const mounted = mountPlanTab();
    try {
      const deloadDoneBadge = mounted.host.querySelector(
        '[data-testid="plan-session-deload-done-badge"]',
      );
      expect(deloadDoneBadge?.textContent).toContain("Deload erledigt");

      const deloadBadges = mounted.host.querySelectorAll(
        '[data-testid="plan-session-deload-badge"]',
      );
      expect(deloadBadges).toHaveLength(1);
      expect(deloadBadges[0]?.textContent).toContain("Deload");

      expect(mounted.host.querySelector('[data-testid="plan-view-mode-toggle"]')).not.toBeNull();
    } finally {
      activePlanRef.value = initialPlan;
      mockPlanVm.activeSessionIndex.value = 0;
      mockPlanVm.isPlanSessionCompleted.mockReturnValue(false);
      mockPlanVm.isDeloadSessionCompleted.mockReturnValue(false);
      planViewModeRef.value = "deload";
      isDeloadActiveRef.value = false;
      mounted.unmount();
    }
  });

  it("renders wrapped session 0 with Deload and Up Next badges instead of Done when plan wraps during active deload", () => {
    setLocale("de");
    const initialPlan = activePlanRef.value;
    activePlanRef.value = TrainingPlan.create("2026-11-15T00:00:00.000Z", 1, [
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
    ]);
    mockPlanVm.activeSessionIndex.value = 0;
    mockPlanVm.isPlanSessionCompleted.mockReturnValue(true);
    mockPlanVm.isDeloadSessionCompleted.mockReturnValue(true);
    isDeloadActiveRef.value = true;
    hasWrappedMock.value = true;

    const mounted = mountPlanTab();
    try {
      expect(
        mounted.host.querySelector('[data-testid="plan-session-deload-done-badge"]'),
      ).toBeNull();
      expect(
        mounted.host.querySelector('[data-testid="plan-session-deload-badge"]'),
      ).not.toBeNull();
      expect(mounted.text).toContain("Als Nächstes");
      expect(mounted.text).not.toContain("Erledigt");
    } finally {
      activePlanRef.value = initialPlan;
      mockPlanVm.activeSessionIndex.value = 0;
      mockPlanVm.isPlanSessionCompleted.mockReturnValue(false);
      mockPlanVm.isDeloadSessionCompleted.mockReturnValue(false);
      hasWrappedMock.value = false;
      planViewModeRef.value = "deload";
      isDeloadActiveRef.value = false;
      mounted.unmount();
    }
  });

  it("renders second-pass wrapped deload progression with session 0 as Deload erledigt and session 1 as Als Nächstes", () => {
    setLocale("de");
    const initialPlan = activePlanRef.value;
    activePlanRef.value = TrainingPlan.create("2026-11-15T00:00:00.000Z", 1, [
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
        focusDescription: "Pull",
        exercises: [
          {
            exerciseName: "Row",
            targetSets: 2,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
          },
        ],
      },
    ]);
    mockPlanVm.activeSessionIndex.value = 1;
    mockPlanVm.isPlanSessionCompleted.mockReturnValue(true);
    mockPlanVm.isDeloadSessionCompleted.mockImplementation((id: string) => id === "W1-S1");
    isDeloadActiveRef.value = true;
    hasWrappedMock.value = true;

    const mounted = mountPlanTab();
    try {
      const doneBadges = mounted.host.querySelectorAll(
        '[data-testid="plan-session-deload-done-badge"]',
      );
      expect(doneBadges).toHaveLength(1);
      expect(doneBadges[0]?.textContent).toContain("Deload erledigt");
      expect(mounted.text).toContain("Als Nächstes");
      expect(mounted.text).not.toContain("Erledigt\n");
    } finally {
      activePlanRef.value = initialPlan;
      mockPlanVm.activeSessionIndex.value = 0;
      mockPlanVm.isPlanSessionCompleted.mockReturnValue(false);
      mockPlanVm.isDeloadSessionCompleted.mockReturnValue(false);
      hasWrappedMock.value = false;
      planViewModeRef.value = "deload";
      isDeloadActiveRef.value = false;
      mounted.unmount();
    }
  });

  it("does not highlight wrapped base_done card with active border in Basisplan mode", () => {
    setLocale("de");
    const initialPlan = activePlanRef.value;
    activePlanRef.value = TrainingPlan.create("2026-11-15T00:00:00.000Z", 1, [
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
    ]);
    mockPlanVm.activeSessionIndex.value = 0;
    mockPlanVm.isPlanSessionCompleted.mockReturnValue(true);
    mockPlanVm.isDeloadSessionCompleted.mockReturnValue(true);
    isDeloadActiveRef.value = true;
    hasWrappedMock.value = true;
    planViewModeRef.value = "base";

    const mounted = mountPlanTab();
    try {
      const card = mounted.host.querySelector('[data-testid="plan-session-card"]');
      expect(card?.className).toContain("opacity-60");
      expect(card?.className).not.toContain("border-primary/30");
      expect(mounted.text).toContain("Erledigt");
      expect(mounted.text).not.toContain("Als Nächstes");
    } finally {
      activePlanRef.value = initialPlan;
      mockPlanVm.activeSessionIndex.value = 0;
      mockPlanVm.isPlanSessionCompleted.mockReturnValue(false);
      mockPlanVm.isDeloadSessionCompleted.mockReturnValue(false);
      hasWrappedMock.value = false;
      planViewModeRef.value = "deload";
      isDeloadActiveRef.value = false;
      mounted.unmount();
    }
  });
});

describe("auto-scroll to next workout", () => {
  const multiSessionPlan = TrainingPlan.create("2026-11-15T00:00:00.000Z", 2, [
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
        },
      ],
    },
    {
      weekNumber: 1,
      sessionLabel: "Lower A",
      focusDescription: "Squat & Hinge",
      exercises: [
        {
          exerciseName: "Back Squat",
          targetSets: 3,
          targetMetric: "reps",
          targetRepsMin: 6,
          targetRepsMax: 8,
        },
      ],
    },
    {
      weekNumber: 1,
      sessionLabel: "Upper B",
      focusDescription: "Overhead & Row",
      exercises: [
        {
          exerciseName: "Overhead Press",
          targetSets: 3,
          targetMetric: "reps",
          targetRepsMin: 8,
          targetRepsMax: 10,
        },
      ],
    },
  ]);

  function mountWithKeepAlive(initialShowPlan = true) {
    const host = document.createElement("div");
    const showPlan = ref(initialShowPlan);
    const DummyTab = defineComponent({ template: '<div data-testid="dummy-tab" />' });
    const Wrapper = defineComponent({
      setup() {
        return () => h(KeepAlive, null, { default: () => h(showPlan.value ? PlanTab : DummyTab) });
      },
    });
    const app = createApp(Wrapper);
    app.use(createPinia());
    app.component("EmptyState", defineComponent({ template: "<div><slot /></div>" }));
    app.component("UiBadge", defineComponent({ template: "<span><slot /></span>" }));
    app.component("UiButton", defineComponent({ template: "<button><slot /></button>" }));
    app.component("UiCard", defineComponent({ template: "<div><slot /></div>" }));
    app.mount(host);
    return {
      host,
      showPlan,
      unmount: () => app.unmount(),
    };
  }

  it("scrolls directly to the active session card on mount when layout metrics are present", async () => {
    const initialPlan = activePlanRef.value;
    const initialActiveIdx = mockPlanVm.activeSessionIndex.value;
    activePlanRef.value = multiSessionPlan;
    mockPlanVm.activeSessionIndex.value = 2;

    const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
    const scrollToSpy = vi.fn();
    const originalScrollTo = HTMLElement.prototype.scrollTo;
    HTMLElement.prototype.scrollTo = scrollToSpy;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.tagName === "MAIN") {
        return { top: 50, height: 600, bottom: 650, left: 0, right: 400, width: 400 } as DOMRect;
      }
      if (this.dataset?.sessionIndex === "2") {
        return { top: 750, height: 220, bottom: 970, left: 0, right: 400, width: 400 } as DOMRect;
      }
      return { top: 0, height: 0, bottom: 0, left: 0, right: 0, width: 0 } as DOMRect;
    };

    const mounted = mountPlanTab();
    try {
      await nextTick();
      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      expect(scrollToSpy).toHaveBeenCalledWith({ top: 684, behavior: "auto" });
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
      HTMLElement.prototype.scrollTo = originalScrollTo;
      activePlanRef.value = initialPlan;
      mockPlanVm.activeSessionIndex.value = initialActiveIdx;
      mounted.unmount();
    }
  });

  it("falls back to scrollIntoView when layout metrics are zero", async () => {
    const initialPlan = activePlanRef.value;
    const initialActiveIdx = mockPlanVm.activeSessionIndex.value;
    activePlanRef.value = multiSessionPlan;
    mockPlanVm.activeSessionIndex.value = 1;

    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    const scrollIntoViewCalls: Array<{ sessionIndex: string | undefined; options: unknown }> = [];
    HTMLElement.prototype.scrollIntoView = function (options?: boolean | ScrollIntoViewOptions) {
      scrollIntoViewCalls.push({ sessionIndex: this.dataset?.sessionIndex, options });
    };

    const mounted = mountPlanTab();
    try {
      await nextTick();
      expect(scrollIntoViewCalls).toEqual([
        { sessionIndex: "1", options: { behavior: "auto", block: "start" } },
      ]);
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
      activePlanRef.value = initialPlan;
      mockPlanVm.activeSessionIndex.value = initialActiveIdx;
      mounted.unmount();
    }
  });

  it("scrolls back to top: 0 when activeSessionIndex is 0 and container was scrolled down, without redundant scroll at top: 0", async () => {
    const initialPlan = activePlanRef.value;
    const initialActiveIdx = mockPlanVm.activeSessionIndex.value;
    activePlanRef.value = multiSessionPlan;
    mockPlanVm.activeSessionIndex.value = 0;

    const originalScrollTo = HTMLElement.prototype.scrollTo;
    const scrollToSpy = vi.fn();
    HTMLElement.prototype.scrollTo = scrollToSpy;

    const mounted = mountWithKeepAlive(true);
    try {
      await nextTick();
      expect(scrollToSpy).not.toHaveBeenCalled();

      const main = mounted.host.querySelector("main") as HTMLElement;
      main.scrollTop = 320;

      mounted.showPlan.value = false;
      await nextTick();
      mounted.showPlan.value = true;
      await nextTick();
      await nextTick();

      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: "auto" });
    } finally {
      HTMLElement.prototype.scrollTo = originalScrollTo;
      activePlanRef.value = initialPlan;
      mockPlanVm.activeSessionIndex.value = initialActiveIdx;
      mounted.unmount();
    }
  });

  it("scrolls only once on initial KeepAlive mount and re-scrolls on tab re-entry", async () => {
    const initialPlan = activePlanRef.value;
    const initialActiveIdx = mockPlanVm.activeSessionIndex.value;
    activePlanRef.value = multiSessionPlan;
    mockPlanVm.activeSessionIndex.value = 1;

    const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
    const originalScrollTo = HTMLElement.prototype.scrollTo;
    const scrollToSpy = vi.fn();
    HTMLElement.prototype.scrollTo = scrollToSpy;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.tagName === "MAIN") {
        return { top: 50, height: 600, bottom: 650, left: 0, right: 400, width: 400 } as DOMRect;
      }
      if (this.dataset?.sessionIndex === "1") {
        return { top: 400, height: 200, bottom: 600, left: 0, right: 400, width: 400 } as DOMRect;
      }
      if (this.dataset?.sessionIndex === "2") {
        return { top: 750, height: 220, bottom: 970, left: 0, right: 400, width: 400 } as DOMRect;
      }
      return { top: 0, height: 0, bottom: 0, left: 0, right: 0, width: 0 } as DOMRect;
    };

    const mounted = mountWithKeepAlive(true);
    try {
      await nextTick();
      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 334, behavior: "auto" });

      scrollToSpy.mockClear();
      mounted.showPlan.value = false;
      await nextTick();

      mockPlanVm.activeSessionIndex.value = 2;
      mounted.showPlan.value = true;
      await nextTick();
      await nextTick();

      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 684, behavior: "auto" });
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
      HTMLElement.prototype.scrollTo = originalScrollTo;
      activePlanRef.value = initialPlan;
      mockPlanVm.activeSessionIndex.value = initialActiveIdx;
      mounted.unmount();
    }
  });

  it("scrolls once plan finishes loading asynchronously without hijacking later reactive updates with same target", async () => {
    const initialPlan = activePlanRef.value;
    const initialActiveIdx = mockPlanVm.activeSessionIndex.value;
    const initialLoading = mockPlanVm.isLoading.value;

    activePlanRef.value = null;
    mockPlanVm.isLoading.value = true;
    mockPlanVm.activeSessionIndex.value = -1;

    const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
    const originalScrollTo = HTMLElement.prototype.scrollTo;
    const scrollToSpy = vi.fn();
    HTMLElement.prototype.scrollTo = scrollToSpy;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.tagName === "MAIN") {
        return { top: 50, height: 600, bottom: 650, left: 0, right: 400, width: 400 } as DOMRect;
      }
      if (this.dataset?.sessionIndex === "2") {
        return { top: 750, height: 220, bottom: 970, left: 0, right: 400, width: 400 } as DOMRect;
      }
      return { top: 0, height: 0, bottom: 0, left: 0, right: 0, width: 0 } as DOMRect;
    };

    const mounted = mountPlanTab();
    try {
      await nextTick();
      expect(scrollToSpy).not.toHaveBeenCalled();

      activePlanRef.value = multiSessionPlan;
      mockPlanVm.isLoading.value = false;
      mockPlanVm.activeSessionIndex.value = 2;
      await nextTick();

      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      expect(scrollToSpy).toHaveBeenCalledWith({ top: 684, behavior: "auto" });

      // Trigger the watcher again via displayedSessions.length while keeping the same createdAt + activeSessionIndex
      scrollToSpy.mockClear();
      activePlanRef.value = TrainingPlan.create(multiSessionPlan.createdAt, 2, [
        ...multiSessionPlan.sessions,
        {
          weekNumber: 2,
          sessionLabel: "Lower B",
          focusDescription: "Deadlift & Lunge",
          exercises: [
            {
              exerciseName: "Romanian Deadlift",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      ]);
      await nextTick();
      expect(scrollToSpy).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
      HTMLElement.prototype.scrollTo = originalScrollTo;
      activePlanRef.value = initialPlan;
      mockPlanVm.activeSessionIndex.value = initialActiveIdx;
      mockPlanVm.isLoading.value = initialLoading;
      mounted.unmount();
    }
  });

  it("scrolls to updated activeSessionIndex when remote logs finish syncing while PlanTab is active", async () => {
    const initialPlan = activePlanRef.value;
    const initialActiveIdx = mockPlanVm.activeSessionIndex.value;
    activePlanRef.value = multiSessionPlan;
    mockPlanVm.activeSessionIndex.value = 0;

    const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
    const originalScrollTo = HTMLElement.prototype.scrollTo;
    const scrollToSpy = vi.fn();
    HTMLElement.prototype.scrollTo = scrollToSpy;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.tagName === "MAIN") {
        return { top: 50, height: 600, bottom: 650, left: 0, right: 400, width: 400 } as DOMRect;
      }
      if (this.dataset?.sessionIndex === "2") {
        return { top: 750, height: 220, bottom: 970, left: 0, right: 400, width: 400 } as DOMRect;
      }
      return { top: 0, height: 0, bottom: 0, left: 0, right: 0, width: 0 } as DOMRect;
    };

    const mounted = mountPlanTab();
    try {
      await nextTick();
      expect(scrollToSpy).not.toHaveBeenCalled();

      mockPlanVm.activeSessionIndex.value = 2;
      await nextTick();

      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      expect(scrollToSpy).toHaveBeenCalledWith({ top: 684, behavior: "auto" });
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
      HTMLElement.prototype.scrollTo = originalScrollTo;
      activePlanRef.value = initialPlan;
      mockPlanVm.activeSessionIndex.value = initialActiveIdx;
      mounted.unmount();
    }
  });

  it("re-scrolls when activePlan is replaced in-place without isLoading toggling (e.g. restartCycle)", async () => {
    const initialPlan = activePlanRef.value;
    const initialActiveIdx = mockPlanVm.activeSessionIndex.value;
    activePlanRef.value = multiSessionPlan;
    mockPlanVm.activeSessionIndex.value = 0;

    const originalScrollTo = HTMLElement.prototype.scrollTo;
    const scrollToSpy = vi.fn();
    HTMLElement.prototype.scrollTo = scrollToSpy;

    const mounted = mountPlanTab();
    try {
      await nextTick();
      expect(scrollToSpy).not.toHaveBeenCalled();

      const main = mounted.host.querySelector("main") as HTMLElement;
      main.scrollTop = 320;

      activePlanRef.value = multiSessionPlan.restartCycle(new Date("2026-12-01T00:00:00.000Z"));
      await nextTick();

      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: "auto" });
    } finally {
      HTMLElement.prototype.scrollTo = originalScrollTo;
      activePlanRef.value = initialPlan;
      mockPlanVm.activeSessionIndex.value = initialActiveIdx;
      mounted.unmount();
    }
  });

  it("accounts for existing mainEl.scrollTop and respects the 2px threshold", async () => {
    const initialPlan = activePlanRef.value;
    const initialActiveIdx = mockPlanVm.activeSessionIndex.value;
    activePlanRef.value = multiSessionPlan;
    mockPlanVm.activeSessionIndex.value = 1;

    const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
    const originalScrollTo = HTMLElement.prototype.scrollTo;
    const scrollToSpy = vi.fn();
    HTMLElement.prototype.scrollTo = scrollToSpy;

    let cardTop = 450;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.tagName === "MAIN") {
        return { top: 50, height: 600, bottom: 650, left: 0, right: 400, width: 400 } as DOMRect;
      }
      if (this.dataset?.sessionIndex === "1") {
        return {
          top: cardTop,
          height: 200,
          bottom: cardTop + 200,
          left: 0,
          right: 400,
          width: 400,
        } as DOMRect;
      }
      return { top: 0, height: 0, bottom: 0, left: 0, right: 0, width: 0 } as DOMRect;
    };

    const mounted = mountWithKeepAlive(true);
    try {
      await nextTick();
      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 384, behavior: "auto" });

      // Simulate user already scrolled to 200 and card at 450 -> 200 + (450 - 50) - 16 = 584
      scrollToSpy.mockClear();
      const main = mounted.host.querySelector("main") as HTMLElement;
      main.scrollTop = 200;
      mounted.showPlan.value = false;
      await nextTick();
      cardTop = 450;
      mounted.showPlan.value = true;
      await nextTick();
      await nextTick();
      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      expect(scrollToSpy).toHaveBeenLastCalledWith({ top: 584, behavior: "auto" });

      // Within 2px threshold: 200 + (67 - 50) - 16 = 201 (|201 - 200| = 1 <= 2) -> skip scrollTo
      scrollToSpy.mockClear();
      mounted.showPlan.value = false;
      await nextTick();
      main.scrollTop = 200;
      cardTop = 67;
      mounted.showPlan.value = true;
      await nextTick();
      await nextTick();
      expect(scrollToSpy).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
      HTMLElement.prototype.scrollTo = originalScrollTo;
      activePlanRef.value = initialPlan;
      mockPlanVm.activeSessionIndex.value = initialActiveIdx;
      mounted.unmount();
    }
  });

  it("scrolls only once on cold mount when viewmodel initializes activePlan synchronously in onMounted", async () => {
    const initialPlan = activePlanRef.value;
    const initialActiveIdx = mockPlanVm.activeSessionIndex.value;
    activePlanRef.value = null;
    mockPlanVm.activeSessionIndex.value = -1;
    onMountedPlanInit = () => {
      activePlanRef.value = multiSessionPlan;
      mockPlanVm.activeSessionIndex.value = 1;
    };

    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    const scrollIntoViewCalls: Array<{ sessionIndex: string | undefined; options: unknown }> = [];
    HTMLElement.prototype.scrollIntoView = function (options?: boolean | ScrollIntoViewOptions) {
      scrollIntoViewCalls.push({ sessionIndex: this.dataset?.sessionIndex, options });
    };

    const mounted = mountWithKeepAlive(true);
    try {
      await nextTick();
      await nextTick();
      expect(scrollIntoViewCalls).toEqual([
        { sessionIndex: "1", options: { behavior: "auto", block: "start" } },
      ]);
    } finally {
      onMountedPlanInit = null;
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
      activePlanRef.value = initialPlan;
      mockPlanVm.activeSessionIndex.value = initialActiveIdx;
      mounted.unmount();
    }
  });

  it("does not scroll when activeSessionIndex is -1", async () => {
    const initialPlan = activePlanRef.value;
    const initialActiveIdx = mockPlanVm.activeSessionIndex.value;
    activePlanRef.value = multiSessionPlan;
    mockPlanVm.activeSessionIndex.value = -1;

    const originalScrollTo = HTMLElement.prototype.scrollTo;
    const scrollToSpy = vi.fn();
    HTMLElement.prototype.scrollTo = scrollToSpy;

    const mounted = mountPlanTab();
    try {
      await nextTick();
      expect(scrollToSpy).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.scrollTo = originalScrollTo;
      activePlanRef.value = initialPlan;
      mockPlanVm.activeSessionIndex.value = initialActiveIdx;
      mounted.unmount();
    }
  });

  it("renders card-footer Train Today, Mark Done, and Reopen actions and hides all footer actions in read-only deload base preview", async () => {
    const initialPlan = activePlanRef.value;
    const initialActiveIdx = activeSessionIndexRef.value;
    activePlanRef.value = multiSessionPlan;
    activeSessionIndexRef.value = 1; // index 1 is active (W1-S2)
    mockIsSwappedSession.value = true;
    isDeloadActiveRef.value = false;
    planViewModeRef.value = "deload";
    isPlanSessionCompletedMock.mockImplementation((id: string) => id === "W1-S1"); // index 0 done

    mockTrainSessionToday.mockClear();
    mockMarkSessionDone.mockClear();
    mockReopenSession.mockClear();

    const mounted = mountPlanTab();
    try {
      await nextTick();
      const cards = mounted.host.querySelectorAll('[data-testid="plan-session-card"]');
      expect(cards).toHaveLength(3);

      // Card 0 (base_done): shows Reopen ONLY (no Train Today / Mark Done)
      expect(cards[0]?.querySelector('[data-testid="plan-reopen-W1-S1"]')).not.toBeNull();
      expect(cards[0]?.querySelector('[data-testid="plan-train-today-W1-S1"]')).toBeNull();
      expect(cards[0]?.querySelector('[data-testid="plan-mark-done-W1-S1"]')).toBeNull();

      // Card 1 (active swapped): shows Today badge + Mark Done ONLY (hides redundant Train Today)
      expect(cards[1]?.textContent).toContain("Today");
      expect(cards[1]?.querySelector('[data-testid="plan-train-today-W1-S2"]')).toBeNull();
      const markDoneBtn = cards[1]?.querySelector<HTMLButtonElement>(
        '[data-testid="plan-mark-done-W1-S2"]',
      );
      expect(markDoneBtn).not.toBeNull();
      markDoneBtn?.click();
      expect(mockMarkSessionDone).toHaveBeenCalledWith("W1-S2");

      // Card 2 (open non-active): shows Train Today + Mark Done
      const trainTodayBtn = cards[2]?.querySelector<HTMLButtonElement>(
        '[data-testid="plan-train-today-W1-S3"]',
      );
      expect(trainTodayBtn).not.toBeNull();
      expect(cards[2]?.querySelector('[data-testid="plan-mark-done-W1-S3"]')).not.toBeNull();
      trainTodayBtn?.click();
      expect(mockTrainSessionToday).toHaveBeenCalledWith("W1-S3");

      // Off-plan mode: Train Today stays visible on the UP NEXT card so the user can jump back to it in 1 tap
      mockIsSwappedSession.value = false;
      mockIsOffPlanMode.value = true;
      await nextTick();
      expect(cards[1]?.textContent).toContain("Up Next");
      expect(cards[1]?.querySelector('[data-testid="plan-train-today-W1-S2"]')).not.toBeNull();

      // Active deload + base preview -> strictly read-only (all footer actions hidden, badge stays Up Next even when swapped)
      mockIsOffPlanMode.value = false;
      mockIsSwappedSession.value = true;
      isDeloadActiveRef.value = true;
      planViewModeRef.value = "base";
      await nextTick();
      expect(cards[1]?.textContent).toContain("Up Next");
      expect(cards[1]?.textContent).not.toContain("Today");
      expect(mounted.host.querySelector('[data-testid^="plan-train-today-"]')).toBeNull();
      expect(mounted.host.querySelector('[data-testid^="plan-mark-done-"]')).toBeNull();
      expect(mounted.host.querySelector('[data-testid^="plan-reopen-"]')).toBeNull();
    } finally {
      mockIsSwappedSession.value = false;
      mockIsOffPlanMode.value = false;
      isDeloadActiveRef.value = false;
      planViewModeRef.value = "deload";
      isPlanSessionCompletedMock.mockReset();
      activePlanRef.value = initialPlan;
      activeSessionIndexRef.value = initialActiveIdx;
      mounted.unmount();
    }
  });

  it("renders quiet session duration metadata and a default-collapsed weekly volume table that expands on tap", async () => {
    setLocale("en");
    const mounted = mountPlanTab();
    try {
      await nextTick();
      const durationBadge = mounted.host.querySelector(
        '[data-testid="plan-session-duration-badge"]',
      );
      expect(durationBadge?.textContent).toContain("~42 min");

      // Default-collapsed: quiet title + total sets visible, detailed muscle table hidden
      const toggleBtn = mounted.host.querySelector<HTMLButtonElement>(
        '[data-testid="plan-weekly-volume-toggle"]',
      );
      expect(toggleBtn).not.toBeNull();
      expect(toggleBtn?.textContent).toContain("Weekly Volume");
      expect(toggleBtn?.textContent).toContain("18 sets");
      expect(mounted.host.querySelector('[data-testid="plan-weekly-volume-details"]')).toBeNull();

      toggleBtn?.click();
      await nextTick();
      const details = mounted.host.querySelector('[data-testid="plan-weekly-volume-details"]');
      expect(details).not.toBeNull();
      expect(details?.textContent).toContain("Muscle Group");
      expect(details?.textContent).toContain("Direct");
      expect(details?.textContent).toContain("Eff.");
      expect(details?.textContent).toContain("Chest");
      expect(details?.textContent).toContain("Focus");
      expect(details?.textContent).toContain("12");
      expect(details?.textContent).toContain("—");
      expect(details?.textContent).toContain("Triceps");
      expect(details?.textContent).toContain("7.5");

      // Switching to a newly created plan collapses the volume disclosure again
      const initialPlan = activePlanRef.value;
      activePlanRef.value = {
        ...initialPlan!,
        createdAt: "2026-12-31T15:00:00.000Z",
      };
      await nextTick();
      expect(mounted.host.querySelector('[data-testid="plan-weekly-volume-details"]')).toBeNull();
      activePlanRef.value = initialPlan;
    } finally {
      mounted.unmount();
    }
  });
});
