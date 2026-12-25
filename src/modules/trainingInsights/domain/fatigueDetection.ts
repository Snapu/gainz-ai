import type { FitnessLevel } from "@/modules/profile/domain";
import {
  type FatigueTriggerId,
  getLocalDayIndex,
  type MuscleGroup,
} from "@/modules/sharedKernel/domain";
import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import {
  type DeloadExcludeRange,
  type DeloadPhase,
  getLastCompletedDeloadPhase,
} from "./deloadPhase";
import type { ExerciseE1RM } from "./e1rm";
import { computeEwma } from "./ewma";
import {
  clusterLogsIntoSessions,
  createMuscleActivationResolver,
  filterWorkingWeightedLogs,
  getImputableDeloadDays,
  type MuscleActivation,
  normalizeExerciseName,
} from "./exerciseMuscleMap";
import {
  getIsoWeekStart,
  type MuscleGroupInsight,
  type PersonalLandmarkOverride,
  resolveVolumeLandmarks,
} from "./volumeLandmarks";

export { type FatigueTriggerId, isFatigueTriggerId } from "@/modules/sharedKernel/domain";

export interface DeloadCheckIn {
  accumulatedWeeks: number;
  thresholdWeeks: number;
  due: boolean;
  snoozedUntil: string | null;
}

export interface FatigueInsightOptions {
  muscleGroups?: Partial<Record<MuscleGroup, MuscleGroupInsight>>;
  overrideMap?: Record<string, MuscleActivation>;
  personalMetrics?: Partial<Record<MuscleGroup, PersonalLandmarkOverride>>;
  deloadHistory?: readonly DeloadPhase[];
  fitnessLevel?: FitnessLevel;
  snoozedUntil?: string | null;
  isInPostDeloadReentry?: boolean;
}

/** Fatigue accumulation insight for deload decisions. */
export interface FatigueInsight {
  shouldDeload: boolean;
  /** Primary reason (highest-priority trigger) for concise messaging. */
  reason?: string;
  /** True when at least 4 weekly windows are available for robust triggering. */
  hasSufficientHistory: boolean;

  /** AI-oriented explicit load context to avoid positional-index ambiguity. */
  loadWindow: {
    sets: {
      weekMinus3: number;
      weekMinus2: number;
      weekMinus1: number;
      current: number;
      prior3WeekAvg: number;
      ratioVsPriorAvg: number | null;
    };
    tonnage: {
      weekMinus3: number;
      weekMinus2: number;
      weekMinus1: number;
      current: number;
      prior3WeekAvg: number;
      ratioVsPriorAvg: number | null;
    };
  };
  /** Trigger ids active in this evaluation. */
  triggeredBy: FatigueTriggerId[];
  /** Number of exercises with recent meaningful e1RM decline. */
  decliningExercises: number;
  /** Additive fatigue-risk score for thresholding and transparency. */
  riskScore: number;
  /** Proactive mesocycle duration check-in derived from active training weeks. */
  deloadCheckIn: DeloadCheckIn;
}

const VOLUME_SPIKE_MIN_BASELINE = 12;
const VOLUME_SPIKE_MULTIPLIER = 1.25;
const DECLINE_RATIO_MAX = 0.96; // >= 4% drop across 2 consecutive sessions
const MIN_DECLINING_EXERCISES = 2;
const MIN_DECLINING_MUSCLE_GROUPS = 2;
const ACUTE_FATIGUE_RECENCY_DAYS = 14;
const BASELINE_GAP_MAX_DAYS = 21;
const DROP_GAP_MAX_DAYS = 14;
const HIGH_RPE_THRESHOLD = 9.0;
const MIN_HIGH_RPE_DAYS = 2;
const MIN_ABOVE_MRV_GROUPS = 2;
const REP_COLLAPSE_MIN_DROP = 2;
const MS_PER_DAY = 86_400_000;

const TRIGGER_WEIGHTS: Record<FatigueTriggerId, number> = {
  performanceDecline: 3,
  sustainedHighRpe: 2,
  aboveMrv: 2,
  volumeSpike: 1,
  tonnageSpike: 0,
  volumeIncreasing: 0,
  accumulatedWeeks: 0,
  manual: 0,
};

export const MAX_FATIGUE_RISK_SCORE = Object.values(TRIGGER_WEIGHTS).reduce(
  (sum, val) => sum + val,
  0,
);

const TRIGGER_PRIORITY: FatigueTriggerId[] = [
  "performanceDecline",
  "sustainedHighRpe",
  "aboveMrv",
  "volumeSpike",
];

const TRIGGER_REASON: Record<FatigueTriggerId, string> = {
  performanceDecline: "Performance decline across multiple exercises",
  sustainedHighRpe: "Sustained near-maximal effort across multiple sessions",
  aboveMrv: "Multiple muscle groups exceeding maximum recoverable volume",
  volumeSpike: "Volume spike detected (>25% vs prior 3-week average)",
  tonnageSpike: "Tonnage spike detected (>50% vs prior 3-week average)",
  volumeIncreasing: "4-week progressive volume ramp",
  accumulatedWeeks: "Prolonged training block accumulated without deload",
  manual: "Athlete-requested deload week",
};

function calculateFatigueRiskScore(triggeredBy: FatigueTriggerId[]): number {
  return triggeredBy.reduce((score, triggerId) => score + TRIGGER_WEIGHTS[triggerId], 0);
}

function getPrimaryFatigueReason(triggeredBy: FatigueTriggerId[]): string | undefined {
  const topTrigger = TRIGGER_PRIORITY.find((triggerId) => triggeredBy.includes(triggerId));
  return topTrigger ? TRIGGER_REASON[topTrigger] : undefined;
}

function resolveThresholdWeeks(fitnessLevel?: FitnessLevel): number {
  if (fitnessLevel === "advanced") return 5;
  if (fitnessLevel === "beginner") return 8;
  return 6;
}

function shiftLocalDays(date: Date, deltaDays: number): Date {
  const shifted = new Date(date);
  shifted.setDate(shifted.getDate() + deltaDays);
  return shifted;
}

function computeDeloadCheckIn(
  logs: ExerciseLog[],
  targetDate: Date,
  isCurrentWeekDeload: boolean,
  shouldDeload: boolean,
  options?: FatigueInsightOptions,
): DeloadCheckIn {
  const thresholdWeeks = resolveThresholdWeeks(options?.fitnessLevel);
  const targetDay = getLocalDayIndex(targetDate);
  const lastCompleted = getLastCompletedDeloadPhase(options?.deloadHistory, targetDate);
  const cutoffMs = lastCompleted
    ? new Date(lastCompleted.endsAt).getTime()
    : Number.NEGATIVE_INFINITY;

  const weekMap = new Map<number, { sets: number; days: Set<number> }>();
  let minWeekStartMs = Number.POSITIVE_INFINITY;

  for (const log of logs) {
    if (log.synthetic || log.isDeload) continue;
    if (log.loggedAt.getTime() <= cutoffMs) continue;
    const dayIdx = getLocalDayIndex(log.loggedAt);
    if (dayIdx > targetDay) continue;

    const weekStartMs = getIsoWeekStart(log.loggedAt).getTime();
    if (weekStartMs < minWeekStartMs) minWeekStartMs = weekStartMs;
    let stats = weekMap.get(weekStartMs);
    if (!stats) {
      stats = { sets: 0, days: new Set<number>() };
      weekMap.set(weekStartMs, stats);
    }
    stats.sets++;
    stats.days.add(dayIdx);
  }

  const isWeekActive = (stats?: { sets: number; days: Set<number> }) =>
    Boolean(stats && (stats.days.size >= 2 || stats.sets >= 10));

  let accumulatedWeeks = 0;
  if (weekMap.size > 0) {
    const currentWeekStart = getIsoWeekStart(targetDate);
    if (isWeekActive(weekMap.get(currentWeekStart.getTime()))) {
      accumulatedWeeks++;
    }

    let cursor = shiftLocalDays(currentWeekStart, -7);
    while (cursor.getTime() >= minWeekStartMs) {
      const nextWeekStart = shiftLocalDays(cursor, 7);
      if (nextWeekStart.getTime() <= cutoffMs) break;
      if (!isWeekActive(weekMap.get(cursor.getTime()))) break;
      accumulatedWeeks++;
      cursor = shiftLocalDays(cursor, -7);
    }
  }

  const rawSnooze = options?.snoozedUntil ?? null;
  const snoozeMs = rawSnooze ? Date.parse(rawSnooze) : Number.NaN;
  const isSnoozed = Number.isFinite(snoozeMs) && snoozeMs > targetDate.getTime();

  return {
    accumulatedWeeks,
    thresholdWeeks,
    due: !isCurrentWeekDeload && !shouldDeload && !isSnoozed && accumulatedWeeks >= thresholdWeeks,
    snoozedUntil: isSnoozed ? rawSnooze : null,
  };
}

function countDecliningExercises(
  e1rmData: Record<string, ExerciseE1RM>,
  targetDate: Date,
  resolveActivation: (name: string) => MuscleActivation | null,
): { count: number; distinctMuscles: number } {
  const targetDay = getLocalDayIndex(targetDate);
  let count = 0;
  const primaryMuscles = new Set<MuscleGroup>();

  for (const [exerciseName, data] of Object.entries(e1rmData)) {
    if (data.trend.length < 4 || data.trendDates.length < 4) continue;

    const len = data.trend.length;
    const d2 = data.trend[len - 1];
    const d1 = data.trend[len - 2];
    const b2 = data.trend[len - 3];
    const b1 = data.trend[len - 4];
    const d2Date = data.trendDates[data.trendDates.length - 1];
    const d1Date = data.trendDates[data.trendDates.length - 2];
    const b2Date = data.trendDates[data.trendDates.length - 3];

    if (
      d2 === undefined ||
      d1 === undefined ||
      b2 === undefined ||
      b1 === undefined ||
      !d2Date ||
      !d1Date ||
      !b2Date
    ) {
      continue;
    }

    const d2Day = getLocalDayIndex(d2Date);
    const d1Day = getLocalDayIndex(d1Date);
    const b2Day = getLocalDayIndex(b2Date);

    if (targetDay - d2Day > ACUTE_FATIGUE_RECENCY_DAYS) continue;
    if (d1Day - b2Day < 0 || d1Day - b2Day > BASELINE_GAP_MAX_DAYS) continue;
    if (d2Day - d1Day < 0 || d2Day - d1Day > DROP_GAP_MAX_DAYS) continue;

    const baselineAvg = (b1 + b2) / 2;
    if (baselineAvg <= 0) continue;

    const pctDropMet =
      d1 <= baselineAvg * DECLINE_RATIO_MAX && d2 <= baselineAvg * DECLINE_RATIO_MAX;
    if (!pctDropMet) continue;

    if (data.unit === "reps") {
      if (baselineAvg - d1 < REP_COLLAPSE_MIN_DROP || baselineAvg - d2 < REP_COLLAPSE_MIN_DROP) {
        continue;
      }
    }

    count++;
    const activation = resolveActivation(exerciseName);
    if (activation) {
      primaryMuscles.add(activation.primaryMuscle);
    }
  }

  return { count, distinctMuscles: primaryMuscles.size };
}

function getWorkingRepsAtTopWeight(logs: readonly ExerciseLog[]): {
  maxWeight: number;
  meanReps: number;
} | null {
  const working = filterWorkingWeightedLogs(logs);
  if (working.length === 0) return null;
  const maxWeight = Math.max(...working.map((l) => l.weight));
  const atTop = working.filter((l) => Math.abs(l.weight - maxWeight) < 0.01);
  const sample = atTop.length > 0 ? atTop : working;
  const meanReps = sample.reduce((sum, l) => sum + l.reps, 0) / sample.length;
  return { maxWeight, meanReps };
}

function detectSustainedHighRpeOrRepCollapse(logs: ExerciseLog[], targetDate: Date): boolean {
  const targetMs = targetDate.getTime();
  const targetDay = getLocalDayIndex(targetDate);
  const sevenDaysAgoMs = targetMs - 7 * MS_PER_DAY;
  const lookbackMs = targetMs - 28 * MS_PER_DAY;

  const recentByDayExercise = new Map<number, Map<string, ExerciseLog[]>>();
  const lookbackByExercise = new Map<string, ExerciseLog[]>();

  for (const log of logs) {
    if (log.synthetic) continue;
    const logMs = log.loggedAt.getTime();
    const dayIdx = getLocalDayIndex(log.loggedAt);
    if (dayIdx > targetDay || logMs > targetMs) continue;
    if (log.isDeload) continue;

    const canonical = normalizeExerciseName(log.exerciseName);
    if (!canonical) continue;

    if (logMs >= lookbackMs) {
      const list = lookbackByExercise.get(canonical) ?? [];
      list.push(log);
      lookbackByExercise.set(canonical, list);
    }

    if (logMs >= sevenDaysAgoMs) {
      let dayMap = recentByDayExercise.get(dayIdx);
      if (!dayMap) {
        dayMap = new Map();
        recentByDayExercise.set(dayIdx, dayMap);
      }
      const exList = dayMap.get(canonical) ?? [];
      exList.push(log);
      dayMap.set(canonical, exList);
    }
  }

  let rpeCoveredDays = 0;
  let highRpeDays = 0;

  for (const dayExercises of recentByDayExercise.values()) {
    const workingSetsForDay: Array<ExerciseLog & { weight: number; reps: number }> = [];
    for (const exLogs of dayExercises.values()) {
      workingSetsForDay.push(...filterWorkingWeightedLogs(exLogs));
    }
    if (workingSetsForDay.length === 0) continue;

    const rpeValues = workingSetsForDay
      .map((l) => l.rpe)
      .filter((r): r is number => typeof r === "number" && Number.isFinite(r));
    const hasCoverage = rpeValues.length >= 3 || rpeValues.length / workingSetsForDay.length >= 0.5;
    if (!hasCoverage) continue;

    rpeCoveredDays++;
    const meanRpe = rpeValues.reduce((sum, r) => sum + r, 0) / rpeValues.length;
    if (meanRpe >= HIGH_RPE_THRESHOLD) {
      highRpeDays++;
    }
  }

  if (highRpeDays >= MIN_HIGH_RPE_DAYS) return true;
  if (rpeCoveredDays >= MIN_HIGH_RPE_DAYS) return false;

  // Non-RPE fallback: >= 2 distinct exercises in trailing 7d with >= 2 reps collapsed at >= same load
  let repCollapseExercises = 0;
  for (const exLogs of lookbackByExercise.values()) {
    const sorted = [...exLogs].sort((a, b) => a.loggedAt.getTime() - b.loggedAt.getTime());
    const clusters = clusterLogsIntoSessions(sorted);
    if (clusters.length < 2) continue;

    const currCluster = clusters[clusters.length - 1];
    const prevCluster = clusters[clusters.length - 2];
    if (!currCluster || !prevCluster) continue;

    const currLastLog = currCluster[currCluster.length - 1];
    const prevLastLog = prevCluster[prevCluster.length - 1];
    if (!currLastLog || !prevLastLog) continue;
    if (currLastLog.loggedAt.getTime() < sevenDaysAgoMs) continue;
    if (
      currLastLog.loggedAt.getTime() - prevLastLog.loggedAt.getTime() >
      BASELINE_GAP_MAX_DAYS * MS_PER_DAY
    ) {
      continue;
    }

    const currStats = getWorkingRepsAtTopWeight(currCluster);
    const prevStats = getWorkingRepsAtTopWeight(prevCluster);
    if (!currStats || !prevStats) continue;

    if (
      currStats.maxWeight >= prevStats.maxWeight - 0.01 &&
      prevStats.meanReps - currStats.meanReps >= REP_COLLAPSE_MIN_DROP
    ) {
      repCollapseExercises++;
    }
  }

  return repCollapseExercises >= MIN_DECLINING_EXERCISES;
}

function detectAboveMrvTrigger(options?: FatigueInsightOptions): boolean {
  if (options?.isInPostDeloadReentry || !options?.muscleGroups) return false;
  let aboveMrvCount = 0;
  for (const [muscle, insight] of Object.entries(options.muscleGroups)) {
    if (!insight || insight.landmark !== "above_MRV") continue;
    const { mavHigh } = resolveVolumeLandmarks(
      muscle as MuscleGroup,
      options.personalMetrics?.[muscle as MuscleGroup],
    );
    if (insight.sets >= mavHigh) {
      aboveMrvCount++;
    }
  }
  return aboveMrvCount >= MIN_ABOVE_MRV_GROUPS;
}

/** UI recommendation priority derived from domain fatigue state. */
export type DeloadRecommendationKind = "reactive" | "proactive" | null;

/** Qualitative systemic fatigue tier derived from additive fatigue risk score. */
export type FatigueRiskLevel = "low" | "mild" | "elevated" | "high";

/** Maps an additive fatigue risk score to its qualitative severity level. */
export function resolveFatigueRiskLevel(riskScore: number): FatigueRiskLevel {
  if (riskScore >= 5) return "high";
  if (riskScore >= 3) return "elevated";
  if (riskScore >= 1) return "mild";
  return "low";
}

/** Determines whether reactive alert, proactive check-in, or no prompt should be surfaced. */
export function resolveDeloadRecommendationKind(
  fatigue: Pick<FatigueInsight, "shouldDeload" | "deloadCheckIn">,
  isDeloadActive: boolean,
): DeloadRecommendationKind {
  if (isDeloadActive) return null;
  if (fatigue.shouldDeload) return "reactive";
  if (fatigue.deloadCheckIn?.due) return "proactive";
  return null;
}

/**
 * Calculates two-tier fatigue insights:
 * - Tier 1 (Reactive, score >= 3): systemic e1RM decline across >= 2 primary muscle groups (+3),
 *   sustained high RPE / non-RPE rep collapse (+2), >= 2 muscle groups above MRV (+2), EWMA volume spike (+1).
 * - Tier 2 (Proactive): consecutive active Mon-Sun ISO weeks since last completed deload or off-week reset.
 */
export function calculateFatigueInsight(
  logs: ExerciseLog[],
  e1rmData: Record<string, ExerciseE1RM>,
  isCurrentWeekDeload = false,
  targetDate: Date = new Date(),
  excludeRanges?: DeloadExcludeRange[],
  options?: FatigueInsightOptions,
): FatigueInsight {
  const targetDay = getLocalDayIndex(targetDate);

  const dailySets = new Map<number, number>();
  const dailyTonnage = new Map<number, number>();

  for (const log of logs) {
    if (log.synthetic || log.isDeload) continue;
    const dayKey = getLocalDayIndex(log.loggedAt);
    if (dayKey > targetDay) continue;

    dailySets.set(dayKey, (dailySets.get(dayKey) ?? 0) + 1);
    dailyTonnage.set(dayKey, (dailyTonnage.get(dayKey) ?? 0) + (log.weight ?? 0) * (log.reps ?? 0));
  }

  // Impute excluded days (first 10d only, preserving boundary days with real outside-deload logs)
  if (excludeRanges) {
    for (const range of excludeRanges) {
      const rangeStartDay = getLocalDayIndex(range.start);
      const rangeEndDay = getLocalDayIndex(range.end);
      if (rangeEndDay < targetDay - 28) continue;

      let preDeloadSetsSum = 0;
      let preDeloadTonnageSum = 0;
      for (let d = rangeStartDay - 21; d < rangeStartDay; d++) {
        preDeloadSetsSum += dailySets.get(d) ?? 0;
        preDeloadTonnageSum += dailyTonnage.get(d) ?? 0;
      }

      const avgSets = preDeloadSetsSum / 21;
      const avgTonnage = preDeloadTonnageSum / 21;

      for (const dayIdx of getImputableDeloadDays(logs, range, targetDay, 10)) {
        dailySets.set(dayIdx, avgSets);
        dailyTonnage.set(dayIdx, avgTonnage);
      }
    }
  }

  const setsEwma = computeEwma(dailySets, targetDay);
  const tonnageEwma = computeEwma(dailyTonnage, targetDay);

  const ewma1 = computeEwma(dailySets, targetDay - 7);
  const ewma2 = computeEwma(dailySets, targetDay - 14);
  const ewma3 = computeEwma(dailySets, targetDay - 21);

  const sets0 = Math.round(setsEwma?.acute ? setsEwma.acute * 7 * 10 : 0) / 10;
  const sets1 = Math.round((ewma1?.acute ?? 0) * 7 * 10) / 10;
  const sets2 = Math.round((ewma2?.acute ?? 0) * 7 * 10) / 10;
  const sets3 = Math.round((ewma3?.acute ?? 0) * 7 * 10) / 10;

  const ewmaTonnage1 = computeEwma(dailyTonnage, targetDay - 7);
  const ewmaTonnage2 = computeEwma(dailyTonnage, targetDay - 14);
  const ewmaTonnage3 = computeEwma(dailyTonnage, targetDay - 21);

  const tonnage0 = Math.round(tonnageEwma?.acute ? tonnageEwma.acute * 7 * 10 : 0) / 10;
  const tonnage1 = Math.round((ewmaTonnage1?.acute ?? 0) * 7 * 10) / 10;
  const tonnage2 = Math.round((ewmaTonnage2?.acute ?? 0) * 7 * 10) / 10;
  const tonnage3 = Math.round((ewmaTonnage3?.acute ?? 0) * 7 * 10) / 10;

  const hasSufficientHistory = setsEwma !== null;

  if (!hasSufficientHistory) {
    return {
      shouldDeload: false,
      reason: undefined,
      hasSufficientHistory: false,
      loadWindow: {
        sets: {
          weekMinus3: sets3,
          weekMinus2: sets2,
          weekMinus1: sets1,
          current: sets0,
          prior3WeekAvg: 0,
          ratioVsPriorAvg: null,
        },
        tonnage: {
          weekMinus3: tonnage3,
          weekMinus2: tonnage2,
          weekMinus1: tonnage1,
          current: tonnage0,
          prior3WeekAvg: 0,
          ratioVsPriorAvg: null,
        },
      },
      triggeredBy: [],
      decliningExercises: 0,
      riskScore: 0,
      deloadCheckIn: computeDeloadCheckIn(logs, targetDate, isCurrentWeekDeload, false, options),
    };
  }

  const resolveActivation = createMuscleActivationResolver(options?.overrideMap);
  const declineStats = isCurrentWeekDeload
    ? { count: 0, distinctMuscles: 0 }
    : countDecliningExercises(e1rmData, targetDate, resolveActivation);
  const decliningExercises = declineStats.count;
  const performanceDecline =
    declineStats.count >= MIN_DECLINING_EXERCISES &&
    declineStats.distinctMuscles >= MIN_DECLINING_MUSCLE_GROUPS;

  const sustainedHighRpe =
    !isCurrentWeekDeload && detectSustainedHighRpeOrRepCollapse(logs, targetDate);

  const aboveMrv = !isCurrentWeekDeload && detectAboveMrvTrigger(options);

  const chronicWeeklySets = setsEwma.chronic * 7;
  const volumeSpike =
    !isCurrentWeekDeload &&
    chronicWeeklySets >= VOLUME_SPIKE_MIN_BASELINE &&
    setsEwma.ratio > VOLUME_SPIKE_MULTIPLIER;

  const triggeredBy: FatigueTriggerId[] = [];
  if (performanceDecline) triggeredBy.push("performanceDecline");
  if (sustainedHighRpe) triggeredBy.push("sustainedHighRpe");
  if (aboveMrv) triggeredBy.push("aboveMrv");
  if (volumeSpike) triggeredBy.push("volumeSpike");

  const riskScore = calculateFatigueRiskScore(triggeredBy);
  const shouldDeload = !isCurrentWeekDeload && riskScore >= 3;
  const reason = shouldDeload ? getPrimaryFatigueReason(triggeredBy) : undefined;
  const deloadCheckIn = computeDeloadCheckIn(
    logs,
    targetDate,
    isCurrentWeekDeload,
    shouldDeload,
    options,
  );

  return {
    shouldDeload,
    reason,
    hasSufficientHistory: true,
    loadWindow: {
      sets: {
        weekMinus3: sets3,
        weekMinus2: sets2,
        weekMinus1: sets1,
        current: sets0,
        prior3WeekAvg: Math.round(chronicWeeklySets * 10) / 10,
        ratioVsPriorAvg: setsEwma.ratio,
      },
      tonnage: {
        weekMinus3: tonnage3,
        weekMinus2: tonnage2,
        weekMinus1: tonnage1,
        current: tonnage0,
        prior3WeekAvg: tonnageEwma ? Math.round(tonnageEwma.chronic * 7 * 10) / 10 : 0,
        ratioVsPriorAvg: tonnageEwma?.ratio ?? null,
      },
    },
    triggeredBy,
    decliningExercises,
    riskScore,
    deloadCheckIn,
  };
}
