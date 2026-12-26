import {
  canCompleteDeloadEarly,
  clampSessionBoundaryToDeloadPhase,
  type DeloadExcludeRange,
  type DeloadPhase,
  type DeloadStatus,
  type DeloadTimestampStaleReason,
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
  isDateInDeloadRanges,
  isDeloadActive,
  isDeloadReadyToComplete,
  isInPostDeloadReentry,
  isTimestampDuringActiveDeload,
  resolveActiveExcludeRange,
  resolveDeloadTimestampStaleReason,
} from "./deloadPhase";

export interface DeloadPhaseContext {
  readonly now: Date;
  readonly status: DeloadStatus;
  readonly isActive: boolean;
  readonly latestPhase: DeloadPhase | null;
  readonly activePhase: DeloadPhase | null;
  readonly lastCompletedPhase: DeloadPhase | null;
  readonly activeRange: DeloadExcludeRange | null;
  readonly excludeRanges: readonly DeloadExcludeRange[];
  /** Active, completed, and canceled deload windows for excluding deload Coach cards from adherence baselines. */
  readonly allDeloadWindows: readonly DeloadExcludeRange[];
  readonly isInPostDeloadReentry: boolean;
  readonly daysSinceDeloadEnd: number | null;
  readonly currentDay: number | null;
  readonly daysRemaining: number | null;
  readonly progressPercent: number | null;
  readonly targetEndsAt: string | null;
  readonly isReadyToComplete: boolean;
  readonly canCompleteEarly: boolean;
  /** Default client RPE for the current mode (6.5 active deload, 8.5 normal). */
  readonly defaultRpe: number;
  filterPhaseLogs<T extends { loggedAt: Date; isDeload?: boolean }>(logs: readonly T[]): T[];
  isTimestampInActiveDeload(timestampIso: string): boolean;
  getTimestampStaleReason(timestampIso: string): DeloadTimestampStaleReason | null;
  clampSessionBoundary(baseBoundaryMs: number): number;
}

/**
 * Resolves the single authoritative point-in-time `DeloadPhaseContext` from append-only
 * deload history so every surface shares identical phase boundaries and staleness rules.
 */
export function resolveDeloadPhaseContext(
  history: readonly DeloadPhase[],
  now: Date = new Date(),
): DeloadPhaseContext {
  const latestPhase = getLatestDeloadPhase(history);
  const status = getDeloadStatus(latestPhase, now);
  const active = isDeloadActive(latestPhase, now);
  const activePhase = active ? latestPhase : null;
  const lastCompletedPhase = getLastCompletedDeloadPhase(history, now);
  const activeRange = getActiveDeloadRange(latestPhase, now);
  const excludeRanges = getDeloadExcludeRanges(history, now);
  const allDeloadWindows: DeloadExcludeRange[] = [
    ...getClosedDeloadWindows(history, now),
    ...(activeRange ? [activeRange] : []),
  ];
  const reentry = isInPostDeloadReentry(history, now);
  const nowMs = now.getTime();

  return {
    now,
    status,
    isActive: active,
    latestPhase,
    activePhase,
    lastCompletedPhase,
    activeRange,
    excludeRanges,
    allDeloadWindows,
    isInPostDeloadReentry: reentry,
    daysSinceDeloadEnd: getDaysSinceDeloadEnd(history, now),
    currentDay: deloadCurrentDay(latestPhase, now),
    daysRemaining: deloadDaysRemaining(latestPhase, now),
    progressPercent: deloadProgressPercent(latestPhase, now),
    targetEndsAt: latestPhase ? getDeloadTargetEndsAt(latestPhase).toISOString() : null,
    isReadyToComplete: isDeloadReadyToComplete(latestPhase, now),
    canCompleteEarly: canCompleteDeloadEarly(latestPhase, now),
    defaultRpe: active ? 6.5 : 8.5,
    filterPhaseLogs<T extends { loggedAt: Date; isDeload?: boolean }>(logs: readonly T[]): T[] {
      return filterLogsForDeloadPhase(logs, activeRange);
    },
    isTimestampInActiveDeload(timestampIso: string): boolean {
      return isTimestampDuringActiveDeload(latestPhase, timestampIso, now);
    },
    getTimestampStaleReason(timestampIso: string): DeloadTimestampStaleReason | null {
      return resolveDeloadTimestampStaleReason(history, timestampIso, now);
    },
    clampSessionBoundary(baseBoundaryMs: number): number {
      return clampSessionBoundaryToDeloadPhase(baseBoundaryMs, activeRange, excludeRanges, nowMs);
    },
  };
}

/**
 * Fallback adapter when only summary deload status + exclusion ranges are available
 * (e.g. DTO builders without raw DeloadPhase history).
 */
export function resolveDeloadPhaseContextFromRanges(
  deloadStatus: DeloadStatus,
  excludeRanges: readonly DeloadExcludeRange[] | undefined,
  now: Date = new Date(),
  isInPostDeloadReentryFlag = false,
): DeloadPhaseContext {
  const ranges = excludeRanges ? [...excludeRanges] : [];
  const active = deloadStatus === "active";
  const nowMs = now.getTime();
  const activeRange = resolveActiveExcludeRange(ranges, nowMs, active) ?? null;

  return {
    now,
    status: deloadStatus,
    isActive: active,
    latestPhase: null,
    activePhase: null,
    lastCompletedPhase: null,
    activeRange,
    excludeRanges: ranges,
    allDeloadWindows: ranges,
    isInPostDeloadReentry: !active && isInPostDeloadReentryFlag,
    daysSinceDeloadEnd: null,
    currentDay: null,
    daysRemaining: null,
    progressPercent: null,
    targetEndsAt: activeRange ? activeRange.end.toISOString() : null,
    isReadyToComplete: false,
    canCompleteEarly: false,
    defaultRpe: active ? 6.5 : 8.5,
    filterPhaseLogs<T extends { loggedAt: Date; isDeload?: boolean }>(logs: readonly T[]): T[] {
      return filterLogsForDeloadPhase(logs, activeRange);
    },
    isTimestampInActiveDeload(timestampIso: string): boolean {
      if (!active || !activeRange) return false;
      const ms = Date.parse(timestampIso);
      return Number.isFinite(ms) && ms >= activeRange.start.getTime();
    },
    getTimestampStaleReason(timestampIso: string): DeloadTimestampStaleReason | null {
      const ms = Date.parse(timestampIso);
      if (!Number.isFinite(ms)) return null;
      if (active && activeRange) {
        return ms >= activeRange.start.getTime() ? null : "before_deload";
      }
      return isDateInDeloadRanges(new Date(ms), ranges) ? "ended_deload" : null;
    },
    clampSessionBoundary(baseBoundaryMs: number): number {
      return clampSessionBoundaryToDeloadPhase(baseBoundaryMs, activeRange, ranges, nowMs);
    },
  };
}
