<script setup lang="ts">
import {
  ArrowRight,
  BarChart2,
  CalendarDays,
  CheckCircle2,
  Hourglass,
  Timer,
  TrendingDown,
  TrendingUp,
} from "@lucide/vue";
import { useScroll, useSwipe } from "@vueuse/core";
import { computed, onMounted, ref, watch } from "vue";
import {
  classifyStaticLandmark,
  type MuscleGroup,
  type MuscleGroupInsight,
  RECOVERY_HOURS,
  VOLUME_LANDMARKS,
  type VolumeLandmark,
  type VolumeLandmarks,
} from "@/modules/trainingInsights/presentation";
import { t } from "@/shared/presentation/i18n";
import UiBadge from "./ui/UiBadge.vue";
import UiBottomSheet from "./ui/UiBottomSheet.vue";
import UiSegmentedControl from "./ui/UiSegmentedControl.vue";

const props = defineProps<{
  muscleGroups: Partial<Record<MuscleGroup, MuscleGroupInsight>>;
  resolvedLandmarks?: Partial<Record<MuscleGroup, VolumeLandmarks>>;
}>();

const BASE = import.meta.env.BASE_URL.endsWith("/")
  ? import.meta.env.BASE_URL.slice(0, -1)
  : import.meta.env.BASE_URL;
const MUSCLE_MAP_IMAGE_SRC = `${BASE}/assets/muscle/muscle-map-anime.png`;

interface LandmarkStyle {
  dot: string;
  dotPing: string;
  line: string;
  badge: "info" | "success" | "warning" | "danger" | "outline" | "surface";
  barFill: string;
  barText: string;
}

const DEFAULT_LANDMARK_STYLE: LandmarkStyle = {
  dot: "bg-white/30 border-white/50",
  dotPing: "bg-white/30",
  line: "rgba(255,255,255,0.25)",
  badge: "surface",
  barFill: "bg-white/40",
  barText: "text-muted-foreground",
};

const LANDMARK_STYLES: Record<VolumeLandmark, LandmarkStyle> = {
  detraining: {
    dot: "bg-zinc-500 border-zinc-300",
    dotPing: "bg-zinc-500",
    line: "rgba(255,255,255,0.45)",
    badge: "surface",
    barFill: "bg-white/40",
    barText: "text-muted-foreground",
  },
  below_MEV: {
    dot: "bg-zinc-300 border-white/70",
    dotPing: "bg-zinc-300",
    line: "rgba(255,255,255,0.75)",
    badge: "outline",
    barFill: "bg-white/55",
    barText: "text-foreground",
  },
  at_MEV: {
    dot: "bg-emerald-500 border-emerald-300",
    dotPing: "bg-emerald-500",
    line: "#10b981",
    badge: "success",
    barFill: "bg-emerald-500",
    barText: "text-emerald-400",
  },
  at_MAV: {
    dot: "bg-primary border-primary/80",
    dotPing: "bg-primary",
    line: "var(--color-primary)",
    badge: "info",
    barFill: "bg-primary",
    barText: "text-primary",
  },
  approaching_MRV: {
    dot: "bg-orange-500 border-orange-300",
    dotPing: "bg-orange-500",
    line: "#f97316",
    badge: "warning",
    barFill: "bg-orange-500",
    barText: "text-orange-400",
  },
  above_MRV: {
    dot: "bg-red-500 border-red-300 animate-pulse",
    dotPing: "bg-red-500",
    line: "#ef4444",
    badge: "danger",
    barFill: "bg-red-500",
    barText: "text-red-400",
  },
};

function getLandmarkStyle(landmark?: VolumeLandmark): LandmarkStyle {
  return landmark ? LANDMARK_STYLES[landmark] : DEFAULT_LANDMARK_STYLE;
}

function formatRecoveryElapsed(hours: number): string {
  const roundedHours = Math.round(hours);
  if (roundedHours >= 48) {
    return t("relativeTime.daysAgo", { count: Math.round(hours / 24) });
  }
  return t("muscles.hoursElapsed", { hours: roundedHours });
}

function getLandmarkLabel(landmark?: VolumeLandmark): string {
  return t(`muscles.landmarks.${landmark ?? "detraining"}`);
}

interface MuscleNode {
  dot: { x: number; y: number };
  anchorY: number;
}

// X coordinates mapped mathematically for 200% width cropped halves
// Zig-Zag Left/Right balancing

const MUSCLE_MAP_FRONT: Partial<Record<MuscleGroup, MuscleNode>> = {
  "Front Delts": { dot: { x: 33, y: 24 }, anchorY: 10 }, // Left
  "Side Delts": { dot: { x: 75, y: 25 }, anchorY: 20 }, // Right
  Chest: { dot: { x: 41, y: 28 }, anchorY: 35 }, // Left
  Biceps: { dot: { x: 72, y: 34 }, anchorY: 45 }, // Right
  Abs: { dot: { x: 45, y: 40 }, anchorY: 60 }, // Left
  Quads: { dot: { x: 62, y: 62 }, anchorY: 70 }, // Right
};

const MUSCLE_MAP_BACK: Partial<Record<MuscleGroup, MuscleNode>> = {
  "Upper Back": { dot: { x: 41, y: 24 }, anchorY: 10 }, // Left
  Lats: { dot: { x: 62, y: 34 }, anchorY: 20 }, // Right
  Triceps: { dot: { x: 26, y: 35 }, anchorY: 35 }, // Left
  Glutes: { dot: { x: 60, y: 48 }, anchorY: 45 }, // Right
  Hamstrings: { dot: { x: 39, y: 63 }, anchorY: 60 }, // Left
  Calves: { dot: { x: 64, y: 76 }, anchorY: 70 }, // Right
};

const views = computed(() => {
  const front = Object.entries(MUSCLE_MAP_FRONT).map(([group, node]) => ({
    name: group as MuscleGroup,
    node,
    status: props.muscleGroups[group as MuscleGroup],
  }));
  const back = Object.entries(MUSCLE_MAP_BACK).map(([group, node]) => ({
    name: group as MuscleGroup,
    node,
    status: props.muscleGroups[group as MuscleGroup],
  }));

  return [
    {
      id: "front-view",
      alignImage: "left-0",
      offsetStyle: "translateX(-1.5%)",
      muscles: front,
    },
    {
      id: "back-view",
      alignImage: "right-0",
      offsetStyle: "translateX(1.5%)",
      muscles: back,
    },
  ];
});

const currentViewIndex = ref(0);
const viewOptions = computed(() => [
  { id: 0, label: t("muscles.front") },
  { id: 1, label: t("muscles.back") },
]);

const currentView = computed(() => views.value[currentViewIndex.value] ?? views.value[0]);
const isMapImageLoaded = ref(false);

const isDetailOpen = computed({
  get: () => selectedMuscle.value !== null,
  set: (val) => {
    if (!val) selectedMuscle.value = null;
  },
});

function getAnchorStyle(node: MuscleNode) {
  const isRight = node.dot.x >= 50;
  if (isRight) {
    return {
      right: "0%",
      top: `${node.anchorY}%`,
      textAlign: "right" as const,
      flexDirection: "column" as const,
      alignItems: "flex-end" as const,
    };
  } else {
    return {
      left: "0%",
      top: `${node.anchorY}%`,
      textAlign: "left" as const,
      flexDirection: "column" as const,
      alignItems: "flex-start" as const,
    };
  }
}

// ─── Interactivity ───────────────────────────────────────────────────────────

const selectedMuscle = ref<MuscleGroup | null>(null);

function toggleMuscle(name: MuscleGroup) {
  selectedMuscle.value = selectedMuscle.value === name ? null : name;
}

// VOLUME_LANDMARKS and RECOVERY_HOURS imported from trainingInsights domain (single source of truth)

const selectedDetail = computed(() => {
  if (!selectedMuscle.value) return null;
  const name = selectedMuscle.value;
  const status = props.muscleGroups[name];
  const rawTargets =
    status?.resolvedLandmarks ?? props.resolvedLandmarks?.[name] ?? VOLUME_LANDMARKS[name];
  const recoveryHours = status?.recoveryHours ?? RECOVERY_HOURS[name];
  const sets = status?.sets ?? 0;
  const isoWeekSets = status?.isoWeekSets ?? 0;
  const roundedIsoWeekSets = Math.round(isoWeekSets);
  const roundedRollingSets = Math.round(sets);
  const isTrendOverridden = status?.isTrendOverridden ?? false;

  const targets: VolumeLandmarks = {
    mv: Math.round(rawTargets.mv),
    mev: Math.round(rawTargets.mev),
    mavLow: Math.round(rawTargets.mavLow),
    mavHigh: Math.round(rawTargets.mavHigh),
    mrv: Math.round(rawTargets.mrv),
  };
  const maxDisplay = targets.mrv * 1.15;
  const staticBarLandmark = classifyStaticLandmark(roundedIsoWeekSets, targets);

  const mavLabel =
    targets.mavLow === targets.mavHigh
      ? t("muscles.mavSingle", { value: targets.mavLow })
      : t("muscles.mav", { low: targets.mavLow, high: targets.mavHigh });

  let volumeContextNote: string | null = null;
  if (roundedRollingSets !== roundedIsoWeekSets) {
    volumeContextNote = isTrendOverridden
      ? t("muscles.rollingTrendWithStrength", { sets: roundedRollingSets })
      : t("muscles.rollingTrend", { sets: roundedRollingSets });
  } else if (isTrendOverridden) {
    volumeContextNote = t("muscles.strengthTrendBasis");
  }

  return {
    name,
    landmark: status?.landmark,
    sets,
    isoWeekSets,
    roundedIsoWeekSets,
    staticBarLandmark,
    volumeContextNote,
    mavLabel,
    frequencyPerWeek: status?.frequencyPerWeek ?? 0,
    hoursSinceLastTrained: status?.hoursSinceLastTrained ?? null,
    recoveryReady: status?.recoveryReady ?? true,
    targets,
    recoveryHours,
    bar: {
      mevPct: (targets.mev / maxDisplay) * 100,
      mavLowPct: (targets.mavLow / maxDisplay) * 100,
      mavHighPct: (targets.mavHigh / maxDisplay) * 100,
      mrvPct: (targets.mrv / maxDisplay) * 100,
      currentPct: Math.min((roundedIsoWeekSets / maxDisplay) * 100, 100),
      crossedMev: roundedIsoWeekSets > 0 && roundedIsoWeekSets >= targets.mev,
      crossedMrv: roundedIsoWeekSets >= targets.mrv,
    },
  };
});

const mapContainerRef = ref<HTMLElement | null>(null);
const mainScrollRef = ref<HTMLElement | null>(null);

onMounted(() => {
  // Find the closest scrollable container (e.g. <main class="overflow-y-auto">)
  mainScrollRef.value = mapContainerRef.value?.closest(".overflow-y-auto") as HTMLElement;
});

const { y: scrollY } = useScroll(mainScrollRef);
const initialScrollY = ref(0);
const scrollOffset = ref(0);

watch(isDetailOpen, (isOpen) => {
  if (isOpen) {
    initialScrollY.value = scrollY.value;
    scrollOffset.value = 0;
  } else {
    scrollOffset.value = 0;
  }
});

watch(scrollY, (newY) => {
  if (isDetailOpen.value) {
    const delta = newY - initialScrollY.value;
    if (delta > 0) {
      // User is scrolling down the page. Move the sheet down by the same amount.
      scrollOffset.value = delta;
      if (delta > 150) {
        isDetailOpen.value = false;
      }
    } else {
      scrollOffset.value = 0;
    }
  }
});

const sheetStyle = computed(() => {
  if (scrollOffset.value > 0) {
    return {
      transform: `translateY(${scrollOffset.value}px)`,
      transition: "none",
    };
  }
  return {};
});

watch(currentViewIndex, () => {
  selectedMuscle.value = null;
});

useSwipe(mapContainerRef, {
  passive: true,
  onSwipeEnd(_e, direction) {
    if (direction === "left" || direction === "right") {
      currentViewIndex.value = currentViewIndex.value === 0 ? 1 : 0;
    }
  },
});
</script>

<template>
  <div class="flex flex-col w-full select-none overflow-visible">

    <!-- Header & Compact Front/Back Toggle -->
    <div class="flex items-start justify-between gap-3 mb-3 z-40 relative">
      <div class="min-w-0">
        <h3 class="text-sm font-bold text-foreground">{{ t("insights.muscleGroupsTitle") }}</h3>
        <p class="text-xs font-medium text-muted-foreground mt-0.5">
          {{ t("insights.muscleGroupsSubtitle") }}
        </p>
      </div>
      <div class="shrink-0">
        <UiSegmentedControl :options="viewOptions" v-model="currentViewIndex" />
      </div>
    </div>

    <div ref="mapContainerRef" class="relative w-full max-w-[400px] mx-auto aspect-[1/1.85] min-h-[480px] overflow-hidden rounded-xl touch-pan-y">
      <div class="absolute inset-0 w-full h-full">

          <!-- IMAGE LAYER (Screen blended on the stacking context root to drop the black background) -->
          <div :key="'img-'+currentView.id" class="absolute inset-0 w-full h-full animate-in fade-in zoom-in-95 duration-300 mix-blend-screen">
            <div class="absolute inset-0 overflow-hidden bg-transparent">
               <img 
                 :src="MUSCLE_MAP_IMAGE_SRC" 
                 loading="eager"
                 fetchpriority="high"
                 class="absolute inset-y-0 w-[200%] h-full max-w-none pointer-events-none opacity-[0.4] invert transition-all duration-300 ease-in-out object-fill"
                 :class="currentView.alignImage"
                 :style="{ transform: currentView.offsetStyle }"
                 @load="isMapImageLoaded = true"
                 @error="isMapImageLoaded = true"
               />
            </div>
          </div>

          <!-- OVERLAY LAYER (Normal blending to preserve text legibility) -->
          <!-- @click deselects when tapping empty space on the map -->
          <div
            :key="'overlay-'+currentView.id"
            class="absolute inset-0 w-full h-full transition-opacity duration-200"
            :class="isMapImageLoaded ? 'opacity-100' : 'opacity-0 pointer-events-none'"
            @click="selectedMuscle = null"
          >
        
        <!-- SVG Overlay for Connecting Lines -->
        <svg class="absolute inset-0 w-full h-full pointer-events-none z-0 overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" style="mask-image: linear-gradient(to right, transparent 0%, transparent 15%, black 30%, black 70%, transparent 85%, transparent 100%); -webkit-mask-image: linear-gradient(to right, transparent 0%, transparent 15%, black 30%, black 70%, transparent 85%, transparent 100%);">
           <line 
             v-for="muscle in currentView.muscles" 
             :key="'line-'+muscle.name"
             :x1="muscle.node.dot.x" 
             :y1="muscle.node.dot.y" 
             :x2="muscle.node.dot.x >= 50 ? 100 : 0" 
             :y2="muscle.node.anchorY" 
             :stroke="getLandmarkStyle(muscle.status?.landmark).line" 
             stroke-width="0.15" 
             stroke-dasharray="1.5, 2.5"
             class="opacity-60"
           />
        </svg>

        <!-- DOTS & TEXT LABELS -->
        <template v-for="muscle in currentView.muscles" :key="muscle.name">
           
           <!-- Glowing Dot — enlarged tap target (w-7 h-7 transparent wrapper) -->
           <div
             class="absolute transform -translate-x-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center cursor-pointer"
             :class="selectedMuscle === muscle.name ? 'z-50' : 'z-10'"
             :style="{ left: `${muscle.node.dot.x}%`, top: `${muscle.node.dot.y}%` }"
             @click.stop="toggleMuscle(muscle.name)"
           >
             <div
               class="w-2 sm:w-2.5 h-2 sm:h-2.5 rounded-full border transition-all duration-300"
               :class="[
                 getLandmarkStyle(muscle.status?.landmark).dot,
                 selectedMuscle === muscle.name ? 'scale-[2.2]' : ''
               ]"
             >
               <span
                 class="absolute inset-0 rounded-full animate-ping opacity-60"
                 :class="getLandmarkStyle(muscle.status?.landmark).dotPing"
               ></span>
             </div>
           </div>

           <!-- Stacked Callout HUD — tappable -->
           <div
             class="absolute flex justify-center transform -translate-y-1/2 cursor-pointer transition-opacity duration-200"
             :class="[
               selectedMuscle && selectedMuscle !== muscle.name ? 'opacity-40' : 'opacity-100',
               selectedMuscle === muscle.name ? 'z-50' : 'z-20'
             ]"
             :style="getAnchorStyle(muscle.node)"
             @click.stop="toggleMuscle(muscle.name)"
           >
              <div class="flex items-center gap-1.5 mb-1 sm:mb-1.5">
                <span
                  class="text-xs sm:text-sm font-bold uppercase tracking-widest leading-none transition-colors duration-200"
                  :class="selectedMuscle === muscle.name ? 'text-white' : 'text-foreground/90'"
                >
                  {{ t(`muscles.${muscle.name}`) }}
                </span>
                <Hourglass v-if="muscle.status && !muscle.status.recoveryReady" class="w-3 h-3 text-orange-400 drop-shadow-md" />
              </div>

              <div class="flex items-center gap-1 mt-[2px]" :style="{ color: getLandmarkStyle(muscle.status?.landmark).line }">
                <span class="text-xs sm:text-sm tabular-nums font-bold whitespace-nowrap opacity-90">
                  {{ muscle.status?.isoWeekSets != null ? muscle.status.isoWeekSets.toFixed(0) : '0' }}<span class="text-xs font-semibold opacity-60 ml-1">{{ t("common.setsPerWeek") }}</span>
                </span>
                <TrendingUp v-if="muscle.status?.volumeTrend === 'up'" class="w-3.5 h-3.5 opacity-80" />
                <TrendingDown v-else-if="muscle.status?.volumeTrend === 'down'" class="w-3.5 h-3.5 opacity-80" />
                <ArrowRight v-else-if="muscle.status?.volumeTrend === 'flat' && Math.round(muscle.status?.isoWeekSets ?? 0) > 0" class="w-3.5 h-3.5 opacity-80" />
              </div>
           </div>

          </template>

          </div>
        </div>
      </div>

      <!-- ─── Detail Overlay (BottomSheet) ──────────────── -->
      <UiBottomSheet
        v-model:open="isDetailOpen"
        :hide-overlay="true"
        :modal="false"
        :title="selectedDetail ? t(`muscles.${selectedDetail.name}`) : undefined"
        header-border
        :contentStyle="sheetStyle"
      >
        <template #header-actions>
          <UiBadge v-if="selectedDetail" :variant="getLandmarkStyle(selectedDetail.landmark).badge">
            {{ getLandmarkLabel(selectedDetail.landmark) }}
          </UiBadge>
        </template>

        <div v-if="selectedDetail" class="flex flex-col pb-safe">
          <!-- Volume Section -->
          <div class="px-6 py-5 border-b border-white/5 space-y-3">
            <div class="flex items-center justify-between mb-1">
              <div class="flex items-center gap-2 text-sm font-bold text-foreground">
                <BarChart2 class="w-4 h-4 text-muted-foreground/70" />
                <span>{{ t("muscles.volume") }}</span>
              </div>
              <span
                class="text-xs font-bold tabular-nums"
                :class="getLandmarkStyle(selectedDetail.staticBarLandmark).barText"
              >
                {{
                  t(
                    "muscles.setsThisWeek",
                    { count: selectedDetail.roundedIsoWeekSets },
                    selectedDetail.roundedIsoWeekSets,
                  )
                }}
              </span>
            </div>

            <!-- Weekly Volume Progress Bar -->
            <div class="relative h-2.5 rounded-full overflow-hidden bg-white/5 border border-white/5">
              <!-- Highlighted optimal corridor (MAV low -> high) -->
              <div
                class="absolute inset-y-0 bg-primary/15 border-x border-primary/30"
                :style="{
                  left: selectedDetail.bar.mavLowPct + '%',
                  width: Math.max(selectedDetail.bar.mavHighPct - selectedDetail.bar.mavLowPct, 1) + '%',
                }"
              ></div>

              <!-- Filled weekly sets progress -->
              <div
                v-if="selectedDetail.roundedIsoWeekSets > 0"
                data-testid="muscle-volume-fill"
                class="absolute inset-y-0 left-0 rounded-full transition-all duration-300 z-10"
                :class="getLandmarkStyle(selectedDetail.staticBarLandmark).barFill"
                :style="{ width: Math.max(selectedDetail.bar.currentPct, 3) + '%' }"
              ></div>

              <!-- Proportion tick: Min (kept above fill so threshold stays readable) -->
              <div
                class="absolute inset-y-0 w-px z-20"
                :class="selectedDetail.bar.crossedMev ? 'bg-background/70' : 'bg-white/25'"
                :style="{ left: selectedDetail.bar.mevPct + '%' }"
              ></div>

              <!-- Proportion tick: Limit (kept above fill so MRV overshoot stays readable) -->
              <div
                class="absolute inset-y-0 w-px z-20"
                :class="selectedDetail.bar.crossedMrv ? 'bg-background/80' : 'bg-red-400/60'"
                :style="{ left: selectedDetail.bar.mrvPct + '%' }"
              ></div>
            </div>

            <!-- Non-overlapping 3-column axis labels -->
            <div class="grid grid-cols-3 gap-2 text-micro tabular-nums select-none">
              <span class="text-left text-muted-foreground">
                {{ t("muscles.mev", { value: selectedDetail.targets.mev }) }}
              </span>
              <span class="text-center text-primary/80">
                {{ selectedDetail.mavLabel }}
              </span>
              <span class="text-right text-red-400/80">
                {{ t("muscles.mrv", { value: selectedDetail.targets.mrv }) }}
              </span>
            </div>

            <!-- Quiet rolling-trend / strength-trend context note -->
            <p
              v-if="selectedDetail.volumeContextNote"
              class="text-xs font-medium text-muted-foreground"
            >
              {{ selectedDetail.volumeContextNote }}
            </p>
          </div>

          <!-- Recovery Section -->
          <div class="px-6 py-5 border-b border-white/5 space-y-3">
            <div class="flex items-center justify-between mb-1">
              <div class="flex items-center gap-2 text-sm font-bold text-foreground">
                <Timer class="w-4 h-4 text-muted-foreground/70" />
                <span>{{ t("muscles.recovery") }}</span>
              </div>
              <div class="flex items-center gap-1 text-xs font-bold" :class="selectedDetail.recoveryReady ? 'text-emerald-400' : 'text-orange-400'">
                <CheckCircle2 v-if="selectedDetail.recoveryReady" class="w-3.5 h-3.5" />
                <Hourglass v-else class="w-3.5 h-3.5" />
                <span>{{ selectedDetail.recoveryReady ? t("muscles.readyToTrain") : t("muscles.stillRecovering") }}</span>
              </div>
            </div>
            <template v-if="selectedDetail.hoursSinceLastTrained !== null">
              <div class="h-2 bg-white/10 rounded-full overflow-hidden">
                <div
                  class="h-full rounded-full transition-all duration-300"
                  :class="selectedDetail.recoveryReady ? 'bg-emerald-500' : 'bg-orange-500'"
                  :style="{ width: Math.min(100, (selectedDetail.hoursSinceLastTrained / selectedDetail.recoveryHours) * 100) + '%' }"
                ></div>
              </div>
              <div class="flex justify-between text-xs font-medium text-muted-foreground/60 tabular-nums mt-1">
                <template v-if="!selectedDetail.recoveryReady">
                  <span class="text-orange-400/80">{{ t("muscles.hoursRemaining", { hours: Math.max(0, Math.round(selectedDetail.recoveryHours - selectedDetail.hoursSinceLastTrained)) }) }}</span>
                  <span>{{ t("muscles.hoursTarget", { hours: Math.round(selectedDetail.recoveryHours) }) }}</span>
                </template>
                <template v-else>
                  <span class="text-emerald-400/80">{{ t("muscles.recovered") }}</span>
                  <span>{{ formatRecoveryElapsed(selectedDetail.hoursSinceLastTrained) }}</span>
                </template>
              </div>
            </template>
            <p v-else class="text-xs font-medium text-muted-foreground/40 italic">{{ t("muscles.notTrainedRecently") }}</p>
          </div>

          <!-- Frequency Row -->
          <div class="flex items-center justify-between px-6 py-5 pb-8">
            <div class="flex items-center gap-2 text-sm font-bold text-foreground">
              <CalendarDays class="w-4 h-4 text-muted-foreground/70" />
              <span>{{ t("muscles.frequency") }}</span>
            </div>
            <span class="text-xs font-bold tabular-nums text-foreground/80">
              {{ selectedDetail.frequencyPerWeek > 0 ? t("muscles.timesPerWeek", { count: selectedDetail.frequencyPerWeek }) : t("muscles.notYetTrained") }}
            </span>
          </div>

        </div>
      </UiBottomSheet>

  </div>
</template>
