import * as Sentry from "@sentry/vue";
import { useIntervalFn, useLocalStorage, useNow } from "@vueuse/core";
import { Result } from "neverthrow";
import { defineStore } from "pinia";
import { computed, ref, shallowRef, watch } from "vue";
import type { CoachingAdvice, CoachingMessage } from "@/modules/aiCoach/domain";
import { LocalStorageMessageRepository } from "@/modules/aiCoach/infrastructure";
import { trainingDayIso } from "@/modules/sharedKernel/domain";

export const useCoachChatStore = defineStore("coachChat", () => {
  const messages = ref<CoachingMessage[]>([]);
  const streamingCoachMessage = shallowRef("");
  const isLoading = ref(false);
  const hasInitialized = ref(false);
  const now = useNow({ scheduler: (cb) => useIntervalFn(cb, 60000) });

  const lastRequestState = useLocalStorage<{
    trainingDay: string;
    selectionKey: string;
    checksum: string;
  }>("ai-coach:last-request-state", { trainingDay: "", selectionKey: "", checksum: "" });

  const messageRepository = new LocalStorageMessageRepository();

  const currentSessionId = computed<string>(() => trainingDayIso(now.value));

  watch(currentSessionId, (newSessionId, oldSessionId) => {
    if (!hasInitialized.value || newSessionId === oldSessionId) return;

    const loadedMessagesResult = messageRepository.loadMessages(newSessionId);
    if (loadedMessagesResult.isOk()) {
      messages.value = loadedMessagesResult.value;
    } else {
      messages.value = [];
    }
  });

  function initialize() {
    if (hasInitialized.value) return;
    hasInitialized.value = true;

    messages.value = messageRepository
      .loadMessages(currentSessionId.value)
      .orTee(() => {
        Sentry.captureMessage("Failed to load messages from storage", {
          level: "warning",
          tags: { scope: "ai-store", feature: "storage-load" },
        });
      })
      .unwrapOr([]);

    messageRepository.cleanOldSessions();
  }

  function addMessage(msg: CoachingMessage) {
    messages.value.push(msg);
    messageRepository.saveMessages(currentSessionId.value, messages.value);
  }

  function updateMessageContent(messageId: string, content: string) {
    messages.value = messages.value.map((msg) =>
      msg.id === messageId ? { ...msg, content } : msg,
    );
    messageRepository.saveMessages(currentSessionId.value, messages.value);
  }

  function markPlanProposalApplied(messageId: string, appliedAtIso: string) {
    let changed = false;
    messages.value = messages.value.map((msg) => {
      if (msg.id !== messageId) return msg;
      changed = true;
      return { ...msg, planProposalAppliedAt: appliedAtIso };
    });
    if (changed) {
      messageRepository.saveMessages(currentSessionId.value, messages.value);
    }
  }

  function markDeloadProposalAccepted(messageId: string, acceptedAtIso: string) {
    let changed = false;
    messages.value = messages.value.map((msg) => {
      if (msg.id !== messageId) return msg;
      changed = true;
      return { ...msg, deloadProposalAcceptedAt: acceptedAtIso };
    });
    if (changed) {
      messageRepository.saveMessages(currentSessionId.value, messages.value);
    }
  }

  function removeMessage(messageId: string) {
    messages.value = messages.value.filter((msg) => msg.id !== messageId);
    messageRepository.saveMessages(currentSessionId.value, messages.value);
  }

  function clearMessages() {
    messages.value = [];
    streamingCoachMessage.value = "";
    messageRepository.removeMessages(currentSessionId.value);
  }

  function resetAllSessions() {
    messages.value = [];
    streamingCoachMessage.value = "";
    lastRequestState.value = { trainingDay: "", selectionKey: "", checksum: "" };
    messageRepository.clearAllSessions();
  }

  function retainOnlyMessage(messageId: string) {
    messages.value = messages.value.filter((msg) => msg.id === messageId);
    messageRepository.saveMessages(currentSessionId.value, messages.value);
  }

  const currentWorkoutPlan = computed<Array<{ exerciseName: string; restSeconds?: number }> | null>(
    () => {
      const lastCoachMessage = [...messages.value].reverse().find((m) => m.role === "coach");
      if (!lastCoachMessage) return null;

      return Result.fromThrowable(
        (json: string) => JSON.parse(json) as CoachingAdvice,
        () => new Error("Invalid json in coach message"),
      )(lastCoachMessage.content)
        .map((advice) => advice.recommendedWorkout ?? null)
        .unwrapOr(null);
    },
  );

  const todayCoachMessages = computed<CoachingMessage[]>(() => {
    const targetDate = currentSessionId.value;
    return messages.value.filter(
      (m) =>
        m.role === "coach" &&
        (m.sessionId === targetDate || trainingDayIso(new Date(m.timestamp)) === targetDate),
    );
  });

  const hasTodayCoachMessage = computed<boolean>(() => todayCoachMessages.value.length > 0);

  return {
    initialize,
    messages,
    todayCoachMessages,
    streamingCoachMessage,
    isLoading,
    hasInitialized,
    lastRequestState,
    currentSessionId,
    addMessage,
    updateMessageContent,
    markPlanProposalApplied,
    markDeloadProposalAccepted,
    removeMessage,
    clearMessages,
    resetAllSessions,
    retainOnlyMessage,
    currentWorkoutPlan,
    hasTodayCoachMessage,
  };
});
