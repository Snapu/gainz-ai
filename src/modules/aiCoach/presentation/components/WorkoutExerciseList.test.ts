import { describe, expect, it } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import WorkoutExerciseList from "./WorkoutExerciseList.vue";

describe("WorkoutExerciseList", () => {
  it("renders horizontal rows with right-aligned targets, no rest seconds, and non-truncated exercise names", async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(WorkoutExerciseList, {
            exercises: [
              {
                exerciseName: "Schrägbankdrücken Kurzhanteln",
                targetSets: 3,
                targetMetric: "reps",
                targetRepsMin: 6,
                targetRepsMax: 10,
                loadType: "external",
                targetWeightKg: 64,
                restSeconds: 120,
              },
              {
                exerciseName: "Bulgarian Split Squat",
                targetSets: 2,
                targetMetric: "reps",
                targetRepsMin: 6,
                targetRepsMax: 10,
                isUnilateral: true,
                loadType: "external",
                targetWeightKg: 54,
              },
              {
                exerciseName: "Plank",
                targetSets: 3,
                targetDurationSeconds: 60,
                restSeconds: 60,
              },
              {
                exerciseName: "Hollow Hold",
                targetSets: 3,
                targetDurationSeconds: 45,
              },
              {
                exerciseName: "Dead Hang",
                targetSets: 3,
                targetDurationSeconds: 90,
              },
            ],
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    expect(container.textContent).toContain("Schrägbankdrücken Kurzhanteln");
    expect(container.textContent).toContain("3 × 6–10");
    expect(container.textContent).toContain("64 kg");
    expect(container.textContent).toContain("3 × 1 min");
    expect(container.textContent).toContain("3 × 45 s");
    expect(container.textContent).toContain("3 × 1:30 min");
    expect(container.textContent).not.toContain("120 s");
    expect(container.textContent).not.toContain("60 s");

    const nameSpan = Array.from(container.querySelectorAll("span")).find(
      (el) => el.textContent?.trim() === "Schrägbankdrücken Kurzhanteln",
    );
    expect(nameSpan?.className).toContain("text-sm");
    expect(nameSpan?.className).toContain("font-medium");
    expect(nameSpan?.className).not.toContain("truncate");

    const perSideSpan = container.querySelector('[data-testid="exercise-per-side-suffix"]');
    expect(perSideSpan?.textContent?.trim()).toBe("/ side");
    expect(perSideSpan?.className).toContain("text-muted-foreground");

    app.unmount();
  });

  it("renders structured distance and duration targets and keeps text-primary on Superset header", async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(WorkoutExerciseList, {
            exercises: [
              {
                exerciseName: "Farmer's Walk",
                targetSets: 3,
                targetMetric: "distance",
                targetDistanceMeters: 40,
                supersetId: "ss-1",
              },
              {
                exerciseName: "Plank",
                targetSets: 3,
                targetMetric: "duration",
                targetDurationSeconds: 60,
                supersetId: "ss-1",
              },
            ],
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    expect(container.textContent).toContain("3 × 40 m");
    expect(container.textContent).toContain("3 × 1 min");

    const badgeEl = container.querySelector('[data-testid="superset-group-badge"]');
    expect(badgeEl?.textContent?.trim()).toBe("Superset");
    expect(badgeEl?.className).toContain("text-primary");

    app.unmount();
  });

  it("visually separates adjacent superset groups (Superset A and Superset B) into distinct blocks", async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(WorkoutExerciseList, {
            exercises: [
              {
                exerciseName: "Incline DB Press",
                targetSets: 4,
                targetMetric: "reps",
                targetRepsMin: 6,
                targetRepsMax: 10,
                supersetId: "A",
              },
              {
                exerciseName: "Pull-Ups",
                targetSets: 4,
                targetMetric: "reps",
                targetRepsMin: 6,
                targetRepsMax: 10,
                supersetId: "A",
              },
              {
                exerciseName: "Lateral Raises",
                targetSets: 3,
                targetMetric: "reps",
                targetRepsMin: 10,
                targetRepsMax: 15,
                supersetId: "B",
              },
              {
                exerciseName: "Cable Pushdowns",
                targetSets: 3,
                targetMetric: "reps",
                targetRepsMin: 10,
                targetRepsMax: 15,
                supersetId: "B",
              },
            ],
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    const groups = container.querySelectorAll<HTMLElement>('[data-testid="superset-group"]');
    expect(groups).toHaveLength(2);
    expect(groups[0]?.dataset.supersetId).toBe("A");
    expect(groups[1]?.dataset.supersetId).toBe("B");

    const badges = Array.from(
      container.querySelectorAll('[data-testid="superset-group-badge"]'),
    ).map((el) => el.textContent?.trim());
    expect(badges).toEqual(["Superset A", "Superset B"]);

    app.unmount();
  });
});
