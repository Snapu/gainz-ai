import {
  CANONICAL_MUSCLE_GROUPS,
  computePlannedWeeklyMuscleSets,
  computePlannedWeeklyMuscleSetsByWeek,
  isCardioOrMobilityExercise,
  isStaticStretchExercise,
  type PlanMathActivationFallback,
  type PlanMathMuscleTotals,
  resolveExerciseActivation,
  splitCanonicalMusclePriorities,
} from "@shared-edge/planMath";
import type {
  MuscleGroup,
  MusclePriorities,
  MusclePriority,
  TargetMetric,
} from "@/modules/sharedKernel/domain";
import {
  classifyStaticLandmark,
  DELOAD_TARGET_RPE,
  type PersonalLandmarkOverride,
  projectDeloadWorkout,
  resolveVolumeLandmarks,
  type VolumeLandmark,
  type VolumeLandmarks,
} from "@/modules/trainingInsights/domain";
import type { PlannedExercise, PlannedSessionInput } from "./types";

const MAINTAIN_CORRIDOR_MIN_SETS = 2;
const INDIRECT_FREQUENCY_MIN_EFFECTIVE_SETS = 1.0;

export type PlannedMuscleTone =
  | "unplanned"
  | "low"
  | "maintain_met"
  | "below_MEV"
  | "at_MEV"
  | "at_MAV"
  | "approaching_MRV"
  | "above_MRV"
  | "deload";

export interface PlannedMuscleContributor {
  exerciseName: string;
  sets: number;
  role: "primary" | "secondary";
  contribution: number;
  effectiveSets: number;
  targetMetric?: TargetMetric;
  targetDurationSeconds?: number;
  targetDistanceMeters?: number;
}

interface PlannedMuscleWeekContributors {
  weekNumber: number;
  effectiveSets: number;
  exercises: PlannedMuscleContributor[];
}

export interface PlannedMuscleFrequency {
  directPerWeek: number;
  indirectOnlyPerWeek: number;
  totalPerWeek: number;
}

interface PlannedMuscleDeloadComparison {
  baseEffectiveSets: number;
  baseDirectSets: number;
  reductionPct: number | null;
  targetRpe: number;
}

export interface PlannedMuscleVolumeItem {
  muscle: MuscleGroup;
  directSets: number;
  indirectSets: number;
  effectiveSets: number;
  priority: MusclePriority;
  resolvedLandmarks: VolumeLandmarks;
  landmark: VolumeLandmark;
  tone: PlannedMuscleTone;
  weekSpan: {
    minEffectiveSets: number;
    maxEffectiveSets: number;
    byWeek: Array<{ weekNumber: number; effectiveSets: number }>;
  } | null;
  frequency: PlannedMuscleFrequency;
  contributors: {
    isIdenticalAcrossWeeks: boolean;
    exercises: PlannedMuscleContributor[];
    byWeek: PlannedMuscleWeekContributors[];
  };
  deloadComparison: PlannedMuscleDeloadComparison | null;
}

export interface PlannedMuscleVolumeMapResult {
  muscles: Record<MuscleGroup, PlannedMuscleVolumeItem>;
  totalWeeklyDirectSets: number;
  hasVaryingWeeks: boolean;
  isDeloadOverlay: boolean;
}

export interface BuildPlannedMuscleVolumeMapInput {
  plan: { cycleWeeks: number; sessions: readonly PlannedSessionInput[] };
  isDeloadOverlay: boolean;
  musclePriorities?: MusclePriorities;
  personalMetrics?: Partial<Record<MuscleGroup, PersonalLandmarkOverride>>;
  now?: Date;
  resolveFallback?: (exerciseName: string) => PlanMathActivationFallback | null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function resolvePlannedTone(
  effectiveSets: number,
  priority: MusclePriority,
  landmarks: VolumeLandmarks,
  landmark: VolumeLandmark,
  isDeloadOverlay: boolean,
): PlannedMuscleTone {
  if (effectiveSets <= 0) return "unplanned";
  if (isDeloadOverlay) return "deload";
  if (
    priority === "maintain" &&
    effectiveSets >= MAINTAIN_CORRIDOR_MIN_SETS &&
    effectiveSets < landmarks.mev
  ) {
    return "maintain_met";
  }
  if (landmark === "detraining") return "low";
  return landmark;
}

function weekContributorsSignature(exercises: readonly PlannedMuscleContributor[]): string {
  return exercises
    .map(
      (ex) =>
        `${ex.exerciseName}|${ex.role}|${ex.contribution}|${ex.sets}|${ex.targetMetric ?? ""}|${ex.targetDurationSeconds ?? ""}|${ex.targetDistanceMeters ?? ""}`,
    )
    .join(";;");
}

function buildContributorMeta(
  ex: PlannedExercise,
  sets: number,
  role: "primary" | "secondary",
  contribution: number,
): PlannedMuscleContributor {
  return {
    exerciseName: ex.exerciseName,
    sets,
    role,
    contribution,
    effectiveSets: round1(sets * contribution),
    ...(ex.targetMetric ? { targetMetric: ex.targetMetric } : {}),
    ...(ex.targetDurationSeconds != null
      ? { targetDurationSeconds: ex.targetDurationSeconds }
      : {}),
    ...(ex.targetDistanceMeters != null ? { targetDistanceMeters: ex.targetDistanceMeters } : {}),
  };
}

interface SessionAggregation {
  directSessionCount: Map<MuscleGroup, number>;
  indirectOnlySessionCount: Map<MuscleGroup, number>;
  contributorsByMuscleWeek: Map<MuscleGroup, Map<number, PlannedMuscleContributor[]>>;
}

function collectSessionAggregation(
  sessions: readonly PlannedSessionInput[],
  weekNumbers: readonly number[],
  resolveFallback?: (exerciseName: string) => PlanMathActivationFallback | null,
): SessionAggregation {
  const directSessionCount = new Map<MuscleGroup, number>();
  const indirectOnlySessionCount = new Map<MuscleGroup, number>();
  const contributorsByMuscleWeek = new Map<MuscleGroup, Map<number, PlannedMuscleContributor[]>>();

  for (const muscle of CANONICAL_MUSCLE_GROUPS) {
    directSessionCount.set(muscle, 0);
    indirectOnlySessionCount.set(muscle, 0);
    const weekMap = new Map<number, PlannedMuscleContributor[]>();
    for (const wk of weekNumbers) {
      weekMap.set(wk, []);
    }
    contributorsByMuscleWeek.set(muscle, weekMap);
  }

  for (const session of sessions) {
    const sessionState = new Map<MuscleGroup, { hasDirect: boolean; effective: number }>();

    for (const ex of session.exercises) {
      if (isCardioOrMobilityExercise(ex) || isStaticStretchExercise(ex)) continue;
      const sets = Math.max(0, ex.targetSets);
      if (sets <= 0) continue;

      const { primary, secondaries } = resolveExerciseActivation(ex, resolveFallback);
      if (primary) {
        const prev = sessionState.get(primary) ?? { hasDirect: false, effective: 0 };
        prev.hasDirect = true;
        prev.effective += sets;
        sessionState.set(primary, prev);

        contributorsByMuscleWeek
          .get(primary)
          ?.get(session.weekNumber)
          ?.push(buildContributorMeta(ex, sets, "primary", 1));
      }

      for (const sec of secondaries) {
        const prev = sessionState.get(sec.muscle) ?? { hasDirect: false, effective: 0 };
        prev.effective += sets * sec.contribution;
        sessionState.set(sec.muscle, prev);

        contributorsByMuscleWeek
          .get(sec.muscle)
          ?.get(session.weekNumber)
          ?.push(buildContributorMeta(ex, sets, "secondary", sec.contribution));
      }
    }

    for (const [muscle, state] of sessionState.entries()) {
      if (state.hasDirect) {
        directSessionCount.set(muscle, (directSessionCount.get(muscle) ?? 0) + 1);
      } else if (state.effective >= INDIRECT_FREQUENCY_MIN_EFFECTIVE_SETS) {
        indirectOnlySessionCount.set(muscle, (indirectOnlySessionCount.get(muscle) ?? 0) + 1);
      }
    }
  }

  return { directSessionCount, indirectOnlySessionCount, contributorsByMuscleWeek };
}

function buildDeloadComparison(
  isDeloadOverlay: boolean,
  effectiveSets: number,
  baseTotals: PlanMathMuscleTotals | undefined,
): PlannedMuscleDeloadComparison | null {
  if (!isDeloadOverlay) return null;
  const baseEff = baseTotals?.effectiveSets ?? 0;
  const baseDir = baseTotals?.directSets ?? 0;
  if (effectiveSets <= 0 && baseEff <= 0) return null;
  const reductionPct = baseEff > 0 ? Math.round(((effectiveSets - baseEff) / baseEff) * 100) : null;
  return {
    baseEffectiveSets: baseEff,
    baseDirectSets: baseDir,
    reductionPct,
    targetRpe: DELOAD_TARGET_RPE,
  };
}

function buildWeekSpan(
  muscle: MuscleGroup,
  weekNumbers: readonly number[],
  activeByWeek: Record<number, Partial<Record<MuscleGroup, PlanMathMuscleTotals>>>,
): PlannedMuscleVolumeItem["weekSpan"] {
  if (weekNumbers.length <= 1) return null;
  const byWeek = weekNumbers.map((weekNumber) => ({
    weekNumber,
    effectiveSets: activeByWeek[weekNumber]?.[muscle]?.effectiveSets ?? 0,
  }));
  const minEffectiveSets = Math.min(...byWeek.map((w) => w.effectiveSets));
  const maxEffectiveSets = Math.max(...byWeek.map((w) => w.effectiveSets));
  return minEffectiveSets !== maxEffectiveSets
    ? { minEffectiveSets, maxEffectiveSets, byWeek }
    : null;
}

function buildContributors(
  muscle: MuscleGroup,
  weekNumbers: readonly number[],
  activeByWeek: Record<number, Partial<Record<MuscleGroup, PlanMathMuscleTotals>>>,
  contributorsByMuscleWeek: Map<MuscleGroup, Map<number, PlannedMuscleContributor[]>>,
): PlannedMuscleVolumeItem["contributors"] {
  const weekMap = contributorsByMuscleWeek.get(muscle);
  const byWeek: PlannedMuscleWeekContributors[] = weekNumbers.map((weekNumber) => ({
    weekNumber,
    effectiveSets: activeByWeek[weekNumber]?.[muscle]?.effectiveSets ?? 0,
    exercises: weekMap?.get(weekNumber) ?? [],
  }));
  const firstSig = byWeek[0] ? weekContributorsSignature(byWeek[0].exercises) : "";
  const isIdenticalAcrossWeeks =
    byWeek.length <= 1 || byWeek.every((w) => weekContributorsSignature(w.exercises) === firstSig);

  return {
    isIdenticalAcrossWeeks,
    exercises: isIdenticalAcrossWeeks ? (byWeek[0]?.exercises ?? []) : [],
    byWeek,
  };
}

/**
 * Projects a `TrainingPlan` into the full 12-muscle `PlannedWeeklyVolume` read model:
 * - Cycle-averaged direct, indirect, and effective working sets across `distinctWeeks`
 * - Static `VolumeLandmarks` classification with personal `PhysiologicalMetric` overrides
 * - Constructive plan tones (including `maintain_met` confirmation)
 * - Uniform `projectDeloadWorkout` projection + base-plan comparison during `DeloadOverlay`
 * - Deduplicated weekly frequency (`>= 1.0` eff. sets/session for purely indirect sessions)
 * - Exercise contributor list (deduplicated when weeks match, grouped by week when differing)
 */
export function buildPlannedMuscleVolumeMap(
  input: BuildPlannedMuscleVolumeMapInput,
): PlannedMuscleVolumeMapResult {
  const { plan, isDeloadOverlay, musclePriorities, personalMetrics, now, resolveFallback } = input;

  const baseSessions = plan.sessions;
  const activeSessions: readonly PlannedSessionInput[] = isDeloadOverlay
    ? baseSessions.map((session) => ({
        ...session,
        exercises: projectDeloadWorkout(session.exercises),
      }))
    : baseSessions;

  const weekNumbers = [...new Set(activeSessions.map((s) => s.weekNumber))].sort((a, b) => a - b);
  const distinctWeeks = Math.max(1, weekNumbers.length);

  const activeTotals = computePlannedWeeklyMuscleSets(activeSessions, resolveFallback);
  const activeByWeek = computePlannedWeeklyMuscleSetsByWeek(activeSessions, resolveFallback);
  const baseTotals = isDeloadOverlay
    ? computePlannedWeeklyMuscleSets(baseSessions, resolveFallback)
    : activeTotals;

  const { focus, maintain } = splitCanonicalMusclePriorities(musclePriorities);
  const focusSet = new Set<MuscleGroup>(focus);
  const maintainSet = new Set<MuscleGroup>(maintain);
  const priorityFor = (muscle: MuscleGroup): MusclePriority =>
    focusSet.has(muscle) ? "focus" : maintainSet.has(muscle) ? "maintain" : "normal";

  const { directSessionCount, indirectOnlySessionCount, contributorsByMuscleWeek } =
    collectSessionAggregation(activeSessions, weekNumbers, resolveFallback);

  const muscles = {} as Record<MuscleGroup, PlannedMuscleVolumeItem>;
  let totalWeeklyDirectSetsRaw = 0;

  for (const muscle of CANONICAL_MUSCLE_GROUPS) {
    const totals = activeTotals[muscle];
    const directSets = totals?.directSets ?? 0;
    const effectiveSets = totals?.effectiveSets ?? 0;
    const indirectSets = round1(Math.max(0, effectiveSets - directSets));
    totalWeeklyDirectSetsRaw += directSets;

    const priority = priorityFor(muscle);
    const rawLandmarks = resolveVolumeLandmarks(muscle, personalMetrics?.[muscle], now);
    const resolvedLandmarks: VolumeLandmarks = {
      mv: Math.round(rawLandmarks.mv),
      mev: Math.round(rawLandmarks.mev),
      mavLow: Math.round(rawLandmarks.mavLow),
      mavHigh: Math.round(rawLandmarks.mavHigh),
      mrv: Math.round(rawLandmarks.mrv),
    };
    const landmark = classifyStaticLandmark(effectiveSets, resolvedLandmarks);
    const tone = resolvePlannedTone(
      effectiveSets,
      priority,
      resolvedLandmarks,
      landmark,
      isDeloadOverlay,
    );

    const directSessions = directSessionCount.get(muscle) ?? 0;
    const indirectSessions = indirectOnlySessionCount.get(muscle) ?? 0;

    muscles[muscle] = {
      muscle,
      directSets,
      indirectSets,
      effectiveSets,
      priority,
      resolvedLandmarks,
      landmark,
      tone,
      weekSpan: buildWeekSpan(muscle, weekNumbers, activeByWeek),
      frequency: {
        directPerWeek: round1(directSessions / distinctWeeks),
        indirectOnlyPerWeek: round1(indirectSessions / distinctWeeks),
        totalPerWeek: round1((directSessions + indirectSessions) / distinctWeeks),
      },
      contributors: buildContributors(muscle, weekNumbers, activeByWeek, contributorsByMuscleWeek),
      deloadComparison: buildDeloadComparison(isDeloadOverlay, effectiveSets, baseTotals[muscle]),
    };
  }

  const perWeekDirectSums = weekNumbers.map((wk) => {
    const weekObj = activeByWeek[wk] ?? {};
    return round1(Object.values(weekObj).reduce((sum, item) => sum + (item?.directSets ?? 0), 0));
  });
  const hasVaryingWeeks = weekNumbers.length > 1 && new Set(perWeekDirectSums).size > 1;

  return {
    muscles,
    totalWeeklyDirectSets: round1(totalWeeklyDirectSetsRaw),
    hasVaryingWeeks,
    isDeloadOverlay,
  };
}
