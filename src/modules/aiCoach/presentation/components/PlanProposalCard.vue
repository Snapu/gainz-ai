<script setup lang="ts">
import { ArrowRight, Check, ChevronDown } from "@lucide/vue";
import { computed, shallowRef, watch } from "vue";
import {
  type CoachingAdvice,
  estimateSessionDurationMinutes,
  type PlanProposalStatus,
  type TrainingPlanSummary,
} from "@/modules/aiCoach/domain";
import UiBadge from "@/shared/presentation/components/ui/UiBadge.vue";
import UiButton from "@/shared/presentation/components/ui/UiButton.vue";
import UiCard from "@/shared/presentation/components/ui/UiCard.vue";
import { t } from "@/shared/presentation/i18n";
import { formatDurationRangeLabel } from "../helpers/aiCoachPageHelpers";
import PlanProposalMidWorkoutConfirm from "./PlanProposalMidWorkoutConfirm.vue";
import WorkoutExerciseList from "./WorkoutExerciseList.vue";

export interface ChatPlanProposal {
  messageId: string;
  plan: NonNullable<CoachingAdvice["trainingPlan"]>;
  summary: TrainingPlanSummary;
  status: PlanProposalStatus;
}

const {
  proposal,
  sessionMinsHint,
  needsMidWorkoutConfirm = false,
} = defineProps<{
  proposal: ChatPlanProposal;
  sessionMinsHint?: number;
  needsMidWorkoutConfirm?: boolean;
}>();

const emit = defineEmits<{
  adopt: [messageId: string];
  openPlan: [];
}>();

const weekNumbers = computed<number[]>(() => {
  const unique = new Set(proposal.plan.sessions.map((s) => s.weekNumber));
  return [...unique].sort((a, b) => a - b);
});

const selectedWeek = shallowRef<number>(weekNumbers.value[0] ?? 1);
const expandedSessionKey = shallowRef<string | null>(null);
const isConfirmingMidWorkout = shallowRef(false);

watch(
  () => proposal.messageId,
  () => {
    selectedWeek.value = weekNumbers.value[0] ?? 1;
    expandedSessionKey.value = null;
    isConfirmingMidWorkout.value = false;
  },
);

watch(
  () => proposal.status,
  (status) => {
    if (status !== "pending") {
      isConfirmingMidWorkout.value = false;
    }
  },
);

const durationRangeLabel = computed<string>(() =>
  formatDurationRangeLabel(proposal.summary.minSessionMinutes, proposal.summary.maxSessionMinutes),
);

const statusBadgeVariant = computed<"info" | "success" | "surface">(() => {
  if (proposal.status === "applied") return "success";
  if (proposal.status === "superseded") return "surface";
  return "info";
});

const statusLabel = computed<string>(() => {
  if (proposal.status === "applied") return t("coach.proposal.statusApplied");
  if (proposal.status === "superseded") return t("coach.proposal.statusSuperseded");
  return t("coach.proposal.statusPending");
});

const canAdopt = computed<boolean>(
  () => proposal.status === "pending" && !isConfirmingMidWorkout.value,
);

const visibleSessions = computed(() =>
  proposal.plan.sessions
    .filter((s) => s.weekNumber === selectedWeek.value)
    .map((session, idx) => {
      const key = session.id?.trim() || `W${session.weekNumber}-S${idx + 1}`;
      return {
        key,
        panelId: `plan-proposal-${proposal.messageId}-${key}`,
        session,
        estimatedMinutes: estimateSessionDurationMinutes(session, sessionMinsHint),
      };
    }),
);

function selectWeek(week: number): void {
  if (selectedWeek.value === week) return;
  selectedWeek.value = week;
  expandedSessionKey.value = null;
}

function toggleSession(key: string): void {
  expandedSessionKey.value = expandedSessionKey.value === key ? null : key;
}

function handleAdoptClick(): void {
  if (needsMidWorkoutConfirm && !isConfirmingMidWorkout.value) {
    isConfirmingMidWorkout.value = true;
    return;
  }
  isConfirmingMidWorkout.value = false;
  emit("adopt", proposal.messageId);
}
</script>

<template>
  <UiCard
    data-testid="plan-proposal-card"
    class="p-4 flex flex-col gap-3 shadow-sm"
    :class="proposal.status === 'superseded' ? 'opacity-60' : ''"
  >
    <!-- Header -->
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <p class="text-sm font-bold text-foreground leading-tight">
          {{ t("coach.proposal.title", { weeks: proposal.summary.cycleWeeks }) }}
        </p>
        <p class="text-xs font-medium text-muted-foreground tabular-nums mt-0.5">
          {{
            t("coach.proposal.meta", {
              days: proposal.summary.sessionsPerWeek,
              range: durationRangeLabel,
            })
          }}
        </p>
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

    <!-- Week Tabs + Collapsible Session Rows -->
    <div class="flex flex-col">
      <!-- Quiet Week Tabs (only when cycle spans multiple weeks) -->
      <div
        v-if="weekNumbers.length > 1"
        role="tablist"
        :aria-label="t('coach.proposal.title', { weeks: proposal.summary.cycleWeeks })"
        data-testid="plan-proposal-week-toggle"
        class="flex items-center gap-4 border-b border-white/5 text-xs"
      >
        <button
          v-for="wk in weekNumbers"
          :key="wk"
          type="button"
          role="tab"
          :data-testid="`plan-proposal-week-${wk}`"
          :aria-selected="selectedWeek === wk"
          class="relative pb-2 transition-colors duration-200 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background rounded-lg"
          :class="
            selectedWeek === wk
              ? 'text-foreground font-semibold'
              : 'text-muted-foreground font-medium hover:text-foreground/80'
          "
          @click="selectWeek(wk)"
        >
          {{ t("coach.proposal.weekToggle", { week: wk }) }}
          <span
            v-if="selectedWeek === wk"
            aria-hidden="true"
            class="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-primary"
          />
        </button>
      </div>

      <!-- Collapsible Session Rows -->
      <div
        class="flex flex-col divide-y divide-white/5"
        :class="weekNumbers.length <= 1 ? 'border-t border-white/5' : ''"
      >
        <div
          v-for="entry in visibleSessions"
          :key="entry.key"
          data-testid="plan-proposal-session"
          class="flex flex-col"
        >
          <button
            type="button"
            :data-testid="`plan-proposal-session-toggle-${entry.key}`"
            :aria-expanded="expandedSessionKey === entry.key"
            :aria-controls="entry.panelId"
            class="w-full py-2.5 flex items-baseline justify-between gap-3 text-left cursor-pointer hover:bg-white/5 rounded-lg px-1 -mx-1 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95"
            @click="toggleSession(entry.key)"
          >
            <span class="text-sm font-semibold text-foreground/95 leading-snug break-words min-w-0">
              {{ entry.session.sessionLabel }}
            </span>
            <div class="flex items-center gap-2 shrink-0 tabular-nums text-xs text-muted-foreground">
              <span v-if="entry.estimatedMinutes > 0" class="font-medium">
                {{ t("plan.estDuration", { minutes: entry.estimatedMinutes }) }}
              </span>
              <ChevronDown
                class="w-3.5 h-3.5 transition-transform duration-200"
                :class="expandedSessionKey === entry.key ? 'rotate-180 text-primary' : ''"
              />
            </div>
          </button>

          <div
            v-if="expandedSessionKey === entry.key"
            :id="entry.panelId"
            :data-testid="`plan-proposal-session-body-${entry.key}`"
            class="pb-3 pt-0.5 pl-1"
          >
            <WorkoutExerciseList :exercises="entry.session.exercises" />
          </div>
        </div>
      </div>
    </div>

    <!-- Mid-Workout Confirmation Guard -->
    <PlanProposalMidWorkoutConfirm
      v-if="isConfirmingMidWorkout && proposal.status === 'pending'"
      @confirm="handleAdoptClick"
      @cancel="isConfirmingMidWorkout = false"
    />

    <!-- Single Clear Action -->
    <div v-if="canAdopt || proposal.status === 'applied'" class="pt-1">
      <UiButton
        v-if="canAdopt"
        type="button"
        variant="default"
        size="sm"
        data-testid="plan-proposal-adopt-btn"
        class="w-full active:scale-95"
        @click="handleAdoptClick"
      >
        {{ t("coach.proposal.adoptPlan") }}
      </UiButton>

      <button
        v-else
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
