import type { BetaEvalGuardrailOverride } from "../_shared/betaEvalLog.ts";
import type {
  CoachActionRequestDto,
  CoachingAdvice,
  DeloadStatus,
  PlannedSession,
  WorkoutPhase,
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
  e1rm?: CoachActionRequestDto["insights"]["e1rm"];
  question?: string;
  isInPostDeloadReentry?: boolean;
  overridesOut?: GuardrailOverride[];
}

type ExerciseProgressionDto = NonNullable<
  CoachActionRequestDto["insights"]["e1rm"][string]["progression"]
>;

const EXPLICIT_HEAVIER_EN_RE =
  /(?:make|go|bump|put|increase|add|set|use|want)\b.{0,40}\b(?:heavier|more weight|higher weight)/i;
const EXPLICIT_HEAVIER_DE_RE =
  /(?:(?:mach\w*|geh\w*|pack\w*|erh[öo]h\w*|steiger\w*|nimm\w*|will|m[öo]chte|setz\w*).{0,40}(?:schwerer|mehr gewicht|h[öo]heres gewicht)|(?:schwerer|mehr gewicht|h[öo]heres gewicht).{0,25}(?:mach\w*|geh\w*|pack\w*|erh[öo]h\w*|steiger\w*|nehmen|setzen|bitte|\?|$))/i;
const SKEPTICAL_QUESTION_RE =
  /\b(?:why|warum|wieso|weshalb|should i|sollte ich|isn'?t|ist das nicht|bist du sicher|are you sure)\b/i;
const POLITE_REQUEST_RE =
  /\b(?:can|could|may|shall|kann|kannst|k[öo]nn(?:en|test|ten)|darf|wollen)\s+(?:i|we|you|ich|wir|du)\b/i;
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

/** True when a user message rejects, negates, or questions starting a deload rather than consenting to it. */
export function isNegatedOrSkepticalDeloadQuestion(question?: string | null): boolean {
  const extracted = extractHumanUserQuestion(question);
  if (!extracted) return false;
  if (SKEPTICAL_QUESTION_RE.test(extracted) || STANDALONE_NEGATION_RE.test(extracted)) return true;
  return extracted
    .split(/[.!?;,\n]+/)
    .some((clause) => DELOAD_TERM_RE.test(clause) && NEGATION_REJECT_RE.test(clause));
}
const EXACT_BODYWEIGHT_TARGET_RE = /^(?:bodyweight|bw|körpergewicht|eigengewicht|eigengew\.?)$/i;
const WEIGHTED_BODYWEIGHT_TARGET_RE =
  /^(?:bodyweight|bw|körpergewicht|eigengewicht|eigengew\.?)\s*\+\s*(\d+(?:[.,]\d+)?)/i;
const PAIR_WEIGHT_RE = /^2\s*[×x*]\s*(\d+(?:[.,]\d+)?)/i;
const RANGE_WEIGHT_RE = /(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)/;
const ISOLATION_NAME_RE =
  /(?:curls?|lateral raises?|seitheben|flys?|flyes|butterfly|pec deck|pushdowns?|tricep extensions?|trizepsdr[üu]cken|skull crushers?|french press|leg curls?|beinbeuger|leg extensions?|beinstrecker|calf raises?|wadenheben|face pulls?|shrugs?|kickbacks?|rear delts?|front raises?|frontheben)\b/i;

/** Returns true when the athlete explicitly requests (or politely asks for) heavier weight, rejecting skeptical questions and negations. */
export function userExplicitlyRequestedHeavierWeight(question?: string): boolean {
  if (!question) return false;
  const trimmed = question.trim();
  if (!trimmed) return false;
  if (SKEPTICAL_QUESTION_RE.test(trimmed) || NEGATION_REJECT_RE.test(trimmed)) return false;
  if (trimmed.includes("?") && !POLITE_REQUEST_RE.test(trimmed)) return false;
  return EXPLICIT_HEAVIER_EN_RE.test(trimmed) || EXPLICIT_HEAVIER_DE_RE.test(trimmed);
}

function normalizeExerciseLookupKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Scopes an explicit heavier-weight request to the most specific named exercises when specific exercises are mentioned. */
export function isHeavierOverrideAllowedForExercise(
  question: string | undefined,
  exerciseName: string,
  knownExerciseNames: readonly string[],
): boolean {
  if (!userExplicitlyRequestedHeavierWeight(question) || !question) return false;
  const qLower = normalizeExerciseLookupKey(question);
  const rawMentioned = knownExerciseNames
    .map((name) => normalizeExerciseLookupKey(name))
    .filter((key) => key.length >= 3 && qLower.includes(key));
  if (rawMentioned.length === 0) return true;

  const specificMentioned = rawMentioned.filter(
    (key) => !rawMentioned.some((other) => other !== key && other.includes(key)),
  );
  const targetKey = normalizeExerciseLookupKey(exerciseName);
  return specificMentioned.includes(targetKey);
}

function parseNumericTargetWeightKg(targetWeight?: string): number | null {
  if (!targetWeight) return null;
  const trimmed = targetWeight.trim();
  if (!trimmed || EXACT_BODYWEIGHT_TARGET_RE.test(trimmed)) return null;

  const bwPlusMatch = trimmed.match(WEIGHTED_BODYWEIGHT_TARGET_RE);
  if (bwPlusMatch?.[1]) {
    const addedKg = Number.parseFloat(bwPlusMatch[1].replace(",", "."));
    return Number.isFinite(addedKg) && addedKg > 0 ? addedKg : null;
  }

  const pairMatch = trimmed.match(PAIR_WEIGHT_RE);
  if (pairMatch?.[1]) {
    const perHand = Number.parseFloat(pairMatch[1].replace(",", "."));
    return Number.isFinite(perHand) && perHand > 0 ? Math.round(perHand * 2 * 100) / 100 : null;
  }

  const rangeMatch = trimmed.match(RANGE_WEIGHT_RE);
  if (rangeMatch?.[2]) {
    const upper = Number.parseFloat(rangeMatch[2].replace(",", "."));
    return Number.isFinite(upper) && upper > 0 ? upper : null;
  }

  const match = trimmed.match(/(\d+(?:[.,]\d+)?)/);
  if (!match?.[1]) return null;
  const parsed = Number.parseFloat(match[1].replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function isLikelyIsolationExercise(
  ex: { exerciseName: string; secondaryMuscles?: Array<{ muscleGroup: string }> },
  progression?: ExerciseProgressionDto,
): boolean {
  if (progression) return progression.isIsolation;
  if (Array.isArray(ex.secondaryMuscles) && ex.secondaryMuscles.length === 0) return true;
  return ISOLATION_NAME_RE.test(ex.exerciseName);
}

function resolveRestBounds(
  maxRep: number,
  isIsolation: boolean,
): { minRest: number; maxRest: number } {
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
): number {
  if (targetReps === undefined || targetReps === null) {
    return currentRestSeconds ?? 120;
  }

  const maxRep = Math.max(...(String(targetReps).match(/\d+/g) || []).map(Number), 0);
  if (maxRep <= 0) {
    return currentRestSeconds ?? 120;
  }

  const { minRest, maxRest } = resolveRestBounds(maxRep, isIsolation);
  if (typeof currentRestSeconds !== "number") return minRest;
  return Math.max(minRest, Math.min(maxRest, currentRestSeconds));
}

interface NormalizeExerciseContext {
  deloadStatus: DeloadStatus;
  startingDeload: boolean;
  isInPostDeloadReentry: boolean;
  progressionLookup: ReadonlyMap<string, ExerciseProgressionDto>;
  applyWeightClamp: boolean;
  question?: string;
  knownExerciseNames?: readonly string[];
  overridesOut?: GuardrailOverride[];
}

function resolveClampedTargetWeight(
  exerciseName: string,
  targetWeight: string | undefined,
  progression: ExerciseProgressionDto | undefined,
  ctx: NormalizeExerciseContext,
): string | undefined {
  if (
    !ctx.applyWeightClamp ||
    !progression ||
    progression.allowWeightIncrease ||
    isHeavierOverrideAllowedForExercise(ctx.question, exerciseName, ctx.knownExerciseNames ?? [])
  ) {
    return targetWeight;
  }
  const parsedKg = parseNumericTargetWeightKg(targetWeight);
  if (parsedKg === null || parsedKg <= progression.prescribedWeightKg + 0.01) {
    return targetWeight;
  }
  ctx.overridesOut?.push({
    exerciseName,
    originalWeightKg: parsedKg,
    clampedWeightKg: progression.prescribedWeightKg,
    action: progression.action,
    reasonCode: progression.reasonCode,
  });
  return targetWeight && WEIGHTED_BODYWEIGHT_TARGET_RE.test(targetWeight.trim())
    ? `BW + ${progression.prescribedWeightKg}kg`
    : `${progression.prescribedWeightKg}kg`;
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
    isMetabolicProtocol?: boolean;
    secondaryMuscles?: Array<{ muscleGroup: string; contribution?: number }>;
  },
>(rawEx: T, ctx: NormalizeExerciseContext): T {
  const ex = upcastLegacyExercise({ ...rawEx });
  const progression = ctx.progressionLookup.get(normalizeExerciseLookupKey(ex.exerciseName));
  const targetWeight = resolveClampedTargetWeight(
    ex.exerciseName,
    ex.targetWeight,
    progression,
    ctx,
  );

  let targetRpe = ex.targetRpe;
  if (targetRpe != null) {
    targetRpe = Math.max(6, Math.min(10, Math.round(targetRpe * 2) / 2));
  } else if (ex.targetReps && !ex.targetDurationSeconds && !ex.targetDistanceMeters) {
    targetRpe =
      ctx.deloadStatus === "active" || ctx.startingDeload
        ? 6.5
        : ctx.isInPostDeloadReentry
          ? 7.5
          : 8.5;
  }

  let restSeconds = ex.restSeconds;
  if (ex.targetReps && !ex.isMetabolicProtocol) {
    restSeconds = clampRestSeconds(
      ex.targetReps,
      restSeconds,
      isLikelyIsolationExercise(ex, progression),
    );
  }

  return {
    ...ex,
    ...(targetWeight !== undefined ? { targetWeight } : {}),
    targetRpe,
    restSeconds,
  };
}

function sortSessionsChronologically(sessions: PlannedSession[]): PlannedSession[] {
  const toIsoDay = (d: number) => (d === 0 ? 7 : d);
  return [...sessions].sort(
    (a, b) => a.weekNumber - b.weekNumber || toIsoDay(a.dayOfWeek) - toIsoDay(b.dayOfWeek),
  );
}

function normalizePlanSessions(sessions: PlannedSession[]): PlannedSession[] {
  const usedDaysByWeek = new Map<number, Set<number>>();
  const normalized: PlannedSession[] = [];

  for (const session of sessions) {
    let usedDays = usedDaysByWeek.get(session.weekNumber);
    if (!usedDays) {
      usedDays = new Set<number>();
      usedDaysByWeek.set(session.weekNumber, usedDays);
    }
    if (usedDays.size >= 7) continue;

    let dayOfWeek = ((session.dayOfWeek % 7) + 7) % 7;
    for (let offset = 0; offset < 7 && usedDays.has(dayOfWeek); offset++) {
      dayOfWeek = (dayOfWeek + 1) % 7;
    }
    usedDays.add(dayOfWeek);

    normalized.push(dayOfWeek === session.dayOfWeek ? session : { ...session, dayOfWeek });
  }

  return sortSessionsChronologically(normalized);
}

function isStructuralReplacement(
  cycleWeeks: number,
  normalizedSessions: PlannedSession[],
  activePlan?: CoachActionRequestDto["activePlan"],
): boolean {
  if (!activePlan) return false;
  if (cycleWeeks !== activePlan.cycleWeeks) return true;
  if (normalizedSessions.length !== activePlan.sessions.length) return true;

  const activeKeys = new Set(activePlan.sessions.map((s) => `W${s.weekNumber}-D${s.dayOfWeek}`));
  return normalizedSessions.some((s) => !activeKeys.has(`W${s.weekNumber}-D${s.dayOfWeek}`));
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
    sorted.find((s) => !effectiveCompletedKeys.has(`W${s.weekNumber}-D${s.dayOfWeek}`)) ??
    sorted[0];

  if (!matchingSession || matchingSession.exercises.length === 0) return undefined;
  return matchingSession.exercises.map((ex) => ({ ...ex }));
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
  const knownNames = new Set<string>();
  if (context?.e1rm) {
    for (const [name, entry] of Object.entries(context.e1rm)) {
      knownNames.add(name);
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
  const isInPostDeloadReentry = context?.isInPostDeloadReentry === true;

  if (cleaned.trainingPlan?.sessions) {
    cleaned.trainingPlan.sessions = normalizePlanSessions(cleaned.trainingPlan.sessions).map(
      (session) => ({
        ...session,
        exercises: session.exercises.map((ex) =>
          normalizeExerciseParameters(ex, {
            deloadStatus,
            startingDeload,
            isInPostDeloadReentry,
            progressionLookup,
            applyWeightClamp: false,
          }),
        ),
      }),
    );

    if (phase === "planning" && cleaned.recommendedWorkout === undefined) {
      cleaned.recommendedWorkout = backfillRecommendedWorkout(
        cleaned.trainingPlan,
        completedSessionKeys,
        activePlan,
      );
    }
  }

  if (Array.isArray(cleaned.recommendedWorkout)) {
    const workoutExercises = cleaned.recommendedWorkout.filter(
      (ex): ex is NonNullable<typeof ex> => typeof ex === "object" && ex !== null,
    );
    for (const ex of workoutExercises) {
      knownNames.add(ex.exerciseName);
    }
    const knownExerciseNames = Array.from(knownNames);

    cleaned.recommendedWorkout = workoutExercises.map((ex) =>
      normalizeExerciseParameters(ex, {
        deloadStatus,
        startingDeload,
        isInPostDeloadReentry,
        progressionLookup,
        applyWeightClamp: true,
        question: context?.question,
        knownExerciseNames,
        overridesOut: context?.overridesOut,
      }),
    );
  }

  return cleaned;
}
