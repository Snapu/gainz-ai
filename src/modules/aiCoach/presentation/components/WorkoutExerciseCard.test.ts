import { describe, expect, it } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import { setLocale } from "@/shared/presentation/i18n";
import WorkoutExerciseCard from "./WorkoutExerciseCard.vue";

describe("WorkoutExerciseCard", () => {
  it("renders duration target formatted in Sets × Time", async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Plank",
              targetSets: 3,
              targetDurationSeconds: 60,
            },
            isHighlighted: true,
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    expect(container.textContent).toContain("Sets × Time");
    expect(container.textContent).toContain("3×1");
    expect(container.textContent).toContain("min");
    expect(container.textContent).not.toContain("Log Set 1");
    expect(container.textContent).not.toContain("+ Add Extra Set");

    const card = container.firstElementChild;
    expect(card?.className).toContain("border-primary/40");
    app.unmount();
  });

  it("renders progression data and target today tiles", async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetReps: "6-8",
              targetWeight: "56 kg",
              targetRpe: 9,
            },
            isHighlighted: true,
            progressionData: [
              {
                key: "s-1",
                dateLabel: "24. Okt",
                sets: [{ weight: 56, reps: 8 }],
              },
            ],
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    expect(container.textContent).toContain("Target Today");
    expect(container.textContent).toContain("56");
    expect(container.textContent).toContain("History");
    expect(container.textContent).toContain("24. Okt");

    const guideBtn = container.querySelector("button[aria-label='Exercise guide']");
    expect(guideBtn).not.toBeNull();
    app.unmount();
  });

  it("renders BW when targetWeight is bodyweight or BW", async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Pull Up",
              targetSets: 3,
              targetReps: "8",
              targetWeight: "BW",
            },
            isHighlighted: true,
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    expect(container.textContent).toContain("BW");
    app.unmount();
  });

  it("localizes pure and weighted German/English bodyweight targets", async () => {
    setLocale("de");
    const Host = defineComponent({
      setup() {
        return () =>
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Klimmzüge",
              targetSets: 3,
              targetReps: "8",
              targetWeight: "Körpergewicht + 10 kg",
            },
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    expect(container.textContent).toContain("Eigengew. + 10");
    expect(container.textContent).toContain("kg");
    app.unmount();
  });

  it("renders 0 kg when logged set weight is 0", async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Dip",
              targetSets: 3,
              targetReps: "10",
            },
            isHighlighted: true,
            loggedSets: [
              {
                id: "set-1",
                exerciseName: "Dip",
                loggedAt: new Date(),
                reps: 10,
                weight: 0,
              },
            ],
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    expect(container.textContent).toContain("0");
    expect(container.textContent).toContain("kg");
    app.unmount();
  });

  it("renders 0 reps when logged set reps is 0", async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetReps: "5",
            },
            isHighlighted: true,
            loggedSets: [
              {
                id: "set-failed",
                exerciseName: "Bench Press",
                loggedAt: new Date(),
                reps: 0,
                weight: 100,
              },
            ],
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    expect(container.textContent).toContain("0");
    expect(container.textContent).toContain("reps");
    app.unmount();
  });

  it("renders superset letter prefix instead of a Superset badge when supersetLabel is provided", async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Incline DB Press",
              targetSets: 3,
              targetReps: "8-10",
              supersetId: "ss-1",
            },
            isHighlighted: true,
            supersetLabel: "A",
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    const prefix = container.querySelector("[data-testid='superset-label-prefix']");
    expect(prefix?.textContent?.trim()).toBe("A");
    expect(prefix?.className).toContain("text-primary");
    expect(container.textContent).toContain("Incline DB Press");
    expect(container.textContent).not.toContain("Superset");
    app.unmount();
  });

  it("formats logged fractional duration as m:ss with lowercase unit without uppercase class", async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Plank",
              targetSets: 3,
              targetDurationSeconds: 60,
            },
            isHighlighted: true,
            loggedSets: [
              {
                id: "set-duration-1",
                exerciseName: "Plank",
                loggedAt: new Date(),
                duration: 1.08,
              },
            ],
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    expect(container.textContent).toContain("1:05");
    expect(container.textContent).toContain("min");

    const unitSpans = Array.from(container.querySelectorAll("span")).filter(
      (el) => el.textContent?.trim() === "min",
    );
    expect(unitSpans.length).toBeGreaterThan(0);
    for (const span of unitSpans) {
      expect(span.className).not.toContain("uppercase");
    }

    app.unmount();
  });

  it("renders (2 × X kg) display hint for dumbbell exercises while keeping total weight intact", async () => {
    setLocale("en");
    const Host = defineComponent({
      setup() {
        return () => [
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Seitheben mit Kurzhanteln",
              targetSets: 3,
              targetReps: "10-12",
              targetWeight: "30kg",
            },
          }),
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Bankdrücken",
              targetSets: 3,
              targetReps: "6-10",
              targetWeight: "78kg",
            },
          }),
        ];
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    const hints = container.querySelectorAll("[data-testid='dumbbell-per-hand-hint']");
    expect(hints).toHaveLength(1);
    expect(hints[0]?.textContent?.trim()).toBe("(2 × 15 kg)");
    expect(container.textContent).toContain("30");
    app.unmount();
  });

  it("does not render (2 × X kg) hint for unilateral/single dumbbell lifts or pre-multiplied targets", async () => {
    setLocale("en");
    const Host = defineComponent({
      setup() {
        return () => [
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Kurzhantelrudern",
              targetSets: 3,
              targetReps: "8-10",
              targetWeight: "30kg",
            },
          }),
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Dumbbell Goblet Squat",
              targetSets: 3,
              targetReps: "10-12",
              targetWeight: "24kg",
            },
          }),
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Seitheben mit Kurzhanteln",
              targetSets: 3,
              targetReps: "10-12",
              targetWeight: "2 × 15 kg",
            },
          }),
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Hammer Curls mit Kurzhanteln",
              targetSets: 3,
              targetReps: "8-12",
              targetWeight: "2 * 15 kg",
            },
          }),
        ];
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    const hints = container.querySelectorAll("[data-testid='dumbbell-per-hand-hint']");
    expect(hints).toHaveLength(0);
    app.unmount();
  });

  it("shows (2 × X kg) hint for unitless bilateral dumbbell target and skips ranges or non-kg units", async () => {
    setLocale("en");
    const Host = defineComponent({
      setup() {
        return () => [
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Seitheben mit Kurzhanteln",
              targetSets: 3,
              targetReps: "10-12",
              targetWeight: "30",
            },
          }),
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Seitheben mit Kurzhanteln",
              targetSets: 3,
              targetReps: "10-12",
              targetWeight: "28-32kg",
            },
          }),
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Hammer Curls mit Kurzhanteln",
              targetSets: 3,
              targetReps: "8-12",
              targetWeight: "65 lb",
            },
          }),
        ];
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    const hints = container.querySelectorAll("[data-testid='dumbbell-per-hand-hint']");
    expect(hints).toHaveLength(1);
    expect(hints[0]?.textContent?.trim()).toBe("(2 × 15 kg)");
    app.unmount();
  });
});
