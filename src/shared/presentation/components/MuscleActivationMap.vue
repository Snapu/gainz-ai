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
import { computed, shallowRef } from "vue";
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
import AnatomicalMuscleMap, { type AnatomicalMuscleNodeDisplay } from "./AnatomicalMuscleMap.vue";
import MuscleVolumeBar from "./MuscleVolumeBar.vue";
import { MUSCLE_MAP_PALETTE, type MuscleMapToneStyle } from "./muscleMapPalette";
import UiBadge from "./ui/UiBadge.vue";

const props = defineProps<{
  muscleGroups: Partial<Record<MuscleGroup, MuscleGroupInsight>>;
  resolvedLandmarks?: Partial<Record<MuscleGroup, VolumeLandmarks>>;
}>();

const LANDMARK_STYLES: Record<VolumeLandmark, MuscleMapToneStyle> = {
  detraining: MUSCLE_MAP_PALETTE.muted,
  below_MEV: MUSCLE_MAP_PALETTE.light,
  at_MEV: MUSCLE_MAP_PALETTE.emerald,
  at_MAV: MUSCLE_MAP_PALETTE.primary,
  approaching_MRV: MUSCLE_MAP_PALETTE.orange,
  above_MRV: MUSCLE_MAP_PALETTE.red,
};

function getLandmarkStyle(landmark?: VolumeLandmark): MuscleMapToneStyle {
  return landmark ? LANDMARK_STYLES[landmark] : MUSCLE_MAP_PALETTE.neutral;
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

const selectedMuscle = shallowRef<MuscleGroup | null>(null);

const mapNodes = computed<Partial<Record<MuscleGroup, AnatomicalMuscleNodeDisplay>>>(() => {
  const result: Partial<Record<MuscleGroup, AnatomicalMuscleNodeDisplay>> = {};
  const allGroups = Object.keys(VOLUME_LANDMARKS) as MuscleGroup[];
  const unit = t("common.setsPerWeek");
  for (const name of allGroups) {
    const status = props.muscleGroups[name];
    const style = getLandmarkStyle(status?.landmark);
    result[name] = {
      dotColor: style.dotColor,
      labelColor: style.labelColor,
      isActive: style.isActive,
      pulse: style.pulse,
      valueText: status?.isoWeekSets != null ? status.isoWeekSets.toFixed(0) : "0",
      valueUnitText: unit,
    };
  }
  return result;
});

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
  const staticBarLandmark = classifyStaticLandmark(roundedIsoWeekSets, targets);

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
    roundedIsoWeekSets,
    staticBarLandmark,
    volumeContextNote,
    frequencyPerWeek: status?.frequencyPerWeek ?? 0,
    hoursSinceLastTrained: status?.hoursSinceLastTrained ?? null,
    recoveryReady: status?.recoveryReady ?? true,
    targets,
    recoveryHours,
  };
});
</script>

<template>
  <AnatomicalMuscleMap
    v-model:selected-muscle="selectedMuscle"
    :title="t('insights.muscleGroupsTitle')"
    :subtitle="t('insights.muscleGroupsSubtitle')"
    :nodes="mapNodes"
  >
    <template #callout-icon="{ muscle }">
      <Hourglass
        v-if="props.muscleGroups[muscle] && !props.muscleGroups[muscle]?.recoveryReady"
        class="w-3 h-3 shrink-0 text-orange-400"
      />
    </template>

    <template #callout-suffix="{ muscle }">
      <TrendingUp
        v-if="props.muscleGroups[muscle]?.volumeTrend === 'up'"
        class="w-3.5 h-3.5 opacity-80"
      />
      <TrendingDown
        v-else-if="props.muscleGroups[muscle]?.volumeTrend === 'down'"
        class="w-3.5 h-3.5 opacity-80"
      />
      <ArrowRight
        v-else-if="
          props.muscleGroups[muscle]?.volumeTrend === 'flat' &&
          Math.round(props.muscleGroups[muscle]?.isoWeekSets ?? 0) > 0
        "
        class="w-3.5 h-3.5 opacity-80"
      />
    </template>

    <template #detail-header-actions>
      <UiBadge v-if="selectedDetail" :variant="getLandmarkStyle(selectedDetail.landmark).badge">
        {{ getLandmarkLabel(selectedDetail.landmark) }}
      </UiBadge>
    </template>

    <template #detail-body>
      <template v-if="selectedDetail">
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

          <MuscleVolumeBar
            :sets="selectedDetail.roundedIsoWeekSets"
            :targets="selectedDetail.targets"
            :fill-class="getLandmarkStyle(selectedDetail.staticBarLandmark).barFill"
          />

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
            <div
              class="flex items-center gap-1 text-xs font-bold"
              :class="selectedDetail.recoveryReady ? 'text-emerald-400' : 'text-orange-400'"
            >
              <CheckCircle2 v-if="selectedDetail.recoveryReady" class="w-3.5 h-3.5" />
              <Hourglass v-else class="w-3.5 h-3.5" />
              <span>{{
                selectedDetail.recoveryReady
                  ? t("muscles.readyToTrain")
                  : t("muscles.stillRecovering")
              }}</span>
            </div>
          </div>
          <template v-if="selectedDetail.hoursSinceLastTrained !== null">
            <div class="h-2 bg-white/10 rounded-full overflow-hidden">
              <div
                class="h-full rounded-full transition-all duration-300"
                :class="selectedDetail.recoveryReady ? 'bg-emerald-500' : 'bg-orange-500'"
                :style="{
                  width:
                    Math.min(
                      100,
                      (selectedDetail.hoursSinceLastTrained / selectedDetail.recoveryHours) * 100,
                    ) + '%',
                }"
              />
            </div>
            <div
              class="flex justify-between text-xs font-medium text-muted-foreground/60 tabular-nums mt-1"
            >
              <template v-if="!selectedDetail.recoveryReady">
                <span class="text-orange-400/80">{{
                  t("muscles.hoursRemaining", {
                    hours: Math.max(
                      0,
                      Math.round(
                        selectedDetail.recoveryHours - selectedDetail.hoursSinceLastTrained,
                      ),
                    ),
                  })
                }}</span>
                <span>{{
                  t("muscles.hoursTarget", { hours: Math.round(selectedDetail.recoveryHours) })
                }}</span>
              </template>
              <template v-else>
                <span class="text-emerald-400/80">{{ t("muscles.recovered") }}</span>
                <span>{{ formatRecoveryElapsed(selectedDetail.hoursSinceLastTrained) }}</span>
              </template>
            </div>
          </template>
          <p v-else class="text-xs font-medium text-muted-foreground/40 italic">
            {{ t("muscles.notTrainedRecently") }}
          </p>
        </div>

        <!-- Frequency Row -->
        <div class="flex items-center justify-between px-6 py-5 pb-8">
          <div class="flex items-center gap-2 text-sm font-bold text-foreground">
            <CalendarDays class="w-4 h-4 text-muted-foreground/70" />
            <span>{{ t("muscles.frequency") }}</span>
          </div>
          <span class="text-xs font-bold tabular-nums text-foreground/80">
            {{
              selectedDetail.frequencyPerWeek > 0
                ? t("muscles.timesPerWeek", { count: selectedDetail.frequencyPerWeek })
                : t("muscles.notYetTrained")
            }}
          </span>
        </div>
      </template>
    </template>
  </AnatomicalMuscleMap>
</template>
