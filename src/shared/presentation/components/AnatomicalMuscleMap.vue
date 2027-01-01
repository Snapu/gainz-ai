<script setup lang="ts">
import { useScroll, useSwipe } from "@vueuse/core";
import { computed, onDeactivated, onMounted, shallowRef, useTemplateRef, watch } from "vue";
import type { MuscleGroup } from "@/modules/sharedKernel/presentation";
import { t } from "@/shared/presentation/i18n";
import { MUSCLE_MAP_PALETTE } from "./muscleMapPalette";
import UiBottomSheet from "./ui/UiBottomSheet.vue";
import UiSegmentedControl from "./ui/UiSegmentedControl.vue";

export interface AnatomicalMuscleNodeDisplay {
  dotClass: string;
  dotPingClass: string;
  lineColor: string;
  valueText: string;
  valueUnitText?: string;
}

const {
  title,
  subtitle,
  nodes,
  compact = false,
  resetKey,
} = defineProps<{
  title?: string;
  subtitle?: string;
  nodes: Partial<Record<MuscleGroup, AnatomicalMuscleNodeDisplay>>;
  compact?: boolean;
  resetKey?: string | number | boolean;
}>();

const selectedMuscle = defineModel<MuscleGroup | null>("selectedMuscle", { default: null });

const BASE = import.meta.env.BASE_URL.endsWith("/")
  ? import.meta.env.BASE_URL.slice(0, -1)
  : import.meta.env.BASE_URL;
const MUSCLE_MAP_IMAGE_SRC = `${BASE}/assets/muscle/muscle-map-anime.png`;

const DEFAULT_NODE: AnatomicalMuscleNodeDisplay = {
  dotClass: MUSCLE_MAP_PALETTE.neutral.dot,
  dotPingClass: MUSCLE_MAP_PALETTE.neutral.dotPing,
  lineColor: MUSCLE_MAP_PALETTE.neutral.line,
  valueText: "0",
};

interface MuscleCoord {
  dot: { x: number; y: number };
  anchorY: number;
}

const MUSCLE_MAP_FRONT: Partial<Record<MuscleGroup, MuscleCoord>> = {
  "Front Delts": { dot: { x: 33, y: 24 }, anchorY: 10 },
  "Side Delts": { dot: { x: 75, y: 25 }, anchorY: 20 },
  Chest: { dot: { x: 41, y: 28 }, anchorY: 35 },
  Biceps: { dot: { x: 72, y: 34 }, anchorY: 45 },
  Abs: { dot: { x: 45, y: 40 }, anchorY: 60 },
  Quads: { dot: { x: 62, y: 62 }, anchorY: 70 },
};

const MUSCLE_MAP_BACK: Partial<Record<MuscleGroup, MuscleCoord>> = {
  "Upper Back": { dot: { x: 41, y: 24 }, anchorY: 10 },
  Lats: { dot: { x: 62, y: 34 }, anchorY: 20 },
  Triceps: { dot: { x: 26, y: 35 }, anchorY: 35 },
  Glutes: { dot: { x: 60, y: 48 }, anchorY: 45 },
  Hamstrings: { dot: { x: 39, y: 63 }, anchorY: 60 },
  Calves: { dot: { x: 64, y: 76 }, anchorY: 70 },
};

const views = computed(() => {
  const mapEntries = (coords: Partial<Record<MuscleGroup, MuscleCoord>>) =>
    Object.entries(coords).map(([group, coord]) => {
      const name = group as MuscleGroup;
      return {
        name,
        coord: coord as MuscleCoord,
        display: nodes[name] ?? DEFAULT_NODE,
      };
    });

  return [
    {
      id: "front-view",
      alignImage: "left-0",
      offsetStyle: "translateX(-1.5%)",
      muscles: mapEntries(MUSCLE_MAP_FRONT),
    },
    {
      id: "back-view",
      alignImage: "right-0",
      offsetStyle: "translateX(1.5%)",
      muscles: mapEntries(MUSCLE_MAP_BACK),
    },
  ];
});

const currentViewIndex = shallowRef(0);
const viewOptions = computed(() => [
  { id: 0, label: t("muscles.front") },
  { id: 1, label: t("muscles.back") },
]);

const currentView = computed(() => views.value[currentViewIndex.value] ?? views.value[0]);
const isMapImageLoaded = shallowRef(false);

const isDetailOpen = computed({
  get: () => selectedMuscle.value !== null,
  set: (val) => {
    if (!val) selectedMuscle.value = null;
  },
});

function getAnchorStyle(coord: MuscleCoord) {
  const isRight = coord.dot.x >= 50;
  if (isRight) {
    return {
      right: "0%",
      top: `${coord.anchorY}%`,
      textAlign: "right" as const,
      flexDirection: "column" as const,
      alignItems: "flex-end" as const,
    };
  }
  return {
    left: "0%",
    top: `${coord.anchorY}%`,
    textAlign: "left" as const,
    flexDirection: "column" as const,
    alignItems: "flex-start" as const,
  };
}

function toggleMuscle(name: MuscleGroup): void {
  selectedMuscle.value = selectedMuscle.value === name ? null : name;
}

const mapContainerRef = useTemplateRef<HTMLElement>("mapContainer");
const mapImgRef = useTemplateRef<HTMLImageElement>("mapImg");
const mainScrollRef = shallowRef<HTMLElement | null>(null);

onMounted(() => {
  mainScrollRef.value = mapContainerRef.value?.closest(".overflow-y-auto") as HTMLElement | null;
  if (mapImgRef.value?.complete) {
    isMapImageLoaded.value = true;
  }
});

onDeactivated(() => {
  selectedMuscle.value = null;
});

const { y: scrollY } = useScroll(mainScrollRef);
const initialScrollY = shallowRef(0);
const scrollOffset = shallowRef(0);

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

watch(
  () => resetKey,
  () => {
    selectedMuscle.value = null;
  },
);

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
        <h3 v-if="title" class="text-sm font-bold text-foreground">{{ title }}</h3>
        <p
          v-if="subtitle"
          class="text-xs font-medium text-muted-foreground"
          :class="title ? 'mt-0.5' : ''"
        >
          {{ subtitle }}
        </p>
      </div>
      <div class="shrink-0">
        <UiSegmentedControl :options="viewOptions" v-model="currentViewIndex" />
      </div>
    </div>

    <div
      ref="mapContainer"
      class="relative w-full mx-auto aspect-[1/1.85] overflow-hidden rounded-xl touch-pan-y"
      :class="compact ? 'max-w-[350px] min-h-[420px]' : 'max-w-[400px] min-h-[480px]'"
    >
      <div class="absolute inset-0 w-full h-full">
        <!-- IMAGE LAYER (Screen blended on stacking context root to drop black background) -->
        <div
          :key="'img-' + currentView.id"
          class="absolute inset-0 w-full h-full animate-in fade-in zoom-in-95 duration-300 mix-blend-screen"
        >
          <div class="absolute inset-0 overflow-hidden bg-transparent">
            <img
              ref="mapImg"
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

        <!-- OVERLAY LAYER -->
        <div
          :key="'overlay-' + currentView.id"
          class="absolute inset-0 w-full h-full transition-opacity duration-200"
          :class="isMapImageLoaded ? 'opacity-100' : 'opacity-0 pointer-events-none'"
          @click="selectedMuscle = null"
        >
          <!-- SVG Overlay for Connecting Lines -->
          <svg
            class="absolute inset-0 w-full h-full pointer-events-none z-0 overflow-visible"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style="mask-image: linear-gradient(to right, transparent 0%, transparent 15%, black 30%, black 70%, transparent 85%, transparent 100%); -webkit-mask-image: linear-gradient(to right, transparent 0%, transparent 15%, black 30%, black 70%, transparent 85%, transparent 100%);"
          >
            <line
              v-for="muscle in currentView.muscles"
              :key="'line-' + muscle.name"
              :x1="muscle.coord.dot.x"
              :y1="muscle.coord.dot.y"
              :x2="muscle.coord.dot.x >= 50 ? 100 : 0"
              :y2="muscle.coord.anchorY"
              :stroke="muscle.display.lineColor"
              stroke-width="0.15"
              stroke-dasharray="1.5, 2.5"
              class="opacity-60"
            />
          </svg>

          <!-- DOTS & TEXT LABELS -->
          <template v-for="muscle in currentView.muscles" :key="muscle.name">
            <!-- Glowing Dot — enlarged accessible tap target -->
            <button
              type="button"
              :aria-label="t(`muscles.${muscle.name}`)"
              :aria-pressed="selectedMuscle === muscle.name"
              class="absolute transform -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center cursor-pointer active:scale-95 transition-transform duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              :class="selectedMuscle === muscle.name ? 'z-50' : 'z-10'"
              :style="{ left: `${muscle.coord.dot.x}%`, top: `${muscle.coord.dot.y}%` }"
              @click.stop="toggleMuscle(muscle.name)"
            >
              <div
                class="w-2 sm:w-2.5 h-2 sm:h-2.5 rounded-full border transition-all duration-300"
                :class="[
                  muscle.display.dotClass,
                  selectedMuscle === muscle.name ? 'scale-[2.2]' : '',
                ]"
              >
                <span
                  class="absolute inset-0 rounded-full animate-ping opacity-60"
                  :class="muscle.display.dotPingClass"
                />
              </div>
            </button>

            <!-- Stacked Callout HUD — accessible tappable button -->
            <button
              type="button"
              :aria-pressed="selectedMuscle === muscle.name"
              class="absolute flex justify-center transform -translate-y-1/2 cursor-pointer py-1.5 px-1 rounded-lg active:scale-95 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              :class="[
                selectedMuscle && selectedMuscle !== muscle.name ? 'opacity-40' : 'opacity-100',
                selectedMuscle === muscle.name ? 'z-50' : 'z-20',
              ]"
              :style="getAnchorStyle(muscle.coord)"
              @click.stop="toggleMuscle(muscle.name)"
            >
              <div class="flex items-center gap-2 mb-1 sm:mb-1.5">
                <slot name="callout-prefix" :muscle="muscle.name" />
                <span
                  class="text-xs sm:text-sm font-bold uppercase tracking-widest leading-none transition-colors duration-200"
                  :class="selectedMuscle === muscle.name ? 'text-white' : 'text-foreground/90'"
                >
                  {{ t(`muscles.${muscle.name}`) }}
                </span>
                <slot name="callout-icon" :muscle="muscle.name" />
              </div>

              <div
                class="flex items-center gap-1 mt-[2px]"
                :style="{ color: muscle.display.lineColor }"
              >
                <span class="text-xs sm:text-sm tabular-nums font-bold whitespace-nowrap opacity-90">
                  {{ muscle.display.valueText
                  }}<span
                    v-if="muscle.display.valueUnitText"
                    class="text-xs font-semibold opacity-60 ml-1"
                    >{{ muscle.display.valueUnitText }}</span
                  >
                </span>
                <slot name="callout-suffix" :muscle="muscle.name" />
              </div>
            </button>
          </template>
        </div>
      </div>
    </div>

    <!-- Detail Overlay (BottomSheet) -->
    <UiBottomSheet
      v-model:open="isDetailOpen"
      :hide-overlay="true"
      :modal="false"
      :title="selectedMuscle ? t(`muscles.${selectedMuscle}`) : undefined"
      header-border
      :content-style="sheetStyle"
    >
      <template #header-actions>
        <slot v-if="selectedMuscle" name="detail-header-actions" :muscle="selectedMuscle" />
      </template>

      <div
        v-if="selectedMuscle"
        class="flex flex-col pb-safe max-h-[70vh] overflow-y-auto overscroll-y-contain no-scrollbar"
      >
        <slot name="detail-body" :muscle="selectedMuscle" />
      </div>
    </UiBottomSheet>
  </div>
</template>
