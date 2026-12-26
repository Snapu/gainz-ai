<script setup lang="ts">
import {
  ArrowRight,
  BarChart2,
  CalendarDays,
  CheckCircle2,
  Flame,
  Hourglass,
  Sparkles,
  Timer,
  TrendingDown,
  TrendingUp,
} from "@lucide/vue";
import { useScroll, useSwipe } from "@vueuse/core";
import { computed, onMounted, ref, watch } from "vue";
import { useMetricsStore } from "@/modules/profile/presentation";
import {
  type MuscleGroup,
  type MuscleGroupInsight,
  RECOVERY_HOURS,
  VOLUME_LANDMARKS,
  type VolumeLandmark,
} from "@/modules/trainingInsights/presentation";
import { t } from "@/shared/presentation/i18n";
import UiBadge from "./ui/UiBadge.vue";
import UiBottomSheet from "./ui/UiBottomSheet.vue";
import UiSegmentedControl from "./ui/UiSegmentedControl.vue";

const props = defineProps<{
  muscleGroups: Partial<Record<MuscleGroup, MuscleGroupInsight>>;
}>();

const metricsStore = useMetricsStore();

const BASE = import.meta.env.BASE_URL.endsWith("/")
  ? import.meta.env.BASE_URL.slice(0, -1)
  : import.meta.env.BASE_URL;
const MUSCLE_MAP_IMAGE_SRC = `${BASE}/assets/muscle/muscle-map-anime.png`;

function getDotColor(landmark?: VolumeLandmark): string {
  if (!landmark) return "bg-white/30 border-white/50";
  switch (landmark) {
    case "detraining":
      return "bg-zinc-400 border-zinc-200 shadow-[0_0_10px_rgba(161,161,170,1)]";
    case "below_MEV":
      return "bg-yellow-500 border-yellow-300 shadow-[0_0_10px_rgba(234,179,8,1)]";
    case "at_MEV":
      return "bg-emerald-500 border-emerald-300 shadow-[0_0_10px_rgba(16,185,129,1)]";
    case "at_MAV":
      return "bg-cyan-400 border-cyan-200 shadow-[0_0_15px_rgba(34,211,238,1)]";
    case "approaching_MRV":
      return "bg-orange-500 border-orange-300 shadow-[0_0_15px_rgba(249,115,22,1)]";
    case "above_MRV":
      return "bg-red-500 border-red-300 shadow-[0_0_20px_rgba(239,68,68,1)] animate-pulse";
    default:
      return "bg-white/30 border-white/50";
  }
}

function getLineColor(landmark?: VolumeLandmark): string {
  if (!landmark) return "rgba(255,255,255,0.25)";
  switch (landmark) {
    case "detraining":
      return "#a1a1aa";
    case "below_MEV":
      return "#eab308";
    case "at_MEV":
      return "#10b981";
    case "at_MAV":
      return "#22d3ee";
    case "approaching_MRV":
      return "#f97316";
    case "above_MRV":
      return "#ef4444";
    default:
      return "rgba(255,255,255,0.25)";
  }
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
  const targets = VOLUME_LANDMARKS[name];
  const metric = metricsStore.metrics[name];
  const recoveryHours = status?.recoveryHours ?? RECOVERY_HOURS[name];
  const maxDisplay = targets.mrv * 1.15;
  const sets = status?.sets ?? 0;

  const personalMAVPct = metric?.personalMAV
    ? Math.min((metric.personalMAV / maxDisplay) * 100, 100)
    : null;
  const personalMRVPct = metric?.personalMRV
    ? Math.min((metric.personalMRV / maxDisplay) * 100, 100)
    : null;

  return {
    name,
    landmark: status?.landmark,
    sets,
    isoWeekSets: status?.isoWeekSets ?? 0,
    frequencyPerWeek: status?.frequencyPerWeek ?? 0,
    hoursSinceLastTrained: status?.hoursSinceLastTrained ?? null,
    recoveryReady: status?.recoveryReady ?? true,
    targets,
    recoveryHours,
    flags: {
      personalMAV: metric?.personalMAV ?? null,
      personalMRV: metric?.personalMRV ?? null,
      personalMAVPct,
      personalMRVPct,
    },
    bar: {
      mevPct: (targets.mev / maxDisplay) * 100,
      mavLowPct: (targets.mavLow / maxDisplay) * 100,
      mavHighPct: (targets.mavHigh / maxDisplay) * 100,
      mrvPct: (targets.mrv / maxDisplay) * 100,
      currentPct: Math.min(((status?.isoWeekSets ?? 0) / maxDisplay) * 100, 100),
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
        <UiSegmentedControl
          :options="viewOptions"
          v-model="currentViewIndex"
          variant="secondary"
        />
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
             :stroke="getLineColor(muscle.status?.landmark)" 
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
                 getDotColor(muscle.status?.landmark),
                 selectedMuscle === muscle.name ? 'scale-[2.2]' : ''
               ]"
             >
               <span
                 class="absolute inset-0 rounded-full animate-ping opacity-60"
                 :class="getDotColor(muscle.status?.landmark).split(' ')[0]"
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

              <div class="flex items-center gap-1 mt-[2px]" :style="{ color: getLineColor(muscle.status?.landmark) }">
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
          <UiBadge 
            v-if="selectedDetail"
            :variant="selectedDetail.landmark === 'at_MAV' ? 'info' : selectedDetail.landmark === 'approaching_MRV' ? 'warning' : selectedDetail.landmark === 'above_MRV' ? 'danger' : 'surface'"
          >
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
              <span class="text-xs font-bold tabular-nums" :style="{ color: getLineColor(selectedDetail.landmark) }">
                {{ selectedDetail.isoWeekSets.toFixed(0) }} {{ t("common.setsPerWeek") }}
              </span>
            </div>

            <!-- Segmented Volume Bar -->
            <div class="relative h-2 rounded-full overflow-hidden flex bg-white/5 border border-white/5">
              <!-- Zone: below MEV -->
              <div class="h-full bg-white/10" :style="{ width: selectedDetail.bar.mevPct + '%' }"></div>
              <!-- Zone: MEV → mavLow (Maintenance/Minimum) -->
              <div class="h-full bg-emerald-500/30 shadow-[inset_0_0_8px_rgba(16,185,129,0.4)] border-r border-emerald-500/20" :style="{ width: (selectedDetail.bar.mavLowPct - selectedDetail.bar.mevPct) + '%' }"></div>
              <!-- Zone: MAV range (optimal/build) -->
              <div class="h-full bg-cyan-400/30 shadow-[inset_0_0_8px_rgba(34,211,238,0.4)] border-r border-cyan-400/20" :style="{ width: (selectedDetail.bar.mavHighPct - selectedDetail.bar.mavLowPct) + '%' }"></div>
              <!-- Zone: approaching MRV -->
              <div class="h-full bg-orange-400/30 shadow-[inset_0_0_8px_rgba(251,146,60,0.4)] border-r border-orange-400/20" :style="{ width: (selectedDetail.bar.mrvPct - selectedDetail.bar.mavHighPct) + '%' }"></div>
              <!-- Zone: above MRV -->
              <div class="h-full bg-red-500/30 shadow-[inset_0_0_8px_rgba(239,68,68,0.4)]" :style="{ width: (100 - selectedDetail.bar.mrvPct) + '%' }"></div>
              
              <!-- Personal Growth Zone Illumination -->
              <div v-if="selectedDetail.flags.personalMAVPct !== null" class="absolute top-0 bottom-0 bg-cyan-400/20 shadow-[inset_0_0_10px_rgba(34,211,238,0.6)] z-[5]" :style="{ left: selectedDetail.flags.personalMAVPct + '%', right: (100 - (selectedDetail.flags.personalMRVPct ?? 100)) + '%' }"></div>
              
              <!-- Current position needle -->
              <div
                class="absolute top-0 h-full w-0.5 bg-white shadow-[0_0_5px_rgba(255,255,255,1)] transition-all duration-300 z-30"
                :style="{ left: selectedDetail.bar.currentPct + '%' }"
              ></div>
              
              <!-- Personal MAV Flag -->
              <div v-if="selectedDetail.flags.personalMAVPct !== null" class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-20 pointer-events-none" :style="{ left: selectedDetail.flags.personalMAVPct + '%' }">
                <Sparkles class="w-3.5 h-3.5 text-cyan-400 drop-shadow-[0_0_4px_rgba(34,211,238,0.8)] fill-cyan-400/20" />
              </div>
              
              <!-- Personal MRV Flag -->
              <div v-if="selectedDetail.flags.personalMRVPct !== null" class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-20 pointer-events-none" :style="{ left: selectedDetail.flags.personalMRVPct + '%' }">
                <Flame class="w-3.5 h-3.5 text-red-500 drop-shadow-[0_0_4px_rgba(239,68,68,0.8)] animate-pulse fill-red-500/20" />
              </div>
            </div>

            <!-- Bar axis labels -->
            <div class="relative h-4 text-micro tabular-nums select-none mt-2">
              <span class="absolute -translate-x-1/2 text-emerald-400/60 whitespace-nowrap" :style="{ left: selectedDetail.bar.mevPct + '%' }">{{ t("muscles.mev", { value: selectedDetail.targets.mev }) }}</span>
              <span class="absolute -translate-x-1/2 text-cyan-400/60 whitespace-nowrap" :style="{ left: ((selectedDetail.bar.mavLowPct + selectedDetail.bar.mavHighPct) / 2) + '%' }">{{ t("muscles.mav", { low: selectedDetail.targets.mavLow, high: selectedDetail.targets.mavHigh }) }}</span>
              <span class="absolute -translate-x-1/2 text-red-400/60 whitespace-nowrap" :style="{ left: selectedDetail.bar.mrvPct + '%' }">{{ t("muscles.mrv", { value: selectedDetail.targets.mrv }) }}</span>
            </div>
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
              <div class="flex justify-between text-xs text-muted-foreground/60 tabular-nums mt-1">
                <template v-if="!selectedDetail.recoveryReady">
                  <span class="text-orange-400/80">{{ t("muscles.hoursRemaining", { hours: Math.max(0, Math.round(selectedDetail.recoveryHours - selectedDetail.hoursSinceLastTrained)) }) }}</span>
                  <span>{{ t("muscles.hoursTarget", { hours: Math.round(selectedDetail.recoveryHours) }) }}</span>
                </template>
                <template v-else>
                  <span class="text-emerald-400/80">{{ t("muscles.recovered") }}</span>
                  <span>{{ t("muscles.hoursElapsed", { hours: Math.round(selectedDetail.hoursSinceLastTrained) }) }}</span>
                </template>
              </div>
            </template>
            <p v-else class="text-xs text-muted-foreground/40 italic">{{ t("muscles.notTrainedRecently") }}</p>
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
