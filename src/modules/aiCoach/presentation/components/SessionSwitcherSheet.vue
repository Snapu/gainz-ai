<script setup lang="ts">
import { ChevronDown, Dumbbell, RotateCcw } from "@lucide/vue";
import { ref } from "vue";
import UiBadge from "@/shared/presentation/components/ui/UiBadge.vue";
import UiBottomSheet from "@/shared/presentation/components/ui/UiBottomSheet.vue";
import UiButton from "@/shared/presentation/components/ui/UiButton.vue";
import { t } from "@/shared/presentation/i18n";

export interface SessionSwitcherRecoveryHint {
  kind: "recovering" | "above_mrv";
  label: string;
}

export interface SessionSwitcherRow {
  id: string;
  weekNumber: number;
  sessionLabel: string;
  focusDescription: string;
  isUpNext: boolean;
  isActive: boolean;
  recoveryHint: SessionSwitcherRecoveryHint | null;
}

export interface SessionSwitcherWeekGroup {
  weekNumber: number;
  sessions: SessionSwitcherRow[];
}

export interface SessionSwitcherCompletedRow {
  id: string;
  weekNumber: number;
  sessionLabel: string;
  focusDescription: string;
  canReopen: boolean;
}

defineProps<{
  open: boolean;
  isSwappedSession: boolean;
  isOffPlanMode: boolean;
  weekGroups: readonly SessionSwitcherWeekGroup[];
  completedSessions: readonly SessionSwitcherCompletedRow[];
}>();

const emit = defineEmits<{
  (e: "update:open", value: boolean): void;
  (e: "selectSession", sessionId: string): void;
  (e: "selectOffPlan"): void;
  (e: "resetToDefault"): void;
  (e: "reopenSession", sessionId: string): void;
}>();

const isCompletedExpanded = ref(false);

const focusRingClass =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background";

function handleSelectSession(sessionId: string) {
  emit("selectSession", sessionId);
  emit("update:open", false);
}

function handleSelectOffPlan() {
  emit("selectOffPlan");
  emit("update:open", false);
}

function handleReset() {
  emit("resetToDefault");
  emit("update:open", false);
}
</script>

<template>
  <UiBottomSheet
    :open="open"
    :title="t('home.sessionPickerTitle')"
    :subtitle="t('home.sessionPickerSubtitle')"
    header-border
    @update:open="(val) => emit('update:open', val)"
  >
    <div class="px-6 py-4 flex flex-col gap-4 pb-8">
      <!-- Quick Actions: Reset to Default + Free Training -->
      <div class="flex flex-col gap-2">
        <button
          v-if="isSwappedSession || isOffPlanMode"
          type="button"
          data-testid="picker-reset-default"
          class="w-full rounded-xl border border-primary/20 bg-primary/10 px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-primary/15 active:scale-95 transition-all duration-200 cursor-pointer"
          :class="focusRingClass"
          @click="handleReset"
        >
          <span class="text-sm font-bold text-primary">{{ t("home.resetToDefault") }}</span>
          <RotateCcw class="w-4 h-4 text-primary shrink-0" />
        </button>

        <button
          type="button"
          data-testid="picker-session-off-plan"
          class="w-full rounded-xl border px-4 py-3 flex items-center justify-between gap-3 text-left transition-all duration-200 active:scale-95 cursor-pointer"
          :class="[
            focusRingClass,
            isOffPlanMode
              ? 'border-primary/20 bg-primary/10'
              : 'border-white/5 bg-white/5 hover:bg-white/10',
          ]"
          @click="handleSelectOffPlan"
        >
          <div class="min-w-0">
            <p class="text-sm font-bold text-foreground">{{ t("home.freeTraining") }}</p>
            <p class="text-xs font-medium text-muted-foreground mt-0.5">
              {{ t("home.freeTrainingSubtitle") }}
            </p>
          </div>
          <Dumbbell class="w-4 h-4 text-muted-foreground shrink-0" />
        </button>
      </div>

      <!-- Open Sessions Grouped by Week (Current Week Pinned First) -->
      <div
        v-for="weekGroup in weekGroups"
        :key="weekGroup.weekNumber"
        class="flex flex-col gap-2"
      >
        <p class="text-micro text-muted-foreground">
          {{ t("plan.weekLabel", { week: weekGroup.weekNumber }) }}
        </p>
        <button
          v-for="row in weekGroup.sessions"
          :key="row.id"
          type="button"
          :data-testid="`picker-session-${row.id}`"
          class="w-full rounded-xl border px-4 py-3 flex flex-col gap-2 text-left transition-all duration-200 active:scale-95 cursor-pointer"
          :class="[
            focusRingClass,
            row.isActive
              ? 'border-primary/20 bg-primary/10'
              : 'border-white/5 bg-white/5 hover:bg-white/10',
          ]"
          @click="handleSelectSession(row.id)"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-sm font-bold text-foreground truncate min-w-0">
              {{ row.sessionLabel }}
            </span>
            <div class="flex items-center gap-2 shrink-0">
              <UiBadge v-if="row.isUpNext" variant="info" class="uppercase tracking-wider">
                {{ t("plan.upNext") }}
              </UiBadge>
              <UiBadge
                v-if="row.recoveryHint"
                :variant="row.recoveryHint.kind === 'above_mrv' ? 'danger' : 'warning'"
              >
                {{ row.recoveryHint.label }}
              </UiBadge>
            </div>
          </div>
          <p v-if="row.focusDescription" class="text-xs font-medium text-muted-foreground truncate">
            {{ row.focusDescription }}
          </p>
        </button>
      </div>

      <!-- Collapsed Completed Sessions + Reopen (hidden when read-only pre-deload base_done) -->
      <div v-if="completedSessions.length > 0" class="flex flex-col gap-2 pt-2 border-t border-white/5">
        <button
          type="button"
          data-testid="picker-completed-toggle"
          class="w-full rounded-xl bg-white/5 border border-white/5 px-3 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground hover:bg-white/10 active:scale-95 transition-all duration-200 cursor-pointer"
          :class="focusRingClass"
          @click="isCompletedExpanded = !isCompletedExpanded"
        >
          <span>{{ t("home.completedSessionsHeading", { count: completedSessions.length }) }}</span>
          <ChevronDown
            class="w-4 h-4 transition-transform duration-200 shrink-0"
            :class="isCompletedExpanded ? 'rotate-180' : ''"
          />
        </button>

        <div v-if="isCompletedExpanded" class="flex flex-col gap-2">
          <div
            v-for="done in completedSessions"
            :key="done.id"
            class="rounded-xl bg-white/5 border border-white/5 px-4 py-2.5 flex items-center justify-between gap-3"
          >
            <div class="min-w-0">
              <p class="text-sm font-semibold text-muted-foreground truncate">
                {{ done.sessionLabel }}
              </p>
              <p class="text-xs font-medium text-muted-foreground/70">
                {{ t("plan.weekLabel", { week: done.weekNumber }) }}
              </p>
            </div>
            <UiButton
              v-if="done.canReopen"
              variant="ghost"
              size="xs"
              :data-testid="`picker-reopen-${done.id}`"
              class="shrink-0 active:scale-95"
              @click="emit('reopenSession', done.id)"
            >
              {{ t("home.reopenSession") }}
            </UiButton>
          </div>
        </div>
      </div>
    </div>
  </UiBottomSheet>
</template>
