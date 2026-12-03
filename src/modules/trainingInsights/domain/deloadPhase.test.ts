import { describe, expect, it } from "vitest";
import {
  canCompleteDeloadEarly,
  canExtendDeload,
  completeDeloadEarly,
  createDeloadPhase,
  DELOAD_DURATION_MS,
  DELOAD_MAX_DURATION_MS,
  deloadDaysRemaining,
  deloadProgressPercent,
  extendDeloadPhase,
  getClosedDeloadWindows,
  getDaysSinceDeloadEnd,
  getDeloadExcludeRanges,
  getDeloadStatus,
  getLastCompletedDeloadPhase,
  getLatestDeloadPhase,
  isDeloadActive,
  isInPostDeloadReentry,
  isTimestampDuringActiveDeload,
} from "./deloadPhase";

const DAY = 24 * 60 * 60 * 1000;

function makePhase(offsetFromNowMs = 0) {
  const start = new Date(Date.now() + offsetFromNowMs);
  return createDeloadPhase(3, ["tonnageSpike", "performanceDecline"], start);
}

describe("createDeloadPhase", () => {
  it("sets endsAt exactly 7 days after startedAt", () => {
    const now = new Date("2026-01-01T10:00:00Z");
    const phase = createDeloadPhase(3, ["volumeSpike"], now);
    const ms = new Date(phase.endsAt).getTime() - new Date(phase.startedAt).getTime();
    expect(ms).toBe(DELOAD_DURATION_MS);
  });

  it("serialises triggeredBy", () => {
    const phase = createDeloadPhase(5, ["tonnageSpike", "performanceDecline"]);
    expect(phase.triggeredBy).toEqual(["tonnageSpike", "performanceDecline"]);
  });

  it("defaults empty triggeredBy to manual", () => {
    const phase = createDeloadPhase(2, []);
    expect(phase.canceledAt).toBeUndefined();
    expect(phase.triggeredBy).toEqual(["manual"]);
  });
});

describe("lifecycle helpers (early complete, extend, re-entry, excludeRanges)", () => {
  const baseNow = new Date("2026-05-10T12:00:00.000Z");

  it("enforces 72h minimum washout for early completion and cancels earlier exits", () => {
    const phase = createDeloadPhase(4, ["performanceDecline"], baseNow);
    const at48h = new Date(baseNow.getTime() + 48 * 3600_000);
    const at72h = new Date(baseNow.getTime() + 72 * 3600_000);

    expect(canCompleteDeloadEarly(phase, at48h)).toBe(false);
    expect(canCompleteDeloadEarly(phase, at72h)).toBe(true);

    const earlyCancel = completeDeloadEarly(phase, at48h);
    expect(getDeloadStatus(earlyCancel, at48h)).toBe("canceled");
    expect(earlyCancel.canceledAt).toBe(at48h.toISOString());

    const earlyComplete = completeDeloadEarly(phase, at72h);
    expect(getDeloadStatus(earlyComplete, at72h)).toBe("completed");
    expect(earlyComplete.endsAt).toBe(at72h.toISOString());
    expect(earlyComplete.canceledAt).toBeUndefined();
  });

  it("extends active deload by +3 days on any active day up to 14d ceiling", () => {
    const phase = createDeloadPhase(0, ["manual"], baseNow);
    expect(canExtendDeload(phase, baseNow)).toBe(true);

    const ext1 = extendDeloadPhase(phase, baseNow); // 10d
    expect(new Date(ext1.endsAt).getTime() - baseNow.getTime()).toBe(10 * DAY);
    expect(canExtendDeload(ext1, baseNow)).toBe(true);

    const ext2 = extendDeloadPhase(ext1, baseNow); // 13d
    expect(new Date(ext2.endsAt).getTime() - baseNow.getTime()).toBe(13 * DAY);
    expect(canExtendDeload(ext2, baseNow)).toBe(true);

    const ext3 = extendDeloadPhase(ext2, baseNow); // capped at 14d
    expect(new Date(ext3.endsAt).getTime() - baseNow.getTime()).toBe(DELOAD_MAX_DURATION_MS);
    expect(canExtendDeload(ext3, baseNow)).toBe(false);
  });

  it("excludes only active/completed phases and tracks post-deload 7d re-entry window", () => {
    const completed = createDeloadPhase(
      4,
      ["performanceDecline"],
      new Date(baseNow.getTime() - 10 * DAY),
    ); // ended 3d ago
    const canceled = {
      ...createDeloadPhase(2, ["manual"], new Date(baseNow.getTime() - 1 * DAY)),
      canceledAt: baseNow.toISOString(),
    };

    const history = [completed, canceled];
    expect(getLatestDeloadPhase(history)).toEqual(canceled);
    expect(getLastCompletedDeloadPhase(history, baseNow)).toEqual(completed);
    expect(isInPostDeloadReentry(history, baseNow)).toBe(true);
    expect(getDaysSinceDeloadEnd(history, baseNow)).toBe(3);

    const after7d = new Date(new Date(completed.endsAt).getTime() + 7 * DAY);
    expect(isInPostDeloadReentry(history, after7d)).toBe(false);
    expect(getDaysSinceDeloadEnd(history, after7d)).toBe(7);

    const ranges = getDeloadExcludeRanges(history, baseNow);
    expect(ranges).toHaveLength(1);
    expect(ranges[0]?.start.toISOString()).toBe(completed.startedAt);
  });
});

describe("getDeloadStatus", () => {
  it("returns 'none' for null phase", () => {
    expect(getDeloadStatus(null)).toBe("none");
  });

  it("returns 'active' within the 7-day window", () => {
    const phase = makePhase(-DAY); // started 1 day ago
    expect(getDeloadStatus(phase)).toBe("active");
  });

  it("returns 'completed' after endsAt", () => {
    const phase = makePhase(-8 * DAY); // started 8 days ago → already past endsAt
    expect(getDeloadStatus(phase)).toBe("completed");
  });

  it("returns 'canceled' when canceledAt is set", () => {
    const phase = { ...makePhase(-DAY), canceledAt: new Date().toISOString() };
    expect(getDeloadStatus(phase)).toBe("canceled");
  });
});

describe("isDeloadActive", () => {
  it("returns true mid-deload", () => {
    expect(isDeloadActive(makePhase(-3 * DAY))).toBe(true);
  });

  it("returns false after completion", () => {
    expect(isDeloadActive(makePhase(-8 * DAY))).toBe(false);
  });

  it("returns false on cancel", () => {
    const phase = { ...makePhase(-DAY), canceledAt: new Date().toISOString() };
    expect(isDeloadActive(phase)).toBe(false);
  });
});

describe("deloadDaysRemaining", () => {
  it("returns null when not active", () => {
    expect(deloadDaysRemaining(null)).toBeNull();
    expect(deloadDaysRemaining(makePhase(-8 * DAY))).toBeNull();
  });

  it("returns ceiling of remaining ms as days", () => {
    // Started 1 day ago → ~6 days remain
    const result = deloadDaysRemaining(makePhase(-DAY));
    expect(result).toBeGreaterThanOrEqual(5);
    expect(result).toBeLessThanOrEqual(7);
  });

  it("returns 1 on the last day", () => {
    // Started 6.5 days ago → ~0.5 days remain → ceil = 1
    const phase = makePhase(-6.5 * DAY);
    const result = deloadDaysRemaining(phase);
    expect(result).toBe(1);
  });
});

describe("deloadProgressPercent", () => {
  it("returns null when not active", () => {
    expect(deloadProgressPercent(null)).toBeNull();
  });

  it("returns ~14% after 1 day of a 7-day deload", () => {
    const phase = makePhase(-DAY);
    const pct = deloadProgressPercent(phase);
    expect(pct).toBeGreaterThanOrEqual(13);
    expect(pct).toBeLessThanOrEqual(15);
  });

  it("returns 0 on the first second", () => {
    const now = new Date();
    const phase = createDeloadPhase(3, [], now);
    // Pass `now` explicitly so elapsed is 0
    expect(deloadProgressPercent(phase, now)).toBe(0);
  });

  it("clamps to 100 at completion time", () => {
    const phase = makePhase(-8 * DAY); // completed — but we pass the exact endsAt time
    const end = new Date(phase.endsAt);
    // At the endsAt boundary it's still "active" per our logic check, so test at endsAt - 1ms
    const atEnd = new Date(end.getTime() - 1);
    const pct = deloadProgressPercent(phase, atEnd);
    expect(pct).toBeLessThanOrEqual(100);
    expect(pct).toBeGreaterThan(99);
  });
});

describe("getClosedDeloadWindows", () => {
  it("includes completed and canceled phases including same-ms cancel while excluding active phases", () => {
    const now = new Date("2026-06-15T12:00:00Z");
    const completed = {
      startedAt: "2026-06-01T10:00:00Z",
      endsAt: "2026-06-08T10:00:00Z",
      fatigueRiskScore: 4,
      triggeredBy: ["sustainedHighRpe"] satisfies ["sustainedHighRpe"],
    };
    const sameMsCanceled = {
      startedAt: "2026-06-10T10:00:00Z",
      endsAt: "2026-06-17T10:00:00Z",
      canceledAt: "2026-06-10T10:00:00Z",
      fatigueRiskScore: 0,
      triggeredBy: ["manual"] satisfies ["manual"],
    };
    const active = createDeloadPhase(3, ["aboveMrv"], new Date(now.getTime() - DAY));

    const windows = getClosedDeloadWindows([completed, sameMsCanceled, active], now);
    expect(windows).toEqual([
      { start: new Date(completed.startedAt), end: new Date(completed.endsAt) },
      { start: new Date(sameMsCanceled.startedAt), end: new Date(sameMsCanceled.canceledAt) },
    ]);
  });
});

describe("isTimestampDuringActiveDeload", () => {
  it("returns true only when deload is active and timestamp is at or after startedAt", () => {
    const start = new Date("2026-06-01T10:00:00.000Z");
    const activeNow = new Date("2026-06-02T10:00:00.000Z");
    const activePhase = createDeloadPhase(4, ["sustainedHighRpe"], start);
    const canceledPhase = { ...activePhase, canceledAt: activeNow.toISOString() };

    expect(isTimestampDuringActiveDeload(activePhase, "2026-06-01T09:59:59.000Z", activeNow)).toBe(
      false,
    );
    expect(isTimestampDuringActiveDeload(activePhase, "2026-06-01T10:00:00.000Z", activeNow)).toBe(
      true,
    );
    expect(isTimestampDuringActiveDeload(activePhase, "2026-06-02T09:00:00.000Z", activeNow)).toBe(
      true,
    );
    expect(
      isTimestampDuringActiveDeload(canceledPhase, "2026-06-02T09:00:00.000Z", activeNow),
    ).toBe(false);
  });
});
