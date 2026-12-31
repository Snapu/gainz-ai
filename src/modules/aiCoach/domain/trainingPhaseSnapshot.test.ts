import { describe, expect, it } from "vitest";
import {
  completeDeloadEarly,
  createDeloadPhase,
  resolveDeloadPhaseContext,
} from "@/modules/deload/domain";
import { resolveManualDeloadPrefill } from "@/modules/trainingInsights/domain";
import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import { matchesCoachWorkoutContext, resolveTrainingPhaseSnapshot } from "./trainingPhaseSnapshot";
import { TrainingPlan } from "./trainingPlan";
import type { DailySessionSelection, DeloadCompletionState, SessionCompletion } from "./types";

function makePlan(createdAt: string): TrainingPlan {
  return TrainingPlan.create(createdAt, 2, [
    {
      weekNumber: 1,
      sessionLabel: "Upper A",
      focusDescription: "Push & Pull",
      exercises: [
        {
          exerciseName: "Incline Dumbbell Press",
          targetSets: 3,
          targetMetric: "reps",
          targetRepsMin: 6,
          targetRepsMax: 10,
          loadType: "external",
          targetWeightKg: 64,
          targetRpe: 8.5,
        },
        {
          exerciseName: "Lat Pulldown",
          targetSets: 3,
          targetMetric: "reps",
          targetRepsMin: 8,
          targetRepsMax: 12,
          loadType: "external",
          targetWeightKg: 60,
          targetRpe: 8.5,
        },
      ],
    },
    {
      weekNumber: 1,
      sessionLabel: "Lower A",
      focusDescription: "Quads & Hamstrings",
      exercises: [
        {
          exerciseName: "Romanian Deadlift",
          targetSets: 3,
          targetMetric: "reps",
          targetRepsMin: 8,
          targetRepsMax: 10,
          loadType: "external",
          targetWeightKg: 120,
          targetRpe: 8.5,
        },
        {
          exerciseName: "Leg Press",
          targetSets: 3,
          targetMetric: "reps",
          targetRepsMin: 10,
          targetRepsMax: 12,
          loadType: "external",
          targetWeightKg: 180,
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
  loggedAt: Date | string,
  options?: { isDeload?: boolean; synthetic?: boolean; duration?: number },
): ExerciseLog {
  const date = typeof loggedAt === "string" ? new Date(loggedAt) : loggedAt;
  return {
    id: `log-${exerciseName}-${date.toISOString()}`,
    exerciseName,
    weight,
    reps,
    rpe: options?.isDeload ? 6.5 : 8.5,
    loggedAt: date,
    ...(options?.isDeload !== undefined ? { isDeload: options.isDeload } : {}),
    ...(options?.synthetic !== undefined ? { synthetic: options.synthetic } : {}),
    ...(options?.duration !== undefined ? { duration: options.duration } : {}),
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
      baseCompletions: [],
      deloadContext,
      logs: preDeloadLogs,
      coachCard: {
        timestamp: "2026-06-10T08:30:00.000Z",
        workout: plan.sessions[0].exercises,
      },
      deloadSessionFocusDescription: "Deload focus",
    });

    expect(snapshot.todaysLogs).toEqual([]);
    expect(snapshot.activeSessionLogs).toEqual([]);
    expect(snapshot.currentSession).toBeNull();
    expect(snapshot.sessionStartBoundaryMs).toBe(deloadStartedAt.getTime());
    expect(snapshot.activeWorkout?.[0]?.targetSets).toBe(2);
    expect(snapshot.activeWorkout?.[0]?.targetWeightKg).toBe(56);
    expect(snapshot.activeWorkout?.[0]?.targetRpe).toBe(6.5);

    expect(snapshot.isDeloadOverlayActive).toBe(true);
    expect(snapshot.activeSessionIndex).toBe(0);
    expect(snapshot.displayedSessions[0]?.displayState).toBe("up_next");
    expect(snapshot.displayedSessions[0]?.session.focusDescription).toBe("Deload focus");
    expect(snapshot.displayedSessions[0]?.session.exercises[0]?.targetSets).toBe(2);

    expect(snapshot.coachCardStaleReason).toBe("before_deload");
    expect(snapshot.effectiveCoachWorkout).toBeUndefined();

    const prefill = resolveManualDeloadPrefill(
      "Incline Dumbbell Press",
      { weight: 64, reps: 8, rpe: 8.5 },
      preDeloadLogs,
    );
    expect(prefill.weight).toBe(56);
    expect(prefill.rpe).toBe(6.5);
  });

  it("Row 2: Deload sets logged (isDeload: true) -> Deload canceled (<72h) same day", () => {
    const plan = makePlan("2026-06-01T08:00:00.000Z");
    const start = new Date("2026-06-10T09:00:00.000Z");
    const phase = createDeloadPhase(4, ["manual"], start);
    const canceledPhase = completeDeloadEarly(phase, new Date("2026-06-10T10:00:00.000Z"));
    const now = new Date("2026-06-10T10:10:00.000Z");

    const logs = [
      makeLog("Incline Dumbbell Press", 64, 8, "2026-06-08T09:00:00.000Z", { isDeload: false }),
      makeLog("Incline Dumbbell Press", 56, 8, "2026-06-10T09:30:00.000Z", { isDeload: true }),
    ];
    const baseCompletions: SessionCompletion[] = [
      {
        sessionId: "W1-S1",
        completedTrainingDay: "2026-06-08",
        completedAt: "2026-06-08T09:30:00.000Z",
        source: "auto",
      },
    ];

    const deloadContext = resolveDeloadPhaseContext([canceledPhase], now);
    const snapshot = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions,
      deloadContext,
      logs,
      coachCard: {
        timestamp: "2026-06-10T09:15:00.000Z",
        workout: [
          {
            exerciseName: "Romanian Deadlift",
            targetSets: 2,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 10,
            loadType: "external",
            targetWeightKg: 110,
            targetRpe: 6.5,
          },
        ],
      },
    });

    expect(snapshot.todaysLogs).toEqual([]);
    expect(snapshot.currentSession).toBeNull();
    expect(snapshot.isDeloadOverlayActive).toBe(false);
    expect(snapshot.displayedSessions[0]?.displayState).toBe("base_done");
    expect(snapshot.displayedSessions[1]?.displayState).toBe("up_next");
    expect(snapshot.displayedSessions[1]?.session.exercises[0]?.targetSets).toBe(3);
    expect(snapshot.coachCardStaleReason).toBe("ended_deload");
    expect(snapshot.effectiveCoachWorkout).toBeUndefined();
  });

  it("Row 3: Deload sets logged (isDeload: true) -> Deload completed (>=72h) same day with auto Week-1 restart", () => {
    const start = new Date("2026-06-05T09:00:00.000Z");
    const phase = createDeloadPhase(4, ["sustainedHighRpe"], start);
    const completedAt = new Date("2026-06-10T10:00:00.000Z");
    const completedPhase = completeDeloadEarly(phase, completedAt);
    const now = new Date("2026-06-10T10:15:00.000Z");

    const restartedPlan = makePlan("2026-06-01T08:00:00.000Z").restartCycle(completedAt);
    const logs = [
      makeLog("Incline Dumbbell Press", 64, 8, "2026-06-03T09:00:00.000Z", { isDeload: false }),
      makeLog("Incline Dumbbell Press", 56, 8, "2026-06-10T09:30:00.000Z", { isDeload: true }),
    ];

    const deloadContext = resolveDeloadPhaseContext([completedPhase], now);
    const snapshot = resolveTrainingPhaseSnapshot({
      plan: restartedPlan,
      baseCompletions: [],
      deloadContext,
      logs,
      coachCard: {
        timestamp: "2026-06-10T09:15:00.000Z",
        workout: [
          {
            exerciseName: "Incline Dumbbell Press",
            targetSets: 2,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 10,
            loadType: "external",
            targetWeightKg: 56,
            targetRpe: 6.5,
          },
        ],
      },
    });

    expect(snapshot.todaysLogs).toEqual([]);
    expect(snapshot.currentSession).toBeNull();
    expect(snapshot.sessionStartBoundaryMs).toBe(completedAt.getTime());
    expect(snapshot.activeWorkout?.[0]?.targetRpe).toBe(8.5);
    expect(snapshot.isDeloadOverlayActive).toBe(false);
    expect(snapshot.activeSessionIndex).toBe(0);
    expect(snapshot.displayedSessions[0]?.displayState).toBe("up_next");
    expect(snapshot.coachCardStaleReason).toBe("ended_deload");
  });

  it("Row 4: Normal sets logged -> <45 min gap with no phase change stays seamlessly mid-workout", () => {
    const plan = makePlan("2026-06-01T08:00:00.000Z");
    const logs = [makeLog("Incline Dumbbell Press", 64, 8, "2026-06-10T09:00:00.000Z")];
    const now = new Date("2026-06-10T09:20:00.000Z");

    const deloadContext = resolveDeloadPhaseContext([], now);
    const coachWorkout = plan.sessions[0].exercises;
    const snapshot = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [],
      deloadContext,
      logs,
      coachCard: {
        timestamp: "2026-06-10T08:45:00.000Z",
        workoutContext: {
          trainingDay: "2026-06-10",
          planCreatedAt: plan.createdAt,
          sessionId: "W1-S1",
        },
        workout: coachWorkout,
      },
    });

    expect(snapshot.currentSession?.phase).toBe("mid-workout");
    expect(snapshot.todaysLogs).toEqual(logs);
    expect(snapshot.coachCardStaleReason).toBeNull();
    expect(snapshot.effectiveCoachWorkout).toEqual(coachWorkout);
    expect(snapshot.activeWorkout).toEqual(coachWorkout);
    expect(snapshot.activeSessionIndex).toBe(0);
  });

  it("supports PlanTab base view toggle during active deload without mutating base plan", () => {
    const plan = makePlan("2026-06-01T08:00:00.000Z");
    const activePhase = createDeloadPhase(4, ["manual"], new Date("2026-06-10T09:00:00.000Z"));
    const now = new Date("2026-06-10T10:00:00.000Z");
    const deloadContext = resolveDeloadPhaseContext([activePhase], now);

    const baseView = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [],
      deloadContext,
      logs: [],
      planViewMode: "base",
    });

    expect(baseView.isDeloadOverlayActive).toBe(false);
    expect(baseView.displayedSessions[0]?.session.exercises[0]?.targetSets).toBe(3);
    expect(baseView.displayedSessions[0]?.session.exercises[0]?.targetWeightKg).toBe(64);
  });
});

describe("TrainingPhaseSnapshot Deterministic Session Selection & Attribution", () => {
  it("evaluates live completion via capped planned working-set ratio (>= 50%), excluding pure cardio/mobility", () => {
    const plan = TrainingPlan.create("2026-06-01T08:00:00.000Z", 1, [
      {
        weekNumber: 1,
        sessionLabel: "Full Body",
        focusDescription: "Compounds + Warmup",
        exercises: [
          {
            exerciseName: "Back Squat",
            targetSets: 4,
            targetMetric: "reps",
            targetRepsMin: 5,
            targetRepsMax: 5,
            movementPattern: "compound_squat",
            loadType: "external",
          },
          {
            exerciseName: "Bench Press",
            targetSets: 4,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 6,
            movementPattern: "compound_push",
            loadType: "external",
          },
          {
            exerciseName: "Rowing Machine",
            targetSets: 1,
            targetMetric: "duration",
            targetDurationSeconds: 300,
            movementPattern: "cardio",
            loadType: "none",
          },
          {
            exerciseName: "Hip Flexor Stretch",
            targetSets: 1,
            targetMetric: "duration",
            targetDurationSeconds: 60,
            movementPattern: "mobility_stretch",
            loadType: "none",
          },
        ],
      },
    ]);
    const now = new Date(2026, 5, 10, 11, 0, 0);
    const deloadContext = resolveDeloadPhaseContext([], now);

    // Doing only the 2 unloaded cardio/mobility items (0/8 resistance sets) must NOT satisfy the session
    const cardioOnlyLogs = [
      makeLog("Rowing Machine", 0, 0, new Date(2026, 5, 10, 10, 0, 0), { duration: 5 }),
      makeLog("Hip Flexor Stretch", 0, 0, new Date(2026, 5, 10, 10, 10, 0), { duration: 1 }),
    ];
    const snapCardio = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [],
      deloadContext,
      logs: cardioOnlyLogs,
    });
    expect(snapCardio.effectiveBaseCompletions).toEqual([]);

    // 3 sets of Squat (3/8 = 37.5%) is still below 50%
    const partialLogs = [
      makeLog("Back Squat", 100, 5, new Date(2026, 5, 10, 10, 0, 0)),
      makeLog("Back Squat", 100, 5, new Date(2026, 5, 10, 10, 5, 0)),
      makeLog("Back Squat", 100, 5, new Date(2026, 5, 10, 10, 10, 0)),
    ];
    const snapPartial = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [],
      deloadContext,
      logs: partialLogs,
    });
    expect(snapPartial.effectiveBaseCompletions).toEqual([]);

    // 6 sets of Squat (capped at targetSets=4) => 4/8 = 50% => satisfied!
    // Also verify 2 sets Squat + 2 sets Bench = 4/8 = 50% => satisfied!
    const halfAcrossBoth = [
      makeLog("Back Squat", 100, 5, new Date(2026, 5, 10, 10, 0, 0)),
      makeLog("Back Squat", 100, 5, new Date(2026, 5, 10, 10, 5, 0)),
      makeLog("Bench Press", 80, 6, new Date(2026, 5, 10, 10, 15, 0)),
      makeLog("Bench Press", 80, 6, new Date(2026, 5, 10, 10, 20, 0)),
    ];
    const snapHalf = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [],
      deloadContext,
      logs: halfAcrossBoth,
    });
    expect(snapHalf.effectiveBaseCompletions).toEqual([
      {
        sessionId: "W1-S1",
        completedTrainingDay: "2026-06-10",
        completedAt: new Date(2026, 5, 10, 10, 20, 0).toISOString(),
        source: "auto",
      },
    ]);
  });

  it("counts unweighted isometric core resistance holds toward capped SessionCompletion", () => {
    const plan = TrainingPlan.create("2026-06-01T08:00:00.000Z", 1, [
      {
        weekNumber: 1,
        sessionLabel: "Core & Conditioning",
        focusDescription: "Isometric core + mobility",
        exercises: [
          {
            exerciseName: "Plank",
            targetSets: 4,
            targetMetric: "duration",
            targetDurationSeconds: 60,
            movementPattern: "core",
            loadType: "bodyweight",
          },
          {
            exerciseName: "Hip Flexor Stretch",
            targetSets: 2,
            targetMetric: "duration",
            targetDurationSeconds: 45,
            movementPattern: "mobility_stretch",
            loadType: "none",
          },
        ],
      },
    ]);
    const now = new Date(2026, 5, 10, 11, 0, 0);
    const snap = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [],
      deloadContext: resolveDeloadPhaseContext([], now),
      logs: [
        makeLog("Plank", 0, 0, new Date(2026, 5, 10, 10, 0, 0), { duration: 1 }),
        makeLog("Plank", 0, 0, new Date(2026, 5, 10, 10, 3, 0), { duration: 1 }),
      ],
    });
    // 2/4 resistance sets = 50% (Hip Flexor Stretch excluded as unloaded mobility_stretch)
    expect(snap.effectiveBaseCompletions).toHaveLength(1);
    expect(snap.effectiveBaseCompletions[0]?.sessionId).toBe("W1-S1");
  });

  it("never satisfies an empty exercise list and ignores synthetic logs", () => {
    const emptyPlan = TrainingPlan.create("2026-06-01T08:00:00.000Z", 1, [
      { weekNumber: 1, sessionLabel: "Empty", focusDescription: "None", exercises: [] },
    ]);
    const now = new Date(2026, 5, 10, 11, 0, 0);
    const snapEmpty = resolveTrainingPhaseSnapshot({
      plan: emptyPlan,
      baseCompletions: [],
      deloadContext: resolveDeloadPhaseContext([], now),
      logs: [makeLog("Bench Press", 80, 8, new Date(2026, 5, 10, 10, 0, 0))],
    });
    expect(snapEmpty.effectiveBaseCompletions).toEqual([]);

    const plan = makePlan("2026-06-01T08:00:00.000Z");
    const syntheticLogs = [
      makeLog("Incline Dumbbell Press", 64, 8, new Date(2026, 5, 10, 10, 0, 0), {
        synthetic: true,
      }),
      makeLog("Incline Dumbbell Press", 64, 8, new Date(2026, 5, 10, 10, 5, 0), {
        synthetic: true,
      }),
      makeLog("Incline Dumbbell Press", 64, 8, new Date(2026, 5, 10, 10, 10, 0), {
        synthetic: true,
      }),
    ];
    const snapSynth = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [],
      deloadContext: resolveDeloadPhaseContext([], now),
      logs: syntheticLogs,
    });
    expect(snapSynth.activeSessionLogs).toEqual([]);
    expect(snapSynth.effectiveBaseCompletions).toEqual([]);
  });

  it("pins today's auto-completed session across HomeTab, PlanTab, and Coach DTO, and reverts live when sets are deleted", () => {
    const plan = makePlan("2026-06-01T08:00:00.000Z");
    const now = new Date(2026, 5, 10, 11, 0, 0);
    const deloadContext = resolveDeloadPhaseContext([], now);

    // 3 sets of Incline DB Press out of 6 total planned sets = 50%
    const logs = [
      makeLog("Incline Dumbbell Press", 64, 8, new Date(2026, 5, 10, 10, 0, 0)),
      makeLog("Incline Dumbbell Press", 64, 8, new Date(2026, 5, 10, 10, 5, 0)),
      makeLog("Incline Dumbbell Press", 64, 8, new Date(2026, 5, 10, 10, 10, 0)),
    ];

    const midWorkout = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [],
      deloadContext,
      logs,
    });

    // Single source of truth: pinned on W1-S1 (does NOT jump PlanTab or Coach ahead to W1-S2)
    expect(midWorkout.todayTargetSession?.id).toBe("W1-S1");
    expect(midWorkout.nextSession?.id).toBe("W1-S1");
    expect(midWorkout.activeSessionIndex).toBe(0);
    expect(midWorkout.effectiveBaseCompletions).toHaveLength(1);

    // Deleting 1 set drops below 50% (2/6 = 33%) -> immediately reverts today's auto completion
    const afterDelete = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: midWorkout.effectiveBaseCompletions,
      deloadContext,
      logs: logs.slice(0, 2),
    });
    expect(afterDelete.effectiveBaseCompletions).toEqual([]);
    expect(afterDelete.todayTargetSession?.id).toBe("W1-S1");

    // Next TrainingDay morning (>= 04:00 and >= 4h cooldown) -> W1-S1 finalized, W1-S2 is UP NEXT
    const nextDay = new Date(2026, 5, 11, 8, 0, 0);
    const snapNextDay = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: midWorkout.effectiveBaseCompletions,
      deloadContext: resolveDeloadPhaseContext([], nextDay),
      logs,
    });
    expect(snapNextDay.todayTargetSession?.id).toBe("W1-S2");
    expect(snapNextDay.nextSession?.id).toBe("W1-S2");
    expect(snapNextDay.displayedSessions[0]?.displayState).toBe("base_done");
    expect(snapNextDay.displayedSessions[1]?.displayState).toBe("up_next");
  });

  it("keeps Week 2 active without Week-1 hijack when Week 1 and Week 2 share exercises with progressive sets", () => {
    const plan = TrainingPlan.create("2026-06-01T08:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Push W1",
        focusDescription: "Chest",
        exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
      },
      {
        weekNumber: 2,
        sessionLabel: "Push W2",
        focusDescription: "Chest Progression",
        exercises: [
          { exerciseName: "Bench Press", targetSets: 4 },
          { exerciseName: "Incline Press", targetSets: 4 },
        ],
      },
    ]);

    const w1Done: SessionCompletion[] = [
      {
        sessionId: "W1-S1",
        completedTrainingDay: "2026-06-03",
        completedAt: "2026-06-03T11:00:00.000Z",
        source: "auto",
      },
    ];
    const now = new Date(2026, 5, 10, 10, 20, 0);
    // Logging 3 sets of Bench Press today (would have satisfied W1's 3 sets, but only 3/8 of W2)
    const w2PartialLogs = [
      makeLog("Bench Press", 85, 8, new Date(2026, 5, 10, 10, 0, 0)),
      makeLog("Bench Press", 85, 8, new Date(2026, 5, 10, 10, 5, 0)),
      makeLog("Bench Press", 85, 8, new Date(2026, 5, 10, 10, 10, 0)),
    ];

    const snapshot = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: w1Done,
      deloadContext: resolveDeloadPhaseContext([], now),
      logs: w2PartialLogs,
    });

    expect(snapshot.todayTargetSession?.id).toBe("W2-S1");
    expect(snapshot.activeWorkout?.[0]?.targetSets).toBe(4);
    expect(snapshot.effectiveBaseCompletions).toEqual(w1Done);
  });

  it("unifies >45-minute mid-workout pauses and midnight crossings on TrainingDay boundaries", () => {
    const plan = makePlan("2026-06-01T08:00:00.000Z");

    // 70-minute mid-workout pause on the same TrainingDay
    const pauseLogs = [
      makeLog("Incline Dumbbell Press", 64, 8, new Date(2026, 5, 10, 9, 0, 0)),
      makeLog("Incline Dumbbell Press", 64, 8, new Date(2026, 5, 10, 9, 5, 0)),
      makeLog("Incline Dumbbell Press", 64, 8, new Date(2026, 5, 10, 10, 20, 0)),
    ];
    const snapPause = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [],
      deloadContext: resolveDeloadPhaseContext([], new Date(2026, 5, 10, 10, 30, 0)),
      logs: pauseLogs,
    });
    expect(snapPause.todaysLogs).toHaveLength(3);
    expect(snapPause.activeSessionLogs).toHaveLength(3);
    expect(snapPause.effectiveBaseCompletions).toHaveLength(1);
    expect(snapPause.sessionStartBoundaryMs).toBe(new Date(2026, 5, 10, 4, 0, 0).getTime());
    expect(snapPause.progressionBoundaryMs).toBe(new Date(2026, 5, 10, 4, 0, 0).getTime());

    // Midnight crossing: 23:15 -> 00:20
    const midnightLogs = [
      makeLog("Incline Dumbbell Press", 64, 8, new Date(2026, 5, 10, 23, 15, 0)),
      makeLog("Incline Dumbbell Press", 64, 8, new Date(2026, 5, 10, 23, 25, 0)),
      makeLog("Incline Dumbbell Press", 64, 8, new Date(2026, 5, 11, 0, 20, 0)),
    ];
    const snapMidnight = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [],
      deloadContext: resolveDeloadPhaseContext([], new Date(2026, 5, 11, 0, 30, 0)),
      logs: midnightLogs,
    });
    expect(snapMidnight.currentTrainingDay).toBe("2026-06-10");
    expect(snapMidnight.todaysLogs).toHaveLength(3);
    expect(snapMidnight.effectiveBaseCompletions[0]?.completedTrainingDay).toBe("2026-06-10");
  });

  it("never marks planned sessions DONE from unrelated off-plan logs, and completes cleanly on Coach-substituted exercises", () => {
    const plan = makePlan("2026-06-01T08:00:00.000Z");
    const now = new Date(2026, 5, 10, 11, 0, 0);
    const deloadContext = resolveDeloadPhaseContext([], now);

    // Doing 10 sets of completely different chest/back exercises without Coach substitution or swap
    const offPlanLogs = Array.from({ length: 6 }, (_, i) =>
      makeLog("Cable Fly", 20, 12, new Date(2026, 5, 10, 10, i * 2, 0)),
    );
    const snapOff = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [],
      deloadContext,
      logs: offPlanLogs,
    });
    expect(snapOff.effectiveBaseCompletions).toEqual([]);

    // Same logs when Coach explicitly adapted today's W1-S1 workout to Cable Fly
    const snapAdapted = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [],
      deloadContext,
      logs: offPlanLogs.slice(0, 3),
      coachCard: {
        timestamp: new Date(2026, 5, 10, 9, 0, 0).toISOString(),
        workoutContext: {
          trainingDay: "2026-06-10",
          planCreatedAt: plan.createdAt,
          sessionId: "W1-S1",
        },
        workout: [
          {
            exerciseName: "Cable Fly",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 12,
            targetRepsMax: 12,
          },
          {
            exerciseName: "Cable Row",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 12,
            targetRepsMax: 12,
          },
        ],
      },
    });
    expect(snapAdapted.effectiveBaseCompletions).toHaveLength(1);
    expect(snapAdapted.effectiveBaseCompletions[0]?.sessionId).toBe("W1-S1");
  });

  it("advances UP NEXT immediately on manual completion and splits isCycleCompleteView vs isCycleReadyForAutoRegeneration", () => {
    const plan = makePlan("2026-06-01T08:00:00.000Z");
    const now = new Date(2026, 5, 10, 11, 0, 0);
    const deloadContext = resolveDeloadPhaseContext([], now);

    // Manual Mark done on W1-S1 immediately advances to W1-S2 (never pins W1-S1)
    const manualW1: SessionCompletion[] = [
      {
        sessionId: "W1-S1",
        completedTrainingDay: "2026-06-10",
        completedAt: now.toISOString(),
        source: "manual",
      },
    ];
    const snapAfterManual1 = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: manualW1,
      dailySelection: {
        kind: "planned",
        sessionId: "W1-S1",
        trainingDay: "2026-06-10",
        planCreatedAt: plan.createdAt,
        selectedAt: new Date(2026, 5, 10, 9, 0, 0).toISOString(),
      },
      deloadContext,
      logs: [],
    });
    expect(snapAfterManual1.todayTargetSession?.id).toBe("W1-S2");
    expect(snapAfterManual1.activeDailySelection).toBeNull();

    // Manual Mark done on final session W1-S2 shows Cycle Complete UI immediately,
    // WITHOUT triggering same-day background auto-regeneration
    const manualAll: SessionCompletion[] = [
      ...manualW1,
      {
        sessionId: "W1-S2",
        completedTrainingDay: "2026-06-10",
        completedAt: now.toISOString(),
        source: "manual",
      },
    ];
    const snapManualFinal = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: manualAll,
      deloadContext,
      logs: [],
    });
    expect(snapManualFinal.isCycleCompleted).toBe(true);
    expect(snapManualFinal.isCycleCompleteView).toBe(true);
    expect(snapManualFinal.isCycleReadyForAutoRegeneration).toBe(false);
    expect(snapManualFinal.todayTargetSession).toBeUndefined();
    expect(snapManualFinal.activeWorkout).toBeNull();

    // Next TrainingDay + 4h cooldown -> auto-regeneration becomes ready
    const nextMorning = new Date(2026, 5, 11, 8, 0, 0);
    const snapNextMorning = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: manualAll,
      deloadContext: resolveDeloadPhaseContext([], nextMorning),
      logs: [],
    });
    expect(snapNextMorning.isCycleReadyForAutoRegeneration).toBe(true);
  });

  it("supports two-a-day training via activeSessionLogs cutoff (other auto completions only, never manual)", () => {
    const plan = makePlan("2026-06-01T08:00:00.000Z");
    const morningDoneAt = new Date(2026, 5, 10, 9, 30, 0);
    const eveningStartAt = new Date(2026, 5, 10, 18, 0, 0);
    const now = new Date(2026, 5, 10, 18, 30, 0);

    const morningCompletion: SessionCompletion = {
      sessionId: "W1-S1",
      completedTrainingDay: "2026-06-10",
      completedAt: morningDoneAt.toISOString(),
      source: "auto",
    };

    const logs = [
      makeLog("Incline Dumbbell Press", 64, 8, new Date(2026, 5, 10, 9, 10, 0)),
      makeLog("Incline Dumbbell Press", 64, 8, new Date(2026, 5, 10, 9, 20, 0)),
      makeLog("Incline Dumbbell Press", 64, 8, morningDoneAt),
      // Evening Session B sets logged BEFORE swapping retroactively at 18:25
      makeLog("Romanian Deadlift", 120, 8, eveningStartAt),
      makeLog("Romanian Deadlift", 120, 8, new Date(2026, 5, 10, 18, 10, 0)),
      makeLog("Romanian Deadlift", 120, 8, new Date(2026, 5, 10, 18, 20, 0)),
    ];

    const swapToB: DailySessionSelection = {
      kind: "planned",
      sessionId: "W1-S2",
      trainingDay: "2026-06-10",
      planCreatedAt: plan.createdAt,
      selectedAt: new Date(2026, 5, 10, 18, 25, 0).toISOString(),
    };

    const snapshot = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [morningCompletion],
      dailySelection: swapToB,
      deloadContext: resolveDeloadPhaseContext([], now),
      logs,
    });

    // todaysLogs retains all 6 sets; activeSessionLogs contains only the 3 evening sets after morning auto completion
    expect(snapshot.todaysLogs).toHaveLength(6);
    expect(snapshot.activeSessionLogs).toHaveLength(3);
    expect(snapshot.todayTargetSession?.id).toBe("W1-S2");
    expect(snapshot.sessionSelection).toBe("swapped");
    // Session A remains frozen DONE, Session B is now ALSO auto-completed
    expect(snapshot.effectiveBaseCompletions.map((c) => c.sessionId).sort()).toEqual([
      "W1-S1",
      "W1-S2",
    ]);

    // Verify manual Mark done on W1-S1 at 18:22 does NOT cut off W1-S2 logs logged at 18:00-18:20
    const manualMorning: SessionCompletion = {
      sessionId: "W1-S1",
      completedTrainingDay: "2026-06-10",
      completedAt: new Date(2026, 5, 10, 18, 22, 0).toISOString(),
      source: "manual",
    };
    const snapManualUnblocked = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [manualMorning],
      deloadContext: resolveDeloadPhaseContext([], now),
      logs: logs.slice(3), // 3 RDL sets at 18:00-18:20
    });
    expect(snapManualUnblocked.activeSessionLogs).toHaveLength(3);
    expect(snapManualUnblocked.effectiveBaseCompletions.map((c) => c.sessionId).sort()).toEqual([
      "W1-S1",
      "W1-S2",
    ]);
  });

  it("handles reload-safe DeloadCompletionState wrap-around, swaps, and closed-deload selection expiry", () => {
    const plan = makePlan("2026-06-01T08:00:00.000Z");
    const deloadStart = new Date(2026, 5, 10, 8, 0, 0);
    const activePhase = createDeloadPhase(4, ["manual"], deloadStart);
    const day2 = new Date(2026, 5, 11, 10, 0, 0);

    // Base had W1-S1 completed pre-deload; during deload Day 1 user completed W1-S2
    const baseCompletions: SessionCompletion[] = [
      {
        sessionId: "W1-S1",
        completedTrainingDay: "2026-06-08",
        completedAt: "2026-06-08T10:00:00.000Z",
        source: "auto",
      },
    ];
    const deloadState: DeloadCompletionState = {
      deloadStartedAt: deloadStart.toISOString(),
      planCreatedAt: plan.createdAt,
      hasWrapped: false,
      records: [
        {
          sessionId: "W1-S2",
          completedTrainingDay: "2026-06-10",
          completedAt: new Date(2026, 5, 10, 10, 0, 0).toISOString(),
          source: "auto",
        },
      ],
    };

    // On Day 2, all sessions (base W1-S1 + deload W1-S2) are finalized -> wraps to hasWrapped: true, records: []
    const snapWrapped = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions,
      deloadCompletions: deloadState,
      deloadContext: resolveDeloadPhaseContext([activePhase], day2),
      logs: [],
    });

    expect(snapWrapped.effectiveDeloadCompletions?.hasWrapped).toBe(true);
    expect(snapWrapped.effectiveDeloadCompletions?.records).toEqual([]);
    expect(snapWrapped.todayTargetSession?.id).toBe("W1-S1");
    expect(snapWrapped.activeWorkout?.[0]?.targetSets).toBe(2); // DeloadOverlay applied
    expect(snapWrapped.effectiveBaseCompletions).toEqual(baseCompletions); // baseCompletions read-only

    // Closed deload invalidates any DailySessionSelection created before deload end
    const canceledPhase = completeDeloadEarly(activePhase, new Date(2026, 5, 10, 12, 0, 0));
    const snapAfterCancel = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions,
      dailySelection: {
        kind: "planned",
        sessionId: "W1-S2",
        trainingDay: "2026-06-10",
        planCreatedAt: plan.createdAt,
        selectedAt: new Date(2026, 5, 10, 11, 0, 0).toISOString(), // before 12:00 cancel
      },
      deloadContext: resolveDeloadPhaseContext([canceledPhase], new Date(2026, 5, 10, 12, 5, 0)),
      logs: [],
    });
    expect(snapAfterCancel.activeDailySelection).toBeNull();
  });

  it("overrides Coach rest day locally when DailySessionSelection is newer, handles off_plan, and computes daysSinceLastLog", () => {
    const plan = makePlan("2026-06-01T08:00:00.000Z");
    const now = new Date(2026, 5, 25, 10, 0, 0);
    const oldLog = makeLog("Bench Press", 80, 8, new Date(2026, 5, 10, 10, 0, 0)); // 15 days ago

    const restDayOverride: DailySessionSelection = {
      kind: "planned",
      sessionId: "W1-S1",
      trainingDay: "2026-06-25",
      planCreatedAt: plan.createdAt,
      selectedAt: new Date(2026, 5, 25, 9, 30, 0).toISOString(),
    };

    const snapOverride = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [],
      dailySelection: restDayOverride,
      deloadContext: resolveDeloadPhaseContext([], now),
      logs: [oldLog],
      coachCard: {
        timestamp: new Date(2026, 5, 25, 9, 0, 0).toISOString(),
        workoutContext: {
          trainingDay: "2026-06-25",
          planCreatedAt: plan.createdAt,
          sessionId: "W1-S1",
        },
        workout: [], // Rest Day card from 09:00
      },
    });

    expect(snapOverride.effectiveCoachWorkout).toBeUndefined();
    expect(snapOverride.activeWorkout).toEqual(plan.sessions[0].exercises);
    expect(snapOverride.daysSinceLastLog).toBe(15);

    // Off-plan mode rejects W1-S1 coach cards and accepts off_plan coach cards
    const offPlanSelection: DailySessionSelection = {
      kind: "off_plan",
      trainingDay: "2026-06-25",
      planCreatedAt: plan.createdAt,
      selectedAt: new Date(2026, 5, 25, 9, 30, 0).toISOString(),
    };
    const adHocWorkout = [
      {
        exerciseName: "Kettlebell Swing",
        targetSets: 3,
        targetMetric: "reps" as const,
        targetRepsMin: 15,
        targetRepsMax: 15,
      },
    ];

    const snapOffPlan = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [],
      dailySelection: offPlanSelection,
      deloadContext: resolveDeloadPhaseContext([], now),
      logs: [oldLog],
      coachCard: {
        timestamp: new Date(2026, 5, 25, 9, 45, 0).toISOString(),
        workoutContext: {
          trainingDay: "2026-06-25",
          planCreatedAt: plan.createdAt,
          sessionId: "off_plan",
        },
        workout: adHocWorkout,
      },
    });
    expect(snapOffPlan.sessionSelection).toBe("off_plan");
    expect(snapOffPlan.todayTargetSession).toBeUndefined();
    expect(snapOffPlan.activeWorkout).toEqual(adHocWorkout);
  });

  it("validates CoachWorkoutContext matching cleanly across planned, swapped, off_plan, and legacy cards", () => {
    const ctx = {
      trainingDay: "2026-06-10",
      planCreatedAt: "2026-06-01T08:00:00.000Z",
      sessionId: "W1-S1",
    };
    expect(
      matchesCoachWorkoutContext(ctx, {
        trainingDay: "2026-06-10",
        planCreatedAt: "2026-06-01T08:00:00.000Z",
        sessionId: "W1-S1",
      }),
    ).toBe(true);
    expect(
      matchesCoachWorkoutContext(ctx, {
        trainingDay: "2026-06-10",
        planCreatedAt: "2026-06-01T08:00:00.000Z",
        sessionId: "W1-S2",
      }),
    ).toBe(false);
    expect(
      matchesCoachWorkoutContext(ctx, {
        trainingDay: "2026-06-10",
        planCreatedAt: "2026-06-01T08:00:00.000Z",
        sessionId: "off_plan",
      }),
    ).toBe(false);
    // Off-plan Coach card must NEVER hijack Cycle-Complete view (activeSessionId === undefined) after returning to plan
    expect(
      matchesCoachWorkoutContext(
        {
          trainingDay: "2026-06-10",
          planCreatedAt: "2026-06-01T08:00:00.000Z",
          sessionId: "off_plan",
        },
        {
          trainingDay: "2026-06-10",
          planCreatedAt: "2026-06-01T08:00:00.000Z",
          sessionId: undefined,
        },
      ),
    ).toBe(false);
    // Untagged cards without workoutContext are strictly rejected across all modes
    expect(
      matchesCoachWorkoutContext(undefined, {
        trainingDay: "2026-06-10",
        planCreatedAt: "2026-06-01T08:00:00.000Z",
        sessionId: "W1-S1",
      }),
    ).toBe(false);
    expect(
      matchesCoachWorkoutContext(undefined, {
        trainingDay: "2026-06-10",
        planCreatedAt: "2026-06-01T08:00:00.000Z",
        sessionId: "off_plan",
      }),
    ).toBe(false);
  });
});
