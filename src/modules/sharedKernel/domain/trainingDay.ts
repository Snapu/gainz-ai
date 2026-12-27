export const TRAINING_DAY_CUTOFF_HOUR = 4;
export const POST_COMPLETION_COOLDOWN_MS = 4 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Returns the local TrainingDay key (`YYYY-MM-DD`) using a 04:00 local-time boundary:
 * timestamps between 00:00 and 03:59 belong to the preceding local calendar date.
 */
export function trainingDayIso(date: Date): string {
  const dayOffset = date.getHours() < TRAINING_DAY_CUTOFF_HOUR ? -1 : 0;
  const shifted = new Date(date.getFullYear(), date.getMonth(), date.getDate() + dayOffset);
  return `${shifted.getFullYear()}-${pad2(shifted.getMonth() + 1)}-${pad2(shifted.getDate())}`;
}

/**
 * Returns the local 04:00 boundary timestamp (ms) for a `YYYY-MM-DD` TrainingDay key.
 */
export function trainingDayStartMs(trainingDay: string): number {
  const parts = trainingDay.split("-");
  if (parts.length !== 3) return Number.NaN;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return Number.NaN;
  }
  return new Date(year, month - 1, day, TRAINING_DAY_CUTOFF_HOUR, 0, 0, 0).getTime();
}

/**
 * True when `now` is on a strictly later TrainingDay than `completedTrainingDay`
 * AND at least 4 hours have elapsed since `completedAtIso`.
 */
export function isPastTrainingDayCooldown(
  completedTrainingDay: string,
  completedAtIso: string,
  now: Date,
): boolean {
  const completedAtMs = Date.parse(completedAtIso);
  if (!Number.isFinite(completedAtMs)) return false;
  return (
    trainingDayIso(now) > completedTrainingDay &&
    now.getTime() - completedAtMs >= POST_COMPLETION_COOLDOWN_MS
  );
}
