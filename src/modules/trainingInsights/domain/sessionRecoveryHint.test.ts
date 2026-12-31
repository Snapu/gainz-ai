import { describe, expect, it } from "vitest";
import { resolveSessionRecoveryStatus } from "./sessionRecoveryHint";

describe("resolveSessionRecoveryStatus", () => {
  it("flags only prime movers (>= 25% of resistance sets) and excludes pure cardio", () => {
    const status = resolveSessionRecoveryStatus(
      [
        { exerciseName: "Barbell Row", targetSets: 4, primaryMuscle: "Upper Back" },
        { exerciseName: "Lat Pulldown", targetSets: 4, primaryMuscle: "Lats" },
        { exerciseName: "Push-Up", targetSets: 1, primaryMuscle: "Chest" }, // 1/9 = 11% < 25%
        {
          exerciseName: "Treadmill Run",
          targetSets: 4,
          movementPattern: "cardio",
          loadType: "none",
        },
      ],
      {
        Chest: { recoveryReady: false, landmark: "MAV" },
        "Upper Back": { recoveryReady: true, landmark: "MAV" },
        Lats: { recoveryReady: true, landmark: "MAV" },
      },
    );
    expect(status).toBeNull();
  });

  it("prioritizes above_mrv over recovering across prime movers", () => {
    const status = resolveSessionRecoveryStatus(
      [
        { exerciseName: "Bench Press", targetSets: 4, primaryMuscle: "Chest" },
        { exerciseName: "Overhead Press", targetSets: 4, primaryMuscle: "Front Delts" },
      ],
      {
        Chest: { recoveryReady: false, landmark: "MAV" },
        "Front Delts": { recoveryReady: false, landmark: "above_MRV" },
      },
    );
    expect(status).toEqual({ kind: "above_mrv", muscles: ["Front Delts"] });
  });

  it("falls back to the top primary muscle when no single muscle reaches 25%", () => {
    const status = resolveSessionRecoveryStatus(
      [
        { exerciseName: "Ex1", targetSets: 2, primaryMuscle: "Quads" },
        { exerciseName: "Ex2", targetSets: 1, primaryMuscle: "Hamstrings" },
        { exerciseName: "Ex3", targetSets: 1, primaryMuscle: "Glutes" },
        { exerciseName: "Ex4", targetSets: 1, primaryMuscle: "Calves" },
        { exerciseName: "Ex5", targetSets: 1, primaryMuscle: "Abs" },
        { exerciseName: "Ex6", targetSets: 1, primaryMuscle: "Chest" },
        { exerciseName: "Ex7", targetSets: 1, primaryMuscle: "Back" },
        { exerciseName: "Ex8", targetSets: 1, primaryMuscle: "Biceps" },
      ],
      {
        Quads: { recoveryReady: false, landmark: "MEV" },
      },
    );
    expect(status).toEqual({ kind: "recovering", muscles: ["Quads"] });
  });
});
