<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { UserProgress } from "@/modules/sharedKernel/presentation";
import UiBadge from "@/shared/presentation/components/ui/UiBadge.vue";
import UiCard from "@/shared/presentation/components/ui/UiCard.vue";
import { t } from "@/shared/presentation/i18n";
import { formatNumber } from "@/shared/presentation/i18n/formatters";

const props = defineProps<{
  progress: UserProgress;
}>();

const hasImgError = ref(false);

watch(
  () => props.progress?.avatar,
  () => {
    hasImgError.value = false;
  },
);

const rankTitle = computed(() =>
  props.progress?.rankId
    ? t(`ranks.${props.progress.rankId}`)
    : (props.progress?.title ?? t("ranks.foundation")),
);

const progressPercent = computed(() =>
  Math.min(100, Math.max(0, props.progress?.progressPercent ?? 0)),
);

const formattedXpProgress = computed(() => {
  const into = formatNumber(props.progress?.xpIntoLevel ?? 0);
  const next = formatNumber(props.progress?.xpForNextLevel ?? 0);
  return `${progressPercent.value}% · ${into} / ${next} ${t("common.xp")}`;
});

const nextRankLabel = computed(() => {
  if (props.progress?.nextRankId && props.progress?.levelsToNextRank) {
    return t(
      "progress.nextRankIn",
      {
        levels: formatNumber(props.progress.levelsToNextRank),
        rank: t(`ranks.${props.progress.nextRankId}`),
      },
      props.progress.levelsToNextRank,
    );
  }
  return t("progress.maxRank");
});

const formattedTonnage = computed(() => {
  const kg = props.progress?.totalVolumeKg ?? 0;
  if (kg >= 1000) {
    const tons = kg / 1000;
    const value =
      tons >= 100
        ? formatNumber(Math.round(tons))
        : formatNumber(Number(tons.toFixed(1)), {
            minimumFractionDigits: 1,
            maximumFractionDigits: 1,
          });
    return `${value} ${t("common.t")}`;
  }
  return `${formatNumber(kg)} ${t("common.kg")}`;
});

const formattedJourney = computed(() => {
  const weeks = props.progress?.journeyDurationWeeks ?? 0;
  if (weeks <= 0) return t("progress.wk", { value: formatNumber(0) }, 0);
  if (weeks >= 52) {
    const yrsNum = Number((weeks / 52).toFixed(1));
    const value = Number.isInteger(yrsNum)
      ? formatNumber(yrsNum)
      : formatNumber(yrsNum, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    return t("progress.yr", { value }, yrsNum);
  }
  if (weeks >= 8) {
    const mos = Math.round(weeks / 4.33);
    return t("progress.mo", { value: formatNumber(mos) }, mos);
  }
  return t("progress.wk", { value: formatNumber(weeks) }, weeks);
});

const formattedXP = computed(() => {
  const xp = props.progress?.totalXP ?? 0;
  return `${formatNumber(xp)} ${t("common.xp")}`;
});
</script>

<template>
  <UiCard class="w-full shrink-0 overflow-hidden p-0">
    <div class="relative w-full min-h-[19rem] sm:min-h-[20rem] overflow-hidden bg-muted/10 flex flex-col justify-end">
      <img
        v-if="progress?.avatar && !hasImgError"
        :src="progress.avatar"
        :alt="rankTitle"
        decoding="async"
        class="absolute inset-0 w-full h-full object-cover object-top"
        @error="hasImgError = true"
      />

      <!-- Seamless dark gradient over lower torso / belly area -->
      <div
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 bg-linear-to-t from-card via-card/80 via-[42%] to-transparent"
      />

      <!-- Floating Torso Overlay -->
      <div class="relative z-10 p-5 flex flex-col gap-3">
        <!-- Rank & Level Row -->
        <div class="flex items-end justify-between gap-3">
          <div class="flex flex-col gap-0.5 text-left min-w-0">
            <span class="text-micro text-muted-foreground/80 truncate">{{ t("progress.rank") }}</span>
            <h2 class="text-xl font-black tracking-tight text-foreground leading-tight truncate">
              {{ rankTitle }}
            </h2>
          </div>

          <UiBadge variant="info" class="uppercase tracking-wider tabular-nums shrink-0">
            {{ t("progress.lvl") }} {{ progress?.level ?? 1 }}
          </UiBadge>
        </div>

        <!-- Thin XP Bar & Next Rank -->
        <div class="flex flex-col gap-2">
          <div
            class="w-full h-1 rounded-full bg-white/15 overflow-hidden"
            role="progressbar"
            :aria-valuenow="progressPercent"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div
              class="h-full rounded-full bg-primary transition-all duration-300"
              :style="{ width: `${progressPercent}%` }"
            />
          </div>
          <div class="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground/80 tabular-nums">
            <span class="shrink-0">{{ formattedXpProgress }}</span>
            <span class="truncate text-right">{{ nextRankLabel }}</span>
          </div>
        </div>

        <!-- Lifetime Telemetry (4-Column Full Width) -->
        <div class="grid grid-cols-4 gap-2 pt-3 border-t border-white/10 text-left">
          <div class="flex flex-col min-w-0">
            <span class="text-micro text-muted-foreground/75 truncate">{{ t("progress.tonnage") }}</span>
            <span class="text-sm font-bold text-foreground tabular-nums truncate">{{ formattedTonnage }}</span>
          </div>
          <div class="flex flex-col min-w-0">
            <span class="text-micro text-muted-foreground/75 truncate">{{ t("progress.active") }}</span>
            <span class="text-sm font-bold text-foreground tabular-nums truncate">{{ formattedJourney }}</span>
          </div>
          <div class="flex flex-col min-w-0">
            <span class="text-micro text-muted-foreground/75 truncate">{{ t("progress.workouts") }}</span>
            <span class="text-sm font-bold text-foreground tabular-nums truncate">{{ progress?.totalWorkoutDays ?? 0 }}</span>
          </div>
          <div class="flex flex-col min-w-0">
            <span class="text-micro text-muted-foreground/75 truncate">{{ t("progress.totalXp") }}</span>
            <span class="text-sm font-bold text-foreground tabular-nums truncate">{{ formattedXP }}</span>
          </div>
        </div>
      </div>
    </div>
  </UiCard>
</template>
