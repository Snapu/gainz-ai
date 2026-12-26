import { describe, expect, it } from "vitest";
import { completeDeloadEarly, createDeloadPhase, type DeloadPhase } from "./deloadPhase";
import {
  resolveDeloadPhaseContext,
  resolveDeloadPhaseContextFromRanges,
} from "./deloadPhaseContext";

describe("resolveDeloadPhaseContext", () => {
  it("resolves normal non-deload state with defaultRpe 8.5", () => {
    const now = new Date("2026-06-10T12:00:00.000Z");
    const ctx = resolveDeloadPhaseContext([], now);

    expect(ctx.status).toBe("none");
    expect(ctx.isActive).toBe(false);
    expect(ctx.activeRange).toBeNull();
    expect(ctx.excludeRanges).toEqual([]);
    expect(ctx.isInPostDeloadReentry).toBe(false);
    expect(ctx.defaultRpe).toBe(8.5);
    expect(ctx.getTimestampStaleReason("2026-06-10T09:00:00.000Z")).toBeNull();
  });

  it("resolves active deload context with RPE 6.5, explicit isDeload scoping, and pre-deload staleness", () => {
    const start = new Date("2026-06-10T12:00:00.000Z");
    const phase = createDeloadPhase(4, ["sustainedHighRpe"], start);
    const now = new Date("2026-06-10T12:20:00.000Z");
    const ctx = resolveDeloadPhaseContext([phase], now);

    const preLog = { loggedAt: new Date("2026-06-10T09:00:00.000Z"), isDeload: false, id: "pre" };
    const inDeloadLog = {
      loggedAt: new Date("2026-06-10T12:10:00.000Z"),
      isDeload: true,
      id: "in",
    };

    expect(ctx.status).toBe("active");
    expect(ctx.isActive).toBe(true);
    expect(ctx.defaultRpe).toBe(6.5);
    expect(ctx.filterPhaseLogs([preLog, inDeloadLog])).toEqual([inDeloadLog]);
    expect(ctx.getTimestampStaleReason("2026-06-10T09:00:00.000Z")).toBe("before_deload");
    expect(ctx.getTimestampStaleReason("2026-06-10T12:05:00.000Z")).toBeNull();
    expect(ctx.isTimestampInActiveDeload("2026-06-10T12:05:00.000Z")).toBe(true);
    expect(ctx.clampSessionBoundary(new Date("2026-06-10T00:00:00.000Z").getTime())).toBe(
      start.getTime(),
    );
  });

  it("resolves canceled (<72h) deload: explicit isDeload logs stay excluded from normal phase while unlabeled logs stay normal", () => {
    const start = new Date("2026-06-10T09:00:00.000Z");
    const phase = createDeloadPhase(4, ["manual"], start);
    const canceledAt = new Date("2026-06-10T10:00:00.000Z");
    const canceledPhase: DeloadPhase = completeDeloadEarly(phase, canceledAt);
    const now = new Date("2026-06-10T10:15:00.000Z");

    const ctx = resolveDeloadPhaseContext([canceledPhase], now);
    const explicitDeloadLog = {
      loggedAt: new Date("2026-06-10T09:30:00.000Z"),
      isDeload: true,
      id: "c-explicit",
    };
    const normalLog = { loggedAt: new Date("2026-06-10T10:10:00.000Z"), id: "c-normal" };

    expect(ctx.status).toBe("canceled");
    expect(ctx.isActive).toBe(false);
    expect(ctx.excludeRanges).toEqual([]);
    expect(ctx.defaultRpe).toBe(8.5);
    expect(ctx.filterPhaseLogs([explicitDeloadLog, normalLog])).toEqual([normalLog]);
    expect(ctx.getTimestampStaleReason("2026-06-10T09:15:00.000Z")).toBe("ended_deload");
  });

  it("resolves completed (>=72h) deload with Coach-only PostDeloadReentry (client defaultRpe 8.5) and clamps boundary to endsAt", () => {
    const start = new Date("2026-06-05T09:00:00.000Z");
    const phase = createDeloadPhase(4, ["sustainedHighRpe"], start);
    const completedAt = new Date("2026-06-10T10:00:00.000Z");
    const completedPhase: DeloadPhase = completeDeloadEarly(phase, completedAt);
    const now = new Date("2026-06-10T10:15:00.000Z");

    const ctx = resolveDeloadPhaseContext([completedPhase], now);
    const deloadLog = {
      loggedAt: new Date("2026-06-10T09:30:00.000Z"),
      isDeload: true,
      id: "d",
    };
    const reentryLog = {
      loggedAt: new Date("2026-06-10T10:10:00.000Z"),
      isDeload: false,
      id: "r",
    };

    expect(ctx.status).toBe("completed");
    expect(ctx.isActive).toBe(false);
    expect(ctx.isInPostDeloadReentry).toBe(true);
    expect(ctx.defaultRpe).toBe(8.5);
    expect(ctx.filterPhaseLogs([deloadLog, reentryLog])).toEqual([reentryLog]);
    expect(ctx.getTimestampStaleReason("2026-06-10T09:15:00.000Z")).toBe("ended_deload");
    expect(ctx.clampSessionBoundary(new Date("2026-06-10T00:00:00.000Z").getTime())).toBe(
      completedAt.getTime(),
    );
  });

  it("supports range-only fallback adapter for DTO callers without raw DeloadPhase history", () => {
    const start = new Date("2026-06-10T12:00:00.000Z");
    const end = new Date("2026-06-24T12:00:00.000Z");
    const now = new Date("2026-06-10T12:30:00.000Z");
    const ctx = resolveDeloadPhaseContextFromRanges("active", [{ start, end }], now);

    expect(ctx.isActive).toBe(true);
    expect(ctx.activeRange).toEqual({ start, end });
    expect(ctx.defaultRpe).toBe(6.5);
    expect(ctx.clampSessionBoundary(new Date("2026-06-10T00:00:00.000Z").getTime())).toBe(
      start.getTime(),
    );
  });
});
