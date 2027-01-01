<script setup lang="ts">
import { computed } from "vue";
import { t } from "@/shared/presentation/i18n";

interface VolumeBarTargets {
  mev: number;
  mavLow: number;
  mavHigh: number;
  mrv: number;
}

const { sets, targets, fillClass } = defineProps<{
  sets: number;
  targets: VolumeBarTargets;
  fillClass: string;
}>();

const roundedTargets = computed(() => ({
  mev: Math.round(targets.mev),
  mavLow: Math.round(targets.mavLow),
  mavHigh: Math.round(targets.mavHigh),
  mrv: Math.round(targets.mrv),
}));

const mavLabel = computed(() => {
  const { mavLow, mavHigh } = roundedTargets.value;
  return mavLow === mavHigh
    ? t("muscles.mavSingle", { value: mavLow })
    : t("muscles.mav", { low: mavLow, high: mavHigh });
});

const bar = computed(() => {
  const rt = roundedTargets.value;
  const maxDisplay = Math.max(rt.mrv * 1.15, 1);
  return {
    mevPct: (rt.mev / maxDisplay) * 100,
    mavLowPct: (rt.mavLow / maxDisplay) * 100,
    mavHighPct: (rt.mavHigh / maxDisplay) * 100,
    mrvPct: (rt.mrv / maxDisplay) * 100,
    currentPct: Math.min((sets / maxDisplay) * 100, 100),
    crossedMev: sets > 0 && sets >= rt.mev,
    crossedMrv: sets >= rt.mrv,
  };
});
</script>

<template>
  <div class="space-y-3">
    <!-- Weekly Volume Progress Bar -->
    <div class="relative h-2.5 rounded-full overflow-hidden bg-white/5 border border-white/5">
      <!-- Highlighted optimal corridor (MAV low -> high) -->
      <div
        class="absolute inset-y-0 bg-primary/15 border-x border-primary/30"
        :style="{
          left: `${bar.mavLowPct}%`,
          width: `${Math.max(bar.mavHighPct - bar.mavLowPct, 1)}%`,
        }"
      />

      <!-- Filled weekly sets progress -->
      <div
        v-if="sets > 0"
        data-testid="muscle-volume-fill"
        class="absolute inset-y-0 left-0 rounded-full transition-all duration-300 z-10"
        :class="fillClass"
        :style="{ width: `${Math.max(bar.currentPct, 3)}%` }"
      />

      <!-- Proportion tick: Min (kept above fill so threshold stays readable) -->
      <div
        class="absolute inset-y-0 w-px z-20"
        :class="bar.crossedMev ? 'bg-background/70' : 'bg-white/25'"
        :style="{ left: `${bar.mevPct}%` }"
      />

      <!-- Proportion tick: Limit (kept above fill so MRV overshoot stays readable) -->
      <div
        class="absolute inset-y-0 w-px z-20"
        :class="bar.crossedMrv ? 'bg-background/80' : 'bg-red-400/60'"
        :style="{ left: `${bar.mrvPct}%` }"
      />
    </div>

    <!-- Non-overlapping 3-column axis labels -->
    <div class="grid grid-cols-3 gap-2 text-micro tabular-nums select-none">
      <span class="text-left text-muted-foreground">
        {{ t("muscles.mev", { value: roundedTargets.mev }) }}
      </span>
      <span class="text-center text-primary/80">
        {{ mavLabel }}
      </span>
      <span class="text-right text-red-400/80">
        {{ t("muscles.mrv", { value: roundedTargets.mrv }) }}
      </span>
    </div>
  </div>
</template>
