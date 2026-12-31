import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TrainingPlan } from "@/modules/aiCoach/domain";
import { useCoachChatStore, useTrainingPlanStore } from "@/modules/aiCoach/presentation";
import { useDeloadStore } from "@/modules/deload/presentation";
import { useExerciseLogsStore } from "@/modules/trainingLogs/presentation";
import { useHomeWorkoutViewModel } from "./useHomeWorkoutViewModel";

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const mockOpenPrefilledLog = vi.fn();
const mockOpenEditLog = vi.fn();

vi.mock("@/shared/presentation/composables/useLogSheet", () => ({
  useLogSheet: () => ({
    openEditLog: mockOpenEditLog,
    openPrefilledLog: mockOpenPrefilledLog,
  }),
}));

vi.mock("@/modules/aiCoach/presentation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/aiCoach/presentation")>();
  return {
    ...actual,
    useAiOrchestratorStore: () => ({
      ensureSessionAdvice: vi.fn(),
      requestAdvice: vi.fn(),
      generateNewPlan: vi.fn(),
    }),
  };
});

describe("useHomeWorkoutViewModel", () => {
  beforeEach(() => {
    localStorage.clear();
    mockOpenPrefilledLog.mockClear();
    mockOpenEditLog.mockClear();
    setActivePinia(createPinia());
  });

  it("reflects hasActivePlan accurately", () => {
    const planStore = useTrainingPlanStore();
    const vm = useHomeWorkoutViewModel();

    expect(vm.hasActivePlan.value).toBe(false);

    planStore.setPlan(
      TrainingPlan.create("2026-10-29T00:00:00.000Z", 2, [
        {
          weekNumber: 1,
          sessionLabel: "Leg Day",
          focusDescription: "Quads & Glutes",
          exercises: [
            {
              exerciseName: "Squat",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 5,
              targetRepsMax: 5,
              restSeconds: 180,
            },
          ],
        },
      ]),
    );

    expect(vm.hasActivePlan.value).toBe(true);
  });

  it("treats coach rest day as isRestDay even without an active plan", () => {
    const chatStore = useCoachChatStore();
    const vm = useHomeWorkoutViewModel();

    expect(vm.isRestDay.value).toBe(false);

    // Coach gives advice with empty recommendedWorkout (rest day)
    chatStore.addMessage({
      id: "coach-rest",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Take a rest day today to recover.",
        recommendedWorkout: [],
      }),
      timestamp: new Date().toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
      workoutContext: { trainingDay: chatStore.currentSessionId },
    });

    expect(vm.isCoachRestDay.value).toBe(true);
    expect(vm.isRestDay.value).toBe(true);
  });

  it("evaluates isRestDay as false when coach prescribes a workout on a scheduled plan off-day", () => {
    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();

    planStore.setPlan(
      TrainingPlan.create(new Date().toISOString(), 1, [
        {
          weekNumber: 1,
          sessionLabel: "Leg Day",
          focusDescription: "Quads",
          exercises: [
            {
              exerciseName: "Squat",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 5,
              targetRepsMax: 5,
              restSeconds: 180,
            },
          ],
        },
      ]),
    );

    // Coach prescribes an off-day workout today
    chatStore.addMessage({
      id: "coach-off-day-workout",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Here is your off-day arm workout.",
        recommendedWorkout: [
          {
            exerciseName: "Bicep Curls",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 12,
            targetRepsMax: 12,
            restSeconds: 90,
          },
        ],
      }),
      timestamp: new Date().toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
    });

    const vm = useHomeWorkoutViewModel();
    expect(vm.isCoachRestDay.value).toBe(false);
    expect(vm.isRestDay.value).toBe(false);
  });

  it("computes isWorkoutComplete when all exercises reach their target sets", () => {
    const planStore = useTrainingPlanStore();
    const logsStore = useExerciseLogsStore();

    planStore.setPlan(
      TrainingPlan.create(new Date().toISOString(), 1, [
        {
          weekNumber: 1,
          sessionLabel: "Upper Body",
          focusDescription: "Chest",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 10,
              restSeconds: 120,
            },
          ],
        },
      ]),
    );

    const vm = useHomeWorkoutViewModel();
    expect(vm.isWorkoutComplete.value).toBe(false);

    // Log 1st set
    logsStore.addExerciseLog({
      id: "l1",
      exerciseName: "Bench Press",
      reps: 8,
      weight: 80,
      loggedAt: new Date(),
    });

    expect(vm.isWorkoutComplete.value).toBe(false);

    // Log 2nd set (targetSets reached)
    logsStore.addExerciseLog({
      id: "l2",
      exerciseName: "Bench Press",
      reps: 8,
      weight: 80,
      loggedAt: new Date(),
    });

    expect(vm.isWorkoutComplete.value).toBe(true);
  });

  describe("handleLogExercise", () => {
    it("prefills with conservative floor rep target for the first set when no prior sets are logged", () => {
      const vm = useHomeWorkoutViewModel();

      vm.handleLogExercise({
        exerciseName: "Bench Press",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 12,
        loadType: "external",
        targetWeightKg: 100,
        targetRpe: 8,
      });

      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        {
          exerciseName: "Bench Press",
          reps: 8,
          duration: undefined,
          distance: undefined,
          weight: 100,
          rpe: 8,
          loadType: "external",
        },
        null,
      );
    });

    it("prefills with numbers logged in the first set instead of optimum when logging second set", () => {
      const logsStore = useExerciseLogsStore();
      const vm = useHomeWorkoutViewModel();

      // User logged set 1 with adjusted numbers (different from the 8-12 / 100kg optimum)
      logsStore.addExerciseLog({
        id: "set-1",
        exerciseName: "Bench Press",
        reps: 9,
        weight: 92.5,
        rpe: 8.5,
        loggedAt: new Date(),
      });

      // User clicks to log set 2
      vm.handleLogExercise({
        exerciseName: "Bench Press",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 12,
        loadType: "external",
        targetWeightKg: 100,
        targetRpe: 8,
      });

      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        {
          exerciseName: "Bench Press",
          reps: 9,
          duration: undefined,
          distance: undefined,
          weight: 92.5,
          rpe: 8.5,
          loadType: "external",
        },
        null,
      );
    });

    it("prefills with the latest logged set when multiple sets have already been logged", () => {
      const logsStore = useExerciseLogsStore();
      const vm = useHomeWorkoutViewModel();

      const now = Date.now();
      logsStore.addExerciseLog({
        id: "set-1",
        exerciseName: "Bench Press",
        reps: 10,
        weight: 95,
        rpe: 8,
        loggedAt: new Date(now - 120_000),
      });

      logsStore.addExerciseLog({
        id: "set-2",
        exerciseName: "Bench Press",
        reps: 8,
        weight: 92.5,
        rpe: 9,
        loggedAt: new Date(now - 60_000),
      });

      // User clicks to log set 3
      vm.handleLogExercise({
        exerciseName: "Bench Press",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 12,
        loadType: "external",
        targetWeightKg: 100,
        targetRpe: 8,
      });

      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        {
          exerciseName: "Bench Press",
          reps: 8,
          duration: undefined,
          distance: undefined,
          weight: 92.5,
          rpe: 9,
          loadType: "external",
        },
        null,
      );
    });

    it("prefills duration from previous set for duration-based exercises", () => {
      const logsStore = useExerciseLogsStore();
      const vm = useHomeWorkoutViewModel();

      logsStore.addExerciseLog({
        id: "set-1",
        exerciseName: "Plank",
        duration: 0.75,
        loggedAt: new Date(),
      });

      vm.handleLogExercise({
        exerciseName: "Plank",
        targetSets: 3,
        targetMetric: "duration",
        targetDurationSeconds: 60,
      });

      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        {
          exerciseName: "Plank",
          reps: undefined,
          duration: 0.75,
          distance: undefined,
          weight: undefined,
          rpe: undefined,
        },
        null,
      );
    });

    it("does not populate reps for duration exercises when prior set has no logged volume", () => {
      const logsStore = useExerciseLogsStore();
      const vm = useHomeWorkoutViewModel();

      logsStore.addExerciseLog({
        id: "set-1",
        exerciseName: "Plank",
        weight: 10, // Weighted plank with only weight logged
        loggedAt: new Date(),
      });

      vm.handleLogExercise({
        exerciseName: "Plank",
        targetSets: 3,
        targetMetric: "duration",
        targetDurationSeconds: 60,
      });

      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        {
          exerciseName: "Plank",
          reps: undefined,
          duration: 1, // 60s -> 1.0 min
          distance: undefined,
          weight: 10,
          rpe: undefined,
        },
        null,
      );
    });

    it("prefills distance from previous set or plan target for distance-based exercises", () => {
      const logsStore = useExerciseLogsStore();
      const vm = useHomeWorkoutViewModel();

      // Prefill from plan target
      vm.handleLogExercise({
        exerciseName: "Running",
        targetSets: 1,
        targetDistanceMeters: 5000,
        targetDurationSeconds: 1800,
      });

      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        {
          exerciseName: "Running",
          reps: undefined,
          duration: 30, // 1800s -> 30 min
          distance: 5000,
          weight: undefined,
          rpe: undefined,
        },
        null,
      );

      // Prefill from previous set
      mockOpenPrefilledLog.mockClear();
      logsStore.addExerciseLog({
        id: "set-1",
        exerciseName: "Running",
        distance: 5200,
        duration: 31.5,
        loggedAt: new Date(),
      });

      vm.handleLogExercise({
        exerciseName: "Running",
        targetSets: 2,
        targetDistanceMeters: 5000,
        targetDurationSeconds: 1800,
      });

      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        {
          exerciseName: "Running",
          reps: undefined,
          duration: 31.5,
          distance: 5200,
          weight: undefined,
          rpe: undefined,
        },
        null,
      );
    });

    it("preserves planned target duration when prior set only logged distance", () => {
      const logsStore = useExerciseLogsStore();
      const vm = useHomeWorkoutViewModel();

      logsStore.addExerciseLog({
        id: "set-1",
        exerciseName: "Running",
        distance: 5200,
        loggedAt: new Date(),
      });

      vm.handleLogExercise({
        exerciseName: "Running",
        targetSets: 2,
        targetDistanceMeters: 5000,
        targetDurationSeconds: 1800,
      });

      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        {
          exerciseName: "Running",
          reps: undefined,
          duration: 30, // Retained from targetDurationSeconds (1800s / 60)
          distance: 5200, // Retained from previous set
          weight: undefined,
          rpe: undefined,
        },
        null,
      );
    });

    it("suppresses reps when targetMetric is distance on distance-based exercises", () => {
      const vm = useHomeWorkoutViewModel();

      vm.handleLogExercise({
        exerciseName: "Farmer's Walk",
        targetSets: 3,
        targetMetric: "distance",
        targetDistanceMeters: 40,
        loadType: "external",
        targetWeightKg: 40,
      });

      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        {
          exerciseName: "Farmer's Walk",
          reps: undefined,
          duration: undefined,
          distance: 40,
          weight: 40,
          rpe: undefined,
          loadType: "external",
        },
        null,
      );
    });

    it("prefills targetRepsMin (falling back to targetRepsMax) and forwards isUnilateral from numeric TargetMetric fields", () => {
      const vm = useHomeWorkoutViewModel();

      vm.handleLogExercise({
        exerciseName: "Bulgarian Split Squat",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 12,
        loadType: "external",
        targetWeightKg: 60,
        targetRpe: 8.5,
        isUnilateral: true,
      });

      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        {
          exerciseName: "Bulgarian Split Squat",
          reps: 8,
          duration: undefined,
          distance: undefined,
          weight: 60,
          rpe: 8.5,
          loadType: "external",
          isUnilateral: true,
        },
        null,
      );

      mockOpenPrefilledLog.mockClear();
      vm.handleLogExercise({
        exerciseName: "Weighted Pull-Ups",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMax: 10,
        loadType: "weighted_bodyweight",
        targetWeightKg: 10,
      });

      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        {
          exerciseName: "Weighted Pull-Ups",
          reps: 10,
          duration: undefined,
          distance: undefined,
          weight: 10,
          rpe: undefined,
          loadType: "weighted_bodyweight",
        },
        null,
      );
    });

    it("respects user RPE opt-out from previous set instead of re-enabling planned targetRpe", () => {
      const logsStore = useExerciseLogsStore();
      const vm = useHomeWorkoutViewModel();

      logsStore.addExerciseLog({
        id: "set-1",
        exerciseName: "Bench Press",
        reps: 8,
        weight: 80,
        loggedAt: new Date(),
      });

      vm.handleLogExercise({
        exerciseName: "Bench Press",
        targetSets: 3,
        targetMetric: "reps",
        targetRepsMin: 8,
        targetRepsMax: 10,
        loadType: "external",
        targetWeightKg: 80,
        targetRpe: 8.5,
      });

      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        {
          exerciseName: "Bench Press",
          reps: 8,
          duration: undefined,
          distance: undefined,
          weight: 80,
          rpe: undefined,
          loadType: "external",
        },
        null,
      );
    });
  });

  describe("deck & superset selection", () => {
    it("resolves activeExerciseForDeck and isHighlighted in sync with selectSupersetExercise and resets on set log", async () => {
      const { nextTick } = await import("vue");
      const planStore = useTrainingPlanStore();
      const logsStore = useExerciseLogsStore();

      planStore.setPlan(
        TrainingPlan.create(new Date().toISOString(), 1, [
          {
            weekNumber: 1,
            sessionLabel: "Upper Body Superset",
            focusDescription: "Chest & Back",
            exercises: [
              {
                exerciseName: "Bench Press",
                targetSets: 2,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 8,
                loadType: "external",
                targetWeightKg: 80,
                supersetId: "ss-1",
              },
              {
                exerciseName: "Barbell Row",
                targetSets: 2,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 8,
                loadType: "external",
                targetWeightKg: 70,
                supersetId: "ss-1",
              },
              {
                exerciseName: "Lateral Raise",
                targetSets: 2,
                targetMetric: "reps",
                targetRepsMin: 12,
                targetRepsMax: 12,
              },
            ],
          },
        ]),
      );

      const vm = useHomeWorkoutViewModel();

      // Initially points to first exercise in the superset group (index 0)
      expect(vm.visibleGroupIndex.value).toBe(0);
      expect(vm.activeExerciseForDeck.value?.exerciseName).toBe("Bench Press");
      expect(vm.isHighlighted(0, 0)).toBe(true);
      expect(vm.isHighlighted(0, 1)).toBe(false);
      expect(vm.isHighlighted(1, 0)).toBe(false);

      // Selecting the superset partner updates both the deck target and the highlighted card
      vm.selectSupersetExercise("Barbell Row");
      expect(vm.activeExerciseForDeck.value?.exerciseName).toBe("Barbell Row");
      expect(vm.isHighlighted(0, 0)).toBe(false);
      expect(vm.isHighlighted(0, 1)).toBe(true);

      // handleDeckLogCurrent logs the selected superset exercise
      vm.handleDeckLogCurrent();
      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        expect.objectContaining({ exerciseName: "Barbell Row", weight: 70 }),
        null,
      );

      // Logging a set resets selectedSupersetExerciseName back to natural superset rotation
      logsStore.addExerciseLog({
        id: "log-row-1",
        exerciseName: "Barbell Row",
        reps: 8,
        weight: 70,
        loggedAt: new Date(),
      });
      await nextTick();

      // Bench Press now has 0 sets done while Barbell Row has 1, so Bench Press becomes active
      expect(vm.activeExerciseForDeck.value?.exerciseName).toBe("Bench Press");
      expect(vm.isHighlighted(0, 0)).toBe(true);
      expect(vm.isHighlighted(0, 1)).toBe(false);

      // Swiping to group 1 (Lateral Raise) updates deck target and highlight to group 1
      vm.visibleGroupIndex.value = 1;
      await nextTick();
      expect(vm.activeExerciseForDeck.value?.exerciseName).toBe("Lateral Raise");
      expect(vm.isHighlighted(0, 0)).toBe(false);
      expect(vm.isHighlighted(1, 0)).toBe(true);
    });
  });

  describe("sequential plan workout & stale coach message protection", () => {
    it("derives Today's Workout from the next uncompleted session (UP NEXT) rather than today's calendar weekday", () => {
      const planStore = useTrainingPlanStore();

      // Session A is already completed! So UP NEXT in the plan is Session C.
      planStore.setPlan(
        TrainingPlan.create(new Date().toISOString(), 1, [
          {
            weekNumber: 1,
            sessionLabel: "Einheit A",
            focusDescription: "Chest",
            exercises: [
              {
                exerciseName: "Incline DB Press",
                targetSets: 3,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 8,
              },
            ],
          },
          {
            weekNumber: 1,
            sessionLabel: "Einheit C",
            focusDescription: "Bench & Row",
            exercises: [
              {
                exerciseName: "Bench Press",
                targetSets: 3,
                targetMetric: "reps",
                targetRepsMin: 6,
                targetRepsMax: 8,
              },
            ],
          },
        ]),
      );
      const firstSession = planStore.activePlan?.sessions[0];
      if (!firstSession) throw new Error("Expected firstSession");
      planStore.setCompletedSessions([
        {
          sessionId: firstSession.id,
          completedTrainingDay: "1970-01-01",
          completedAt: "1970-01-01T10:00:00.000Z",
          source: "auto",
        },
      ]);

      const vm = useHomeWorkoutViewModel();
      expect(vm.isRestDay.value).toBe(false);
      expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.exerciseName).toBe("Bench Press");
    });

    it("ignores a coach message whose workoutContext targets a previously completed session instead of UP NEXT", () => {
      const planStore = useTrainingPlanStore();
      const chatStore = useCoachChatStore();

      const plan = TrainingPlan.create("2026-11-01T08:00:00.000Z", 1, [
        {
          weekNumber: 1,
          sessionLabel: "Einheit A",
          focusDescription: "Incline & Pull-ups",
          exercises: [
            {
              exerciseName: "Schrägbankdrücken Kurzhanteln",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 8,
            },
            {
              exerciseName: "Klimmzüge",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 8,
            },
          ],
        },
        {
          weekNumber: 1,
          sessionLabel: "Einheit C",
          focusDescription: "Bench & Row",
          exercises: [
            {
              exerciseName: "Bankdrücken",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 8,
            },
            {
              exerciseName: "Seated Cable Row",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 10,
            },
          ],
        },
      ]);
      planStore.setPlan(plan);
      planStore.setCompletedSessions([
        {
          sessionId: "W1-S1",
          completedTrainingDay: "1970-01-01",
          completedAt: "1970-01-01T10:00:00.000Z",
          source: "auto",
        },
      ]);

      chatStore.addMessage({
        id: "coach-stale",
        role: "coach",
        content: JSON.stringify({
          coachMessage: "Focus on Schrägbankdrücken today.",
          recommendedWorkout: [
            {
              exerciseName: "Schrägbankdrücken Kurzhanteln",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 8,
            },
            {
              exerciseName: "Klimmzüge",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 8,
            },
          ],
        }),
        timestamp: new Date().toISOString(),
        sessionId: chatStore.currentSessionId,
        logsCount: 0,
        workoutContext: {
          trainingDay: chatStore.currentSessionId,
          planCreatedAt: plan.createdAt,
          sessionId: "W1-S1",
        },
      });

      const vm = useHomeWorkoutViewModel();
      expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.exerciseName).toBe("Bankdrücken");
    });

    it("keeps today's auto-completed session pinned for the rest of today", () => {
      const planStore = useTrainingPlanStore();
      const logsStore = useExerciseLogsStore();
      const chatStore = useCoachChatStore();

      planStore.setPlan(
        TrainingPlan.create("2026-11-01T08:00:00.000Z", 1, [
          {
            weekNumber: 1,
            sessionLabel: "Einheit A",
            focusDescription: "Chest & Back",
            exercises: [
              {
                exerciseName: "Bench Press",
                targetSets: 2,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 8,
              },
              {
                exerciseName: "Barbell Row",
                targetSets: 2,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 8,
              },
            ],
          },
          {
            weekNumber: 1,
            sessionLabel: "Einheit B",
            focusDescription: "Legs",
            exercises: [
              {
                exerciseName: "Squat",
                targetSets: 3,
                targetMetric: "reps",
                targetRepsMin: 5,
                targetRepsMax: 5,
              },
            ],
          },
        ]),
      );

      const now = new Date();
      logsStore.exerciseLogs = [
        { id: "1", exerciseName: "Bench Press", reps: 8, weight: 60, loggedAt: now },
        { id: "2", exerciseName: "Bench Press", reps: 8, weight: 60, loggedAt: now },
      ];
      planStore.setCompletedSessions([
        {
          sessionId: "W1-S1",
          completedTrainingDay: chatStore.currentSessionId,
          completedAt: now.toISOString(),
          source: "auto",
        },
      ]);

      const vm = useHomeWorkoutViewModel();
      expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.exerciseName).toBe("Bench Press");
    });

    it("keeps active midnight-crossing workout and logs intact across midnight", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-11-06T00:15:00"));

      const chatStore = useCoachChatStore();
      const logsStore = useExerciseLogsStore();

      // Coach prescribed a workout on Thursday evening
      chatStore.addMessage({
        id: "coach-squat",
        role: "coach",
        content: JSON.stringify({
          coachMessage: "Heavy leg day.",
          recommendedWorkout: [{ exerciseName: "Squat", targetSets: 3, restSeconds: 180 }],
        }),
        timestamp: new Date("2026-11-05T23:25:00").toISOString(),
        sessionId: "2026-11-05",
        logsCount: 0,
        workoutContext: { trainingDay: "2026-11-05" },
      });

      // User logged 2 sets before midnight on Thursday and 1 set after midnight on Friday
      logsStore.exerciseLogs = [
        {
          id: "1",
          exerciseName: "Squat",
          reps: 5,
          weight: 100,
          loggedAt: new Date("2026-11-05T23:30:00"),
        },
        {
          id: "2",
          exerciseName: "Squat",
          reps: 5,
          weight: 100,
          loggedAt: new Date("2026-11-05T23:45:00"),
        },
        {
          id: "3",
          exerciseName: "Squat",
          reps: 5,
          weight: 100,
          loggedAt: new Date("2026-11-06T00:05:00"),
        },
      ];

      const vm = useHomeWorkoutViewModel();

      // The coach's prescribed workout must still be active (not replaced or wiped at midnight)
      expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.exerciseName).toBe("Squat");

      // Progress should count all 3 sets (2 before midnight + 1 after midnight)
      const progress = vm.getExerciseProgress("Squat", 3);
      expect(progress.done).toBe(3);
      expect(progress.isCompleted).toBe(true);
      expect(vm.isWorkoutComplete.value).toBe(true);

      vi.useRealTimers();
    });
  });

  it("keeps allWorkoutGroups ids stable when logging sets and adding mid-workout coach Q&A messages", async () => {
    const { nextTick } = await import("vue");
    const chatStore = useCoachChatStore();
    const logsStore = useExerciseLogsStore();

    chatStore.addMessage({
      id: "coach-workout",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Push day ready.",
        recommendedWorkout: [
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
          },
          {
            exerciseName: "Curl",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 12,
            targetRepsMax: 12,
            supersetId: "ss-1",
          },
          {
            exerciseName: "Pushdown",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 12,
            targetRepsMax: 12,
            supersetId: "ss-1",
          },
        ],
      }),
      timestamp: new Date().toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
      workoutContext: { trainingDay: chatStore.currentSessionId },
    });

    const vm = useHomeWorkoutViewModel();
    const initialIds = vm.allWorkoutGroups.value?.map((g) => g.id);
    expect(initialIds).toHaveLength(2);

    logsStore.addExerciseLog({
      id: "set-1",
      exerciseName: "Bench Press",
      reps: 8,
      weight: 80,
      loggedAt: new Date(),
    });
    chatStore.addMessage({
      id: "user-qa",
      role: "user",
      content: "Should I pause at the bottom?",
      timestamp: new Date().toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 1,
    });
    chatStore.addMessage({
      id: "coach-qa",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Keep a controlled 1-second pause on the chest.",
      }),
      timestamp: new Date().toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 1,
    });
    await nextTick();

    expect(vm.allWorkoutGroups.value?.map((g) => g.id)).toEqual(initialIds);
  });

  it("passes restSeconds from active 2-week plan when no coach message exists today", () => {
    const planStore = useTrainingPlanStore();
    planStore.setPlan(
      TrainingPlan.create(new Date().toISOString(), 2, [
        {
          weekNumber: 1,
          sessionLabel: "Lower Body",
          focusDescription: "Squat focus",
          exercises: [
            {
              exerciseName: "Squat",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 5,
              targetRepsMax: 5,
              restSeconds: 180,
            },
          ],
        },
      ]),
    );

    const vm = useHomeWorkoutViewModel();
    const exercise = vm.allWorkoutGroups.value?.[0]?.exercises[0];
    expect(exercise).toBeDefined();

    vm.handleLogExercise(exercise!);

    expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
      {
        exerciseName: "Squat",
        reps: 5,
        duration: undefined,
        distance: undefined,
        weight: undefined,
        rpe: undefined,
      },
      180,
    );
  });

  it("does not silently wrap to sessions[0] when all sessions are completed past cooldown, while accepting explicit coach workout", () => {
    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();
    const today = new Date();

    planStore.setPlan(
      TrainingPlan.create("2026-01-01T08:00:00.000Z", 2, [
        {
          weekNumber: 1,
          sessionLabel: "Upper A",
          focusDescription: "Push",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
            },
          ],
        },
        {
          weekNumber: 1,
          sessionLabel: "Lower A",
          focusDescription: "Squat",
          exercises: [
            {
              exerciseName: "Squat",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 5,
              targetRepsMax: 5,
            },
          ],
        },
      ]),
    );
    planStore.setCompletedSessions([
      {
        sessionId: "W1-S1",
        completedTrainingDay: "1970-01-01",
        completedAt: "1970-01-01T10:00:00.000Z",
        source: "auto",
      },
      {
        sessionId: "W1-S2",
        completedTrainingDay: "1970-01-02",
        completedAt: "1970-01-02T10:00:00.000Z",
        source: "auto",
      },
    ]);

    const vm = useHomeWorkoutViewModel();
    expect(vm.allWorkoutGroups.value).toBeNull();

    chatStore.addMessage({
      id: "auto-coach",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Extra lower session",
        recommendedWorkout: [
          {
            exerciseName: "Squat",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 5,
            targetRepsMax: 5,
          },
        ],
      }),
      timestamp: today.toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
      workoutContext: {
        trainingDay: chatStore.currentSessionId,
        planCreatedAt: "2026-01-01T08:00:00.000Z",
      },
    });

    expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.exerciseName).toBe("Squat");
  });

  it("prefers exercise.restSeconds from the displayed 2-week plan over a stale chatStore.currentWorkoutPlan entry", () => {
    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();
    const today = new Date();

    const plan = TrainingPlan.create(today.toISOString(), 2, [
      {
        weekNumber: 1,
        sessionLabel: "Full A",
        focusDescription: "Legs & Bench",
        exercises: [
          {
            exerciseName: "Squat",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 5,
            targetRepsMax: 5,
            restSeconds: 180,
          },
          {
            exerciseName: "Leg Curl",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 10,
            targetRepsMax: 10,
            restSeconds: 90,
          },
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
            restSeconds: 60,
          },
        ],
      },
      {
        weekNumber: 1,
        sessionLabel: "Upper B",
        focusDescription: "Chest & Back",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
            restSeconds: 150,
          },
          {
            exerciseName: "Barbell Row",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
            restSeconds: 120,
          },
          {
            exerciseName: "Pull Up",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
            restSeconds: 120,
          },
        ],
      },
    ]);
    planStore.setPlan(plan);
    planStore.setCompletedSessions([
      {
        sessionId: "W1-S1",
        completedTrainingDay: "1970-01-01",
        completedAt: "1970-01-01T10:00:00.000Z",
        source: "auto",
      },
    ]);

    chatStore.addMessage({
      id: "stale-user",
      role: "user",
      content: "AI request",
      timestamp: today.toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
    });
    chatStore.addMessage({
      id: "stale-coach",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Old session 1",
        recommendedWorkout: [
          { exerciseName: "Squat", targetSets: 3, restSeconds: 180 },
          { exerciseName: "Leg Curl", targetSets: 3, restSeconds: 90 },
          { exerciseName: "Bench Press", targetSets: 3, restSeconds: 60 },
        ],
      }),
      timestamp: today.toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
      workoutContext: {
        trainingDay: chatStore.currentSessionId,
        planCreatedAt: plan.createdAt,
        sessionId: "W1-S1",
      },
    });

    const vm = useHomeWorkoutViewModel();
    const exercise = vm.allWorkoutGroups.value?.[0]?.exercises[0];
    expect(exercise?.exerciseName).toBe("Bench Press");
    expect(exercise?.restSeconds).toBe(150);

    vm.handleLogExercise(exercise!);
    expect(mockOpenPrefilledLog).toHaveBeenCalledWith(expect.anything(), 150);
  });

  it("overlays plan-derived and pre-deload coach workouts without double-discounting in-deload coach workouts and restores targets when canceled", () => {
    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();
    const deloadStore = useDeloadStore();
    const logsStore = useExerciseLogsStore();
    const now = new Date();
    const deloadStartMs = now.getTime() - 60_000;

    logsStore.exerciseLogs = [
      {
        id: "hist-1",
        exerciseName: "Bench Press",
        reps: 8,
        weight: 100,
        rpe: 8,
        loggedAt: new Date(now.getTime() - 48 * 3600_000),
      },
    ];

    planStore.setPlan(
      TrainingPlan.create("2026-10-29T00:00:00.000Z", 2, [
        {
          weekNumber: 1,
          sessionLabel: "Upper A",
          focusDescription: "Chest & Back",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 4,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
              loadType: "external",
              targetWeightKg: 100,
              targetRpe: 8,
              restSeconds: 150,
            },
          ],
        },
      ]),
    );

    deloadStore.history = [
      {
        startedAt: new Date(deloadStartMs).toISOString(),
        endsAt: new Date(deloadStartMs + 7 * 86_400_000).toISOString(),
        fatigueRiskScore: 5,
        triggeredBy: ["sustainedHighRpe"],
      },
    ];

    // 1) Plan-derived workout overlaid during active deload + Set 1 prefill RPE 6.5
    const vm = useHomeWorkoutViewModel();
    expect(vm.isDeloadActive.value).toBe(true);
    let bench = vm.allWorkoutGroups.value?.[0]?.exercises[0];
    expect(bench?.targetSets).toBe(2);
    expect(bench?.targetWeightKg).toBe(90);
    expect(bench?.targetRpe).toBe(6.5);

    vm.handleLogExercise(bench!);
    expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
      expect.objectContaining({ exerciseName: "Bench Press", weight: 90, rpe: 6.5 }),
      150,
    );

    // 2) Pre-deload Coach workout gets overlaid once
    chatStore.addMessage({
      id: "user-pre",
      role: "user",
      content: "Today workout",
      timestamp: new Date(deloadStartMs - 120_000).toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
    });
    chatStore.addMessage({
      id: "coach-pre",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Normal workout",
        recommendedWorkout: [
          {
            exerciseName: "Bench Press",
            targetSets: 4,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
            loadType: "external",
            targetWeightKg: 100,
            targetRpe: 8,
          },
        ],
      }),
      timestamp: new Date(deloadStartMs - 110_000).toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
      workoutContext: {
        trainingDay: chatStore.currentSessionId,
        planCreatedAt: "2026-10-29T00:00:00.000Z",
        sessionId: "W1-S1",
      },
    });

    bench = vm.allWorkoutGroups.value?.[0]?.exercises[0];
    expect(bench?.targetSets).toBe(2);
    expect(bench?.targetWeightKg).toBe(90);
    expect(bench?.targetRpe).toBe(6.5);

    // 3) In-deload Coach workout is NOT double-discounted
    chatStore.addMessage({
      id: "user-deload",
      role: "user",
      content: "Deload workout",
      timestamp: new Date(deloadStartMs + 10_000).toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
    });
    chatStore.addMessage({
      id: "coach-deload",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Deload session already scaled",
        recommendedWorkout: [
          {
            exerciseName: "Bench Press",
            targetSets: 2,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
            loadType: "external",
            targetWeightKg: 85,
            targetRpe: 6,
          },
        ],
      }),
      timestamp: new Date(deloadStartMs + 20_000).toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
      workoutContext: {
        trainingDay: chatStore.currentSessionId,
        planCreatedAt: "2026-10-29T00:00:00.000Z",
        sessionId: "W1-S1",
      },
    });

    bench = vm.allWorkoutGroups.value?.[0]?.exercises[0];
    expect(bench?.targetSets).toBe(2);
    expect(bench?.targetWeightKg).toBe(85);
    expect(bench?.targetRpe).toBe(6);

    // 4) Canceling deload ignores in-deload Coach workout via closedDeloadWindows -> pre-deload targets return immediately
    vm.cancelDeload();
    expect(vm.isDeloadActive.value).toBe(false);
    bench = vm.allWorkoutGroups.value?.[0]?.exercises[0];
    expect(bench?.targetSets).toBe(4);
    expect(bench?.targetWeightKg).toBe(100);
    expect(bench?.targetRpe).toBe(8);
  });

  it("surfaces reactive vs proactive home deload prompts and supports snooze and dismiss", () => {
    const logsStore = useExerciseLogsStore();
    const deloadStore = useDeloadStore();
    const vm = useHomeWorkoutViewModel();

    expect(vm.deloadRecommendationKind.value).toBeNull();

    // Seed 8 consecutive completed ISO weeks with >= 2 training days/week -> proactive check-in due
    const now = new Date();
    const dayOfWeek = (now.getDay() + 6) % 7; // Mon=0..Sun=6
    const thisMonday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - dayOfWeek,
      12,
      0,
    );
    const weeklyLogs = [];
    for (let w = 1; w <= 8; w++) {
      const tue = new Date(thisMonday.getTime() - w * 7 * 86_400_000 + 1 * 86_400_000);
      const thu = new Date(thisMonday.getTime() - w * 7 * 86_400_000 + 3 * 86_400_000);
      for (const [tag, dt] of [
        ["tue", tue],
        ["thu", thu],
      ] as const) {
        for (let s = 0; s < 3; s++) {
          weeklyLogs.push({
            id: `w-${w}-${tag}-${s}`,
            exerciseName: "Bench Press",
            reps: 8,
            weight: 80,
            rpe: 7.5,
            loggedAt: new Date(dt.getTime() + s * 60_000),
          });
        }
      }
    }
    logsStore.exerciseLogs = weeklyLogs;
    expect(vm.deloadRecommendationKind.value).toBe("proactive");

    vm.snoozeDeloadFromHome();
    expect(deloadStore.snoozedUntil).not.toBeNull();
    expect(vm.deloadRecommendationKind.value).toBeNull();

    // Add sustained high-RPE + above-MRV recent sets across 4 distinct days -> reactive shouldDeload overrides snooze
    const highFatigueLogs = [...weeklyLogs];
    for (let day = 1; day <= 4; day++) {
      const ts = new Date(now.getFullYear(), now.getMonth(), now.getDate() - day, 18, 0);
      for (let s = 0; s < 12; s++) {
        highFatigueLogs.push({
          id: `hf-${day}-${s}`,
          exerciseName: "Bench Press",
          reps: 8,
          weight: 90,
          rpe: 9.5,
          loggedAt: new Date(ts.getTime() + s * 120_000),
        });
      }
    }
    logsStore.exerciseLogs = highFatigueLogs;
    expect(vm.deloadRecommendationKind.value).toBe("reactive");

    vm.dismissDeloadPrompt();
    expect(vm.deloadRecommendationKind.value).toBeNull();
  });

  it("immediately completes deload early mid-interval, drops deload overlay, and restores pre-deload workout targets", () => {
    vi.useFakeTimers();
    try {
      const base = new Date("2026-06-01T10:00:00.000Z");
      vi.setSystemTime(base);
      const planStore = useTrainingPlanStore();
      const chatStore = useCoachChatStore();
      const deloadStore = useDeloadStore();
      const logsStore = useExerciseLogsStore();

      logsStore.exerciseLogs = [
        {
          id: "hist-bw",
          exerciseName: "Bench Press",
          reps: 8,
          weight: 100,
          rpe: 8,
          loggedAt: new Date(base.getTime() - 2 * 86_400_000),
        },
      ];
      planStore.setPlan(
        TrainingPlan.create("2026-05-20T00:00:00.000Z", 2, [
          {
            weekNumber: 1,
            sessionLabel: "Upper A",
            focusDescription: "Chest & Back",
            exercises: [
              {
                exerciseName: "Bench Press",
                targetSets: 4,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 8,
                loadType: "external",
                targetWeightKg: 100,
                targetRpe: 8,
              },
            ],
          },
        ]),
      );

      const vm = useHomeWorkoutViewModel();
      deloadStore.startDeload(4, ["sustainedHighRpe"]);
      expect(vm.isDeloadActive.value).toBe(true);
      expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.targetWeightKg).toBe(90);

      // Advance 72h + 45s (within 60s polling interval) and add in-deload coach workout
      const midInterval = new Date(base.getTime() + 72 * 3_600_000 + 45_000);
      vi.setSystemTime(midInterval);
      chatStore.addMessage({
        id: "coach-in-deload",
        role: "coach",
        content: JSON.stringify({
          coachMessage: "Deload targets",
          recommendedWorkout: [
            {
              exerciseName: "Bench Press",
              targetSets: 2,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
              loadType: "external",
              targetWeightKg: 85,
              targetRpe: 6,
            },
          ],
        }),
        timestamp: midInterval.toISOString(),
        sessionId: chatStore.currentSessionId,
        logsCount: 0,
      });

      vm.completeDeloadEarly();

      expect(vm.isDeloadActive.value).toBe(false);
      expect(vm.showPostDeloadTransition.value).toBe(true);
      const restored = vm.allWorkoutGroups.value?.[0]?.exercises[0];
      expect(restored?.targetSets).toBe(4);
      expect(restored?.targetWeightKg).toBe(100);
      // Client UI has two modes (normal vs active deload); PostDeloadReentry (RPE 7.5) is Coach-only
      expect(restored?.targetRpe).toBe(8);
      expect(planStore.activePlan?.sessions[0]?.exercises[0]?.targetRpe).toBe(8);
    } finally {
      vi.useRealTimers();
    }
  });

  it("advances to next split session on the following day after a 2-set deload workout, stays on current session mid-day, and avoids double-discounting", () => {
    vi.useFakeTimers();
    try {
      const day1 = new Date("2026-12-13T10:00:00.000Z");
      vi.setSystemTime(day1);

      const planStore = useTrainingPlanStore();
      const deloadStore = useDeloadStore();
      const logsStore = useExerciseLogsStore();

      planStore.setPlan(
        TrainingPlan.create("2026-12-01T00:00:00.000Z", 2, [
          {
            weekNumber: 2,
            sessionLabel: "Einheit 4",
            focusDescription: "Push",
            exercises: [
              {
                exerciseName: "Bench Press",
                targetSets: 3,
                targetMetric: "reps",
                targetRepsMin: 6,
                targetRepsMax: 10,
                loadType: "external",
                targetWeightKg: 80,
                targetRpe: 8.5,
              },
            ],
          },
          {
            weekNumber: 2,
            sessionLabel: "Einheit 5",
            focusDescription: "Legs",
            exercises: [
              {
                exerciseName: "Squat",
                targetSets: 3,
                targetMetric: "reps",
                targetRepsMin: 6,
                targetRepsMax: 10,
                loadType: "external",
                targetWeightKg: 110,
                targetRpe: 8.5,
              },
            ],
          },
        ]),
      );

      deloadStore.history = [
        {
          startedAt: new Date("2026-12-12T08:00:00.000Z").toISOString(),
          endsAt: new Date("2026-12-19T08:00:00.000Z").toISOString(),
          fatigueRiskScore: 4,
          triggeredBy: ["sustainedHighRpe"],
        },
      ];

      // Pre-deload working logs: Bench 70kg -> 72.5kg (2.5kg step -> deload 65kg), Squat 100kg (5kg step -> deload 90kg)
      logsStore.exerciseLogs = [
        {
          id: "b-0",
          exerciseName: "Bench Press",
          reps: 8,
          weight: 70,
          rpe: 8,
          loggedAt: new Date("2026-12-05T10:00:00.000Z"),
        },
        {
          id: "b-1",
          exerciseName: "Bench Press",
          reps: 8,
          weight: 72.5,
          rpe: 8.5,
          loggedAt: new Date("2026-12-10T10:00:00.000Z"),
        },
        {
          id: "s-1",
          exerciseName: "Squat",
          reps: 8,
          weight: 100,
          rpe: 8.5,
          loggedAt: new Date("2026-12-08T10:00:00.000Z"),
        },
        // User logs 2 deload sets of Bench Press today (day1)
        {
          id: "dl-1",
          exerciseName: "Bench Press",
          reps: 10,
          weight: 65,
          rpe: 6.5,
          loggedAt: new Date("2026-12-13T09:50:00.000Z"),
          isDeload: true,
        },
        {
          id: "dl-2",
          exerciseName: "Bench Press",
          reps: 10,
          weight: 65,
          rpe: 6.5,
          loggedAt: new Date("2026-12-13T09:55:00.000Z"),
          isDeload: true,
        },
      ];

      const vm = useHomeWorkoutViewModel();

      // Same day: stays on Einheit 4 (Bench Press) and shows workout complete at 2 sets @ 65kg (not double-discounted!)
      expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]).toMatchObject({
        exerciseName: "Bench Press",
        targetSets: 2,
        targetWeightKg: 65,
        targetRpe: 6.5,
      });
      expect(vm.isWorkoutComplete.value).toBe(true);

      // Persist day1's deload completion (as aiOrchestratorStore watcher does in runtime)
      const activePlanCreatedAt = planStore.activePlan?.createdAt ?? "";
      const deloadStartedAt = deloadStore.history[0]?.startedAt ?? "";
      const benchSessionId = planStore.activePlan?.sessions[0]?.id ?? "W2-S1";
      planStore.setDeloadCompletions({
        deloadStartedAt,
        planCreatedAt: activePlanCreatedAt,
        hasWrapped: false,
        records: [
          {
            sessionId: benchSessionId,
            completedTrainingDay: "2026-12-13",
            completedAt: "2026-12-13T09:55:00.000Z",
            source: "auto",
          },
        ],
      });

      // Next day: rotates cleanly to Einheit 5 (Squat) scaled once from pre-deload 100kg -> 90kg
      vi.setSystemTime(new Date("2026-12-14T10:00:00.000Z"));
      vi.advanceTimersByTime(60_000);
      expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]).toMatchObject({
        exerciseName: "Squat",
        targetSets: 2,
        targetWeightKg: 90,
        targetRpe: 6.5,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores same-day pre-deload Coach rest day or workout cards during active deload and falls back to deload-projected plan", () => {
    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();
    const deloadStore = useDeloadStore();
    const now = new Date();

    planStore.setPlan(
      TrainingPlan.create(new Date(now.getTime() - 10 * 86_400_000).toISOString(), 1, [
        {
          weekNumber: 1,
          sessionLabel: "Upper A",
          focusDescription: "Push",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 4,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
              loadType: "external",
              targetWeightKg: 100,
              targetRpe: 8,
            },
          ],
        },
      ]),
    );

    const beforeDeloadTs = new Date(now.getTime() - 60_000).toISOString();
    chatStore.addMessage({
      id: "pre-deload-user",
      role: "user",
      content: "Should I rest today?",
      timestamp: beforeDeloadTs,
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
    });
    chatStore.addMessage({
      id: "pre-deload-rest",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Take a rest day today.",
        recommendedWorkout: [],
      }),
      timestamp: new Date(now.getTime() - 30_000).toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
      workoutContext: {
        trainingDay: chatStore.currentSessionId,
        planCreatedAt: planStore.activePlan?.createdAt,
        sessionId: "W1-S1",
      },
    });

    const vm = useHomeWorkoutViewModel();
    expect(vm.isCoachRestDay.value).toBe(true);

    deloadStore.startDeload(4, ["manual"]);
    expect(vm.isDeloadActive.value).toBe(true);
    expect(vm.isCoachRestDay.value).toBe(false);
    expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]).toMatchObject({
      exerciseName: "Bench Press",
      targetSets: 2,
      targetWeightKg: 90,
      targetRpe: 6.5,
    });
  });

  it("skips stale automated Coach workout for completed last session when active deload wraps to Session 0", () => {
    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();
    const deloadStore = useDeloadStore();
    const logsStore = useExerciseLogsStore();
    const now = new Date();
    const yesterday = new Date(now.getTime() - 86_400_000);

    deloadStore.history = [
      {
        startedAt: new Date(now.getTime() - 3 * 86_400_000).toISOString(),
        endsAt: new Date(now.getTime() + 4 * 86_400_000).toISOString(),
        fatigueRiskScore: 3,
        triggeredBy: ["manual"],
      },
    ];
    planStore.setPlan(
      TrainingPlan.create(new Date(now.getTime() - 10 * 86_400_000).toISOString(), 1, [
        {
          weekNumber: 1,
          sessionLabel: "Session 0",
          focusDescription: "Push",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 4,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 8,
              loadType: "external",
              targetWeightKg: 100,
              targetRpe: 8,
            },
          ],
        },
        {
          weekNumber: 1,
          sessionLabel: "Session 1",
          focusDescription: "Legs",
          exercises: [
            {
              exerciseName: "Squat",
              targetSets: 4,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 6,
              loadType: "external",
              targetWeightKg: 120,
              targetRpe: 8,
            },
          ],
        },
      ]),
    );
    planStore.setCompletedSessions([
      {
        sessionId: "W1-S1",
        completedTrainingDay: "1970-01-01",
        completedAt: "1970-01-01T10:00:00.000Z",
        source: "auto",
      },
    ]);
    planStore.setDeloadCompletions({
      deloadStartedAt: deloadStore.history[0]!.startedAt,
      planCreatedAt: planStore.activePlan!.createdAt,
      hasWrapped: false,
      records: [
        {
          sessionId: "W1-S2",
          completedTrainingDay: "1970-01-01",
          completedAt: yesterday.toISOString(),
          source: "auto",
        },
      ],
    });
    logsStore.exerciseLogs = [
      {
        id: "deload-squat-1",
        exerciseName: "Squat",
        weight: 107.5,
        reps: 6,
        loggedAt: yesterday,
        isDeload: true,
      },
      {
        id: "deload-squat-2",
        exerciseName: "Squat",
        weight: 107.5,
        reps: 6,
        loggedAt: new Date(yesterday.getTime() + 60_000),
        isDeload: true,
      },
    ];

    // Coach workout today targeted Session 1 (W1-S2) before wrap to Session 0 (W1-S1)
    chatStore.addMessage({
      id: "auto-u",
      role: "user",
      content: "AI request",
      timestamp: now.toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
    });
    chatStore.addMessage({
      id: "auto-c",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Heute Beine.",
        recommendedWorkout: [
          {
            exerciseName: "Squat",
            targetSets: 2,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 6,
            loadType: "external",
            targetWeightKg: 107.5,
            targetRpe: 6.5,
          },
        ],
      }),
      timestamp: now.toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
      workoutContext: {
        trainingDay: chatStore.currentSessionId,
        planCreatedAt: planStore.activePlan!.createdAt,
        sessionId: "W1-S2",
      },
    });

    const vm = useHomeWorkoutViewModel();
    expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.exerciseName).toBe("Bench Press");
    expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]).toMatchObject({
      targetSets: 2,
      targetWeightKg: 90,
      targetRpe: 6.5,
    });
  });

  it("uses pre-deload same-day logs for deload target projection and isolates LogSheet prefill across same-day deload transitions", () => {
    vi.useFakeTimers();
    try {
      const morningTime = new Date("2026-12-18T09:00:00");
      const middayStartTime = new Date("2026-12-18T12:00:00");
      const deloadSetTime = new Date("2026-12-18T12:01:00");
      const cancelTime = new Date("2026-12-18T12:02:00");

      vi.setSystemTime(middayStartTime);

      const planStore = useTrainingPlanStore();
      const deloadStore = useDeloadStore();
      const logsStore = useExerciseLogsStore();

      planStore.setPlan(
        TrainingPlan.create("2026-12-11T00:00:00.000Z", 2, [
          {
            weekNumber: 1,
            sessionLabel: "Upper A",
            focusDescription: "Push",
            exercises: [
              {
                exerciseName: "Bench Press",
                targetSets: 4,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 8,
                loadType: "external",
                targetWeightKg: 105,
                targetRpe: 8.5,
              },
            ],
          },
        ]),
      );

      // Earlier morning session (>45m ago) logged at 110kg @ RPE 8.5
      logsStore.exerciseLogs = [
        {
          id: "morning-bench-1",
          exerciseName: "Bench Press",
          weight: 110,
          reps: 8,
          rpe: 8.5,
          loggedAt: morningTime,
        },
      ];

      // Start deload at 12:00 on the same calendar day
      deloadStore.startDeload(4, ["manual"]);
      const vm = useHomeWorkoutViewModel();

      // activeWorkout uses morning 110kg working log (not capped at start-of-day midnight) -> 100kg @ RPE 6.5
      const deloadExercise = vm.allWorkoutGroups.value?.[0]?.exercises[0];
      expect(deloadExercise).toMatchObject({
        exerciseName: "Bench Press",
        targetSets: 2,
        targetWeightKg: 100,
        targetRpe: 6.5,
      });

      // LogSheet prefill ignores morning 110kg @ RPE 8.5 ("before_deload") -> opens with 100kg @ RPE 6.5
      expect(deloadExercise).toBeDefined();
      if (deloadExercise) vm.handleLogExercise(deloadExercise);
      expect(mockOpenPrefilledLog).toHaveBeenLastCalledWith(
        expect.objectContaining({
          exerciseName: "Bench Press",
          weight: 100,
          rpe: 6.5,
        }),
        null,
      );

      // Athlete logs a deload set (isDeload: true) at 12:01, then cancels deload at 12:02 on the same day
      vi.setSystemTime(deloadSetTime);
      logsStore.exerciseLogs.push({
        id: "deload-bench-1",
        exerciseName: "Bench Press",
        weight: 100,
        reps: 8,
        rpe: 6.5,
        loggedAt: deloadSetTime,
        isDeload: true,
      });

      vi.setSystemTime(cancelTime);
      deloadStore.cancelDeload();

      const resumedExercise = vm.allWorkoutGroups.value?.[0]?.exercises[0];
      expect(resumedExercise).toBeDefined();
      if (resumedExercise) vm.handleLogExercise(resumedExercise);

      // LogSheet prefill ignores the explicit isDeload: true set (100kg @ 6.5) and resumes today's normal working set (110kg @ 8.5)
      expect(mockOpenPrefilledLog).toHaveBeenLastCalledWith(
        expect.objectContaining({
          exerciseName: "Bench Press",
          weight: 110,
          rpe: 8.5,
        }),
        null,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("advances HomeTab to Session 2 with 0/2 sets when deload starts right after a normal same-day Session 1", () => {
    vi.useFakeTimers();
    try {
      const morningTime = new Date("2026-12-18T09:30:00");
      const deloadStartTime = new Date("2026-12-18T10:00:00");
      vi.setSystemTime(deloadStartTime);

      const planStore = useTrainingPlanStore();
      const deloadStore = useDeloadStore();
      const logsStore = useExerciseLogsStore();

      planStore.setPlan(
        TrainingPlan.create("2026-12-11T00:00:00.000Z", 2, [
          {
            weekNumber: 1,
            sessionLabel: "Session 1",
            focusDescription: "Push",
            exercises: [
              {
                exerciseName: "Bench Press",
                targetSets: 4,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 8,
                loadType: "external",
                targetWeightKg: 100,
                targetRpe: 8.5,
              },
            ],
          },
          {
            weekNumber: 1,
            sessionLabel: "Session 2",
            focusDescription: "Legs",
            exercises: [
              {
                exerciseName: "Squat",
                targetSets: 4,
                targetMetric: "reps",
                targetRepsMin: 6,
                targetRepsMax: 6,
                loadType: "external",
                targetWeightKg: 120,
                targetRpe: 8.5,
              },
            ],
          },
        ]),
      );
      const activePlan = planStore.activePlan;
      const firstSession = activePlan?.sessions[0];
      if (!firstSession) throw new Error("Expected first session");
      planStore.setCompletedSessions([
        {
          sessionId: firstSession.id,
          completedTrainingDay: "1970-01-01",
          completedAt: morningTime.toISOString(),
          source: "auto",
        },
      ]);
      logsStore.exerciseLogs = [1, 2, 3, 4].map((idx) => ({
        id: `morning-${idx}`,
        exerciseName: "Bench Press",
        weight: 100,
        reps: 8,
        rpe: 8.5,
        loggedAt: new Date(morningTime.getTime() + idx * 60_000),
      }));

      deloadStore.startDeload(4, ["manual"]);
      const vm = useHomeWorkoutViewModel();

      expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]).toMatchObject({
        exerciseName: "Squat",
        targetSets: 2,
      });
      expect(vm.getExerciseProgress("Squat", 2).done).toBe(0);
      expect(vm.getExerciseProgress("Bench Press", 2).done).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores ended-deload same-day sets in HomeTab progress after completeDeloadEarly", () => {
    vi.useFakeTimers();
    try {
      const deloadStartedAt = new Date("2026-12-15T08:00:00");
      const deloadSetTime = new Date("2026-12-18T09:30:00");
      const completeTime = new Date("2026-12-18T10:00:00");
      vi.setSystemTime(completeTime);

      const planStore = useTrainingPlanStore();
      const deloadStore = useDeloadStore();
      const logsStore = useExerciseLogsStore();

      deloadStore.history = [
        {
          startedAt: deloadStartedAt.toISOString(),
          endsAt: new Date(deloadStartedAt.getTime() + 7 * 86_400_000).toISOString(),
          fatigueRiskScore: 4,
          triggeredBy: ["manual"],
        },
      ];
      planStore.setPlan(
        TrainingPlan.create("2026-12-01T00:00:00.000Z", 2, [
          {
            weekNumber: 1,
            sessionLabel: "Session 1",
            focusDescription: "Push",
            exercises: [
              {
                exerciseName: "Bench Press",
                targetSets: 4,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 8,
                loadType: "external",
                targetWeightKg: 100,
                targetRpe: 8.5,
              },
            ],
          },
        ]),
      );

      logsStore.exerciseLogs = [
        {
          id: "deload-1",
          exerciseName: "Bench Press",
          weight: 90,
          reps: 8,
          rpe: 6.5,
          loggedAt: deloadSetTime,
        },
        {
          id: "deload-2",
          exerciseName: "Bench Press",
          weight: 90,
          reps: 8,
          rpe: 6.5,
          loggedAt: new Date(deloadSetTime.getTime() + 60_000),
        },
      ];

      deloadStore.completeDeloadEarly();
      expect(deloadStore.active).toBe(false);

      const vm = useHomeWorkoutViewModel();
      expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]).toMatchObject({
        exerciseName: "Bench Press",
        targetSets: 4,
      });
      expect(vm.getExerciseProgress("Bench Press", 4).done).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("matches PlanTab/LogSheet deload weight when deload starts within 45 min of a pre-deload set", () => {
    vi.useFakeTimers();
    try {
      const preDeloadTime = new Date("2026-12-18T09:50:00");
      const deloadStartTime = new Date("2026-12-18T10:00:00");
      vi.setSystemTime(deloadStartTime);

      const planStore = useTrainingPlanStore();
      const deloadStore = useDeloadStore();
      const logsStore = useExerciseLogsStore();

      planStore.setPlan(
        TrainingPlan.create("2026-12-11T00:00:00.000Z", 2, [
          {
            weekNumber: 1,
            sessionLabel: "Upper A",
            focusDescription: "Push",
            exercises: [
              {
                exerciseName: "Bench Press",
                targetSets: 4,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 8,
                loadType: "external",
                targetWeightKg: 100,
                targetRpe: 8.5,
              },
            ],
          },
        ]),
      );

      logsStore.exerciseLogs = [
        {
          id: "recent-pre-deload",
          exerciseName: "Bench Press",
          weight: 110,
          reps: 8,
          rpe: 8.5,
          loggedAt: preDeloadTime,
        },
      ];

      deloadStore.startDeload(4, ["manual"]);
      const vm = useHomeWorkoutViewModel();

      expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]).toMatchObject({
        exerciseName: "Bench Press",
        targetSets: 2,
        targetWeightKg: 100,
        targetRpe: 6.5,
      });
      // Pre-deload set logged 10m ago (<45m) does not keep a stale session timer active in HomeTab
      expect(vm.currentSessionElapsedText.value).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps isDeload sets excluded from normal set counts and LogSheet prefill after a same-day <72h canceled deload", () => {
    vi.useFakeTimers();
    try {
      const startTime = new Date("2026-12-18T09:00:00");
      const deloadSetTime = new Date("2026-12-18T09:30:00");
      const cancelTime = new Date("2026-12-18T10:00:00");
      vi.setSystemTime(startTime);

      const planStore = useTrainingPlanStore();
      const deloadStore = useDeloadStore();
      const logsStore = useExerciseLogsStore();

      planStore.setPlan(
        TrainingPlan.create("2026-12-11T00:00:00.000Z", 2, [
          {
            weekNumber: 1,
            sessionLabel: "Upper A",
            focusDescription: "Push",
            exercises: [
              {
                exerciseName: "Bench Press",
                targetSets: 4,
                targetMetric: "reps",
                targetRepsMin: 8,
                targetRepsMax: 8,
                loadType: "external",
                targetWeightKg: 105,
                targetRpe: 8.5,
              },
            ],
          },
        ]),
      );

      deloadStore.startDeload(4, ["manual"]);
      vi.setSystemTime(deloadSetTime);
      logsStore.exerciseLogs = [
        {
          id: "canceled-deload-1",
          exerciseName: "Bench Press",
          weight: 95,
          reps: 8,
          rpe: 6.5,
          loggedAt: deloadSetTime,
          isDeload: true,
        },
        {
          id: "canceled-deload-2",
          exerciseName: "Bench Press",
          weight: 95,
          reps: 8,
          rpe: 6.5,
          loggedAt: new Date(deloadSetTime.getTime() + 60_000),
          isDeload: true,
        },
      ];

      vi.setSystemTime(cancelTime);
      deloadStore.cancelDeload();
      const vm = useHomeWorkoutViewModel();

      expect(vm.getExerciseProgress("Bench Press", 4).done).toBe(0);
      const resumed = vm.allWorkoutGroups.value?.[0]?.exercises[0];
      expect(resumed).toBeDefined();
      if (resumed) vm.handleLogExercise(resumed);
      expect(mockOpenPrefilledLog).toHaveBeenLastCalledWith(
        expect.objectContaining({
          exerciseName: "Bench Press",
          weight: 105,
          rpe: 8.5,
        }),
        null,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  describe("TICKET-038 Session Switcher, Local Rest-Day Override, Off-Plan, Cold-Return & Cycle Complete", () => {
    it("switches sessions locally in 0ms with zero AI calls, resets visibleGroupIndex, and computes prime-mover (>=25%) recovery hints only", async () => {
      const { nextTick } = await import("vue");
      const planStore = useTrainingPlanStore();
      const logsStore = useExerciseLogsStore();
      const now = new Date(2026, 5, 10, 10, 0, 0);
      vi.useFakeTimers();
      try {
        vi.setSystemTime(now);
        // Log heavy chest 6h ago so Chest is recovering (recoveryReady=false) while Legs are fresh
        logsStore.exerciseLogs = [
          {
            id: "c1",
            exerciseName: "Bench Press",
            weight: 80,
            reps: 8,
            rpe: 9,
            loggedAt: new Date(2026, 5, 10, 4, 30, 0),
          },
          {
            id: "c2",
            exerciseName: "Bench Press",
            weight: 80,
            reps: 8,
            rpe: 9,
            loggedAt: new Date(2026, 5, 10, 4, 35, 0),
          },
        ];

        planStore.setPlan(
          TrainingPlan.create("2026-06-01T08:00:00.000Z", 2, [
            {
              weekNumber: 1,
              sessionLabel: "Push A",
              focusDescription: "Chest",
              exercises: [
                { exerciseName: "Bench Press", targetSets: 4, primaryMuscle: "Chest" },
                { exerciseName: "Overhead Press", targetSets: 3, primaryMuscle: "Front Delts" },
                { exerciseName: "Cable Fly", targetSets: 1, primaryMuscle: "Chest" },
              ],
            },
            {
              weekNumber: 1,
              sessionLabel: "Pull A",
              focusDescription: "Back + tiny chest accessory",
              exercises: [
                { exerciseName: "Barbell Row", targetSets: 4, primaryMuscle: "Upper Back" },
                { exerciseName: "Lat Pulldown", targetSets: 4, primaryMuscle: "Lats" },
                // Only 1/9 = 11% (< 25%) Chest sets -> must NOT trigger a false-alarm Chest recovery hint!
                { exerciseName: "Push-Up", targetSets: 1, primaryMuscle: "Chest" },
              ],
            },
            {
              weekNumber: 2,
              sessionLabel: "Legs B",
              focusDescription: "Quads",
              exercises: [{ exerciseName: "Back Squat", targetSets: 4, primaryMuscle: "Quads" }],
            },
          ]),
        );

        const vm = useHomeWorkoutViewModel();
        expect(vm.activeSessionLabel.value).toBe("Push A");
        expect(vm.sessionPickerWeeks.value.map((w) => w.weekNumber)).toEqual([1, 2]);

        // Prime-mover recovery pill appears on Push A (Chest = 5/8 = 62.5% >= 25%), NOT on Pull A (Chest = 1/9 = 11% < 25%)
        const w1Rows = vm.sessionPickerWeeks.value[0]?.sessions ?? [];
        expect(w1Rows[0]?.recoveryHint).not.toBeNull();
        expect(w1Rows[1]?.recoveryHint).toBeNull();

        // Scroll to group 2, then swap to Pull A -> visibleGroupIndex resets to 0
        vm.visibleGroupIndex.value = 2;
        vm.selectSessionForToday("W1-S2");
        await nextTick();

        expect(vm.isSwappedSession.value).toBe(true);
        expect(vm.activeSessionLabel.value).toBe("Pull A");
        expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.exerciseName).toBe("Barbell Row");
        expect(vm.visibleGroupIndex.value).toBe(0);

        // Reset to default returns to Push A
        vm.resetSessionToDefault();
        await nextTick();
        expect(vm.isSwappedSession.value).toBe(false);
        expect(vm.activeSessionLabel.value).toBe("Push A");
      } finally {
        vi.useRealTimers();
      }
    });

    it("overrides Coach rest day locally in 0ms without calling AI, and excludes off_plan and isCycleCompleteView from isRestDay", () => {
      const planStore = useTrainingPlanStore();
      const chatStore = useCoachChatStore();
      const now = new Date(2026, 5, 10, 10, 0, 0);
      vi.useFakeTimers();
      try {
        vi.setSystemTime(now);
        const plan = TrainingPlan.create("2026-06-01T08:00:00.000Z", 1, [
          {
            weekNumber: 1,
            sessionLabel: "Push A",
            focusDescription: "Chest",
            exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
          },
        ]);
        planStore.setPlan(plan);
        chatStore.addMessage({
          id: "rest-coach",
          role: "coach",
          content: JSON.stringify({ coachMessage: "Take a rest day.", recommendedWorkout: [] }),
          timestamp: new Date(2026, 5, 10, 9, 0, 0).toISOString(),
          sessionId: "2026-06-10",
          logsCount: 0,
          workoutContext: {
            trainingDay: "2026-06-10",
            planCreatedAt: plan.createdAt,
            sessionId: "W1-S1",
          },
        });

        const vm = useHomeWorkoutViewModel();
        expect(vm.isRestDay.value).toBe(true);

        // Local 0ms override -> shows Push A exercises immediately
        vm.overrideRestDayLocally();
        expect(vm.isRestDay.value).toBe(false);
        expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.exerciseName).toBe("Bench Press");

        // Off-plan mode is never misclassified as Rest Day
        vm.selectOffPlanForToday();
        expect(vm.isOffPlanMode.value).toBe(true);
        expect(vm.isRestDay.value).toBe(false);

        // Cycle Complete is never misclassified as Rest Day
        vm.resetSessionToDefault();
        planStore.markSessionCompleted("W1-S1", { now });
        expect(vm.isCycleCompleteView.value).toBe(true);
        expect(vm.isRestDay.value).toBe(false);

        // 1-tap offline restartCycleFromHome returns immediately to W1-S1
        vm.restartCycleFromHome();
        expect(vm.isCycleCompleteView.value).toBe(false);
        expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.exerciseName).toBe("Bench Press");
      } finally {
        vi.useRealTimers();
      }
    });

    it("surfaces forgotten-swap hint, otherTodaysLogs, off_plan grouped free sets, and >= 14d cold-return banner", () => {
      const planStore = useTrainingPlanStore();
      const logsStore = useExerciseLogsStore();
      const now = new Date(2026, 5, 25, 10, 0, 0);
      vi.useFakeTimers();
      try {
        vi.setSystemTime(now);
        planStore.setPlan(
          TrainingPlan.create("2026-06-01T08:00:00.000Z", 1, [
            {
              weekNumber: 1,
              sessionLabel: "Push A",
              focusDescription: "Chest",
              exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
            },
            {
              weekNumber: 1,
              sessionLabel: "Pull A",
              focusDescription: "Back",
              exercises: [{ exerciseName: "Barbell Row", targetSets: 3 }],
            },
          ]),
        );

        // 1. >= 14 days away: hidden on Week 1 Session 1 (0 completions), shown mid-cycle, and keeps deload recommendations suppressed even after dismiss
        logsStore.exerciseLogs = [
          {
            id: "old-1",
            exerciseName: "Bench Press",
            weight: 80,
            reps: 8,
            loggedAt: new Date(2026, 5, 10, 10, 0, 0), // 15 days ago
          },
        ];
        const vm = useHomeWorkoutViewModel();
        expect(vm.showColdReturnReentry.value).toBe(false);

        planStore.setCompletedSessions([
          {
            sessionId: "W1-S1",
            completedTrainingDay: "2026-06-10",
            completedAt: "2026-06-10T10:30:00.000Z",
            source: "auto",
          },
        ]);
        expect(vm.showColdReturnReentry.value).toBe(true);
        vm.dismissColdReturnReentry();
        expect(vm.showColdReturnReentry.value).toBe(false);
        expect(vm.deloadRecommendationKind.value).toBeNull();
        planStore.clearCompletedSessions();

        // 2. Logging 2 off-session sets with 0 active sets triggers forgotten-swap hint + otherTodaysLogs
        logsStore.exerciseLogs = [
          ...logsStore.exerciseLogs,
          {
            id: "off-1",
            exerciseName: "Barbell Row",
            weight: 70,
            reps: 10,
            loggedAt: new Date(2026, 5, 25, 9, 30, 0),
          },
          {
            id: "off-2",
            exerciseName: "Barbell Row",
            weight: 70,
            reps: 10,
            loggedAt: new Date(2026, 5, 25, 9, 35, 0),
          },
        ];
        expect(vm.otherTodaysLogs.value).toHaveLength(2);
        expect(vm.showForgottenSwapHint.value).toBe(true);

        // 3. In off_plan mode, freeTrainingGroups groups today's sets and lastLoggedFreeExercise tracks the latest
        vm.selectOffPlanForToday();
        expect(vm.freeTrainingGroups.value).toHaveLength(1);
        expect(vm.freeTrainingGroups.value[0]?.exerciseName).toBe("Barbell Row");
        expect(vm.freeTrainingGroups.value[0]?.logs).toHaveLength(2);
        expect(vm.lastLoggedFreeExercise.value).toBe("Barbell Row");

        vm.handleDeckLogLastFree();
        expect(mockOpenPrefilledLog).toHaveBeenLastCalledWith(
          expect.objectContaining({ exerciseName: "Barbell Row", weight: 70, reps: 10 }),
          null,
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("scopes planned progress, otherTodaysLogs, and forgotten-swap hint to activeSessionLogs (blocking pre-plan and morning two-a-day bleed)", () => {
      const planStore = useTrainingPlanStore();
      const logsStore = useExerciseLogsStore();
      vi.useFakeTimers();
      try {
        // 1. Pre-plan.createdAt sets logged earlier today must NOT bleed into a newly created Week 1 plan
        const now = new Date(2026, 5, 10, 15, 0, 0);
        vi.setSystemTime(now);
        const planCreatedAt = new Date(2026, 5, 10, 14, 0, 0).toISOString();
        planStore.setPlan(
          TrainingPlan.create(planCreatedAt, 1, [
            {
              weekNumber: 1,
              sessionLabel: "Push A",
              focusDescription: "Chest",
              exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
            },
            {
              weekNumber: 1,
              sessionLabel: "Pull A",
              focusDescription: "Back",
              exercises: [{ exerciseName: "Barbell Row", targetSets: 3 }],
            },
          ]),
        );

        logsStore.exerciseLogs = [
          {
            id: "pre-1",
            exerciseName: "Bench Press",
            weight: 80,
            reps: 8,
            loggedAt: new Date(2026, 5, 10, 10, 0, 0),
          },
          {
            id: "pre-2",
            exerciseName: "Squat",
            weight: 100,
            reps: 5,
            loggedAt: new Date(2026, 5, 10, 10, 10, 0),
          },
          {
            id: "pre-3",
            exerciseName: "Squat",
            weight: 100,
            reps: 5,
            loggedAt: new Date(2026, 5, 10, 10, 15, 0),
          },
        ];

        const vm = useHomeWorkoutViewModel();
        expect(vm.getExerciseProgress("Bench Press", 3).done).toBe(0);
        expect(vm.getTodaysLogsForExercise("Bench Press")).toHaveLength(0);
        expect(vm.otherTodaysLogs.value).toHaveLength(0);
        expect(vm.showForgottenSwapHint.value).toBe(false);

        // 2. Two-a-day: morning Push A auto-completed, then evening swap to Pull A -> morning sets must NOT trigger forgotten-swap hint
        const morningDoneAt = new Date(2026, 5, 10, 14, 30, 0);
        logsStore.exerciseLogs = [
          {
            id: "m1",
            exerciseName: "Bench Press",
            weight: 80,
            reps: 8,
            loggedAt: new Date(2026, 5, 10, 14, 15, 0),
          },
          {
            id: "m2",
            exerciseName: "Bench Press",
            weight: 80,
            reps: 8,
            loggedAt: new Date(2026, 5, 10, 14, 20, 0),
          },
          {
            id: "m3",
            exerciseName: "Bench Press",
            weight: 80,
            reps: 8,
            loggedAt: morningDoneAt,
          },
        ];
        planStore.setCompletedSessions([
          {
            sessionId: "W1-S1",
            completedTrainingDay: "2026-06-10",
            completedAt: morningDoneAt.toISOString(),
            source: "auto",
          },
        ]);

        vm.selectSessionForToday("W1-S2");
        expect(vm.otherTodaysLogs.value).toHaveLength(0);
        expect(vm.showForgottenSwapHint.value).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it("marks pre-deload base_done picker rows non-reopenable during active deload while keeping deload_done rows reopenable", () => {
      const now = new Date(2026, 5, 12, 10, 0, 0);
      const deloadStart = new Date(2026, 5, 10, 8, 0, 0);
      vi.useFakeTimers();
      try {
        vi.setSystemTime(now);
        const planStore = useTrainingPlanStore();
        const deloadStore = useDeloadStore();
        const plan = TrainingPlan.create("2026-06-01T08:00:00.000Z", 1, [
          {
            weekNumber: 1,
            sessionLabel: "Push A",
            focusDescription: "Chest",
            exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
          },
          {
            weekNumber: 1,
            sessionLabel: "Pull A",
            focusDescription: "Back",
            exercises: [{ exerciseName: "Barbell Row", targetSets: 3 }],
          },
          {
            weekNumber: 1,
            sessionLabel: "Legs A",
            focusDescription: "Quads",
            exercises: [{ exerciseName: "Squat", targetSets: 3 }],
          },
        ]);
        planStore.setPlan(plan);
        planStore.setCompletedSessions([
          {
            sessionId: "W1-S1",
            completedTrainingDay: "2026-06-08",
            completedAt: "2026-06-08T10:00:00.000Z",
            source: "auto",
          },
        ]);
        planStore.setDeloadCompletions({
          deloadStartedAt: deloadStart.toISOString(),
          planCreatedAt: plan.createdAt,
          hasWrapped: false,
          records: [
            {
              sessionId: "W1-S2",
              completedTrainingDay: "2026-06-11",
              completedAt: "2026-06-11T10:00:00.000Z",
              source: "auto",
            },
          ],
        });
        deloadStore.history = [
          {
            startedAt: deloadStart.toISOString(),
            endsAt: new Date(deloadStart.getTime() + 7 * 86_400_000).toISOString(),
            fatigueRiskScore: 4,
            triggeredBy: ["manual"],
          },
        ];

        const vm = useHomeWorkoutViewModel();
        expect(vm.completedPickerSessions.value).toEqual([
          expect.objectContaining({ id: "W1-S1", canReopen: false }),
          expect.objectContaining({ id: "W1-S2", canReopen: true }),
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("stamps fresh wall-clock selectedAt so tapping Train Anyway within 60s of a Coach rest-day card overrides immediately", () => {
      vi.useFakeTimers();
      try {
        const mountTime = new Date(2026, 5, 10, 10, 0, 0);
        vi.setSystemTime(mountTime);

        const planStore = useTrainingPlanStore();
        const chatStore = useCoachChatStore();
        const plan = TrainingPlan.create("2026-06-01T08:00:00.000Z", 1, [
          {
            weekNumber: 1,
            sessionLabel: "Push A",
            focusDescription: "Chest",
            exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
          },
        ]);
        planStore.setPlan(plan);

        // Mount VM at 10:00:00 so 60s useNow() poll is anchored at 10:00:00
        const vm = useHomeWorkoutViewModel();

        // 20s later (before the 60s poll ticks!), Coach delivers a rest-day card
        vi.setSystemTime(new Date(2026, 5, 10, 10, 0, 20));
        chatStore.addMessage({
          id: "rest-within-60s",
          role: "coach",
          content: JSON.stringify({ coachMessage: "Rest today.", recommendedWorkout: [] }),
          timestamp: new Date().toISOString(),
          sessionId: "2026-06-10",
          logsCount: 0,
          workoutContext: {
            trainingDay: "2026-06-10",
            planCreatedAt: plan.createdAt,
            sessionId: "W1-S1",
          },
        });
        expect(vm.isRestDay.value).toBe(true);

        // 5s later (still < 60s!), athlete taps "Train anyway" -> must override immediately
        vi.setSystemTime(new Date(2026, 5, 10, 10, 0, 25));
        vm.overrideRestDayLocally();
        expect(vm.isRestDay.value).toBe(false);
        expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.exerciseName).toBe("Bench Press");
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
