import { isPureCardioOrTimedExercise, normalizeExerciseLookupKey } from "../_shared/deloadMath.ts";
import {
  type CoachActionRequestDto,
  type PlannedExercise,
  type PlannedSession,
  resolveSessionSlotId,
  withSessionOrdinals,
} from "./schemas.ts";

export interface PlanIntegrityContext {
  workoutDaysPerWeek?: number;
  workoutDurationMinutes?: number;
  fitnessGoal?: readonly string[];
  freeUserInput?: string;
  events?: ReadonlyArray<{ type: string; dates: readonly string[] }>;
  localDate?: string;
  question?: string;
}

export type PlanIntegrityViolation =
  | "session_count_mismatch"
  | "focus_muscle_mismatch"
  | "intra_week_duplicate_sessions"
  | "under_dosed_resistance_session";

export interface PlanIntegrityResult {
  ok: boolean;
  violations: PlanIntegrityViolation[];
}

export interface CycleAuditSections {
  cycleAuditSection: string | null;
  previousCycleSection: string | null;
}

const LOWER_MUSCLES: ReadonlySet<string> = new Set(["quads", "hamstrings", "glutes", "calves"]);
const UPPER_MUSCLES: ReadonlySet<string> = new Set([
  "chest",
  "lats",
  "upper back",
  "front delts",
  "side delts",
  "biceps",
  "triceps",
]);

// Lower checked BEFORE upper so "leg curl" / "hamstring curl" resolves to lower, not upper "curl".
const LOWER_EXERCISE_RE =
  /\b(?:squat|kniebeug\w*|deadlift|kreuzheb\w*|rdl|lunge|ausfallschritt\w*|leg\s*press|beinpress\w*|leg\s*curl|hamstring\s*curl|beinbeug\w*|leg\s*extension|beinstreck\w*|hip\s*thrust|glute\s*bridge|calf|waden\w*|bulgarian|split\s*squat|hack\s*squat|step[\s-]*up|good\s*morning|goblet|adductor|abductor)\b/i;
const UPPER_EXERCISE_RE =
  /\b(?:bench|bankdr\w*|push[\s-]*up|liegest[üu]tz\w*|dips?|pull[\s-]*up|klimmzug|klimmz[üu]ge|chin[\s-]*up|lat\s*pulldown|latzug|rows?|rudern|overhead\s*press|ohp|shoulder\s*press|schulterdr\w*|military\s*press|lateral\s*raise|seitheben|flys?|flyes?|crossover|pec\s*deck|bicep|curls?|tricep|trizeps\w*|pushdown|skull\s*crusher|face\s*pull|shrugs?)\b/i;

const FULL_BODY_FOCUS_RE = /\b(?:full[\s-]*body|ganzk[öo]rper|total\s*body)/i;
const LOWER_FOCUS_RE =
  /\b(?:lower(?:\s*body)?|legs?|beine?|unterk[öo]rper|quads?|hamstrings?|glutes?|ges[äa][ßs]|waden)/i;
const UPPER_FOCUS_RE =
  /\b(?:upper(?:\s*body)?|oberk[öo]rper|push\b|pull\b|chest\b|brust|back\b|r[üu]cken|arms?\b|arme\b|shoulders?|schulter)/i;

const INJURY_OR_SICKNESS_RE =
  /\b(?:injur\w*|verletz\w*|sick\w*|krank\w*|illness|pain|schmerz\w*)\b/i;
const MINIMAL_OR_MAINTENANCE_RE =
  /\b(?:maint(?:ain|enance)|erhalt\w*|rehab\w*|minimal(?:ist)?|express|nur\s*[12]\s*[üu]bung\w*|only\s*[12]\s*exercise\w*)\b/i;
const CARDIO_OR_MOBILITY_SESSION_RE =
  /\b(?:cardio|liss|hiit|mobility|mobilit[äa]t|stretch\w*|dehn\w*|conditioning|kondition\w*|active\s*recovery|regeneration)\b/i;

const DAY_MS = 86_400_000;
const PAST_EVENT_WINDOW_DAYS = 7;
const UPCOMING_EVENT_WINDOW_DAYS = 14;

function sanitizeInline(value: string): string {
  return value
    .replace(/\r\n/g, "\n")
    .replace(/^\s*#+\s+/gm, "")
    .replace(/\[\s*(?:NEXT_SESSION|DONE)\s*\]/gi, "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function classifyExerciseRegion(ex: PlannedExercise): "lower" | "upper" | "unknown" {
  const primary = ex.primaryMuscle?.trim().toLowerCase();
  if (primary) {
    if (LOWER_MUSCLES.has(primary)) return "lower";
    if (UPPER_MUSCLES.has(primary)) return "upper";
  }
  if (LOWER_EXERCISE_RE.test(ex.exerciseName)) return "lower";
  if (UPPER_EXERCISE_RE.test(ex.exerciseName)) return "upper";
  return "unknown";
}

function classifySessionDeclaredRegion(session: PlannedSession): "lower" | "upper" | "mixed" {
  const text = `${session.sessionLabel} ${session.focusDescription}`;
  if (FULL_BODY_FOCUS_RE.test(text)) return "mixed";
  const hasLower = LOWER_FOCUS_RE.test(text);
  const hasUpper = UPPER_FOCUS_RE.test(text);
  if (hasLower && !hasUpper) return "lower";
  if (hasUpper && !hasLower) return "upper";
  return "mixed";
}

function getResistanceExercises(session: PlannedSession): PlannedExercise[] {
  return session.exercises.filter((ex) => !isPureCardioOrTimedExercise(ex));
}

function hasActiveOrUpcomingHealthEvent(
  events: PlanIntegrityContext["events"],
  localDate?: string,
): boolean {
  if (!events?.length) return false;
  const refMs = localDate ? Date.parse(`${localDate}T00:00:00Z`) : Number.NaN;
  const hasRefDate = Number.isFinite(refMs);
  const minMs = refMs - PAST_EVENT_WINDOW_DAYS * DAY_MS;
  const maxMs = refMs + UPCOMING_EVENT_WINDOW_DAYS * DAY_MS;

  return events.some((event) => {
    if (!INJURY_OR_SICKNESS_RE.test(event.type) || event.dates.length === 0) return false;
    if (!hasRefDate) return true;
    return event.dates.some((rawDate) => {
      const dateMs = Date.parse(`${rawDate.slice(0, 10)}T00:00:00Z`);
      return Number.isFinite(dateMs) && dateMs >= minMs && dateMs <= maxMs;
    });
  });
}

function isDedicatedCardioOrMobilitySession(session: PlannedSession): boolean {
  const text = `${session.sessionLabel} ${session.focusDescription}`;
  return (
    CARDIO_OR_MOBILITY_SESSION_RE.test(text) &&
    !LOWER_FOCUS_RE.test(text) &&
    !UPPER_FOCUS_RE.test(text) &&
    !FULL_BODY_FOCUS_RE.test(text)
  );
}

function isUnderDosingExempt(context: PlanIntegrityContext): boolean {
  if (hasActiveOrUpcomingHealthEvent(context.events, context.localDate)) {
    return true;
  }
  if (
    context.fitnessGoal &&
    context.fitnessGoal.length > 0 &&
    context.fitnessGoal.every((g) => g === "improve_endurance" || g === "increase_mobility")
  ) {
    return true;
  }
  const combinedNotes = `${context.freeUserInput ?? ""} ${context.question ?? ""}`;
  return MINIMAL_OR_MAINTENANCE_RE.test(combinedNotes);
}

function hasSessionCountMismatch(
  plan: { cycleWeeks: number; sessions: PlannedSession[] },
  expectedDaysPerWeek?: number,
): boolean {
  if (plan.sessions.length === 0) return true;
  if (!expectedDaysPerWeek || expectedDaysPerWeek < 1) return false;
  if (plan.sessions.length !== plan.cycleWeeks * expectedDaysPerWeek) return true;

  const countsByWeek = new Map<number, number>();
  for (const session of plan.sessions) {
    countsByWeek.set(session.weekNumber, (countsByWeek.get(session.weekNumber) ?? 0) + 1);
  }
  for (let week = 1; week <= plan.cycleWeeks; week++) {
    if (countsByWeek.get(week) !== expectedDaysPerWeek) return true;
  }
  return false;
}

function hasFocusMuscleMismatch(sessions: readonly PlannedSession[]): boolean {
  for (const session of sessions) {
    const declared = classifySessionDeclaredRegion(session);
    if (declared === "mixed") continue;

    const resistance = getResistanceExercises(session);
    const regions = resistance
      .map(classifyExerciseRegion)
      .filter((r): r is "lower" | "upper" => r !== "unknown");
    if (regions.length === 0) continue;

    if (declared === "lower" && !regions.includes("lower")) return true;
    if (declared === "upper" && !regions.includes("upper")) return true;
  }
  return false;
}

export function buildPlanIntegrityContext(
  dto: CoachActionRequestDto,
  workoutDaysPerWeek: number | undefined = dto.userProfile.workoutDaysPerWeek,
): PlanIntegrityContext {
  return {
    workoutDaysPerWeek,
    workoutDurationMinutes: dto.userProfile.workoutDurationMinutes,
    fitnessGoal: dto.userProfile.fitnessGoal,
    freeUserInput: dto.userProfile.freeUserInput,
    events: dto.events,
    localDate: dto.localDate,
    question: dto.question,
  };
}

interface SessionResistanceEntry {
  isFullBody: boolean;
  names: Set<string>;
}

function computeSetOverlapRatio(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let shared = 0;
  for (const name of a) {
    if (b.has(name)) shared++;
  }
  return shared / Math.max(a.size, b.size);
}

function hasPairwiseDuplicateSession(entries: readonly SessionResistanceEntry[]): boolean {
  const candidates = entries.filter((entry) => entry.names.size >= 2);
  for (let i = 0; i < candidates.length; i++) {
    const a = candidates[i];
    if (!a) continue;
    for (let j = i + 1; j < candidates.length; j++) {
      const b = candidates[j];
      if (!b || (a.isFullBody && b.isFullBody)) continue;
      if (computeSetOverlapRatio(a.names, b.names) >= 0.85) return true;
    }
  }
  return false;
}

function hasCollapsedWeeklyPool(entries: readonly SessionResistanceEntry[]): boolean {
  const active = entries.filter((s) => s.names.size > 0);
  if (active.length < 4) return false;
  const weekPool = new Set<string>();
  for (const session of active) {
    for (const name of session.names) weekPool.add(name);
  }
  return weekPool.size <= 4;
}

function hasIntraWeekDuplicateSessions(
  sessions: readonly PlannedSession[],
  exemptMinimalist: boolean,
): boolean {
  const byWeek = new Map<number, PlannedSession[]>();
  for (const session of sessions) {
    const list = byWeek.get(session.weekNumber) ?? [];
    list.push(session);
    byWeek.set(session.weekNumber, list);
  }

  for (const weekSessions of byWeek.values()) {
    const entries: SessionResistanceEntry[] = weekSessions.map((session) => ({
      isFullBody: FULL_BODY_FOCUS_RE.test(`${session.sessionLabel} ${session.focusDescription}`),
      names: new Set(
        getResistanceExercises(session)
          .map((ex) => normalizeExerciseLookupKey(ex.exerciseName))
          .filter(Boolean),
      ),
    }));

    if (hasPairwiseDuplicateSession(entries)) return true;
    if (!exemptMinimalist && hasCollapsedWeeklyPool(entries)) return true;
  }

  return false;
}

function isResistanceSessionUnderDosed(session: PlannedSession, mins: number): boolean {
  if (isDedicatedCardioOrMobilitySession(session)) return false;
  const resistance = getResistanceExercises(session);
  if (resistance.length === 0) return false;

  const exCount = resistance.length;
  const totalSets = resistance.reduce((sum, ex) => sum + Math.max(0, ex.targetSets), 0);

  if (mins >= 45) return exCount < 3 || totalSets < 9;
  if (mins >= 30) return !(exCount >= 3 && totalSets >= 7) && !(exCount >= 2 && totalSets >= 8);
  return exCount < 2 || totalSets < 5;
}

function hasUnderDosedResistanceSession(
  sessions: readonly PlannedSession[],
  context: PlanIntegrityContext,
): boolean {
  if (isUnderDosingExempt(context)) return false;
  const mins = context.workoutDurationMinutes ?? 45;
  return sessions.some((session) => isResistanceSessionUnderDosed(session, mins));
}

/**
 * Deterministic structural integrity validator shared by BOTH:
 * - Output gate on newly generated `trainingPlan` (`mode === "planning"`)
 * - Input `CycleAudit` bouncer on `dto.previousCycle`
 */
export function validateTrainingPlanIntegrity(
  plan: { cycleWeeks: number; sessions: PlannedSession[] },
  context: PlanIntegrityContext,
): PlanIntegrityResult {
  const violations: PlanIntegrityViolation[] = [];
  const exemptMinimalist = isUnderDosingExempt(context);

  if (hasSessionCountMismatch(plan, context.workoutDaysPerWeek)) {
    violations.push("session_count_mismatch");
  }
  if (hasFocusMuscleMismatch(plan.sessions)) {
    violations.push("focus_muscle_mismatch");
  }
  if (hasIntraWeekDuplicateSessions(plan.sessions, exemptMinimalist)) {
    violations.push("intra_week_duplicate_sessions");
  }
  if (hasUnderDosedResistanceSession(plan.sessions, context)) {
    violations.push("under_dosed_resistance_session");
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}

function collectUntrainedMuscleLine(dto: CoachActionRequestDto): string | null {
  if (dto.recentLogs.length === 0) return null;

  const presentMuscles = new Map<string, { sets: number; landmark: string }>();
  for (const [muscle, data] of Object.entries(dto.insights.muscleGroups)) {
    if (!data) continue;
    presentMuscles.set(muscle.trim().toLowerCase(), {
      sets: data.sets,
      landmark: data.landmark,
    });
  }

  const untrained = dto.muscleGroups
    .filter((muscle) => {
      const entry = presentMuscles.get(muscle.trim().toLowerCase());
      return !entry || entry.sets <= 0;
    })
    .map(sanitizeInline);

  return untrained.length > 0 ? `untrained_muscles: [${untrained.join(", ")}]` : null;
}

function collectLandmarkAuditLines(
  muscleGroups: CoachActionRequestDto["insights"]["muscleGroups"],
): string[] {
  const belowMev: string[] = [];
  const aboveMrv: string[] = [];
  for (const [muscle, data] of Object.entries(muscleGroups)) {
    if (!data) continue;
    if (data.landmark === "below_MEV" || (data.landmark === "detraining" && data.sets > 0)) {
      belowMev.push(sanitizeInline(muscle));
    } else if (data.landmark === "above_MRV") {
      aboveMrv.push(sanitizeInline(muscle));
    }
  }
  const lines: string[] = [];
  if (belowMev.length > 0) lines.push(`below_mev: [${belowMev.join(", ")}]`);
  if (aboveMrv.length > 0) lines.push(`above_mrv: [${aboveMrv.join(", ")}]`);
  return lines;
}

function collectExerciseAuditLines(e1rm: CoachActionRequestDto["insights"]["e1rm"]): string[] {
  const missedFloor: string[] = [];
  const swapNeeded: string[] = [];
  const plateaus: string[] = [];
  for (const [name, data] of Object.entries(e1rm)) {
    const clean = sanitizeInline(name);
    if (!clean) continue;
    if (data.progression?.adherence.status === "missed_floor") missedFloor.push(clean);
    if (data.swapRecommended) swapNeeded.push(clean);
    else if (data.plateau) plateaus.push(clean);
  }
  const lines: string[] = [];
  if (missedFloor.length > 0) lines.push(`missed_floor: [${missedFloor.join(", ")}]`);
  if (swapNeeded.length > 0) lines.push(`swap: [${swapNeeded.join(", ")}]`);
  if (plateaus.length > 0) lines.push(`plateau: [${plateaus.join(", ")}]`);
  return lines;
}

function collectMetricAuditLines(dto: CoachActionRequestDto): string[] {
  const untrainedLine = collectUntrainedMuscleLine(dto);
  return [
    ...(untrainedLine ? [untrainedLine] : []),
    ...collectLandmarkAuditLines(dto.insights.muscleGroups),
    ...collectExerciseAuditLines(dto.insights.e1rm),
  ];
}

function formatPreviousCycleSkeleton(
  previousCycle: NonNullable<CoachActionRequestDto["previousCycle"]>,
): string {
  const totalSessions = previousCycle.sessions.length;
  const week1Sessions = previousCycle.sessions.filter((s) => s.weekNumber === 1);
  const templateSessions = week1Sessions.length > 0 ? week1Sessions : previousCycle.sessions;

  const lines: string[] = [
    "# previous_cycle",
    `completed: ${previousCycle.completedCount}/${totalSessions} | audit: pass`,
  ];

  for (const { session, ordinal } of withSessionOrdinals(templateSessions)) {
    const slotId = sanitizeInline(resolveSessionSlotId(session, ordinal));
    const label = sanitizeInline(session.sessionLabel);
    const focus = sanitizeInline(session.focusDescription);
    const exerciseNames = session.exercises
      .map((ex) => sanitizeInline(ex.exerciseName))
      .filter(Boolean);
    lines.push(`${slotId} ${label} (${focus}): ${exerciseNames.join(", ")}`);
  }

  return lines.join("\n");
}

function inferPreviousWeekDays(
  previousCycle: NonNullable<CoachActionRequestDto["previousCycle"]>,
): number {
  const week1Count = previousCycle.sessions.filter((s) => s.weekNumber === 1).length;
  if (week1Count > 0) return week1Count;
  return Math.max(
    1,
    Math.round(previousCycle.sessions.length / Math.max(1, previousCycle.cycleWeeks)),
  );
}

/**
 * Builds deterministic `# cycle_audit` and optional skeleton-only `# previous_cycle` sections
 * for `mode === "planning"`. Never leaks exercises from defective or prematurely abandoned plans.
 */
export function buildCycleAuditAndPreviousCycleSections(
  dto: CoachActionRequestDto,
): CycleAuditSections {
  const auditLines: string[] = [];
  let previousCycleSection: string | null = null;

  const prev = dto.previousCycle;
  if (prev && prev.sessions.length > 0) {
    const prevWeekDays = inferPreviousWeekDays(prev);
    const requestedDays = dto.userProfile.workoutDaysPerWeek;
    const daysChanged = requestedDays != null && requestedDays !== prevWeekDays;

    const integrity = validateTrainingPlanIntegrity(
      prev,
      buildPlanIntegrityContext(dto, prevWeekDays),
    );

    const totalSessions = prev.sessions.length;
    const requiredRotation = Math.max(1, Math.min(prevWeekDays, Math.ceil(totalSessions / 2)));

    if (!integrity.ok) {
      auditLines.push(
        `priorPlan: discarded (defective: ${integrity.violations.join(", ")}) — do NOT reuse prior split; rebuild balanced from scratch`,
      );
    } else if (daysChanged) {
      auditLines.push(`priorPlan: discarded (days_changed: ${prevWeekDays}->${requestedDays})`);
    } else if (prev.completedCount < requiredRotation) {
      if (prev.completedCount > 0) {
        auditLines.push(
          `priorPlan: discarded (incomplete: ${prev.completedCount}/${totalSessions})`,
        );
      }
    } else {
      auditLines.push(`priorPlan: valid (${prev.completedCount}/${totalSessions} completed)`);
      previousCycleSection = formatPreviousCycleSkeleton(prev);
    }
  }

  const metricLines = collectMetricAuditLines(dto);
  auditLines.push(...metricLines);

  const cycleAuditSection =
    auditLines.length > 0 ? `# cycle_audit\n${auditLines.join("\n")}` : null;

  return {
    cycleAuditSection,
    previousCycleSection,
  };
}
