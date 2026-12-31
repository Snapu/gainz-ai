import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, nextTick, reactive, ref } from "vue";
import {
  type DisplayExercise,
  type DisplayWorkoutGroup,
  groupWorkout,
} from "@/modules/aiCoach/presentation";

// Mock child components that are not under test
vi.mock("@/shared/presentation/components/TrainInteractionDeck.vue", () => ({
  default: {
    name: "TrainInteractionDeck",
    props: [
      "currentExercise",
      "currentProgress",
      "isWorkoutComplete",
      "isOffPlan",
      "isCycleComplete",
      "lastFreeExerciseName",
    ],
    emits: ["logCurrent", "logCustom", "logLastFree", "skipRest"],
    template: `
      <div
        data-testid="train-interaction-deck-stub"
        :data-workout-complete="String(Boolean(isWorkoutComplete))"
        :data-off-plan="String(Boolean(isOffPlan))"
        :data-cycle-complete="String(Boolean(isCycleComplete))"
      />
    `,
  },
}));
vi.mock("@/modules/aiCoach/presentation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/aiCoach/presentation")>();
  return {
    ...actual,
    WorkoutExerciseCard: {
      props: ["exercise", "loggedSets", "supersetLabel"],
      template:
        "<div class='exercise-card' :data-superset-label='supersetLabel'>{{ exercise?.exerciseName }} ({{ loggedSets?.length ?? 0 }})</div>",
    },
  };
});
vi.mock("@/shared/presentation/components/EmptyState.vue", () => ({
  default: {
    props: ["title", "description"],
    template: "<div data-testid='empty-state-stub'><span>{{ title }}</span><slot /></div>",
  },
}));
vi.mock("@/shared/presentation/components/ui/UiBottomSheet.vue", () => ({
  default: {
    props: ["open", "title"],
    emits: ["update:open"],
    template: "<div v-if='open' data-testid='session-picker-sheet'><slot /></div>",
  },
}));
vi.mock("@/shared/presentation/components/ui/UiCard.vue", () => ({
  default: { template: "<div class='ui-card'><slot /></div>" },
}));
vi.mock("@/shared/presentation/components/ui/UiBadge.vue", () => ({
  default: { template: "<span><slot /></span>" },
}));
vi.mock("@/shared/presentation/components/ui/UiButton.vue", () => ({
  default: { template: "<button><slot /></button>" },
}));

const mockAllWorkoutGroups = ref<DisplayWorkoutGroup[] | null>(null);
const mockVisibleGroupIndex = ref(0);
const mockCompletedMap = ref(new Map<string, boolean>());
const mockLogsByExercise = ref(new Map<string, { id: string }[]>());
const mockActiveExerciseForDeck = ref<DisplayExercise | null>(null);
const mockSelectedSupersetExerciseName = ref<string | null>(null);
const mockIsWorkoutComplete = ref(false);
const mockRestTimerStore = reactive({
  isResting: false,
  formattedTime: "00:00",
  isOvertime: false,
});
const mockChatStore = reactive({ isLoading: false });
const mockSelectSupersetExercise = vi.fn((name: string) => {
  mockSelectedSupersetExerciseName.value = name;
});
const mockIsDeloadActive = ref(false);
const mockIsDeloadReadyToComplete = ref(false);
const mockDeloadCurrentDay = ref(1);
const mockCompleteDeloadEarly = vi.fn();
const mockHasActivePlan = ref(true);
const mockIsRestDay = ref(false);
const mockIsOffPlanMode = ref(false);
const mockIsSwappedSession = ref(false);
const mockIsCycleCompleteView = ref(false);
const mockShowColdReturnReentry = ref(false);
const mockDaysSinceLastLog = ref<number | null>(null);
const mockActiveSessionLabel = ref("Upper A");
const mockSessionPickerWeeks = ref<
  Array<{
    weekNumber: number;
    sessions: Array<{
      id: string;
      weekNumber: number;
      sessionLabel: string;
      focusDescription: string;
      isUpNext: boolean;
      isActive: boolean;
      recoveryHint: { kind: "recovering" | "above_mrv"; label: string } | null;
    }>;
  }>
>([]);
const mockCompletedPickerSessions = ref<
  Array<{
    id: string;
    weekNumber: number;
    sessionLabel: string;
    focusDescription: string;
    canReopen: boolean;
  }>
>([]);
const mockCurrentSessionElapsedText = ref<string | null>(null);
const mockIsOnline = ref(true);
const mockOtherTodaysLogs = ref<
  Array<{ id: string; exerciseName: string; reps?: number; weight?: number }>
>([]);
const mockShowForgottenSwapHint = ref(false);
const mockFreeTrainingGroups = ref<
  Array<{
    key: string;
    exerciseName: string;
    logs: Array<{ id: string; exerciseName: string; reps?: number; weight?: number }>;
  }>
>([]);
const mockLastLoggedFreeExercise = ref<string | null>(null);
const mockSelectSessionForToday = vi.fn();
const mockSelectOffPlanForToday = vi.fn();
const mockResetSessionToDefault = vi.fn();
const mockOverrideRestDayLocally = vi.fn();
const mockReopenCompletedSession = vi.fn();
const mockDismissColdReturnReentry = vi.fn();
const mockRestartCycleFromHome = vi.fn();
const mockGenerateNewPlanFromHome = vi.fn();
const mockHandleAddFreeSet = vi.fn();
const mockHandleDeckLogLastFree = vi.fn();

vi.mock("@/modules/deload/presentation", () => ({
  DeloadEndSheet: {
    name: "DeloadEndSheet",
    props: ["open", "canCompleteEarly"],
    template: '<div data-testid="deload-end-sheet-stub" />',
  },
}));

vi.mock("@/views/composables/useHomeWorkoutViewModel", () => ({
  useHomeWorkoutViewModel: () => ({
    router: { push: vi.fn() },
    editLog: vi.fn(),
    chatStore: mockChatStore,
    hasActivePlan: mockHasActivePlan,
    isRestDay: mockIsRestDay,
    isCoachRestDay: ref(false),
    isWorkoutComplete: mockIsWorkoutComplete,
    sessionSelection: ref("default"),
    isOffPlanMode: mockIsOffPlanMode,
    isSwappedSession: mockIsSwappedSession,
    isCycleCompleted: mockIsCycleCompleteView,
    isCycleCompleteView: mockIsCycleCompleteView,
    daysSinceLastLog: mockDaysSinceLastLog,
    activeSessionLabel: mockActiveSessionLabel,
    sessionPickerWeeks: mockSessionPickerWeeks,
    completedPickerSessions: mockCompletedPickerSessions,
    showColdReturnReentry: mockShowColdReturnReentry,
    otherTodaysLogs: mockOtherTodaysLogs,
    showForgottenSwapHint: mockShowForgottenSwapHint,
    freeTrainingGroups: mockFreeTrainingGroups,
    lastLoggedFreeExercise: mockLastLoggedFreeExercise,
    selectSessionForToday: mockSelectSessionForToday,
    selectOffPlanForToday: mockSelectOffPlanForToday,
    resetSessionToDefault: mockResetSessionToDefault,
    overrideRestDayLocally: mockOverrideRestDayLocally,
    reopenCompletedSession: mockReopenCompletedSession,
    dismissColdReturnReentry: mockDismissColdReturnReentry,
    restartCycleFromHome: mockRestartCycleFromHome,
    generateNewPlanFromHome: mockGenerateNewPlanFromHome,
    handleAddFreeSet: mockHandleAddFreeSet,
    handleDeckLogLastFree: mockHandleDeckLogLastFree,
    allWorkoutGroups: mockAllWorkoutGroups,
    currentSessionElapsedText: mockCurrentSessionElapsedText,
    getExerciseProgress: (name: string) => ({
      done: mockCompletedMap.value.get(name) ? 3 : 0,
      isCompleted: mockCompletedMap.value.get(name) ?? false,
      progressPercent: mockCompletedMap.value.get(name) ? 100 : 0,
    }),
    getExerciseProgression: () => null,
    isHighlighted: () => false,
    getLastSessionSummary: () => null,
    getTodaysLogsForExercise: (name: string) => mockLogsByExercise.value.get(name) ?? [],
    handleLogArbitrary: vi.fn(),
    skipRest: vi.fn(),
    visibleGroupIndex: mockVisibleGroupIndex,
    activeExerciseForDeck: mockActiveExerciseForDeck,
    activeExerciseProgress: null,
    selectedSupersetExerciseName: mockSelectedSupersetExerciseName,
    selectSupersetExercise: mockSelectSupersetExercise,
    handleDeckLogCurrent: vi.fn(),
    openGoogleSearch: vi.fn(),
    restTimerStore: mockRestTimerStore,
    isDeloadActive: mockIsDeloadActive,
    deloadDaysRemaining: ref(0),
    deloadProgressPercent: ref(0),
    deloadEndsAt: ref(null),
    deloadCurrentDay: mockDeloadCurrentDay,
    isDeloadReadyToComplete: mockIsDeloadReadyToComplete,
    canCompleteDeloadEarly: ref(false),
    deloadRecommendationKind: ref(null),
    accumulatedWeeks: ref(0),
    thresholdWeeks: ref(6),
    showPostDeloadTransition: ref(false),
    isCoachLocked: ref(false),
    isOnline: mockIsOnline,
    startDeloadFromHome: vi.fn(),
    snoozeDeloadFromHome: vi.fn(),
    dismissDeloadPrompt: vi.fn(),
    completeDeloadEarly: mockCompleteDeloadEarly,
    cancelDeload: vi.fn(),
    buildNewMesocycleWithCoach: vi.fn(),
    dismissPostDeloadTransition: vi.fn(),
  }),
}));

import HomeTab from "./HomeTab.vue";

describe("HomeTab Stepper Highlights", () => {
  beforeEach(() => {
    mockChatStore.isLoading = false;
    mockCompletedMap.value = new Map<string, boolean>();
    mockLogsByExercise.value = new Map<string, { id: string }[]>();
    mockVisibleGroupIndex.value = 0;
    mockIsWorkoutComplete.value = false;
    mockRestTimerStore.isResting = false;
    mockRestTimerStore.formattedTime = "00:00";
    mockRestTimerStore.isOvertime = false;
    mockIsDeloadActive.value = false;
    mockIsDeloadReadyToComplete.value = false;
    mockDeloadCurrentDay.value = 1;
    mockCompleteDeloadEarly.mockClear();
    mockHasActivePlan.value = true;
    mockIsRestDay.value = false;
    mockIsOffPlanMode.value = false;
    mockIsSwappedSession.value = false;
    mockIsCycleCompleteView.value = false;
    mockShowColdReturnReentry.value = false;
    mockDaysSinceLastLog.value = null;
    mockActiveSessionLabel.value = "Upper A";
    mockSessionPickerWeeks.value = [];
    mockCompletedPickerSessions.value = [];
    mockCurrentSessionElapsedText.value = null;
    mockIsOnline.value = true;
    mockOtherTodaysLogs.value = [];
    mockShowForgottenSwapHint.value = false;
    mockFreeTrainingGroups.value = [];
    mockLastLoggedFreeExercise.value = null;
    mockSelectSessionForToday.mockClear();
    mockSelectOffPlanForToday.mockClear();
    mockResetSessionToDefault.mockClear();
    mockOverrideRestDayLocally.mockClear();
    mockReopenCompletedSession.mockClear();
    mockDismissColdReturnReentry.mockClear();
    mockRestartCycleFromHome.mockClear();
    mockGenerateNewPlanFromHome.mockClear();
    mockHandleAddFreeSet.mockClear();
    mockHandleDeckLogLastFree.mockClear();
    mockAllWorkoutGroups.value = [
      {
        id: "g-0",
        isSuperset: false,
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
        id: "g-1",
        isSuperset: false,
        exercises: [
          {
            exerciseName: "Incline DB Press",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 10,
            targetRepsMax: 10,
          },
        ],
      },
      {
        id: "g-2",
        isSuperset: false,
        exercises: [
          {
            exerciseName: "Cable Flyes",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 12,
            targetRepsMax: 12,
          },
        ],
      },
    ];
  });

  it("uniquely highlights the currently visible step and does NOT falsely highlight activeGroupIndex with primary color", async () => {
    const container = document.createElement("div");
    const app = createApp(HomeTab);
    app.mount(container);
    await nextTick();

    // User is viewing group 1, but group 0 is incomplete (activeGroupIndex = 0)
    mockVisibleGroupIndex.value = 1;
    await nextTick();

    const stepButtons = container.querySelectorAll(
      "[data-testid='workout-stepper'] button[aria-label]",
    );
    expect(stepButtons.length).toBe(3);

    // Group 0 (incomplete, not visible) should NOT have primary color or activeGroupIndex primary tint
    const bar0 = stepButtons[0].querySelector("div");
    expect(bar0?.className).not.toContain("bg-primary");
    expect(bar0?.className).toContain("bg-white/10");

    // Group 1 (visible) should have primary color and ring
    const bar1 = stepButtons[1].querySelector("div");
    expect(bar1?.className).toContain("bg-primary");
    expect(bar1?.className).toContain("ring-2");

    // Group 2 (incomplete, not visible) should be inactive
    const bar2 = stepButtons[2].querySelector("div");
    expect(bar2?.className).not.toContain("bg-primary");
    expect(bar2?.className).toContain("bg-white/10");

    app.unmount();
  });

  it("correctly styles completed visible and non-visible steps", async () => {
    mockCompletedMap.value.set("Bench Press", true);
    mockVisibleGroupIndex.value = 0;

    const container = document.createElement("div");
    const app = createApp(HomeTab);
    app.mount(container);
    await nextTick();

    // User views completed Group 0
    mockVisibleGroupIndex.value = 0;
    await nextTick();

    const stepButtons = container.querySelectorAll(
      "[data-testid='workout-stepper'] button[aria-label]",
    );

    // Group 0 is completed AND visible: emerald with ring
    const bar0 = stepButtons[0].querySelector("div");
    expect(bar0?.className).toContain("bg-emerald-500");
    expect(bar0?.className).toContain("ring-2");

    // User navigates to Group 1
    mockVisibleGroupIndex.value = 1;
    await nextTick();

    // Group 0 is completed but NOT visible: emerald without ring
    expect(bar0?.className).toContain("bg-emerald-500/80");
    expect(bar0?.className).not.toContain("ring-2");

    // Group 1 is visible and incomplete: primary with ring
    const bar1 = stepButtons[1].querySelector("div");
    expect(bar1?.className).toContain("bg-primary");
    expect(bar1?.className).toContain("ring-2");

    app.unmount();
  });

  function mockGalleryLayout(gallery: HTMLElement, offsets = [0, 376, 752]) {
    const children = gallery.children;
    offsets.forEach((offset, idx) => {
      if (children[idx]) {
        Object.defineProperty(children[idx], "offsetLeft", { value: offset, configurable: true });
      }
    });
  }

  it("updates visibleGroupIndex and triggers scroll when a stepper button is clicked", async () => {
    const container = document.createElement("div");
    const app = createApp(HomeTab);
    app.mount(container);
    await nextTick();

    const gallery = container.querySelector(".overflow-x-auto") as HTMLElement;
    const scrollToSpy = vi.fn();
    gallery.scrollTo = scrollToSpy;

    mockGalleryLayout(gallery);

    const stepButtons = container.querySelectorAll(
      "[data-testid='workout-stepper'] button[aria-label]",
    );
    (stepButtons[2] as HTMLButtonElement).click();
    await nextTick();

    expect(mockVisibleGroupIndex.value).toBe(2);
    expect(scrollToSpy).toHaveBeenCalledWith({
      left: 752,
      behavior: "smooth",
    });

    app.unmount();
  });

  it("synchronizes visibleGroupIndex when user scrolls the gallery container", async () => {
    const container = document.createElement("div");
    const app = createApp(HomeTab);
    app.mount(container);
    await nextTick();

    const gallery = container.querySelector(".overflow-x-auto") as HTMLElement;
    mockGalleryLayout(gallery);

    // User scrolled to item 1
    Object.defineProperty(gallery, "scrollLeft", { value: 376, configurable: true });
    gallery.dispatchEvent(new Event("scroll"));
    await nextTick();

    expect(mockVisibleGroupIndex.value).toBe(1);

    // Scrollend event confirms settlement on item 1
    gallery.dispatchEvent(new Event("scrollend"));
    await nextTick();

    expect(mockVisibleGroupIndex.value).toBe(1);

    app.unmount();
  });

  it("ignores intermediate scroll events while a programmatic smooth scroll is running", async () => {
    const container = document.createElement("div");
    const app = createApp(HomeTab);
    app.mount(container);
    await nextTick();

    const gallery = container.querySelector(".overflow-x-auto") as HTMLElement;
    gallery.scrollTo = vi.fn();
    mockGalleryLayout(gallery);

    // Click step 2: initiates programmatic scroll to index 2
    const stepButtons = container.querySelectorAll(
      "[data-testid='workout-stepper'] button[aria-label]",
    );
    (stepButtons[2] as HTMLButtonElement).click();
    await nextTick();

    expect(mockVisibleGroupIndex.value).toBe(2);

    // Mid-scroll, intermediate scroll event fires passing by step 1
    Object.defineProperty(gallery, "scrollLeft", { value: 376, configurable: true });
    gallery.dispatchEvent(new Event("scroll"));
    await nextTick();

    // visibleGroupIndex must NOT be clobbered back to 1
    expect(mockVisibleGroupIndex.value).toBe(2);

    app.unmount();
  });

  describe("Superset Auto-Scroll", () => {
    beforeEach(() => {
      mockCompletedMap.value = new Map<string, boolean>();
      mockVisibleGroupIndex.value = 0;
      mockSelectedSupersetExerciseName.value = null;
      mockSelectSupersetExercise.mockClear();
      mockAllWorkoutGroups.value = [
        {
          id: "g-0",
          isSuperset: true,
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
            {
              exerciseName: "Barbell Row",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      ];
    });

    it("smoothly scrolls main to the newly selected superset exercise when switch button is clicked", async () => {
      const container = document.createElement("div");
      const app = createApp(HomeTab);
      app.mount(container);
      await nextTick();

      const main = container.querySelector("main") as HTMLElement;
      const scrollToSpy = vi.fn();
      main.scrollTo = scrollToSpy;

      // Mock bounding rects and header offset
      main.getBoundingClientRect = () =>
        ({ top: 50, height: 600, bottom: 650, left: 0, right: 400, width: 400 }) as DOMRect;

      const cards = container.querySelectorAll<HTMLElement>("[data-exercise-name]");
      expect(cards.length).toBe(2);

      cards[0].getBoundingClientRect = () =>
        ({ top: 138, height: 200, bottom: 338, left: 0, right: 400, width: 400 }) as DOMRect;
      cards[1].getBoundingClientRect = () =>
        ({ top: 350, height: 200, bottom: 550, left: 0, right: 400, width: 400 }) as DOMRect;

      const pills = container.querySelectorAll<HTMLButtonElement>("[data-testid='superset-pill']");
      expect(pills.length).toBe(2);
      pills[1].click();
      await nextTick();

      expect(mockSelectSupersetExercise).toHaveBeenCalledWith("Barbell Row");
      expect(scrollToSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          behavior: "smooth",
          top: expect.any(Number),
        }),
      );

      app.unmount();
    });

    it("falls back to scrollIntoView when container layout metrics are zero", async () => {
      const container = document.createElement("div");
      const app = createApp(HomeTab);
      app.mount(container);
      await nextTick();

      const cards = container.querySelectorAll<HTMLElement>("[data-exercise-name]");
      expect(cards.length).toBe(2);

      const scrollIntoViewSpy = vi.fn();
      cards[1].scrollIntoView = scrollIntoViewSpy;

      const pills = container.querySelectorAll<HTMLButtonElement>("[data-testid='superset-pill']");
      expect(pills.length).toBe(2);
      pills[1].click();
      await nextTick();

      expect(mockSelectSupersetExercise).toHaveBeenCalledWith("Barbell Row");
      expect(scrollIntoViewSpy).toHaveBeenCalledWith({
        behavior: "smooth",
        block: "nearest",
      });

      app.unmount();
    });

    it("triggers scroll when selectedSupersetExerciseName changes via reactive watch", async () => {
      const container = document.createElement("div");
      const app = createApp(HomeTab);
      app.mount(container);
      await nextTick();

      const main = container.querySelector("main") as HTMLElement;
      const scrollToSpy = vi.fn();
      main.scrollTo = scrollToSpy;

      main.getBoundingClientRect = () =>
        ({ top: 50, height: 600, bottom: 650, left: 0, right: 400, width: 400 }) as DOMRect;

      const cards = container.querySelectorAll<HTMLElement>("[data-exercise-name]");
      cards[1].getBoundingClientRect = () =>
        ({ top: 350, height: 200, bottom: 550, left: 0, right: 400, width: 400 }) as DOMRect;

      mockSelectedSupersetExerciseName.value = "Barbell Row";
      await nextTick();

      expect(scrollToSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          behavior: "smooth",
          top: expect.any(Number),
        }),
      );

      app.unmount();
    });

    it("scopes exercise card query to the active superset group slide when an exercise appears in earlier groups", async () => {
      mockVisibleGroupIndex.value = 1;
      mockAllWorkoutGroups.value = [
        {
          id: "g-0",
          isSuperset: false,
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 10,
              targetRepsMax: 10,
            },
          ],
        },
        {
          id: "g-1",
          isSuperset: true,
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
            {
              exerciseName: "Barbell Row",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      ];

      const container = document.createElement("div");
      const app = createApp(HomeTab);
      app.mount(container);
      await nextTick();

      // User navigated to group 1
      mockVisibleGroupIndex.value = 1;
      await nextTick();

      const main = container.querySelector("main") as HTMLElement;
      const scrollToSpy = vi.fn();
      main.scrollTo = scrollToSpy;

      main.getBoundingClientRect = () =>
        ({ top: 50, height: 600, bottom: 650, left: 0, right: 400, width: 400 }) as DOMRect;

      // Group 0 has 1 Bench Press card. Group 1 has 2 cards: Bench Press and Barbell Row.
      const cards = container.querySelectorAll<HTMLElement>("[data-exercise-name]");
      expect(cards.length).toBe(3);

      // Card 0 (in group 0): top 100
      cards[0].getBoundingClientRect = () =>
        ({ top: 100, height: 200, bottom: 300, left: 0, right: 400, width: 400 }) as DOMRect;
      // Card 1 (Bench Press in active group 1): top 300
      cards[1].getBoundingClientRect = () =>
        ({ top: 300, height: 200, bottom: 500, left: 0, right: 400, width: 400 }) as DOMRect;
      // Card 2 (Barbell Row in active group 1): top 520
      cards[2].getBoundingClientRect = () =>
        ({ top: 520, height: 200, bottom: 720, left: 0, right: 400, width: 400 }) as DOMRect;

      // Select Bench Press in active group 1
      mockSelectedSupersetExerciseName.value = "Bench Press";
      await nextTick();

      // Top should be calculated relative to card[1] (top 300 in group 1), NOT card[0] (top 100 in group 0)
      // cardRect.top (300) - containerRect.top (50) - 0 = 250
      expect(scrollToSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          top: 250,
          behavior: "smooth",
        }),
      );

      app.unmount();
    });

    it("selects the superset exercise when clicking on its card directly", async () => {
      mockActiveExerciseForDeck.value = {
        exerciseName: "Bench Press",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 8,
      };

      const container = document.createElement("div");
      const app = createApp(HomeTab);
      app.mount(container);
      await nextTick();

      const main = container.querySelector("main") as HTMLElement;
      const scrollToSpy = vi.fn();
      main.scrollTo = scrollToSpy;

      main.getBoundingClientRect = () =>
        ({ top: 50, height: 600, bottom: 650, left: 0, right: 400, width: 400 }) as DOMRect;

      const cards = container.querySelectorAll<HTMLElement>("[data-exercise-name]");
      expect(cards.length).toBe(2);

      cards[1].getBoundingClientRect = () =>
        ({ top: 350, height: 200, bottom: 550, left: 0, right: 400, width: 400 }) as DOMRect;

      // Click the Barbell Row card (index 1) directly
      cards[1].click();
      await nextTick();

      expect(mockSelectSupersetExercise).toHaveBeenCalledWith("Barbell Row");
      expect(scrollToSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          behavior: "smooth",
          top: expect.any(Number),
        }),
      );

      app.unmount();
    });

    it("does not re-select or re-scroll when clicking an already active superset card", async () => {
      mockActiveExerciseForDeck.value = {
        exerciseName: "Bench Press",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 8,
      };

      const container = document.createElement("div");
      const app = createApp(HomeTab);
      app.mount(container);
      await nextTick();

      const main = container.querySelector("main") as HTMLElement;
      const scrollToSpy = vi.fn();
      main.scrollTo = scrollToSpy;

      const cards = container.querySelectorAll<HTMLElement>("[data-exercise-name]");
      expect(cards.length).toBe(2);

      // Click the already active Bench Press card (index 0)
      cards[0].click();
      await nextTick();

      expect(mockSelectSupersetExercise).not.toHaveBeenCalled();
      expect(scrollToSpy).not.toHaveBeenCalled();

      app.unmount();
    });
  });

  it("preserves DOM identity of cards, slides, and stepper buttons when logging a set recomputes allWorkoutGroups", async () => {
    const workout: DisplayExercise[] = [
      {
        exerciseName: "Bench Press",
        targetSets: 1,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 8,
      },
      {
        exerciseName: "Squat",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 5,
        targetRepsMax: 5,
      },
      {
        exerciseName: "Curl",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 12,
        targetRepsMax: 12,
        supersetId: "ss-1",
      },
      {
        exerciseName: "Tricep Extension",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 12,
        targetRepsMax: 12,
        supersetId: "ss-1",
      },
    ];
    mockAllWorkoutGroups.value = groupWorkout(workout);

    const container = document.createElement("div");
    const app = createApp(HomeTab);
    app.mount(container);
    await nextTick();

    const initialStepButtons = Array.from(
      container.querySelectorAll("[data-testid='workout-stepper'] button[aria-label]"),
    );
    const gallery = container.querySelector(".overflow-x-auto") as HTMLElement;
    const initialSlides = Array.from(gallery.children);
    const initialCards = Array.from(
      container.querySelectorAll<HTMLElement>("[data-exercise-name]"),
    );

    expect(initialStepButtons).toHaveLength(3);
    expect(initialSlides).toHaveLength(3);
    expect(initialCards).toHaveLength(4);

    initialCards[0].scrollTop = 42;

    mockLogsByExercise.value.set("Bench Press", [{ id: "set-1" }]);
    mockCompletedMap.value.set("Bench Press", true);
    mockAllWorkoutGroups.value = groupWorkout(workout.map((ex) => ({ ...ex })));
    await nextTick();

    const nextStepButtons = Array.from(
      container.querySelectorAll("[data-testid='workout-stepper'] button[aria-label]"),
    );
    const nextSlides = Array.from(gallery.children);
    const nextCards = Array.from(container.querySelectorAll<HTMLElement>("[data-exercise-name]"));

    expect(nextStepButtons).toHaveLength(3);
    nextStepButtons.forEach((btn, idx) => {
      expect(btn).toBe(initialStepButtons[idx]);
    });
    expect(nextSlides).toHaveLength(3);
    nextSlides.forEach((slide, idx) => {
      expect(slide).toBe(initialSlides[idx]);
    });
    expect(nextCards).toHaveLength(4);
    nextCards.forEach((card, idx) => {
      expect(card).toBe(initialCards[idx]);
    });

    expect(initialCards[0].scrollTop).toBe(42);
    expect(initialCards[0].textContent).toContain("(1)");
    expect(initialStepButtons[0].querySelector("div")?.className).toContain("bg-emerald-500");

    app.unmount();
  });

  it("renders sticky header rest indicator in emerald during rest and red during overtime", async () => {
    mockRestTimerStore.isResting = true;
    mockRestTimerStore.formattedTime = "1:15";
    mockRestTimerStore.isOvertime = false;

    const container = document.createElement("div");
    const app = createApp(HomeTab);
    app.mount(container);
    await nextTick();

    const emeraldRestTime = Array.from(container.querySelectorAll("span")).find((el) =>
      el.textContent?.includes("1:15"),
    );
    expect(emeraldRestTime).toBeDefined();
    expect(emeraldRestTime?.className).toContain("text-emerald-400");

    mockRestTimerStore.formattedTime = "+0:15";
    mockRestTimerStore.isOvertime = true;
    await nextTick();

    const overtimeRestTime = Array.from(container.querySelectorAll("span")).find((el) =>
      el.textContent?.includes("+0:15"),
    );
    expect(overtimeRestTime).toBeDefined();
    expect(overtimeRestTime?.className).toContain("text-red-400");

    app.unmount();
  });

  it("forwards isWorkoutComplete to TrainInteractionDeck without rendering an inline completion banner", async () => {
    mockIsWorkoutComplete.value = true;

    const container = document.createElement("div");
    const app = createApp(HomeTab);
    app.mount(container);
    await nextTick();

    const deckStub = container.querySelector("[data-testid='train-interaction-deck-stub']");
    expect(deckStub?.getAttribute("data-workout-complete")).toBe("true");
    expect(container.querySelector("main")?.textContent).not.toContain("Workout Complete");

    app.unmount();
  });

  describe("Header Workout Navigation & Superset Switcher", () => {
    it("navigates between workout groups with prev/next buttons and displays group counter for non-superset exercises", async () => {
      const container = document.createElement("div");
      const app = createApp(HomeTab);
      app.mount(container);
      await nextTick();

      const gallery = container.querySelector(".overflow-x-auto") as HTMLElement;
      const scrollToSpy = vi.fn();
      gallery.scrollTo = scrollToSpy;
      mockGalleryLayout(gallery);

      const prevBtn = container.querySelector<HTMLButtonElement>(
        "[data-testid='workout-nav-prev']",
      );
      const nextBtn = container.querySelector<HTMLButtonElement>(
        "[data-testid='workout-nav-next']",
      );
      const counter = container.querySelector("[data-testid='workout-group-counter']");

      expect(prevBtn?.disabled).toBe(true);
      expect(nextBtn?.disabled).toBe(false);
      expect(counter?.textContent?.trim()).toBe("1 / 3");
      expect(container.querySelector("[data-testid='superset-switcher']")).toBeNull();

      nextBtn?.click();
      await nextTick();

      expect(mockVisibleGroupIndex.value).toBe(1);
      expect(scrollToSpy).toHaveBeenCalledWith({ left: 376, behavior: "smooth" });
      expect(prevBtn?.disabled).toBe(false);
      expect(counter?.textContent?.trim()).toBe("2 / 3");

      nextBtn?.click();
      await nextTick();

      expect(mockVisibleGroupIndex.value).toBe(2);
      expect(nextBtn?.disabled).toBe(true);
      expect(counter?.textContent?.trim()).toBe("3 / 3");

      prevBtn?.click();
      await nextTick();

      expect(mockVisibleGroupIndex.value).toBe(1);

      app.unmount();
    });

    it("renders Superset A/B switcher pills in the nav row and passes A/B labels to WorkoutExerciseCard", async () => {
      mockActiveExerciseForDeck.value = {
        exerciseName: "Bench Press",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 8,
      };
      mockAllWorkoutGroups.value = [
        {
          id: "g-0",
          isSuperset: true,
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
            {
              exerciseName: "Barbell Row",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
      ];

      const container = document.createElement("div");
      const app = createApp(HomeTab);
      app.mount(container);
      await nextTick();

      const switcher = container.querySelector("[data-testid='superset-switcher']");
      expect(switcher).not.toBeNull();
      expect(switcher?.textContent).toContain("Superset");
      expect(container.querySelector("[data-testid='workout-group-counter']")).toBeNull();

      const pills = container.querySelectorAll<HTMLButtonElement>("[data-testid='superset-pill']");
      expect(Array.from(pills).map((p) => p.textContent?.trim())).toEqual(["A", "B"]);
      expect(pills[0].getAttribute("aria-pressed")).toBe("true");
      expect(pills[1].getAttribute("aria-pressed")).toBe("false");

      const cards = container.querySelectorAll<HTMLElement>("[data-exercise-name]");
      expect(cards[0].getAttribute("data-superset-label")).toBe("A");
      expect(cards[1].getAttribute("data-superset-label")).toBe("B");

      app.unmount();
    });

    it("renders UiTelemetryLoader directly as first child of main without outer padding when loading", async () => {
      mockChatStore.isLoading = true;
      mockAllWorkoutGroups.value = [];

      const container = document.createElement("div");
      const app = createApp(HomeTab);
      app.mount(container);
      await nextTick();

      const mainEl = container.querySelector("main");
      const loader = container.querySelector('[role="status"]');
      expect(mainEl).not.toBeNull();
      expect(loader).not.toBeNull();
      expect(mainEl?.classList.contains("px-4")).toBe(false);
      expect(mainEl?.classList.contains("pt-4")).toBe(false);
      expect(mainEl?.classList.contains("max-w-2xl")).toBe(false);
      expect(mainEl?.firstElementChild).toBe(loader);

      app.unmount();
    });

    it("renders Ready-to-Complete banner on Day 7+ with 1-tap complete and discard actions", async () => {
      mockIsDeloadActive.value = true;
      mockIsDeloadReadyToComplete.value = true;
      mockDeloadCurrentDay.value = 9;

      const container = document.createElement("div");
      const app = createApp(HomeTab);
      app.mount(container);
      await nextTick();

      const banner = container.querySelector('[data-testid="home-deload-ready-banner"]');
      expect(banner).not.toBeNull();
      expect(banner?.textContent).toContain("Day 9");
      expect(container.querySelector('[data-testid="home-discard-deload-btn"]')).not.toBeNull();

      const completeBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="home-complete-deload-btn"]',
      );
      expect(completeBtn).not.toBeNull();
      completeBtn?.click();
      expect(mockCompleteDeloadEarly).toHaveBeenCalledTimes(1);

      app.unmount();
    });

    it("renders Deload badge in sticky workout header only while deload is active and hides it when timers are visible", async () => {
      mockIsDeloadActive.value = false;
      const inactiveContainer = document.createElement("div");
      const inactiveApp = createApp(HomeTab);
      inactiveApp.mount(inactiveContainer);
      await nextTick();
      expect(
        inactiveContainer.querySelector('[data-testid="home-workout-deload-badge"]'),
      ).toBeNull();
      inactiveApp.unmount();

      mockIsDeloadActive.value = true;
      const activeContainer = document.createElement("div");
      const activeApp = createApp(HomeTab);
      activeApp.mount(activeContainer);
      await nextTick();
      expect(
        activeContainer.querySelector('[data-testid="home-workout-deload-badge"]'),
      ).not.toBeNull();

      // Elapsed session timer visible -> hides inline deload badge so at most 1 inline badge appears
      mockCurrentSessionElapsedText.value = "12 min";
      await nextTick();
      expect(activeContainer.querySelector('[data-testid="home-workout-deload-badge"]')).toBeNull();
      activeApp.unmount();
    });

    it("hoists session-switcher trigger across planned, rest-day, off-plan, and cycle-complete states and opens UiBottomSheet picker", async () => {
      mockSessionPickerWeeks.value = [
        {
          weekNumber: 1,
          sessions: [
            {
              id: "W1-S1",
              weekNumber: 1,
              sessionLabel: "Upper A",
              focusDescription: "Chest",
              isUpNext: true,
              isActive: true,
              recoveryHint: { kind: "recovering", label: "Chest recovering" },
            },
            {
              id: "W1-S2",
              weekNumber: 1,
              sessionLabel: "Lower A",
              focusDescription: "Legs",
              isUpNext: false,
              isActive: false,
              recoveryHint: null,
            },
          ],
        },
      ];
      mockCompletedPickerSessions.value = [
        {
          id: "W1-S3",
          weekNumber: 1,
          sessionLabel: "Arms",
          focusDescription: "Bis/Tris",
          canReopen: true,
        },
        {
          id: "W1-S0",
          weekNumber: 1,
          sessionLabel: "Pre-Deload Locked",
          focusDescription: "Read-only",
          canReopen: false,
        },
      ];

      const container = document.createElement("div");
      const app = createApp(HomeTab);
      app.mount(container);
      await nextTick();

      const trigger = container.querySelector<HTMLButtonElement>(
        '[data-testid="home-session-switcher-trigger"]',
      );
      expect(trigger).not.toBeNull();
      expect(trigger?.textContent).toContain("Upper A");

      trigger?.click();
      await nextTick();

      const sheet = container.querySelector('[data-testid="session-picker-sheet"]');
      expect(sheet).not.toBeNull();
      expect(sheet?.textContent).toContain("Chest recovering");
      expect(sheet?.textContent).toContain("Lower A");

      // Expand completed section: Reopen appears for canReopen=true (W1-S3) and is hidden for canReopen=false (W1-S0)
      sheet?.querySelector<HTMLButtonElement>('[data-testid="picker-completed-toggle"]')?.click();
      await nextTick();
      expect(sheet?.querySelector('[data-testid="picker-reopen-W1-S3"]')).not.toBeNull();
      expect(sheet?.querySelector('[data-testid="picker-reopen-W1-S0"]')).toBeNull();

      // Pick Lower A -> calls selectSessionForToday("W1-S2") and syncs gallery scrollLeft on same-length swap
      const gallery = container.querySelector(".overflow-x-auto") as HTMLElement;
      const scrollToSpy = vi.fn();
      gallery.scrollTo = scrollToSpy;
      mockGalleryLayout(gallery);
      mockVisibleGroupIndex.value = 2;

      const lowerBtn = sheet?.querySelector<HTMLButtonElement>(
        '[data-testid="picker-session-W1-S2"]',
      );
      lowerBtn?.click();
      mockVisibleGroupIndex.value = 0;
      mockActiveSessionLabel.value = "Lower A";
      await nextTick();
      await nextTick();
      expect(mockSelectSessionForToday).toHaveBeenCalledWith("W1-S2");
      expect(scrollToSpy).toHaveBeenCalledWith({ left: 0, behavior: "instant" });

      // Hoisted switcher also remains visible on Rest Day & Cycle Complete
      mockAllWorkoutGroups.value = null;
      mockIsRestDay.value = true;
      await nextTick();
      expect(
        container.querySelector('[data-testid="home-session-switcher-trigger"]'),
      ).not.toBeNull();

      mockIsRestDay.value = false;
      mockIsCycleCompleteView.value = true;
      await nextTick();
      expect(
        container.querySelector('[data-testid="home-session-switcher-trigger"]'),
      ).not.toBeNull();
      expect(container.querySelector('[data-testid="home-cycle-generate-btn"]')).not.toBeNull();

      // Offline: hides online Generate New Plan CTA while keeping 1-tap offline Restart Cycle
      mockIsOnline.value = false;
      await nextTick();
      expect(container.querySelector('[data-testid="home-cycle-generate-btn"]')).toBeNull();
      const restartBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="home-cycle-restart-btn"]',
      );
      expect(restartBtn).not.toBeNull();
      restartBtn?.click();
      expect(mockRestartCycleFromHome).toHaveBeenCalledTimes(1);

      app.unmount();
    });

    it("renders forgotten-swap strip above gallery, off-plan grouped sets, cold-return banner, and deload off-plan footer note", async () => {
      mockShowForgottenSwapHint.value = true;
      mockOtherTodaysLogs.value = [
        { id: "o1", exerciseName: "Barbell Row", reps: 10, weight: 70 },
        { id: "o2", exerciseName: "Barbell Row", reps: 10, weight: 70 },
      ];
      mockShowColdReturnReentry.value = true;
      mockDaysSinceLastLog.value = 18;

      const container = document.createElement("div");
      const app = createApp(HomeTab);
      app.mount(container);
      await nextTick();

      expect(container.querySelector('[data-testid="home-cold-return-banner"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="home-forgotten-swap-hint"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="home-other-sets-toggle"]')).not.toBeNull();

      // Switch to off_plan with deload active -> reuses home-deload-banner footer note (no second orange box)
      mockAllWorkoutGroups.value = null;
      mockIsOffPlanMode.value = true;
      mockIsDeloadActive.value = true;
      mockFreeTrainingGroups.value = [
        {
          key: "kettlebell swing",
          exerciseName: "Kettlebell Swing",
          logs: [{ id: "f1", exerciseName: "Kettlebell Swing", reps: 15, weight: 24 }],
        },
      ];
      await nextTick();

      expect(container.querySelector('[data-testid="home-deload-banner"]')?.textContent).toContain(
        "Free Training",
      );
      const addFreeBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="home-free-add-set-btn"]',
      );
      expect(addFreeBtn).not.toBeNull();
      addFreeBtn?.click();
      expect(mockHandleAddFreeSet).toHaveBeenCalledWith("Kettlebell Swing");

      app.unmount();
    });
  });
});
