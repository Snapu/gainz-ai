import { describe, expect, it } from "vitest";
import {
  classifyExercise,
  getMuscleActivation,
  getProgressionIncrement,
  resolveProgressionStepKg,
} from "./exerciseMuscleMap";

describe("Exercise Classification & ExerciseMetadata", () => {
  it("classifies unknown exercises as isolation", () => {
    expect(classifyExercise("Unknown Bicep Curl")).toBe("isolation");
  });

  it("classifies exercises using canonical movementPattern from ExerciseMetadata", () => {
    expect(classifyExercise("Bicep Curl")).toBe("isolation");
    expect(classifyExercise("Calf Raise")).toBe("isolation");
    expect(classifyExercise("Seitheben mit Kurzhanteln")).toBe("isolation");
    expect(classifyExercise("Hammer Curls mit Kurzhanteln")).toBe("isolation");

    expect(classifyExercise("Bench Press")).toBe("upper-compound");
    expect(classifyExercise("Pull-Ups")).toBe("upper-compound");
    expect(classifyExercise("Seated Cable Row")).toBe("upper-compound");
    expect(classifyExercise("Kabelrudern")).toBe("upper-compound");

    expect(classifyExercise("Squat")).toBe("lower-compound");
    expect(classifyExercise("Deadlift")).toBe("lower-compound");
    expect(classifyExercise("Romanian Deadlift")).toBe("lower-compound");
  });

  it("returns correct progression increments", () => {
    expect(getProgressionIncrement("lower-compound")).toBe(5);
    expect(getProgressionIncrement("upper-compound")).toBe(2.5);
    expect(getProgressionIncrement("isolation")).toBe(1.25);
  });

  it("exposes typed equipmentType, movementPattern, and isPairedDumbbell on static seed entries", () => {
    expect(getMuscleActivation("Seitheben mit Kurzhanteln")).toMatchObject({
      equipmentType: "dumbbell",
      movementPattern: "isolation",
      isPairedDumbbell: true,
    });
    expect(getMuscleActivation("Goblet Squat")).toMatchObject({
      equipmentType: "dumbbell",
      movementPattern: "compound_squat",
    });
    expect(getMuscleActivation("Goblet Squat")?.isPairedDumbbell).toBeUndefined();
    expect(getMuscleActivation("Kurzhantelrudern")?.isPairedDumbbell).toBeUndefined();
    expect(getMuscleActivation("Bulgarian Split Squat")).toMatchObject({
      equipmentType: "dumbbell",
      movementPattern: "compound_squat",
      isPairedDumbbell: true,
    });
    expect(getMuscleActivation("Cable Lateral Raise")).toMatchObject({
      equipmentType: "cable",
      movementPattern: "isolation",
    });
    expect(getMuscleActivation("Pull-Ups")).toMatchObject({
      equipmentType: "bodyweight",
      movementPattern: "compound_pull",
    });
    expect(getMuscleActivation("Bankdrücken")).toMatchObject({
      equipmentType: "barbell",
      movementPattern: "compound_push",
    });
  });

  it("resolves progression steps from history first and respects paired vs single dumbbell thresholds", () => {
    // 1kg pin cable observed history
    expect(resolveProgressionStepKg("Seated Cable Row", "upper-compound", [68, 69, 70], 70)).toBe(
      1,
    );
    // Barbell with 2.5kg plate steps
    expect(resolveProgressionStepKg("Bankdrücken", "upper-compound", [75.5, 78], 78)).toBe(2.5);
    // Paired dumbbell ignoring corrupt 1.25kg diff (< 2kg pair floor)
    expect(
      resolveProgressionStepKg("Seitheben mit Kurzhanteln", "isolation", [28.75, 30], 30),
    ).toBe(4);
    // Cold start paired dumbbell fallbacks (2kg <= 24kg, 4kg > 24kg)
    expect(resolveProgressionStepKg("Hammer Curls mit Kurzhanteln", "isolation", [], 20)).toBe(2);
    expect(resolveProgressionStepKg("Hammer Curls mit Kurzhanteln", "isolation", [], 38)).toBe(4);
    // Single-dumbbell fallbacks (1kg <= 12kg, 2kg > 12kg)
    expect(resolveProgressionStepKg("Kurzhantelrudern", "upper-compound", [], 10)).toBe(1);
    expect(resolveProgressionStepKg("Kurzhantelrudern", "upper-compound", [], 20)).toBe(2);
  });

  it("downgrades unilateral lower-body compounds to 2.5kg and requires >= 80kg for bilateral barbell 5kg steps", () => {
    // Bilateral barbell lower compound: 2.5kg below 80kg, 5kg at/above 80kg
    expect(resolveProgressionStepKg("Squat", "lower-compound", [], 60)).toBe(2.5);
    expect(resolveProgressionStepKg("Squat", "lower-compound", [], 80)).toBe(5);
    // Unilateral barbell lower compound stays 2.5kg even at >= 80kg
    expect(
      resolveProgressionStepKg("Barbell Split Squat", "lower-compound", [], 80, undefined, {
        equipmentType: "barbell",
        movementPattern: "compound_squat",
        isUnilateral: true,
      }),
    ).toBe(2.5);
    // Unilateral machine lower compound stays 2.5kg even at >= 80kg
    expect(
      resolveProgressionStepKg("Single-Leg Press", "lower-compound", [], 100, undefined, {
        equipmentType: "machine",
        movementPattern: "compound_squat",
        isUnilateral: true,
      }),
    ).toBe(2.5);
    // Bilateral machine lower compound >= 80kg uses 5kg
    expect(resolveProgressionStepKg("Leg Press", "lower-compound", [], 100)).toBe(5);
  });

  it("handles weighted bodyweight and uses zero name-regex fallback for unknown offline exercises", () => {
    expect(resolveProgressionStepKg("Pull-Ups", "upper-compound", [], 0)).toBe(0);
    expect(resolveProgressionStepKg("Pull-Ups", "upper-compound", [10, 12.5], 12.5)).toBe(2.5);
    expect(resolveProgressionStepKg("Dips", "upper-compound", [20], 20)).toBe(2.5);

    // Unknown exercise with "Dumbbell" in its name does NOT trigger regex guessing when absent from catalog
    expect(resolveProgressionStepKg("Unbekannte Kurzhantel Presse", "isolation", [], 30)).toBe(2.5);
    // Observed numeric steps still work on unknown exercises
    expect(
      resolveProgressionStepKg("Unbekannte Kurzhantel Presse", "isolation", [20, 22, 24], 24),
    ).toBe(2);
    // Learned overrideMap supplies full metadata for custom exercises
    expect(
      resolveProgressionStepKg("Unbekannte Kurzhantel Presse", "isolation", [], 30, {
        "unbekannte kurzhantel presse": {
          primaryMuscle: "Chest",
          secondaryMuscles: [],
          equipmentType: "dumbbell",
          movementPattern: "compound_push",
          isPairedDumbbell: true,
        },
      }),
    ).toBe(4);
  });

  it("honors explicit active-instance metadata over catalog defaults", () => {
    // Bench Press is barbell in catalog, but explicit dumbbell paired instance overrides it
    expect(
      resolveProgressionStepKg("Bench Press", "upper-compound", [], 32, undefined, {
        equipmentType: "dumbbell",
        movementPattern: "compound_push",
        isPairedDumbbell: true,
      }),
    ).toBe(4);

    // Paired dumbbell catalog seed overridden by explicit single-dumbbell instance (isPairedDumbbell omitted)
    expect(
      resolveProgressionStepKg("Seitheben mit Kurzhanteln", "isolation", [], 20, undefined, {
        equipmentType: "dumbbell",
        movementPattern: "isolation",
      }),
    ).toBe(2);
    expect(
      resolveProgressionStepKg("Seitheben mit Kurzhanteln", "isolation", [], 10, undefined, {
        equipmentType: "dumbbell",
        movementPattern: "isolation",
      }),
    ).toBe(1);

    // classifyExercise prioritizes explicit active-instance movementPattern over catalog fallback
    expect(
      classifyExercise("Custom Uncataloged Press", undefined, {
        movementPattern: "compound_push",
      }),
    ).toBe("upper-compound");
    expect(
      classifyExercise("Custom Uncataloged Squat", undefined, {
        movementPattern: "compound_squat",
      }),
    ).toBe("lower-compound");
  });
});
