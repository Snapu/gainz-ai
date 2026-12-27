import { describe, expect, it } from "vitest";
import { isPastTrainingDayCooldown, trainingDayIso, trainingDayStartMs } from "./trainingDay";

describe("TrainingDay", () => {
  describe("trainingDayIso", () => {
    it("maps timestamps at or after 04:00 local time to the current local calendar date", () => {
      expect(trainingDayIso(new Date(2026, 5, 10, 4, 0, 0))).toBe("2026-06-10");
      expect(trainingDayIso(new Date(2026, 5, 10, 14, 30, 0))).toBe("2026-06-10");
      expect(trainingDayIso(new Date(2026, 5, 10, 23, 59, 59))).toBe("2026-06-10");
    });

    it("maps timestamps between 00:00 and 03:59 local time to the previous local calendar date", () => {
      expect(trainingDayIso(new Date(2026, 5, 11, 0, 0, 0))).toBe("2026-06-10");
      expect(trainingDayIso(new Date(2026, 5, 11, 0, 5, 0))).toBe("2026-06-10");
      expect(trainingDayIso(new Date(2026, 5, 11, 3, 59, 59))).toBe("2026-06-10");
    });

    it("handles month and year rollovers cleanly before 04:00 local time", () => {
      expect(trainingDayIso(new Date(2026, 0, 1, 2, 15, 0))).toBe("2025-12-31");
      expect(trainingDayIso(new Date(2026, 2, 1, 3, 50, 0))).toBe("2026-02-28");
    });
  });

  describe("trainingDayStartMs", () => {
    it("returns the local 04:00 boundary timestamp for the given training day", () => {
      expect(trainingDayStartMs("2026-06-10")).toBe(new Date(2026, 5, 10, 4, 0, 0, 0).getTime());
    });
  });

  describe("isPastTrainingDayCooldown", () => {
    it("returns false during the same training day regardless of elapsed hours", () => {
      const completedAt = new Date(2026, 5, 10, 8, 0, 0).toISOString();
      expect(
        isPastTrainingDayCooldown("2026-06-10", completedAt, new Date(2026, 5, 10, 22, 0, 0)),
      ).toBe(false);
    });

    it("keeps a late-night workout anchored across midnight until both 04:00 cutoff and 4h cooldown pass", () => {
      const finishedAt0130 = new Date(2026, 5, 11, 1, 30, 0).toISOString();

      // Same training day (2026-06-10) at 03:50
      expect(
        isPastTrainingDayCooldown("2026-06-10", finishedAt0130, new Date(2026, 5, 11, 3, 50, 0)),
      ).toBe(false);

      // Next training day (2026-06-11) at 04:05, but only 2h35m after completion (< 4h)
      expect(
        isPastTrainingDayCooldown("2026-06-10", finishedAt0130, new Date(2026, 5, 11, 4, 5, 0)),
      ).toBe(false);

      // Next training day at 05:30 (exactly 4h after completion)
      expect(
        isPastTrainingDayCooldown("2026-06-10", finishedAt0130, new Date(2026, 5, 11, 5, 30, 0)),
      ).toBe(true);
    });

    it("returns true immediately at 04:00 next training day when evening completion is already >= 4h old", () => {
      const finishedAt2330 = new Date(2026, 5, 10, 23, 30, 0).toISOString();

      expect(
        isPastTrainingDayCooldown("2026-06-10", finishedAt2330, new Date(2026, 5, 11, 0, 5, 0)),
      ).toBe(false);
      expect(
        isPastTrainingDayCooldown("2026-06-10", finishedAt2330, new Date(2026, 5, 11, 4, 0, 0)),
      ).toBe(true);
    });
  });
});
