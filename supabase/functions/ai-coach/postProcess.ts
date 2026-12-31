import type { BetaEvalGuardrailOverride } from "../_shared/betaEvalLog.ts";
import {
  computeDeloadLoadKg,
  computeDeloadTargetSets,
  computeFallbackDeloadLoadKg,
  type DeloadLoadType,
  type DeloadStepMetadata,
  type DeloadTargetMetric,
  hasExternalTargetWeight,
  isCardioOrMobilityExercise,
  normalizeExerciseLookupKey,
  resolveFallbackDeloadStepKg,
} from "../_shared/deloadMath.ts";
import {
  collectValidSupersetIds,
  type ExerciseMovementPattern,
  isCompoundExercise,
  usesShortHypertrophyRest,
} from "../_shared/planMath.ts";
import {
  type CoachActionRequestDto,
  type CoachingAdvice,
  type CoachingMode,
  type DeloadStatus,
  type PlannedExercise,
  type PlannedSession,
  type PrescriptionMode,
  resolveSessionSlotId,
  type SessionSelectionMode,
  type WorkoutPhase,
  withSessionOrdinals,
} from "./schemas.ts";

export type GuardrailOverride = BetaEvalGuardrailOverride;

export interface PostProcessContext {
  mode?: CoachingMode;
  e1rm?: CoachActionRequestDto["insights"]["e1rm"];
  question?: string;
  isInPostDeloadReentry?: boolean;
  sessionSelection?: SessionSelectionMode;
  overridesOut?: GuardrailOverride[];
}

type ExerciseProgressionDto = NonNullable<
  CoachActionRequestDto["insights"]["e1rm"][string]["progression"]
>;

const AUTOMATED_PLAN_QUESTION = "Please generate a new 2-week mesocycle plan.";

/** Extracts the human-written prompt text from raw or assembled prompt strings, or null for automated turns. */
export function extractHumanUserQuestion(content?: string | null): string | null {
  if (!content) return null;
  const trimmed = content.trim();
  if (!trimmed || trimmed === "AI request" || trimmed === AUTOMATED_PLAN_QUESTION) {
    return null;
  }

  if (
    (trimmed.startsWith("# session\n") || trimmed.startsWith("# session\r\n")) &&
    (/(?:^|\r?\n)(?:date|mode|phase|status):/m.test(trimmed) ||
      /(?:^|\r?\n)# (?:workload|muscles|exercises|e1rm|today|program|events|history|logs|update|profile)/m.test(
        trimmed,
      ))
  ) {
    const match = trimmed.match(
      /(?:^|\r?\n)# question\r?\n([\s\S]*?)(?=(?:\r?\n){1,2}# (?:workload|muscles|exercises|e1rm|update|plan|profile|goals|today|program|events|history|logs|\d+d|all)(?:\r?\n|$)|$)/,
    );
    if (!match?.[1]) return null;
    const q = match[1].trim();
    if (!q || q === "AI request" || q === AUTOMATED_PLAN_QUESTION) return null;
    return q;
  }

  return trimmed;
}

/** True only when the turn carries an explicit athlete-written prompt/question (never automated turns). */
export function hasExplicitUserQuestion(question?: string | null): boolean {
  return extractHumanUserQuestion(question) !== null;
}

function isLikelyIsolationExercise(
  ex: { movementPattern?: ExerciseMovementPattern },
  progression?: ExerciseProgressionDto,
): boolean {
  if (usesShortHypertrophyRest(ex)) return true;
  if (isCompoundExercise(ex)) return false;
  return progression?.isIsolation ?? false;
}

function resolveRestBounds(
  maxRep: number,
  isIsolation: boolean,
  isInValidSuperset: boolean,
): { minRest: number; maxRest: number } {
  if (isInValidSuperset) {
    if (maxRep <= 5) return { minRest: 75, maxRest: 150 };
    if (maxRep <= 15) {
      return isIsolation ? { minRest: 35, maxRest: 75 } : { minRest: 60, maxRest: 120 };
    }
    return { minRest: 30, maxRest: 60 };
  }
  if (maxRep <= 5) return { minRest: 180, maxRest: 300 };
  if (maxRep <= 15)
    return isIsolation ? { minRest: 60, maxRest: 120 } : { minRest: 120, maxRest: 180 };
  if (maxRep <= 20)
    return isIsolation ? { minRest: 60, maxRest: 120 } : { minRest: 90, maxRest: 150 };
  return { minRest: 60, maxRest: 120 };
}

function clampRestSeconds(
  maxRep: number | undefined,
  currentRestSeconds?: number | null,
  isIsolation = false,
  isInValidSuperset = false,
): number {
  if (maxRep === undefined || !Number.isFinite(maxRep) || maxRep <= 0) {
    return currentRestSeconds ?? (isInValidSuperset ? 60 : 120);
  }

  const { minRest, maxRest } = resolveRestBounds(maxRep, isIsolation, isInValidSuperset);
  if (typeof currentRestSeconds !== "number") return minRest;
  return Math.max(minRest, Math.min(maxRest, currentRestSeconds));
}

interface PlannedWeightEntry {
  kg: number;
  loadType?: DeloadLoadType;
}

interface NormalizeExerciseContext {
  isDeloadTurn: boolean;
  isInPostDeloadReentry: boolean;
  progressionLookup: ReadonlyMap<string, ExerciseProgressionDto>;
  validSupersetIds?: ReadonlySet<string>;
  plannedSetsLookup?: ReadonlyMap<string, number>;
  plannedWeightLookup?: ReadonlyMap<string, PlannedWeightEntry>;
  applyPrescriptionClamps: boolean;
  overridesOut?: GuardrailOverride[];
  deloadAdjustedRef?: { adjusted: boolean };
}

function isResistanceTargetExercise(ex: {
  movementPattern?: ExerciseMovementPattern;
  loadType?: DeloadLoadType;
  targetWeightKg?: number;
}): boolean {
  return !isCardioOrMobilityExercise(ex);
}

function resolveProgressionDeloadKg(
  metadata: DeloadStepMetadata,
  progression: ExerciseProgressionDto,
  isWeightedBodyweight: boolean,
): number {
  const opts = isWeightedBodyweight ? { bypassLightHold: true, allowZeroFloor: true } : undefined;
  if (progression.action === "deload" && !isWeightedBodyweight) {
    return progression.prescribedWeightKg;
  }
  const stepKg =
    progression.stepKg || resolveFallbackDeloadStepKg(metadata, progression.lastWeightKg);
  return computeDeloadLoadKg(progression.lastWeightKg, stepKg, opts);
}

function resolveDeloadWeightTargets(
  metadata: DeloadStepMetadata,
  progression: ExerciseProgressionDto | undefined,
  plannedKg: number | undefined,
  isWeightedBodyweight = false,
): { deloadTargetKg: number | null; baseWorkingKg: number } {
  const opts = isWeightedBodyweight ? { bypassLightHold: true, allowZeroFloor: true } : undefined;
  if (progression && progression.lastWeightKg > 0 && progression.action === "deload") {
    return {
      deloadTargetKg: resolveProgressionDeloadKg(metadata, progression, isWeightedBodyweight),
      baseWorkingKg: progression.lastWeightKg,
    };
  }
  if (!progression && plannedKg && plannedKg > 0) {
    return {
      deloadTargetKg: computeFallbackDeloadLoadKg(metadata, plannedKg, opts),
      baseWorkingKg: plannedKg,
    };
  }
  return { deloadTargetKg: null, baseWorkingKg: 0 };
}

function recordDeloadWeightAdjustment(
  exerciseName: string,
  originalKg: number,
  clampedKg: number,
  ctx: NormalizeExerciseContext,
): number {
  ctx.overridesOut?.push({
    exerciseName,
    originalWeightKg: originalKg,
    clampedWeightKg: clampedKg,
    action: "deload",
    reasonCode: "active_deload",
  });
  if (ctx.deloadAdjustedRef) ctx.deloadAdjustedRef.adjusted = true;
  return clampedKg;
}

function applyDeloadWeightPolicy(
  exerciseName: string,
  parsedKg: number,
  deloadTargetKg: number | null,
  baseWorkingKg: number,
  mode: PrescriptionMode,
  ctx: NormalizeExerciseContext,
): number {
  if (deloadTargetKg === null) return parsedKg;

  if (mode === "standard") {
    if (Math.abs(parsedKg - deloadTargetKg) > 0.01) {
      return recordDeloadWeightAdjustment(exerciseName, parsedKg, deloadTargetKg, ctx);
    }
    return parsedKg;
  }

  if (mode === "pain_modified") {
    if (parsedKg > deloadTargetKg + 0.01) {
      return recordDeloadWeightAdjustment(exerciseName, parsedKg, deloadTargetKg, ctx);
    }
    return parsedKg;
  }

  // user_override: allow custom sets/weight up to regular pre-deload / base-plan working load.
  if (baseWorkingKg > 0 && parsedKg > baseWorkingKg + 0.01) {
    return recordDeloadWeightAdjustment(exerciseName, parsedKg, baseWorkingKg, ctx);
  }
  return parsedKg;
}

function resolveClampedLoad(
  exerciseName: string,
  loadType: DeloadLoadType | undefined,
  targetWeightKg: number | undefined,
  metadata: DeloadStepMetadata,
  progression: ExerciseProgressionDto | undefined,
  mode: PrescriptionMode,
  ctx: NormalizeExerciseContext,
): { loadType?: DeloadLoadType; targetWeightKg?: number } {
  if (loadType === "bodyweight" || loadType === "none") {
    return { loadType, targetWeightKg: undefined };
  }
  if (!ctx.applyPrescriptionClamps) {
    return { loadType, targetWeightKg };
  }

  const plannedEntry = ctx.plannedWeightLookup?.get(normalizeExerciseLookupKey(exerciseName));
  const effectiveLoadType = loadType ?? plannedEntry?.loadType;
  const isWeightedBw = effectiveLoadType === "weighted_bodyweight";

  if (ctx.isDeloadTurn) {
    const { deloadTargetKg, baseWorkingKg } = resolveDeloadWeightTargets(
      metadata,
      progression,
      plannedEntry?.kg,
      isWeightedBw,
    );
    if (targetWeightKg == null || targetWeightKg <= 0) {
      if (mode !== "standard" || deloadTargetKg === null) {
        return { loadType: effectiveLoadType, targetWeightKg };
      }
      if (ctx.deloadAdjustedRef) ctx.deloadAdjustedRef.adjusted = true;
      if (isWeightedBw && deloadTargetKg <= 0) {
        return { loadType: "bodyweight", targetWeightKg: undefined };
      }
      return {
        loadType: effectiveLoadType,
        ...(deloadTargetKg > 0 ? { targetWeightKg: deloadTargetKg } : {}),
      };
    }

    const nextKg = applyDeloadWeightPolicy(
      exerciseName,
      targetWeightKg,
      deloadTargetKg,
      baseWorkingKg,
      mode,
      ctx,
    );
    if (isWeightedBw && nextKg <= 0) {
      return { loadType: "bodyweight", targetWeightKg: undefined };
    }
    return { loadType: effectiveLoadType, targetWeightKg: nextKg };
  }

  if (targetWeightKg == null || targetWeightKg <= 0 || !progression) {
    return { loadType: effectiveLoadType, targetWeightKg };
  }

  const allowIncreaseBeyondPrescribed =
    mode === "user_override" || (mode === "standard" && progression.allowWeightIncrease);
  if (allowIncreaseBeyondPrescribed || targetWeightKg <= progression.prescribedWeightKg + 0.01) {
    return { loadType: effectiveLoadType, targetWeightKg };
  }

  ctx.overridesOut?.push({
    exerciseName,
    originalWeightKg: targetWeightKg,
    clampedWeightKg: progression.prescribedWeightKg,
    action: progression.action,
    reasonCode: progression.reasonCode,
  });
  return { loadType: effectiveLoadType, targetWeightKg: progression.prescribedWeightKg };
}

function resolveClampedTargetSets(
  initialTargetSets: number,
  lookupKey: string,
  isPureCardioOrTimed: boolean,
  mode: PrescriptionMode,
  ctx: NormalizeExerciseContext,
): number {
  if (!ctx.applyPrescriptionClamps || !ctx.isDeloadTurn || isPureCardioOrTimed) {
    return initialTargetSets;
  }

  const plannedSets = ctx.plannedSetsLookup?.get(lookupKey);
  if (plannedSets === undefined) return initialTargetSets;

  const expectedDeloadSets = computeDeloadTargetSets(plannedSets);

  if (mode === "standard") {
    if (initialTargetSets !== expectedDeloadSets) {
      if (ctx.deloadAdjustedRef) ctx.deloadAdjustedRef.adjusted = true;
      return expectedDeloadSets;
    }
    return initialTargetSets;
  }

  if (mode === "pain_modified") {
    if (initialTargetSets > expectedDeloadSets) {
      if (ctx.deloadAdjustedRef) ctx.deloadAdjustedRef.adjusted = true;
      return expectedDeloadSets;
    }
    return initialTargetSets;
  }

  // user_override: cap at base working sets so deload never inflates volume above base plan.
  if (initialTargetSets > plannedSets) {
    if (ctx.deloadAdjustedRef) ctx.deloadAdjustedRef.adjusted = true;
    return plannedSets;
  }
  return initialTargetSets;
}

function resolveTargetRpe(
  initialTargetRpe: number | undefined,
  isResistanceExercise: boolean,
  mode: PrescriptionMode,
  ctx: NormalizeExerciseContext,
): number | undefined {
  if (initialTargetRpe == null) {
    if (!isResistanceExercise) return undefined;
    return ctx.isDeloadTurn ? 6.5 : ctx.isInPostDeloadReentry ? 7.5 : 8.5;
  }

  const normalizedInputRpe = Math.max(6, Math.min(10, Math.round(initialTargetRpe * 2) / 2));
  if (ctx.applyPrescriptionClamps && ctx.isDeloadTurn && isResistanceExercise) {
    const cap = mode === "user_override" ? 8.5 : 6.5;
    const cappedRpe = Math.min(cap, normalizedInputRpe);
    if (cappedRpe < normalizedInputRpe && ctx.deloadAdjustedRef) {
      ctx.deloadAdjustedRef.adjusted = true;
    }
    return cappedRpe;
  }
  return normalizedInputRpe;
}

function normalizeExerciseParameters<
  T extends {
    exerciseName: string;
    targetSets: number;
    targetMetric?: DeloadTargetMetric;
    targetRepsMin?: number;
    targetRepsMax?: number;
    targetDurationSeconds?: number;
    targetDistanceMeters?: number;
    loadType?: DeloadLoadType;
    targetWeightKg?: number;
    targetRpe?: number;
    restSeconds?: number;
    supersetId?: string;
    isMetabolicProtocol?: boolean;
    prescriptionMode?: PrescriptionMode;
    primaryMuscle?: string;
    secondaryMuscles?: Array<{ muscleGroup: string; contribution?: number }>;
    movementPattern?: ExerciseMovementPattern;
    equipmentType?: DeloadStepMetadata["equipmentType"];
    isPairedDumbbell?: boolean;
    isUnilateral?: boolean;
  },
>(rawEx: T, ctx: NormalizeExerciseContext): T {
  const ex = { ...rawEx };
  const lookupKey = normalizeExerciseLookupKey(ex.exerciseName);
  const progression = ctx.progressionLookup.get(lookupKey);
  const mode: PrescriptionMode = ex.prescriptionMode ?? "standard";

  const normalizedSsId = ex.supersetId?.trim().toUpperCase();
  const isInValidSuperset = Boolean(normalizedSsId && ctx.validSupersetIds?.has(normalizedSsId));
  if (ex.supersetId && !isInValidSuperset) {
    delete ex.supersetId;
  }

  const nextLoad = resolveClampedLoad(
    ex.exerciseName,
    ex.loadType,
    ex.targetWeightKg,
    {
      equipmentType: ex.equipmentType,
      movementPattern: ex.movementPattern,
      isPairedDumbbell: ex.isPairedDumbbell,
      isUnilateral: ex.isUnilateral,
    },
    progression,
    mode,
    ctx,
  );

  const exWithLoad = {
    ...ex,
    ...(nextLoad.loadType !== undefined ? { loadType: nextLoad.loadType } : {}),
    targetWeightKg: nextLoad.targetWeightKg,
  };
  const isCardioOrMobility = isCardioOrMobilityExercise(exWithLoad);
  const isResistanceExercise = isResistanceTargetExercise(exWithLoad);

  const targetSets = resolveClampedTargetSets(
    ex.targetSets,
    lookupKey,
    isCardioOrMobility,
    mode,
    ctx,
  );

  const targetRpe = resolveTargetRpe(ex.targetRpe, isResistanceExercise, mode, ctx);

  let restSeconds = ex.restSeconds;
  if (!ex.isMetabolicProtocol) {
    const repCeiling = ex.targetRepsMax ?? ex.targetRepsMin;
    const isLoadedNonRep =
      exWithLoad.loadType === "external" ||
      exWithLoad.loadType === "weighted_bodyweight" ||
      hasExternalTargetWeight(exWithLoad);
    if (repCeiling != null && repCeiling > 0) {
      restSeconds = clampRestSeconds(
        repCeiling,
        restSeconds,
        isLikelyIsolationExercise(ex, progression),
        isInValidSuperset,
      );
    } else if (isLoadedNonRep && !isCardioOrMobility) {
      // Loaded carries and weighted isometric holds still require structured hypertrophy rest bounds.
      restSeconds = clampRestSeconds(
        10,
        restSeconds,
        isLikelyIsolationExercise(ex, progression),
        isInValidSuperset,
      );
    } else if (
      !isCardioOrMobility &&
      (ex.targetMetric === "duration" ||
        (ex.targetDurationSeconds != null && ex.targetDurationSeconds > 0))
    ) {
      // Unweighted isometric resistance holds (Plank, Side Plank, Wall Sit, Dead Hang) use isolation hypertrophy rest bounds.
      restSeconds = clampRestSeconds(10, restSeconds, true, isInValidSuperset);
    }
  }

  const { targetWeightKg: _oldWeight, ...restEx } = ex;
  return {
    ...restEx,
    targetSets,
    ...(nextLoad.loadType !== undefined ? { loadType: nextLoad.loadType } : {}),
    ...(nextLoad.targetWeightKg !== undefined ? { targetWeightKg: nextLoad.targetWeightKg } : {}),
    targetRpe,
    restSeconds,
  } as T;
}

export function normalizePlanSessions(sessions: PlannedSession[]): PlannedSession[] {
  const countByWeek = new Map<number, number>();
  const normalized: PlannedSession[] = [];

  for (const session of sessions) {
    const count = countByWeek.get(session.weekNumber) ?? 0;
    if (count >= 7) continue;
    countByWeek.set(session.weekNumber, count + 1);
    normalized.push(session);
  }

  return normalized.sort((a, b) => a.weekNumber - b.weekNumber);
}

function buildSlotMap(sessions: readonly PlannedSession[]): Map<string, PlannedSession> {
  const map = new Map<string, PlannedSession>();
  for (const { session, ordinal } of withSessionOrdinals(sessions)) {
    map.set(resolveSessionSlotId(session, ordinal), session);
  }
  return map;
}

const STRUCTURAL_OVERLAP_THRESHOLD = 0.5;

export function isStructuralReplacement(
  cycleWeeks: number,
  normalizedSessions: PlannedSession[],
  activePlan?: CoachActionRequestDto["activePlan"],
): boolean {
  if (!activePlan) return false;
  if (cycleWeeks !== activePlan.cycleWeeks) return true;
  if (normalizedSessions.length !== activePlan.sessions.length) return true;

  const nextBySlot = buildSlotMap(normalizedSessions);
  const activeBySlot = buildSlotMap(activePlan.sessions);
  if (nextBySlot.size !== activeBySlot.size) return true;

  let matched = 0;
  let totalMax = 0;
  for (const [slotId, nextSlot] of nextBySlot.entries()) {
    const activeSlot = activeBySlot.get(slotId);
    if (!activeSlot) return true;

    const nextNames = new Set(
      nextSlot.exercises.map((ex) => normalizeExerciseLookupKey(ex.exerciseName)).filter(Boolean),
    );
    const activeNames = new Set(
      activeSlot.exercises.map((ex) => normalizeExerciseLookupKey(ex.exerciseName)).filter(Boolean),
    );
    const slotMax = Math.max(nextNames.size, activeNames.size);
    if (slotMax === 0) continue;

    let slotMatched = 0;
    for (const name of nextNames) {
      if (activeNames.has(name)) slotMatched++;
    }
    matched += slotMatched;
    totalMax += slotMax;
  }

  return totalMax > 0 && matched / totalMax < STRUCTURAL_OVERLAP_THRESHOLD;
}

function restoreLeakedBaseWeight(
  ex: PlannedExercise,
  progression: ExerciseProgressionDto | undefined,
  activePlannedKg: number | undefined,
): number | undefined {
  if (ex.loadType === "bodyweight" || ex.loadType === "none") return undefined;
  const parsedKg = ex.targetWeightKg;
  if (parsedKg == null || parsedKg <= 0) return parsedKg;

  const { deloadTargetKg, baseWorkingKg } = resolveDeloadWeightTargets(
    {
      equipmentType: ex.equipmentType,
      movementPattern: ex.movementPattern,
      isPairedDumbbell: ex.isPairedDumbbell,
      isUnilateral: ex.isUnilateral,
    },
    progression,
    activePlannedKg,
    ex.loadType === "weighted_bodyweight",
  );
  if (
    deloadTargetKg !== null &&
    deloadTargetKg < baseWorkingKg - 0.01 &&
    Math.abs(parsedKg - deloadTargetKg) <= 0.51
  ) {
    return baseWorkingKg;
  }

  return parsedKg;
}

function restoreBasePlanDeloadLeaks(
  ex: PlannedExercise,
  progression: ExerciseProgressionDto | undefined,
  activePlanSetsLookup: ReadonlyMap<string, number>,
  activePlanWeightLookup: ReadonlyMap<string, PlannedWeightEntry>,
): PlannedExercise {
  if (!isResistanceTargetExercise(ex)) return ex;
  const mode: PrescriptionMode = ex.prescriptionMode ?? "standard";

  let nextEx = ex;
  if (nextEx.targetRpe != null && nextEx.targetRpe <= 6.5) {
    nextEx = { ...nextEx, targetRpe: 8.5 };
  }

  const key = normalizeExerciseLookupKey(nextEx.exerciseName);
  const activePlannedSets = activePlanSetsLookup.get(key);
  if (
    mode === "standard" &&
    activePlannedSets != null &&
    activePlannedSets > nextEx.targetSets &&
    nextEx.targetSets === computeDeloadTargetSets(activePlannedSets)
  ) {
    nextEx = { ...nextEx, targetSets: activePlannedSets };
  }

  const restoredWeightKg = restoreLeakedBaseWeight(
    nextEx,
    progression,
    activePlanWeightLookup.get(key)?.kg,
  );
  if (restoredWeightKg !== nextEx.targetWeightKg) {
    nextEx = { ...nextEx, targetWeightKg: restoredWeightKg };
  }

  return nextEx;
}

function backfillRecommendedWorkout(
  rawPlan: NonNullable<CoachingAdvice["trainingPlan"]>,
  completedSessionKeys: ReadonlySet<string>,
  activePlan?: CoachActionRequestDto["activePlan"],
) {
  if (rawPlan.sessions.length === 0) return undefined;

  const validCycleWeeks = Math.max(1, Math.min(4, rawPlan.cycleWeeks || 2));
  const sorted = normalizePlanSessions(rawPlan.sessions);
  const effectiveCompletedKeys = isStructuralReplacement(validCycleWeeks, sorted, activePlan)
    ? new Set<string>()
    : completedSessionKeys;

  const matchingSession =
    withSessionOrdinals(sorted).find(
      ({ session, ordinal }) => !effectiveCompletedKeys.has(resolveSessionSlotId(session, ordinal)),
    )?.session ?? sorted[0];

  if (!matchingSession || matchingSession.exercises.length === 0) return undefined;
  return matchingSession.exercises.map((ex) => ({ ...ex }));
}

interface LookupPlanInput {
  sessions: PlannedSession[];
  nextUncompletedSessionKey?: string;
}

function recordPlanLookups(
  plan: LookupPlanInput | null | undefined,
  completedSessionKeys: ReadonlySet<string>,
  plannedSetsLookup: Map<string, number>,
  plannedWeightLookup: Map<string, PlannedWeightEntry>,
): void {
  if (!plan?.sessions?.length) return;

  const recordSession = (session: PlannedSession) => {
    for (const ex of session.exercises) {
      const key = normalizeExerciseLookupKey(ex.exerciseName);
      plannedSetsLookup.set(key, ex.targetSets);
      if (
        (ex.loadType === "external" || ex.loadType === "weighted_bodyweight" || !ex.loadType) &&
        typeof ex.targetWeightKg === "number" &&
        Number.isFinite(ex.targetWeightKg) &&
        ex.targetWeightKg > 0
      ) {
        plannedWeightLookup.set(key, { kg: ex.targetWeightKg, loadType: ex.loadType });
      }
    }
  };

  for (const session of plan.sessions) {
    recordSession(session);
  }

  const sessionsWithOrdinal = withSessionOrdinals(plan.sessions);

  const targetSession =
    sessionsWithOrdinal.find(
      ({ session, ordinal }) =>
        Boolean(plan.nextUncompletedSessionKey) &&
        resolveSessionSlotId(session, ordinal) === plan.nextUncompletedSessionKey,
    )?.session ??
    sessionsWithOrdinal.find(
      ({ session, ordinal }) => !completedSessionKeys.has(resolveSessionSlotId(session, ordinal)),
    )?.session ??
    plan.sessions[0];

  if (targetSession) {
    recordSession(targetSession);
  }
}

function buildPlannedLookups(
  activePlan?: CoachActionRequestDto["activePlan"],
  overridePlan?: {
    cycleWeeks?: number;
    sessions: PlannedSession[];
    nextUncompletedSessionKey?: string;
  } | null,
  completedSessionKeys: ReadonlySet<string> = new Set(),
  sessionSelection?: SessionSelectionMode,
): {
  plannedSetsLookup: Map<string, number>;
  plannedWeightLookup: Map<string, PlannedWeightEntry>;
} {
  const plannedSetsLookup = new Map<string, number>();
  const plannedWeightLookup = new Map<string, PlannedWeightEntry>();
  if (sessionSelection !== "off_plan" || overridePlan?.sessions?.length) {
    recordPlanLookups(activePlan, completedSessionKeys, plannedSetsLookup, plannedWeightLookup);
  }
  if (overridePlan?.sessions?.length) {
    const validCycleWeeks = Math.max(1, Math.min(4, overridePlan.cycleWeeks || 2));
    const overrideCompletedKeys = isStructuralReplacement(
      validCycleWeeks,
      overridePlan.sessions,
      activePlan,
    )
      ? new Set<string>()
      : completedSessionKeys;
    recordPlanLookups(overridePlan, overrideCompletedKeys, plannedSetsLookup, plannedWeightLookup);
  }
  return { plannedSetsLookup, plannedWeightLookup };
}

export function postProcessCoachingAdvice(
  parsedCoachingAdvice: CoachingAdvice,
  phase: WorkoutPhase,
  deloadStatus: DeloadStatus,
  completedSessionKeys: ReadonlySet<string> = new Set(),
  activePlan?: CoachActionRequestDto["activePlan"],
  context?: PostProcessContext,
): CoachingAdvice {
  const cleaned: CoachingAdvice = structuredClone(parsedCoachingAdvice);
  const progressionLookup = new Map<string, ExerciseProgressionDto>();
  if (context?.e1rm) {
    for (const [name, entry] of Object.entries(context.e1rm)) {
      if (entry.progression) {
        progressionLookup.set(normalizeExerciseLookupKey(name), entry.progression);
      }
    }
  }

  if (phase === "post-workout") {
    delete cleaned.recommendedWorkout;
  }

  const isInPostDeloadReentry = context?.isInPostDeloadReentry === true;
  if (deloadStatus === "active") {
    if (cleaned.deloadProposal) {
      context?.overridesOut?.push({
        kind: "deload_strip",
        reasonCode: "active_deload",
      });
    }
    delete cleaned.deloadProposal;
  } else if (
    context?.mode === "planning" ||
    (isInPostDeloadReentry && !hasExplicitUserQuestion(context?.question))
  ) {
    delete cleaned.deloadProposal;
  }

  const isDeloadTurn = deloadStatus === "active";
  let wasBackfilledFromPlan = false;

  if (cleaned.trainingPlan?.sessions) {
    const { plannedSetsLookup: activePlanSetsLookup, plannedWeightLookup: activePlanWeightLookup } =
      buildPlannedLookups(activePlan, undefined, completedSessionKeys);

    // Hard base-plan invariant: persisted TrainingPlan always stores normal working targets (RPE 8.5 fallback), never deload reductions.
    cleaned.trainingPlan.sessions = normalizePlanSessions(cleaned.trainingPlan.sessions).map(
      (session) => {
        const validSupersetIds = collectValidSupersetIds(session.exercises);
        return {
          ...session,
          exercises: session.exercises.map((ex) => {
            const normalized = normalizeExerciseParameters(ex, {
              isDeloadTurn: false,
              isInPostDeloadReentry: false,
              progressionLookup,
              validSupersetIds,
              applyPrescriptionClamps: false,
            });
            if (!isDeloadTurn) return normalized;
            const progression = progressionLookup.get(
              normalizeExerciseLookupKey(normalized.exerciseName),
            );
            return restoreBasePlanDeloadLeaks(
              normalized,
              progression,
              activePlanSetsLookup,
              activePlanWeightLookup,
            );
          }),
        };
      },
    );

    if (context?.mode === "execution") {
      // Unconfirmed execution-mode PlanProposal must never backfill or hijack HomeTab's recommendedWorkout (ADR-0008).
      delete cleaned.recommendedWorkout;
    } else if (phase === "planning" && cleaned.recommendedWorkout === undefined) {
      const backfilled = backfillRecommendedWorkout(
        cleaned.trainingPlan,
        completedSessionKeys,
        activePlan,
      );
      if (backfilled) {
        cleaned.recommendedWorkout = backfilled;
        wasBackfilledFromPlan = true;
      }
    }
  }

  if (Array.isArray(cleaned.recommendedWorkout)) {
    const workoutExercises = cleaned.recommendedWorkout.filter(
      (ex): ex is NonNullable<typeof ex> => typeof ex === "object" && ex !== null,
    );
    const validWorkoutSupersetIds = collectValidSupersetIds(workoutExercises);
    const { plannedSetsLookup, plannedWeightLookup } = buildPlannedLookups(
      activePlan,
      cleaned.trainingPlan,
      completedSessionKeys,
      context?.sessionSelection,
    );
    const deloadAdjustedRef =
      isDeloadTurn && !wasBackfilledFromPlan ? { adjusted: false } : undefined;

    cleaned.recommendedWorkout = workoutExercises.map((ex) =>
      normalizeExerciseParameters(ex, {
        isDeloadTurn,
        isInPostDeloadReentry,
        progressionLookup,
        validSupersetIds: validWorkoutSupersetIds,
        plannedSetsLookup,
        plannedWeightLookup,
        applyPrescriptionClamps: true,
        overridesOut: context?.overridesOut,
        deloadAdjustedRef,
      }),
    );

    if (deloadAdjustedRef?.adjusted) {
      cleaned.deloadAdjusted = true;
    }
  }

  return cleaned;
}
