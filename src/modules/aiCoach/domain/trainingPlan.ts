import { exerciseNameKey } from "@/modules/sharedKernel/domain";
import type { PlannedSession, PlannedSessionInput } from "./types";
import { upcastLegacyExercise } from "./upcaster";

const MAX_SESSIONS_PER_WEEK = 7;
const STRUCTURAL_OVERLAP_THRESHOLD = 0.5;

function assignSlotIds(
  sessions: readonly PlannedSessionInput[],
  preserveExistingIds: boolean,
): PlannedSession[] {
  const ordinalByWeek = new Map<number, number>();
  return sessions.map((session) => {
    const ordinal = (ordinalByWeek.get(session.weekNumber) ?? 0) + 1;
    ordinalByWeek.set(session.weekNumber, ordinal);
    const id =
      preserveExistingIds && session.id && session.id.trim().length > 0
        ? session.id.trim()
        : TrainingPlan.slotId(session.weekNumber, ordinal);
    return { ...session, id };
  });
}

function computeSlotAlignedExerciseOverlap(
  a: readonly PlannedSession[],
  bById: ReadonlyMap<string, PlannedSession>,
): number {
  let matched = 0;
  let totalMax = 0;

  for (const slotA of a) {
    const slotB = bById.get(slotA.id);
    if (!slotB) return 0;

    const namesA = new Set(
      slotA.exercises.map((ex) => exerciseNameKey(ex.exerciseName)).filter(Boolean),
    );
    const namesB = new Set(
      slotB.exercises.map((ex) => exerciseNameKey(ex.exerciseName)).filter(Boolean),
    );

    const slotMax = Math.max(namesA.size, namesB.size);
    if (slotMax === 0) continue;

    let slotMatched = 0;
    for (const name of namesA) {
      if (namesB.has(name)) slotMatched++;
    }
    matched += slotMatched;
    totalMax += slotMax;
  }

  return totalMax === 0 ? 1 : matched / totalMax;
}

/**
 * Domain Aggregate Root: TrainingPlan
 * Purely progress-driven multi-week split with weekday-independent `W{week}-S{n}` slot identities.
 */
export class TrainingPlan {
  public readonly createdAt: string;
  public readonly cycleWeeks: number;
  public readonly sessions: PlannedSession[];

  private constructor(createdAt: string, cycleWeeks: number, sessions: PlannedSession[]) {
    this.createdAt = createdAt;
    this.cycleWeeks = cycleWeeks;
    this.sessions = sessions;
  }

  /** Deterministic weekday-independent slot identity (`W{weekNumber}-S{ordinalInWeek}`). */
  public static slotId(weekNumber: number, ordinalInWeek: number): string {
    return `W${weekNumber}-S${ordinalInWeek}`;
  }

  /**
   * Factory method creating a normalized TrainingPlan with clamped cycleWeeks (1..4),
   * capped sessions per week (<= 7), week-ordered sequencing, and deterministic `W{week}-S{n}` IDs.
   */
  public static create(
    createdAt: string,
    cycleWeeks: number,
    sessions: readonly PlannedSessionInput[],
  ): TrainingPlan {
    const validCycleWeeks = Math.max(1, Math.min(4, cycleWeeks || 2));
    const countByWeek = new Map<number, number>();
    const capped: Array<{ session: PlannedSessionInput; inputIndex: number }> = [];

    sessions.forEach((session, inputIndex) => {
      const count = countByWeek.get(session.weekNumber) ?? 0;
      if (count >= MAX_SESSIONS_PER_WEEK) return;
      countByWeek.set(session.weekNumber, count + 1);
      capped.push({ session: { ...session }, inputIndex });
    });

    capped.sort(
      (a, b) => a.session.weekNumber - b.session.weekNumber || a.inputIndex - b.inputIndex,
    );

    const normalized = assignSlotIds(
      capped.map((entry) => entry.session),
      false,
    );
    return new TrainingPlan(createdAt, validCycleWeeks, normalized);
  }

  /**
   * Reconstitutes a TrainingPlan from storage, upcasting legacy exercises and assigning
   * deterministic `W{week}-S{n}` IDs to legacy sessions that lack `id`.
   */
  public static reconstitute(data: {
    createdAt: string;
    cycleWeeks: number;
    sessions: readonly PlannedSessionInput[];
  }): TrainingPlan {
    const upcastedExercises = data.sessions.map((session) => ({
      ...session,
      exercises: session.exercises.map(upcastLegacyExercise),
    }));
    const sessions = assignSlotIds(upcastedExercises, true);
    return new TrainingPlan(data.createdAt, data.cycleWeeks, sessions);
  }

  public getSessionById(sessionId: string): PlannedSession | undefined {
    return this.sessions.find((s) => s.id === sessionId);
  }

  public isFullyCompleted(completedIds: ReadonlySet<string>): boolean {
    return this.sessions.length > 0 && this.sessions.every((s) => completedIds.has(s.id));
  }

  /** Starts a fresh Week 1 on the existing split anchored at `now`. */
  public restartCycle(now: Date = new Date()): TrainingPlan {
    return new TrainingPlan(now.toISOString(), this.cycleWeeks, this.sessions);
  }

  /** True when a completed deload ended after this plan's cycle anchor `createdAt`. */
  public needsRestartAfter(completedDeloadEndsAtIso: string): boolean {
    if (!this.createdAt) return false;
    const planCreatedMs = Date.parse(this.createdAt);
    const completedEndMs = Date.parse(completedDeloadEndsAtIso);
    return (
      Number.isFinite(planCreatedMs) &&
      Number.isFinite(completedEndMs) &&
      planCreatedMs < completedEndMs
    );
  }

  /**
   * Determines whether this plan is a structural replacement rather than an in-place edit:
   * checks `cycleWeeks`, `W{w}-S{n}` slot ID equality, and slot-aligned exercise overlap >= 0.5.
   */
  public isStructuralReplacementFor(other: TrainingPlan): boolean {
    if (this.cycleWeeks !== other.cycleWeeks) return true;
    if (this.sessions.length !== other.sessions.length) return true;

    const otherById = new Map(other.sessions.map((s) => [s.id, s]));
    if (this.sessions.some((s) => !otherById.has(s.id))) return true;

    return (
      computeSlotAlignedExerciseOverlap(this.sessions, otherById) < STRUCTURAL_OVERLAP_THRESHOLD
    );
  }

  /** Pure cycle anchor membership: every log at or after `createdAt` belongs to this cycle. */
  public isInCurrentCycle(logDate: Date): boolean {
    if (!this.createdAt) return false;
    const createdMs = Date.parse(this.createdAt);
    return Number.isFinite(createdMs) && logDate.getTime() >= createdMs;
  }

  /** Progress-derived cycle week based on the active or next uncompleted session. */
  public getCurrentWeekNumber(
    completedIds: ReadonlySet<string>,
    activeSession?: PlannedSession,
  ): number {
    return (
      activeSession?.weekNumber ??
      this.getNextUncompletedSession(completedIds)?.weekNumber ??
      this.cycleWeeks
    );
  }

  /** First uncompleted session sequentially in the plan. */
  public getNextUncompletedSession(completedIds: ReadonlySet<string>): PlannedSession | undefined {
    return this.sessions.find((s) => !completedIds.has(s.id));
  }

  /**
   * Resolves the next sequential session, optionally wrapping to `sessions[0]`
   * (used solely during an active deload rotation).
   */
  public getNextSession(
    completedIds: ReadonlySet<string>,
    options?: { wrapWhenCompleted?: boolean },
  ): PlannedSession | undefined {
    return (
      this.getNextUncompletedSession(completedIds) ??
      (options?.wrapWhenCompleted ? this.sessions[0] : undefined)
    );
  }
}
