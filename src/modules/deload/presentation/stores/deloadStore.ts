/**
 * Deload lifecycle store.
 *
 * Single source of truth for whether
 * the user is in an active deload week.
 */

import { useDebounceFn, useIntervalFn, useLocalStorage } from "@vueuse/core";
import { okAsync, type ResultAsync } from "neverthrow";
import { defineStore } from "pinia";
import { computed, ref, watch } from "vue";
import { retryOnAuthError } from "@/modules/auth/presentation";
import { loadDeloadPhase, saveDeloadPhase } from "@/modules/deload/application";
import {
  completeDeloadEarly as completeDeloadEarlyPhase,
  createDeloadPhase,
  DELOAD_SNOOZE_MS,
  type DeloadExcludeRange,
  type DeloadPhase,
  type DeloadPhaseContext,
  type DeloadStatus,
  type DeloadTimestampStaleReason,
  isDeloadActive,
  resolveDeloadPhaseContext,
} from "@/modules/deload/domain";
import { createDeloadPhaseRepository } from "@/modules/deload/infrastructure";
import { useSpreadsheetRepositoryFactory } from "@/modules/platform/presentation";
import type { FatigueTriggerId } from "@/modules/sharedKernel/presentation";

export {
  type DeloadExcludeRange,
  type DeloadPhase,
  type DeloadPhaseContext,
  type DeloadStatus,
  type DeloadTimestampStaleReason,
  resolveDeloadPhaseContext,
};

const SNOOZE_STORAGE_KEY = "deload:checkin-snoozed-until";
const TRANSITION_DISMISSED_KEY = "deload:transition-dismissed-ends-at";

export const useDeloadStore = defineStore("deload", () => {
  const history = ref<DeloadPhase[]>([]);
  const isLoading = ref(true);
  const now = ref<Date>(new Date());
  useIntervalFn(() => {
    now.value = new Date();
  }, 60000);
  const clockNow = computed(() => now.value);
  const snoozedUntil = useLocalStorage<string | null>(SNOOZE_STORAGE_KEY, null);
  const dismissedTransitionEndsAt = useLocalStorage<string | null>(TRANSITION_DISMISSED_KEY, null);
  const pendingPhases = new Map<string, DeloadPhase>();

  const { createRepository, getDoc } = useSpreadsheetRepositoryFactory(createDeloadPhaseRepository);

  const phaseContext = computed<DeloadPhaseContext>(() =>
    resolveDeloadPhaseContext(history.value, now.value),
  );
  const phase = computed<DeloadPhase | null>(() => phaseContext.value.latestPhase);
  const status = computed<DeloadStatus>(() => phaseContext.value.status);
  const active = computed(() => phaseContext.value.isActive);
  const daysRemaining = computed(() => phaseContext.value.daysRemaining);
  const progressPercent = computed(() => phaseContext.value.progressPercent);
  const targetEndsAt = computed(() => phaseContext.value.targetEndsAt);
  const currentDay = computed(() => phaseContext.value.currentDay ?? 1);
  const isReadyToComplete = computed(() => phaseContext.value.isReadyToComplete);
  const canCompleteEarly = computed(() => phaseContext.value.canCompleteEarly);
  const lastCompletedPhase = computed(() => phaseContext.value.lastCompletedPhase);
  const isPostDeloadReentry = computed(() => phaseContext.value.isInPostDeloadReentry);
  const daysSinceDeloadEnd = computed(() => phaseContext.value.daysSinceDeloadEnd);
  const excludeRanges = computed(() => phaseContext.value.excludeRanges);
  const isCheckInSnoozed = computed(() => {
    if (!snoozedUntil.value) return false;
    const untilMs = Date.parse(snoozedUntil.value);
    return Number.isFinite(untilMs) && untilMs > now.value.getTime();
  });
  const showPostDeloadTransition = computed(() => {
    if (!isPostDeloadReentry.value || !lastCompletedPhase.value) return false;
    return dismissedTransitionEndsAt.value !== lastCompletedPhase.value.endsAt;
  });

  // Automatically load deload history when spreadsheet document is loaded/ready
  watch(
    () => getDoc(),
    () => {
      void load();
    },
    { immediate: true },
  );

  const debouncedSave = useDebounceFn(async () => {
    const repository = createRepository();
    if (!repository) return;
    const queued = Array.from(pendingPhases.entries());
    for (const [startedAt, entry] of queued) {
      pendingPhases.delete(startedAt);
      const result = await retryOnAuthError(
        "deload-phase-save",
        () => saveDeloadPhase(entry, repository),
        { fallbackError: "save-failed" },
      );
      result.mapErr((error) => {
        if (!pendingPhases.has(startedAt)) {
          pendingPhases.set(startedAt, entry);
        }
        console.error("Failed to persist deload phase:", error);
        return error;
      });
    }
  }, 800);

  function queueSave(targetPhase: DeloadPhase): void {
    pendingPhases.set(targetPhase.startedAt, targetPhase);
    void debouncedSave();
  }

  function replacePhaseInHistory(updated: DeloadPhase): void {
    const idx = history.value.findIndex((p) => p.startedAt === updated.startedAt);
    if (idx === -1) {
      history.value = [...history.value, updated];
    } else {
      history.value = history.value.map((p, i) => (i === idx ? updated : p));
    }
    queueSave(updated);
  }

  function startDeload(fatigueRiskScore: number, triggeredBy: FatigueTriggerId[]): void {
    const current = new Date();
    now.value = current;
    const created = createDeloadPhase(fatigueRiskScore, triggeredBy, current);
    history.value = [...history.value, created];
    snoozedUntil.value = null;
    queueSave(created);
  }

  function cancelDeload(): void {
    const current = new Date();
    now.value = current;
    if (!phase.value || !isDeloadActive(phase.value, current)) return;
    const updated: DeloadPhase = { ...phase.value, canceledAt: current.toISOString() };
    replacePhaseInHistory(updated);
  }

  function completeDeloadEarly(): void {
    const current = new Date();
    now.value = current;
    if (!phase.value || !isDeloadActive(phase.value, current)) return;
    const updated = completeDeloadEarlyPhase(phase.value, current);
    replacePhaseInHistory(updated);
  }

  function snoozeDeloadCheckIn(): void {
    const current = new Date();
    now.value = current;
    snoozedUntil.value = new Date(current.getTime() + DELOAD_SNOOZE_MS).toISOString();
  }

  function dismissPostDeloadTransition(): void {
    if (lastCompletedPhase.value) {
      dismissedTransitionEndsAt.value = lastCompletedPhase.value.endsAt;
    }
  }

  function load(): ResultAsync<void, never> {
    const doc = getDoc();
    if (!doc) {
      history.value = [];
      isLoading.value = false;
      return okAsync(undefined);
    }

    isLoading.value = true;

    const repository = createRepository(doc);
    if (!repository) {
      isLoading.value = false;
      return okAsync(undefined);
    }

    return retryOnAuthError("deload-phase-load", () => loadDeloadPhase(repository), {
      fallbackError: "load-failed",
    })
      .andTee((loadedHistory) => {
        history.value = loadedHistory;
      })
      .map(() => undefined)
      .orElse(() => okAsync(undefined))
      .andTee(() => {
        isLoading.value = false;
      });
  }

  return {
    history,
    phaseContext,
    phase,
    isLoading,
    status,
    active,
    daysRemaining,
    progressPercent,
    targetEndsAt,
    currentDay,
    isReadyToComplete,
    canCompleteEarly,
    lastCompletedPhase,
    isPostDeloadReentry,
    daysSinceDeloadEnd,
    excludeRanges,
    clockNow,
    snoozedUntil,
    isCheckInSnoozed,
    showPostDeloadTransition,
    startDeload,
    cancelDeload,
    completeDeloadEarly,
    snoozeDeloadCheckIn,
    dismissPostDeloadTransition,
    load,
  };
});
