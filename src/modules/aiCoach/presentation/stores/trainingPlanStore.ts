import { defineStore } from "pinia";
import { ref, shallowRef } from "vue";
import type {
  DailySessionSelection,
  DeloadCompletionState,
  SessionCompletion,
  TrainingPlan,
} from "@/modules/aiCoach/domain";
import { LocalStoragePlanRepository } from "@/modules/aiCoach/infrastructure";
import { trainingDayIso } from "@/modules/sharedKernel/domain";

function upsertCompletion(
  records: readonly SessionCompletion[],
  next: SessionCompletion,
): SessionCompletion[] {
  const exists = records.some((r) => r.sessionId === next.sessionId);
  return exists
    ? records.map((r) => (r.sessionId === next.sessionId ? next : r))
    : [...records, next];
}

export const useTrainingPlanStore = defineStore("trainingPlan", () => {
  const activePlan = shallowRef<TrainingPlan | null>(null);
  const completedSessions = ref<SessionCompletion[]>([]);
  const deloadCompletions = ref<DeloadCompletionState | null>(null);
  const dailySelection = ref<DailySessionSelection | null>(null);
  const planRepository = new LocalStoragePlanRepository();
  const hasInitialized = ref(false);
  const legacyPlanCleared = ref(false);

  function initialize() {
    if (hasInitialized.value) return;
    hasInitialized.value = true;

    planRepository.loadPlanWithMigrationInfo().andTee(({ plan, clearedLegacyPlan }) => {
      if (plan) activePlan.value = plan;
      if (clearedLegacyPlan) legacyPlanCleared.value = true;
    });

    planRepository.loadCompletedSessions().andTee((records) => {
      completedSessions.value = records;
    });

    planRepository.loadDeloadCompletions().andTee((state) => {
      deloadCompletions.value = state;
    });

    planRepository.loadDailySelection().andTee((selection) => {
      dailySelection.value = selection;
    });
  }

  function setPlan(plan: TrainingPlan) {
    planRepository.savePlan(plan);
    activePlan.value = plan;
  }

  function clearPlan() {
    planRepository.clearPlan();
    activePlan.value = null;
  }

  function setCompletedSessions(records: readonly SessionCompletion[]) {
    const next = [...records];
    completedSessions.value = next;
    planRepository.saveCompletedSessions(next);
  }

  function setDeloadCompletions(state: DeloadCompletionState | null) {
    if (!state) {
      clearDeloadCompletions();
      return;
    }
    const next: DeloadCompletionState = { ...state, records: [...state.records] };
    deloadCompletions.value = next;
    planRepository.saveDeloadCompletions(next);
  }

  function clearDeloadCompletions() {
    planRepository.clearDeloadCompletions();
    deloadCompletions.value = null;
  }

  function clearCompletedSessions() {
    planRepository.clearCompletedSessions();
    completedSessions.value = [];
    clearDeloadCompletions();
  }

  function selectSessionForToday(
    selection: { kind: "planned"; sessionId: string } | { kind: "off_plan" },
    now: Date = new Date(),
  ) {
    const plan = activePlan.value;
    if (!plan) return;
    const next: DailySessionSelection =
      selection.kind === "planned"
        ? {
            kind: "planned",
            sessionId: selection.sessionId,
            trainingDay: trainingDayIso(now),
            planCreatedAt: plan.createdAt,
            selectedAt: now.toISOString(),
          }
        : {
            kind: "off_plan",
            trainingDay: trainingDayIso(now),
            planCreatedAt: plan.createdAt,
            selectedAt: now.toISOString(),
          };
    dailySelection.value = next;
    planRepository.saveDailySelection(next);
  }

  function clearDailySelection() {
    planRepository.clearDailySelection();
    dailySelection.value = null;
  }

  function markSessionCompleted(
    sessionId: string,
    options?: { isDeload?: boolean; deloadStartedAt?: string; now?: Date },
  ) {
    const now = options?.now ?? new Date();
    const record: SessionCompletion = {
      sessionId,
      completedTrainingDay: trainingDayIso(now),
      completedAt: now.toISOString(),
      source: "manual",
    };

    if (options?.isDeload && activePlan.value) {
      const deloadStartedAt =
        options.deloadStartedAt ?? deloadCompletions.value?.deloadStartedAt ?? "";
      const existing =
        deloadCompletions.value &&
        deloadCompletions.value.deloadStartedAt === deloadStartedAt &&
        deloadCompletions.value.planCreatedAt === activePlan.value.createdAt
          ? deloadCompletions.value
          : {
              deloadStartedAt,
              planCreatedAt: activePlan.value.createdAt,
              hasWrapped: false,
              records: [],
            };
      setDeloadCompletions({
        ...existing,
        records: upsertCompletion(existing.records, record),
      });
    } else {
      setCompletedSessions(upsertCompletion(completedSessions.value, record));
    }

    if (dailySelection.value?.kind === "planned" && dailySelection.value.sessionId === sessionId) {
      clearDailySelection();
    }
  }

  function reopenSession(sessionId: string, options?: { isDeload?: boolean }) {
    if (options?.isDeload) {
      if (!deloadCompletions.value) return;
      setDeloadCompletions({
        ...deloadCompletions.value,
        records: deloadCompletions.value.records.filter((r) => r.sessionId !== sessionId),
      });
      return;
    }
    setCompletedSessions(completedSessions.value.filter((r) => r.sessionId !== sessionId));
  }

  function restartCycle(now: Date = new Date()) {
    if (!activePlan.value) return;
    const restarted = activePlan.value.restartCycle(now);
    clearCompletedSessions();
    clearDailySelection();
    setPlan(restarted);
  }

  function consumeLegacyPlanCleared(): boolean {
    if (!legacyPlanCleared.value) return false;
    legacyPlanCleared.value = false;
    return true;
  }

  return {
    initialize,
    consumeLegacyPlanCleared,
    activePlan,
    completedSessions,
    deloadCompletions,
    dailySelection,
    hasInitialized,
    setPlan,
    clearPlan,
    setCompletedSessions,
    setDeloadCompletions,
    clearDeloadCompletions,
    clearCompletedSessions,
    selectSessionForToday,
    clearDailySelection,
    markSessionCompleted,
    reopenSession,
    restartCycle,
  };
});
