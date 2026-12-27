<script setup lang="ts">
import { Check, CheckCircle2, ListPlus, Play, Plus, RotateCcw, SkipForward } from "@lucide/vue";
import { useWakeLock } from "@vueuse/core";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import UiButton from "@/shared/presentation/components/ui/UiButton.vue";
import UiRadialProgress from "@/shared/presentation/components/ui/UiRadialProgress.vue";
import { t } from "@/shared/presentation/i18n";

interface DeckExercise {
  exerciseName: string;
  targetSets: number;
  targetReps?: string;
  targetDurationSeconds?: number;
  targetWeight?: string;
  targetRpe?: number;
  targetDistanceMeters?: number;
}

interface DeckProgress {
  done: number;
  isCompleted: boolean;
}

const props = defineProps<{
  currentExercise?: DeckExercise | null;
  currentProgress?: DeckProgress | null;
  isResting: boolean;
  restFormattedTime: string;
  isOvertime?: boolean;
  targetRestSeconds?: number | null;
  restElapsed?: number;
  isWorkoutComplete?: boolean;
  isRestDay?: boolean;
  isOffPlan?: boolean;
  isCycleComplete?: boolean;
  lastFreeExerciseName?: string | null;
}>();

const emit = defineEmits<{
  (e: "logCurrent"): void;
  (e: "logCustom"): void;
  (e: "logLastFree"): void;
  (e: "skipRest"): void;
}>();

// --- Exercise Duration Timer Logic ---
const isDurationExercise = computed(() => {
  return props.currentExercise?.targetDurationSeconds != null;
});

const parsedDurationSeconds = computed(() => {
  return props.currentExercise?.targetDurationSeconds ?? 0;
});

const timerRemaining = ref(0);
const isTimerRunning = ref(false);
const wakeLock = useWakeLock();
let isUnmounted = false;
let timerInterval: ReturnType<typeof setInterval> | null = null;
let endTime = 0;
let lastTickRemaining = 0;

watch(isTimerRunning, (running) => {
  if (running) {
    void wakeLock
      .request("screen")
      .then(() => {
        if (!isTimerRunning.value || isUnmounted) {
          void wakeLock.release().catch(() => {});
        }
      })
      .catch(() => {
        // Silently degrade when Wake Lock is unsupported or denied (e.g. iOS Low Power Mode NotAllowedError)
      });
  } else {
    void wakeLock.release().catch(() => {});
  }
});

watch(
  parsedDurationSeconds,
  (newVal, oldVal) => {
    if (!isTimerRunning.value && (timerRemaining.value === 0 || timerRemaining.value === oldVal)) {
      timerRemaining.value = newVal;
    }
  },
  { immediate: true },
);

// Reset exercise timer when swiping to another exercise or logging a set
watch([() => props.currentExercise?.exerciseName, () => props.currentProgress?.done], resetTimer);

// Reset exercise timer when resting begins (set was logged)
watch(
  () => props.isResting,
  (resting) => {
    if (resting) resetTimer();
  },
);

const isTimerActiveOrDirty = computed(() => {
  return isTimerRunning.value || timerRemaining.value < parsedDurationSeconds.value;
});

function toggleTimer() {
  if (isTimerActiveOrDirty.value) {
    resetTimer();
  } else {
    startTimer();
  }
}

function startTimer() {
  if (timerRemaining.value <= 0) {
    timerRemaining.value = parsedDurationSeconds.value;
  }
  isTimerRunning.value = true;
  endTime = Date.now() + timerRemaining.value * 1000;
  lastTickRemaining = timerRemaining.value;

  timerInterval = setInterval(() => {
    const remaining = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
    if (remaining !== lastTickRemaining) {
      lastTickRemaining = remaining;
      timerRemaining.value = remaining;
      if (remaining <= 0) {
        pauseTimer();
      }
    }
  }, 200);
}

function pauseTimer() {
  isTimerRunning.value = false;
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function resetTimer() {
  pauseTimer();
  timerRemaining.value = parsedDurationSeconds.value;
}

const isSkippingRest = ref(false);

function handleSkipRest() {
  if (isSkippingRest.value) return;
  isSkippingRest.value = true;
  emit("skipRest");
  setTimeout(() => {
    isSkippingRest.value = false;
  }, 300);
}

onBeforeUnmount(() => {
  isUnmounted = true;
  if (timerInterval) clearInterval(timerInterval);
  void wakeLock.release().catch(() => {});
});

const timerFormatted = computed(() => {
  const m = Math.floor(timerRemaining.value / 60);
  const s = timerRemaining.value % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
});

const timerProgressPercent = computed(() => {
  if (parsedDurationSeconds.value === 0) return 0;
  return 100 - (timerRemaining.value / parsedDurationSeconds.value) * 100;
});

const currentSetNumber = computed(() => {
  return (props.currentProgress?.done ?? 0) + 1;
});

const hasRestTarget = computed(() => {
  return (props.targetRestSeconds ?? 0) > 0;
});

const restRingProgress = computed(() => {
  if (props.isOvertime) return 100;
  if (!hasRestTarget.value) return 0;
  const elapsed = props.restElapsed ?? 0;
  return Math.min(100, Math.max(0, 100 - (elapsed / (props.targetRestSeconds ?? 1)) * 100));
});

const restRingTrackClass = computed(() => {
  if (props.isOvertime) return "text-red-500/20";
  if (!hasRestTarget.value) return "text-emerald-400/30";
  return "text-white/10";
});

const restRingProgressClass = computed(() => {
  if (props.isOvertime) return "text-red-400 stroke-red-400 animate-pulse ease-linear";
  if (restRingProgress.value === 0) {
    return "text-emerald-400 stroke-emerald-400 opacity-0 ease-linear";
  }
  return "text-emerald-400 stroke-emerald-400 ease-linear";
});

const restRingDisplayTime = computed(() => {
  if (props.restFormattedTime.length > 5) {
    const match = /^(\+?)(\d+):/.exec(props.restFormattedTime);
    if (match) return `${match[1]}${match[2]}m`;
  }
  return props.restFormattedTime;
});

const isHoldComplete = computed(() => {
  return parsedDurationSeconds.value > 0 && timerRemaining.value === 0 && !isTimerRunning.value;
});

const isHoldDeckActive = computed(() => {
  return (
    !props.isResting &&
    !props.isWorkoutComplete &&
    !props.isRestDay &&
    Boolean(props.currentExercise) &&
    !props.currentProgress?.isCompleted &&
    isDurationExercise.value
  );
});

const deckContainerClasses = computed(() => {
  if (props.isResting) {
    return props.isOvertime
      ? "border-red-500/20 bg-red-500/10"
      : "border-emerald-500/20 bg-emerald-500/10";
  }
  if (props.isWorkoutComplete) {
    return "border-emerald-500/20 bg-emerald-500/10";
  }
  if (isHoldDeckActive.value) {
    if (isHoldComplete.value) return "border-emerald-500/20 bg-emerald-500/10";
    if (isTimerRunning.value) return "border-primary/20 bg-primary/10";
  }
  return "border-input/50 bg-white/5";
});

const holdEyebrowLabel = computed(() => {
  if (isHoldComplete.value) return t("home.deck.holdComplete");
  if (isTimerRunning.value) return t("home.deck.holding");
  return t("home.deck.hold");
});

const holdEyebrowClass = computed(() => {
  if (isHoldComplete.value) return "text-emerald-400";
  if (isTimerRunning.value) return "text-primary";
  return "text-muted-foreground";
});

const holdRingProgressClass = computed(() => {
  if (isHoldComplete.value) return "text-emerald-400 stroke-emerald-400 ease-linear";
  if (isTimerRunning.value) return "text-primary stroke-primary ease-linear";
  return "text-primary stroke-primary opacity-0 ease-linear";
});

const emptyDeckLabel = computed(() => {
  if (props.isOffPlan) return t("home.freeTraining");
  if (props.isCycleComplete) return t("home.deck.cycleComplete");
  return props.isRestDay ? t("home.restDayTitle") : t("home.deck.noActiveWorkout");
});
</script>

<template>
  <div class="shrink-0 border-t border-white/5 bg-background/95 backdrop-blur-xl px-4 py-3 z-20 transition-all duration-200">
    <div class="w-full max-w-2xl mx-auto flex flex-col gap-3">
      <!-- Main Container (Visually matched to CoachTab Input Container) -->
      <div
        data-testid="deck-main-container"
        class="flex items-center justify-between gap-3 w-full min-h-[52px] rounded-xl border pl-4 pr-1.5 py-1.5 shadow-sm backdrop-blur-md transition-all duration-200"
        :class="deckContainerClasses"
      >
        
        <!-- State A: Resting (Fixed Left Title + Right Timer & Action Cluster) -->
        <template v-if="isResting">
          <div class="flex flex-col gap-0.5 min-w-0">
            <span
              data-testid="deck-mode-eyebrow"
              class="text-micro leading-tight"
              :class="isOvertime ? 'text-red-400' : 'text-emerald-400'"
            >
              {{ isOvertime ? t("home.deck.restOvertime") : t("home.deck.rest") }}
            </span>
            <span class="text-sm font-bold text-foreground truncate min-w-0 leading-tight">
              {{ isWorkoutComplete ? t("home.deck.workoutComplete") : (currentExercise?.exerciseName ?? t("home.deck.restTimer")) }}
            </span>
          </div>

          <!-- Right Cluster: Radial Ring + Skip Icon Button + Primary Action -->
          <div class="flex items-center gap-2 shrink-0">
            <UiRadialProgress
              data-testid="deck-rest-ring"
              :size="40"
              :stroke-width="2.5"
              :progress="restRingProgress"
              :track-class="restRingTrackClass"
              :progress-class="restRingProgressClass"
            >
              <span
                class="text-micro font-black tabular-nums tracking-tight normal-case"
                :class="isOvertime ? 'text-red-400' : 'text-emerald-400'"
              >
                {{ restRingDisplayTime }}
              </span>
            </UiRadialProgress>

            <UiButton
              v-if="!isWorkoutComplete"
              variant="secondary"
              size="icon"
              data-testid="deck-skip-rest"
              :aria-label="t('home.deck.skipRest')"
              @click="handleSkipRest"
            >
              <SkipForward class="w-4 h-4" />
            </UiButton>

            <UiButton
              type="button"
              data-testid="deck-primary-action"
              size="icon"
              variant="default"
              class="h-10 w-10 rounded-full active:scale-95 transition-all shadow-sm shrink-0"
              :aria-label="isWorkoutComplete ? t('home.deck.finishRest') : t('home.deck.logSetN', { number: currentSetNumber })"
              @click="isWorkoutComplete ? handleSkipRest() : emit('logCurrent')"
            >
              <SkipForward v-if="isWorkoutComplete" class="w-5 h-5" />
              <Plus v-else class="w-5 h-5" />
            </UiButton>
          </div>
        </template>

        <!-- State D: Whole Workout Complete -->
        <template v-else-if="isWorkoutComplete">
          <div class="flex items-center gap-3 min-w-0">
            <CheckCircle2
              data-testid="deck-workout-complete-icon"
              class="w-5 h-5 text-emerald-400 shrink-0"
            />
            <div class="flex flex-col gap-0.5 min-w-0">
              <span
                data-testid="deck-mode-eyebrow"
                class="text-micro leading-tight text-emerald-400"
              >
                {{ t("home.deck.allSetsLogged") }}
              </span>
              <span class="text-sm font-bold text-foreground truncate min-w-0 leading-tight">
                {{ t("home.deck.workoutComplete") }}
              </span>
            </div>
          </div>

          <UiButton
            type="button"
            data-testid="deck-log-exercise"
            size="icon"
            variant="secondary"
            class="shrink-0"
            :aria-label="t('home.logExercise')"
            @click="emit('logCustom')"
          >
            <Plus class="w-5 h-5" />
          </UiButton>
        </template>

        <!-- State F1: Off-Plan with logged free exercise (1-tap next set + distinct New Exercise action) -->
        <template v-else-if="isOffPlan && !currentExercise && lastFreeExerciseName">
          <div class="flex flex-col min-w-0">
            <span
              data-testid="deck-mode-eyebrow"
              class="text-micro leading-tight text-primary"
            >
              {{ t("home.deck.freeTrainingEyebrow") }}
            </span>
            <span class="text-sm font-bold text-foreground truncate min-w-0 leading-tight">
              {{ lastFreeExerciseName }}
            </span>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <UiButton
              type="button"
              data-testid="deck-new-exercise"
              size="icon"
              variant="secondary"
              class="active:scale-95 transition-all shrink-0"
              :aria-label="t('home.deck.newExercise')"
              @click="emit('logCustom')"
            >
              <ListPlus class="w-4 h-4" />
            </UiButton>

            <UiButton
              type="button"
              data-testid="deck-primary-action"
              size="icon"
              variant="default"
              class="h-10 w-10 rounded-full active:scale-95 transition-all shadow-sm shrink-0"
              :aria-label="t('home.addSet')"
              @click="emit('logLastFree')"
            >
              <Plus class="w-5 h-5" />
            </UiButton>
          </div>
        </template>

        <!-- State F / G: Rest Day, Empty Off-Plan, Cycle Complete, or No Active Workout -->
        <template v-else-if="isRestDay || !currentExercise">
          <span class="text-sm font-bold text-foreground truncate min-w-0">
            {{ emptyDeckLabel }}
          </span>

          <UiButton
            type="button"
            data-testid="deck-log-exercise"
            size="icon"
            variant="default"
            class="h-10 w-10 rounded-full active:scale-95 transition-all shadow-sm shrink-0"
            :aria-label="t('home.logExercise')"
            @click="emit('logCustom')"
          >
            <Plus class="w-5 h-5" />
          </UiButton>
        </template>

        <!-- State E: Single Exercise Completed (when other exercises remain in workout) -->
        <template v-else-if="currentProgress?.isCompleted">
          <div class="flex flex-col gap-0.5 min-w-0">
            <span
              data-testid="deck-mode-eyebrow"
              class="text-micro leading-tight text-muted-foreground"
            >
              {{ t("home.deck.logExtra") }}
            </span>
            <span class="text-sm font-bold text-foreground truncate min-w-0 leading-tight">
              {{ currentExercise.exerciseName }}
            </span>
          </div>

          <UiButton
            type="button"
            data-testid="deck-primary-action"
            size="icon"
            variant="default"
            class="h-10 w-10 rounded-full active:scale-95 transition-all shadow-sm shrink-0"
            :aria-label="t('home.deck.addExtraSet')"
            @click="emit('logCurrent')"
          >
            <Plus class="w-5 h-5" />
          </UiButton>
        </template>

        <!-- State B: Timed Exercise (Fixed Left Title + Right Timer & Action Cluster) -->
        <template v-else-if="isDurationExercise">
          <div class="flex flex-col gap-0.5 min-w-0">
            <span
              data-testid="deck-mode-eyebrow"
              class="text-micro leading-tight"
              :class="holdEyebrowClass"
            >
              {{ holdEyebrowLabel }}
            </span>
            <span class="text-sm font-bold text-foreground truncate min-w-0 leading-tight">
              {{ currentExercise.exerciseName }}
            </span>
          </div>

          <!-- Right Cluster: Filling Radial Ring + Play/Reset + Primary Action -->
          <div class="flex items-center gap-2 shrink-0">
            <UiRadialProgress
              data-testid="deck-hold-ring"
              :size="40"
              :stroke-width="2.5"
              :progress="timerProgressPercent"
              track-class="text-white/10"
              :progress-class="holdRingProgressClass"
            >
              <Check v-if="isHoldComplete" data-testid="deck-hold-complete-icon" class="w-4 h-4 text-emerald-400" />
              <span
                v-else
                class="text-micro font-black tabular-nums tracking-tight"
                :class="isTimerRunning ? 'text-primary' : 'text-foreground'"
              >
                {{ timerFormatted }}
              </span>
            </UiRadialProgress>

            <UiButton
              :variant="isTimerActiveOrDirty ? 'secondary' : 'tonal'"
              size="icon"
              data-testid="deck-timer-toggle"
              :aria-label="isTimerActiveOrDirty ? t('home.deck.resetTimer') : t('home.deck.startTimer')"
              @click="toggleTimer"
            >
              <Play v-if="!isTimerActiveOrDirty" class="w-4 h-4 ml-0.5" fill="currentColor" />
              <RotateCcw v-else class="w-4 h-4" />
            </UiButton>

            <UiButton
              type="button"
              data-testid="deck-primary-action"
              size="icon"
              variant="default"
              class="h-10 w-10 rounded-full active:scale-95 transition-all shadow-sm shrink-0"
              :aria-label="t('home.deck.logSetN', { number: currentSetNumber })"
              @click="emit('logCurrent')"
            >
              <Plus class="w-5 h-5" />
            </UiButton>
          </div>
        </template>

        <!-- State C: Standard Reps/Weight Lift -->
        <template v-else>
          <div class="flex flex-col gap-0.5 min-w-0">
            <span
              data-testid="deck-mode-eyebrow"
              class="text-micro leading-tight text-muted-foreground"
            >
              {{ t("home.deck.log") }}
            </span>
            <span class="text-sm font-bold text-foreground truncate min-w-0 leading-tight">
              {{ currentExercise.exerciseName }}
            </span>
          </div>

          <UiButton
            type="button"
            data-testid="deck-primary-action"
            size="icon"
            variant="default"
            class="h-10 w-10 rounded-full active:scale-95 transition-all shadow-sm shrink-0"
            :aria-label="t('home.deck.logSetN', { number: currentSetNumber })"
            @click="emit('logCurrent')"
          >
            <Plus class="w-5 h-5" />
          </UiButton>
        </template>

      </div>

    </div>
  </div>
</template>
