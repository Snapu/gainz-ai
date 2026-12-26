<script setup lang="ts">
import { computed } from "vue";
import EmptyState from "@/shared/presentation/components/EmptyState.vue";
import { t } from "@/shared/presentation/i18n";
import { formatCompactTonnage, formatNumber } from "@/shared/presentation/i18n/formatters";

export interface LoadTrendPoint {
  key: string;
  label: string;
  sets: number;
  tonnage: number;
}

interface Props {
  points: LoadTrendPoint[];
  hasSufficientHistory: boolean;
}

const props = defineProps<Props>();

const SVG_WIDTH = 320;
const SVG_HEIGHT = 68;
const PLOT_TOP = 10;
const PLOT_BOTTOM = 6;
const PLOT_HEIGHT = SVG_HEIGHT - PLOT_TOP - PLOT_BOTTOM;
const BASELINE_Y = PLOT_TOP + PLOT_HEIGHT;

function projectSeries(values: number[], max: number) {
  const count = values.length;
  const coords = values.map((value, i) => {
    const x = ((i + 0.5) / count) * SVG_WIDTH;
    const y = max <= 0 ? BASELINE_Y : PLOT_TOP + PLOT_HEIGHT * (1 - value / max);
    return {
      x,
      y,
      leftPct: (x / SVG_WIDTH) * 100,
      topPct: (y / SVG_HEIGHT) * 100,
    };
  });
  const linePath = coords.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`).join(" ");
  return { coords, linePath };
}

const chart = computed(() => {
  const pts = props.points;
  const maxSets = pts.length > 0 ? Math.max(...pts.map((p) => p.sets)) : 0;
  const maxTonnage = pts.length > 0 ? Math.max(...pts.map((p) => p.tonnage)) : 0;
  const hasData = props.hasSufficientHistory && pts.length >= 2 && Math.round(maxSets) > 0;

  if (!hasData) {
    return {
      hasData: false,
      showTonnage: false,
      setsLinePath: "",
      setsFillPath: "",
      tonnageLinePath: "",
      setsDots: [] as Array<{ key: string; leftPct: number; topPct: number; isLatest: boolean }>,
      tonnageEndDot: null as { leftPct: number; topPct: number } | null,
      columns: [] as Array<{
        key: string;
        label: string;
        setsText: string;
        tonnageText: string;
        isLatest: boolean;
      }>,
      guideXs: [] as number[],
    };
  }

  const count = pts.length;
  const showTonnage = Math.round(maxTonnage) > 0;
  const setsSeries = projectSeries(
    pts.map((p) => p.sets),
    maxSets,
  );
  const firstSet = setsSeries.coords[0];
  const lastSet = setsSeries.coords[count - 1];
  const setsFillPath =
    firstSet && lastSet
      ? `${setsSeries.linePath} L${lastSet.x},${BASELINE_Y} L${firstSet.x},${BASELINE_Y} Z`
      : "";

  const tonnageSeries = showTonnage
    ? projectSeries(
        pts.map((p) => p.tonnage),
        maxTonnage,
      )
    : null;
  const lastTonnage = tonnageSeries?.coords[count - 1] ?? null;

  return {
    hasData: true,
    showTonnage,
    setsLinePath: setsSeries.linePath,
    setsFillPath,
    tonnageLinePath: tonnageSeries?.linePath ?? "",
    setsDots: setsSeries.coords.map((p, i) => ({
      key: pts[i]?.key ?? String(i),
      leftPct: p.leftPct,
      topPct: p.topPct,
      isLatest: i === count - 1,
    })),
    tonnageEndDot: lastTonnage
      ? { leftPct: lastTonnage.leftPct, topPct: lastTonnage.topPct }
      : null,
    columns: pts.map((p, i) => ({
      key: p.key,
      label: p.label,
      setsText: formatNumber(Math.round(p.sets)),
      tonnageText: formatCompactTonnage(p.tonnage),
      isLatest: i === count - 1,
    })),
    guideXs: setsSeries.coords.map((p) => p.x),
  };
});
</script>

<template>
  <div class="flex flex-col w-full">
    <template v-if="chart.hasData">
      <!-- Ultra-minimal legend -->
      <div
        data-testid="load-chart-legend"
        class="flex items-center gap-4 text-micro text-muted-foreground/70 mb-2"
      >
        <div class="flex items-center gap-2">
          <span class="w-1.5 h-1.5 rounded-full bg-primary shrink-0"></span>
          <span>{{ t("insights.setsLabel") }}</span>
        </div>
        <div
          v-if="chart.showTonnage"
          data-testid="load-chart-tonnage-legend"
          class="flex items-center gap-2"
        >
          <span class="w-3 border-t border-dashed border-white/50 shrink-0"></span>
          <span>{{ t("insights.weightLabel") }}</span>
        </div>
      </div>

      <!-- Dual 0-based EWMA line plot -->
      <div class="relative w-full h-[68px]">
        <svg
          :viewBox="`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`"
          preserveAspectRatio="none"
          class="absolute inset-0 w-full h-full overflow-visible"
          aria-hidden="true"
        >
          <!-- Baseline hairline -->
          <line
            x1="0"
            :y1="BASELINE_Y"
            :x2="SVG_WIDTH"
            :y2="BASELINE_Y"
            stroke="rgba(255, 255, 255, 0.06)"
            stroke-width="1"
            vector-effect="non-scaling-stroke"
          />

          <!-- Subtle vertical column guides -->
          <line
            v-for="x in chart.guideXs"
            :key="x"
            :x1="x"
            :y1="PLOT_TOP"
            :x2="x"
            :y2="BASELINE_Y"
            stroke="rgba(255, 255, 255, 0.04)"
            stroke-width="1"
            vector-effect="non-scaling-stroke"
          />

          <!-- Sets area fill -->
          <path :d="chart.setsFillPath" fill="currentColor" class="text-primary/10" />

          <!-- Tonnage dashed line -->
          <path
            v-if="chart.showTonnage"
            data-testid="load-chart-tonnage-line"
            :d="chart.tonnageLinePath"
            fill="none"
            stroke="rgba(255, 255, 255, 0.45)"
            stroke-width="1.5"
            stroke-dasharray="4 3"
            stroke-linecap="round"
            stroke-linejoin="round"
            vector-effect="non-scaling-stroke"
          />

          <!-- Sets solid line -->
          <path
            data-testid="load-chart-sets-line"
            :d="chart.setsLinePath"
            fill="none"
            stroke="var(--color-primary)"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            vector-effect="non-scaling-stroke"
          />
        </svg>

        <!-- Crisp circular HTML dots aligned to exact SVG point percentages -->
        <span
          v-if="chart.tonnageEndDot"
          aria-hidden="true"
          class="absolute w-1.5 h-1.5 rounded-full bg-white/60 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
          :style="{
            left: `${chart.tonnageEndDot.leftPct}%`,
            top: `${chart.tonnageEndDot.topPct}%`,
          }"
        ></span>
        <span
          v-for="dot in chart.setsDots"
          :key="dot.key"
          aria-hidden="true"
          class="absolute rounded-full bg-primary -translate-x-1/2 -translate-y-1/2 pointer-events-none"
          :class="dot.isLatest ? 'w-2 h-2 ring-4 ring-primary/20' : 'w-1.5 h-1.5 opacity-80'"
          :style="{ left: `${dot.leftPct}%`, top: `${dot.topPct}%` }"
        ></span>
      </div>

      <!-- Aligned value columns directly beneath each point -->
      <div
        class="grid mt-2"
        :style="{ gridTemplateColumns: `repeat(${chart.columns.length}, minmax(0, 1fr))` }"
      >
        <div
          v-for="col in chart.columns"
          :key="col.key"
          data-testid="load-chart-column"
          class="flex flex-col items-center text-center min-w-0 px-0.5"
        >
          <span
            class="text-sm tabular-nums leading-tight truncate max-w-full"
            :class="col.isLatest ? 'font-black text-foreground' : 'font-bold text-foreground/75'"
          >
            {{ col.setsText }}
          </span>
          <span
            v-if="chart.showTonnage"
            data-testid="load-chart-tonnage-value"
            class="text-xs font-semibold tabular-nums leading-tight mt-0.5 truncate max-w-full"
            :class="col.isLatest ? 'text-foreground/75' : 'text-muted-foreground/60'"
          >
            {{ col.tonnageText }}
          </span>
          <span
            class="text-micro mt-1 truncate max-w-full"
            :class="col.isLatest ? 'text-primary' : 'text-muted-foreground/50'"
          >
            {{ col.label }}
          </span>
        </div>
      </div>
    </template>

    <!-- Quiet compact EmptyState when history is insufficient -->
    <EmptyState
      v-else
      data-testid="load-chart-empty"
      :title="t('insights.loadChartEmpty')"
      compact
    />
  </div>
</template>
