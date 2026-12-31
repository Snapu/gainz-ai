import type { LoadType } from "@/modules/sharedKernel/domain";
import { isCardioOrMobilityExercise } from "./deloadOverlay";
import {
  type ExerciseMovementPattern,
  getMuscleActivation,
  type MuscleActivation,
} from "./exerciseMuscleMap";

const PRIME_MOVER_SET_SHARE_THRESHOLD = 0.25;

export interface SessionRecoveryExerciseShape {
  exerciseName: string;
  targetSets: number;
  movementPattern?: ExerciseMovementPattern;
  loadType?: LoadType;
  targetWeightKg?: number;
  primaryMuscle?: string;
}

export interface SessionRecoveryStatus {
  kind: "recovering" | "above_mrv";
  muscles: string[];
}

/**
 * Resolves a non-blocking recovery status strictly for a session's prime movers
 * (primary muscles accounting for >= 25% of planned resistance sets, falling back to the top muscle).
 */
export function resolveSessionRecoveryStatus(
  exercises: readonly SessionRecoveryExerciseShape[],
  muscleGroups: Record<string, { recoveryReady: boolean; landmark: string } | undefined>,
  learnedMuscleMap?: Record<string, MuscleActivation>,
): SessionRecoveryStatus | null {
  const setsByMuscle = new Map<string, number>();
  let totalResistanceSets = 0;

  for (const ex of exercises) {
    if (isCardioOrMobilityExercise(ex)) continue;
    const muscle =
      ex.primaryMuscle ?? getMuscleActivation(ex.exerciseName, learnedMuscleMap)?.primaryMuscle;
    if (!muscle) continue;
    setsByMuscle.set(muscle, (setsByMuscle.get(muscle) ?? 0) + ex.targetSets);
    totalResistanceSets += ex.targetSets;
  }

  if (totalResistanceSets === 0 || setsByMuscle.size === 0) return null;

  const sortedMuscles = [...setsByMuscle.entries()].sort((a, b) => b[1] - a[1]);
  const primeMovers = sortedMuscles
    .filter(([, sets]) => sets / totalResistanceSets >= PRIME_MOVER_SET_SHARE_THRESHOLD)
    .map(([muscle]) => muscle);

  const effectivePrimeMovers =
    primeMovers.length > 0
      ? primeMovers
      : [sortedMuscles[0]?.[0]].filter((m): m is string => Boolean(m));

  const aboveMrv: string[] = [];
  const recovering: string[] = [];
  for (const muscle of effectivePrimeMovers) {
    const insight = muscleGroups[muscle];
    if (!insight) continue;
    if (insight.landmark === "above_MRV") aboveMrv.push(muscle);
    else if (!insight.recoveryReady) recovering.push(muscle);
  }

  if (aboveMrv.length > 0) return { kind: "above_mrv", muscles: aboveMrv };
  if (recovering.length > 0) return { kind: "recovering", muscles: recovering };
  return null;
}
