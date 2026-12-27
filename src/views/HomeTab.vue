<script setup lang="ts">
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Coffee,
  Dumbbell,
  Hourglass,
  Plus,
  RotateCcw,
  Sparkles,
  Timer,
  X,
} from "@lucide/vue";
import { useDebounceFn, useThrottleFn } from "@vueuse/core";
import { computed, nextTick, onActivated, onMounted, onUnmounted, ref, watch } from "vue";
import {
  type DisplayExercise,
  type DisplayWorkoutGroup,
  SessionSwitcherSheet,
  WorkoutExerciseCard,
} from "@/modules/aiCoach/presentation";
import { DeloadEndSheet } from "@/modules/deload/presentation";
import { exerciseNameKey } from "@/modules/sharedKernel/presentation";
import EmptyState from "@/shared/presentation/components/EmptyState.vue";
import TrainInteractionDeck from "@/shared/presentation/components/TrainInteractionDeck.vue";
import UiBadge from "@/shared/presentation/components/ui/UiBadge.vue";
import UiButton from "@/shared/presentation/components/ui/UiButton.vue";
import UiCard from "@/shared/presentation/components/ui/UiCard.vue";
import UiTelemetryLoader from "@/shared/presentation/components/ui/UiTelemetryLoader.vue";
import { t } from "@/shared/presentation/i18n";
import { formatMediumDate } from "@/shared/presentation/i18n/formatters";
import { scrollContainerToChildElement } from "@/shared/presentation/lib/scrollContainer";
import { useHomeWorkoutViewModel } from "@/views/composables/useHomeWorkoutViewModel";

const {
  router,
  editLog,
  chatStore,
  hasActivePlan,
  isRestDay,
  isWorkoutComplete,
  isOffPlanMode,
  isSwappedSession,
  isCycleCompleteView,
  daysSinceLastLog,
  activeSessionLabel,
  sessionPickerWeeks,
  completedPickerSessions,
  showColdReturnReentry,
  otherTodaysLogs,
  showForgottenSwapHint,
  freeTrainingGroups,
  lastLoggedFreeExercise,
  selectSessionForToday,
  selectOffPlanForToday,
  resetSessionToDefault,
  overrideRestDayLocally,
  reopenCompletedSession,
  dismissColdReturnReentry,
  restartCycleFromHome,
  generateNewPlanFromHome,
  handleAddFreeSet,
  handleDeckLogLastFree,
  allWorkoutGroups,
  currentSessionElapsedText,
  getExerciseProgress,
  getExerciseProgression,
  isHighlighted,
  getLastSessionSummary,
  getTodaysLogsForExercise,
  handleLogArbitrary,
  skipRest,
  visibleGroupIndex,
  activeExerciseForDeck,
  activeExerciseProgress,
  selectedSupersetExerciseName,
  selectSupersetExercise,
  handleDeckLogCurrent,
  openGoogleSearch,
  restTimerStore,
  isDeloadActive,
  deloadDaysRemaining,
  deloadProgressPercent,
  deloadEndsAt,
  deloadCurrentDay,
  isDeloadReadyToComplete,
  canCompleteDeloadEarly,
  deloadRecommendationKind,
  accumulatedWeeks,
  thresholdWeeks,
  showPostDeloadTransition,
  isCoachLocked,
  isOnline,
  startDeloadFromHome,
  snoozeDeloadFromHome,
  dismissDeloadPrompt,
  completeDeloadEarly,
  cancelDeload,
  buildNewMesocycleWithCoach,
  dismissPostDeloadTransition,
} = useHomeWorkoutViewModel();

const isEndDeloadSheetOpen = ref(false);
const isSessionPickerOpen = ref(false);
const isOtherSetsExpanded = ref(false);

const showInlineHeaderStatusBadge = computed(
  () => !restTimerStore.isResting && !currentSessionElapsedText.value,
);

function formatCompactSet(log: {
  weight?: number;
  reps?: number;
  duration?: number;
  distance?: number;
  rpe?: number;
}): string {
  const parts: string[] = [];
  if (log.weight != null) parts.push(`${log.weight}${t("common.kg")}`);
  if (log.reps != null) parts.push(`× ${log.reps}`);
  else if (log.duration != null) parts.push(`${log.duration} ${t("common.min")}`);
  else if (log.distance != null) parts.push(`${log.distance} ${t("common.m")}`);
  if (log.rpe != null) parts.push(`@${log.rpe}`);
  return parts.join(" ");
}

const galleryRef = ref<HTMLElement | null>(null);
const mainScrollRef = ref<HTMLElement | null>(null);
const stickyHeaderRef = ref<HTMLElement | null>(null);
const isProgrammaticScrolling = ref(false);
let programmaticScrollTimeout: ReturnType<typeof setTimeout> | null = null;

function findExerciseCardElement(exerciseName: string): HTMLElement | null {
  const activeSlide = galleryRef.value?.children[visibleGroupIndex.value] as
    | HTMLElement
    | undefined;
  const container = activeSlide ?? mainScrollRef.value;
  if (!container) return null;
  const cards = container.querySelectorAll<HTMLElement>("[data-exercise-name]");
  for (const card of cards) {
    if (card.dataset.exerciseName === exerciseName) {
      return card;
    }
  }
  return null;
}

function computeHeaderOffset(headerEl: HTMLElement | null): number {
  const height = headerEl?.offsetHeight ?? 0;
  return height > 0 ? height + 8 : 0;
}

function scrollToExercise(exerciseName: string, smooth = true) {
  const cardEl = findExerciseCardElement(exerciseName);
  const mainEl = mainScrollRef.value;
  if (!cardEl || !mainEl) return;
  scrollContainerToChildElement(mainEl, cardEl, {
    topOffsetPx: computeHeaderOffset(stickyHeaderRef.value),
    behavior: smooth ? "smooth" : "auto",
    fallbackBlock: "nearest",
  });
}

function handleCardClick(isSuperset: boolean, exerciseName: string) {
  if (!isSuperset) return;
  if (activeExerciseForDeck.value?.exerciseName === exerciseName) return;
  selectSupersetExercise(exerciseName);
}

function isGroupCompleted(group: DisplayWorkoutGroup) {
  return group.exercises.every(
    (ex: DisplayExercise) => getExerciseProgress(ex.exerciseName, ex.targetSets).isCompleted,
  );
}

const activeGroupIndex = computed(() => {
  if (!allWorkoutGroups.value || allWorkoutGroups.value.length === 0) return 0;
  const idx = allWorkoutGroups.value.findIndex((g) => !isGroupCompleted(g));
  return idx === -1 ? allWorkoutGroups.value.length - 1 : idx;
});

const visibleGroup = computed(() => {
  return allWorkoutGroups.value?.[visibleGroupIndex.value] ?? null;
});

const canGoPrevGroup = computed(() => visibleGroupIndex.value > 0);
const canGoNextGroup = computed(() => {
  const total = allWorkoutGroups.value?.length ?? 0;
  return visibleGroupIndex.value < total - 1;
});

function supersetLetter(index: number): string {
  return String.fromCharCode(65 + index);
}

function isActiveSupersetExercise(exerciseName: string): boolean {
  const activeName = activeExerciseForDeck.value?.exerciseName;
  if (!activeName) return false;
  return exerciseNameKey(activeName) === exerciseNameKey(exerciseName);
}

function resetProgrammaticScroll() {
  if (programmaticScrollTimeout) {
    clearTimeout(programmaticScrollTimeout);
    programmaticScrollTimeout = null;
  }
  isProgrammaticScrolling.value = false;
}

function scrollContainerToChild(container: HTMLElement, idx: number, smooth: boolean) {
  const child = container.children?.[idx] as HTMLElement | undefined;
  if (!child) return;

  if (smooth) {
    isProgrammaticScrolling.value = true;
    if (programmaticScrollTimeout) clearTimeout(programmaticScrollTimeout);
    programmaticScrollTimeout = setTimeout(resetProgrammaticScroll, 500);
  }

  if (typeof container.scrollTo === "function") {
    container.scrollTo({ left: child.offsetLeft, behavior: smooth ? "smooth" : "instant" });
  } else {
    try {
      container.scrollLeft = child.offsetLeft;
    } catch {
      // Fallback for jsdom/test environments
    }
  }
}

function scrollToGroup(idx: number, smooth = true) {
  if (!allWorkoutGroups.value || idx < 0 || idx >= allWorkoutGroups.value.length) return;
  visibleGroupIndex.value = idx;

  nextTick().then(() => {
    if (galleryRef.value) {
      scrollContainerToChild(galleryRef.value, idx, smooth);
    }
  });
}

function syncVisibleGroupFromScroll() {
  if (isProgrammaticScrolling.value) return;
  const container = galleryRef.value;
  const children = container?.children;
  if (!container || !children?.length) return;
  if (children.length <= 1) {
    visibleGroupIndex.value = 0;
    return;
  }

  const diff = (children[1] as HTMLElement).offsetLeft - (children[0] as HTMLElement).offsetLeft;
  const stepWidth = diff > 0 ? diff : container.clientWidth;
  if (stepWidth <= 0) return;

  const closestIdx = Math.max(
    0,
    Math.min(children.length - 1, Math.round(container.scrollLeft / stepWidth)),
  );
  if (visibleGroupIndex.value !== closestIdx) {
    visibleGroupIndex.value = closestIdx;
  }
}

const handleGalleryScrollThrottled = useThrottleFn(syncVisibleGroupFromScroll, 50);
const handleGalleryScrollDebounced = useDebounceFn(() => {
  resetProgrammaticScroll();
  syncVisibleGroupFromScroll();
}, 100);

function handleGalleryScroll() {
  handleGalleryScrollThrottled();
  handleGalleryScrollDebounced();
}

function handleGalleryScrollEnd() {
  resetProgrammaticScroll();
  syncVisibleGroupFromScroll();
}

// Auto-scroll when active group changes
watch(
  activeGroupIndex,
  (newIdx) => {
    scrollToGroup(newIdx, true);
  },
  { flush: "post" },
);

// When workout groups finish loading asynchronously or the active session swaps
watch(
  [() => allWorkoutGroups.value?.length, activeSessionLabel],
  ([length], [, prevLabel]) => {
    if (!length) return;
    const targetIdx =
      prevLabel !== activeSessionLabel.value ? visibleGroupIndex.value : activeGroupIndex.value;
    scrollToGroup(targetIdx, false);
  },
  { flush: "post" },
);

// Auto-scroll to selected superset exercise
watch(
  () => selectedSupersetExerciseName?.value,
  (name) => {
    if (name) {
      scrollToExercise(name, true);
    }
  },
  { flush: "post" },
);

onMounted(() => {
  if (allWorkoutGroups.value?.length) {
    scrollToGroup(activeGroupIndex.value, false);
  }
});

onUnmounted(resetProgrammaticScroll);

// Restore scroll position to the visible group when returning to this view via keep-alive
onActivated(() => {
  if (allWorkoutGroups.value?.length) {
    scrollToGroup(visibleGroupIndex.value, false);
  }
});
</script>

<template>
  <div class="h-full bg-background flex flex-col relative overflow-hidden">
    <main
      ref="mainScrollRef"
      class="flex-1 w-full overflow-y-auto overscroll-y-contain no-scrollbar flex flex-col"
    >
      <UiTelemetryLoader
        v-if="chatStore.isLoading && !allWorkoutGroups?.length"
        :text="t('home.loading')"
      />

      <!-- TODAY'S WORKOUT SECTION -->
      <section v-else class="w-full max-w-2xl mx-auto px-4 pb-6 flex flex-col gap-5">
        <!-- Active Deload Banner / Ready-to-Complete Confirmation (outside stickyHeaderRef) -->
        <div
          v-if="isDeloadActive && isDeloadReadyToComplete"
          data-testid="home-deload-ready-banner"
          class="mt-2 rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 flex flex-col gap-2"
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
              data-testid="home-complete-deload-btn"
              class="active:scale-95"
              @click="completeDeloadEarly"
            >
              {{ t("deload.completeButton") }}
            </UiButton>
            <UiButton
              variant="ghost"
              size="xs"
              data-testid="home-discard-deload-btn"
              class="text-muted-foreground active:scale-95"
              @click="isEndDeloadSheetOpen = true"
            >
              {{ t("deload.discardDeload") }}
            </UiButton>
          </div>
          <p class="text-xs font-medium text-muted-foreground">
            {{ isOffPlanMode ? t("home.freeTrainingDeloadNote") : t("deload.overlayNote") }}
          </p>
        </div>

        <div
          v-else-if="isDeloadActive"
          data-testid="home-deload-banner"
          class="mt-2 rounded-xl border border-orange-500/20 bg-orange-500/10 p-3 flex flex-col gap-2"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0">
              <p class="text-micro text-orange-400 font-bold uppercase tracking-wider">
                {{ t("deload.activeTitle") }}
              </p>
              <p class="text-xs font-medium text-foreground/80 truncate mt-0.5">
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
              data-testid="home-end-deload-btn"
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
            {{ isOffPlanMode ? t("home.freeTrainingDeloadNote") : t("deload.overlayNote") }}
          </p>
        </div>

        <!-- Cold-Return Re-Entry Card (>= 14 days away mid-cycle, dismissible, suppresses deload recs) -->
        <div
          v-else-if="showColdReturnReentry"
          data-testid="home-cold-return-banner"
          class="mt-2 rounded-xl border border-primary/20 bg-primary/10 p-3 flex flex-col gap-3"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="text-micro text-primary font-bold uppercase tracking-wider">
                {{ t("home.coldReturnTitle", { days: daysSinceLastLog ?? 14 }) }}
              </p>
              <p class="text-xs font-medium text-foreground/80 mt-0.5">
                {{ t("home.coldReturnDesc") }}
              </p>
            </div>
            <button
              type="button"
              :aria-label="t('common.close')"
              class="rounded-full p-2.5 bg-white/5 hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95 text-muted-foreground shrink-0"
              @click="dismissColdReturnReentry"
            >
              <X class="w-3.5 h-3.5" />
            </button>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <UiButton
              variant="default"
              size="xs"
              data-testid="home-cold-return-continue-btn"
              class="active:scale-95"
              @click="dismissColdReturnReentry"
            >
              {{ t("home.continueHere") }}
            </UiButton>
            <UiButton
              variant="secondary"
              size="xs"
              data-testid="home-cold-return-restart-btn"
              class="active:scale-95"
              @click="restartCycleFromHome"
            >
              {{ t("home.restartWeek1") }}
            </UiButton>
          </div>
        </div>

        <!-- Dismissible Deload Recommendation Card (Reactive Fatigue or Proactive Check-In) -->
        <div
          v-else-if="deloadRecommendationKind"
          data-testid="home-deload-recommendation"
          class="mt-2 rounded-xl border p-3 flex flex-col gap-3"
          :class="
            deloadRecommendationKind === 'reactive'
              ? 'border-orange-500/20 bg-orange-500/10'
              : 'border-primary/20 bg-primary/10'
          "
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p
                class="text-micro font-bold uppercase tracking-wider"
                :class="deloadRecommendationKind === 'reactive' ? 'text-orange-400' : 'text-primary'"
              >
                {{
                  deloadRecommendationKind === "reactive"
                    ? t("deload.reactiveAlertTitle")
                    : t("deload.proactiveCheckInTitle", { weeks: accumulatedWeeks })
                }}
              </p>
              <p class="text-xs font-medium text-foreground/80 mt-0.5">
                {{
                  deloadRecommendationKind === "reactive"
                    ? t("deload.reactiveAlertDesc")
                    : t("deload.proactiveCheckInDesc", {
                        weeks: accumulatedWeeks,
                        threshold: thresholdWeeks,
                      })
                }}
              </p>
            </div>
            <button
              type="button"
              :aria-label="t('common.close')"
              class="rounded-full p-2.5 bg-white/5 hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95 text-muted-foreground shrink-0"
              @click="dismissDeloadPrompt"
            >
              <X class="w-3.5 h-3.5" />
            </button>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <UiButton
              variant="default"
              size="xs"
              data-testid="home-start-deload-btn"
              class="active:scale-95"
              @click="startDeloadFromHome"
            >
              {{ t("deload.startDeload") }}
            </UiButton>
            <UiButton
              v-if="deloadRecommendationKind === 'proactive'"
              variant="secondary"
              size="xs"
              data-testid="home-snooze-deload-btn"
              class="active:scale-95"
              @click="snoozeDeloadFromHome"
            >
              {{ t("deload.snoozeCheckIn") }}
            </UiButton>
          </div>
        </div>

        <!-- Post-Deload Transition Card (7-day Re-Entry) -->
        <div
          v-else-if="showPostDeloadTransition"
          data-testid="home-post-deload-transition"
          class="mt-2 rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 flex flex-col gap-3"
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
              data-testid="home-build-mesocycle-btn"
              class="active:scale-95"
              @click="buildNewMesocycleWithCoach"
            >
              {{ t("deload.buildNewMesocycle") }}
            </UiButton>
          </div>
        </div>

        <!-- Hoisted Session-Switcher Header for non-gallery plan-backed states (Rest Day, Off-Plan, Cycle Complete) -->
        <div
          v-if="hasActivePlan && !allWorkoutGroups?.length"
          class="pt-3 flex items-center justify-between gap-3"
        >
          <button
            type="button"
            data-testid="home-session-switcher-trigger"
            :aria-label="t('home.switchSessionAria')"
            class="flex items-center gap-2 min-w-0 flex-1 text-left rounded-lg py-1 -mx-1 px-1 hover:bg-white/5 active:scale-95 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background cursor-pointer"
            @click="isSessionPickerOpen = true"
          >
            <span class="text-sm font-bold text-foreground truncate">{{ activeSessionLabel }}</span>
            <ChevronDown class="w-4 h-4 text-muted-foreground shrink-0" />
            <UiBadge
              v-if="isDeloadActive && showInlineHeaderStatusBadge"
              variant="warning"
              data-testid="home-workout-deload-badge"
              class="shrink-0"
            >
              {{ t("deload.badge") }}
            </UiBadge>
            <UiBadge
              v-else-if="isSwappedSession && showInlineHeaderStatusBadge"
              variant="info"
              class="shrink-0 uppercase tracking-wider"
            >
              {{ t("home.swappedBadge") }}
            </UiBadge>
          </button>
          <div v-if="restTimerStore.isResting || currentSessionElapsedText" class="flex items-center gap-2 shrink-0">
            <template v-if="restTimerStore.isResting">
              <Hourglass
                class="w-3.5 h-3.5"
                :class="restTimerStore.isOvertime ? 'text-red-400 animate-pulse' : 'text-emerald-400'"
              />
              <span
                class="text-sm font-bold tabular-nums"
                :class="restTimerStore.isOvertime ? 'text-red-400' : 'text-emerald-400'"
              >
                {{ restTimerStore.formattedTime }}
              </span>
            </template>
            <UiBadge v-if="currentSessionElapsedText" variant="surface" class="uppercase tracking-wider">
              <Timer class="w-3 h-3 mr-1.5 opacity-70" />
              {{ currentSessionElapsedText }}
            </UiBadge>
          </div>
        </div>

        <div v-if="allWorkoutGroups?.length" class="flex flex-col w-full">
          <!-- Sticky Heading & Stepper Bar (Hoisted Session Switcher replaces Row 1) -->
          <div
            ref="stickyHeaderRef"
            class="sticky top-0 z-20 bg-background/95 backdrop-blur-md pt-3 pb-1 -mx-4 px-4 mb-2"
          >
            <div class="mb-2 flex items-center justify-between gap-3">
              <button
                v-if="hasActivePlan"
                type="button"
                data-testid="home-session-switcher-trigger"
                :aria-label="t('home.switchSessionAria')"
                class="flex items-center gap-2 min-w-0 flex-1 text-left rounded-lg py-0.5 -mx-1 px-1 hover:bg-white/5 active:scale-95 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background cursor-pointer"
                @click="isSessionPickerOpen = true"
              >
                <span class="text-sm font-bold text-foreground truncate">{{ activeSessionLabel }}</span>
                <ChevronDown class="w-4 h-4 text-muted-foreground shrink-0" />
                <UiBadge
                  v-if="isDeloadActive && showInlineHeaderStatusBadge"
                  variant="warning"
                  data-testid="home-workout-deload-badge"
                  class="shrink-0"
                >
                  {{ t("deload.badge") }}
                </UiBadge>
                <UiBadge
                  v-else-if="isSwappedSession && showInlineHeaderStatusBadge"
                  variant="info"
                  class="shrink-0 uppercase tracking-wider"
                >
                  {{ t("home.swappedBadge") }}
                </UiBadge>
              </button>
              <div v-else class="flex items-center gap-2 min-w-0 flex-1">
                <h3 class="text-sm font-bold text-foreground truncate">{{ t("home.todaysWorkout") }}</h3>
                <UiBadge
                  v-if="isDeloadActive && showInlineHeaderStatusBadge"
                  variant="warning"
                  data-testid="home-workout-deload-badge"
                  class="shrink-0"
                >
                  {{ t("deload.badge") }}
                </UiBadge>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <template v-if="restTimerStore.isResting">
                  <Hourglass
                    class="w-3.5 h-3.5"
                    :class="restTimerStore.isOvertime ? 'text-red-400 animate-pulse' : 'text-emerald-400'"
                  />
                  <span
                    class="text-sm font-bold tabular-nums"
                    :class="restTimerStore.isOvertime ? 'text-red-400' : 'text-emerald-400'"
                  >
                    {{ restTimerStore.formattedTime }}
                  </span>
                </template>
                <UiBadge v-if="currentSessionElapsedText" variant="surface" class="uppercase tracking-wider">
                  <Timer class="w-3 h-3 mr-1.5 opacity-70" />
                  {{ currentSessionElapsedText }}
                </UiBadge>
              </div>
            </div>

            <!-- Segmented Stepper Bar -->
            <div
              data-testid="workout-stepper"
              class="flex items-center gap-2 w-full px-1 -my-2"
            >
              <button
                v-for="(group, gIdx) in allWorkoutGroups"
                :key="group.id"
                type="button"
                @click="scrollToGroup(gIdx, true)"
                :aria-label="group.isSuperset ? t('home.supersetAria', { index: gIdx + 1 }) : group.exercises[0]?.exerciseName"
                :aria-current="gIdx === visibleGroupIndex ? 'step' : undefined"
                class="flex-1 flex flex-col justify-center gap-1 h-full min-h-[44px] rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95 transition-all group cursor-pointer"
              >
                <div
                  v-for="ex in group.exercises"
                  :key="ex.exerciseName"
                  class="h-1.5 w-full rounded-full transition-all duration-300"
                  :class="[
                    getExerciseProgress(ex.exerciseName, ex.targetSets).isCompleted
                      ? (gIdx === visibleGroupIndex ? 'bg-emerald-500 ring-2 ring-emerald-500/30' : 'bg-emerald-500/80')
                      : (gIdx === visibleGroupIndex
                          ? 'bg-primary ring-2 ring-primary/30'
                          : 'bg-white/10 group-hover:bg-white/20')
                  ]"
                />
              </button>
            </div>

            <!-- Workout Navigation & Superset Switcher -->
            <div
              data-testid="workout-nav-row"
              class="mt-2 pb-1 flex items-center justify-between gap-2"
            >
              <button
                type="button"
                data-testid="workout-nav-prev"
                :disabled="!canGoPrevGroup"
                :aria-label="t('home.previousExercise')"
                @click="scrollToGroup(visibleGroupIndex - 1, true)"
                class="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/5 border border-white/5 text-muted-foreground hover:bg-white/10 hover:text-foreground active:scale-95 transition-all duration-200 disabled:opacity-50 disabled:pointer-events-none disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background cursor-pointer shrink-0"
              >
                <ChevronLeft class="w-4 h-4" />
              </button>

              <div
                v-if="visibleGroup?.isSuperset"
                data-testid="superset-switcher"
                class="flex items-center gap-2 min-w-0"
              >
                <span class="text-micro text-muted-foreground shrink-0">
                  {{ t("coach.card.superset") }}
                </span>
                <div
                  role="group"
                  :aria-label="t('coach.card.superset')"
                  class="inline-flex items-center rounded-lg bg-white/5 p-0.5 border border-white/5 shrink-0"
                >
                  <button
                    v-for="(ex, exIdx) in visibleGroup.exercises"
                    :key="ex.exerciseName"
                    type="button"
                    data-testid="superset-pill"
                    :aria-pressed="isActiveSupersetExercise(ex.exerciseName)"
                    :aria-label="`${t('coach.card.superset')} ${supersetLetter(exIdx)}: ${ex.exerciseName}`"
                    @click="selectSupersetExercise(ex.exerciseName)"
                    class="cursor-pointer rounded-lg px-2.5 py-0.5 text-xs font-bold tabular-nums transition-all duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                    :class="
                      isActiveSupersetExercise(ex.exerciseName)
                        ? 'bg-primary/10 text-primary border border-primary/20'
                        : 'text-muted-foreground border border-transparent hover:bg-white/5 hover:text-foreground'
                    "
                  >
                    {{ supersetLetter(exIdx) }}
                  </button>
                </div>
              </div>
              <span
                v-else
                data-testid="workout-group-counter"
                class="text-xs font-bold tabular-nums text-muted-foreground"
              >
                {{ visibleGroupIndex + 1 }} / {{ allWorkoutGroups.length }}
              </span>

              <button
                type="button"
                data-testid="workout-nav-next"
                :disabled="!canGoNextGroup"
                :aria-label="t('home.nextExercise')"
                @click="scrollToGroup(visibleGroupIndex + 1, true)"
                class="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/5 border border-white/5 text-muted-foreground hover:bg-white/10 hover:text-foreground active:scale-95 transition-all duration-200 disabled:opacity-50 disabled:pointer-events-none disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background cursor-pointer shrink-0"
              >
                <ChevronRight class="w-4 h-4" />
              </button>
            </div>
          </div>

          <!-- Above-the-fold Forgotten-Swap Hint (0 active sets, >=2 off-session sets) -->
          <button
            v-if="showForgottenSwapHint"
            type="button"
            data-testid="home-forgotten-swap-hint"
            class="mb-3 w-full rounded-xl border border-primary/20 bg-primary/10 px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-primary/15 active:scale-95 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background cursor-pointer"
            @click="isSessionPickerOpen = true"
          >
            <span class="text-xs font-semibold text-foreground truncate">
              {{ t("home.forgottenSwapHint") }}
            </span>
            <span class="inline-flex items-center gap-2 text-xs font-bold text-primary shrink-0">
              {{ t("home.forgottenSwapAction") }}
              <ArrowRight class="w-3.5 h-3.5" />
            </span>
          </button>

          <!-- Swipe Gallery -->
          <div 
            ref="galleryRef"
            @scroll="handleGalleryScroll"
            @scrollend="handleGalleryScrollEnd"
            class="relative flex overflow-x-auto snap-x snap-mandatory no-scrollbar pb-4 gap-4 scroll-smooth"
          >
            <div
              v-for="(group, gIndex) in allWorkoutGroups"
              :key="group.id"
              class="w-full shrink-0 snap-center flex flex-col gap-4"
            >
              <WorkoutExerciseCard
                v-for="(exercise, exIndex) in group.exercises"
                :key="exercise.exerciseName"
                :data-exercise-name="exercise.exerciseName"
                :exercise="exercise"
                :is-highlighted="isHighlighted(gIndex, exIndex)"
                :superset-label="group.isSuperset ? supersetLetter(exIndex) : undefined"
                :last-session-summary="getLastSessionSummary(exercise.exerciseName)"
                :progression-data="getExerciseProgression(exercise.exerciseName)"
                :logged-sets="getTodaysLogsForExercise(exercise.exerciseName)"
                :heading-level="group.isSuperset ? 'h4' : 'h3'"
                :class="group.isSuperset && !isHighlighted(gIndex, exIndex) ? 'cursor-pointer hover:border-white/10 transition-colors' : ''"
                @click="handleCardClick(group.isSuperset, exercise.exerciseName)"
                @editLog="editLog"
                @search="openGoogleSearch"
              />
            </div>
          </div>

          <!-- Collapsed Other Sets Today (Off-session log edit/delete visibility) -->
          <div v-if="otherTodaysLogs.length > 0" class="mt-2">
            <button
              type="button"
              data-testid="home-other-sets-toggle"
              class="w-full rounded-xl bg-white/5 border border-white/5 px-3 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground hover:bg-white/10 active:scale-95 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background cursor-pointer"
              @click="isOtherSetsExpanded = !isOtherSetsExpanded"
            >
              <span>{{ t("home.otherSetsToday", { count: otherTodaysLogs.length }) }}</span>
              <ChevronDown
                class="w-4 h-4 transition-transform duration-200 shrink-0"
                :class="isOtherSetsExpanded ? 'rotate-180' : ''"
              />
            </button>
            <div v-if="isOtherSetsExpanded" class="mt-2 flex flex-col gap-2">
              <button
                v-for="log in otherTodaysLogs"
                :key="log.id"
                type="button"
                class="w-full rounded-xl bg-white/5 border border-white/5 px-3 py-2 flex items-center justify-between gap-3 text-left hover:bg-white/10 active:scale-95 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background cursor-pointer"
                @click="editLog(log)"
              >
                <span class="text-sm font-semibold text-foreground truncate">{{ log.exerciseName }}</span>
                <div class="flex items-center gap-2 shrink-0">
                  <span class="text-xs font-medium text-muted-foreground tabular-nums">
                    {{ formatCompactSet(log) }}
                  </span>
                  <ChevronRight class="w-3.5 h-3.5 text-muted-foreground" />
                </div>
              </button>
            </div>
          </div>
        </div>

        <!-- Off-Plan / Free Training Mode (when no Coach ad-hoc gallery workout is active) -->
        <div v-else-if="isOffPlanMode" data-testid="home-off-plan-view" class="flex flex-col gap-4">
          <template v-if="freeTrainingGroups.length > 0">
            <UiCard
              v-for="group in freeTrainingGroups"
              :key="group.key"
              class="p-4 flex flex-col gap-3"
            >
              <div class="flex items-center justify-between gap-3">
                <h4 class="text-sm font-bold text-foreground truncate min-w-0">
                  {{ group.exerciseName }}
                </h4>
                <UiButton
                  variant="secondary"
                  size="xs"
                  data-testid="home-free-add-set-btn"
                  class="shrink-0 active:scale-95"
                  @click="handleAddFreeSet(group.exerciseName)"
                >
                  <Plus class="w-3.5 h-3.5 mr-1" />
                  {{ t("home.addSet") }}
                </UiButton>
              </div>
              <div class="flex flex-col divide-y divide-white/5">
                <button
                  v-for="(log, idx) in group.logs"
                  :key="log.id"
                  type="button"
                  class="py-2 flex items-center justify-between gap-2 text-left hover:bg-white/5 rounded-lg px-2 -mx-2 active:scale-95 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background cursor-pointer"
                  @click="editLog(log)"
                >
                  <span class="text-xs font-semibold text-muted-foreground tabular-nums">
                    #{{ idx + 1 }}
                  </span>
                  <div class="flex items-center gap-2">
                    <span class="text-sm font-semibold text-foreground tabular-nums">
                      {{ formatCompactSet(log) }}
                    </span>
                    <ChevronRight class="w-3.5 h-3.5 text-muted-foreground" />
                  </div>
                </button>
              </div>
            </UiCard>

            <UiButton
              variant="ghost"
              size="sm"
              data-testid="home-back-to-plan-btn"
              class="self-start text-muted-foreground active:scale-95"
              @click="resetSessionToDefault"
            >
              <RotateCcw class="w-3.5 h-3.5 mr-1.5" />
              {{ t("home.backToPlan") }}
            </UiButton>
          </template>

          <EmptyState
            v-else
            :icon="Dumbbell"
            :title="t('home.freeTrainingEmptyTitle')"
            :description="t('home.freeTrainingEmptyDesc')"
            class="opacity-100 mt-2"
          >
            <div class="flex flex-wrap items-center justify-center gap-2">
              <UiButton variant="default" size="sm" class="text-xs active:scale-95" @click="handleLogArbitrary">
                {{ t("home.logExercise") }}
              </UiButton>
              <UiButton
                variant="outline"
                size="sm"
                data-testid="home-back-to-plan-btn"
                class="text-xs active:scale-95"
                @click="resetSessionToDefault"
              >
                {{ t("home.backToPlan") }}
              </UiButton>
            </div>
          </EmptyState>
        </div>

        <!-- Cycle Complete state (explicit offline restart + optional online regeneration) -->
        <EmptyState
          v-else-if="isCycleCompleteView"
          :icon="CheckCircle2"
          :title="t('home.cycleCompleteTitle')"
          :description="t('home.cycleCompleteDesc')"
          class="opacity-100 mt-4"
        >
          <div class="flex flex-wrap items-center justify-center gap-2">
            <UiButton
              variant="default"
              size="sm"
              data-testid="home-cycle-restart-btn"
              class="text-xs active:scale-95"
              @click="restartCycleFromHome"
            >
              {{ t("home.restartCycle") }}
            </UiButton>
            <UiButton
              v-if="!isCoachLocked && isOnline"
              variant="outline"
              size="sm"
              data-testid="home-cycle-generate-btn"
              class="text-xs active:scale-95"
              @click="generateNewPlanFromHome"
            >
              {{ t("plan.generateNewPlan") }}
            </UiButton>
          </div>
        </EmptyState>
        
        <!-- Rest day state (0ms local override) -->
        <EmptyState 
          v-else-if="isRestDay"
          :icon="Coffee"
          :title="t('home.restDayTitle')"
          :description="isDeloadActive ? t('deload.restDayDesc') : t('home.restDayDesc')"
          class="opacity-100 mt-4"
        >
          <div class="flex items-center gap-2">
            <UiButton
              variant="default"
              size="sm"
              data-testid="home-rest-train-anyway-btn"
              class="text-xs active:scale-95"
              @click="overrideRestDayLocally"
            >
              {{ t("home.trainAnyway") }}
            </UiButton>
            <UiButton variant="outline" size="sm" class="text-xs active:scale-95" @click="handleLogArbitrary">
              {{ t("home.logExercise") }}
            </UiButton>
          </div>
        </EmptyState>
        
        <!-- No plan at all -->
        <EmptyState 
          v-else
          :icon="Sparkles"
          :title="t('home.noWorkoutTitle')"
          :description="t('home.noWorkoutDesc')"
          class="opacity-100 mt-4"
        >
          <div class="flex items-center gap-2 mt-4">
            <UiButton variant="outline" size="sm" @click="router.push({ name: 'plan' })">
              {{ t("home.viewPlan") }}
            </UiButton>
            <UiButton variant="default" size="sm" class="text-xs" @click="handleLogArbitrary">
              {{ t("home.logExercise") }}
            </UiButton>
          </div>
        </EmptyState>
      </section>
    </main>

    <!-- Bottom Docked Actions & Interaction Deck -->
    <TrainInteractionDeck
      :current-exercise="activeExerciseForDeck"
      :current-progress="activeExerciseProgress"
      :is-resting="restTimerStore.isResting"
      :rest-formatted-time="restTimerStore.formattedTime"
      :target-rest-seconds="restTimerStore.targetRestSeconds"
      :rest-elapsed="restTimerStore.restElapsed"
      :is-overtime="restTimerStore.isOvertime"
      :is-workout-complete="isWorkoutComplete"
      :is-rest-day="isRestDay"
      :is-off-plan="isOffPlanMode"
      :is-cycle-complete="isCycleCompleteView"
      :last-free-exercise-name="lastLoggedFreeExercise"
      @log-current="handleDeckLogCurrent"
      @log-custom="handleLogArbitrary"
      @log-last-free="handleDeckLogLastFree"
      @skip-rest="skipRest"
    />

    <!-- Session Switcher Bottom Sheet -->
    <SessionSwitcherSheet
      v-model:open="isSessionPickerOpen"
      :is-swapped-session="isSwappedSession"
      :is-off-plan-mode="isOffPlanMode"
      :week-groups="sessionPickerWeeks"
      :completed-sessions="completedPickerSessions"
      @select-session="selectSessionForToday"
      @select-off-plan="selectOffPlanForToday"
      @reset-to-default="resetSessionToDefault"
      @reopen-session="reopenCompletedSession"
    />

    <DeloadEndSheet
      v-model:open="isEndDeloadSheetOpen"
      :can-complete-early="canCompleteDeloadEarly"
      @complete-early="completeDeloadEarly"
      @cancel-deload="cancelDeload"
    />
  </div>
</template>
