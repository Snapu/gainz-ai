import { describe, expect, it } from "vitest";
import { computeTargetWeight } from "./e1rm";

describe("computeTargetWeight", () => {
  it("returns 0 if e1rm, reps, or stepKg is <= 0", () => {
    expect(computeTargetWeight(0, 10)).toBe(0);
    expect(computeTargetWeight(-10, 5)).toBe(0);
    expect(computeTargetWeight(100, 0)).toBe(0);
    expect(computeTargetWeight(100, 10, 8.5, 0)).toBe(0);
  });

  it("calculates RIR-adjusted working weight via Zourdos for reps <= 12 (default RPE 8.5)", () => {
    // 100 e1RM, 10 reps @ RPE 8.5 -> Zourdos 0.67 = 67 -> nearest 2.5 is 67.5
    expect(computeTargetWeight(100, 10)).toBe(67.5);

    // 100 e1RM, 5 reps @ RPE 8.5 -> Zourdos 0.80 = 80
    expect(computeTargetWeight(100, 5)).toBe(80);

    // 100 e1RM, 1 rep @ RPE 8.5 -> Zourdos 0.89 = 89 -> nearest 2.5 is 90
    expect(computeTargetWeight(100, 1)).toBe(90);
  });

  it("produces higher weights at RPE 10 (0 RIR) than submaximal RPE 8.5", () => {
    // 100 e1RM, 10 reps @ RPE 10 -> Zourdos 0.75 = 75
    expect(computeTargetWeight(100, 10, 10)).toBe(75);
    expect(computeTargetWeight(100, 10, 8.5)).toBeLessThan(computeTargetWeight(100, 10, 10));
  });

  it("uses effective-rep inverse Mayhew for reps > 12", () => {
    // 100 e1RM, 15 reps @ RPE 8.5 -> effectiveReps = 16.5 -> Mayhew pct ≈ 69.11%
    expect(computeTargetWeight(100, 15, 8.5, 1)).toBe(69);
    expect(computeTargetWeight(100, 15, 8.5, 2.5)).toBe(70);
  });

  it("rounds to custom equipment step increments", () => {
    expect(computeTargetWeight(100, 10, 8.5, 1)).toBe(67);
    expect(computeTargetWeight(100, 10, 8.5, 4)).toBe(68);
  });
});
