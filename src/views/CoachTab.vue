<script setup lang="ts">
import { ArrowRight, ArrowUp, ChevronDown, Copy, Dumbbell, Sparkles } from "@lucide/vue";
import { computed } from "vue";
import {
  DeloadProposalCard,
  PlanProposalCard,
  PlanProposalSheet,
  useCoachChatViewModel,
  WorkoutExerciseList,
} from "@/modules/aiCoach/presentation";
import { PastDueGraceBanner, UpgradeCard } from "@/modules/billing/presentation";
import UiBadge from "@/shared/presentation/components/ui/UiBadge.vue";
import UiButton from "@/shared/presentation/components/ui/UiButton.vue";
import UiCard from "@/shared/presentation/components/ui/UiCard.vue";
import UiTelemetryLoader from "@/shared/presentation/components/ui/UiTelemetryLoader.vue";
import UiTextarea from "@/shared/presentation/components/ui/UiTextarea.vue";
import { t } from "@/shared/presentation/i18n";

const {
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
  renderMarkdown,
} = useCoachChatViewModel();

// Used as a template ref; TS complains it is unused in script without this reference
void scrollContainerRef;

const isTopCheckoutSyncing = computed(
  () => isPollingCheckout.value && chatMessages.value.length === 0,
);
const isInlineCheckoutSyncing = computed(
  () => isPollingCheckout.value && chatMessages.value.length > 0,
);
const isInitialLoading = computed(
  () =>
    !isPollingCheckout.value &&
    isLoading.value &&
    !streamingCoachMessage.value &&
    chatMessages.value.length === 0,
);
const topLoaderText = computed<string | null>(() => {
  if (isTopCheckoutSyncing.value) return t("billing.checkoutSyncing");
  if (isInitialLoading.value) return t("coach.loading");
  return null;
});
const showContentContainer = computed(
  () =>
    !topLoaderText.value ||
    isInPastDueGrace.value ||
    (isCoachLocked.value && !isPollingCheckout.value),
);
</script>

<template>
  <div class="h-full bg-background flex flex-col relative overflow-hidden">
    <!-- Chat Messages Scroll Area -->
    <main
      ref="scrollContainerRef"
      class="flex-1 min-h-0 w-full overflow-y-auto overscroll-y-contain no-scrollbar flex flex-col"
    >
      <!-- Telemetry Loader -->
      <UiTelemetryLoader v-if="topLoaderText" :text="topLoaderText" />

      <div
        v-if="showContentContainer"
        class="flex-1 w-full max-w-2xl mx-auto px-4 pb-4 flex flex-col gap-4"
        :class="topLoaderText ? 'pt-0' : 'pt-4'"
      >
        <PastDueGraceBanner v-if="isInPastDueGrace" />

        <div v-if="showStarterBadge && !topLoaderText" class="flex justify-end">
          <UiBadge variant="info" class="uppercase tracking-wider tabular-nums">
            {{ t("billing.starterRemaining", { remaining: starterRemainingCount, limit: starterLimitCount }) }}
          </UiBadge>
        </div>

        <div
          v-if="isDeloadActive && !topLoaderText"
          data-testid="coach-deload-banner"
          class="rounded-xl bg-orange-500/10 border border-orange-500/20 px-3 py-2 text-xs font-semibold text-orange-400"
        >
          {{ t("deload.coachActiveBanner") }}
        </div>

        <!-- Empty State -->
        <div
          v-if="!isLoading && !streamingCoachMessage && chatMessages.length === 0 && !isCoachLocked && !isPollingCheckout"
          class="flex-1 flex flex-col items-center justify-center text-center p-6 gap-5 my-auto animate-in fade-in duration-300"
        >
          <div class="w-16 h-16 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shadow-sm">
            <Sparkles class="w-8 h-8" />
          </div>
          <div class="flex flex-col gap-1 max-w-sm">
            <h2 class="text-lg font-bold text-foreground">{{ t("coach.emptyTitle") }}</h2>
            <p class="text-xs font-medium text-muted-foreground leading-relaxed">
              {{ t("coach.emptyDesc") }}
            </p>
          </div>
          <div class="flex flex-wrap justify-center gap-2 w-full max-w-lg mt-2">
            <UiButton
              v-for="qp in quickPrompts"
              :key="qp.id"
              variant="chip"
              size="xs"
              :disabled="isLoading || isCoachLocked"
              :title="qp.prompt"
              :aria-label="qp.prompt"
              class="text-foreground"
              @click="applyQuickPrompt(qp.prompt)"
            >
              <Sparkles class="w-3.5 h-3.5 text-primary shrink-0" />
              <span class="truncate">{{ qp.label }}</span>
            </UiButton>
          </div>
        </div>

        <!-- Messages Stream -->
        <template v-for="(message, index) in chatMessages" :key="message.id">
          <!-- User Bubble -->
          <div
            v-if="message.role === 'user'"
            class="flex flex-col items-end gap-1 max-w-[85%] self-end animate-in fade-in slide-in-from-bottom-2 duration-200"
          >
            <div class="flex items-center gap-2 pr-1">
              <span class="text-xs font-medium text-muted-foreground/60 tabular-nums">{{ message.formattedTime }}</span>
              <span class="text-xs font-bold text-muted-foreground">{{ t("coach.you") }}</span>
            </div>
            <div class="p-3 rounded-xl rounded-tr-none bg-primary/10 border border-primary/20 text-foreground text-sm font-medium leading-relaxed shadow-sm whitespace-pre-wrap break-words">
              {{ message.content }}
            </div>
          </div>

          <!-- Coach Message (Flat / Streamlined AI UI) -->
          <div
            v-else-if="message.role === 'coach'"
            class="w-full flex flex-col gap-3 animate-in fade-in slide-in-from-bottom-2 duration-200 py-1"
          >
            <!-- Message text directly on background -->
            <div
              class="coach-content markdown-content min-w-0 break-words text-sm leading-relaxed text-foreground/90 font-medium"
              v-html="renderMarkdown(message.content)"
            />

            <!-- Deload Proposal Card (Rendered above any sibling recommendedWorkout) -->
            <DeloadProposalCard
              v-if="message.deloadProposal"
              :proposal="message.deloadProposal"
              :needs-mid-workout-confirm="needsDeloadMidWorkoutConfirm()"
              @accept="acceptDeloadProposal"
              @open-train="navigateToTrainTab"
            />

            <!-- Plan Proposal Card (Compact summary + 1-tap Adopt / Bottom Sheet details) -->
            <PlanProposalCard
              v-if="message.planProposal"
              :proposal="message.planProposal"
              :needs-mid-workout-confirm="needsMidWorkoutConfirm(message.id)"
              @inspect="openProposalDetails"
              @adopt="adoptPlanProposal"
              @open-plan="navigateToPlanTab"
            />

            <!-- Recommended Workout Card (Standalone Level 1 Card; suppressed when PlanProposal is present) -->
            <UiCard
              v-else-if="message.recommendedWorkout?.length"
              class="p-4 flex flex-col gap-3 shadow-sm"
              :class="message.workoutStaleReason ? 'opacity-60' : ''"
            >
              <div class="flex items-center justify-between gap-2 pb-2 border-b border-white/5">
                <div class="flex items-center gap-2 min-w-0">
                  <Dumbbell class="w-3.5 h-3.5 text-primary shrink-0" />
                  <span class="text-sm font-bold text-foreground truncate">{{ t("coach.prescribedWorkout") }}</span>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <UiBadge
                    v-if="message.workoutStaleReason"
                    variant="warning"
                    data-testid="coach-workout-stale-badge"
                    class="uppercase tracking-wider"
                  >
                    {{
                      message.workoutStaleReason === "before_deload"
                        ? t("deload.staleBeforeDeload")
                        : t("deload.staleEndedDeload")
                    }}
                  </UiBadge>
                  <UiBadge variant="surface">
                    {{ t("coach.exerciseCount", { count: message.recommendedWorkout.length }, message.recommendedWorkout.length) }}
                  </UiBadge>
                </div>
              </div>

              <!-- Compact Single-Line Exercise Rows -->
              <WorkoutExerciseList :exercises="message.recommendedWorkout" />

              <p
                v-if="message.deloadAdjusted && !message.workoutStaleReason"
                data-testid="coach-deload-adjusted-notice"
                class="text-xs font-medium text-orange-400"
              >
                {{ t("deload.coachAdjustedNotice") }}
              </p>

              <!-- Action Link -->
              <button
                v-if="!message.workoutStaleReason"
                type="button"
                @click="navigateToTrainTab"
                class="text-xs font-bold text-primary hover:underline flex items-center gap-1.5 self-start pt-1 cursor-pointer active:scale-95 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-lg"
              >
                <span>{{ t("coach.openInTrainTab") }}</span>
                <ArrowRight class="w-3.5 h-3.5" />
              </button>
            </UiCard>

            <!-- Expandable Disclosures: Rationale & Debug Data (DEV only) -->
            <div v-if="message.scratchpad || (isDev && message.requestPayload)" class="pt-1 flex flex-col gap-2">
              <div class="flex items-center gap-3 flex-wrap">
                <!-- Coach Rationale Button -->
                <button
                  v-if="message.scratchpad"
                  type="button"
                  :aria-expanded="openScratchpads.includes(message.id)"
                  :aria-controls="'scratchpad-' + message.id"
                  class="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground/60 hover:text-foreground transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background rounded-lg py-1 px-1 -ml-1 active:scale-95"
                  @click="toggleScratchpad(message.id)"
                >
                  <ChevronDown
                    class="w-3.5 h-3.5 transition-transform duration-200"
                    :class="openScratchpads.includes(message.id) ? 'rotate-180 text-primary' : ''"
                  />
                  <span>{{ t("coach.rationaleTrigger") }}</span>
                </button>

                <!-- Debug Data Button -->
                <button
                  v-if="isDev && message.requestPayload"
                  type="button"
                  :aria-expanded="openRequestPayloads.includes(message.id)"
                  :aria-controls="'payload-' + message.id"
                  class="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground/40 hover:text-muted-foreground/80 transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background rounded-lg py-1 px-1 active:scale-95"
                  @click="togglePayload(message.id)"
                >
                  <ChevronDown
                    class="w-3.5 h-3.5 transition-transform duration-200"
                    :class="openRequestPayloads.includes(message.id) ? 'rotate-180 text-primary' : ''"
                  />
                  <span>{{ t("coach.debugData") }}</span>
                </button>
              </div>

              <!-- Rationale Box -->
              <div
                v-if="message.scratchpad && openScratchpads.includes(message.id)"
                :id="'scratchpad-' + message.id"
                class="p-3.5 rounded-xl bg-white/5 border border-white/5 text-xs font-medium text-foreground/80 leading-relaxed animate-in fade-in duration-200"
              >
                <div class="text-micro text-muted-foreground/60 mb-1">{{ t("coach.rationaleHeading") }}</div>
                <p class="whitespace-pre-wrap">{{ message.scratchpad }}</p>
              </div>

              <!-- Debug Data Box -->
              <div
                v-if="isDev && message.requestPayload && openRequestPayloads.includes(message.id)"
                :id="'payload-' + message.id"
                class="p-3.5 rounded-xl bg-muted/20 border border-white/5 text-xs font-mono text-muted-foreground/80 leading-relaxed animate-in fade-in duration-200 flex flex-col gap-2"
              >
                <div class="flex items-center justify-between">
                  <span class="text-micro text-muted-foreground/60">{{ t("coach.sentPromptPayload") }}</span>
                  <button
                    type="button"
                    @click="copyPayload(message.requestPayload)"
                    class="text-xs font-bold text-primary hover:underline flex items-center gap-1 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background rounded-lg"
                  >
                    <Copy class="w-3 h-3" />
                    <span>{{ t("common.copy") }}</span>
                  </button>
                </div>
                <pre class="overflow-x-auto whitespace-pre-wrap break-all text-xs max-h-48 rounded-xl bg-black/30 p-3 font-mono text-muted-foreground/70">{{ message.requestPayload }}</pre>
              </div>
            </div>

            <!-- Quick Prompts (part of the latest coach response so they scroll with it) -->
            <div
              v-if="index === chatMessages.length - 1 && quickPrompts.length > 0 && !isCoachLocked"
              class="flex flex-wrap justify-end gap-2 pt-1 w-full"
            >
              <UiButton
                v-for="qp in quickPrompts"
                :key="qp.id"
                variant="chip"
                size="xs"
                :disabled="isLoading || isCoachLocked"
                :title="qp.prompt"
                :aria-label="qp.prompt"
                @click="applyQuickPrompt(qp.prompt)"
              >
                <Sparkles class="w-3 h-3 text-primary shrink-0" />
                <span class="truncate max-w-[240px]">{{ qp.label }}</span>
              </UiButton>
            </div>
          </div>
        </template>

        <!-- Live Streaming Coach Message -->
        <div
          v-if="streamingCoachMessage"
          class="w-full flex flex-col gap-3 animate-in fade-in duration-200 py-1"
        >
          <div
            class="coach-content markdown-content min-w-0 break-words text-sm leading-relaxed text-foreground/90 font-medium"
            v-html="renderMarkdown(streamingCoachMessage)"
          />
          <div
            role="status"
            aria-live="polite"
            class="flex items-center gap-2 text-xs text-muted-foreground/70 font-medium"
          >
            <span class="w-1.5 h-1.5 rounded-full bg-primary animate-pulse"></span>
            <span>{{ t("coach.finalizing") }}</span>
          </div>
        </div>

        <!-- Active Typing Indicator -->
        <div
          v-if="isLoading && !streamingCoachMessage && chatMessages.length > 0"
          role="status"
          aria-live="polite"
          class="w-full flex items-center gap-2 text-xs text-muted-foreground animate-in fade-in duration-200 py-1"
        >
          <span class="sr-only">{{ t("coach.analyzingSr") }}</span>
          <div class="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 border border-white/5">
            <span class="w-1.5 h-1.5 rounded-full bg-primary animate-bounce [animation-delay:-0.3s]"></span>
            <span class="w-1.5 h-1.5 rounded-full bg-primary animate-bounce [animation-delay:-0.15s]"></span>
            <span class="w-1.5 h-1.5 rounded-full bg-primary animate-bounce"></span>
            <span class="text-xs text-muted-foreground/80 font-medium ml-1.5">{{ t("coach.thinking") }}</span>
          </div>
        </div>

        <UiCard v-if="isInlineCheckoutSyncing">
          <UiTelemetryLoader :text="t('billing.checkoutSyncing')" />
        </UiCard>
        <UpgradeCard v-else-if="isCoachLocked && !isPollingCheckout" />
      </div>
    </main>

    <!-- Bottom Docked Actions & Input -->
    <div class="shrink-0 border-t border-white/5 bg-background/95 backdrop-blur-xl px-4 py-3 z-20 transition-all duration-200">
      <div class="w-full max-w-2xl mx-auto flex flex-col gap-3">
        <div class="relative w-full">
          <UiTextarea
            v-model="userQuestion"
            auto-resize
            rows="1"
            enterkeyhint="send"
            :disabled="isLoading || isCoachLocked"
            :placeholder="t('coach.inputPlaceholder')"
            class="min-h-[52px] max-h-36 py-3.5 pl-4 pr-14 text-base placeholder:text-muted-foreground/60 placeholder:truncate leading-normal"
            @keydown.enter.exact.prevent="handleAskQuestion"
          />
          <UiButton
            type="button"
            size="icon"
            :variant="userQuestion.trim() && !isCoachLocked ? 'default' : 'secondary'"
            class="absolute right-1.5 bottom-1.5 h-10 w-10 rounded-full active:scale-95 transition-all"
            :class="!userQuestion.trim() || isCoachLocked ? 'opacity-40' : 'shadow-sm'"
            :disabled="!userQuestion.trim() || isLoading || isCoachLocked"
            @click="handleAskQuestion"
            :aria-label="t('coach.sendAria')"
          >
            <ArrowUp class="w-5 h-5" />
          </UiButton>
        </div>

        <p
          v-if="!isKeyboardVisible"
          class="text-xs font-medium text-muted-foreground/70 text-center leading-snug"
        >
          {{ t("coach.disclaimer") }}
        </p>
      </div>
    </div>

    <PlanProposalSheet
      v-model:open="isProposalSheetOpen"
      :proposal="inspectedProposal"
      :session-mins-hint="sessionMinsHint"
      :needs-mid-workout-confirm="
        inspectedProposal ? needsMidWorkoutConfirm(inspectedProposal.messageId) : false
      "
      @adopt="adoptPlanProposal"
      @open-plan="navigateToPlanTab"
    />
  </div>
</template>

<style scoped>
.no-scrollbar::-webkit-scrollbar {
  display: none;
}
.no-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
}
</style>
