import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, defineComponent, h, KeepAlive, nextTick, ref } from "vue";
import { buildPlannedMuscleVolumeMap, TrainingPlan } from "@/modules/aiCoach/domain";
import { setLocale } from "@/shared/presentation/i18n";
import PlannedMuscleVolumeMap from "./PlannedMuscleVolumeMap.vue";

function clickMuscle(container: HTMLElement, label: string): void {
  const muscleSpan = Array.from(container.querySelectorAll("span")).find(
    (el) => el.textContent?.trim() === label,
  );
  if (!muscleSpan) {
    throw new Error(`${label} label not found`);
  }
  muscleSpan.click();
}

function clickButton(container: HTMLElement, label: string): void {
  const btn = Array.from(container.querySelectorAll("button")).find(
    (el) => el.textContent?.trim() === label,
  );
  if (!btn) {
    throw new Error(`${label} button not found`);
  }
  btn.click();
}

const sampleAlternatingPlan = TrainingPlan.create("2026-12-01T00:00:00.000Z", 2, [
  {
    weekNumber: 1,
    sessionLabel: "Upper A",
    focusDescription: "Chest & Back",
    sessionFocus: "upper",
    exercises: [
      {
        exerciseName: "Incline DB Press",
        targetSets: 6,
        targetMetric: "reps",
        targetRepsMin: 6,
        targetRepsMax: 10,
        primaryMuscle: "Chest",
        secondaryMuscles: [
          { muscleGroup: "Triceps", contribution: 0.5 },
          { muscleGroup: "Front Delts", contribution: 0.25 },
        ],
        movementPattern: "compound_push",
        equipmentType: "dumbbell",
        loadType: "external",
        targetWeightKg: 60,
      },
      {
        exerciseName: "Pull-Ups",
        targetSets: 6,
        targetMetric: "reps",
        targetRepsMin: 6,
        targetRepsMax: 10,
        primaryMuscle: "Lats",
        secondaryMuscles: [{ muscleGroup: "Biceps", contribution: 0.5 }],
        movementPattern: "compound_pull",
        equipmentType: "bodyweight",
        loadType: "bodyweight",
      },
      {
        exerciseName: "Cable Row",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 12,
        primaryMuscle: "Upper Back",
        secondaryMuscles: [{ muscleGroup: "Lats", contribution: 0.5 }],
        movementPattern: "compound_pull",
        equipmentType: "cable",
        loadType: "external",
        targetWeightKg: 50,
      },
      {
        exerciseName: "Leg Press",
        targetSets: 2,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 12,
        primaryMuscle: "Quads",
        movementPattern: "compound_squat",
        equipmentType: "machine",
        loadType: "external",
        targetWeightKg: 140,
      },
      {
        exerciseName: "Plank",
        targetSets: 2,
        targetMetric: "duration",
        targetDurationSeconds: 60,
        primaryMuscle: "Abs",
        movementPattern: "core",
        equipmentType: "bodyweight",
        loadType: "bodyweight",
      },
    ],
  },
  {
    weekNumber: 2,
    sessionLabel: "Upper B",
    focusDescription: "Lighter Chest, Heavy Back",
    sessionFocus: "upper",
    exercises: [
      {
        exerciseName: "Flat DB Press",
        targetSets: 4,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 10,
        primaryMuscle: "Chest",
        secondaryMuscles: [{ muscleGroup: "Triceps", contribution: 0.5 }],
        movementPattern: "compound_push",
        equipmentType: "dumbbell",
        loadType: "external",
        targetWeightKg: 56,
      },
      {
        exerciseName: "Pull-Ups",
        targetSets: 6,
        targetMetric: "reps",
        targetRepsMin: 6,
        targetRepsMax: 10,
        primaryMuscle: "Lats",
        secondaryMuscles: [{ muscleGroup: "Biceps", contribution: 0.5 }],
        movementPattern: "compound_pull",
        equipmentType: "bodyweight",
        loadType: "bodyweight",
      },
      {
        exerciseName: "Cable Row",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 12,
        primaryMuscle: "Upper Back",
        secondaryMuscles: [{ muscleGroup: "Lats", contribution: 0.5 }],
        movementPattern: "compound_pull",
        equipmentType: "cable",
        loadType: "external",
        targetWeightKg: 50,
      },
      {
        exerciseName: "Leg Press",
        targetSets: 2,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 12,
        primaryMuscle: "Quads",
        movementPattern: "compound_squat",
        equipmentType: "machine",
        loadType: "external",
        targetWeightKg: 140,
      },
      {
        exerciseName: "Plank",
        targetSets: 2,
        targetMetric: "duration",
        targetDurationSeconds: 60,
        primaryMuscle: "Abs",
        movementPattern: "core",
        equipmentType: "bodyweight",
        loadType: "bodyweight",
      },
    ],
  },
]);

function mountPlannedMap(isDeloadOverlay = false) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const container = document.createElement("div");
  document.body.appendChild(container);

  const model = buildPlannedMuscleVolumeMap({
    plan: sampleAlternatingPlan,
    isDeloadOverlay,
    musclePriorities: { Chest: "focus", Quads: "maintain" },
  });

  const showMap = ref(true);
  const Dummy = defineComponent({ template: "<div />" });

  const Host = defineComponent({
    setup() {
      return () =>
        h(KeepAlive, null, {
          default: () =>
            showMap.value
              ? h(PlannedMuscleVolumeMap, {
                  muscles: model.muscles,
                  isDeloadOverlay: model.isDeloadOverlay,
                })
              : h(Dummy),
        });
    },
  });

  const app = createApp(Host);
  app.use(pinia);
  app.mount(container);

  return {
    container,
    showMap,
    unmount: () => {
      app.unmount();
      container.remove();
    },
  };
}

describe("PlannedMuscleVolumeMap.vue", () => {
  let unmountMap: (() => void) | undefined;

  beforeEach(() => {
    setActivePinia(createPinia());
    setLocale("en");
  });

  afterEach(() => {
    unmountMap?.();
    unmountMap = undefined;
  });

  it("displays effective-set subtitle, compact priority dot (no text crowding on callouts), decimal precision, and constructive maintain_met + exercise breakdown in sheet", async () => {
    const mounted = mountPlannedMap(false);
    unmountMap = mounted.unmount;
    await nextTick();

    // Clarifies effective sets incl. synergists right in the header
    expect(mounted.container.textContent).toContain("Effective sets/wk (incl. synergists)");
    // Priority dot rendered on map callout, but no full "Focus"/"Maintain" text crowding the callout
    expect(mounted.container.querySelector('[data-testid="priority-dot-Chest"]')).not.toBeNull();
    expect(mounted.container.querySelector('[data-testid="priority-dot-Quads"]')).not.toBeNull();
    expect(mounted.container.textContent).not.toContain("Maintain");

    // Tap Quads (maintain priority, 2 sets -> maintain_met positive confirmation, NOT "Too Low")
    clickMuscle(mounted.container, "Quads");
    await nextTick();
    expect(document.body.textContent).toContain("Maintenance target met");
    expect(document.body.textContent).not.toContain("Too Low");
    expect(document.body.textContent).toContain("Maintain");
    expect(document.body.textContent).toContain("Leg Press");

    // Tap Front Delts (secondary factor 0.25 -> must render ×0.25, NOT rounded ×0.3)
    clickMuscle(mounted.container, "Front Delts");
    await nextTick();
    const frontDeltsSheet = document.body.textContent ?? "";
    expect(frontDeltsSheet).toContain("×0.25");
    expect(frontDeltsSheet).not.toContain("×0.3");

    // Tap Chest (varying across Week 1: 6 and Week 2: 4 -> avg 5, week-grouped exercises + week span)
    clickMuscle(mounted.container, "Chest");
    await nextTick();
    const chestSheet = document.body.textContent ?? "";
    expect(chestSheet).toContain("5");
    expect(chestSheet).toContain("W1: 6");
    expect(chestSheet).toContain("W2: 4");
    expect(chestSheet).toContain("Incline DB Press");
    expect(chestSheet).toContain("Flat DB Press");

    // Switch to Back view: Lats shows exact decimal 7.5 (not rounded to 8) + secondary factor in sheet
    clickButton(mounted.container, "Back");
    await nextTick();
    expect(mounted.container.textContent).toContain("7.5");

    clickMuscle(mounted.container, "Lats");
    await nextTick();
    const latsSheet = document.body.textContent ?? "";
    expect(latsSheet).toContain("6");
    expect(latsSheet).toContain("1.5");
    expect(latsSheet).toContain("Cable Row");
    expect(latsSheet).toContain("×0.5");

    // KeepAlive deactivation closes the teleported BottomSheet
    mounted.showMap.value = false;
    await nextTick();
    expect(document.body.querySelector('[data-testid="planned-muscle-sheet-body"]')).toBeNull();
  });

  it("suppresses MEV/MAV/MRV bar and renders Deload vs. Base comparison inside detail sheet when isDeloadOverlay is active", async () => {
    const mounted = mountPlannedMap(true);
    unmountMap = mounted.unmount;
    await nextTick();

    expect(mounted.container.textContent).toContain("Deload");

    clickMuscle(mounted.container, "Chest");
    await nextTick();

    const bodyText = document.body.textContent ?? "";
    expect(bodyText).toContain("RPE 6.5");
    expect(bodyText).toContain("Base plan");
    expect(bodyText).toContain("−50%");
    expect(bodyText).toContain("W1: 3 · W2: 2");
    expect(document.body.querySelector('[data-testid="muscle-volume-fill"]')).toBeNull();
    expect(bodyText).not.toContain("Optimal");

    // Untrained 0-set muscle (Calves) stays neutral "Not planned" without fake Deload/RPE 6.5
    clickButton(mounted.container, "Back");
    await nextTick();
    clickMuscle(mounted.container, "Calves");
    await nextTick();
    const calvesSheet = document.body.textContent ?? "";
    expect(calvesSheet).toContain("Not planned");
    expect(calvesSheet).not.toContain("RPE 6.5");
    expect(calvesSheet).not.toContain("Base plan");
  });

  it("prefixes fractional mixed direct+indirect frequency with Avg", async () => {
    const mixedPlan = TrainingPlan.create("2026-12-01T00:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Upper A",
        focusDescription: "Push",
        sessionFocus: "upper",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 4,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
            secondaryMuscles: [{ muscleGroup: "Triceps", contribution: 0.5 }],
          },
          {
            exerciseName: "Tricep Pushdown",
            targetSets: 2,
            targetMetric: "reps",
            targetRepsMin: 10,
            targetRepsMax: 12,
            primaryMuscle: "Triceps",
          },
        ],
      },
      {
        weekNumber: 2,
        sessionLabel: "Upper B",
        focusDescription: "Push 2",
        sessionFocus: "upper",
        exercises: [
          {
            exerciseName: "Incline Press",
            targetSets: 4,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
            secondaryMuscles: [{ muscleGroup: "Triceps", contribution: 0.5 }],
          },
        ],
      },
    ]);

    const pinia = createPinia();
    setActivePinia(pinia);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const model = buildPlannedMuscleVolumeMap({ plan: mixedPlan, isDeloadOverlay: false });
    const app = createApp(
      defineComponent({
        setup: () => () =>
          h(PlannedMuscleVolumeMap, { muscles: model.muscles, isDeloadOverlay: false }),
      }),
    );
    app.use(pinia);
    app.mount(container);
    unmountMap = () => {
      app.unmount();
      container.remove();
    };

    await nextTick();
    clickButton(container, "Back");
    await nextTick();
    clickMuscle(container, "Triceps");
    await nextTick();
    expect(document.body.textContent).toContain("Avg 0.5× direct (+0.5× indirect) / week");
  });

  it("closes an open muscle detail sheet when toggling isDeloadOverlay between deload and base", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const deloadFlag = ref(true);
    const app = createApp(
      defineComponent({
        setup() {
          return () => {
            const model = buildPlannedMuscleVolumeMap({
              plan: sampleAlternatingPlan,
              isDeloadOverlay: deloadFlag.value,
            });
            return h(PlannedMuscleVolumeMap, {
              muscles: model.muscles,
              isDeloadOverlay: model.isDeloadOverlay,
            });
          };
        },
      }),
    );
    app.use(pinia);
    app.mount(container);
    unmountMap = () => {
      app.unmount();
      container.remove();
    };

    await nextTick();
    clickMuscle(container, "Chest");
    await nextTick();
    expect(document.body.querySelector('[data-testid="planned-muscle-sheet-body"]')).not.toBeNull();

    deloadFlag.value = false;
    await nextTick();
    expect(document.body.querySelector('[data-testid="planned-muscle-sheet-body"]')).toBeNull();
  });

  it("shows 'Indirect carryover only' instead of 'Not planned' when indirect sets are below the 1.0/session frequency threshold", async () => {
    const lowIndirectPlan = TrainingPlan.create("2026-12-01T00:00:00.000Z", 1, [
      {
        weekNumber: 1,
        sessionLabel: "Upper A",
        focusDescription: "Push",
        sessionFocus: "upper",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 10,
            primaryMuscle: "Chest",
            secondaryMuscles: [{ muscleGroup: "Front Delts", contribution: 0.25 }], // 0.75 < 1.0
          },
        ],
      },
    ]);

    const pinia = createPinia();
    setActivePinia(pinia);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const model = buildPlannedMuscleVolumeMap({ plan: lowIndirectPlan, isDeloadOverlay: false });
    const app = createApp(
      defineComponent({
        setup: () => () =>
          h(PlannedMuscleVolumeMap, { muscles: model.muscles, isDeloadOverlay: false }),
      }),
    );
    app.use(pinia);
    app.mount(container);
    unmountMap = () => {
      app.unmount();
      container.remove();
    };

    await nextTick();
    clickMuscle(container, "Front Delts");
    await nextTick();
    const sheetText = document.body.textContent ?? "";
    expect(sheetText).toContain("Indirect carryover only");
    expect(sheetText).not.toContain("Not planned");
  });
});
