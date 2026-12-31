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
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 8,
              loadType: "external",
              targetWeightKg: 56,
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

  it("renders BW when loadType is bodyweight", async () => {
    setLocale("en");
    const Host = defineComponent({
      setup() {
        return () =>
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Pull Up",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
              loadType: "bodyweight",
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

  it("localizes pure and weighted bodyweight targets in German with neutral foreground styling on pure bodyweight", async () => {
    setLocale("de");
    const Host = defineComponent({
      setup() {
        return () => [
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Klimmzüge",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
              loadType: "bodyweight",
            },
          }),
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Klimmzüge Zusatzgewicht",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
              loadType: "weighted_bodyweight",
              targetWeightKg: 10,
            },
          }),
        ];
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    const pureBw = container.querySelector("[data-testid='bodyweight-load-value']");
    expect(pureBw?.textContent?.trim()).toBe("Eigengew.");
    expect(pureBw?.className).toContain("text-foreground");
    expect(container.textContent).toContain("Eigengew. + 10");
    expect(container.textContent).toContain("kg");
    app.unmount();
    setLocale("en");
  });

  it("renders 0 kg when logged set weight is 0", async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Dip",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 10,
              targetRepsMax: 10,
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
              targetMetric: "reps",
              targetRepsMin: 5,
              targetRepsMax: 5,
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
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 10,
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

  it("renders (2 × X kg) display hint for paired dumbbell exercises while keeping total weight intact", async () => {
    setLocale("en");
    const Host = defineComponent({
      setup() {
        return () => [
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Seitheben mit Kurzhanteln",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 10,
              targetRepsMax: 12,
              loadType: "external",
              targetWeightKg: 30,
              equipmentType: "dumbbell",
              isPairedDumbbell: true,
            },
          }),
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Bankdrücken",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 10,
              loadType: "external",
              targetWeightKg: 78,
              equipmentType: "barbell",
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

  it("does not render (2 × X kg) hint for unilateral/single dumbbell lifts or non-external loads", async () => {
    setLocale("en");
    const Host = defineComponent({
      setup() {
        return () => [
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Kurzhantelrudern",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 10,
              loadType: "external",
              targetWeightKg: 30,
            },
          }),
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Dumbbell Goblet Squat",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 10,
              targetRepsMax: 12,
              loadType: "external",
              targetWeightKg: 24,
              isPairedDumbbell: false,
            },
          }),
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Pull-Ups",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 12,
              loadType: "bodyweight",
            },
          }),
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Hip Flexor Stretch",
              targetSets: 2,
              targetDurationSeconds: 45,
              loadType: "none",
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

  it("renders localized per-side cue for unilateral reps/duration targets and omits it for bilateral or distance exercises", async () => {
    setLocale("en");
    const HostEn = defineComponent({
      setup() {
        return () => [
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Bulgarian Split Squat",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 12,
              isUnilateral: true,
            },
          }),
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Side Plank",
              targetSets: 3,
              targetMetric: "duration",
              targetDurationSeconds: 45,
              isUnilateral: true,
            },
          }),
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Single-Arm Carry",
              targetSets: 3,
              targetMetric: "distance",
              targetDistanceMeters: 30,
              isUnilateral: true,
            },
          }),
        ];
      },
    });

    const containerEn = document.createElement("div");
    const appEn = createApp(HostEn);
    appEn.mount(containerEn);
    await nextTick();

    const enHints = Array.from(
      containerEn.querySelectorAll("[data-testid='unilateral-per-side-hint']"),
    ).map((el) => el.textContent?.trim());
    expect(enHints).toEqual(["/ side", "/ side"]);
    expect(containerEn.textContent).toContain("8–12");
    appEn.unmount();

    setLocale("de");
    const HostDe = defineComponent({
      setup() {
        return () =>
          h(WorkoutExerciseCard, {
            exercise: {
              exerciseName: "Einbeinige Kniebeuge",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 10,
              isUnilateral: true,
            },
          });
      },
    });
    const containerDe = document.createElement("div");
    const appDe = createApp(HostDe);
    appDe.mount(containerDe);
    await nextTick();
    expect(
      containerDe.querySelector("[data-testid='unilateral-per-side-hint']")?.textContent?.trim(),
    ).toBe("/ Seite");
    appDe.unmount();
    setLocale("en");
  });
});
