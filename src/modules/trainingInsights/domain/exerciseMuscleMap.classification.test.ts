import { describe, expect, it } from "vitest";
import {
  classifyExercise,
  getProgressionIncrement,
  inferExerciseEquipment,
  isBilateralDumbbellExercise,
  isDumbbellExercise,
  resolveProgressionStepKg,
} from "./exerciseMuscleMap";

describe("Exercise Classification", () => {
  it("classifies unknown exercises as isolation", () => {
    expect(classifyExercise("Unknown Bicep Curl")).toBe("isolation");
  });

  it("classifies exercises with no secondary muscles as isolation", () => {
    // Bicep Curls only have Biceps
    expect(classifyExercise("Bicep Curls")).toBe("isolation");
    expect(classifyExercise("Calf Raises")).toBe("isolation");
    expect(classifyExercise("Seitheben mit Kurzhanteln")).toBe("isolation");
    expect(classifyExercise("Hammer Curls mit Kurzhanteln")).toBe("isolation");
  });

  it("classifies upper body compounds including Seated Cable Row", () => {
    // Bench Press has Chest (primary) + Triceps/Shoulders
    expect(classifyExercise("Bench Press")).toBe("upper-compound");
    // Pull-Ups have Lats (primary) + Biceps + Upper Back
    expect(classifyExercise("Pull-Ups")).toBe("upper-compound");
    expect(classifyExercise("Seated Cable Row")).toBe("upper-compound");
    expect(classifyExercise("Kabelrudern")).toBe("upper-compound");
  });

  it("classifies lower body compounds", () => {
    // Squat has Quads (primary) + Glutes/Hamstrings
    expect(classifyExercise("Squat")).toBe("lower-compound");
  });

  it("classifies Deadlift as a lower compound", () => {
    expect(classifyExercise("Deadlift")).toBe("lower-compound");
    expect(classifyExercise("Romanian Deadlift")).toBe("lower-compound");
  });

  it("returns correct progression increments", () => {
    expect(getProgressionIncrement("lower-compound")).toBe(5);
    expect(getProgressionIncrement("upper-compound")).toBe(2.5);
    expect(getProgressionIncrement("isolation")).toBe(1.25);
  });

  it("infers equipment type accurately across German and English names", () => {
    expect(inferExerciseEquipment("Seitheben mit Kurzhanteln")).toBe("dumbbell");
    expect(isDumbbellExercise("Hammer Curls mit Kurzhanteln")).toBe(true);
    expect(isDumbbellExercise("Bankdrücken")).toBe(false);
    expect(inferExerciseEquipment("Seated Cable Row")).toBe("cable_machine");
    expect(inferExerciseEquipment("Pull-Ups")).toBe("bodyweight");
    expect(inferExerciseEquipment("Bankdrücken")).toBe("barbell");
  });

  it("resolves progression steps from history first and prevents impossible dumbbell steps", () => {
    // 1kg pin machine observed history
    expect(resolveProgressionStepKg("Seated Cable Row", "upper-compound", [68, 69, 70], 70)).toBe(
      1,
    );
    // 18kg barbell with 2.5kg plate steps
    expect(resolveProgressionStepKg("Bankdrücken", "upper-compound", [75.5, 78], 78)).toBe(2.5);
    // Adjustable dumbbell ignoring corrupt 1.25kg diff (< 2kg pair floor)
    expect(
      resolveProgressionStepKg("Seitheben mit Kurzhanteln", "isolation", [28.75, 30], 30),
    ).toBe(4);
    // Cold start dumbbell fallbacks
    expect(resolveProgressionStepKg("Hammer Curls mit Kurzhanteln", "isolation", [], 20)).toBe(2);
    expect(resolveProgressionStepKg("Hammer Curls mit Kurzhanteln", "isolation", [], 38)).toBe(4);
  });

  it("detects German compound dumbbell names, excludes single-DB lifts from bilateral hints, and handles weighted bodyweight", () => {
    expect(inferExerciseEquipment("Kurzhantelrudern")).toBe("dumbbell");
    expect(isDumbbellExercise("Kurzhantelrudern")).toBe(true);
    expect(isBilateralDumbbellExercise("Kurzhantelrudern")).toBe(false);
    expect(isBilateralDumbbellExercise("Dumbbell Goblet Squat")).toBe(false);
    expect(isBilateralDumbbellExercise("One-Arm Dumbbell Row")).toBe(false);
    expect(isBilateralDumbbellExercise("Seitheben mit Kurzhanteln")).toBe(true);

    expect(resolveProgressionStepKg("Pull-Ups", "upper-compound", [], 0)).toBe(0);
    expect(resolveProgressionStepKg("Pull-Ups", "upper-compound", [10, 12.5], 12.5)).toBe(2.5);
    expect(resolveProgressionStepKg("Dips", "upper-compound", [20], 20)).toBe(2.5);
  });

  it("classifies inherent dumbbell isolation/press names as dumbbells while keeping Cable Lateral Raise as cable_machine", () => {
    for (const name of [
      "Arnold Press",
      "Lateral Raises",
      "Seitheben",
      "Front Raises",
      "Hammer Curl",
      "Hammer Curls",
    ]) {
      expect(inferExerciseEquipment(name)).toBe("dumbbell");
      expect(isBilateralDumbbellExercise(name)).toBe(true);
    }
    expect(inferExerciseEquipment("Cable Lateral Raise")).toBe("cable_machine");
    expect(isBilateralDumbbellExercise("Cable Lateral Raise")).toBe(false);
  });

  it("classifies German compound cable names and English plurals as cable_machine with 1kg pin steps", () => {
    for (const name of ["Kabelrudern", "Sitzendes Kabelrudern", "Kabelseitheben", "Face Pulls"]) {
      expect(inferExerciseEquipment(name)).toBe("cable_machine");
      expect(isBilateralDumbbellExercise(name)).toBe(false);
    }
    expect(resolveProgressionStepKg("Kabelrudern", "upper-compound", [68, 69, 70], 70)).toBe(1);
    expect(resolveProgressionStepKg("Face Pulls", "isolation", [22, 23, 24], 24)).toBe(1);
  });
});
