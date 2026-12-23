import { describe, expect, it } from "vitest";
import {
  canCompleteDeloadEarly,
  clampSessionBoundaryToDeloadPhase,
  completeDeloadEarly,
  createDeloadPhase,
  DELOAD_DURATION_MS,
  DELOAD_MAX_DURATION_MS,
  deloadCurrentDay,
  deloadDaysRemaining,
  deloadProgressPercent,
  filterLogsForDeloadPhase,
  getActiveDeloadRange,
  getClosedDeloadWindows,
  getDaysSinceDeloadEnd,
  getDeloadExcludeRanges,
  getDeloadStatus,
  getDeloadTargetEndsAt,
  getLastCompletedDeloadPhase,
  getLatestDeloadPhase,
  isDeloadActive,
  isDeloadReadyToComplete,
  isInPostDeloadReentry,
  isTimestampDuringActiveDeload,
  isTimestampInEndedDeload,
  resolveActiveExcludeRange,
  resolveDeloadTimestampStaleReason,
} from "./deloadPhase";

const DAY = 24 * 60 * 60 * 1000;

function makePhase(offsetFromNowMs = 0) {
  const start = new Date(Date.now() + offsetFromNowMs);
  return createDeloadPhase(3, ["tonnageSpike", "performanceDecline"], start);
}

describe("createDeloadPhase", () => {
  it("sets endsAt to 14-day hard-cap safety net while 7-day target stays derived", () => {
    const now = new Date("2026-01-01T10:00:00Z");
    const phase = createDeloadPhase(3, ["volumeSpike"], now);
    const ms = new Date(phase.endsAt).getTime() - new Date(phase.startedAt).getTime();
    expect(ms).toBe(DELOAD_MAX_DURATION_MS);
    expect(getDeloadTargetEndsAt(phase).getTime() - now.getTime()).toBe(DELOAD_DURATION_MS);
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

describe("lifecycle helpers (early complete, ready-to-complete, re-entry, excludeRanges)", () => {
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

  it("stays active past Day 7 with isDeloadReadyToComplete until confirmed or 14d hard-cap", () => {
    const phase = createDeloadPhase(0, ["manual"], baseNow);
    const day6 = new Date(baseNow.getTime() + 6 * DAY);
    const day8 = new Date(baseNow.getTime() + 8 * DAY);
    const day14 = new Date(baseNow.getTime() + 14 * DAY);

    expect(isDeloadActive(phase, day6)).toBe(true);
    expect(isDeloadReadyToComplete(phase, day6)).toBe(false);
    expect(deloadCurrentDay(phase, day6)).toBe(7);

    expect(isDeloadActive(phase, day8)).toBe(true);
    expect(isDeloadReadyToComplete(phase, day8)).toBe(true);
    expect(deloadCurrentDay(phase, day8)).toBe(9);
    expect(deloadDaysRemaining(phase, day8)).toBe(0);
    expect(deloadProgressPercent(phase, day8)).toBe(100);

    // Athlete confirms completion on Day 8 -> immediately completed
    const confirmed = completeDeloadEarly(phase, day8);
    expect(getDeloadStatus(confirmed, day8)).toBe("completed");
    expect(isDeloadReadyToComplete(confirmed, day8)).toBe(false);

    // Unconfirmed reaches 14d hard-cap safety net
    expect(getDeloadStatus(phase, day14)).toBe("completed");
    expect(isDeloadReadyToComplete(phase, day14)).toBe(false);
  });

  it("excludes only active/completed phases and tracks post-deload 7d re-entry window", () => {
    const start10dAgo = new Date(baseNow.getTime() - 10 * DAY);
    const completed = {
      ...createDeloadPhase(4, ["performanceDecline"], start10dAgo),
      endsAt: new Date(start10dAgo.getTime() + DELOAD_DURATION_MS).toISOString(), // ended 3d ago
    };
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

  it("returns 'active' within the active window before hard-cap endsAt", () => {
    const phase = makePhase(-DAY); // started 1 day ago
    expect(getDeloadStatus(phase)).toBe("active");
  });

  it("returns 'completed' after endsAt", () => {
    const phase = makePhase(-15 * DAY); // started 15 days ago -> past 14d hard cap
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
    expect(isDeloadActive(makePhase(-15 * DAY))).toBe(false);
  });

  it("returns false on cancel", () => {
    const phase = { ...makePhase(-DAY), canceledAt: new Date().toISOString() };
    expect(isDeloadActive(phase)).toBe(false);
  });
});

describe("deloadDaysRemaining", () => {
  it("returns null when not active", () => {
    expect(deloadDaysRemaining(null)).toBeNull();
    expect(deloadDaysRemaining(makePhase(-15 * DAY))).toBeNull();
  });

  it("returns ceiling of remaining ms toward 7-day target", () => {
    // Started 1 day ago -> ~6 days remain until 7-day target
    const result = deloadDaysRemaining(makePhase(-DAY));
    expect(result).toBeGreaterThanOrEqual(5);
    expect(result).toBeLessThanOrEqual(7);
  });

  it("returns 1 on Day 7 before target ends", () => {
    // Started 6.5 days ago -> ~0.5 days remain -> ceil = 1
    const phase = makePhase(-6.5 * DAY);
    const result = deloadDaysRemaining(phase);
    expect(result).toBe(1);
  });
});

describe("deloadProgressPercent", () => {
  it("returns null when not active", () => {
    expect(deloadProgressPercent(null)).toBeNull();
  });

  it("returns ~14% after 1 day of a 7-day target", () => {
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
    const phase = makePhase(-15 * DAY); // completed — test right before 14d hard-cap
    const end = new Date(phase.endsAt);
    const atEnd = new Date(end.getTime() - 1);
    const pct = deloadProgressPercent(phase, atEnd);
    expect(pct).toBe(100);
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

  it("identifies ended/canceled deload timestamps and resolves deload staleness reasons", () => {
    const start = new Date("2026-06-01T10:00:00.000Z");
    const duringActive = new Date("2026-06-02T10:00:00.000Z");
    const afterEnd = new Date("2026-06-06T10:00:00.000Z");
    const activePhase = createDeloadPhase(4, ["manual"], start);
    const completedPhase = {
      ...activePhase,
      endsAt: "2026-06-05T10:00:00.000Z",
    };

    expect(
      resolveDeloadTimestampStaleReason([activePhase], "2026-06-01T09:00:00.000Z", duringActive),
    ).toBe("before_deload");
    expect(
      resolveDeloadTimestampStaleReason([activePhase], "2026-06-01T11:00:00.000Z", duringActive),
    ).toBeNull();
    expect(isTimestampInEndedDeload([activePhase], "2026-06-01T11:00:00.000Z", duringActive)).toBe(
      false,
    );

    expect(isTimestampInEndedDeload([completedPhase], "2026-06-02T10:00:00.000Z", afterEnd)).toBe(
      true,
    );
    expect(
      resolveDeloadTimestampStaleReason([completedPhase], "2026-06-02T10:00:00.000Z", afterEnd),
    ).toBe("ended_deload");
    expect(
      resolveDeloadTimestampStaleReason([completedPhase], "2026-06-01T09:00:00.000Z", afterEnd),
    ).toBeNull();
  });

  it("getActiveDeloadRange returns validated bounds only for valid active phases", () => {
    const start = new Date("2026-06-01T10:00:00.000Z");
    const duringActive = new Date("2026-06-02T10:00:00.000Z");
    const afterEnd = new Date("2026-06-16T10:00:00.000Z");
    const activePhase = createDeloadPhase(4, ["manual"], start);

    const range = getActiveDeloadRange(activePhase, duringActive);
    expect(range).toEqual({
      start,
      end: new Date(activePhase.endsAt),
    });
    expect(getActiveDeloadRange(activePhase, afterEnd)).toBeNull();
    expect(
      getActiveDeloadRange(
        { ...activePhase, canceledAt: duringActive.toISOString() },
        duringActive,
      ),
    ).toBeNull();
    expect(
      getActiveDeloadRange(
        { ...activePhase, startedAt: "invalid-date", endsAt: "2026-06-08T10:00:00.000Z" },
        duringActive,
      ),
    ).toBeNull();
    expect(
      getActiveDeloadRange({ ...activePhase, endsAt: "2026-05-30T10:00:00.000Z" }, duringActive),
    ).toBeNull();
  });

  it("filterLogsForDeloadPhase filters strictly on explicit isDeload flag and activeRange bounds", () => {
    const preLog = { id: "pre", loggedAt: new Date("2026-06-01T08:00:00Z"), isDeload: false };
    const inDeloadLog = { id: "in", loggedAt: new Date("2026-06-01T11:00:00Z"), isDeload: true };
    const activeRange = {
      start: new Date("2026-06-01T10:00:00Z"),
      end: new Date("2026-06-08T10:00:00Z"),
    };

    expect(filterLogsForDeloadPhase([preLog, inDeloadLog], activeRange)).toEqual([inDeloadLog]);
    // Inactive phase excludes explicit isDeload: true logs and preserves normal logs
    expect(filterLogsForDeloadPhase([preLog, inDeloadLog], null)).toEqual([preLog]);
  });

  it("resolveActiveExcludeRange and clampSessionBoundaryToDeloadPhase align session boundaries with deload phases", () => {
    const start = new Date("2026-06-01T10:00:00Z");
    const end = new Date("2026-06-08T10:00:00Z");
    const range = { start, end };
    const startOfDayMs = Date.parse("2026-06-08T00:00:00Z");
    const duringActiveMs = Date.parse("2026-06-01T10:15:00Z");
    const afterEndMs = Date.parse("2026-06-08T10:15:00Z");

    expect(resolveActiveExcludeRange([range], duringActiveMs, true)).toEqual(range);
    expect(resolveActiveExcludeRange([range], duringActiveMs, false)).toBeUndefined();

    // Active deload started after midnight -> clamps midnight up to deload start
    expect(
      clampSessionBoundaryToDeloadPhase(
        Date.parse("2026-06-01T00:00:00Z"),
        range,
        [range],
        duringActiveMs,
      ),
    ).toBe(start.getTime());

    // Ended deload concluded after midnight -> clamps midnight up to deload end
    expect(clampSessionBoundaryToDeloadPhase(startOfDayMs, null, [range], afterEndMs)).toBe(
      end.getTime(),
    );
  });
});
