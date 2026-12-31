<script setup lang="ts">
import { ArrowRight } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { estimateSessionDurationMinutes } from "@/modules/aiCoach/domain";
import UiBadge from "@/shared/presentation/components/ui/UiBadge.vue";
import UiBottomSheet from "@/shared/presentation/components/ui/UiBottomSheet.vue";
import UiButton from "@/shared/presentation/components/ui/UiButton.vue";
import UiCard from "@/shared/presentation/components/ui/UiCard.vue";
import UiToggleGroup from "@/shared/presentation/components/ui/UiToggleGroup.vue";
import UiToggleGroupItem from "@/shared/presentation/components/ui/UiToggleGroupItem.vue";
import { t } from "@/shared/presentation/i18n";
import {
  formatDurationRangeLabel,
  formatPlannedMuscleSets,
  priorityBadgeVariant,
} from "../helpers/aiCoachPageHelpers";
import type { ChatPlanProposal } from "./PlanProposalCard.vue";
import PlanProposalMidWorkoutConfirm from "./PlanProposalMidWorkoutConfirm.vue";
import WorkoutExerciseList from "./WorkoutExerciseList.vue";

const props = defineProps<{
  open: boolean;
  proposal: ChatPlanProposal | null;
  sessionMinsHint?: number;
  needsMidWorkoutConfirm?: boolean;
}>();

const emit = defineEmits<{
  "update:open": [value: boolean];
  adopt: [messageId: string];
  openPlan: [];
}>();

const selectedWeek = ref("1");
const isConfirmingMidWorkout = ref(false);

const weekNumbers = computed<number[]>(() => {
  if (!props.proposal) return [];
  const unique = new Set(props.proposal.plan.sessions.map((s) => s.weekNumber));
  return [...unique].sort((a, b) => a - b);
});

watch(
  () => [props.open, props.proposal?.messageId] as const,
  ([isOpen]) => {
    if (isOpen) {
      selectedWeek.value = String(weekNumbers.value[0] ?? 1);
      isConfirmingMidWorkout.value = false;
    }
  },
);

const visibleSessions = computed(() => {
  if (!props.proposal) return [];
  const targetWeek = Number(selectedWeek.value) || 1;
  return props.proposal.plan.sessions
    .filter((s) => s.weekNumber === targetWeek)
    .map((session, idx) => ({
      key: `${session.weekNumber}-${idx}-${session.sessionLabel}`,
      session,
      estimatedMinutes: estimateSessionDurationMinutes(session, props.sessionMinsHint),
    }));
});

const subtitle = computed<string>(() => {
  if (!props.proposal) return "";
  const { cycleWeeks, sessionsPerWeek, minSessionMinutes, maxSessionMinutes } =
    props.proposal.summary;
  const range = formatDurationRangeLabel(minSessionMinutes, maxSessionMinutes);
  return `${t("coach.proposal.title", { weeks: cycleWeeks })} · ${t("coach.proposal.meta", { days: sessionsPerWeek, range })}`;
});

function handleWeekChange(value: unknown): void {
  if (typeof value === "string" && value.trim().length > 0) {
    selectedWeek.value = value;
  }
}

function handleAdoptClick(): void {
  if (!props.proposal) return;
  if (props.needsMidWorkoutConfirm && !isConfirmingMidWorkout.value) {
    isConfirmingMidWorkout.value = true;
    return;
  }
  isConfirmingMidWorkout.value = false;
  emit("adopt", props.proposal.messageId);
}
</script>

<template>
  <UiBottomSheet
    :open="open"
    :title="t('coach.proposal.sheetTitle')"
    :subtitle="subtitle"
    header-border
    footer-class="sticky bottom-0"
    @update:open="(val: boolean) => emit('update:open', val)"
  >
    <div v-if="proposal" class="px-6 py-4 flex flex-col gap-4">
      <!-- Week 1 / Week 2 Toggle -->
      <UiToggleGroup
        v-if="weekNumbers.length > 1"
        type="single"
        data-testid="plan-proposal-week-toggle"
        class="grid gap-2 w-full"
        :style="{ gridTemplateColumns: `repeat(${weekNumbers.length}, minmax(0, 1fr))` }"
        :model-value="selectedWeek"
        @update:model-value="handleWeekChange"
      >
        <UiToggleGroupItem
          v-for="wk in weekNumbers"
          :key="wk"
          :value="String(wk)"
          size="sm"
          :data-testid="`plan-proposal-week-${wk}`"
          class="h-9 justify-center px-3 text-sm font-semibold"
        >
          {{ t("coach.proposal.weekToggle", { week: wk }) }}
        </UiToggleGroupItem>
      </UiToggleGroup>

      <!-- Weekly Planned Volume Breakdown -->
      <div v-if="proposal.summary.allWeeklyMuscles.length > 0" class="flex flex-wrap gap-2">
        <UiBadge
          v-for="item in proposal.summary.allWeeklyMuscles"
          :key="item.muscle"
          :variant="priorityBadgeVariant(item.priority)"
          class="tabular-nums"
        >
          {{ t(`muscles.${item.muscle}`) }} · {{ formatPlannedMuscleSets(item) }}
        </UiBadge>
      </div>

      <!-- Sessions for Selected Week -->
      <div class="flex flex-col gap-3">
        <UiCard
          v-for="entry in visibleSessions"
          :key="entry.key"
          data-testid="plan-proposal-sheet-session"
          class="p-4 flex flex-col gap-2"
        >
          <div class="flex items-start justify-between gap-2">
            <h4 class="text-sm font-bold text-foreground">
              {{ entry.session.sessionLabel }}
            </h4>
            <UiBadge variant="surface" class="tabular-nums shrink-0">
              {{ t("plan.estDuration", { minutes: entry.estimatedMinutes }) }}
            </UiBadge>
          </div>
          <p
            v-if="entry.session.focusDescription"
            class="text-xs font-medium text-muted-foreground pb-2 border-b border-white/5"
          >
            {{ entry.session.focusDescription }}
          </p>
          <WorkoutExerciseList :exercises="entry.session.exercises" show-rest />
        </UiCard>
      </div>
    </div>

    <template v-if="proposal" #footer>
      <div class="flex flex-col gap-2">
        <PlanProposalMidWorkoutConfirm
          v-if="isConfirmingMidWorkout && proposal.status === 'pending'"
          test-id="plan-proposal-sheet-midworkout-confirm"
          confirm-test-id="plan-proposal-sheet-confirm-adopt-btn"
          @confirm="handleAdoptClick"
          @cancel="isConfirmingMidWorkout = false"
        />

        <UiButton
          v-if="proposal.status === 'pending' && !isConfirmingMidWorkout"
          type="button"
          data-testid="plan-proposal-sheet-adopt-btn"
          class="w-full active:scale-95"
          @click="handleAdoptClick"
        >
          {{ t("coach.proposal.adoptPlan") }}
        </UiButton>

        <UiButton
          v-else-if="proposal.status === 'applied'"
          type="button"
          variant="secondary"
          data-testid="plan-proposal-sheet-open-plan-btn"
          class="w-full active:scale-95"
          @click="emit('openPlan')"
        >
          <span>{{ t("coach.proposal.openInPlanTab") }}</span>
          <ArrowRight class="w-4 h-4 ml-1.5" />
        </UiButton>
      </div>
    </template>
  </UiBottomSheet>
</template>
