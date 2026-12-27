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
  isDeloadActive,
  isDeloadReadyToComplete,
  isInPostDeloadReentry,
  isTimestampDuringActiveDeload,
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
