<script setup lang="ts">
import { ArrowRight, CalendarDays, Check } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import type {
  CoachingAdvice,
  PlanProposalStatus,
  TrainingPlanSummary,
} from "@/modules/aiCoach/domain";
import UiBadge from "@/shared/presentation/components/ui/UiBadge.vue";
import UiButton from "@/shared/presentation/components/ui/UiButton.vue";
import UiCard from "@/shared/presentation/components/ui/UiCard.vue";
import { t } from "@/shared/presentation/i18n";
import {
  formatDurationRangeLabel,
  formatPlannedMuscleSets,
  priorityBadgeVariant,
} from "../helpers/aiCoachPageHelpers";
import PlanProposalMidWorkoutConfirm from "./PlanProposalMidWorkoutConfirm.vue";

export interface ChatPlanProposal {
  messageId: string;
  plan: NonNullable<CoachingAdvice["trainingPlan"]>;
  summary: TrainingPlanSummary;
  status: PlanProposalStatus;
}

const props = defineProps<{
  proposal: ChatPlanProposal;
  needsMidWorkoutConfirm?: boolean;
}>();

const emit = defineEmits<{
  inspect: [messageId: string];
  adopt: [messageId: string];
  openPlan: [];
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

const durationRangeLabel = computed<string>(() =>
  formatDurationRangeLabel(
    props.proposal.summary.minSessionMinutes,
    props.proposal.summary.maxSessionMinutes,
  ),
);

const statusBadgeVariant = computed<"info" | "success" | "surface">(() => {
  if (props.proposal.status === "applied") return "success";
  if (props.proposal.status === "superseded") return "surface";
  return "info";
});

const statusLabel = computed<string>(() => {
  if (props.proposal.status === "applied") return t("coach.proposal.statusApplied");
  if (props.proposal.status === "superseded") return t("coach.proposal.statusSuperseded");
  return t("coach.proposal.statusPending");
});

function handleAdoptClick(): void {
  if (props.needsMidWorkoutConfirm && !isConfirmingMidWorkout.value) {
    isConfirmingMidWorkout.value = true;
    return;
  }
  isConfirmingMidWorkout.value = false;
  emit("adopt", props.proposal.messageId);
}
</script>

<template>
  <UiCard
    data-testid="plan-proposal-card"
    class="p-4 flex flex-col gap-3 shadow-sm"
    :class="proposal.status === 'superseded' ? 'opacity-60' : ''"
  >
    <!-- Header -->
    <div class="flex items-start justify-between gap-2 pb-2 border-b border-white/5">
      <div class="flex items-start gap-2 min-w-0">
        <CalendarDays class="w-4 h-4 text-primary shrink-0 mt-0.5" />
        <div class="min-w-0">
          <p class="text-sm font-bold text-foreground truncate">
            {{ t("coach.proposal.title", { weeks: proposal.summary.cycleWeeks }) }}
          </p>
          <p class="text-xs font-medium text-muted-foreground tabular-nums">
            {{
              t("coach.proposal.meta", {
                days: proposal.summary.sessionsPerWeek,
                range: durationRangeLabel,
              })
            }}
          </p>
        </div>
      </div>

      <UiBadge
        :variant="statusBadgeVariant"
        data-testid="plan-proposal-status-badge"
        class="uppercase tracking-wider shrink-0"
      >
        <Check v-if="proposal.status === 'applied'" class="w-3 h-3 mr-1" />
        {{ statusLabel }}
      </UiBadge>
    </div>

    <!-- Week 1 Single-Line Session Rows -->
    <div class="flex flex-col divide-y divide-white/5">
      <div
        v-for="session in proposal.summary.week1Sessions"
        :key="session.id"
        class="flex items-center justify-between gap-2 py-2 min-w-0"
      >
        <span class="text-xs font-semibold text-foreground/90 truncate min-w-0 flex-1">
          {{ session.sessionLabel }}
        </span>
        <div class="flex items-center gap-2 shrink-0 tabular-nums text-xs text-muted-foreground">
          <span class="font-medium">
            {{
              t("coach.proposal.sessionMeta", {
                minutes: session.estimatedMinutes,
                count: session.exerciseCount,
              })
            }}
          </span>
          <UiBadge
            v-if="session.hasSupersets"
            variant="info"
            class="px-1.5 py-0 uppercase tracking-wider"
          >
            {{ t("coach.proposal.supersetShort") }}
          </UiBadge>
        </div>
      </div>
    </div>

    <!-- Compact Priority Weekly Volume Strip -->
    <div
      v-if="proposal.summary.weeklyVolumePreview.length > 0"
      data-testid="plan-proposal-volume-strip"
      class="flex flex-wrap gap-2 pt-1"
    >
      <UiBadge
        v-for="item in proposal.summary.weeklyVolumePreview"
        :key="item.muscle"
        :variant="priorityBadgeVariant(item.priority)"
        class="tabular-nums"
      >
        {{ t(`muscles.${item.muscle}`) }} · {{ formatPlannedMuscleSets(item) }}
      </UiBadge>
    </div>

    <!-- Mid-Workout Confirmation Guard -->
    <PlanProposalMidWorkoutConfirm
      v-if="isConfirmingMidWorkout && proposal.status === 'pending'"
      @confirm="handleAdoptClick"
      @cancel="isConfirmingMidWorkout = false"
    />

    <!-- Actions -->
    <div class="flex flex-wrap items-center gap-2 pt-1">
      <UiButton
        type="button"
        variant="secondary"
        size="xs"
        data-testid="plan-proposal-inspect-btn"
        class="active:scale-95"
        @click="emit('inspect', proposal.messageId)"
      >
        {{ t("coach.proposal.inspectDetails") }}
      </UiButton>

      <UiButton
        v-if="proposal.status === 'pending' && !isConfirmingMidWorkout"
        type="button"
        variant="default"
        size="xs"
        data-testid="plan-proposal-adopt-btn"
        class="active:scale-95"
        @click="handleAdoptClick"
      >
        {{ t("coach.proposal.adoptPlan") }}
      </UiButton>

      <button
        v-else-if="proposal.status === 'applied'"
        type="button"
        data-testid="plan-proposal-open-plan-btn"
        class="text-xs font-bold text-primary hover:underline flex items-center gap-2 px-1 py-1 cursor-pointer active:scale-95 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background rounded-lg"
        @click="emit('openPlan')"
      >
        <span>{{ t("coach.proposal.openInPlanTab") }}</span>
        <ArrowRight class="w-3.5 h-3.5" />
      </button>
    </div>
  </UiCard>
</template>
