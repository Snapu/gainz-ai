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
          dayOfWeek: new Date().getDay(),
          sessionLabel: "Leg Day",
          focusDescription: "Quads & Glutes",
          exercises: [
            {
              exerciseName: "Squat",
              targetSets: 3,
              targetReps: "5",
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
    });

    expect(vm.isCoachRestDay.value).toBe(true);
    expect(vm.isRestDay.value).toBe(true);
  });

  it("evaluates isRestDay as false when coach prescribes a workout on a scheduled plan off-day", () => {
    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();
    const currentDay = new Date().getDay();
    // Schedule plan session on a different day so today has no planDerivedWorkout
    const otherDay = (currentDay + 2) % 7;

    planStore.setPlan(
      TrainingPlan.create(new Date().toISOString(), 1, [
        {
          weekNumber: 1,
          dayOfWeek: otherDay,
          sessionLabel: "Leg Day",
          focusDescription: "Quads",
          exercises: [{ exerciseName: "Squat", targetSets: 3, targetReps: "5", restSeconds: 180 }],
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
          { exerciseName: "Bicep Curls", targetSets: 3, targetReps: "12", restSeconds: 90 },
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
    const currentDay = new Date().getDay();

    planStore.setPlan(
      TrainingPlan.create(new Date().toISOString(), 1, [
        {
          weekNumber: 1,
          dayOfWeek: currentDay,
          sessionLabel: "Upper Body",
          focusDescription: "Chest",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 2,
              targetReps: "8-10",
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
    it("prefills with plan optimum targets for the first set when no prior sets are logged", () => {
      const vm = useHomeWorkoutViewModel();

      vm.handleLogExercise({
        exerciseName: "Bench Press",
        targetSets: 3,
        targetReps: "8-12",
        targetWeight: "100kg",
        targetRpe: 8,
      });

      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        {
          exerciseName: "Bench Press",
          reps: 12,
          duration: undefined,
          distance: undefined,
          weight: 100,
          rpe: 8,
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
        targetReps: "8-12",
        targetWeight: "100kg",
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
        targetReps: "8-12",
        targetWeight: "100kg",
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
        targetReps: "60s",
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

    it("does not corrupt reps from targetReps for duration exercises when prior set has no logged volume", () => {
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
        targetReps: "60s",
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

    it("suppresses targetReps when targetDistanceMeters is set on distance-based exercises", () => {
      const vm = useHomeWorkoutViewModel();

      vm.handleLogExercise({
        exerciseName: "Farmer's Walk",
        targetSets: 3,
        targetDistanceMeters: 40,
        targetWeight: "40kg",
        targetReps: "1",
      });

      expect(mockOpenPrefilledLog).toHaveBeenCalledWith(
        {
          exerciseName: "Farmer's Walk",
          reps: undefined,
          duration: undefined,
          distance: 40,
          weight: 40,
          rpe: undefined,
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
        targetReps: "8-10",
        targetWeight: "80kg",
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
      const currentDay = new Date().getDay();

      planStore.setPlan(
        TrainingPlan.create(new Date().toISOString(), 1, [
          {
            weekNumber: 1,
            dayOfWeek: currentDay,
            sessionLabel: "Upper Body Superset",
            focusDescription: "Chest & Back",
            exercises: [
              {
                exerciseName: "Bench Press",
                targetSets: 2,
                targetReps: "8",
                targetWeight: "80kg",
                supersetId: "ss-1",
              },
              {
                exerciseName: "Barbell Row",
                targetSets: 2,
                targetReps: "8",
                targetWeight: "70kg",
                supersetId: "ss-1",
              },
              {
                exerciseName: "Lateral Raise",
                targetSets: 2,
                targetReps: "12",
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
      const currentDay = new Date().getDay();
      const otherDay = (currentDay + 2) % 7;

      // Session A is scheduled on today's weekday (currentDay), Session C is on another day (otherDay).
      // Session A is already completed! So UP NEXT in the plan is Session C.
      planStore.setPlan(
        TrainingPlan.create(new Date().toISOString(), 1, [
          {
            weekNumber: 1,
            dayOfWeek: currentDay,
            sessionLabel: "Einheit A",
            focusDescription: "Chest",
            exercises: [{ exerciseName: "Incline DB Press", targetSets: 3, targetReps: "8" }],
          },
          {
            weekNumber: 1,
            dayOfWeek: otherDay,
            sessionLabel: "Einheit C",
            focusDescription: "Bench & Row",
            exercises: [{ exerciseName: "Bench Press", targetSets: 3, targetReps: "6-8" }],
          },
        ]),
      );
      planStore.setCompletedSessions(new Set([TrainingPlan.sessionKey(1, currentDay)]));

      const vm = useHomeWorkoutViewModel();
      expect(vm.isRestDay.value).toBe(false);
      expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.exerciseName).toBe("Bench Press");
    });

    it("ignores a stale automated coach message whose workout matches a previously completed session instead of UP NEXT", () => {
      const planStore = useTrainingPlanStore();
      const chatStore = useCoachChatStore();

      planStore.setPlan(
        TrainingPlan.create("2026-11-01T08:00:00.000Z", 1, [
          {
            weekNumber: 1,
            dayOfWeek: 1,
            sessionLabel: "Einheit A",
            focusDescription: "Incline & Pull-ups",
            exercises: [
              { exerciseName: "Schrägbankdrücken Kurzhanteln", targetSets: 3, targetReps: "6-8" },
              { exerciseName: "Klimmzüge", targetSets: 3, targetReps: "6-8" },
            ],
          },
          {
            weekNumber: 1,
            dayOfWeek: 5,
            sessionLabel: "Einheit C",
            focusDescription: "Bench & Row",
            exercises: [
              { exerciseName: "Bankdrücken", targetSets: 3, targetReps: "6-8" },
              { exerciseName: "Seated Cable Row", targetSets: 3, targetReps: "8-10" },
            ],
          },
        ]),
      );
      // Einheit A was completed earlier in the week
      planStore.setCompletedSessions(new Set([TrainingPlan.sessionKey(1, 1)]));

      // Simulate an automated request message (no user question) followed by a coach message
      // that prescribed Einheit A due to the startup race condition
      chatStore.addMessage({
        id: "user-auto",
        role: "user",
        content: "# session\ndate: 2026-11-06 08:29\nstatus: Not started\nphase: planning",
        timestamp: new Date().toISOString(),
        sessionId: chatStore.currentSessionId,
        logsCount: 0,
      });
      chatStore.addMessage({
        id: "coach-stale",
        role: "coach",
        content: JSON.stringify({
          coachMessage: "Focus on Schrägbankdrücken today.",
          recommendedWorkout: [
            { exerciseName: "Schrägbankdrücken Kurzhanteln", targetSets: 3, targetReps: "6-8" },
            { exerciseName: "Klimmzüge", targetSets: 3, targetReps: "6-8" },
          ],
        }),
        timestamp: new Date().toISOString(),
        sessionId: chatStore.currentSessionId,
        logsCount: 0,
      });

      const vm = useHomeWorkoutViewModel();
      // Should fall back to UP NEXT (Einheit C: Bankdrücken) instead of showing stale Einheit A
      expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.exerciseName).toBe("Bankdrücken");
    });

    it("keeps today's session active when satisfied today via substituted exercises (muscle-volume fallback)", () => {
      const planStore = useTrainingPlanStore();
      const logsStore = useExerciseLogsStore();

      planStore.setPlan(
        TrainingPlan.create("2026-11-01T08:00:00.000Z", 1, [
          {
            weekNumber: 1,
            dayOfWeek: 1,
            sessionLabel: "Einheit A",
            focusDescription: "Chest & Back",
            exercises: [
              { exerciseName: "Bench Press", targetSets: 2, targetReps: "8" },
              { exerciseName: "Barbell Row", targetSets: 2, targetReps: "8" },
            ],
          },
          {
            weekNumber: 1,
            dayOfWeek: 3,
            sessionLabel: "Einheit B",
            focusDescription: "Legs",
            exercises: [{ exerciseName: "Squat", targetSets: 3, targetReps: "5" }],
          },
        ]),
      );

      // User logged a Chest substitute (Incline Bench Press) today, which satisfies 50% of Einheit A's muscle volume
      const now = new Date();
      logsStore.exerciseLogs = [
        { id: "1", exerciseName: "Incline Bench Press", reps: 8, weight: 60, loggedAt: now },
        { id: "2", exerciseName: "Incline Bench Press", reps: 8, weight: 60, loggedAt: now },
      ];
      planStore.setCompletedSessions(new Set([TrainingPlan.sessionKey(1, 1)]));

      const vm = useHomeWorkoutViewModel();
      // Must stay on Einheit A (Bench Press / Barbell Row) for the rest of today rather than jumping to Squat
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
          { exerciseName: "Bench Press", targetSets: 3, targetReps: "8" },
          { exerciseName: "Curl", targetSets: 3, targetReps: "12", supersetId: "ss-1" },
          { exerciseName: "Pushdown", targetSets: 3, targetReps: "12", supersetId: "ss-1" },
        ],
      }),
      timestamp: new Date().toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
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
          dayOfWeek: new Date().getDay(),
          sessionLabel: "Lower Body",
          focusDescription: "Squat focus",
          exercises: [
            {
              exerciseName: "Squat",
              targetSets: 3,
              targetReps: "5",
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

  it("falls back to sessions[0] for workout display when all sessions are completed without flagging automated coach workouts for sessions[1+] as stale", () => {
    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();
    const today = new Date();

    planStore.setPlan(
      TrainingPlan.create(today.toISOString(), 2, [
        {
          weekNumber: 1,
          dayOfWeek: 1,
          sessionLabel: "Upper A",
          focusDescription: "Push",
          exercises: [{ exerciseName: "Bench Press", targetSets: 3, targetReps: "8" }],
        },
        {
          weekNumber: 1,
          dayOfWeek: 3,
          sessionLabel: "Lower A",
          focusDescription: "Squat",
          exercises: [{ exerciseName: "Squat", targetSets: 3, targetReps: "5" }],
        },
      ]),
    );
    planStore.setCompletedSessions(
      new Set([TrainingPlan.sessionKey(1, 1), TrainingPlan.sessionKey(1, 3)]),
    );

    const vm = useHomeWorkoutViewModel();
    expect(vm.isRestDay.value).toBe(false);
    expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.exerciseName).toBe("Bench Press");

    // Automated coach workout matching sessions[1] must not be flagged as stale
    chatStore.addMessage({
      id: "auto-user",
      role: "user",
      content: "AI request",
      timestamp: today.toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
    });
    chatStore.addMessage({
      id: "auto-coach",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Extra lower session",
        recommendedWorkout: [{ exerciseName: "Squat", targetSets: 3, targetReps: "5" }],
      }),
      timestamp: today.toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
    });

    expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.exerciseName).toBe("Squat");
  });

  it("prefers exercise.restSeconds from the displayed 2-week plan over a stale chatStore.currentWorkoutPlan entry", () => {
    const planStore = useTrainingPlanStore();
    const chatStore = useCoachChatStore();
    const today = new Date();

    planStore.setPlan(
      TrainingPlan.create(today.toISOString(), 2, [
        {
          weekNumber: 1,
          dayOfWeek: 1,
          sessionLabel: "Full A",
          focusDescription: "Legs & Bench",
          exercises: [
            { exerciseName: "Squat", targetSets: 3, targetReps: "5", restSeconds: 180 },
            { exerciseName: "Leg Curl", targetSets: 3, targetReps: "10", restSeconds: 90 },
            { exerciseName: "Bench Press", targetSets: 3, targetReps: "8", restSeconds: 60 },
          ],
        },
        {
          weekNumber: 1,
          dayOfWeek: 3,
          sessionLabel: "Upper B",
          focusDescription: "Chest & Back",
          exercises: [
            { exerciseName: "Bench Press", targetSets: 3, targetReps: "8", restSeconds: 150 },
            { exerciseName: "Barbell Row", targetSets: 3, targetReps: "8", restSeconds: 120 },
            { exerciseName: "Pull Up", targetSets: 3, targetReps: "8", restSeconds: 120 },
          ],
        },
      ]),
    );
    // Session 1 already completed; target session is session 2 (Bench Press restSeconds: 150)
    planStore.setCompletedSessions(new Set([TrainingPlan.sessionKey(1, 1)]));

    // Stale automated coach workout from session 1 (1/3 overlap < 0.5 with session 2) is skipped
    // by resolveTodaysCoachWorkout, while chatStore.currentWorkoutPlan still reads the raw message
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
          dayOfWeek: now.getDay(),
          sessionLabel: "Upper A",
          focusDescription: "Chest & Back",
          exercises: [
            {
              exerciseName: "Bench Press",
              targetSets: 4,
              targetReps: "8",
              targetWeight: "100 kg",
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
    expect(bench?.targetWeight).toBe("90kg");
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
            targetReps: "8",
            targetWeight: "100 kg",
            targetRpe: 8,
          },
        ],
      }),
      timestamp: new Date(deloadStartMs - 110_000).toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
    });

    bench = vm.allWorkoutGroups.value?.[0]?.exercises[0];
    expect(bench?.targetSets).toBe(2);
    expect(bench?.targetWeight).toBe("90kg");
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
            targetReps: "8",
            targetWeight: "85 kg",
            targetRpe: 6,
          },
        ],
      }),
      timestamp: new Date(deloadStartMs + 20_000).toISOString(),
      sessionId: chatStore.currentSessionId,
      logsCount: 0,
    });

    bench = vm.allWorkoutGroups.value?.[0]?.exercises[0];
    expect(bench?.targetSets).toBe(2);
    expect(bench?.targetWeight).toBe("85 kg");
    expect(bench?.targetRpe).toBe(6);

    // 4) Canceling deload ignores in-deload Coach workout via closedDeloadWindows -> pre-deload targets return immediately
    vm.cancelDeload();
    expect(vm.isDeloadActive.value).toBe(false);
    bench = vm.allWorkoutGroups.value?.[0]?.exercises[0];
    expect(bench?.targetSets).toBe(4);
    expect(bench?.targetWeight).toBe("100 kg");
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
            dayOfWeek: base.getDay(),
            sessionLabel: "Upper A",
            focusDescription: "Chest & Back",
            exercises: [
              {
                exerciseName: "Bench Press",
                targetSets: 4,
                targetReps: "8",
                targetWeight: "100 kg",
                targetRpe: 8,
              },
            ],
          },
        ]),
      );

      const vm = useHomeWorkoutViewModel();
      deloadStore.startDeload(4, ["sustainedHighRpe"]);
      expect(vm.isDeloadActive.value).toBe(true);
      expect(vm.allWorkoutGroups.value?.[0]?.exercises[0]?.targetWeight).toBe("90kg");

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
              targetReps: "8",
              targetWeight: "85 kg",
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
      expect(restored?.targetWeight).toBe("100 kg");
      expect(restored?.targetRpe).toBe(8);
    } finally {
      vi.useRealTimers();
    }
  });
});
