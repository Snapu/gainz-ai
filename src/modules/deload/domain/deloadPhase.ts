/**
 * Deload Phase — Type definitions and duration logic.
 */

import type { FatigueTriggerId } from "@/modules/sharedKernel/domain";

/** Target duration of a standard deload week in milliseconds (7 days). */
export const DELOAD_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

/** Minimum elapsed active time before completing early counts as a real washout deload (72h). */
export const DELOAD_MIN_EARLY_COMPLETE_MS = 3 * 24 * 60 * 60 * 1000;

/** Safety-net hard cap on total active deload duration without user confirmation (14 days). */
export const DELOAD_MAX_DURATION_MS = 14 * 24 * 60 * 60 * 1000;

/** Derived Week 1 post-deload re-entry window after completion (7 days). */
export const POST_DELOAD_REENTRY_MS = 7 * 24 * 60 * 60 * 1000;

/** Proactive check-in snooze duration when athlete feels great (7 days). */
export const DELOAD_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * A deload phase record stored in the spreadsheet.
 * All timestamps are ISO 8601 strings for serialization safety.
 */
export interface DeloadPhase {
  startedAt: string;
  endsAt: string;
  fatigueRiskScore: number;
  triggeredBy: FatigueTriggerId[];
  canceledAt?: string;
}

export type DeloadStatus = "active" | "completed" | "canceled" | "none";

export interface DeloadExcludeRange {
  start: Date;
  end: Date;
}

export function getDeloadStatus(phase: DeloadPhase | null, now: Date = new Date()): DeloadStatus {
  if (!phase) return "none";
  if (phase.canceledAt) return "canceled";
  if (now.getTime() >= new Date(phase.endsAt).getTime()) return "completed";
  return "active";
}

export function isDeloadActive(phase: DeloadPhase | null, now: Date = new Date()): boolean {
  return getDeloadStatus(phase, now) === "active";
}

/** Returns the 7-day target end date for an active phase (bounded by hard-cap/actual `endsAt`). */
export function getDeloadTargetEndsAt(phase: DeloadPhase): Date {
  const startMs = new Date(phase.startedAt).getTime();
  const endMs = new Date(phase.endsAt).getTime();
  return new Date(Math.min(startMs + DELOAD_DURATION_MS, endMs));
}

/** True once an active deload has reached its 7-day target and awaits athlete completion. */
export function isDeloadReadyToComplete(
  phase: DeloadPhase | null,
  now: Date = new Date(),
): boolean {
  if (!phase || !isDeloadActive(phase, now)) return false;
  return now.getTime() >= getDeloadTargetEndsAt(phase).getTime();
}

/** 1-indexed current day of an active deload, or null when inactive. */
export function deloadCurrentDay(phase: DeloadPhase | null, now: Date = new Date()): number | null {
  if (!phase || !isDeloadActive(phase, now)) return null;
  const elapsedMs = Math.max(0, now.getTime() - new Date(phase.startedAt).getTime());
  return Math.floor(elapsedMs / (24 * 60 * 60 * 1000)) + 1;
}

export function deloadDaysRemaining(
  phase: DeloadPhase | null,
  now: Date = new Date(),
): number | null {
  if (!phase || getDeloadStatus(phase, now) !== "active") return null;
  const msRemaining = getDeloadTargetEndsAt(phase).getTime() - now.getTime();
  return Math.max(0, Math.ceil(msRemaining / (24 * 60 * 60 * 1000)));
}

export function deloadProgressPercent(
  phase: DeloadPhase | null,
  now: Date = new Date(),
): number | null {
  if (!phase || getDeloadStatus(phase, now) !== "active") return null;
  const start = new Date(phase.startedAt).getTime();
  const targetEnd = getDeloadTargetEndsAt(phase).getTime();
  const span = targetEnd - start;
  if (span <= 0) return 100;
  const elapsed = now.getTime() - start;
  return Math.min(100, Math.max(0, Math.round((elapsed / span) * 100)));
}

export function createDeloadPhase(
  fatigueRiskScore: number,
  triggeredBy: FatigueTriggerId[],
  now: Date = new Date(),
): DeloadPhase {
  const normalizedTriggers: FatigueTriggerId[] = triggeredBy.length > 0 ? triggeredBy : ["manual"];
  return {
    startedAt: now.toISOString(),
    endsAt: new Date(now.getTime() + DELOAD_MAX_DURATION_MS).toISOString(),
    fatigueRiskScore,
    triggeredBy: normalizedTriggers,
  };
}

/** True only while active and elapsed time is at least 72h (minimum physiological washout). */
export function canCompleteDeloadEarly(phase: DeloadPhase | null, now: Date = new Date()): boolean {
  if (!phase || getDeloadStatus(phase, now) !== "active") return false;
  return now.getTime() - new Date(phase.startedAt).getTime() >= DELOAD_MIN_EARLY_COMPLETE_MS;
}

/**
 * Terminates an active deload:
 * - >= 72h elapsed: marks completed by pulling endsAt to `now` (resets active-week streak).
 * - < 72h elapsed: marks canceled by setting canceledAt to `now` (preserves prior streak & excludes from ranges).
 */
export function completeDeloadEarly(phase: DeloadPhase, now: Date = new Date()): DeloadPhase {
  if (canCompleteDeloadEarly(phase, now)) {
    return { ...phase, endsAt: now.toISOString(), canceledAt: undefined };
  }
  return { ...phase, canceledAt: now.toISOString() };
}

function isDeloadPhaseList(
  value: DeloadPhase | readonly DeloadPhase[],
): value is readonly DeloadPhase[] {
  return Array.isArray(value);
}

function toHistoryArray(
  historyOrPhase: DeloadPhase | readonly DeloadPhase[] | null | undefined,
): readonly DeloadPhase[] {
  if (!historyOrPhase) return [];
  return isDeloadPhaseList(historyOrPhase) ? historyOrPhase : [historyOrPhase];
}

/** Returns the chronologically most recent DeloadPhase by `startedAt`, or null if empty. */
export function getLatestDeloadPhase(history: readonly DeloadPhase[]): DeloadPhase | null {
  let latest: DeloadPhase | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const phase of history) {
    const ms = new Date(phase.startedAt).getTime();
    if (Number.isFinite(ms) && ms >= latestMs) {
      latestMs = ms;
      latest = phase;
    }
  }
  return latest;
}

/** Returns the most recent completed (never canceled, never active) DeloadPhase by `endsAt`. */
export function getLastCompletedDeloadPhase(
  historyOrPhase: DeloadPhase | readonly DeloadPhase[] | null | undefined,
  now: Date = new Date(),
): DeloadPhase | null {
  let latest: DeloadPhase | null = null;
  let latestEndMs = Number.NEGATIVE_INFINITY;
  for (const phase of toHistoryArray(historyOrPhase)) {
    if (getDeloadStatus(phase, now) !== "completed") continue;
    const endMs = new Date(phase.endsAt).getTime();
    if (Number.isFinite(endMs) && endMs >= latestEndMs) {
      latestEndMs = endMs;
      latest = phase;
    }
  }
  return latest;
}

/**
 * Returns true during the 7-day Week 1 re-entry window immediately following a completed deload,
 * unless a newer deload is currently active.
 */
export function isInPostDeloadReentry(
  historyOrPhase: DeloadPhase | readonly DeloadPhase[] | null | undefined,
  now: Date = new Date(),
): boolean {
  const history = toHistoryArray(historyOrPhase);
  const latest = getLatestDeloadPhase(history);
  if (isDeloadActive(latest, now)) return false;

  const lastCompleted = getLastCompletedDeloadPhase(history, now);
  if (!lastCompleted) return false;

  const elapsedSinceEndMs = now.getTime() - new Date(lastCompleted.endsAt).getTime();
  return elapsedSinceEndMs >= 0 && elapsedSinceEndMs < POST_DELOAD_REENTRY_MS;
}

/** Whole days elapsed since the last completed deload ended, or null if active or never completed. */
export function getDaysSinceDeloadEnd(
  historyOrPhase: DeloadPhase | readonly DeloadPhase[] | null | undefined,
  now: Date = new Date(),
): number | null {
  const history = toHistoryArray(historyOrPhase);
  const latest = getLatestDeloadPhase(history);
  if (isDeloadActive(latest, now)) return null;

  const lastCompleted = getLastCompletedDeloadPhase(history, now);
  if (!lastCompleted) return null;

  const elapsedMs = now.getTime() - new Date(lastCompleted.endsAt).getTime();
  return elapsedMs >= 0 ? Math.floor(elapsedMs / (24 * 60 * 60 * 1000)) : null;
}

function toValidatedDeloadRange(phase: DeloadPhase): DeloadExcludeRange | null {
  const start = new Date(phase.startedAt);
  const end = new Date(phase.endsAt);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return null;
  if (end.getTime() <= start.getTime()) return null;
  return { start, end };
}

/**
 * Returns the validated date range for an active deload phase, or `null` when
 * no deload is active or timestamps are invalid.
 */
export function getActiveDeloadRange(
  phase: DeloadPhase | null | undefined,
  now: Date = new Date(),
): DeloadExcludeRange | null {
  if (!phase || !isDeloadActive(phase, now)) return null;
  return toValidatedDeloadRange(phase);
}

/**
 * Exposes date ranges for ONLY `active` and `completed` phases (never `canceled`).
 * Closed canceled phases are preserved in history for auditability without masking real fatigue sets.
 */
export function getDeloadExcludeRanges(
  historyOrPhase: DeloadPhase | readonly DeloadPhase[] | null | undefined,
  now: Date = new Date(),
): DeloadExcludeRange[] {
  const ranges: DeloadExcludeRange[] = [];
  for (const phase of toHistoryArray(historyOrPhase)) {
    const status = getDeloadStatus(phase, now);
    if (status !== "active" && status !== "completed") continue;
    const range = toValidatedDeloadRange(phase);
    if (range) ranges.push(range);
  }
  return ranges;
}

/**
 * Exposes windows for closed (`completed` or `canceled`) deload phases using their actual
 * end timestamp (`canceledAt ?? endsAt`) so UI workout resolution ignores in-deload coach plans.
 */
export function getClosedDeloadWindows(
  historyOrPhase: DeloadPhase | readonly DeloadPhase[] | null | undefined,
  now: Date = new Date(),
): DeloadExcludeRange[] {
  const windows: DeloadExcludeRange[] = [];
  for (const phase of toHistoryArray(historyOrPhase)) {
    const status = getDeloadStatus(phase, now);
    if (status !== "completed" && status !== "canceled") continue;
    const start = new Date(phase.startedAt);
    const end = new Date(phase.canceledAt ?? phase.endsAt);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) continue;
    if (end.getTime() < start.getTime()) continue;
    windows.push({ start, end });
  }
  return windows;
}

/** True when a deload is active at `now` and `timestampIso` falls at or after `phase.startedAt`. */
export function isTimestampDuringActiveDeload(
  phase: DeloadPhase | null | undefined,
  timestampIso: string,
  now: Date = new Date(),
): boolean {
  if (!phase || !isDeloadActive(phase, now)) return false;
  const ts = Date.parse(timestampIso);
  const startMs = Date.parse(phase.startedAt);
  return Number.isFinite(ts) && Number.isFinite(startMs) && ts >= startMs;
}

export type DeloadTimestampStaleReason = "before_deload" | "ended_deload";

/**
 * True when no deload is currently active and `timestampIso` fell inside a past
 * active/completed/closed deload phase window.
 */
export function isTimestampInEndedDeload(
  history: readonly DeloadPhase[],
  timestampIso: string,
  now: Date = new Date(),
): boolean {
  const latest = getLatestDeloadPhase(history);
  if (isDeloadActive(latest, now)) return false;

  const ms = Date.parse(timestampIso);
  if (!Number.isFinite(ms)) return false;

  const windows = getClosedDeloadWindows(history, now);
  return windows.some((w) => ms >= w.start.getTime() && ms <= w.end.getTime());
}

/**
 * Resolves whether a timestamp is stale relative to the current deload lifecycle phase
 * (`before_deload` during an active deload, or `ended_deload` after a closed deload).
 */
export function resolveDeloadTimestampStaleReason(
  history: readonly DeloadPhase[],
  timestampIso: string,
  now: Date = new Date(),
): DeloadTimestampStaleReason | null {
  const latest = getLatestDeloadPhase(history);
  if (isDeloadActive(latest, now)) {
    return isTimestampDuringActiveDeload(latest, timestampIso, now) ? null : "before_deload";
  }
  return isTimestampInEndedDeload(history, timestampIso, now) ? "ended_deload" : null;
}

/**
 * Canonical inclusive `[start, end]` range membership check for deload phase windows.
 */
export function isDateInDeloadRanges(
  date: Date,
  ranges: readonly DeloadExcludeRange[] | undefined,
): boolean {
  if (!ranges || ranges.length === 0) return false;
  const ms = date.getTime();
  if (!Number.isFinite(ms)) return false;
  return ranges.some((range) => ms >= range.start.getTime() && ms <= range.end.getTime());
}

/**
 * Filters exercise logs to those belonging to the current deload lifecycle phase:
 * - Active deload (`activeRange != null`): keeps only explicit `isDeload === true` logs inside `activeRange`.
 * - Inactive deload: excludes explicit `isDeload === true` logs.
 */
export function filterLogsForDeloadPhase<T extends { loggedAt: Date; isDeload?: boolean }>(
  logs: readonly T[],
  activeRange: DeloadExcludeRange | null | undefined,
): T[] {
  if (activeRange) {
    const activeWindow = [activeRange];
    return logs.filter(
      (log) => log.isDeload === true && isDateInDeloadRanges(log.loggedAt, activeWindow),
    );
  }
  return logs.filter((log) => !log.isDeload);
}

/** Returns the active deload range matching `nowMs` when a deload is active, otherwise undefined. */
export function resolveActiveExcludeRange(
  excludeRanges: readonly DeloadExcludeRange[] | undefined,
  nowMs: number,
  deloadActive: boolean,
): DeloadExcludeRange | undefined {
  if (!deloadActive || !excludeRanges) return undefined;
  const nowDate = new Date(nowMs);
  return excludeRanges.find((r) => isDateInDeloadRanges(nowDate, [r]));
}

/** Clamps a session start boundary to avoid counting pre-deload or ended-deload logs across transitions. */
export function clampSessionBoundaryToDeloadPhase(
  baseBoundaryMs: number,
  activeRange: DeloadExcludeRange | null | undefined,
  excludeRanges: readonly DeloadExcludeRange[] | undefined,
  nowMs: number,
): number {
  if (activeRange) {
    return Math.max(baseBoundaryMs, activeRange.start.getTime());
  }
  if (!excludeRanges || excludeRanges.length === 0) return baseBoundaryMs;

  let clamped = baseBoundaryMs;
  for (const range of excludeRanges) {
    const endMs = range.end.getTime();
    if (endMs <= nowMs) {
      clamped = Math.max(clamped, endMs);
    }
  }
  return clamped;
}
