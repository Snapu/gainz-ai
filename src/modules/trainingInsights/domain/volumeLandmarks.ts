import {
  computePersonalLandmarkBounds,
  getLocalDayIndex,
  VALID_MUSCLE_GROUPS,
} from "@/modules/sharedKernel/domain";
import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import type { DeloadExcludeRange } from "./deloadPhase";
import type { ExerciseE1RM } from "./e1rm";
import {
  createMuscleActivationResolver,
  getImputableDeloadDays,
  type MuscleActivation,
  type MuscleGroup,
} from "./exerciseMuscleMap";

/** Volume landmarks relative to MEV/MAV/MRV */
export type VolumeLandmark =
  "detraining" | "below_MEV" | "at_MEV" | "at_MAV" | "approaching_MRV" | "above_MRV";

export interface VolumeLandmarks {
  mv: number;
  mev: number;
  mavLow: number;
  mavHigh: number;
  mrv: number;
}

export interface PersonalLandmarkOverride {
  personalMAV?: number;
  personalMRV?: number;
  lastUpdated?: string;
}

export type MuscleActivationResolver = (exerciseName: string) => MuscleActivation | null;

interface WeeklyVolume {
  muscleGroup: MuscleGroup;
  /** EWMA-smoothed effective sets — used for landmark classification. Stable against boundary jitter. */
  sets: number;
  /** EWMA-smoothed direct sets — used for landmark classification. */
  directSets: number;
  /** Raw direct sets accumulated in the current ISO week (Mon 00:00 → targetDate). For display only. */
  isoWeekDirectSets: number;
  /** Raw effective sets accumulated in the current ISO week (Mon 00:00 → targetDate). For display only. */
  isoWeekSets: number;
  frequencyPerWeek: number;
  hoursSinceLastTrained: number | null;
  recoveryHours: number;
  volumeTrend: "up" | "down" | "flat";
}

export interface MuscleGroupInsight {
  /**
   * EWMA-smoothed effective sets over a 7-day trailing window.
   * Used for landmark classification — stable against daily boundary jitter.
   */
  sets: number;
  /**
   * EWMA-smoothed direct sets over a 7-day trailing window.
   * Used for landmark classification.
   */
  directSets: number;
  /**
   * Raw effective sets accumulated since the start of the current ISO week (Monday 00:00).
   * Use this for display so the athlete sees "sets this week" matching their mental model.
   */
  isoWeekSets: number;
  /**
   * Raw direct sets accumulated since the start of the current ISO week.
   * Use this for display.
   */
  isoWeekDirectSets: number;
  landmark: VolumeLandmark;
  /** Resolved effective volume landmarks (with personal MAV/MRV overrides applied). */
  resolvedLandmarks: VolumeLandmarks;
  /** True when empirical e1RM trend overrode the static volume landmark zone. */
  isTrendOverridden: boolean;
  frequencyPerWeek: number;
  hoursSinceLastTrained: number | null;
  recoveryHours: number;
  recoveryReady: boolean;
  trendStatus?: "improving" | "plateau" | "dropping" | "stable";
  volumeTrend: "up" | "down" | "flat";
}

/**
 * Weekly hypertrophy volume landmarks by muscle group.
 *
 * Research basis:
 * - Practical volume landmarks (MEV/MAV/MRV) framework from Israetel et al.
 *   ("Volume Landmarks for Muscle Growth", RP, 2017-2019 practical synthesis).
 * - Meta-analyses consistently show a dose-response relationship between weekly
 *   set volume and hypertrophy up to relatively high set counts before plateauing
 *   (Schoenfeld et al., 2017; Baz-Valle et al., 2022).
 *
 * Implementation note:
 * - These thresholds are calibrated to this app's "effective sets" model
 *   (direct sets + weighted secondary contributions), not strict direct-only sets.
 */
export const VOLUME_LANDMARKS: Record<MuscleGroup, VolumeLandmarks> = {
  Chest: { mv: 4, mev: 8, mavLow: 12, mavHigh: 18, mrv: 22 },
  Lats: { mv: 4, mev: 8, mavLow: 14, mavHigh: 20, mrv: 25 },
  "Upper Back": { mv: 4, mev: 8, mavLow: 14, mavHigh: 20, mrv: 25 },
  Quads: { mv: 3, mev: 6, mavLow: 12, mavHigh: 18, mrv: 20 },
  Hamstrings: { mv: 3, mev: 6, mavLow: 10, mavHigh: 16, mrv: 20 },
  "Front Delts": { mv: 2, mev: 4, mavLow: 8, mavHigh: 16, mrv: 20 },
  "Side Delts": { mv: 4, mev: 8, mavLow: 16, mavHigh: 22, mrv: 26 },
  Biceps: { mv: 2, mev: 4, mavLow: 8, mavHigh: 18, mrv: 24 },
  Triceps: { mv: 2, mev: 4, mavLow: 8, mavHigh: 16, mrv: 20 },
  Abs: { mv: 2, mev: 2, mavLow: 8, mavHigh: 16, mrv: 22 },
  Calves: { mv: 3, mev: 6, mavLow: 10, mavHigh: 18, mrv: 22 },
  Glutes: { mv: 3, mev: 6, mavLow: 8, mavHigh: 16, mrv: 20 },
};

/**
 * Minimum recovery window (hours) before hard re-stimulation.
 *
 * Research basis:
 * - Muscle protein synthesis and performance recovery generally normalize within
 *   ~24-72h depending on muscle size, damage, and training status
 *   (Damas et al., 2016; Schoenfeld et al., 2019 frequency review).
 *
 * Practical rule:
 * - Larger/high-fatigue groups are assigned 72h, smaller groups 24-48h.
 */
export const RECOVERY_HOURS: Record<MuscleGroup, number> = {
  Chest: 48,
  Lats: 72,
  "Upper Back": 72,
  Quads: 72,
  Hamstrings: 72,
  "Front Delts": 48,
  "Side Delts": 24,
  Biceps: 48,
  Triceps: 48,
  Abs: 24,
  Calves: 24,
  Glutes: 72,
};

const MS_PER_DAY = 86_400_000;
const PERSONAL_STALENESS_DECAY_START_DAYS = 90;
const PERSONAL_STALENESS_EXPIRE_DAYS = 180;

function parsePositiveFinite(value?: number): number | undefined {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;
}

function resolveFreshnessWeight(lastUpdated?: string, referenceDate?: Date): number {
  if (!lastUpdated || !referenceDate) return 1;
  const refMs = referenceDate.getTime();
  const updatedMs = Date.parse(lastUpdated);
  if (!Number.isFinite(refMs) || !Number.isFinite(updatedMs)) return 1;
  const ageDays = (refMs - updatedMs) / MS_PER_DAY;
  if (ageDays < 0) return 0;
  if (ageDays <= PERSONAL_STALENESS_DECAY_START_DAYS) return 1;
  if (ageDays >= PERSONAL_STALENESS_EXPIRE_DAYS) return 0;
  return (
    (PERSONAL_STALENESS_EXPIRE_DAYS - ageDays) /
    (PERSONAL_STALENESS_EXPIRE_DAYS - PERSONAL_STALENESS_DECAY_START_DAYS)
  );
}

/**
 * Resolves effective volume landmarks for a muscle group, applying empirically
 * discovered personal MAV/MRV overrides with physiological guardrails:
 * - Asymmetry: `personalMAV` only expands `mavHigh` above population baseline
 *   (improving at low volume never collapses the optimal corridor).
 * - Clamping: overrides stay within `-25%` (MRV floor >= `mavLow + 2`) to `+30%`
 *   of population defaults, while corrupt `personalMRV < base.mavLow` is ignored.
 * - Staleness: when `lastUpdated` and `referenceDate` are given, overrides decay
 *   linearly back to population baseline between 90 and 180 days (future dates ignored).
 */
export function resolveVolumeLandmarks(
  muscleGroup: MuscleGroup,
  override?: PersonalLandmarkOverride,
  referenceDate?: Date,
): VolumeLandmarks {
  const base = VOLUME_LANDMARKS[muscleGroup];
  if (!override) return base;

  const freshness = resolveFreshnessWeight(override.lastUpdated, referenceDate);
  if (freshness <= 0) return base;

  const rawPersonalMRV = parsePositiveFinite(override.personalMRV);
  const rawPersonalMAV = parsePositiveFinite(override.personalMAV);
  if (rawPersonalMRV === undefined && rawPersonalMAV === undefined) return base;

  const bounds = computePersonalLandmarkBounds(base);

  // Asymmetry: personalMAV only expands upward beyond population mavHigh.
  const targetMavHigh =
    rawPersonalMAV !== undefined && rawPersonalMAV > base.mavHigh
      ? Math.min(rawPersonalMAV, bounds.mavHighCap)
      : base.mavHigh;

  // Reject corruptly low personalMRV below base.mavLow; clamp valid values into corridor.
  // When personalMAV expands close to or past base.mrv, lift targetMrv to preserve the 2-set gap monotonically.
  const targetMrv =
    rawPersonalMRV !== undefined && rawPersonalMRV >= base.mavLow
      ? Math.min(Math.max(rawPersonalMRV, bounds.mrvFloor), bounds.mrvCap)
      : targetMavHigh + bounds.minMavMrvGap > base.mrv
        ? Math.min(targetMavHigh + bounds.minMavMrvGap, bounds.mrvCap)
        : base.mrv;

  const mrv = Math.round((base.mrv + (targetMrv - base.mrv) * freshness) * 10) / 10;
  const blendedMavHigh = base.mavHigh + (targetMavHigh - base.mavHigh) * freshness;
  const maxAllowedMavHigh = Math.max(base.mavLow, mrv - bounds.minMavMrvGap);
  const mavHigh = Math.round(Math.min(blendedMavHigh, maxAllowedMavHigh) * 10) / 10;
  const mavLow = Math.min(base.mavLow, mavHigh);

  return { mv: base.mv, mev: base.mev, mavLow, mavHigh, mrv };
}

/**
 * Classifies weekly set count strictly against resolved static volume landmarks
 * (without empirical e1RM trend overrides).
 */
export function classifyStaticLandmark(sets: number, landmarks: VolumeLandmarks): VolumeLandmark {
  if (sets <= 0 || sets < landmarks.mv) return "detraining";
  if (sets >= landmarks.mrv) return "above_MRV";
  if (sets >= landmarks.mavHigh) return "approaching_MRV";
  if (sets >= landmarks.mavLow) return "at_MAV";
  if (sets >= landmarks.mev) return "at_MEV";
  return "below_MEV";
}

function classifyLandmarkWithResolved(
  sets: number,
  landmarks: VolumeLandmarks,
  trendStatus?: "improving" | "plateau" | "dropping" | "stable",
): VolumeLandmark {
  const { mv, mev, mavLow, mavHigh } = landmarks;

  // Absolute floor: If you are doing basically zero volume (below maintenance), you are detraining,
  // regardless of what a lagging 1RM trend says.
  if (sets <= 0 || sets < mv) {
    return "detraining";
  }

  if (trendStatus === "improving") {
    if (sets < mev) return "at_MEV";
    return "at_MAV";
  }

  if (trendStatus === "dropping") {
    if (sets < mavLow) return "below_MEV"; // Detraining or severe cut
    if (sets >= mavHigh) return "above_MRV"; // High volume + sustained drop => exceeding MRV
    return "at_MAV"; // Single/moderate fatigue signal without high chronic volume
  }

  if (trendStatus === "plateau") {
    if (sets < mavLow) return "below_MEV"; // Needs more stimulus to progress
    if (sets >= mavHigh) return "approaching_MRV"; // Nudge toward deload/resensitization
    return "at_MAV"; // Adapted, but holding steady
  }

  return classifyStaticLandmark(sets, landmarks);
}

/**
 * Classifies weekly set volume into a Volume Landmark tier.
 *
 * Implements the Empirical Override Model:
 * Static tables (Israetel) have low individual predictive validity (Baz-Valle et al., 2022).
 * If empirical performance trend data is available, it completely overrides the static table:
 * - Improving: The athlete is adapting, therefore they are at MAV regardless of set count.
 * - Dropping: The athlete is failing to recover. If volume is high, they are >MRV. If low, they are <MEV.
 */
export function classifyLandmark(
  sets: number,
  muscleGroup: MuscleGroup,
  trendStatus?: "improving" | "plateau" | "dropping" | "stable",
  personalOverride?: PersonalLandmarkOverride,
  referenceDate?: Date,
): VolumeLandmark {
  return classifyLandmarkWithResolved(
    sets,
    resolveVolumeLandmarks(muscleGroup, personalOverride, referenceDate),
    trendStatus,
  );
}

/**
 * Returns the Monday 00:00:00.000 (local time) of the ISO week containing `date`.
 *
 * ISO weeks start on Monday (day 1). JavaScript's getDay() returns 0=Sun, 1=Mon…6=Sat.
 * We shift by 1 so that Sunday (0) becomes day 6 and Monday (1) becomes day 0.
 */
export function getIsoWeekStart(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay(); // 0=Sun, 1=Mon, …, 6=Sat
  const daysFromMonday = (day + 6) % 7; // Mon→0, Tue→1, …, Sun→6
  d.setDate(d.getDate() - daysFromMonday);
  d.setHours(0, 0, 0, 0);
  return d;
}

const EWMA_LAMBDA = 0.25;
const EWMA_LOOKBACK_DAYS = 28;

interface DayVolumeBucket {
  muscleVolume: Map<MuscleGroup, number>;
  directMuscleVolume: Map<MuscleGroup, number>;
  muscleLastTrained: Map<MuscleGroup, Date>;
}

interface WindowVolumeBuckets {
  dayBuckets: (DayVolumeBucket | undefined)[];
  isoWeekVolume: Map<MuscleGroup, number>;
  isoWeekDirectVolume: Map<MuscleGroup, number>;
  muscleTrainingDays: Map<MuscleGroup, Set<number>>;
  hasActivity: boolean;
}

function addVolume(map: Map<MuscleGroup, number>, muscleGroup: MuscleGroup, delta: number): void {
  map.set(muscleGroup, (map.get(muscleGroup) ?? 0) + delta);
}

function getOrCreateDayBucket(
  dayBuckets: (DayVolumeBucket | undefined)[],
  index: number,
): DayVolumeBucket {
  let bucket = dayBuckets[index];
  if (!bucket) {
    bucket = {
      muscleVolume: new Map(),
      directMuscleVolume: new Map(),
      muscleLastTrained: new Map(),
    };
    dayBuckets[index] = bucket;
  }
  return bucket;
}

interface LogExposureContext {
  dayBucket: DayVolumeBucket;
  buckets: WindowVolumeBuckets;
  loggedAt: Date;
  logDayIndex: number;
  inIsoWeek: boolean;
  inLast7Days: boolean;
}

function recordMuscleExposure(
  ctx: LogExposureContext,
  muscleGroup: MuscleGroup,
  sets: number,
  isPrimary: boolean,
): void {
  addVolume(ctx.dayBucket.muscleVolume, muscleGroup, sets);
  if (isPrimary) {
    addVolume(ctx.dayBucket.directMuscleVolume, muscleGroup, sets);
  }

  const prevLast = ctx.dayBucket.muscleLastTrained.get(muscleGroup);
  if (!prevLast || ctx.loggedAt > prevLast) {
    ctx.dayBucket.muscleLastTrained.set(muscleGroup, ctx.loggedAt);
  }

  if (ctx.inIsoWeek) {
    addVolume(ctx.buckets.isoWeekVolume, muscleGroup, sets);
    if (isPrimary) {
      addVolume(ctx.buckets.isoWeekDirectVolume, muscleGroup, sets);
    }
  }

  if (ctx.inLast7Days) {
    let days = ctx.buckets.muscleTrainingDays.get(muscleGroup);
    if (!days) {
      days = new Set<number>();
      ctx.buckets.muscleTrainingDays.set(muscleGroup, days);
    }
    days.add(ctx.logDayIndex);
  }
}

/**
 * Single-pass bucketing of logs into local calendar days across the 29-day
 * EWMA lookback window, while simultaneously accumulating ISO-week totals
 * and trailing 7-day training-day frequency.
 */
function bucketWindowVolume(
  logs: ExerciseLog[],
  targetDate: Date,
  resolveActivation: (exerciseName: string) => MuscleActivation | null,
): WindowVolumeBuckets {
  const targetTime = targetDate.getTime();
  const isoWeekStartMs = getIsoWeekStart(targetDate).getTime();
  const sevenDaysAgoMs = targetTime - 7 * MS_PER_DAY;

  const windowStart = new Date(targetDate);
  windowStart.setDate(windowStart.getDate() - EWMA_LOOKBACK_DAYS);
  windowStart.setHours(0, 0, 0, 0);
  const windowStartMs = windowStart.getTime();

  const windowEnd = new Date(targetDate);
  windowEnd.setHours(23, 59, 59, 999);
  const windowEndMs = windowEnd.getTime();

  const minDayIndex = getLocalDayIndex(targetDate) - EWMA_LOOKBACK_DAYS;

  const buckets: WindowVolumeBuckets = {
    dayBuckets: new Array<DayVolumeBucket | undefined>(EWMA_LOOKBACK_DAYS + 1),
    isoWeekVolume: new Map(),
    isoWeekDirectVolume: new Map(),
    muscleTrainingDays: new Map(),
    hasActivity: false,
  };

  for (const log of logs) {
    if (log.synthetic || log.isDeload) continue;
    const logTime = log.loggedAt.getTime();
    if (!(logTime >= windowStartMs && logTime <= windowEndMs)) continue;

    const activation = resolveActivation(log.exerciseName);
    if (!activation) continue;

    const logDayIndex = getLocalDayIndex(log.loggedAt);
    const bucketIndex = logDayIndex - minDayIndex;
    if (bucketIndex < 0 || bucketIndex > EWMA_LOOKBACK_DAYS) continue;

    const dayBucket = getOrCreateDayBucket(buckets.dayBuckets, bucketIndex);
    buckets.hasActivity = true;

    const ctx: LogExposureContext = {
      dayBucket,
      buckets,
      loggedAt: log.loggedAt,
      logDayIndex,
      inIsoWeek: logTime >= isoWeekStartMs && logTime <= targetTime,
      inLast7Days: logTime >= sevenDaysAgoMs && logTime <= targetTime,
    };

    recordMuscleExposure(ctx, activation.primaryMuscle, 1, true);

    /**
     * Indirect work contributes a discounted hypertrophy stimulus.
     * We also count secondary exposure as a "trained day" for frequency so the
     * readiness signal reflects total weekly muscle stress, not only direct isolation work.
     */
    for (const secondary of activation.secondaryMuscles) {
      recordMuscleExposure(ctx, secondary.muscleGroup, secondary.contribution, false);
    }
  }

  return buckets;
}

interface ImputedDailySets {
  sets: number;
  directSets: number;
}

function buildEwmaImputationMap(
  logs: ExerciseLog[],
  targetDate: Date,
  resolveActivation: (exerciseName: string) => MuscleActivation | null,
  excludeRanges?: readonly DeloadExcludeRange[],
  personalMetrics?: Partial<Record<MuscleGroup, PersonalLandmarkOverride>>,
): Map<number, Map<MuscleGroup, ImputedDailySets>> {
  const result = new Map<number, Map<MuscleGroup, ImputedDailySets>>();
  if (!excludeRanges || excludeRanges.length === 0) return result;

  const targetDay = getLocalDayIndex(targetDate);
  const minLookbackDay = targetDay - EWMA_LOOKBACK_DAYS;

  for (const range of excludeRanges) {
    const rangeStartDay = getLocalDayIndex(range.start);
    const rangeEndDay = getLocalDayIndex(range.end);
    if (rangeEndDay < minLookbackDay || rangeStartDay > targetDay) continue;

    const imputableDays = getImputableDeloadDays(logs, range, targetDay, 10).filter(
      (d) => d >= minLookbackDay,
    );
    if (imputableDays.length === 0) continue;

    const preWindowStart = rangeStartDay - 21;
    const preSets = new Map<MuscleGroup, number>();
    const preDirect = new Map<MuscleGroup, number>();

    for (const log of logs) {
      if (log.synthetic || log.isDeload) continue;
      const d = getLocalDayIndex(log.loggedAt);
      if (d < preWindowStart || d >= rangeStartDay) continue;

      const activation = resolveActivation(log.exerciseName);
      if (!activation) continue;

      addVolume(preSets, activation.primaryMuscle, 1);
      addVolume(preDirect, activation.primaryMuscle, 1);
      for (const secondary of activation.secondaryMuscles) {
        addVolume(preSets, secondary.muscleGroup, secondary.contribution);
      }
    }

    const perDayImputed = new Map<MuscleGroup, ImputedDailySets>();
    for (const mg of VALID_MUSCLE_GROUPS) {
      const capPerDay = resolveVolumeLandmarks(mg, personalMetrics?.[mg], targetDate).mavHigh / 7;
      const avgSets = Math.min((preSets.get(mg) ?? 0) / 21, capPerDay);
      const avgDirectSets = Math.min((preDirect.get(mg) ?? 0) / 21, capPerDay);
      if (avgSets > 0 || avgDirectSets > 0) {
        perDayImputed.set(mg, { sets: avgSets, directSets: avgDirectSets });
      }
    }

    if (perDayImputed.size === 0) continue;
    for (const d of imputableDays) {
      result.set(d, perDayImputed);
    }
  }

  return result;
}

function computeWeeklyVolume(
  logs: ExerciseLog[],
  targetDate: Date,
  resolveActivation: (exerciseName: string) => MuscleActivation | null,
  excludeRanges?: readonly DeloadExcludeRange[],
  personalMetrics?: Partial<Record<MuscleGroup, PersonalLandmarkOverride>>,
): WeeklyVolume[] {
  const { dayBuckets, isoWeekVolume, isoWeekDirectVolume, muscleTrainingDays, hasActivity } =
    bucketWindowVolume(logs, targetDate, resolveActivation);
  const ewmaImputation = buildEwmaImputationMap(
    logs,
    targetDate,
    resolveActivation,
    excludeRanges,
    personalMetrics,
  );
  if (!hasActivity && ewmaImputation.size === 0) return [];

  // --- EWMA-smoothed counts (for classification) ---
  // Initialise one EWMA accumulator per muscle group.
  const ewmaSets = new Map<MuscleGroup, number>();
  const ewmaDirectSets = new Map<MuscleGroup, number>();
  const ewmaSets7DaysAgo = new Map<MuscleGroup, number>();

  // Track the session that dictates the recovery target date
  const recoveryDictatingSession = new Map<
    MuscleGroup,
    { date: Date; adaptiveHours: number; targetDate: Date }
  >();

  for (const mg of VALID_MUSCLE_GROUPS) {
    ewmaSets.set(mg, 0);
    ewmaDirectSets.set(mg, 0);
  }

  const minDayIndex = getLocalDayIndex(targetDate) - EWMA_LOOKBACK_DAYS;

  // Walk oldest → newest across the lookback window, one calendar day at a time.
  for (let bucketIndex = 0; bucketIndex <= EWMA_LOOKBACK_DAYS; bucketIndex++) {
    const daysBack = EWMA_LOOKBACK_DAYS - bucketIndex;
    const dayIndex = minDayIndex + bucketIndex;
    const dayBucket = dayBuckets[bucketIndex];
    const dayImputation = ewmaImputation.get(dayIndex);

    // Apply EWMA update for every muscle group.
    for (const mg of VALID_MUSCLE_GROUPS) {
      const realDailySets = dayBucket?.muscleVolume.get(mg) ?? 0;
      const realDailyDirectSets = dayBucket?.directMuscleVolume.get(mg) ?? 0;

      // Adaptive Recovery Calculation uses ONLY real logged exposure, never imputed deload values.
      if (realDailySets > 0) {
        const { mev, mavLow } = VOLUME_LANDMARKS[mg];
        const recoveryScaleRef = mev > 0 ? mev : Math.max(1, mavLow / 2);
        const baseHours = RECOVERY_HOURS[mg];
        const ratio = Math.min(realDailySets / recoveryScaleRef, 1.25);
        const adaptiveHours = baseHours * ratio;

        const sessionDate = dayBucket?.muscleLastTrained.get(mg);
        if (sessionDate) {
          const targetTime = sessionDate.getTime() + adaptiveHours * 3600000;
          const currentDictating = recoveryDictatingSession.get(mg);
          if (!currentDictating || targetTime > currentDictating.targetDate.getTime()) {
            recoveryDictatingSession.set(mg, {
              date: sessionDate,
              adaptiveHours,
              targetDate: new Date(targetTime),
            });
          }
        }
      }

      const imputed = dayImputation?.get(mg);
      const ewmaDailySets = imputed ? imputed.sets : realDailySets;
      const ewmaDailyDirectSets = imputed ? imputed.directSets : realDailyDirectSets;

      ewmaSets.set(mg, EWMA_LAMBDA * ewmaDailySets + (1 - EWMA_LAMBDA) * (ewmaSets.get(mg) ?? 0));
      ewmaDirectSets.set(
        mg,
        EWMA_LAMBDA * ewmaDailyDirectSets + (1 - EWMA_LAMBDA) * (ewmaDirectSets.get(mg) ?? 0),
      );

      if (daysBack === 7) {
        ewmaSets7DaysAgo.set(mg, ewmaSets.get(mg) ?? 0);
      }
    }
  }

  // --- Assemble results ---
  const result: WeeklyVolume[] = [];
  for (const muscleGroup of VALID_MUSCLE_GROUPS) {
    // EWMA calculates a smoothed *daily* value. We multiply by 7 to get the weekly equivalent
    // to compare against the weekly volume landmarks (e.g. MEV = 8 sets/wk).
    const smoothedSets = (ewmaSets.get(muscleGroup) ?? 0) * 7;
    // Only include muscle groups that have been trained at all in the lookback window.
    if (smoothedSets === 0 && !isoWeekVolume.has(muscleGroup)) continue;

    const dictating = recoveryDictatingSession.get(muscleGroup);
    const hoursSince = dictating
      ? (targetDate.getTime() - dictating.date.getTime()) / (1000 * 3600)
      : null;
    const recoveryHours = dictating?.adaptiveHours ?? RECOVERY_HOURS[muscleGroup];
    const trainedDays = muscleTrainingDays.get(muscleGroup)?.size ?? 0;

    const oldSets = (ewmaSets7DaysAgo.get(muscleGroup) ?? 0) * 7;
    let volumeTrend: "up" | "down" | "flat" = "flat";
    if (smoothedSets > oldSets + 1) volumeTrend = "up";
    else if (smoothedSets < oldSets - 1) volumeTrend = "down";

    result.push({
      muscleGroup,
      sets: smoothedSets,
      directSets: (ewmaDirectSets.get(muscleGroup) ?? 0) * 7,
      isoWeekSets: isoWeekVolume.get(muscleGroup) ?? 0,
      isoWeekDirectSets: isoWeekDirectVolume.get(muscleGroup) ?? 0,
      frequencyPerWeek: trainedDays,
      hoursSinceLastTrained: hoursSince,
      recoveryHours,
      volumeTrend,
    });
  }

  return result;
}

/**
 * Computes a 7-day trailing EWMA of per-muscle daily set volume.
 *
 * Why EWMA instead of a raw rolling window:
 * - A hard 7-day boundary causes landmarks to flip when a session ages out of the
 *   window (e.g. "Monday morning" drops last Monday's session, reducing volume 33%).
 * - An EWMA applies exponentially decaying weight to each day, so no single day's
 *   boundary causes a discrete jump.
 *
 * λ = 0.25 maps to a characteristic time of 1/λ = 4 days, with significant weight
 * still carried beyond 7 days — matching the "7-day window" semantic while smoothing
 * day-boundary discontinuities.
 *
 * Implementation:
 * - Walk the last 28 days (4 × EWMA characteristic time), day by day oldest-first.
 * - For each day, compute the total sets stimulated for each muscle group.
 * - Calculate an Adaptive Recovery requirement based on the volume ratio to MEV.
 *   (Supported by EIMD dose-dependence (Schoenfeld, 2010) and MPS time-course (Ahtiainen, 2015)).
 * - Feed into EWMA: ewma = λ × daily_sets + (1 - λ) × ewma
 * - The final EWMA value is the smoothed "weekly equivalent" set count for that muscle.
 */
export function calculateWeeklyVolume(
  logs: ExerciseLog[],
  targetDate: Date,
  overrideMap?: Record<string, MuscleActivation>,
  excludeRanges?: readonly DeloadExcludeRange[],
  personalMetrics?: Partial<Record<MuscleGroup, PersonalLandmarkOverride>>,
): WeeklyVolume[] {
  return computeWeeklyVolume(
    logs,
    targetDate,
    createMuscleActivationResolver(overrideMap),
    excludeRanges,
    personalMetrics,
  );
}

export function isRecovered(hoursSinceLastTrained: number | null, recoveryHours: number): boolean {
  if (hoursSinceLastTrained === null) return true;
  return hoursSinceLastTrained >= recoveryHours;
}

function hasTwoSessionE1rmDrop(trend: readonly number[]): boolean {
  if (trend.length < 3) return false;
  const d2 = trend[trend.length - 1];
  const d1 = trend[trend.length - 2];
  const b2 = trend[trend.length - 3];
  const b1 = trend.length >= 4 ? trend[trend.length - 4] : undefined;
  if (d2 === undefined || d1 === undefined || b2 === undefined) return false;
  const baseline = b1 !== undefined ? (b1 + b2) / 2 : b2;
  return baseline > 0 && d1 <= baseline * 0.96 && d2 <= baseline * 0.96;
}

export function calculateMuscleGroupInsights(
  logs: ExerciseLog[],
  targetDate: Date = new Date(),
  overrideMap?: Record<string, MuscleActivation> | MuscleActivationResolver,
  e1rmData?: Record<string, ExerciseE1RM>,
  personalMetrics?: Partial<Record<MuscleGroup, PersonalLandmarkOverride>>,
  excludeRanges?: readonly DeloadExcludeRange[],
): Partial<Record<MuscleGroup, MuscleGroupInsight>> {
  const resolveActivation =
    typeof overrideMap === "function" ? overrideMap : createMuscleActivationResolver(overrideMap);
  const weeklyVolumes = computeWeeklyVolume(
    logs,
    targetDate,
    resolveActivation,
    excludeRanges,
    personalMetrics,
  );
  if (weeklyVolumes.length === 0) return {};
  const result: Partial<Record<MuscleGroup, MuscleGroupInsight>> = {};

  // Aggregate e1rm trends per muscle group
  const muscleTrends = new Map<
    MuscleGroup,
    { improving: number; dropping: number; plateau: number; stable: number }
  >();
  if (e1rmData) {
    for (const [exerciseName, e1rm] of Object.entries(e1rmData)) {
      const activation = resolveActivation(exerciseName);
      if (!activation) continue;

      // We only consider the primary muscle group for trend aggregation
      const primaryMuscle = activation.primaryMuscle;
      let counts = muscleTrends.get(primaryMuscle);
      if (!counts) {
        counts = { improving: 0, dropping: 0, plateau: 0, stable: 0 };
        muscleTrends.set(primaryMuscle, counts);
      }

      const trend = e1rm.trend;
      const current = trend[trend.length - 1] ?? e1rm.e1rm;
      const previous = trend.length >= 2 ? (trend[trend.length - 2] ?? null) : null;
      const deltaPct =
        previous && previous > 0 ? Math.round(((current - previous) / previous) * 100) : null;

      let status: "plateau" | "improving" | "dropping" | "stable" = "stable";
      if (e1rm.plateau) {
        status = "plateau";
      } else if (hasTwoSessionE1rmDrop(trend)) {
        status = "dropping";
      } else if (deltaPct !== null && deltaPct >= 2) {
        status = "improving";
      }

      counts[status]++;
    }
  }

  for (const volume of weeklyVolumes) {
    let trendStatus: "improving" | "plateau" | "dropping" | "stable" | undefined;

    if (e1rmData) {
      const counts = muscleTrends.get(volume.muscleGroup) ?? {
        improving: 0,
        dropping: 0,
        plateau: 0,
        stable: 0,
      };
      const totalTrained = counts.improving + counts.dropping + counts.plateau + counts.stable;

      if (totalTrained > 0) {
        if (counts.improving > 0) {
          trendStatus = "improving";
        } else if (counts.dropping === totalTrained) {
          trendStatus = "dropping";
        } else if (counts.plateau > 0) {
          trendStatus = "plateau";
        } else {
          trendStatus = "stable";
        }
      }
    }

    // Landmark classification uses the EWMA-smoothed value — stable against jitter.
    const resolvedLandmarks = resolveVolumeLandmarks(
      volume.muscleGroup,
      personalMetrics?.[volume.muscleGroup],
      targetDate,
    );
    const staticLandmark = classifyStaticLandmark(volume.sets, resolvedLandmarks);
    const landmark = classifyLandmarkWithResolved(volume.sets, resolvedLandmarks, trendStatus);
    const recovered = isRecovered(volume.hoursSinceLastTrained, volume.recoveryHours);

    result[volume.muscleGroup] = {
      sets: Math.round(volume.sets * 10) / 10,
      directSets: Math.round(volume.directSets * 10) / 10,
      isoWeekSets: Math.round(volume.isoWeekSets * 10) / 10,
      isoWeekDirectSets: Math.round(volume.isoWeekDirectSets * 10) / 10,
      landmark,
      resolvedLandmarks,
      isTrendOverridden: landmark !== staticLandmark,
      frequencyPerWeek: volume.frequencyPerWeek,
      hoursSinceLastTrained: volume.hoursSinceLastTrained,
      recoveryHours: volume.recoveryHours,
      recoveryReady: recovered,
      trendStatus: landmark === "detraining" ? undefined : trendStatus,
      volumeTrend: volume.volumeTrend,
    };
  }

  return result;
}
