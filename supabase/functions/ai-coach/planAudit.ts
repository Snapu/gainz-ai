import { normalizeExerciseLookupKey } from "../_shared/deloadMath.ts";
import {
  auditSupersets,
  computeFocusWeeklyDirectFloor,
  computePlannedWeeklyMuscleSets,
  computePlannedWeeklyMuscleSetsByWeek,
  estimateSessionDurationMinutes,
  isCardioOrMobilityExercise,
  PLAN_VOLUME_BASELINES,
  type PlanMathMuscleGroup,
  type PlanMathMusclePriorities,
  type PlanMathMuscleTotals,
  type PlanMathWorkoutLocation,
  resolveCanonicalMuscleName,
  splitCanonicalMusclePriorities,
} from "../_shared/planMath.ts";
import {
  type CoachActionRequestDto,
  hasValidTargetMetricValue,
  type PlannedExercise,
  type PlannedSession,
  resolveSessionSlotId,
  withSessionOrdinals,
} from "./schemas.ts";

export interface PlanIntegrityContext {
  workoutDaysPerWeek?: number;
  workoutDurationMinutes?: number;
  workoutLocation?: PlanMathWorkoutLocation;
  fitnessGoal?: readonly string[];
  musclePriorities?: PlanMathMusclePriorities;
  events?: ReadonlyArray<{ type: string; dates: readonly string[] }>;
  localDate?: string;
}

export type HardPlanViolation =
  | "session_count_mismatch"
  | "focus_muscle_mismatch"
  | "intra_week_duplicate_sessions"
  | "under_dosed_resistance_session"
  | "superset_set_count_mismatch"
  | "superset_unsafe_pairing"
  | "missing_target_metric";

export type SoftPlanViolation =
  | "session_duration_exceeded"
  | "focus_muscle_under_dosed"
  | "maintain_muscle_over_dosed"
  | "maintain_muscle_under_dosed"
  | "dedicated_maintenance_day"
  | "superset_gym_logistics";

export type PlanIntegrityViolation = HardPlanViolation | SoftPlanViolation;

export interface PlanIntegrityMetrics {
  sessionEstimatedMinutes: Record<string, number>;
  weeklyMuscleSets: Partial<Record<PlanMathMuscleGroup, PlanMathMuscleTotals>>;
}

export interface PlanIntegrityResult {
  ok: boolean;
  hardOk: boolean;
  violations: PlanIntegrityViolation[];
  hardViolations: HardPlanViolation[];
  softViolations: SoftPlanViolation[];
  diagnostics: string[];
  metrics: PlanIntegrityMetrics;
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

const HEALTH_EVENT_TYPES: ReadonlySet<string> = new Set(["injury", "sickness", "sick", "illness"]);

const DAY_MS = 86_400_000;
const PAST_EVENT_WINDOW_DAYS = 7;
const UPCOMING_EVENT_WINDOW_DAYS = 14;
const DURATION_TOLERANCE_MINS = 5;
const MAX_MAINTAIN_DIRECT_SETS = 4;
const DEDICATED_MAINTENANCE_SHARE_THRESHOLD = 0.6;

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
  const primary = resolveCanonicalMuscleName(ex.primaryMuscle)?.toLowerCase();
  if (!primary) return "unknown";
  if (LOWER_MUSCLES.has(primary)) return "lower";
  if (UPPER_MUSCLES.has(primary)) return "upper";
  return "unknown";
}

function classifySessionDeclaredRegion(session: PlannedSession): "lower" | "upper" | "mixed" {
  if (session.sessionFocus === "lower") return "lower";
  if (session.sessionFocus === "upper") return "upper";
  return "mixed";
}

function getResistanceExercises(session: PlannedSession): PlannedExercise[] {
  return session.exercises.filter((ex) => !isCardioOrMobilityExercise(ex));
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
    if (!HEALTH_EVENT_TYPES.has(event.type.trim().toLowerCase()) || event.dates.length === 0) {
      return false;
    }
    if (!hasRefDate) return true;
    return event.dates.some((rawDate) => {
      const dateMs = Date.parse(`${rawDate.slice(0, 10)}T00:00:00Z`);
      return Number.isFinite(dateMs) && dateMs >= minMs && dateMs <= maxMs;
    });
  });
}

function isDedicatedCardioOrMobilitySession(session: PlannedSession): boolean {
  if (session.sessionFocus === "cardio_mobility") return true;
  return (
    session.exercises.length > 0 && session.exercises.every((ex) => isCardioOrMobilityExercise(ex))
  );
}

/**
 * Only active/upcoming health events or pure endurance/mobility goals exempt a plan from
 * resistance volume floors — never global regex matches on freeUserInput (ADR-0008).
 */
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
  return false;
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
    workoutLocation: dto.userProfile.workoutLocation,
    fitnessGoal: dto.userProfile.fitnessGoal,
    musclePriorities: dto.userProfile.musclePriorities,
    events: dto.events,
    localDate: dto.localDate,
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
      isFullBody: session.sessionFocus === "full_body",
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

interface AuditCollector {
  hardViolations: HardPlanViolation[];
  softViolations: SoftPlanViolation[];
  diagnostics: string[];
}

function pushUnique<T>(list: T[], item: T): void {
  if (!list.includes(item)) list.push(item);
}

function evaluateSessionsTimeAndSupersets(
  sessions: readonly PlannedSession[],
  context: PlanIntegrityContext,
  collector: AuditCollector,
): Record<string, number> {
  const sessionEstimatedMinutes: Record<string, number> = {};
  const sessionMins = context.workoutDurationMinutes;

  for (const { session, ordinal } of withSessionOrdinals(sessions)) {
    const slotId = resolveSessionSlotId(session, ordinal);
    const estMins = estimateSessionDurationMinutes(session, sessionMins);
    sessionEstimatedMinutes[slotId] = estMins;

    if (sessionMins != null && estMins > sessionMins + DURATION_TOLERANCE_MINS) {
      pushUnique(collector.softViolations, "session_duration_exceeded");
      collector.diagnostics.push(
        `${slotId} (${sanitizeInline(session.sessionLabel)}): estimated ${estMins}m exceeds ${sessionMins}m budget (max ${sessionMins + DURATION_TOLERANCE_MINS}m)`,
      );
    }

    const ssAudit = auditSupersets(session, context.workoutLocation);
    for (const issue of ssAudit.hardIssues) {
      pushUnique(collector.hardViolations, issue.kind);
      collector.diagnostics.push(`${slotId}: ${issue.detail}`);
    }
    for (const issue of ssAudit.softIssues) {
      pushUnique(collector.softViolations, issue.kind);
      collector.diagnostics.push(`${slotId}: ${issue.detail}`);
    }

    for (const ex of session.exercises) {
      if (ex.targetMetric !== undefined && !hasValidTargetMetricValue(ex)) {
        pushUnique(collector.hardViolations, "missing_target_metric");
        collector.diagnostics.push(
          `${slotId}: ${sanitizeInline(ex.exerciseName)} is missing a valid numeric target for targetMetric '${ex.targetMetric}'`,
        );
      }
    }
  }

  return sessionEstimatedMinutes;
}

function evaluatePriorityAllocations(
  sessions: readonly PlannedSession[],
  weeklyMuscleSets: Partial<Record<PlanMathMuscleGroup, PlanMathMuscleTotals>>,
  weeklyMuscleSetsByWeek: Record<
    number,
    Partial<Record<PlanMathMuscleGroup, PlanMathMuscleTotals>>
  >,
  context: PlanIntegrityContext,
  collector: AuditCollector,
): void {
  if (isUnderDosingExempt(context)) return;
  const { focus, maintain } = splitCanonicalMusclePriorities(context.musclePriorities);
  if (focus.length === 0 && maintain.length === 0) return;

  const days =
    context.workoutDaysPerWeek ??
    Math.max(1, sessions.filter((s) => s.weekNumber === 1).length || sessions.length);
  const sessionMins = context.workoutDurationMinutes ?? 45;

  for (const muscle of focus) {
    const target = computeFocusWeeklyDirectFloor(muscle, days, sessionMins, focus.length);
    const actual = weeklyMuscleSets[muscle]?.directSets ?? 0;
    if (actual < target) {
      pushUnique(collector.softViolations, "focus_muscle_under_dosed");
      collector.diagnostics.push(`${muscle} (focus): ${actual} direct sets/wk < target ${target}`);
    }
  }

  const maintainSet = new Set<PlanMathMuscleGroup>(maintain);
  const focusSet = new Set<PlanMathMuscleGroup>(focus);
  const perWeekTotals = Object.values(weeklyMuscleSetsByWeek);

  for (const muscle of maintain) {
    const totals = weeklyMuscleSets[muscle];
    const direct = totals?.directSets ?? 0;
    const peakDirect = perWeekTotals.reduce(
      (max, weekTotals) => Math.max(max, weekTotals[muscle]?.directSets ?? 0),
      direct,
    );
    const effective = totals?.effectiveSets ?? 0;
    const mv = PLAN_VOLUME_BASELINES[muscle].mv;

    if (peakDirect > MAX_MAINTAIN_DIRECT_SETS) {
      pushUnique(collector.softViolations, "maintain_muscle_over_dosed");
      collector.diagnostics.push(
        `${muscle} (maintain): peak ${peakDirect} direct sets/wk (avg ${direct}) > max ${MAX_MAINTAIN_DIRECT_SETS}`,
      );
    }
    if (effective < mv) {
      pushUnique(collector.softViolations, "maintain_muscle_under_dosed");
      collector.diagnostics.push(`${muscle} (maintain): ${effective} effective sets/wk < MV ${mv}`);
    }
  }

  if (focusSet.size === 0 || maintainSet.size === 0) return;

  for (const { session, ordinal } of withSessionOrdinals(sessions)) {
    if (isDedicatedCardioOrMobilitySession(session)) continue;
    const resistance = getResistanceExercises(session);
    if (resistance.length === 0) continue;

    let focusDirectSets = 0;
    let nonCoreResistanceSets = 0;
    let maintainNonCoreSets = 0;

    for (const ex of resistance) {
      const sets = Math.max(0, ex.targetSets);
      const primary = resolveCanonicalMuscleName(ex.primaryMuscle);
      if (primary && focusSet.has(primary)) focusDirectSets += sets;
      if (ex.movementPattern === "core" || primary === "Abs") continue;
      nonCoreResistanceSets += sets;
      if (primary && maintainSet.has(primary)) maintainNonCoreSets += sets;
    }

    if (
      focusDirectSets === 0 &&
      nonCoreResistanceSets > 0 &&
      maintainNonCoreSets / nonCoreResistanceSets >= DEDICATED_MAINTENANCE_SHARE_THRESHOLD
    ) {
      const slotId = resolveSessionSlotId(session, ordinal);
      pushUnique(collector.softViolations, "dedicated_maintenance_day");
      collector.diagnostics.push(
        `${slotId} (${sanitizeInline(session.sessionLabel)}): dedicates ${Math.round((maintainNonCoreSets / nonCoreResistanceSets) * 100)}% of non-core resistance sets to maintain-only muscles with 0 focus sets`,
      );
    }
  }
}

/**
 * Deterministic two-tier (`hard` / `soft`) structural, time-budget, volume-priority, and
 * superset-hygiene validator shared by BOTH:
 * - Output gate on generated/updated `trainingPlan` (`planning` & `execution`)
 * - Input `CycleAudit` bouncer on `dto.previousCycle` (hard violations discard defective cycles)
 */
export function validateTrainingPlanIntegrity(
  plan: { cycleWeeks: number; sessions: PlannedSession[] },
  context: PlanIntegrityContext,
): PlanIntegrityResult {
  const collector: AuditCollector = {
    hardViolations: [],
    softViolations: [],
    diagnostics: [],
  };
  const exemptMinimalist = isUnderDosingExempt(context);

  if (hasSessionCountMismatch(plan, context.workoutDaysPerWeek)) {
    collector.hardViolations.push("session_count_mismatch");
    collector.diagnostics.push(
      `session_count_mismatch: expected ${context.workoutDaysPerWeek ?? "?"} sessions/week across ${plan.cycleWeeks} weeks, got ${plan.sessions.length}`,
    );
  }
  if (hasFocusMuscleMismatch(plan.sessions)) {
    collector.hardViolations.push("focus_muscle_mismatch");
    collector.diagnostics.push(
      "focus_muscle_mismatch: session exercises contradict declared Upper/Lower focus",
    );
  }
  if (hasIntraWeekDuplicateSessions(plan.sessions, exemptMinimalist)) {
    collector.hardViolations.push("intra_week_duplicate_sessions");
    collector.diagnostics.push(
      "intra_week_duplicate_sessions: duplicate non-Full-Body sessions in same week",
    );
  }
  if (hasUnderDosedResistanceSession(plan.sessions, context)) {
    collector.hardViolations.push("under_dosed_resistance_session");
    collector.diagnostics.push(
      "under_dosed_resistance_session: resistance session below minimum sets/exercises",
    );
  }

  const sessionEstimatedMinutes = evaluateSessionsTimeAndSupersets(
    plan.sessions,
    context,
    collector,
  );
  const weeklyMuscleSets = computePlannedWeeklyMuscleSets(plan.sessions);
  const weeklyMuscleSetsByWeek = computePlannedWeeklyMuscleSetsByWeek(plan.sessions);
  evaluatePriorityAllocations(
    plan.sessions,
    weeklyMuscleSets,
    weeklyMuscleSetsByWeek,
    context,
    collector,
  );

  const violations: PlanIntegrityViolation[] = [
    ...collector.hardViolations,
    ...collector.softViolations,
  ];

  return {
    ok: violations.length === 0,
    hardOk: collector.hardViolations.length === 0,
    violations,
    hardViolations: collector.hardViolations,
    softViolations: collector.softViolations,
    diagnostics: collector.diagnostics,
    metrics: {
      sessionEstimatedMinutes,
      weeklyMuscleSets,
    },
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
  musclePriorities?: PlanMathMusclePriorities,
): string[] {
  const { maintain } = splitCanonicalMusclePriorities(musclePriorities);
  const maintainSet = new Set<string>(maintain.map((m) => m.toLowerCase()));
  const belowMev: string[] = [];
  const aboveMrv: string[] = [];
  for (const [muscle, data] of Object.entries(muscleGroups)) {
    if (!data) continue;
    const isMaintained = maintainSet.has(muscle.trim().toLowerCase());
    if (
      !isMaintained &&
      (data.landmark === "below_MEV" || (data.landmark === "detraining" && data.sets > 0))
    ) {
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
    ...collectLandmarkAuditLines(dto.insights.muscleGroups, dto.userProfile.musclePriorities),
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
 * for `mode === "planning"`. Never leaks exercises from structurally defective or prematurely abandoned plans.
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

    if (!integrity.hardOk) {
      auditLines.push(
        `priorPlan: discarded (defective: ${integrity.hardViolations.join(", ")}) — do NOT reuse prior split; rebuild balanced from scratch`,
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
