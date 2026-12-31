import { computed, getCurrentInstance, nextTick, onActivated, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import {
  buildTrainingPlanSummary,
  type CoachingAdvice,
  type CoachingMessage,
  extractDeloadProposalFromMessageContent,
  extractTrainingPlanFromMessageContent,
  resolveDeloadProposalStatus,
  resolvePlanProposalStatus,
  type SuggestedFollowUp,
  sanitizeSuggestedFollowUps,
} from "@/modules/aiCoach/domain";
import {
  type ChatDeloadProposal,
  type ChatPlanProposal,
  type DisplayExercise,
  getAiErrorDescription,
  renderMarkdown,
  tryParseCoachingAdvice,
  useAiOrchestratorStore,
  useCoachChatStore,
  useTrainingPlanStore,
} from "@/modules/aiCoach/presentation";
import { useBillingStore } from "@/modules/billing/presentation";
import { type DeloadTimestampStaleReason, useDeloadStore } from "@/modules/deload/presentation";
import { useExerciseMuscleMapStore } from "@/modules/platform/presentation";
import { useUserProfileStore } from "@/modules/profile/presentation";
import type { MusclePriorities } from "@/modules/sharedKernel/presentation";
import {
  getMuscleActivation,
  type MuscleActivation,
} from "@/modules/trainingInsights/presentation";
import { useKeyboard } from "@/shared/presentation/composables/useKeyboard";
import { useToast } from "@/shared/presentation/composables/useToast";
import { t } from "@/shared/presentation/i18n";
import { formatTime } from "@/shared/presentation/i18n/formatters";
import { extractUserQuestion } from "../helpers/aiCoachPageHelpers";

export { extractUserQuestion };

export interface ChatBubbleMessage {
  id: string;
  role: "user" | "coach";
  content: string;
  timestamp: string;
  formattedTime: string;
  parsedAdvice?: CoachingAdvice | null;
  scratchpad?: string | null;
  recommendedWorkout?: DisplayExercise[];
  planProposal?: ChatPlanProposal | null;
  deloadProposal?: ChatDeloadProposal | null;
  deloadAdjusted?: boolean;
  workoutStaleReason?: DeloadTimestampStaleReason | null;
  requestPayload?: string | null;
  suggestedFollowUps?: SuggestedFollowUp[];
}

export interface QuickPromptItem {
  id: string;
  label: string;
  prompt: string;
}

function findFollowUpsInBubbles(bubbles: ChatBubbleMessage[]): QuickPromptItem[] {
  const lastBubble = bubbles[bubbles.length - 1];
  if (lastBubble?.role !== "coach") {
    return [];
  }
  const followUps = sanitizeSuggestedFollowUps(lastBubble.suggestedFollowUps);
  if (!followUps || followUps.length === 0) {
    return [];
  }

  return followUps.map((sf, idx) => ({
    id: `followup-${lastBubble.id}-${idx}`,
    label: sf.label,
    prompt: sf.prompt,
  }));
}

function toUserBubble(
  msg: CoachingMessage,
  formatTimeFn: (d: Date | string) => string,
): ChatBubbleMessage | null {
  const question = extractUserQuestion(msg.content);
  if (!question) return null;
  return {
    id: msg.id,
    role: "user",
    content: question,
    timestamp: msg.timestamp,
    formattedTime: formatTimeFn(msg.timestamp),
  };
}

function toCoachBubble(
  msg: CoachingMessage,
  allMessages: CoachingMessage[],
  indexById: Map<string, number>,
  formatTimeFn: (d: Date | string) => string,
  isDev: boolean,
  getTimestampStaleReason: (timestampIso: string) => DeloadTimestampStaleReason | null,
  proposalContext: {
    activePlanCreatedAt?: string;
    musclePriorities?: MusclePriorities;
    sessionMinsHint?: number;
    muscleMap: Record<string, MuscleActivation>;
    deloadHistory: ReadonlyArray<{ startedAt: string }>;
    isDeloadActive: boolean;
  },
): ChatBubbleMessage {
  const parsedData = tryParseCoachingAdvice(msg.content);
  const msgIndex = indexById.get(msg.id);
  const previous = typeof msgIndex === "number" && msgIndex > 0 ? allMessages[msgIndex - 1] : null;
  const requestPayload =
    isDev &&
    previous?.role === "user" &&
    previous.content &&
    previous.content !== "AI request" &&
    previous.content.startsWith("# session")
      ? previous.content
      : null;

  const rawPlan = extractTrainingPlanFromMessageContent(msg.content);
  const planProposal: ChatPlanProposal | null = rawPlan
    ? {
        messageId: msg.id,
        plan: rawPlan,
        status: resolvePlanProposalStatus(msg, allMessages, proposalContext.activePlanCreatedAt),
        summary: buildTrainingPlanSummary(rawPlan, {
          musclePriorities: proposalContext.musclePriorities,
          sessionMinsHint: proposalContext.sessionMinsHint,
          resolveFallback: (name) => getMuscleActivation(name, proposalContext.muscleMap) ?? null,
        }),
      }
    : null;

  const rawDeloadProposal = extractDeloadProposalFromMessageContent(msg.content);
  const deloadProposal: ChatDeloadProposal | null = rawDeloadProposal
    ? {
        messageId: msg.id,
        proposal: rawDeloadProposal,
        status: resolveDeloadProposalStatus(
          msg,
          allMessages,
          proposalContext.deloadHistory,
          proposalContext.isDeloadActive,
        ),
      }
    : null;

  // Suppress duplicate recommendedWorkout card on the same message when a PlanProposal is present
  const recommendedWorkout = planProposal
    ? undefined
    : ((parsedData?.recommendedWorkout as DisplayExercise[]) ?? undefined);

  return {
    id: msg.id,
    role: "coach",
    content: parsedData?.coachMessage ?? msg.content,
    timestamp: msg.timestamp,
    formattedTime: formatTimeFn(msg.timestamp),
    parsedAdvice: parsedData,
    scratchpad: parsedData?.scratchpad ?? null,
    recommendedWorkout,
    planProposal,
    deloadProposal,
    deloadAdjusted: parsedData?.deloadAdjusted === true,
    workoutStaleReason: recommendedWorkout?.length ? getTimestampStaleReason(msg.timestamp) : null,
    requestPayload,
    suggestedFollowUps: parsedData?.suggestedFollowUps,
  };
}

export function useCoachChatViewModel(options: { isDev?: boolean } = {}) {
  const isDev = options.isDev ?? import.meta.env.DEV;
  const router = useRouter();
  const orchestratorStore = useAiOrchestratorStore();
  const chatStore = useCoachChatStore();
  const planStore = useTrainingPlanStore();
  const userProfileStore = useUserProfileStore();
  const muscleMapStore = useExerciseMuscleMapStore();
  const billingStore = useBillingStore();
  const deloadStore = useDeloadStore();
  const { toast } = useToast();
  const { isKeyboardVisible } = useKeyboard();

  const userQuestion = ref("");
  const openScratchpads = ref<string[]>([]);
  const openRequestPayloads = ref<string[]>([]);
  const inspectedProposalMessageId = ref<string | null>(null);
  const scrollContainerRef = ref<HTMLElement | null>(null);

  const isLoading = computed<boolean>(() => chatStore.isLoading);
  const streamingCoachMessage = computed<string>(() => chatStore.streamingCoachMessage);
  const isDeloadActive = computed<boolean>(() => deloadStore.phaseContext.isActive);
  const showStarterBadge = computed<boolean>(
    () => billingStore.isFreeAllowance && billingStore.canUseCoach,
  );
  const starterRemainingCount = computed<number>(() => billingStore.freeCoachRemaining);
  const starterLimitCount = computed<number>(() => billingStore.freeCoachLimit);
  const isCoachLocked = computed<boolean>(() => !billingStore.canUseCoach);
  const isInPastDueGrace = computed<boolean>(() => billingStore.isInPastDueGrace);
  const isPollingCheckout = computed<boolean>(() => billingStore.isPollingCheckout);

  // Conversation stream containing user questions and coach responses
  const chatMessages = computed<ChatBubbleMessage[]>(() => {
    const allMessages = chatStore.messages;
    const indexById = new Map(allMessages.map((m, i) => [m.id, i]));
    const proposalContext = {
      activePlanCreatedAt: planStore.activePlan?.createdAt,
      musclePriorities: userProfileStore.userProfile.musclePriorities,
      sessionMinsHint: userProfileStore.userProfile.workoutDurationMinutes,
      muscleMap: muscleMapStore.learnedMap,
      deloadHistory: deloadStore.history,
      isDeloadActive: deloadStore.phaseContext.isActive,
    };
    const bubbles: ChatBubbleMessage[] = [];

    for (const msg of allMessages) {
      if (msg.role === "user") {
        const bubble = toUserBubble(msg, formatTime);
        if (bubble) bubbles.push(bubble);
      } else if (msg.role === "coach") {
        bubbles.push(
          toCoachBubble(
            msg,
            allMessages,
            indexById,
            formatTime,
            isDev,
            deloadStore.phaseContext.getTimestampStaleReason,
            proposalContext,
          ),
        );
      }
    }

    return bubbles;
  });

  const inspectedProposal = computed<ChatPlanProposal | null>(() => {
    if (!inspectedProposalMessageId.value) return null;
    return (
      chatMessages.value.find((m) => m.id === inspectedProposalMessageId.value)?.planProposal ??
      null
    );
  });

  const isProposalSheetOpen = computed<boolean>({
    get: () => inspectedProposal.value !== null,
    set: (open) => {
      if (!open) inspectedProposalMessageId.value = null;
    },
  });

  const sessionMinsHint = computed<number | undefined>(
    () => userProfileStore.userProfile.workoutDurationMinutes,
  );

  function openProposalDetails(messageId: string): void {
    inspectedProposalMessageId.value = messageId;
  }

  function needsMidWorkoutConfirm(messageId: string): boolean {
    return orchestratorStore.wouldProposalResetActiveWorkout(messageId);
  }

  function needsDeloadMidWorkoutConfirm(): boolean {
    return orchestratorStore.wouldDeloadProposalAffectActiveWorkout();
  }

  function adoptPlanProposal(messageId: string): void {
    const applied = orchestratorStore.adoptPlanProposal(messageId);
    if (!applied) return;
    toast({
      title: t("coach.proposal.adoptedToastTitle"),
      description: t("coach.proposal.adoptedToastDesc"),
    });
  }

  function acceptDeloadProposal(messageId: string): void {
    const accepted = orchestratorStore.acceptDeloadProposal(messageId);
    if (!accepted) return;
    toast({
      title: t("coach.deloadProposal.acceptedToastTitle"),
      description: t("coach.deloadProposal.acceptedToastDesc"),
    });
  }

  function navigateToPlanTab(): void {
    inspectedProposalMessageId.value = null;
    router.push("/app/plan");
  }

  const quickPrompts = computed<QuickPromptItem[]>(() => {
    return findFollowUpsInBubbles(chatMessages.value);
  });

  function handleAskQuestion(): void {
    const question = userQuestion.value.trim();
    if (!question || isLoading.value || isCoachLocked.value) return;
    userQuestion.value = "";
    scrollToBottom();
    void orchestratorStore.requestAdvice(question).match(
      () => {
        scrollToBottom();
      },
      (error) => {
        if (error === "payment-required") return;
        if (!userQuestion.value.trim()) {
          userQuestion.value = question;
        }
        toast({
          title: t("common.error"),
          description: getAiErrorDescription(error),
          variant: "destructive",
        });
      },
    );
  }

  function applyQuickPrompt(promptText: string): void {
    if (isLoading.value || isCoachLocked.value) return;
    userQuestion.value = promptText;
  }

  function toggleScratchpad(id: string): void {
    if (openScratchpads.value.includes(id)) {
      openScratchpads.value = openScratchpads.value.filter((item) => item !== id);
    } else {
      openScratchpads.value.push(id);
    }
  }

  function togglePayload(id: string): void {
    if (openRequestPayloads.value.includes(id)) {
      openRequestPayloads.value = openRequestPayloads.value.filter((item) => item !== id);
    } else {
      openRequestPayloads.value.push(id);
    }
  }

  function copyPayload(text?: string | null): void {
    if (!text || !navigator?.clipboard?.writeText) return;
    navigator.clipboard
      .writeText(text)
      .then(() => {
        toast({
          title: t("common.copied"),
          description: t("coach.copiedPayloadDesc"),
        });
      })
      .catch(() => {
        toast({
          title: t("common.error"),
          description: t("coach.copyPayloadFailedDesc"),
          variant: "destructive",
        });
      });
  }

  function navigateToTrainTab(): void {
    router.push("/app/home");
  }

  function scrollToBottom(smooth = true): void {
    nextTick().then(() => {
      if (scrollContainerRef.value) {
        scrollContainerRef.value.scrollTo({
          top: scrollContainerRef.value.scrollHeight,
          behavior: smooth ? "smooth" : "auto",
        });
      }
    });
  }

  function triggerEnsureSessionAdvice(): void {
    void orchestratorStore
      .ensureSessionAdvice()
      .andTee(() => {
        scrollToBottom(false);
      })
      .orTee((error) => {
        if (error === "payment-required") return;
        toast({
          title: t("coach.errorTitle"),
          description: getAiErrorDescription(error),
          variant: "destructive",
        });
      });
  }

  if (getCurrentInstance()) {
    let isInitialMount = true;

    onMounted(() => {
      triggerEnsureSessionAdvice();
      scrollToBottom(false);
    });

    onActivated(() => {
      if (isInitialMount) {
        isInitialMount = false;
        return;
      }
      triggerEnsureSessionAdvice();
      scrollToBottom(false);
    });
  }

  watch(
    () => chatStore.messages.length,
    (newLength, oldLength) => {
      if (newLength > (oldLength || 0)) {
        scrollToBottom(true);
      }
    },
  );

  watch(isLoading, (loading) => {
    if (loading) {
      scrollToBottom(true);
    }
  });

  watch(streamingCoachMessage, (next, prev) => {
    if (!next) return;
    const el = scrollContainerRef.value;
    const isNearBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (!prev || isNearBottom) {
      scrollToBottom(false);
    }
  });

  watch(isKeyboardVisible, (visible) => {
    if (visible) {
      scrollToBottom(true);
    }
  });

  return {
    isDev,
    isLoading,
    streamingCoachMessage,
    userQuestion,
    openScratchpads,
    openRequestPayloads,
    scrollContainerRef,
    chatMessages,
    inspectedProposal,
    isProposalSheetOpen,
    sessionMinsHint,
    quickPrompts,
    isKeyboardVisible,
    showStarterBadge,
    starterRemainingCount,
    starterLimitCount,
    isDeloadActive,
    isCoachLocked,
    isInPastDueGrace,
    isPollingCheckout,
    handleAskQuestion,
    applyQuickPrompt,
    toggleScratchpad,
    togglePayload,
    copyPayload,
    openProposalDetails,
    needsMidWorkoutConfirm,
    needsDeloadMidWorkoutConfirm,
    adoptPlanProposal,
    acceptDeloadProposal,
    navigateToTrainTab,
    navigateToPlanTab,
    scrollToBottom,
    renderMarkdown,
  };
}
