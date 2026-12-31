import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createExerciseMuscleMapRepository } from "@/modules/platform/infrastructure/exerciseMuscleMapRepository";
import {
  applyAiCleanupResults,
  clearLearnedMap,
  type ExerciseMuscleMapRepository,
  getLearnedMapSize,
  getLearnedMuscleMap,
  learnFromCoachingAdvice,
} from "@/modules/sharedKernel/application";

const repository = createExerciseMuscleMapRepository();

beforeEach(() => {
  clearLearnedMap(repository);
});

afterEach(() => {
  clearLearnedMap(repository);
});

describe("learnFromCoachingAdvice", () => {
  it("does nothing for empty input", () => {
    learnFromCoachingAdvice([], repository);
    expect(getLearnedMapSize(repository)).toBe(0);
  });

  it("learns a valid exercise→muscle mapping", () => {
    learnFromCoachingAdvice(
      [{ exerciseName: "Cable Crossover", primaryMuscle: "Chest" }],
      repository,
    );
    const map = getLearnedMuscleMap(repository);
    expect(map["cable crossover"]?.primaryMuscle).toBe("Chest");
  });

  it("normalizes the key to lowercase", () => {
    learnFromCoachingAdvice(
      [{ exerciseName: "CABLE CROSSOVER", primaryMuscle: "Chest" }],
      repository,
    );
    const map = getLearnedMuscleMap(repository);
    expect(map["cable crossover"]).toBeDefined();
  });

  it("rejects exercises with invalid primaryMuscle", () => {
    learnFromCoachingAdvice(
      [{ exerciseName: "Mystery Move", primaryMuscle: "InvalidMuscle" }],
      repository,
    );
    expect(getLearnedMapSize(repository)).toBe(0);
  });

  it("accepts legacy muscleGroup field as primaryMuscle fallback", () => {
    learnFromCoachingAdvice(
      [{ exerciseName: "Reverse Fly", muscleGroup: "Upper Back" }],
      repository,
    );
    const map = getLearnedMuscleMap(repository);
    expect(map["reverse fly"]?.primaryMuscle).toBe("Upper Back");
  });

  it("skips entries with no exerciseName", () => {
    learnFromCoachingAdvice([{ exerciseName: "", primaryMuscle: "Chest" }], repository);
    expect(getLearnedMapSize(repository)).toBe(0);
  });

  it("skips entries with no primaryMuscle or muscleGroup", () => {
    learnFromCoachingAdvice([{ exerciseName: "Mystery Move" }], repository);
    expect(getLearnedMapSize(repository)).toBe(0);
  });

  it("stores valid secondary muscles", () => {
    learnFromCoachingAdvice(
      [
        {
          exerciseName: "Cable Crossover",
          primaryMuscle: "Chest",
          secondaryMuscles: [{ muscleGroup: "Front Delts", contribution: 0.3 }],
        },
      ],
      repository,
    );
    const entry = getLearnedMuscleMap(repository)["cable crossover"];
    expect(entry?.secondaryMuscles).toHaveLength(1);
    expect(entry?.secondaryMuscles[0]?.muscleGroup).toBe("Front Delts");
  });

  it("silently drops secondary muscles with invalid muscle group", () => {
    learnFromCoachingAdvice(
      [
        {
          exerciseName: "Cable Crossover",
          primaryMuscle: "Chest",
          secondaryMuscles: [{ muscleGroup: "InvalidMuscle" }],
        },
      ],
      repository,
    );
    const entry = getLearnedMuscleMap(repository)["cable crossover"];
    expect(entry?.secondaryMuscles).toHaveLength(0);
  });

  it("clamps secondary contribution to [0, 1]", () => {
    learnFromCoachingAdvice(
      [
        {
          exerciseName: "Cable Crossover",
          primaryMuscle: "Chest",
          secondaryMuscles: [{ muscleGroup: "Front Delts", contribution: 2.5 }],
        },
      ],
      repository,
    );
    const entry = getLearnedMuscleMap(repository)["cable crossover"];
    expect(entry?.secondaryMuscles[0]?.contribution).toBe(1);
  });

  it("does not overwrite exercises already in the default activation map", () => {
    // "Bench Press" is in the default map — AI should not override it
    learnFromCoachingAdvice(
      [{ exerciseName: "Bench Press", primaryMuscle: "Upper Back" }],
      repository,
    );
    const map = getLearnedMuscleMap(repository);
    // Should not appear in learned map (or if it does, not with "Upper Back")
    expect(map["bench press"]?.primaryMuscle).not.toBe("Upper Back");
  });

  it("learns multiple exercises in one call", () => {
    learnFromCoachingAdvice(
      [
        { exerciseName: "Cable Crossover", primaryMuscle: "Chest" },
        { exerciseName: "Reverse Fly", primaryMuscle: "Upper Back" },
      ],
      repository,
    );
    expect(getLearnedMapSize(repository)).toBe(2);
  });
});

describe("applyAiCleanupResults", () => {
  it("does nothing for empty input", () => {
    applyAiCleanupResults([], repository);
    expect(getLearnedMapSize(repository)).toBe(0);
  });

  it("classifies exercise when confidence >= 0.8", () => {
    applyAiCleanupResults(
      [{ exerciseName: "Pec Deck", primaryMuscle: "Chest", confidence: 0.9 }],
      repository,
    );
    expect(getLearnedMuscleMap(repository)["pec deck"]?.primaryMuscle).toBe("Chest");
  });

  it("rejects classification when confidence < 0.8", () => {
    applyAiCleanupResults(
      [{ exerciseName: "Pec Deck", primaryMuscle: "Chest", confidence: 0.7 }],
      repository,
    );
    expect(getLearnedMapSize(repository)).toBe(0);
  });

  it("rejects classification with invalid primaryMuscle", () => {
    applyAiCleanupResults(
      [{ exerciseName: "Pec Deck", primaryMuscle: "FakeMuscle", confidence: 0.95 }],
      repository,
    );
    expect(getLearnedMapSize(repository)).toBe(0);
  });

  it("skips exercises already in the default map", () => {
    applyAiCleanupResults(
      [{ exerciseName: "Bench Press", primaryMuscle: "Upper Back", confidence: 0.99 }],
      repository,
    );
    expect(getLearnedMuscleMap(repository)["bench press"]?.primaryMuscle).not.toBe("Upper Back");
  });

  it("stores secondary muscles when provided", () => {
    applyAiCleanupResults(
      [
        {
          exerciseName: "Pec Deck",
          primaryMuscle: "Chest",
          confidence: 0.9,
          secondaryMuscles: [{ muscleGroup: "Front Delts", contribution: 0.2 }],
        },
      ],
      repository,
    );
    const entry = getLearnedMuscleMap(repository)["pec deck"];
    expect(entry?.secondaryMuscles[0]?.muscleGroup).toBe("Front Delts");
    expect(entry?.secondaryMuscles[0]?.contribution).toBe(0.2);
  });

  it("applies multiple classifications in one call with full ExerciseMetadata and strips invalid paired flags", () => {
    // Use exercises NOT in the default map
    applyAiCleanupResults(
      [
        {
          exerciseName: "Pec Deck",
          primaryMuscle: "Chest",
          equipmentType: "machine",
          movementPattern: "isolation",
          isPairedDumbbell: true,
          confidence: 0.9,
        },
        {
          exerciseName: "Sissy Squat",
          primaryMuscle: "Quads",
          equipmentType: "bodyweight",
          movementPattern: "compound_squat",
          confidence: 0.85,
        },
        {
          exerciseName: "Seated DB Curl Custom",
          primaryMuscle: "Biceps",
          equipmentType: "dumbbell",
          movementPattern: "isolation",
          isPairedDumbbell: true,
          confidence: 0.92,
        },
      ],
      repository,
    );
    expect(getLearnedMapSize(repository)).toBe(3);
    const map = getLearnedMuscleMap(repository);
    expect(map["pec deck"]).toMatchObject({
      primaryMuscle: "Chest",
      equipmentType: "machine",
      movementPattern: "isolation",
    });
    expect(map["pec deck"]?.isPairedDumbbell).toBeUndefined();
    expect(map["seated db curl custom"]).toMatchObject({
      primaryMuscle: "Biceps",
      equipmentType: "dumbbell",
      movementPattern: "isolation",
      isPairedDumbbell: true,
    });
  });

  it("validates stored ExerciseMetadata fields strictly at the ACL boundary on load", () => {
    const rawRepo: ExerciseMuscleMapRepository = {
      load: () => ({
        "corrupt exercise": {
          primaryMuscle: "Chest",
          secondaryMuscles: [{ muscleGroup: "NotAMuscle", contribution: 0.5 }],
          equipmentType: "invalid_station",
          movementPattern: "invalid_pattern",
          isPairedDumbbell: true,
          updatedAt: Date.now(),
        },
      }),
      save: () => {},
      clear: () => {},
    };
    const loaded = getLearnedMuscleMap(rawRepo);
    expect(loaded["corrupt exercise"]).toEqual({
      primaryMuscle: "Chest",
      secondaryMuscles: [],
    });
  });
});
