import { errAsync, okAsync } from "neverthrow";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, ref } from "vue";
import type { ExerciseLog } from "@/modules/trainingLogs/presentation";

const startRestTimerMock = vi.fn();
const resetRestTimerMock = vi.fn();
const addExerciseLogMock = vi.fn();
const updateExerciseLogMock = vi.fn();
const removeExerciseLogMock = vi.fn();
const toastMock = vi.fn();
let selectedExerciseUpdater: ((val: string) => void) | null = null;

const mockLogs: ExerciseLog[] = [
  {
    id: "log-1",
    exerciseName: "Bench Press",
    weight: 80,
    reps: 8,
    rpe: 9,
    loggedAt: new Date("2026-10-20T10:00:00Z"),
  },
  {
    id: "log-2",
    exerciseName: "Plank",
    duration: 2,
    loggedAt: new Date("2026-10-21T10:00:00Z"),
  },
  {
    id: "log-3",
    exerciseName: "Bench Press",
    weight: 85,
    reps: 6,
    rpe: 9.5,
    loggedAt: new Date("2026-10-22T10:00:00Z"),
  },
  {
    id: "log-4",
    exerciseName: "Squat",
    weight: 100,
    reps: 5,
    loggedAt: new Date("2026-10-21T10:00:00Z"),
  },
  {
    id: "log-5",
    exerciseName: "Squat",
    weight: 105,
    reps: 5,
    loggedAt: new Date("2026-10-23T10:00:00Z"),
  },
  {
    id: "log-6",
    exerciseName: "Sprint",
    distance: 400,
    loggedAt: new Date("2026-10-24T10:00:00Z"),
  },
];

vi.mock("ios-haptics", () => ({
  hapticTrigger: vi.fn(),
}));

const mockDeloadActive = ref(false);
const mockDeloadExcludeRanges = ref<Array<{ start: Date; end: Date }>>([]);

vi.mock("@/modules/deload/presentation", () => ({
  useDeloadStore: () => ({
    get active() {
      return mockDeloadActive.value;
    },
    get excludeRanges() {
      return mockDeloadExcludeRanges.value;
    },
    get phaseContext() {
      return {
        isActive: mockDeloadActive.value,
        isInPostDeloadReentry: false,
        excludeRanges: mockDeloadExcludeRanges.value,
        defaultRpe: mockDeloadActive.value ? 6.5 : 8.5,
      };
    },
  }),
}));

import { getMuscleActivation } from "@/modules/trainingInsights/domain";

vi.mock("@/modules/platform/presentation", () => ({
  useRestTimerStore: () => ({
    start: startRestTimerMock,
    reset: resetRestTimerMock,
  }),
  useExerciseMuscleMapStore: () => ({
    learnedMap: {},
    resolveExerciseMetadata: (name: string) => getMuscleActivation(name, {}),
  }),
}));

vi.mock("@/shared/presentation/composables/useToast", () => ({
  useToast: () => ({
    toast: toastMock,
  }),
}));

vi.mock("@/modules/trainingLogs/presentation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/trainingLogs/presentation")>();
  return {
    ...actual,
    useExerciseLogsStore: () => ({
      exerciseLogs: ref(mockLogs),
      addExerciseLog: addExerciseLogMock,
      updateExerciseLog: updateExerciseLogMock,
      removeExerciseLog: removeExerciseLogMock,
      lastLogForExercise: (name: string) => {
        const sorted = mockLogs
          .filter((l) => !l.isDeload && l.exerciseName.toLowerCase() === name.toLowerCase())
          .sort((a, b) => b.loggedAt.getTime() - a.loggedAt.getTime());
        return sorted[0];
      },
    }),
  };
});

vi.mock("@/shared/presentation/components/ui/UiBottomSheet.vue", () => ({
  default: defineComponent({
    props: ["open", "title"],
    emits: ["update:open"],
    setup(_props, { slots }) {
      return () => h("div", [slots.header?.(), slots.default?.(), slots.footer?.()]);
    },
  }),
}));

vi.mock("@/shared/presentation/components/ExerciseSelector.vue", () => ({
  default: defineComponent({
    name: "ExerciseSelector",
    props: ["modelValue", "options", "optionDetails"],
    emits: ["update:modelValue"],
    setup(props, { emit }) {
      selectedExerciseUpdater = (val: string) => emit("update:modelValue", val);
      return () => h("div", { "data-testid": "exercise-selector" }, props.modelValue);
    },
  }),
}));

import LogExerciseSheet from "./LogExerciseSheet.vue";

function getMetricLabels(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("label"))
    .map((l) => l.textContent?.trim())
    .filter((label): label is string => Boolean(label));
}

describe("LogExerciseSheet", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    selectedExerciseUpdater = null;
    addExerciseLogMock.mockImplementation(() => okAsync("synced"));
    updateExerciseLogMock.mockImplementation(() => okAsync("synced"));
    removeExerciseLogMock.mockImplementation(() => okAsync("synced"));
  });

  it("does not start rest timer when saving an edited log", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      logToEdit: mockLogs[0],
    });
    app.mount(container);
    await nextTick();

    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Changes"),
    );
    saveButton?.click();
    await nextTick();

    expect(updateExerciseLogMock).toHaveBeenCalledOnce();
    expect(startRestTimerMock).not.toHaveBeenCalled();
    app.unmount();
  });

  it("clears stale fields from previous exercise when switching to an exercise without those metrics", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
    });
    app.mount(container);
    await nextTick();

    // Select Bench Press (has weight: 80, reps: 8, rpe: 9)
    selectedExerciseUpdater?.("Bench Press");
    await nextTick();

    // Switch to Plank (only has duration: 2, no weight, no reps, no rpe)
    selectedExerciseUpdater?.("Plank");
    await nextTick();

    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Set"),
    );
    saveButton?.click();
    await nextTick();

    expect(addExerciseLogMock).toHaveBeenCalledOnce();
    const savedLog = addExerciseLogMock.mock.calls[0]?.[0] as ExerciseLog;
    expect(savedLog.exerciseName).toBe("Plank");
    expect(savedLog.duration).toBe(2);
    expect(savedLog.weight).toBeUndefined();
    expect(savedLog.reps).toBeUndefined();
    expect(savedLog.rpe).toBeUndefined();
    app.unmount();
  });

  it("auto-fills history when switching exercises after reopening with prefill for the same exercise", async () => {
    const isOpen = ref(true);
    const prefillData = ref<{ exerciseName: string; reps?: number; weight?: number } | null>({
      exerciseName: "Bench Press",
      reps: 10,
      weight: 75,
    });

    const Host = defineComponent({
      setup() {
        return () =>
          h(LogExerciseSheet, {
            open: isOpen.value,
            prefillData: prefillData.value,
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    // Close sheet (formExerciseName was "Bench Press")
    isOpen.value = false;
    await nextTick();

    // Reopen sheet with prefill for the SAME exercise ("Bench Press")
    isOpen.value = true;
    prefillData.value = {
      exerciseName: "Bench Press",
      reps: 10,
      weight: 75,
    };
    await nextTick();

    // Now user switches selector to "Plank" — it MUST auto-fill Plank's history (duration: 2)
    selectedExerciseUpdater?.("Plank");
    await nextTick();

    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Set"),
    );
    saveButton?.click();
    await nextTick();

    const savedLog = addExerciseLogMock.mock.calls[0]?.[0] as ExerciseLog;
    expect(savedLog.exerciseName).toBe("Plank");
    expect(savedLog.duration).toBe(2);
    app.unmount();
  });

  it("renders progression container collapsed by default and expands on click", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Bench Press",
        weight: 80,
        reps: 8,
      },
    });
    app.mount(container);
    await nextTick();

    const progressionButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Progression"),
    );
    expect(progressionButton).toBeDefined();
    expect(progressionButton?.getAttribute("aria-expanded")).toBe("false");
    expect(progressionButton?.getAttribute("aria-controls")).toBe("exercise-progression-history");
    expect(container.querySelector("#exercise-progression-history")).toBeDefined();
    expect(progressionButton?.textContent).toContain("PR: 85 kg × 6");
    expect(progressionButton?.textContent).toContain("History");

    // Click to expand
    progressionButton?.click();
    await nextTick();

    expect(progressionButton?.getAttribute("aria-expanded")).toBe("true");
    expect(progressionButton?.textContent).toContain("History");

    // Switching exercise to another multi-log exercise (Squat) resets collapsed state to false
    selectedExerciseUpdater?.("Squat");
    await nextTick();

    const squatProgressionButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Progression"),
    );
    expect(squatProgressionButton).toBeDefined();
    expect(squatProgressionButton?.getAttribute("aria-expanded")).toBe("false");
    expect(squatProgressionButton?.textContent).toContain("PR: 105 kg × 5");

    // Switching to Plank (only 1 log) unmounts progression container completely
    selectedExerciseUpdater?.("Plank");
    await nextTick();

    const plankProgressionButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Progression"),
    );
    expect(plankProgressionButton).toBeUndefined();

    app.unmount();
  });

  it("shows Reps and Weight by default, reveals individual metrics via chips, and hides Reps/Weight/Distance for duration exercises", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Bench Press",
        weight: 75,
        reps: 8,
      },
    });
    app.mount(container);
    await nextTick();

    expect(getMetricLabels(container)).toContain("Reps");
    expect(getMetricLabels(container)).toContain("Weight (kg)");
    expect(getMetricLabels(container)).not.toContain("Distance");
    expect(getMetricLabels(container)).not.toContain("Duration");
    expect(container.querySelector('[data-testid="show-metric-duration"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="show-metric-distance"]')).not.toBeNull();

    // Click "+ Duration" chip — reveals ONLY Duration (Distance stays hidden)
    container.querySelector<HTMLButtonElement>('[data-testid="show-metric-duration"]')?.click();
    await nextTick();

    expect(getMetricLabels(container)).toContain("Duration");
    expect(getMetricLabels(container)).not.toContain("Distance");
    expect(container.querySelector('[data-testid="show-metric-duration"]')).toBeNull();
    expect(container.querySelector('[data-testid="show-metric-distance"]')).not.toBeNull();

    // Switching to Squat (weight/reps only) hides Distance & Duration again
    selectedExerciseUpdater?.("Squat");
    await nextTick();
    expect(getMetricLabels(container)).toContain("Reps");
    expect(getMetricLabels(container)).toContain("Weight (kg)");
    expect(getMetricLabels(container)).not.toContain("Distance");
    expect(getMetricLabels(container)).not.toContain("Duration");

    // Switching to Plank (duration history) shows ONLY Duration and hides Reps, Weight, Distance
    selectedExerciseUpdater?.("Plank");
    await nextTick();
    expect(getMetricLabels(container)).toContain("Duration");
    expect(getMetricLabels(container)).not.toContain("Reps");
    expect(getMetricLabels(container)).not.toContain("Weight (kg)");
    expect(getMetricLabels(container)).not.toContain("Distance");
    expect(container.querySelector('[data-testid="show-metric-weight"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="show-metric-reps"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="show-metric-distance"]')).not.toBeNull();

    // Click "+ Weight" chip on Plank — reveals Weight (kg) while keeping Reps and Distance hidden
    container.querySelector<HTMLButtonElement>('[data-testid="show-metric-weight"]')?.click();
    await nextTick();
    expect(getMetricLabels(container)).toContain("Duration");
    expect(getMetricLabels(container)).toContain("Weight (kg)");
    expect(getMetricLabels(container)).not.toContain("Reps");
    expect(getMetricLabels(container)).not.toContain("Distance");

    app.unmount();
  });

  it("defaults blank sheets and brand-new exercises without history to Reps and Weight", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: null,
    });
    app.mount(container);
    await nextTick();

    expect(getMetricLabels(container)).toContain("Reps");
    expect(getMetricLabels(container)).toContain("Weight (kg)");
    expect(getMetricLabels(container)).not.toContain("Distance");
    expect(getMetricLabels(container)).not.toContain("Duration");

    selectedExerciseUpdater?.("Plank");
    await nextTick();
    expect(getMetricLabels(container)).toContain("Duration");
    expect(getMetricLabels(container)).not.toContain("Reps");

    selectedExerciseUpdater?.("Brand New Exercise");
    await nextTick();
    expect(getMetricLabels(container)).toContain("Reps");
    expect(getMetricLabels(container)).toContain("Weight (kg)");
    expect(getMetricLabels(container)).not.toContain("Distance");
    expect(getMetricLabels(container)).not.toContain("Duration");

    app.unmount();
  });

  it("keeps Reps and Weight visible for bodyweight reps-only exercises", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Pull-ups",
        reps: 10,
      },
    });
    app.mount(container);
    await nextTick();

    expect(getMetricLabels(container)).toContain("Reps");
    expect(getMetricLabels(container)).toContain("Weight (kg)");
    expect(getMetricLabels(container)).not.toContain("Distance");
    expect(getMetricLabels(container)).not.toContain("Duration");

    app.unmount();
  });

  it("shows only Duration when editing a pure-duration log via logToEdit", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      logToEdit: mockLogs[1],
    });
    app.mount(container);
    await nextTick();

    expect(getMetricLabels(container)).toContain("Duration");
    expect(getMetricLabels(container)).not.toContain("Reps");
    expect(getMetricLabels(container)).not.toContain("Weight (kg)");
    expect(getMetricLabels(container)).not.toContain("Distance");

    app.unmount();
  });

  it("shows only active fields for hybrid and distance-only exercises, and hides the chip bar when all metrics are visible", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Weighted Plank",
        weight: 15,
        duration: 1,
      },
    });
    app.mount(container);
    await nextTick();

    expect(getMetricLabels(container)).toContain("Weight (kg)");
    expect(getMetricLabels(container)).toContain("Duration");
    expect(getMetricLabels(container)).not.toContain("Reps");
    expect(getMetricLabels(container)).not.toContain("Distance");

    selectedExerciseUpdater?.("Sprint");
    await nextTick();
    expect(getMetricLabels(container)).toContain("Distance");
    expect(getMetricLabels(container)).not.toContain("Duration");
    expect(getMetricLabels(container)).not.toContain("Reps");
    expect(getMetricLabels(container)).not.toContain("Weight (kg)");

    container.querySelector<HTMLButtonElement>('[data-testid="show-metric-weight"]')?.click();
    await nextTick();
    container.querySelector<HTMLButtonElement>('[data-testid="show-metric-reps"]')?.click();
    await nextTick();
    container.querySelector<HTMLButtonElement>('[data-testid="show-metric-duration"]')?.click();
    await nextTick();

    expect(container.querySelector('[data-testid^="show-metric-"]')).toBeNull();

    app.unmount();
  });

  it("exposes accessible chip labels and focuses the newly revealed metric input on click", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Plank",
        duration: 2,
      },
    });

    try {
      app.mount(container);
      await nextTick();

      const weightChip = container.querySelector<HTMLButtonElement>(
        '[data-testid="show-metric-weight"]',
      );
      expect(weightChip?.getAttribute("aria-label")).toBe("Add Weight field");

      weightChip?.click();
      await nextTick();
      await nextTick();

      const weightInput = container.querySelector<HTMLInputElement>('[data-metric="weight"] input');
      expect(weightInput).not.toBeNull();
      expect(document.activeElement).toBe(weightInput);
    } finally {
      app.unmount();
      container.remove();
    }
  });

  it("preserves chosen duration and distance units/steps across prefilled and blank-sheet reopens", async () => {
    const isOpen = ref(true);
    const prefillData = ref<{
      exerciseName: string;
      duration?: number;
      distance?: number;
    } | null>({ exerciseName: "Plank", duration: 2 });

    const Host = defineComponent({
      setup() {
        return () =>
          h(LogExerciseSheet, {
            open: isOpen.value,
            prefillData: prefillData.value,
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    container
      .querySelector<HTMLButtonElement>('[data-testid="duration-unit-option"][data-unit="sec"]')
      ?.click();
    await nextTick();
    container
      .querySelector<HTMLButtonElement>('[data-testid="duration-step-option"][data-step="15"]')
      ?.click();
    await nextTick();

    // Prefilled reopen for Plank preserves duration unit & step
    isOpen.value = false;
    await nextTick();
    isOpen.value = true;
    await nextTick();

    expect(
      container
        .querySelector('[data-testid="duration-unit-option"][data-unit="sec"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      container
        .querySelector('[data-testid="duration-step-option"][data-step="15"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    // Blank-sheet reopen then re-selecting Plank also preserves duration unit & step
    isOpen.value = false;
    await nextTick();
    prefillData.value = null;
    isOpen.value = true;
    await nextTick();
    selectedExerciseUpdater?.("Plank");
    await nextTick();

    expect(
      container
        .querySelector('[data-testid="duration-unit-option"][data-unit="sec"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      container
        .querySelector('[data-testid="duration-step-option"][data-step="15"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    // Switch to Sprint (distance-only), change distance unit/step, close and reopen blank -> re-select Sprint
    selectedExerciseUpdater?.("Sprint");
    await nextTick();
    container
      .querySelector<HTMLButtonElement>('[data-testid="distance-unit-option"][data-unit="km"]')
      ?.click();
    await nextTick();
    container
      .querySelector<HTMLButtonElement>('[data-testid="distance-step-option"][data-step="0.1"]')
      ?.click();
    await nextTick();

    isOpen.value = false;
    await nextTick();
    isOpen.value = true;
    await nextTick();
    selectedExerciseUpdater?.("Sprint");
    await nextTick();

    expect(
      container
        .querySelector('[data-testid="distance-unit-option"][data-unit="km"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      container
        .querySelector('[data-testid="distance-step-option"][data-step="0.1"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    app.unmount();
  });

  it("persists canonical values after revealing a hidden metric chip, both when filled and when left empty", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Plank",
        duration: 1.5,
      },
    });
    app.mount(container);
    await nextTick();

    // Reveal Weight chip and leave it empty -> weight stays undefined
    container.querySelector<HTMLButtonElement>('[data-testid="show-metric-weight"]')?.click();
    await nextTick();

    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Set"),
    );
    saveButton?.click();
    await nextTick();

    const firstSaved = addExerciseLogMock.mock.calls[0]?.[0] as ExerciseLog;
    expect(firstSaved.duration).toBe(1.5);
    expect(firstSaved.weight).toBeUndefined();

    // Enter Weight (15) via the revealed input and save again -> weight: 15 is persisted
    const weightInput = container.querySelector<HTMLInputElement>('[data-metric="weight"] input');
    expect(weightInput).not.toBeNull();
    if (weightInput) {
      weightInput.value = "15";
      weightInput.dispatchEvent(new Event("input", { bubbles: true }));
      weightInput.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      weightInput.dispatchEvent(new FocusEvent("blur"));
    }
    await nextTick();
    saveButton?.click();
    await nextTick();

    const secondSaved = addExerciseLogMock.mock.calls[1]?.[0] as ExerciseLog;
    expect(secondSaved.duration).toBe(1.5);
    expect(secondSaved.weight).toBe(15);

    app.unmount();
  });

  it("ignores explicit zero values on inactive metrics when resolving visibility and saving", async () => {
    const plankContainer = document.createElement("div");
    const plankApp = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Plank",
        duration: 1,
        weight: 0,
        reps: 0,
      },
    });
    plankApp.mount(plankContainer);
    await nextTick();

    expect(getMetricLabels(plankContainer)).toContain("Duration");
    expect(getMetricLabels(plankContainer)).not.toContain("Weight (kg)");
    expect(getMetricLabels(plankContainer)).not.toContain("Reps");

    Array.from(plankContainer.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Save Set"))
      ?.click();
    await nextTick();

    const plankSaved = addExerciseLogMock.mock.calls[0]?.[0] as ExerciseLog;
    expect(plankSaved.duration).toBe(1);
    expect(plankSaved.weight).toBeUndefined();
    expect(plankSaved.reps).toBeUndefined();
    plankApp.unmount();

    const benchContainer = document.createElement("div");
    const benchApp = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Bench Press",
        reps: 8,
        weight: 80,
        duration: 0,
      },
    });
    benchApp.mount(benchContainer);
    await nextTick();

    expect(getMetricLabels(benchContainer)).toContain("Reps");
    expect(getMetricLabels(benchContainer)).toContain("Weight (kg)");
    expect(getMetricLabels(benchContainer)).not.toContain("Duration");

    Array.from(benchContainer.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Save Set"))
      ?.click();
    await nextTick();

    const benchSaved = addExerciseLogMock.mock.calls[1]?.[0] as ExerciseLog;
    expect(benchSaved.reps).toBe(8);
    expect(benchSaved.weight).toBe(80);
    expect(benchSaved.duration).toBeUndefined();
    benchApp.unmount();
  });

  it("defaults weight step to 1 with inline [0.5, 1, 2.5] pills, resets on exercise switch, and preserves for same exercise", async () => {
    const isOpen = ref(true);
    const prefillData = ref<{ exerciseName: string; reps?: number; weight?: number } | null>({
      exerciseName: "Bench Press",
      weight: 75,
      reps: 8,
    });

    const Host = defineComponent({
      setup() {
        return () =>
          h(LogExerciseSheet, {
            open: isOpen.value,
            prefillData: prefillData.value,
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    const getWeightPills = () =>
      Array.from(
        container.querySelectorAll<HTMLButtonElement>('[data-testid="weight-step-option"]'),
      );
    const getWeightStepperButtons = () => {
      const increments = container.querySelectorAll<HTMLButtonElement>(
        '[data-testid="number-field-increment"]',
      );
      const decrements = container.querySelectorAll<HTMLButtonElement>(
        '[data-testid="number-field-decrement"]',
      );
      return {
        increment: increments[1],
        decrement: decrements[1],
      };
    };

    const initialPills = getWeightPills();
    expect(initialPills.map((b) => b.dataset.step)).toEqual(["0.5", "1", "2.5"]);
    expect(initialPills.find((b) => b.dataset.step === "1")?.getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(getWeightStepperButtons().increment?.textContent?.trim()).toBe("+1");
    expect(getWeightStepperButtons().decrement?.textContent?.trim()).toBe("-1");

    // Select 2.5 in one tap
    initialPills.find((b) => b.dataset.step === "2.5")?.click();
    await nextTick();
    expect(
      getWeightPills()
        .find((b) => b.dataset.step === "2.5")
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(getWeightStepperButtons().increment?.textContent?.trim()).toBe("+2.5");
    expect(getWeightStepperButtons().decrement?.textContent?.trim()).toBe("-2.5");

    // Select 0.5 in one tap
    getWeightPills()
      .find((b) => b.dataset.step === "0.5")
      ?.click();
    await nextTick();
    expect(
      getWeightPills()
        .find((b) => b.dataset.step === "0.5")
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(getWeightStepperButtons().increment?.textContent?.trim()).toBe("+0.5");

    // Reopen for the SAME exercise preserves selected step (0.5)
    isOpen.value = false;
    await nextTick();
    isOpen.value = true;
    await nextTick();
    expect(
      getWeightPills()
        .find((b) => b.dataset.step === "0.5")
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    // Switching to a different exercise resets weight step deterministically to 1
    selectedExerciseUpdater?.("Squat");
    await nextTick();
    expect(
      getWeightPills()
        .find((b) => b.dataset.step === "1")
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(getWeightStepperButtons().increment?.textContent?.trim()).toBe("+1");

    app.unmount();
  });

  it("supports contextual rounding and exact +step increments on off-grid weights", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Bench Press",
        weight: 42.5,
        reps: 8,
      },
    });
    app.mount(container);
    await nextTick();

    const roundDownBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="number-field-round-down"]',
    );
    const roundUpBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="number-field-round-up"]',
    );

    expect(roundDownBtn?.textContent?.trim()).toBe("↓42");
    expect(roundUpBtn?.textContent?.trim()).toBe("↑43");

    // Exact +1 increments from 42.5 -> 43.5 without silent snapping
    const weightIncrement = container.querySelectorAll<HTMLButtonElement>(
      '[data-testid="number-field-increment"]',
    )[1];
    weightIncrement?.dispatchEvent(
      Object.assign(new MouseEvent("pointerdown", { bubbles: true, button: 0 }), {
        pointerType: "mouse",
        pointerId: 1,
      }),
    );
    window.dispatchEvent(
      Object.assign(new MouseEvent("pointerup", { bubbles: true, button: 0 }), {
        pointerType: "mouse",
        pointerId: 1,
      }),
    );
    await nextTick();

    expect(
      container
        .querySelector<HTMLButtonElement>('[data-testid="number-field-round-down"]')
        ?.textContent?.trim(),
    ).toBe("↓43");
    expect(
      container
        .querySelector<HTMLButtonElement>('[data-testid="number-field-round-up"]')
        ?.textContent?.trim(),
    ).toBe("↑44");

    // Tap round-down to snap cleanly to 43 and verify persisted log
    container.querySelector<HTMLButtonElement>('[data-testid="number-field-round-down"]')?.click();
    await nextTick();

    expect(container.querySelector('[data-testid="number-field-round-down"]')).toBeNull();

    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Set"),
    );
    saveButton?.click();
    await nextTick();

    expect(addExerciseLogMock).toHaveBeenCalledOnce();
    const savedLog = addExerciseLogMock.mock.calls[0]?.[0] as ExerciseLog;
    expect(savedLog.weight).toBe(43);

    app.unmount();
  });

  it("preserves chosen weightStep across reopening a blank sheet when re-selecting the same exercise", async () => {
    const isOpen = ref(true);
    const Host = defineComponent({
      setup() {
        return () => h(LogExerciseSheet, { open: isOpen.value, prefillData: null });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    selectedExerciseUpdater?.("Bench Press");
    await nextTick();

    container
      .querySelector<HTMLButtonElement>('[data-testid="weight-step-option"][data-step="2.5"]')
      ?.click();
    await nextTick();
    expect(
      container
        .querySelector('[data-testid="weight-step-option"][data-step="2.5"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    // Close and reopen blank sheet, then re-select Bench Press
    isOpen.value = false;
    await nextTick();
    isOpen.value = true;
    await nextTick();

    selectedExerciseUpdater?.("Bench Press");
    await nextTick();

    expect(
      container
        .querySelector('[data-testid="weight-step-option"][data-step="2.5"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    app.unmount();
  });

  it("never renders rounding buttons on Reps even with fractional prefill", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Bench Press",
        reps: 8.5,
        weight: 80,
      },
    });
    app.mount(container);
    await nextTick();

    expect(container.querySelector('[data-testid="number-field-round-down"]')).toBeNull();
    expect(container.querySelector('[data-testid="number-field-round-up"]')).toBeNull();

    app.unmount();
  });

  it("switches Distance (m <-> km) and Duration (min <-> sec) units with tailored step pills and saves canonical values", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Running",
        distance: 500, // < 1000m -> starts in m mode
        duration: 0.75, // < 1 min (45 sec) -> auto-starts in sec mode
      },
    });
    app.mount(container);
    await nextTick();

    const getUnitButton = (metric: "distance" | "duration", unit: string) =>
      container.querySelector<HTMLButtonElement>(
        `[data-testid="${metric}-unit-option"][data-unit="${unit}"]`,
      );
    const getStepButtons = (metric: "distance" | "duration") =>
      Array.from(
        container.querySelectorAll<HTMLButtonElement>(`[data-testid="${metric}-step-option"]`),
      );
    const labels = getMetricLabels(container);
    expect(labels).not.toContain("Reps");
    expect(labels).not.toContain("Weight (kg)");

    expect(getUnitButton("distance", "m")?.getAttribute("aria-pressed")).toBe("true");
    expect(getStepButtons("distance").map((b) => b.dataset.step)).toEqual(["10", "50", "100"]);
    expect(
      getStepButtons("distance")
        .find((b) => b.dataset.step === "50")
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    expect(getUnitButton("duration", "sec")?.getAttribute("aria-pressed")).toBe("true");
    expect(getStepButtons("duration").map((b) => b.dataset.step)).toEqual(["5", "15", "30"]);
    expect(
      getStepButtons("duration")
        .find((b) => b.dataset.step === "5")
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    // Select 100m step first, then switch m -> km and verify step resets to 0.5
    getStepButtons("distance")
      .find((b) => b.dataset.step === "100")
      ?.click();
    await nextTick();
    expect(
      container
        .querySelectorAll<HTMLButtonElement>('[data-testid="number-field-increment"]')[0]
        ?.textContent?.trim(),
    ).toBe("+100");

    getUnitButton("distance", "km")?.click();
    await nextTick();
    expect(getUnitButton("distance", "km")?.getAttribute("aria-pressed")).toBe("true");
    expect(getStepButtons("distance").map((b) => b.dataset.step)).toEqual(["0.1", "0.5", "1"]);
    expect(
      getStepButtons("distance")
        .find((b) => b.dataset.step === "0.5")
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      container
        .querySelectorAll<HTMLButtonElement>('[data-testid="number-field-increment"]')[0]
        ?.textContent?.trim(),
    ).toBe("+0.5");

    // Switch duration sec -> min and back to sec
    getUnitButton("duration", "min")?.click();
    await nextTick();
    expect(getUnitButton("duration", "min")?.getAttribute("aria-pressed")).toBe("true");
    expect(getStepButtons("duration").map((b) => b.dataset.step)).toEqual(["1", "5", "10"]);
    expect(
      getStepButtons("duration")
        .find((b) => b.dataset.step === "1")
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    getUnitButton("duration", "sec")?.click();
    await nextTick();
    expect(getUnitButton("duration", "sec")?.getAttribute("aria-pressed")).toBe("true");
    expect(
      getStepButtons("duration")
        .find((b) => b.dataset.step === "5")
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    // Save set and verify canonical units (m and min) are persisted
    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Set"),
    );
    saveButton?.click();
    await nextTick();

    expect(addExerciseLogMock).toHaveBeenCalledOnce();
    const savedLog = addExerciseLogMock.mock.calls[0]?.[0] as ExerciseLog;
    expect(savedLog.distance).toBe(500);
    expect(savedLog.duration).toBe(0.75);

    app.unmount();
  });

  it("keeps multi-minute fractional durations in min mode and auto-infers km for >= 1000m distances", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Cycling",
        distance: 1500,
        duration: 12.5,
      },
    });
    app.mount(container);
    await nextTick();

    expect(
      container
        .querySelector('[data-testid="distance-unit-option"][data-unit="km"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      container
        .querySelector('[data-testid="distance-step-option"][data-step="0.5"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      container
        .querySelector('[data-testid="duration-unit-option"][data-unit="min"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      container
        .querySelector('[data-testid="duration-step-option"][data-step="1"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    app.unmount();
  });

  it("renders contextual rounding buttons for off-grid Distance (1230 m) and Duration (42 s)", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Sled Push",
        distance: 1230, // not divisible by 100 -> stays in m mode with default step 50
        duration: 0.7, // 42 sec -> sec mode with default step 5
      },
    });
    app.mount(container);
    await nextTick();

    const roundDownTexts = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-testid="number-field-round-down"]'),
    ).map((el) => el.textContent?.trim());
    const roundUpTexts = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-testid="number-field-round-up"]'),
    ).map((el) => el.textContent?.trim());

    expect(roundDownTexts).toEqual(["↓1200", "↓40"]);
    expect(roundUpTexts).toEqual(["↑1250", "↑45"]);

    app.unmount();
  });

  it("shows 'Optional' when RPE is disabled and auto-enables RPE when interacting with the slider", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Bench Press",
        weight: 75,
        reps: 8,
      },
    });
    app.mount(container);
    await nextTick();

    expect(container.textContent).toContain("Optional");

    const rangeInput = container.querySelector<HTMLInputElement>('input[type="range"]');
    expect(rangeInput).not.toBeNull();
    expect(rangeInput?.disabled).toBe(false);

    if (rangeInput) {
      rangeInput.value = "9";
      rangeInput.dispatchEvent(new Event("input", { bubbles: true }));
    }
    await nextTick();

    expect(container.textContent).toContain("9 — 1 rep left");

    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Set"),
    );
    saveButton?.click();
    await nextTick();

    const savedLog = addExerciseLogMock.mock.calls[0]?.[0] as ExerciseLog;
    expect(savedLog.rpe).toBe(9);

    app.unmount();
  });

  it("preserves offline-first UX with pending-sync feedback when addExerciseLog queues offline", async () => {
    addExerciseLogMock.mockReturnValueOnce(okAsync("queued-offline"));
    const onUpdateOpen = vi.fn();
    const onSaved = vi.fn();

    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: { exerciseName: "Bench Press", weight: 80, reps: 8 },
      "onUpdate:open": onUpdateOpen,
      onSaved,
    });
    app.mount(container);
    await nextTick();

    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Set"),
    );
    saveButton?.click();
    await nextTick();
    await vi.waitFor(() => {
      expect(onSaved).toHaveBeenCalledOnce();
    });

    expect(startRestTimerMock).toHaveBeenCalledOnce();
    expect(onUpdateOpen).toHaveBeenCalledWith(false);
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Saved Offline",
      }),
    );

    app.unmount();
  });

  it("keeps sheet open, does not start rest timer, and shows destructive error toast on non-retryable save failure", async () => {
    addExerciseLogMock.mockReturnValueOnce(errAsync("validation-failed"));
    const onUpdateOpen = vi.fn();
    const onSaved = vi.fn();

    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: { exerciseName: "Bench Press", weight: 80, reps: 8 },
      "onUpdate:open": onUpdateOpen,
      onSaved,
    });
    app.mount(container);
    await nextTick();

    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Set"),
    );
    saveButton?.click();
    await vi.waitFor(() => {
      expect(toastMock).toHaveBeenCalledOnce();
    });

    expect(startRestTimerMock).not.toHaveBeenCalled();
    expect(onUpdateOpen).not.toHaveBeenCalledWith(false);
    expect(onSaved).not.toHaveBeenCalled();
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Could Not Save Set",
        variant: "destructive",
      }),
    );

    app.unmount();
  });

  it("keeps sheet open and surfaces destructive toast when editing or deleting fails permanently", async () => {
    updateExerciseLogMock.mockReturnValueOnce(errAsync("auth-failed"));
    removeExerciseLogMock
      .mockReturnValueOnce(errAsync("validation-failed"))
      .mockReturnValueOnce(okAsync("queued-offline"));
    const onUpdateOpen = vi.fn();
    const onSaved = vi.fn();

    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      logToEdit: mockLogs[0],
      "onUpdate:open": onUpdateOpen,
      onSaved,
    });
    app.mount(container);
    await nextTick();

    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Changes"),
    );
    saveButton?.click();
    await vi.waitFor(() => {
      expect(toastMock).toHaveBeenCalledTimes(1);
    });
    expect(onUpdateOpen).not.toHaveBeenCalledWith(false);
    expect(onSaved).not.toHaveBeenCalled();

    const deleteButton = container.querySelector<HTMLButtonElement>('[aria-label="Delete Set"]');
    deleteButton?.click();
    await vi.waitFor(() => {
      expect(toastMock).toHaveBeenCalledTimes(2);
    });
    expect(toastMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: "Could Not Delete Set",
        variant: "destructive",
      }),
    );
    expect(onSaved).not.toHaveBeenCalled();

    deleteButton?.click();
    await vi.waitFor(() => {
      expect(onSaved).toHaveBeenCalledOnce();
    });
    expect(toastMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: "Deleted Offline",
      }),
    );

    app.unmount();
  });

  it("surfaces missing-row description when update fails with not-found", async () => {
    updateExerciseLogMock.mockReturnValueOnce(errAsync("not-found"));
    const onUpdateOpen = vi.fn();
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      logToEdit: mockLogs[0],
      "onUpdate:open": onUpdateOpen,
    });
    app.mount(container);
    await nextTick();

    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Changes"),
    );
    saveButton?.click();
    await vi.waitFor(() => {
      expect(toastMock).toHaveBeenCalledOnce();
    });

    expect(onUpdateOpen).not.toHaveBeenCalledWith(false);
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Could Not Save Set",
        description: "This set no longer exists in Google Sheets.",
        variant: "destructive",
      }),
    );

    app.unmount();
  });

  it("falls back to default 120s rest timer when switching away from a prefilled planned exercise", async () => {
    const container = document.createElement("div");
    const app = createApp(LogExerciseSheet, {
      open: true,
      prefillData: { exerciseName: "Squat", reps: 5, weight: 100 },
      restSeconds: 180,
    });
    app.mount(container);
    await nextTick();
    await nextTick();

    selectedExerciseUpdater?.("Bicep Curl");
    await nextTick();

    const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save Set"),
    );
    saveButton?.click();
    await vi.waitFor(() => {
      expect(startRestTimerMock).toHaveBeenCalledOnce();
    });

    expect(startRestTimerMock).toHaveBeenCalledWith(120);
    app.unmount();
  });

  it("prefills -10% deload load and RPE 6.5 during active deload and skips deload logs on post-deload re-entry", async () => {
    const initialLen = mockLogs.length;
    mockLogs.push({
      id: "deload-bench",
      exerciseName: "Bench Press",
      weight: 77.5,
      reps: 8,
      rpe: 6.5,
      loggedAt: new Date("2026-10-25T10:00:00Z"),
      isDeload: true,
    });
    mockDeloadActive.value = true;
    mockDeloadExcludeRanges.value = [
      {
        start: new Date("2026-10-24T08:00:00Z"),
        end: new Date("2026-10-31T08:00:00Z"),
      },
    ];

    try {
      const container = document.createElement("div");
      const app = createApp(LogExerciseSheet, {
        open: true,
        prefillData: null,
      });
      app.mount(container);
      await nextTick();

      selectedExerciseUpdater?.("Bench Press");
      await nextTick();

      const saveButton = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Save Set"),
      );
      saveButton?.click();
      await nextTick();

      expect(addExerciseLogMock).toHaveBeenCalledTimes(1);
      const deloadSaved = addExerciseLogMock.mock.calls[0]?.[0] as ExerciseLog;
      // 85kg pre-deload top set with [80, 85] observed 5kg step -> -10% quantized (10kg drop) = 75kg, RPE 6.5
      expect(deloadSaved.weight).toBe(75);
      expect(deloadSaved.rpe).toBe(6.5);
      app.unmount();

      // Post-deload: manually selecting Bench Press ignores the deload log (77.5kg) and restores pre-deload 85kg!
      addExerciseLogMock.mockClear();
      mockDeloadActive.value = false;
      const postContainer = document.createElement("div");
      const postApp = createApp(LogExerciseSheet, {
        open: true,
        prefillData: null,
      });
      postApp.mount(postContainer);
      await nextTick();

      selectedExerciseUpdater?.("Bench Press");
      await nextTick();

      const postSave = Array.from(postContainer.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Save Set"),
      );
      postSave?.click();
      await nextTick();

      expect(addExerciseLogMock).toHaveBeenCalledTimes(1);
      const postSaved = addExerciseLogMock.mock.calls[0]?.[0] as ExerciseLog;
      expect(postSaved.weight).toBe(85);
      postApp.unmount();

      // Pure timed exercise (Plank) during active deload keeps RPE disabled/undefined instead of forcing RPE 6.5
      addExerciseLogMock.mockClear();
      mockDeloadActive.value = true;
      const timedContainer = document.createElement("div");
      const timedApp = createApp(LogExerciseSheet, {
        open: true,
        prefillData: null,
      });
      timedApp.mount(timedContainer);
      await nextTick();

      selectedExerciseUpdater?.("Plank");
      await nextTick();

      const timedSave = Array.from(timedContainer.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Save Set"),
      );
      timedSave?.click();
      await nextTick();

      expect(addExerciseLogMock).toHaveBeenCalledTimes(1);
      const timedSaved = addExerciseLogMock.mock.calls[0]?.[0] as ExerciseLog;
      expect(timedSaved.duration).toBe(2);
      expect(timedSaved.rpe).toBeUndefined();
      timedApp.unmount();

      // Unlogged new exercise (Running) during active deload leaves RPE disabled/undefined instead of forcing RPE 6.5
      addExerciseLogMock.mockClear();
      const unloggedContainer = document.createElement("div");
      const unloggedApp = createApp(LogExerciseSheet, {
        open: true,
        prefillData: null,
      });
      unloggedApp.mount(unloggedContainer);
      await nextTick();

      selectedExerciseUpdater?.("Running");
      await nextTick();

      const unloggedSave = Array.from(unloggedContainer.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Save Set"),
      );
      unloggedSave?.click();
      await nextTick();

      expect(addExerciseLogMock).toHaveBeenCalledTimes(1);
      const unloggedSaved = addExerciseLogMock.mock.calls[0]?.[0] as ExerciseLog;
      expect(unloggedSaved.exerciseName).toBe("Running");
      expect(unloggedSaved.rpe).toBeUndefined();
      unloggedApp.unmount();
    } finally {
      mockDeloadActive.value = false;
      mockDeloadExcludeRanges.value = [];
      mockLogs.splice(initialLen);
    }
  });

  it("shows live (2 × halfKg) paired-dumbbell hint strictly for paired dumbbells and honors prefillData precedence over catalog", async () => {
    const pairedContainer = document.createElement("div");
    const pairedApp = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Seitheben mit Kurzhanteln",
        weight: 26,
        reps: 12,
        isPairedDumbbell: true,
      },
    });
    pairedApp.mount(pairedContainer);
    await nextTick();
    expect(pairedContainer.textContent).toContain("(2 × 13 kg)");
    pairedApp.unmount();

    // Single-dumbbell Goblet Squat must NOT show paired hint
    const singleContainer = document.createElement("div");
    const singleApp = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Dumbbell Goblet Squat",
        weight: 24,
        reps: 10,
      },
    });
    singleApp.mount(singleContainer);
    await nextTick();
    expect(singleContainer.textContent).not.toContain("(2 × 12 kg)");
    expect(singleContainer.textContent).not.toContain("both dumbbells");
    singleApp.unmount();

    // Explicit prefillData.isPairedDumbbell=false overrides catalog entry for the same name
    const overrideContainer = document.createElement("div");
    const overrideApp = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Seitheben mit Kurzhanteln",
        weight: 12,
        reps: 12,
        isPairedDumbbell: false,
      },
    });
    overrideApp.mount(overrideContainer);
    await nextTick();
    expect(overrideContainer.textContent).not.toContain("both dumbbells");
    overrideApp.unmount();
  });

  it("hides empty Weight field by default on loadType bodyweight/none while keeping + Weight chip available", async () => {
    const bwContainer = document.createElement("div");
    const bwApp = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Pull-Ups",
        reps: 10,
        loadType: "bodyweight",
      },
    });
    bwApp.mount(bwContainer);
    await nextTick();

    expect(getMetricLabels(bwContainer)).toContain("Reps");
    expect(getMetricLabels(bwContainer)).not.toContain("Weight (kg)");
    expect(bwContainer.querySelector('[data-testid="show-metric-weight"]')).not.toBeNull();
    bwApp.unmount();

    const noneContainer = document.createElement("div");
    const noneApp = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Hip Flexor Stretch",
        duration: 1,
        loadType: "none",
      },
    });
    noneApp.mount(noneContainer);
    await nextTick();

    expect(getMetricLabels(noneContainer)).toContain("Duration");
    expect(getMetricLabels(noneContainer)).not.toContain("Weight (kg)");
    expect(noneContainer.querySelector('[data-testid="show-metric-weight"]')).not.toBeNull();
    noneApp.unmount();
  });

  it("displays localized per-side hint on Reps/Duration when prefillData.isUnilateral is true", async () => {
    const uniContainer = document.createElement("div");
    const uniApp = createApp(LogExerciseSheet, {
      open: true,
      prefillData: {
        exerciseName: "Bulgarian Split Squat",
        reps: 8,
        weight: 40,
        loadType: "external",
        isUnilateral: true,
      },
    });
    uniApp.mount(uniContainer);
    await nextTick();

    expect(uniContainer.textContent).toContain("/ side");
    uniApp.unmount();
  });
});
