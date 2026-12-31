<script setup lang="ts">
import {
  ArrowRight,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  RotateCcw,
  RotateCw,
  X,
} from "@lucide/vue";
import {
  computed,
  nextTick,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue";
import { usePlanTabViewModel, WorkoutExerciseList } from "@/modules/aiCoach/presentation";
import { PastDueGraceBanner, UpgradeCard } from "@/modules/billing/presentation";
import { DeloadEndSheet } from "@/modules/deload/presentation";
import EmptyState from "@/shared/presentation/components/EmptyState.vue";
import UiBadge from "@/shared/presentation/components/ui/UiBadge.vue";
import UiButton from "@/shared/presentation/components/ui/UiButton.vue";
import UiCard from "@/shared/presentation/components/ui/UiCard.vue";
import UiTelemetryLoader from "@/shared/presentation/components/ui/UiTelemetryLoader.vue";
import UiToggleGroup from "@/shared/presentation/components/ui/UiToggleGroup.vue";
import UiToggleGroupItem from "@/shared/presentation/components/ui/UiToggleGroupItem.vue";
import { t } from "@/shared/presentation/i18n";
import { formatMediumDate } from "@/shared/presentation/i18n/formatters";
import {
  applyScrollTop,
  scrollContainerToChildElement,
} from "@/shared/presentation/lib/scrollContainer";

const {
  isLoading,
  isRegenerating,
  activePlan,
  activeSessionIndex,
  isSwappedSession,
  isOffPlanMode,
  isReadOnlyBasePreview,
  displayedSessions,
  sessionEstimatedMinutesById,
  weeklyVolumeSummary,
  trainSessionToday,
  markSessionDone,
  reopenSession,
  showStarterBadge,
  starterRemainingCount,
  starterLimitCount,
  isCoachLocked,
  isInPastDueGrace,
  isPollingCheckout,
  regeneratePlan,
  copyPlan,
  isDeloadActive,
  planViewMode,
  isShowingDeloadOverlay,
  deloadDaysRemaining,
  deloadEndsAt,
  deloadProgressPercent,
  deloadCurrentDay,
  isDeloadReadyToComplete,
  canCompleteDeloadEarly,
  showPostDeloadTransition,
  completeDeloadEarly,
  cancelDeload,
  buildNewMesocycle,
  dismissPostDeloadTransition,
} = usePlanTabViewModel();

function handlePlanViewModeChange(value: unknown): void {
  if (value === "deload" || value === "base") {
    planViewMode.value = value;
  }
}

const isEndDeloadSheetOpen = shallowRef(false);
const isWeeklyVolumeExpanded = shallowRef(false);

watch(
  () => activePlan.value?.createdAt,
  () => {
    isWeeklyVolumeExpanded.value = false;
  },
);

const weeklyVolumeRows = computed(() =>
  (weeklyVolumeSummary.value?.allWeeklyMuscles ?? []).map((item) => ({
    muscle: item.muscle,
    label: t(`muscles.${item.muscle}`),
    directSets: item.directSets,
    effectiveDisplay: item.effectiveSets !== item.directSets ? String(item.effectiveSets) : "—",
    dotClass:
      item.priority === "focus"
        ? "bg-primary"
        : item.priority === "maintain"
          ? "bg-orange-400"
          : "bg-transparent",
    priorityLabel:
      item.priority === "focus"
        ? t("plan.priorityFocus")
        : item.priority === "maintain"
          ? t("plan.priorityMaintain")
          : null,
    priorityLabelClass: item.priority === "focus" ? "text-primary/80" : "text-orange-400/80",
  })),
);

const isPlanLoading = computed(
  () => (isLoading.value && !activePlan.value) || isRegenerating.value,
);
const topLoaderText = computed<string | null>(() => {
  if (isPollingCheckout.value) return t("billing.checkoutSyncing");
  if (isPlanLoading.value) return t("plan.loading");
  return null;
});
const showContentContainer = computed(
  () =>
    (!isPlanLoading.value && (Boolean(activePlan.value) || !isPollingCheckout.value)) ||
    isInPastDueGrace.value ||
    (isCoachLocked.value && !isPollingCheckout.value),
);

const SCROLL_TOP_OFFSET_PX = 16;
const mainScrollRef = useTemplateRef<HTMLElement>("mainScroll");

let isViewActive = false;
let lastScrolledTargetKey: string | null = null;
let pendingScrollToken = 0;

function scrollToNextWorkout(): void {
  const mainEl = mainScrollRef.value;
  const plan = activePlan.value;
  const targetIndex = activeSessionIndex.value;
  if (!plan || isPlanLoading.value || targetIndex < 0) {
    lastScrolledTargetKey = null;
    return;
  }
  if (!mainEl) return;

  const targetKey = `${plan.createdAt}:${targetIndex}`;
  if (targetKey === lastScrolledTargetKey) {
    return;
  }

  if (targetIndex === 0) {
    if (mainEl.scrollTop > 0) {
      applyScrollTop(mainEl, 0, "auto");
    }
    lastScrolledTargetKey = targetKey;
    return;
  }

  const cardEl = mainEl.querySelector<HTMLElement>(`[data-session-index="${targetIndex}"]`);
  if (!cardEl) return;

  scrollContainerToChildElement(mainEl, cardEl, {
    topOffsetPx: SCROLL_TOP_OFFSET_PX,
    behavior: "auto",
    fallbackBlock: "start",
  });
  lastScrolledTargetKey = targetKey;
}

function scheduleScrollToNextWorkout(): void {
  const token = ++pendingScrollToken;
  void nextTick().then(() => {
    if (token !== pendingScrollToken || !isViewActive) return;
    scrollToNextWorkout();
  });
}

function handleTabEntry(): void {
  isViewActive = true;
  lastScrolledTargetKey = null;
  scheduleScrollToNextWorkout();
}

function handleTabExit(): void {
  isViewActive = false;
  pendingScrollToken++;
}

onMounted(handleTabEntry);
onActivated(handleTabEntry);
onDeactivated(handleTabExit);
onUnmounted(handleTabExit);

watch(
  () =>
    [
      isPlanLoading.value,
      activePlan.value?.createdAt,
      activeSessionIndex.value,
      displayedSessions.value.length,
    ] as const,
  ([loading]) => {
    if (loading) {
      lastScrolledTargetKey = null;
      return;
    }
    if (!isViewActive) return;
    scrollToNextWorkout();
  },
  { flush: "post" },
);
</script>

<template>
  <div class="h-full bg-background flex flex-col relative overflow-hidden">
    <main
      ref="mainScroll"
      class="flex-1 w-full overflow-y-auto overscroll-y-contain no-scrollbar flex flex-col"
    >
      <UiTelemetryLoader v-if="topLoaderText" :text="topLoaderText" />

      <div
        v-if="showContentContainer"
        class="w-full max-w-2xl mx-auto px-4 pb-28 flex flex-col gap-5"
        :class="topLoaderText ? 'pt-0' : 'pt-4'"
      >
        <PastDueGraceBanner v-if="isInPastDueGrace" />

        <div v-if="showStarterBadge && !topLoaderText" class="flex justify-end">
          <UiBadge variant="info" class="uppercase tracking-wider tabular-nums">
            {{ t("billing.starterRemaining", { remaining: starterRemainingCount, limit: starterLimitCount }) }}
          </UiBadge>
        </div>

        <UpgradeCard v-if="isCoachLocked && !isPollingCheckout" />

        <template v-if="!isPlanLoading && activePlan">
          <div class="flex flex-col gap-4">
            <!-- Active Deload Banner / Ready-to-Complete Confirmation -->
            <div
              v-if="isDeloadActive && isDeloadReadyToComplete"
              data-testid="plan-deload-ready-banner"
              class="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 flex flex-col gap-2"
            >
              <div class="min-w-0">
                <p class="text-micro text-emerald-400 font-bold uppercase tracking-wider">
                  {{ t("deload.readyToCompleteTitle", { day: deloadCurrentDay }) }}
                </p>
                <p class="text-xs font-medium text-foreground/80 mt-0.5">
                  {{ t("deload.readyToCompleteDesc") }}
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <UiButton
                  variant="default"
                  size="xs"
                  data-testid="plan-complete-deload-btn"
                  class="active:scale-95"
                  @click="completeDeloadEarly"
                >
                  {{ t("deload.completeButton") }}
                </UiButton>
                <UiButton
                  variant="ghost"
                  size="xs"
                  data-testid="plan-discard-deload-btn"
                  class="text-muted-foreground active:scale-95"
                  @click="isEndDeloadSheetOpen = true"
                >
                  {{ t("deload.discardDeload") }}
                </UiButton>
              </div>
              <p class="text-xs font-medium text-muted-foreground">
                {{ isShowingDeloadOverlay ? t("deload.overlayNote") : t("deload.basePlanHint") }}
              </p>
            </div>

            <div
              v-else-if="isDeloadActive"
              data-testid="plan-deload-banner"
              class="rounded-xl border border-orange-500/20 bg-orange-500/10 p-3 flex flex-col gap-2"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <p class="text-micro text-orange-400 font-bold uppercase tracking-wider">
                    {{ t("deload.activeTitle") }}
                  </p>
                  <p class="text-xs font-medium text-foreground/80 mt-0.5">
                    {{
                      t("deload.daysRemaining", {
                        days: deloadDaysRemaining,
                        date: deloadEndsAt
                          ? formatMediumDate(new Date(deloadEndsAt))
                          : t("common.notAvailable"),
                      })
                    }}
                  </p>
                </div>
                <UiButton
                  variant="ghost"
                  size="xs"
                  data-testid="plan-end-deload-btn"
                  class="shrink-0 text-orange-400 border border-orange-500/20 hover:bg-white/10 active:scale-95"
                  @click="isEndDeloadSheetOpen = true"
                >
                  {{ t("deload.endButton") }}
                </UiButton>
              </div>
              <div class="h-1.5 rounded-full bg-orange-900/30 overflow-hidden">
                <div
                  class="h-full rounded-full bg-orange-400/80 transition-all duration-300"
                  :style="{ width: `${deloadProgressPercent}%` }"
                ></div>
              </div>
              <p class="text-xs font-medium text-muted-foreground">
                {{ isShowingDeloadOverlay ? t("deload.overlayNote") : t("deload.basePlanHint") }}
              </p>
            </div>

            <UiToggleGroup
              v-if="isDeloadActive"
              type="single"
              data-testid="plan-view-mode-toggle"
              class="grid grid-cols-2 gap-2 w-full"
              :model-value="planViewMode"
              @update:model-value="handlePlanViewModeChange"
            >
              <UiToggleGroupItem
                value="deload"
                size="sm"
                data-testid="plan-view-mode-deload"
                class="h-9 justify-center px-3 text-sm font-semibold"
              >
                {{ t("deload.viewModeDeload") }}
              </UiToggleGroupItem>
              <UiToggleGroupItem
                value="base"
                size="sm"
                data-testid="plan-view-mode-base"
                class="h-9 justify-center px-3 text-sm font-semibold"
              >
                {{ t("deload.viewModeBase") }}
              </UiToggleGroupItem>
            </UiToggleGroup>

            <!-- Post-Deload Transition Card -->
            <div
              v-if="!isDeloadActive && showPostDeloadTransition"
              data-testid="plan-post-deload-transition"
              class="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 flex flex-col gap-3"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <p class="text-micro text-emerald-400 font-bold uppercase tracking-wider">
                    {{ t("deload.transitionTitle") }}
                  </p>
                  <p class="text-xs font-medium text-foreground/80 mt-0.5">
                    {{ t("deload.transitionDesc") }}
                  </p>
                </div>
                <button
                  type="button"
                  :aria-label="t('common.close')"
                  class="rounded-full p-2.5 bg-white/5 hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95 text-muted-foreground shrink-0"
                  @click="dismissPostDeloadTransition"
                >
                  <X class="w-3.5 h-3.5" />
                </button>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <UiButton
                  variant="secondary"
                  size="xs"
                  data-testid="plan-build-mesocycle-btn"
                  :disabled="isLoading || isRegenerating || isCoachLocked"
                  class="active:scale-95"
                  @click="buildNewMesocycle"
                >
                  {{ t("deload.buildNewMesocycle") }}
                </UiButton>
              </div>
            </div>

            <div class="flex items-center justify-between gap-4">
              <div class="flex items-center gap-2">
                <h3 class="text-sm font-bold text-foreground">{{ t("plan.currentCycle") }}</h3>
                <UiBadge variant="surface">{{ t("plan.cycleWeeks", { count: activePlan.cycleWeeks }, activePlan.cycleWeeks) }}</UiBadge>
              </div>
              <UiButton
                variant="secondary"
                size="xs"
                class="shrink-0"
                :disabled="isLoading || isRegenerating || isCoachLocked"
                @click="regeneratePlan"
              >
                <RotateCw class="w-3.5 h-3.5 mr-1.5" :class="{ 'animate-spin': isRegenerating }" />
                {{ t("plan.newPlan") }}
              </UiButton>
            </div>

            <!-- Quiet Default-Collapsed Weekly Planned Volume Disclosure -->
            <div
              v-if="weeklyVolumeSummary && weeklyVolumeRows.length > 0"
              data-testid="plan-weekly-volume-disclosure"
              class="rounded-xl bg-white/5 border border-white/5 overflow-hidden"
            >
              <button
                type="button"
                data-testid="plan-weekly-volume-toggle"
                :aria-expanded="isWeeklyVolumeExpanded"
                aria-controls="plan-weekly-volume-panel"
                class="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-white/5 transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95"
                @click="isWeeklyVolumeExpanded = !isWeeklyVolumeExpanded"
              >
                <span class="text-xs font-semibold text-foreground/90">
                  {{ t("plan.weeklyVolumeTitle") }}
                </span>
                <div class="flex items-center gap-2 shrink-0 tabular-nums">
                  <span class="text-xs font-medium text-muted-foreground">
                    {{
                      t("plan.weeklyVolumeSets", {
                        sets: weeklyVolumeSummary.totalWeeklyDirectSets,
                      })
                    }}
                  </span>
                  <ChevronDown
                    class="w-4 h-4 text-muted-foreground shrink-0 transition-transform duration-200"
                    :class="isWeeklyVolumeExpanded ? 'rotate-180 text-primary' : ''"
                  />
                </div>
              </button>

              <div
                v-if="isWeeklyVolumeExpanded"
                id="plan-weekly-volume-panel"
                data-testid="plan-weekly-volume-details"
                class="px-3.5 py-2.5 border-t border-white/5"
              >
                <div class="grid grid-cols-[1fr_3.5rem_3rem] gap-2 pb-1.5 border-b border-white/5 text-micro text-muted-foreground">
                  <span>{{ t("plan.volumeColMuscle") }}</span>
                  <span class="text-right">{{ t("plan.volumeColDirect") }}</span>
                  <span class="text-right">{{ t("plan.volumeColEffective") }}</span>
                </div>
                <div class="divide-y divide-white/5 text-xs tabular-nums">
                  <div
                    v-for="row in weeklyVolumeRows"
                    :key="row.muscle"
                    class="grid grid-cols-[1fr_3.5rem_3rem] gap-2 py-1.5 items-center"
                  >
                    <div class="flex items-center gap-2 min-w-0">
                      <span
                        aria-hidden="true"
                        class="w-1.5 h-1.5 rounded-full shrink-0"
                        :class="row.dotClass"
                      />
                      <span class="font-medium text-foreground/90 truncate">
                        {{ row.label }}
                      </span>
                      <span
                        v-if="row.priorityLabel"
                        class="text-micro shrink-0"
                        :class="row.priorityLabelClass"
                      >
                        {{ row.priorityLabel }}
                      </span>
                    </div>
                    <span
                      class="text-right"
                      :class="
                        row.directSets > 0
                          ? 'font-bold text-foreground/95'
                          : 'font-medium text-muted-foreground'
                      "
                    >
                      {{ row.directSets }}
                    </span>
                    <span class="text-right font-medium text-muted-foreground">
                      {{ row.effectiveDisplay }}
                    </span>
                  </div>
                </div>
              </div>
            </div>
            
            <div class="flex flex-col gap-4 w-full">
              <UiCard
                v-for="({ session, displayState, canMutate }, sIdx) in displayedSessions"
                :key="session.id"
                :data-session-index="sIdx"
                data-testid="plan-session-card"
                class="p-0 transition-all overflow-hidden"
                :class="[
                  displayState === 'up_next' &&
                    (isShowingDeloadOverlay
                      ? 'border-orange-500/30 ring-1 ring-orange-500/20'
                      : 'border-primary/30 ring-1 ring-primary/20'),
                  (displayState === 'deload_done' || displayState === 'base_done') &&
                    'opacity-60 grayscale-[0.3]',
                ]"
              >
                <div class="p-4">
                  <div class="flex items-start justify-between gap-3 mb-1">
                    <div class="min-w-0">
                      <h4 class="text-base font-bold tracking-tight text-foreground leading-snug">
                        {{ session.sessionLabel }}
                      </h4>
                      <p class="text-xs font-medium text-muted-foreground mt-0.5 tabular-nums">
                        <span>{{ t("plan.weekLabel", { week: session.weekNumber }) }}</span>
                        <span
                          v-if="sessionEstimatedMinutesById?.[session.id]"
                          data-testid="plan-session-duration-badge"
                        >
                          · {{ t("plan.estDuration", { minutes: sessionEstimatedMinutesById[session.id] }) }}
                        </span>
                      </p>
                    </div>

                    <div class="flex items-center gap-2 shrink-0">
                      <UiBadge
                        v-if="displayState === 'deload_done'"
                        variant="warning"
                        data-testid="plan-session-deload-done-badge"
                      >
                        <CheckCircle2 class="w-3 h-3 mr-1" /> {{ t("deload.sessionDone") }}
                      </UiBadge>
                      <UiBadge
                        v-else-if="displayState === 'base_done'"
                        variant="success"
                      >
                        <CheckCircle2 class="w-3 h-3 mr-1" /> {{ t("plan.done") }}
                      </UiBadge>
                      <template v-else-if="displayState === 'up_next'">
                        <UiBadge
                          v-if="isShowingDeloadOverlay"
                          variant="warning"
                          data-testid="plan-session-deload-badge"
                        >
                          {{ t("deload.badge") }}
                        </UiBadge>
                        <UiBadge variant="info">
                          {{
                            isSwappedSession && !isOffPlanMode && !isReadOnlyBasePreview
                              ? t("plan.todayActive")
                              : t("plan.upNext")
                          }}
                        </UiBadge>
                      </template>
                      <UiBadge
                        v-else-if="displayState === 'deload_upcoming'"
                        variant="warning"
                        data-testid="plan-session-deload-badge"
                      >
                        {{ t("deload.badge") }}
                      </UiBadge>
                    </div>
                  </div>
                  <p v-if="session.focusDescription" class="text-xs font-medium text-muted-foreground mt-0.5 mb-3 pb-3 border-b border-white/5">
                    {{ session.focusDescription }}
                  </p>
                  
                  <!-- Exercise List matching CoachTab layout -->
                  <WorkoutExerciseList :exercises="session.exercises" />
                </div>

                <!-- Card Footer Actions (delegated to domain ProjectedPlanSession.canMutate) -->
                <div
                  v-if="canMutate"
                  class="px-4 py-2.5 border-t border-white/5 flex items-center justify-between gap-2"
                >
                  <template
                    v-if="displayState === 'base_done' || displayState === 'deload_done'"
                  >
                    <span />
                    <UiButton
                      variant="ghost"
                      size="xs"
                      :data-testid="`plan-reopen-${session.id}`"
                      class="text-muted-foreground active:scale-95"
                      @click="reopenSession(session.id)"
                    >
                      <RotateCcw class="w-3.5 h-3.5 mr-1" />
                      {{ t("plan.reopen") }}
                    </UiButton>
                  </template>
                  <template v-else>
                    <UiButton
                      v-if="displayState !== 'up_next' || isOffPlanMode"
                      variant="secondary"
                      size="xs"
                      :data-testid="`plan-train-today-${session.id}`"
                      class="active:scale-95"
                      @click="trainSessionToday(session.id)"
                    >
                      {{ t("plan.trainToday") }}
                      <ArrowRight class="w-3.5 h-3.5 ml-1" />
                    </UiButton>
                    <span v-else />
                    <UiButton
                      variant="ghost"
                      size="xs"
                      :data-testid="`plan-mark-done-${session.id}`"
                      class="text-muted-foreground active:scale-95"
                      @click="markSessionDone(session.id)"
                    >
                      <Check class="w-3.5 h-3.5 mr-1" />
                      {{ t("plan.markDone") }}
                    </UiButton>
                  </template>
                </div>
              </UiCard>
            </div>

            <div class="flex gap-2 mt-2">
              <UiButton
                variant="ghost"
                size="sm"
                class="text-muted-foreground flex-1 border border-border/40 border-dashed hover:bg-muted/30"
                @click="copyPlan"
              >
                <Copy class="w-3.5 h-3.5 mr-2 opacity-70" />
                {{ t("plan.copyPlan") }}
              </UiButton>
            </div>

            <p class="text-xs font-medium text-muted-foreground/70 text-center leading-snug px-2">
              {{ t("plan.disclaimer") }}
            </p>
          </div>
        </template>
        
        <template v-else-if="!isPlanLoading && !isPollingCheckout">
          <EmptyState
            :icon="CalendarIcon"
            :title="t('plan.emptyTitle')"
            :description="t('plan.emptyDesc')"
          >
            <UiButton 
              @click="regeneratePlan"
              class="w-full max-w-xs mt-4 rounded-xl font-semibold shadow-sm"
              :disabled="isLoading || isCoachLocked"
            >
              <RotateCw class="w-4 h-4 mr-2" :class="{ 'animate-spin': isLoading }" />
              {{ t("plan.generateNewPlan") }}
            </UiButton>
          </EmptyState>
        </template>
      </div>
    </main>

    <DeloadEndSheet
      v-model:open="isEndDeloadSheetOpen"
      :can-complete-early="canCompleteDeloadEarly"
      @complete-early="completeDeloadEarly"
      @cancel-deload="cancelDeload"
    />
  </div>
</template>

<style scoped>
.no-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
}
</style>
