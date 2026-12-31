<script setup lang="ts">
import { ArrowRight, BatteryCharging, Check } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import type { DeloadProposal, DeloadProposalStatus } from "@/modules/aiCoach/domain";
import UiBadge from "@/shared/presentation/components/ui/UiBadge.vue";
import UiButton from "@/shared/presentation/components/ui/UiButton.vue";
import UiCard from "@/shared/presentation/components/ui/UiCard.vue";
import { t } from "@/shared/presentation/i18n";
import PlanProposalMidWorkoutConfirm from "./PlanProposalMidWorkoutConfirm.vue";

export interface ChatDeloadProposal {
  messageId: string;
  proposal: DeloadProposal;
  status: DeloadProposalStatus;
}

const props = defineProps<{
  proposal: ChatDeloadProposal;
  needsMidWorkoutConfirm?: boolean;
}>();

const emit = defineEmits<{
  accept: [messageId: string];
  openTrain: [];
}>();

const isConfirmingMidWorkout = ref(false);

watch(
  () => props.proposal.status,
  (status) => {
    if (status !== "pending") {
      isConfirmingMidWorkout.value = false;
    }
  },
);

const statusBadgeVariant = computed<"info" | "success" | "surface">(() => {
  if (props.proposal.status === "accepted") return "success";
  if (props.proposal.status === "superseded") return "surface";
  return "info";
});

const statusLabel = computed<string>(() => {
  if (props.proposal.status === "accepted") return t("coach.deloadProposal.statusAccepted");
  if (props.proposal.status === "superseded") return t("coach.deloadProposal.statusSuperseded");
  return t("coach.deloadProposal.statusPending");
});

function handleStartClick(): void {
  if (props.needsMidWorkoutConfirm && !isConfirmingMidWorkout.value) {
    isConfirmingMidWorkout.value = true;
    return;
  }
  isConfirmingMidWorkout.value = false;
  emit("accept", props.proposal.messageId);
}
</script>

<template>
  <UiCard
    data-testid="deload-proposal-card"
    class="p-4 flex flex-col gap-3 shadow-sm"
    :class="proposal.status === 'superseded' ? 'opacity-60' : ''"
  >
    <!-- Header -->
    <div class="flex items-start justify-between gap-2 pb-2 border-b border-white/5">
      <div class="flex items-start gap-2 min-w-0">
        <BatteryCharging class="w-4 h-4 text-primary shrink-0 mt-0.5" />
        <div class="min-w-0">
          <p class="text-sm font-bold text-foreground truncate">
            {{ t("coach.deloadProposal.title") }}
          </p>
          <p class="text-xs font-medium text-muted-foreground tabular-nums">
            {{ t("coach.deloadProposal.protocolSummary") }}
          </p>
        </div>
      </div>

      <UiBadge
        :variant="statusBadgeVariant"
        data-testid="deload-proposal-status-badge"
        class="uppercase tracking-wider shrink-0"
      >
        <Check v-if="proposal.status === 'accepted'" class="w-3 h-3 mr-1" />
        {{ statusLabel }}
      </UiBadge>
    </div>

    <!-- Coach Rationale -->
    <p class="text-xs font-medium text-foreground/85 leading-relaxed">
      {{ proposal.proposal.reason }}
    </p>

    <!-- Mid-Workout Confirmation Guard -->
    <PlanProposalMidWorkoutConfirm
      v-if="isConfirmingMidWorkout && proposal.status === 'pending'"
      test-id="deload-proposal-midworkout-confirm"
      confirm-test-id="deload-proposal-confirm-start-btn"
      :title="t('coach.deloadProposal.midWorkoutConfirmTitle')"
      :confirm-label="t('coach.deloadProposal.midWorkoutConfirmAction')"
      @confirm="handleStartClick"
      @cancel="isConfirmingMidWorkout = false"
    />

    <!-- Footer Actions -->
    <div v-if="proposal.status === 'pending' && !isConfirmingMidWorkout" class="pt-1">
      <UiButton
        type="button"
        size="sm"
        data-testid="deload-proposal-start-btn"
        class="w-full active:scale-95"
        @click="handleStartClick"
      >
        {{ t("deload.startDeload") }}
      </UiButton>
    </div>

    <button
      v-else-if="proposal.status === 'accepted'"
      type="button"
      data-testid="deload-proposal-open-train-btn"
      @click="emit('openTrain')"
      class="text-xs font-bold text-primary hover:underline flex items-center gap-2 self-start pt-1 cursor-pointer active:scale-95 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background rounded-lg"
    >
      <span>{{ t("coach.openInTrainTab") }}</span>
      <ArrowRight class="w-3.5 h-3.5" />
    </button>
  </UiCard>
</template>
