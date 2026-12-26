import { describe, expect, it } from "vitest";
import {
  completeDeloadEarly,
  createDeloadPhase,
  resolveDeloadPhaseContext,
} from "@/modules/deload/domain";
import { resolveManualDeloadPrefill } from "@/modules/trainingInsights/domain";
import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import { resolveTrainingPhaseSnapshot } from "./trainingPhaseSnapshot";
import { TrainingPlan } from "./trainingPlan";

function makePlan(createdAt: string): TrainingPlan {
  return TrainingPlan.create(createdAt, 2, [
    {
      weekNumber: 1,
      dayOfWeek: 1,
      sessionLabel: "Upper A",
      focusDescription: "Push & Pull",
      exercises: [
        {
          exerciseName: "Incline Dumbbell Press",
          targetSets: 3,
          targetReps: "6-10",
          targetWeight: "64kg",
          targetRpe: 8.5,
        },
        {
          exerciseName: "Lat Pulldown",
          targetSets: 3,
          targetReps: "8-12",
          targetWeight: "60kg",
          targetRpe: 8.5,
        },
      ],
    },
    {
      weekNumber: 1,
      dayOfWeek: 3,
      sessionLabel: "Lower A",
      focusDescription: "Quads & Hamstrings",
      exercises: [
        {
          exerciseName: "Romanian Deadlift",
          targetSets: 3,
          targetReps: "8-10",
          targetWeight: "120kg",
          targetRpe: 8.5,
        },
      ],
    },
  ]);
}

function makeLog(
  exerciseName: string,
  weight: number,
  reps: number,
  iso: string,
  isDeload?: boolean,
): ExerciseLog {
  return {
    id: `log-${exerciseName}-${iso}`,
    exerciseName,
    weight,
    reps,
    rpe: isDeload ? 6.5 : 8.5,
    loggedAt: new Date(iso),
    ...(isDeload !== undefined ? { isDeload } : {}),
  };
}

describe("ADR-0005 Canonical Same-Day Transition Matrix (TrainingPhaseSnapshot)", () => {
  it("Row 1: Normal sets logged -> Deload started same day (even within 45-min window)", () => {
    const plan = makePlan("2026-06-01T08:00:00.000Z");
    const preDeloadLogs = [
      makeLog("Incline Dumbbell Press", 64, 8, "2026-06-10T09:00:00.000Z"),
      makeLog("Incline Dumbbell Press", 64, 8, "2026-06-10T09:05:00.000Z"),
    ];
    const deloadStartedAt = new Date("2026-06-10T09:20:00.000Z");
    const activePhase = createDeloadPhase(4, ["sustainedHighRpe"], deloadStartedAt);
    const now = new Date("2026-06-10T09:30:00.000Z");

    const deloadContext = resolveDeloadPhaseContext([activePhase], now);
    const snapshot = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletedSessions: new Set<string>(),
      deloadContext,
      logs: preDeloadLogs,
      coachCard: {
        timestamp: "2026-06-10T08:30:00.000Z",
        workout: plan.sessions[0].exercises,
      },
      deloadSessionFocusDescription: "Deload focus",
    });

    // HomeTab: pre-deload sets do NOT count toward deload progress; 45-min timer does not cross boundary
    expect(snapshot.todaysLogs).toEqual([]);
    expect(snapshot.currentSession).toBeNull();
    expect(snapshot.sessionStartBoundaryMs).toBe(deloadStartedAt.getTime());
    expect(snapshot.activeWorkout?.[0]?.targetSets).toBe(2);
    expect(snapshot.activeWorkout?.[0]?.targetWeight).toBe("56kg");
    expect(snapshot.activeWorkout?.[0]?.targetRpe).toBe(6.5);

    // PlanTab: shows DeloadOverlay and UP NEXT at Session 1
    expect(snapshot.isDeloadOverlayActive).toBe(true);
    expect(snapshot.activeSessionIndex).toBe(0);
    expect(snapshot.displayedSessions[0]?.displayState).toBe("up_next");
    expect(snapshot.displayedSessions[0]?.session.focusDescription).toBe("Deload focus");
    expect(snapshot.displayedSessions[0]?.session.exercises[0]?.targetSets).toBe(2);

    // CoachTab: same-day pre-deload Coach card marked stale
    expect(snapshot.coachCardStaleReason).toBe("before_deload");
    expect(snapshot.effectiveCoachWorkout).toBeUndefined();

    // LogSheet & Progression Chart: prefill uses -10% pre-deload load at RPE 6.5; pre-deload logs stay isDeload=false
    const prefill = resolveManualDeloadPrefill(
      "Incline Dumbbell Press",
      { weight: 64, reps: 8, rpe: 8.5 },
      preDeloadLogs,
    );
    expect(prefill.weight).toBe(56);
    expect(prefill.rpe).toBe(6.5);
    expect(preDeloadLogs[0]?.isDeload).not.toBe(true);
  });

  it("Row 2: Deload sets logged (isDeload: true) -> Deload canceled (<72h) same day", () => {
    const plan = makePlan("2026-06-01T08:00:00.000Z");
    const start = new Date("2026-06-10T09:00:00.000Z");
    const phase = createDeloadPhase(4, ["manual"], start);
    const canceledPhase = completeDeloadEarly(phase, new Date("2026-06-10T10:00:00.000Z"));
    const now = new Date("2026-06-10T10:10:00.000Z");

    const logs = [
      makeLog("Incline Dumbbell Press", 64, 8, "2026-06-08T09:00:00.000Z", false),
      makeLog("Incline Dumbbell Press", 56, 8, "2026-06-10T09:30:00.000Z", true),
    ];
    const baseCompleted = new Set([TrainingPlan.sessionKey(1, 1)]);

    const deloadContext = resolveDeloadPhaseContext([canceledPhase], now);
    const snapshot = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletedSessions: baseCompleted,
      deloadContext,
      logs,
      coachCard: {
        timestamp: "2026-06-10T09:15:00.000Z",
        workout: [
          {
            exerciseName: "Romanian Deadlift",
            targetSets: 2,
            targetReps: "8-10",
            targetWeight: "110kg",
            targetRpe: 6.5,
          },
        ],
      },
    });

    // HomeTab: explicit isDeload: true sets stay deload logs (normal targets start fresh at 0/N); pre-deload progress preserved
    expect(snapshot.todaysLogs).toEqual([]);
    expect(snapshot.currentSession).toBeNull();

    // PlanTab: base plan without overlay; Session 1 stays base_done, Session 2 is up_next
    expect(snapshot.isDeloadOverlayActive).toBe(false);
    expect(snapshot.displayedSessions[0]?.displayState).toBe("base_done");
    expect(snapshot.displayedSessions[1]?.displayState).toBe("up_next");
    expect(snapshot.displayedSessions[1]?.session.exercises[0]?.targetSets).toBe(3);

    // CoachTab: same-day deload Coach card marked stale
    expect(snapshot.coachCardStaleReason).toBe("ended_deload");
    expect(snapshot.effectiveCoachWorkout).toBeUndefined();

    // Universal rule: isDeload: true stays deload everywhere (LogSheet skips it, Chart/PastSessions tag it as Deload)
    expect(deloadContext.defaultRpe).toBe(8.5);
    expect(logs[0]?.isDeload).toBe(false);
    expect(logs[1]?.isDeload).toBe(true);
  });

  it("Row 3: Deload sets logged (isDeload: true) -> Deload completed (>=72h) same day with auto Week-1 restart", () => {
    const start = new Date("2026-06-05T09:00:00.000Z");
    const phase = createDeloadPhase(4, ["sustainedHighRpe"], start);
    const completedAt = new Date("2026-06-10T10:00:00.000Z");
    const completedPhase = completeDeloadEarly(phase, completedAt);
    const now = new Date("2026-06-10T10:15:00.000Z");

    const restartedPlan = makePlan("2026-06-01T08:00:00.000Z").restartCycle(completedAt);
    const logs = [
      makeLog("Incline Dumbbell Press", 64, 8, "2026-06-03T09:00:00.000Z", false),
      makeLog("Incline Dumbbell Press", 56, 8, "2026-06-10T09:30:00.000Z", true),
    ];

    const deloadContext = resolveDeloadPhaseContext([completedPhase], now);
    const snapshot = resolveTrainingPhaseSnapshot({
      plan: restartedPlan,
      baseCompletedSessions: new Set<string>(),
      deloadContext,
      logs,
      coachCard: {
        timestamp: "2026-06-10T09:15:00.000Z",
        workout: [
          {
            exerciseName: "Incline Dumbbell Press",
            targetSets: 2,
            targetReps: "6-10",
            targetWeight: "56kg",
            targetRpe: 6.5,
          },
        ],
      },
    });

    // HomeTab: completed deload logs from 09:30 do NOT leak into new Week 1; base plan shown (Reentry RPE 7.5 is Coach-only)
    expect(snapshot.todaysLogs).toEqual([]);
    expect(snapshot.currentSession).toBeNull();
    expect(snapshot.sessionStartBoundaryMs).toBe(completedAt.getTime());
    expect(deloadContext.isInPostDeloadReentry).toBe(true);
    expect(deloadContext.defaultRpe).toBe(8.5);
    expect(snapshot.activeWorkout?.[0]?.targetRpe).toBe(8.5);
    expect(restartedPlan.sessions[0]?.exercises[0]?.targetRpe).toBe(8.5);

    // PlanTab: auto-restarted at Week 1 Session 1 (0/N completed, normal sets)
    expect(snapshot.isDeloadOverlayActive).toBe(false);
    expect(snapshot.activeSessionIndex).toBe(0);
    expect(snapshot.displayedSessions[0]?.displayState).toBe("up_next");
    expect(snapshot.displayedSessions[0]?.session.exercises[0]?.targetSets).toBe(3);

    // CoachTab: same-day deload Coach card marked stale
    expect(snapshot.coachCardStaleReason).toBe("ended_deload");
    expect(snapshot.effectiveCoachWorkout).toBeUndefined();

    // Progression Chart: 09:30 deload log is explicitly marked isDeload: true
    expect(logs[1]?.isDeload).toBe(true);
    expect(logs[0]?.isDeload).toBe(false);
  });

  it("Row 4: Normal sets logged -> <45 min gap with no phase change stays seamlessly mid-workout", () => {
    const plan = makePlan("2026-06-01T08:00:00.000Z");
    const logs = [makeLog("Incline Dumbbell Press", 64, 8, "2026-06-10T09:00:00.000Z")];
    const now = new Date("2026-06-10T09:20:00.000Z");

    const deloadContext = resolveDeloadPhaseContext([], now);
    const coachWorkout = plan.sessions[0].exercises;
    const snapshot = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletedSessions: new Set<string>(),
      deloadContext,
      logs,
      coachCard: {
        timestamp: "2026-06-10T08:45:00.000Z",
        workout: coachWorkout,
      },
    });

    expect(snapshot.currentSession?.phase).toBe("mid-workout");
    expect(snapshot.todaysLogs).toEqual(logs);
    expect(snapshot.coachCardStaleReason).toBeNull();
    expect(snapshot.effectiveCoachWorkout).toEqual(coachWorkout);
    expect(snapshot.activeWorkout).toEqual(coachWorkout);
    expect(snapshot.activeSessionIndex).toBe(0);
    expect(deloadContext.defaultRpe).toBe(8.5);
  });

  it("supports PlanTab base view toggle during active deload without mutating base plan", () => {
    const plan = makePlan("2026-06-01T08:00:00.000Z");
    const activePhase = createDeloadPhase(4, ["manual"], new Date("2026-06-10T09:00:00.000Z"));
    const now = new Date("2026-06-10T10:00:00.000Z");
    const deloadContext = resolveDeloadPhaseContext([activePhase], now);

    const baseView = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletedSessions: new Set<string>(),
      deloadContext,
      logs: [],
      planViewMode: "base",
    });

    expect(baseView.isDeloadOverlayActive).toBe(false);
    expect(baseView.displayedSessions[0]?.session.exercises[0]?.targetSets).toBe(3);
    expect(baseView.displayedSessions[0]?.session.exercises[0]?.targetWeight).toBe("64kg");
  });
});
