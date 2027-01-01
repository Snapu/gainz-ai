<script setup lang="ts">
import { useScroll, useSwipe } from "@vueuse/core";
import { computed, onDeactivated, onMounted, shallowRef, useTemplateRef, watch } from "vue";
import type { MuscleGroup } from "@/modules/sharedKernel/presentation";
import { t } from "@/shared/presentation/i18n";
import { MUSCLE_MAP_PALETTE } from "./muscleMapPalette";
import UiBottomSheet from "./ui/UiBottomSheet.vue";
import UiSegmentedControl from "./ui/UiSegmentedControl.vue";

export interface AnatomicalMuscleNodeDisplay {
  dotColor: string;
  labelColor: string;
  isActive: boolean;
  pulse?: boolean;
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

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const SVG_WIDTH = 300;
const SVG_HEIGHT = 400;

const DEFAULT_NODE: AnatomicalMuscleNodeDisplay = {
  dotColor: MUSCLE_MAP_PALETTE.neutral.dotColor,
  labelColor: MUSCLE_MAP_PALETTE.neutral.labelColor,
  isActive: MUSCLE_MAP_PALETTE.neutral.isActive,
  valueText: "0",
};

interface MuscleMarker {
  muscle: MuscleGroup;
  dotX: number;
  dotY: number;
  anchorSide: "left" | "right";
  anchorY: number;
  lineEndX: number;
}

const FRONT_MARKERS: readonly MuscleMarker[] = [
  { muscle: "Front Delts", dotX: 38.0, dotY: 22.1, anchorSide: "left", anchorY: 16, lineEndX: 26 },
  { muscle: "Chest", dotX: 44.5, dotY: 26.4, anchorSide: "left", anchorY: 34, lineEndX: 25 },
  { muscle: "Abs", dotX: 47.0, dotY: 37.6, anchorSide: "left", anchorY: 52, lineEndX: 25 },
  { muscle: "Side Delts", dotX: 65.5, dotY: 23.0, anchorSide: "right", anchorY: 17, lineEndX: 72 },
  { muscle: "Biceps", dotX: 65.3, dotY: 32.0, anchorSide: "right", anchorY: 35, lineEndX: 75 },
  { muscle: "Quads", dotX: 56.5, dotY: 59.6, anchorSide: "right", anchorY: 61, lineEndX: 75 },
];

const BACK_MARKERS: readonly MuscleMarker[] = [
  { muscle: "Upper Back", dotX: 45.5, dotY: 21.9, anchorSide: "left", anchorY: 17, lineEndX: 29.5 },
  { muscle: "Lats", dotX: 43.0, dotY: 32.6, anchorSide: "left", anchorY: 36, lineEndX: 26 },
  { muscle: "Hamstrings", dotX: 44.0, dotY: 62.4, anchorSide: "left", anchorY: 63, lineEndX: 26 },
  { muscle: "Triceps", dotX: 65.2, dotY: 32.0, anchorSide: "right", anchorY: 33, lineEndX: 75 },
  { muscle: "Glutes", dotX: 55.5, dotY: 49.4, anchorSide: "right", anchorY: 50, lineEndX: 75 },
  { muscle: "Calves", dotX: 56.5, dotY: 79.8, anchorSide: "right", anchorY: 80, lineEndX: 75 },
];

interface MuscleViewEntry {
  name: MuscleGroup;
  marker: MuscleMarker;
  display: AnatomicalMuscleNodeDisplay;
}

const views = computed(() => {
  const mapEntries = (markers: readonly MuscleMarker[]): MuscleViewEntry[] =>
    markers.map((marker) => ({
      name: marker.muscle,
      marker,
      display: nodes[marker.muscle] ?? DEFAULT_NODE,
    }));

  return [
    {
      id: "front-view",
      imageSrc: `${BASE}/assets/muscle/unisex-front.webp`,
      muscles: mapEntries(FRONT_MARKERS),
    },
    {
      id: "back-view",
      imageSrc: `${BASE}/assets/muscle/unisex-back.webp`,
      muscles: mapEntries(BACK_MARKERS),
    },
  ];
});

const currentViewIndex = shallowRef(0);
const viewOptions = computed(() => [
  { id: 0, label: t("muscles.front") },
  { id: 1, label: t("muscles.back") },
]);

const currentView = computed(() => views.value[currentViewIndex.value] ?? views.value[0]);

const isDetailOpen = computed({
  get: () => selectedMuscle.value !== null,
  set: (val) => {
    if (!val) selectedMuscle.value = null;
  },
});

function getLeaderPoints(marker: MuscleMarker): string {
  const startX = (marker.dotX / 100) * SVG_WIDTH;
  const startY = (marker.dotY / 100) * SVG_HEIGHT;
  const targetY = (marker.anchorY / 100) * SVG_HEIGHT;
  const endX = (marker.lineEndX / 100) * SVG_WIDTH;
  const elbowX =
    marker.anchorSide === "left"
      ? Math.min(startX - 8, endX + 12)
      : Math.max(startX + 8, endX - 12);
  return `${startX.toFixed(1)},${startY.toFixed(1)} ${elbowX.toFixed(1)},${targetY.toFixed(1)} ${endX.toFixed(1)},${targetY.toFixed(1)}`;
}

function getLeaderStroke(muscle: MuscleViewEntry): string {
  if (selectedMuscle.value === muscle.name) {
    return muscle.display.dotColor;
  }
  return muscle.display.isActive ? "rgba(255, 255, 255, 0.48)" : "rgba(255, 255, 255, 0.24)";
}

function getAnchorStyle(marker: MuscleMarker) {
  const isRight = marker.anchorSide === "right";
  return {
    ...(isRight ? { right: "0%" } : { left: "0%" }),
    top: `${marker.anchorY}%`,
    maxWidth: "28%",
    textAlign: isRight ? ("right" as const) : ("left" as const),
    flexDirection: "column" as const,
    alignItems: isRight ? ("flex-end" as const) : ("flex-start" as const),
  };
}

function toggleMuscle(name: MuscleGroup): void {
  selectedMuscle.value = selectedMuscle.value === name ? null : name;
}

const mapContainerRef = useTemplateRef<HTMLElement>("mapContainer");
const mainScrollRef = shallowRef<HTMLElement | null>(null);

onMounted(() => {
  mainScrollRef.value = mapContainerRef.value?.closest(".overflow-y-auto") as HTMLElement | null;
  for (const view of views.value) {
    const preload = new Image();
    preload.src = view.imageSrc;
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
      class="relative w-full mx-auto aspect-[3/4] overflow-visible rounded-xl touch-pan-y"
      :class="compact ? 'max-w-[330px]' : 'max-w-[380px]'"
    >
      <div class="relative w-full h-full" @click="selectedMuscle = null">
        <!-- Minimalist Dark-Glass Unisex Anatomical Blueprint (true alpha transparency) -->
        <img
          :src="currentView.imageSrc"
          :alt="currentViewIndex === 0 ? t('muscles.front') : t('muscles.back')"
          loading="eager"
          fetchpriority="high"
          class="w-full h-full object-contain pointer-events-none select-none opacity-90"
          draggable="false"
        />

        <!-- Calm Dashed Leader Lines -->
        <svg
          :viewBox="`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`"
          class="absolute inset-0 w-full h-full pointer-events-none overflow-visible"
          aria-hidden="true"
        >
          <polyline
            v-for="muscle in currentView.muscles"
            :key="`line-${muscle.name}`"
            :points="getLeaderPoints(muscle.marker)"
            fill="none"
            :stroke="getLeaderStroke(muscle)"
            stroke-width="0.9"
            stroke-dasharray="2.5 2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="transition-opacity duration-200"
            :class="
              selectedMuscle === muscle.name
                ? 'opacity-90'
                : selectedMuscle
                  ? 'opacity-15'
                  : 'opacity-100'
            "
          />
        </svg>

        <!-- Interactive Status Dot Buttons & Collision-free Outer-Margin Callout Labels -->
        <template v-for="muscle in currentView.muscles" :key="muscle.name">
          <button
            type="button"
            :data-muscle="muscle.name"
            :aria-label="t(`muscles.${muscle.name}`)"
            :aria-pressed="selectedMuscle === muscle.name"
            class="absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-opacity duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            :class="[
              selectedMuscle && selectedMuscle !== muscle.name ? 'opacity-30' : 'opacity-100',
              selectedMuscle === muscle.name ? 'z-30' : 'z-20',
            ]"
            :style="{ left: `${muscle.marker.dotX}%`, top: `${muscle.marker.dotY}%` }"
            @click.stop="toggleMuscle(muscle.name)"
          >
            <span
              v-if="muscle.display.pulse"
              class="absolute w-4 h-4 rounded-full animate-pulse opacity-40"
              :style="{ backgroundColor: muscle.display.dotColor }"
            />
            <span
              data-testid="muscle-dot"
              class="rounded-full transition-all duration-200 ring-2"
              :class="
                selectedMuscle === muscle.name
                  ? 'w-3.5 h-3.5 ring-white'
                  : 'w-2.5 h-2.5 ring-background/90'
              "
              :style="{ backgroundColor: muscle.display.dotColor }"
            />
          </button>

          <button
            type="button"
            :aria-pressed="selectedMuscle === muscle.name"
            class="absolute flex justify-center -translate-y-1/2 cursor-pointer transition-opacity duration-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background rounded-lg py-1"
            :class="[
              selectedMuscle && selectedMuscle !== muscle.name ? 'opacity-40' : 'opacity-100',
              selectedMuscle === muscle.name ? 'z-30' : 'z-20',
            ]"
            :style="getAnchorStyle(muscle.marker)"
            @click.stop="toggleMuscle(muscle.name)"
          >
            <div
              class="flex items-center gap-1"
              :class="muscle.marker.anchorSide === 'right' ? 'flex-row-reverse' : 'flex-row'"
            >
              <slot name="callout-prefix" :muscle="muscle.name" />
              <span
                class="text-micro font-bold uppercase tracking-wider leading-tight transition-colors duration-200"
                :class="selectedMuscle === muscle.name ? 'text-white' : 'text-foreground/90'"
              >
                {{ t(`muscles.${muscle.name}`) }}
              </span>
              <slot name="callout-icon" :muscle="muscle.name" />
            </div>

            <div
              class="flex items-center gap-1 mt-0.5"
              :style="{ color: muscle.display.labelColor }"
            >
              <span class="text-xs tabular-nums font-bold whitespace-nowrap">
                {{ muscle.display.valueText
                }}<span
                  v-if="muscle.display.valueUnitText"
                  class="text-micro normal-case tracking-normal font-semibold opacity-75 ml-1"
                  >{{ muscle.display.valueUnitText }}</span
                >
              </span>
              <slot name="callout-suffix" :muscle="muscle.name" />
            </div>
          </button>
        </template>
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
