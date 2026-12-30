import type { BetaEvalGuardrailOverride } from "../_shared/betaEvalLog.ts";
import {
  computeDeloadLoadKg,
  computeDeloadTargetSets,
  computeFallbackDeloadLoadKg,
  formatClampedTargetWeight,
  hasExternalTargetWeight,
  isPureCardioOrTimedExercise,
  normalizeExerciseLookupKey,
  parseNumericTargetWeightKg,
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

export function isDuration(reps?: string): boolean {
  if (!reps) return false;
  const lower = reps.toLowerCase();
  return (
    lower.includes("sec") ||
    lower.includes("min") ||
    lower.includes("hr") ||
    lower.includes("time") ||
    lower.includes("hold") ||
    /^[\d\s.,-]+s$/.test(lower)
  );
}

export function parseFirstRep(targetReps?: string): number | undefined {
  if (!targetReps) return undefined;
  const rangeMatch = targetReps.match(/(\d+)\s*-\s*(\d+)/);
  if (rangeMatch?.[2]) return Number.parseInt(rangeMatch[2], 10);
  const singleMatch = targetReps.match(/(\d+)/);
  return singleMatch?.[1] ? Number.parseInt(singleMatch[1], 10) : undefined;
}

export function splitReps(reps?: string): { value: string; unit: string } {
  if (!reps) return { value: "", unit: "" };
  const match = reps.match(/^([\d\s.,-]+)(.*)$/);
  if (match?.[1] && match[1].trim() !== "") {
    return { value: match[1].trim(), unit: (match[2] ?? "").trim() };
  }
  return { value: reps, unit: "" };
}

export function upcastLegacyExercise<
  T extends { targetReps?: string; targetDurationSeconds?: number; targetDistanceMeters?: number },
>(ex: T): T {
  if (!ex.targetReps) return ex;
  if (ex.targetDurationSeconds != null || ex.targetDistanceMeters != null) return ex;

  const lower = ex.targetReps.toLowerCase().trim();
  if (/m$/.test(lower) && !lower.includes("min") && !lower.includes("time")) {
    const distance = parseFirstRep(ex.targetReps);
    if (distance !== undefined && distance > 0) {
      return { ...ex, targetDistanceMeters: distance, targetReps: undefined };
    }
  }

  if (isDuration(ex.targetReps)) {
    const parsed = parseFirstRep(ex.targetReps);
    if (parsed !== undefined && parsed > 0) {
      const unit = splitReps(ex.targetReps).unit.toLowerCase();
      const durationSeconds = Math.round(
        unit.includes("hr") ? parsed * 3600 : unit.includes("min") ? parsed * 60 : parsed,
      );
      if (durationSeconds > 0) {
        return { ...ex, targetDurationSeconds: durationSeconds, targetReps: undefined };
      }
    }
  }

  return ex;
}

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

const SKEPTICAL_QUESTION_RE =
  /\b(?:why|warum|wieso|weshalb|should i|sollte ich|isn'?t|ist das nicht|bist du sicher|are you sure)\b/i;
const NEGATION_REJECT_RE = /\b(?:not|don't|dont|never|no|nicht|kein\w*)\b/i;
const DELOAD_TERM_RE = /\bdeload\w*\b/i;
const STANDALONE_NEGATION_RE = /^(?:no|nope|nah|nein|nö)\b/i;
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

/** Safety guard preventing accidental auto-activation of `startDeload: true` on negated or skeptical questions. */
export function isNegatedOrSkepticalDeloadQuestion(question?: string | null): boolean {
  const extracted = extractHumanUserQuestion(question);
  if (!extracted) return false;
  if (SKEPTICAL_QUESTION_RE.test(extracted) || STANDALONE_NEGATION_RE.test(extracted)) return true;
  return extracted
    .split(/[.!?;,\n]+/)
    .some((clause) => DELOAD_TERM_RE.test(clause) && NEGATION_REJECT_RE.test(clause));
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
  if (maxRep <= 20) return { minRest: 45, maxRest: 90 };
  return { minRest: 15, maxRest: 45 };
}

function clampRestSeconds(
  targetReps: string | number | undefined,
  currentRestSeconds?: number | null,
  isIsolation = false,
  isInValidSuperset = false,
): number {
  if (targetReps === undefined || targetReps === null) {
    return currentRestSeconds ?? (isInValidSuperset ? 60 : 120);
  }

  const maxRep = Math.max(...(String(targetReps).match(/\d+/g) || []).map(Number), 0);
  if (maxRep <= 0) {
    return currentRestSeconds ?? (isInValidSuperset ? 60 : 120);
  }

  const { minRest, maxRest } = resolveRestBounds(maxRep, isIsolation, isInValidSuperset);
  if (typeof currentRestSeconds !== "number") return minRest;
  return Math.max(minRest, Math.min(maxRest, currentRestSeconds));
}

interface PlannedWeightEntry {
  kg: number;
  rawWeight?: string;
}

interface NormalizeExerciseContext {
  startingDeload: boolean;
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
  targetReps?: string;
  targetDurationSeconds?: number;
  targetDistanceMeters?: number;
  targetWeight?: string;
}): boolean {
  return (
    !isPureCardioOrTimedExercise(ex) &&
    (Boolean(ex.targetReps) || hasExternalTargetWeight(ex.targetWeight))
  );
}

function resolveProgressionDeloadKg(
  exerciseName: string,
  progression: ExerciseProgressionDto,
): number {
  if (progression.action === "deload") return progression.prescribedWeightKg;
  const stepKg =
    progression.stepKg || resolveFallbackDeloadStepKg(exerciseName, progression.lastWeightKg);
  return computeDeloadLoadKg(progression.lastWeightKg, stepKg);
}

function resolveDeloadWeightTargets(
  exerciseName: string,
  progression: ExerciseProgressionDto | undefined,
  plannedKg: number | undefined,
  startingDeload: boolean,
): { deloadTargetKg: number; baseWorkingKg: number } {
  if (
    progression &&
    progression.lastWeightKg > 0 &&
    (progression.action === "deload" || startingDeload)
  ) {
    return {
      deloadTargetKg: resolveProgressionDeloadKg(exerciseName, progression),
      baseWorkingKg: progression.lastWeightKg,
    };
  }
  if (!progression && plannedKg && plannedKg > 0) {
    return {
      deloadTargetKg: computeFallbackDeloadLoadKg(exerciseName, plannedKg),
      baseWorkingKg: plannedKg,
    };
  }
  return { deloadTargetKg: 0, baseWorkingKg: 0 };
}

function recordDeloadWeightAdjustment(
  exerciseName: string,
  originalKg: number,
  clampedKg: number,
  rawWeight: string | undefined,
  ctx: NormalizeExerciseContext,
): string {
  ctx.overridesOut?.push({
    exerciseName,
    originalWeightKg: originalKg,
    clampedWeightKg: clampedKg,
    action: "deload",
    reasonCode: "active_deload",
  });
  if (ctx.deloadAdjustedRef) ctx.deloadAdjustedRef.adjusted = true;
  return formatClampedTargetWeight(rawWeight, clampedKg);
}

function applyDeloadWeightPolicy(
  exerciseName: string,
  targetWeight: string | undefined,
  parsedKg: number,
  deloadTargetKg: number,
  baseWorkingKg: number,
  mode: PrescriptionMode,
  ctx: NormalizeExerciseContext,
): string | undefined {
  if (deloadTargetKg <= 0) return targetWeight;

  if (mode === "standard") {
    if (Math.abs(parsedKg - deloadTargetKg) > 0.01) {
      return recordDeloadWeightAdjustment(
        exerciseName,
        parsedKg,
        deloadTargetKg,
        targetWeight,
        ctx,
      );
    }
    return targetWeight;
  }

  if (mode === "pain_modified") {
    if (parsedKg > deloadTargetKg + 0.01) {
      return recordDeloadWeightAdjustment(
        exerciseName,
        parsedKg,
        deloadTargetKg,
        targetWeight,
        ctx,
      );
    }
    return targetWeight;
  }

  // user_override: allow custom sets/weight up to regular pre-deload / base-plan working load.
  if (baseWorkingKg > 0 && parsedKg > baseWorkingKg + 0.01) {
    return recordDeloadWeightAdjustment(exerciseName, parsedKg, baseWorkingKg, targetWeight, ctx);
  }
  return targetWeight;
}

function resolveClampedTargetWeight(
  exerciseName: string,
  targetWeight: string | undefined,
  progression: ExerciseProgressionDto | undefined,
  mode: PrescriptionMode,
  ctx: NormalizeExerciseContext,
): string | undefined {
  if (!ctx.applyPrescriptionClamps) return targetWeight;

  const plannedEntry = ctx.plannedWeightLookup?.get(normalizeExerciseLookupKey(exerciseName));

  if (ctx.isDeloadTurn) {
    const { deloadTargetKg, baseWorkingKg } = resolveDeloadWeightTargets(
      exerciseName,
      progression,
      plannedEntry?.kg,
      ctx.startingDeload,
    );
    if (!targetWeight?.trim()) {
      if (mode !== "standard" || deloadTargetKg <= 0) return targetWeight;
      if (ctx.deloadAdjustedRef) ctx.deloadAdjustedRef.adjusted = true;
      return formatClampedTargetWeight(plannedEntry?.rawWeight, deloadTargetKg);
    }
    const parsedKg = parseNumericTargetWeightKg(targetWeight);
    if (parsedKg === null) return targetWeight;
    return applyDeloadWeightPolicy(
      exerciseName,
      targetWeight,
      parsedKg,
      deloadTargetKg,
      baseWorkingKg,
      mode,
      ctx,
    );
  }

  const parsedKg = parseNumericTargetWeightKg(targetWeight);
  if (parsedKg === null || !progression) return targetWeight;

  const allowIncreaseBeyondPrescribed =
    mode === "user_override" || (mode === "standard" && progression.allowWeightIncrease);
  if (allowIncreaseBeyondPrescribed || parsedKg <= progression.prescribedWeightKg + 0.01) {
    return targetWeight;
  }

  ctx.overridesOut?.push({
    exerciseName,
    originalWeightKg: parsedKg,
    clampedWeightKg: progression.prescribedWeightKg,
    action: progression.action,
    reasonCode: progression.reasonCode,
  });
  return formatClampedTargetWeight(targetWeight, progression.prescribedWeightKg);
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
    targetReps?: string;
    targetDurationSeconds?: number;
    targetDistanceMeters?: number;
    targetWeight?: string;
    targetRpe?: number;
    restSeconds?: number;
    supersetId?: string;
    isMetabolicProtocol?: boolean;
    prescriptionMode?: PrescriptionMode;
    primaryMuscle?: string;
    secondaryMuscles?: Array<{ muscleGroup: string; contribution?: number }>;
    movementPattern?: ExerciseMovementPattern;
  },
>(rawEx: T, ctx: NormalizeExerciseContext): T {
  const ex = upcastLegacyExercise({ ...rawEx });
  const lookupKey = normalizeExerciseLookupKey(ex.exerciseName);
  const progression = ctx.progressionLookup.get(lookupKey);
  const mode: PrescriptionMode = ex.prescriptionMode ?? "standard";

  const normalizedSsId = ex.supersetId?.trim().toUpperCase();
  const isInValidSuperset = Boolean(normalizedSsId && ctx.validSupersetIds?.has(normalizedSsId));
  if (ex.supersetId && !isInValidSuperset) {
    delete ex.supersetId;
  }

  const targetWeight = resolveClampedTargetWeight(
    ex.exerciseName,
    ex.targetWeight,
    progression,
    mode,
    ctx,
  );

  const isPureCardioOrTimed = isPureCardioOrTimedExercise({
    ...ex,
    targetWeight,
  });
  const isResistanceExercise = isResistanceTargetExercise({
    ...ex,
    targetWeight,
  });

  const targetSets = resolveClampedTargetSets(
    ex.targetSets,
    lookupKey,
    isPureCardioOrTimed,
    mode,
    ctx,
  );

  const targetRpe = resolveTargetRpe(ex.targetRpe, isResistanceExercise, mode, ctx);

  let restSeconds = ex.restSeconds;
  if (ex.targetReps && !ex.isMetabolicProtocol) {
    restSeconds = clampRestSeconds(
      ex.targetReps,
      restSeconds,
      isLikelyIsolationExercise(ex, progression),
      isInValidSuperset,
    );
  }

  return {
    ...ex,
    targetSets,
    ...(targetWeight !== undefined ? { targetWeight } : {}),
    targetRpe,
    restSeconds,
  };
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
  startingDeload: boolean,
  activePlannedKg: number | undefined,
): string | undefined {
  const parsedKg = parseNumericTargetWeightKg(ex.targetWeight);
  if (parsedKg === null) return ex.targetWeight;

  const { deloadTargetKg, baseWorkingKg } = resolveDeloadWeightTargets(
    ex.exerciseName,
    progression,
    activePlannedKg,
    startingDeload,
  );
  if (
    deloadTargetKg > 0 &&
    deloadTargetKg < baseWorkingKg - 0.01 &&
    Math.abs(parsedKg - deloadTargetKg) <= 0.51
  ) {
    return formatClampedTargetWeight(ex.targetWeight, baseWorkingKg);
  }

  return ex.targetWeight;
}

function restoreBasePlanDeloadLeaks(
  ex: PlannedExercise,
  progression: ExerciseProgressionDto | undefined,
  startingDeload: boolean,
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

  const restoredWeight = restoreLeakedBaseWeight(
    nextEx,
    progression,
    startingDeload,
    activePlanWeightLookup.get(key)?.kg,
  );
  if (restoredWeight !== nextEx.targetWeight) {
    nextEx = { ...nextEx, targetWeight: restoredWeight };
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
      const parsedKg = parseNumericTargetWeightKg(ex.targetWeight);
      if (parsedKg != null && parsedKg > 0) {
        plannedWeightLookup.set(key, { kg: parsedKg, rawWeight: ex.targetWeight });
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

  let deloadStripReason:
    | "active_deload"
    | "unsolicited_start_deload"
    | "negated_or_skeptical_deload"
    | null = null;
  if (deloadStatus === "active") {
    deloadStripReason = "active_deload";
  } else if (!hasExplicitUserQuestion(context?.question)) {
    deloadStripReason = "unsolicited_start_deload";
  } else if (isNegatedOrSkepticalDeloadQuestion(context?.question)) {
    deloadStripReason = "negated_or_skeptical_deload";
  }

  if (deloadStripReason) {
    if (cleaned.startDeload === true) {
      context?.overridesOut?.push({
        kind: "deload_strip",
        reasonCode: deloadStripReason,
      });
    }
    delete cleaned.startDeload;
  }

  const startingDeload = cleaned.startDeload === true;
  const isDeloadTurn = deloadStatus === "active" || startingDeload;
  const isInPostDeloadReentry = context?.isInPostDeloadReentry === true;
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
              startingDeload: false,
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
              startingDeload,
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
        startingDeload,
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
