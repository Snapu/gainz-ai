<script setup lang="ts">
import { BarChart2, CalendarDays, Dumbbell } from "@lucide/vue";
import { computed, shallowRef } from "vue";
import type {
  PlannedMuscleContributor,
  PlannedMuscleFrequency,
  PlannedMuscleTone,
  PlannedMuscleVolumeItem,
} from "@/modules/aiCoach/domain";
import { formatDurationSeconds, type MuscleGroup } from "@/modules/sharedKernel/presentation";
import AnatomicalMuscleMap, {
  type AnatomicalMuscleNodeDisplay,
} from "@/shared/presentation/components/AnatomicalMuscleMap.vue";
import MuscleVolumeBar from "@/shared/presentation/components/MuscleVolumeBar.vue";
import {
  MUSCLE_MAP_PALETTE,
  type MuscleMapToneStyle,
} from "@/shared/presentation/components/muscleMapPalette";
import UiBadge from "@/shared/presentation/components/ui/UiBadge.vue";
import { t } from "@/shared/presentation/i18n";
import { formatContributionFactor, formatSetCount } from "@/shared/presentation/i18n/formatters";

const { muscles, isDeloadOverlay = false } = defineProps<{
  muscles: Record<MuscleGroup, PlannedMuscleVolumeItem>;
  isDeloadOverlay?: boolean;
}>();

const TONE_STYLES: Record<PlannedMuscleTone, MuscleMapToneStyle> = {
  unplanned: MUSCLE_MAP_PALETTE.dim,
  low: MUSCLE_MAP_PALETTE.subtle,
  maintain_met: MUSCLE_MAP_PALETTE.emeraldSoft,
  below_MEV: MUSCLE_MAP_PALETTE.light,
  at_MEV: MUSCLE_MAP_PALETTE.emerald,
  at_MAV: MUSCLE_MAP_PALETTE.primary,
  approaching_MRV: MUSCLE_MAP_PALETTE.orange,
  above_MRV: MUSCLE_MAP_PALETTE.red,
  deload: MUSCLE_MAP_PALETTE.orangeSoft,
};

function formatFrequency(freq: PlannedMuscleFrequency, effectiveSets: number): string {
  if (freq.totalPerWeek <= 0) {
    return effectiveSets > 0
      ? t("plan.volumeDetail.frequencyLowIndirect")
      : t("plan.volumeDetail.frequencyNotPlanned");
  }
  const hasDirect = freq.directPerWeek > 0;
  const hasIndirect = freq.indirectOnlyPerWeek > 0;

  if (hasDirect && hasIndirect) {
    const isAvg =
      !Number.isInteger(freq.directPerWeek) || !Number.isInteger(freq.indirectOnlyPerWeek);
    return t(isAvg ? "plan.volumeDetail.frequencyAvgMixed" : "plan.volumeDetail.frequencyMixed", {
      direct: formatSetCount(freq.directPerWeek),
      indirect: formatSetCount(freq.indirectOnlyPerWeek),
    });
  }
  if (hasDirect) {
    const key = Number.isInteger(freq.directPerWeek)
      ? "plan.volumeDetail.frequencyDirectOnly"
      : "plan.volumeDetail.frequencyAvgDirectOnly";
    return t(key, { count: formatSetCount(freq.directPerWeek) });
  }
  const key = Number.isInteger(freq.indirectOnlyPerWeek)
    ? "plan.volumeDetail.frequencyIndirectOnly"
    : "plan.volumeDetail.frequencyAvgIndirectOnly";
  return t(key, { count: formatSetCount(freq.indirectOnlyPerWeek) });
}

function formatContributorTarget(ex: PlannedMuscleContributor): string {
  const setsLabel = t("plan.volumeDetail.setsCount", { sets: ex.sets }, ex.sets);
  if (ex.targetMetric === "duration" && ex.targetDurationSeconds != null) {
    return `${setsLabel} · ${formatDurationSeconds(ex.targetDurationSeconds)}`;
  }
  if (ex.targetMetric === "distance" && ex.targetDistanceMeters != null) {
    return `${setsLabel} · ${ex.targetDistanceMeters} m`;
  }
  return setsLabel;
}

const selectedMuscle = shallowRef<MuscleGroup | null>(null);

const subtitle = computed(() =>
  isDeloadOverlay ? t("plan.volumeMapDeloadSubtitle") : t("plan.volumeMapSubtitle"),
);

const mapNodes = computed<Partial<Record<MuscleGroup, AnatomicalMuscleNodeDisplay>>>(() => {
  const result: Partial<Record<MuscleGroup, AnatomicalMuscleNodeDisplay>> = {};
  const unit = t("common.setsPerWeek");
  for (const [key, item] of Object.entries(muscles) as Array<
    [MuscleGroup, PlannedMuscleVolumeItem]
  >) {
    const style = TONE_STYLES[item.tone];
    result[key] = {
      dotColor: style.dotColor,
      labelColor: style.labelColor,
      isActive: style.isActive,
      pulse: style.pulse,
      valueText: formatSetCount(item.effectiveSets),
      valueUnitText: unit,
    };
  }
  return result;
});

const selectedItem = computed<PlannedMuscleVolumeItem | null>(() =>
  selectedMuscle.value ? (muscles[selectedMuscle.value] ?? null) : null,
);

const selectedToneStyle = computed<MuscleMapToneStyle>(() =>
  selectedItem.value ? TONE_STYLES[selectedItem.value.tone] : TONE_STYLES.unplanned,
);

const weekSpanText = computed<string | null>(() => {
  const span = selectedItem.value?.weekSpan;
  if (!span) return null;
  return span.byWeek
    .map((w) =>
      t("plan.volumeDetail.weekSpan", {
        week: w.weekNumber,
        sets: formatSetCount(w.effectiveSets),
      }),
    )
    .join(" · ");
});

function formatReductionPct(pct: number): string {
  return pct < 0 ? `−${Math.abs(pct)}%` : `${pct}%`;
}

const contributorGroups = computed(() => {
  const item = selectedItem.value;
  if (!item) return [];
  if (item.contributors.isIdenticalAcrossWeeks) {
    return [
      {
        key: "all",
        weekLabel: null as string | null,
        effectiveSets: null as number | null,
        exercises: item.contributors.exercises,
      },
    ];
  }
  return item.contributors.byWeek.map((weekGroup) => ({
    key: `week-${weekGroup.weekNumber}`,
    weekLabel: t("plan.weekLabel", { week: weekGroup.weekNumber }),
    effectiveSets: weekGroup.effectiveSets,
    exercises: weekGroup.exercises,
  }));
});
</script>

<template>
  <AnatomicalMuscleMap
    v-model:selected-muscle="selectedMuscle"
    :subtitle="subtitle"
    :nodes="mapNodes"
    :reset-key="isDeloadOverlay"
    compact
  >
    <template #callout-prefix="{ muscle }">
      <span
        v-if="muscles[muscle]?.priority === 'focus' || muscles[muscle]?.priority === 'maintain'"
        :data-testid="`priority-dot-${muscle}`"
        aria-hidden="true"
        class="w-1.5 h-1.5 rounded-full shrink-0"
        :class="muscles[muscle]?.priority === 'focus' ? 'bg-primary' : 'bg-orange-400'"
      />
    </template>

    <template #detail-header-actions>
      <div v-if="selectedItem" class="flex items-center gap-2">
        <UiBadge
          v-if="selectedItem.priority === 'focus'"
          variant="info"
          class="uppercase tracking-wider"
        >
          {{ t("plan.priorityFocus") }}
        </UiBadge>
        <UiBadge
          v-else-if="selectedItem.priority === 'maintain'"
          variant="warning"
          class="uppercase tracking-wider"
        >
          {{ t("plan.priorityMaintain") }}
        </UiBadge>
        <UiBadge :variant="selectedToneStyle.badge">
          {{ t(`plan.tones.${selectedItem.tone}`) }}
        </UiBadge>
      </div>
    </template>

    <template #detail-body>
      <div v-if="selectedItem" data-testid="planned-muscle-sheet-body" class="flex flex-col">
        <!-- Volume Section (Deload Comparison vs. Regular Landmarks) -->
        <div class="px-6 py-5 border-b border-white/5 space-y-3">
          <template v-if="isDeloadOverlay && selectedItem.deloadComparison">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2 text-sm font-bold text-foreground">
                <BarChart2 class="w-4 h-4 text-orange-400/80" />
                <span>{{ t("plan.volumeDetail.deloadTitle") }}</span>
              </div>
              <span class="text-xs font-bold tabular-nums text-orange-400">
                {{
                  t("plan.volumeDetail.effectiveSetsPerWeek", {
                    sets: formatSetCount(selectedItem.effectiveSets),
                  })
                }}
              </span>
            </div>

            <div
              class="rounded-xl border border-orange-500/20 bg-orange-500/10 p-3 flex flex-col gap-2"
            >
              <div class="flex items-center justify-between gap-2 text-xs tabular-nums">
                <span class="font-semibold text-foreground/90">
                  {{
                    t("plan.volumeDetail.deloadBaseComparison", {
                      base: formatSetCount(selectedItem.deloadComparison.baseEffectiveSets),
                    })
                  }}
                </span>
                <span
                  v-if="selectedItem.deloadComparison.reductionPct !== null"
                  class="font-bold text-orange-400 shrink-0"
                >
                  {{ formatReductionPct(selectedItem.deloadComparison.reductionPct) }}
                </span>
              </div>
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="font-medium text-muted-foreground">
                  {{ t("plan.volumeDetail.directLabel") }}:
                  <span class="font-bold text-foreground/90 tabular-nums">{{
                    formatSetCount(selectedItem.directSets)
                  }}</span>
                  · {{ t("plan.volumeDetail.indirectLabel") }}:
                  <span class="font-bold text-foreground/90 tabular-nums">{{
                    formatSetCount(selectedItem.indirectSets)
                  }}</span>
                </span>
                <span class="font-bold text-orange-400 tabular-nums shrink-0">
                  {{
                    t("plan.volumeDetail.deloadTargetRpe", {
                      rpe: formatSetCount(selectedItem.deloadComparison.targetRpe),
                    })
                  }}
                </span>
              </div>
              <span
                v-if="weekSpanText"
                class="text-xs font-medium text-muted-foreground tabular-nums"
              >
                {{ weekSpanText }}
              </span>
            </div>

            <p class="text-xs font-medium text-muted-foreground">
              {{ t("plan.volumeDetail.deloadNote") }}
            </p>
          </template>

          <template v-else>
            <div class="flex items-center justify-between mb-1">
              <div class="flex items-center gap-2 text-sm font-bold text-foreground">
                <BarChart2 class="w-4 h-4 text-muted-foreground/70" />
                <span>{{ t("muscles.volume") }}</span>
              </div>
              <span class="text-xs font-bold tabular-nums" :class="selectedToneStyle.barText">
                {{
                  t("plan.volumeDetail.effectiveSetsPerWeek", {
                    sets: formatSetCount(selectedItem.effectiveSets),
                  })
                }}
              </span>
            </div>

            <MuscleVolumeBar
              :sets="selectedItem.effectiveSets"
              :targets="selectedItem.resolvedLandmarks"
              :fill-class="selectedToneStyle.barFill"
            />

            <!-- Direct vs. Indirect breakdown + Week Span -->
            <div class="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs tabular-nums">
              <div class="flex items-center gap-3">
                <span class="font-medium text-muted-foreground">
                  {{ t("plan.volumeDetail.directLabel") }}:
                  <span class="font-bold text-foreground/90">{{
                    formatSetCount(selectedItem.directSets)
                  }}</span>
                </span>
                <span class="font-medium text-muted-foreground">
                  {{ t("plan.volumeDetail.indirectLabel") }}:
                  <span class="font-bold text-foreground/90">{{
                    formatSetCount(selectedItem.indirectSets)
                  }}</span>
                </span>
              </div>
              <span v-if="weekSpanText" class="font-medium text-muted-foreground">
                {{ weekSpanText }}
              </span>
            </div>
          </template>
        </div>

        <!-- Planned Frequency Row -->
        <div class="flex items-center justify-between px-6 py-4 border-b border-white/5">
          <div class="flex items-center gap-2 text-sm font-bold text-foreground">
            <CalendarDays class="w-4 h-4 text-muted-foreground/70" />
            <span>{{ t("muscles.frequency") }}</span>
          </div>
          <span class="text-xs font-bold tabular-nums text-foreground/85 text-right">
            {{ formatFrequency(selectedItem.frequency, selectedItem.effectiveSets) }}
          </span>
        </div>

        <!-- Contributing Exercises Section -->
        <div class="px-6 py-5 pb-8 space-y-3">
          <div class="flex items-center gap-2 text-sm font-bold text-foreground">
            <Dumbbell class="w-4 h-4 text-muted-foreground/70" />
            <span>{{ t("plan.volumeDetail.exercisesHeading") }}</span>
          </div>

          <div class="flex flex-col gap-3">
            <div v-for="group in contributorGroups" :key="group.key" class="space-y-2">
              <div
                v-if="group.weekLabel"
                class="flex items-center justify-between text-micro text-muted-foreground px-1"
              >
                <span>{{ group.weekLabel }}</span>
                <span v-if="group.effectiveSets !== null" class="tabular-nums">{{
                  t("plan.volumeDetail.effectiveSetsShort", {
                    sets: formatSetCount(group.effectiveSets),
                  })
                }}</span>
              </div>

              <div
                v-if="group.exercises.length > 0"
                class="flex flex-col divide-y divide-white/5 rounded-xl bg-white/5 border border-white/5 px-3"
              >
                <div
                  v-for="(ex, idx) in group.exercises"
                  :key="`${group.key}-${ex.exerciseName}-${ex.role}-${idx}`"
                  class="py-2.5 flex items-center justify-between gap-3"
                >
                  <div class="min-w-0">
                    <p class="text-xs font-semibold text-foreground/95 truncate">
                      {{ ex.exerciseName }}
                    </p>
                    <p class="text-micro text-muted-foreground mt-0.5">
                      {{
                        ex.role === "primary"
                          ? t("plan.volumeDetail.rolePrimary")
                          : t("plan.volumeDetail.roleSecondary", {
                              factor: formatContributionFactor(ex.contribution),
                            })
                      }}
                    </p>
                  </div>
                  <div class="text-right shrink-0 tabular-nums">
                    <p class="text-xs font-bold text-foreground/90">
                      {{ formatContributorTarget(ex) }}
                    </p>
                    <p
                      v-if="ex.role === 'secondary'"
                      class="text-micro text-muted-foreground mt-0.5"
                    >
                      {{
                        t("plan.volumeDetail.effContribution", {
                          sets: formatSetCount(ex.effectiveSets),
                        })
                      }}
                    </p>
                  </div>
                </div>
              </div>

              <p v-else class="text-xs font-medium text-muted-foreground/60 px-1">
                {{ t("plan.volumeDetail.noExercisesPlanned") }}
              </p>
            </div>
          </div>
        </div>
      </div>
    </template>
  </AnatomicalMuscleMap>
</template>
