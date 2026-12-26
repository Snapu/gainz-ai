import { describe, expect, it } from "vitest";
import {
  calculateMetricUpdates,
  type EmpiricalDiscoveryInput,
  type PhysiologicalMetric,
} from "./metrics";

describe("calculateMetricUpdates", () => {
  it("returns null if trend is stable or plateau", () => {
    const insight: EmpiricalDiscoveryInput = {
      sets: 15,
      landmark: "at_MAV",
      trendStatus: "stable",
    };
    expect(calculateMetricUpdates(insight)).toBeNull();

    const insight2: EmpiricalDiscoveryInput = {
      sets: 15,
      landmark: "at_MAV",
      trendStatus: "plateau",
    };
    expect(calculateMetricUpdates(insight2)).toBeNull();
  });

  describe("Personal MAV Discovery", () => {
    it("discovers personal MAV when improving at MAV", () => {
      const insight: EmpiricalDiscoveryInput = {
        sets: 18,
        landmark: "at_MAV",
        trendStatus: "improving",
      };
      const updates = calculateMetricUpdates(insight);
      expect(updates).toEqual({ personalMAV: 18 });
    });

    it("does not update personal MAV if current sets are lower than existing discovery", () => {
      const insight: EmpiricalDiscoveryInput = {
        sets: 15,
        landmark: "at_MAV",
        trendStatus: "improving",
      };
      const existing: PhysiologicalMetric = {
        muscleGroup: "Chest",
        personalMAV: 18,
        lastUpdated: "2024-01-01",
      };
      const updates = calculateMetricUpdates(insight, existing);
      expect(updates).toBeNull();
    });

    it("updates personal MAV if current sets are higher than existing discovery", () => {
      const insight: EmpiricalDiscoveryInput = {
        sets: 20,
        landmark: "at_MAV",
        trendStatus: "improving",
      };
      const existing: PhysiologicalMetric = {
        muscleGroup: "Chest",
        personalMAV: 18,
        lastUpdated: "2024-01-01",
      };
      const updates = calculateMetricUpdates(insight, existing);
      expect(updates).toEqual({ personalMAV: 20 });
    });

    it("ignores personal MAV discovery at or below population baseline mavHigh and caps extreme spikes", () => {
      const quadsBaseline = { mavLow: 12, mavHigh: 18, mrv: 20 };

      expect(
        calculateMetricUpdates({
          sets: 6,
          landmark: "at_MAV",
          trendStatus: "improving",
          baseline: quadsBaseline,
        }),
      ).toBeNull();

      expect(
        calculateMetricUpdates({
          sets: 18,
          landmark: "at_MAV",
          trendStatus: "improving",
          baseline: quadsBaseline,
        }),
      ).toBeNull();

      expect(
        calculateMetricUpdates({
          sets: 40,
          landmark: "at_MAV",
          trendStatus: "improving",
          baseline: quadsBaseline,
        }),
      ).toEqual({ personalMAV: 23 });
    });

    it("does not discover personal MAV if not at_MAV (e.g. approaching_MRV)", () => {
      const insight: EmpiricalDiscoveryInput = {
        sets: 25,
        landmark: "approaching_MRV",
        trendStatus: "improving",
      };
      const updates = calculateMetricUpdates(insight);
      expect(updates).toBeNull();
    });
  });

  describe("Personal MRV Discovery", () => {
    it("discovers personal MRV when dropping while above_MRV", () => {
      const insight: EmpiricalDiscoveryInput = {
        sets: 25,
        landmark: "above_MRV",
        trendStatus: "dropping",
      };
      const updates = calculateMetricUpdates(insight);
      expect(updates).toEqual({ personalMRV: 25 });
    });

    it("does not discover personal MRV if dropping but not above_MRV", () => {
      const insight: EmpiricalDiscoveryInput = {
        sets: 12,
        landmark: "at_MAV",
        trendStatus: "dropping",
      };
      const updates = calculateMetricUpdates(insight);
      // It is normal to drop in strength for other reasons (fatigue, detraining) below MRV.
      expect(updates).toBeNull();
    });

    it("blends personal MRV smoothly via EMA instead of hard-overwriting and ignores drops below baseline mavLow", () => {
      const chestBaseline = { mavLow: 12, mavHigh: 18, mrv: 22 };

      // Ignore drops below baseline mavLow
      expect(
        calculateMetricUpdates({
          sets: 10,
          landmark: "above_MRV",
          trendStatus: "dropping",
          baseline: chestBaseline,
        }),
      ).toBeNull();

      // Blend against existing personalMRV (0.7 * 26 + 0.3 * 22 = 24.8)
      const existing: PhysiologicalMetric = {
        muscleGroup: "Chest",
        personalMRV: 26,
        lastUpdated: "2024-01-01",
      };
      expect(
        calculateMetricUpdates(
          {
            sets: 22,
            landmark: "above_MRV",
            trendStatus: "dropping",
            baseline: chestBaseline,
          },
          existing,
        ),
      ).toEqual({ personalMRV: 24.8 });

      // Clamp blended MRV against floor max(mavLow + 2, round(mrv * 0.75)) = 17
      const lowExisting: PhysiologicalMetric = {
        muscleGroup: "Chest",
        personalMRV: 17,
        lastUpdated: "2024-01-01",
      };
      expect(
        calculateMetricUpdates(
          {
            sets: 12,
            landmark: "above_MRV",
            trendStatus: "dropping",
            baseline: chestBaseline,
          },
          lowExisting,
        ),
      ).toBeNull();

      // Corrupt existing personalMRV (< baseline.mavLow) does not poison EMA anchor -> anchors on baseline.mrv (22)
      const corruptExisting: PhysiologicalMetric = {
        muscleGroup: "Chest",
        personalMRV: 6,
        lastUpdated: "2024-01-01",
      };
      expect(
        calculateMetricUpdates(
          {
            sets: 19,
            landmark: "above_MRV",
            trendStatus: "dropping",
            baseline: chestBaseline,
          },
          corruptExisting,
        ),
      ).toEqual({ personalMRV: 21.1 });

      // 7-day cooldown prevents watcher / repeat-login EMA collapse
      const now = new Date("2026-07-01T12:00:00Z");
      const recentExisting: PhysiologicalMetric = {
        muscleGroup: "Chest",
        personalMRV: 21.1,
        lastUpdated: new Date(now.getTime() - 2 * 86_400_000).toISOString(),
      };
      expect(
        calculateMetricUpdates(
          {
            sets: 19,
            landmark: "above_MRV",
            trendStatus: "dropping",
            baseline: chestBaseline,
          },
          recentExisting,
          now,
        ),
      ).toBeNull();

      // After 7+ days, EMA updates cleanly once more
      const agedExisting: PhysiologicalMetric = {
        muscleGroup: "Chest",
        personalMRV: 21.1,
        lastUpdated: new Date(now.getTime() - 7 * 86_400_000).toISOString(),
      };
      expect(
        calculateMetricUpdates(
          {
            sets: 19,
            landmark: "above_MRV",
            trendStatus: "dropping",
            baseline: chestBaseline,
          },
          agedExisting,
          now,
        ),
      ).toEqual({ personalMRV: 20.5 });
    });
  });
});
