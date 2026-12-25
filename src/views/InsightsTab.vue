<script setup lang="ts">
import { ArrowRight, TrendingDown, TrendingUp, X } from "@lucide/vue";
import { ref } from "vue";
import { DeloadEndSheet } from "@/modules/deload/presentation";
import { useInsightsTabViewModel } from "@/modules/trainingInsights/presentation";
import LoadTrendChart from "@/shared/presentation/components/LoadTrendChart.vue";
import MuscleActivationMap from "@/shared/presentation/components/MuscleActivationMap.vue";
import UserProgressCard from "@/shared/presentation/components/UserProgressCard.vue";
import UiBadge from "@/shared/presentation/components/ui/UiBadge.vue";
import UiBottomSheet from "@/shared/presentation/components/ui/UiBottomSheet.vue";
import UiButton from "@/shared/presentation/components/ui/UiButton.vue";
import UiCard from "@/shared/presentation/components/ui/UiCard.vue";
import { t } from "@/shared/presentation/i18n";
import { formatMediumDate, formatNumber } from "@/shared/presentation/i18n/formatters";

const {
  userProgress,
  insights,
  fatigueStatus,
  fatigueWeekRows,
  allExerciseMetrics,
  exerciseStatusNote,
  topImprovingExercises,
  attentionRequiredExercises,
  deloadFooterState,
  deloadDaysRemaining,
  deloadProgressPercent,
  deloadCurrentDay,
  canCompleteDeloadEarly,
  accumulatedWeeks,
  thresholdWeeks,
  startReactiveDeload,
  startProactiveDeload,
  startManualDeload,
  snoozeDeloadCheckIn,
  completeDeloadEarly,
  cancelDeload,
  buildNewMesocycleWithCoach,
  dismissPostDeloadTransition,
} = useInsightsTabViewModel();

const isAllExercisesOpen = ref(false);
const isEndDeloadSheetOpen = ref(false);
</script>

<template>
  <div class="h-full bg-background flex flex-col relative overflow-hidden">
    <main class="flex-1 w-full max-w-2xl mx-auto px-4 pt-4 pb-28 overflow-y-auto overscroll-y-contain no-scrollbar flex flex-col gap-5">

      <!-- ── Section: Level & Rank Hero ── -->
      <section class="w-full">
        <UserProgressCard 
          v-if="userProgress"
          :progress="userProgress" 
          class="w-full"
        />
      </section>

      <!-- ── Section: Readiness & Workload Telemetry (Unified) ── -->
      <section class="w-full">
        <UiCard class="p-4 overflow-visible flex flex-col gap-4">
          <!-- Header -->
          <div class="flex items-start justify-between gap-2">
            <div>
              <h3 class="text-sm font-bold text-foreground">{{ t("insights.trainingLoadTitle") }}</h3>
              <p class="text-xs text-muted-foreground mt-0.5">{{ t("insights.trainingLoadSubtitle") }}</p>
            </div>
            <UiBadge
              class="uppercase tracking-wider"
              :variant="insights.phase === 'Deload' ? 'warning' : insights.phase === 'Build' ? 'info' : insights.phase === 'Maintain' ? 'success' : 'neutral'"
            >
              {{ t(`insights.phases.${insights.phase.toLowerCase()}`) }}
            </UiBadge>
          </div>

          <!-- 4-Week EWMA Load Trend Chart -->
          <LoadTrendChart
            :points="fatigueWeekRows"
            :has-sufficient-history="insights.fatigue.hasSufficientHistory"
          />

          <!-- Unified Fatigue & Deload Footer Slot -->
          <div
            v-if="deloadFooterState === 'ready'"
            data-testid="insights-deload-ready-banner"
            class="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 flex flex-col gap-2"
          >
            <div class="min-w-0">
              <p class="text-micro text-emerald-400 font-bold uppercase tracking-wider">
                {{ t("deload.readyToCompleteTitle", { day: deloadCurrentDay }) }}
              </p>
              <p class="text-xs font-medium text-foreground/80 mt-0.5">
                {{ t("deload.readyToCompleteDesc") }}
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <UiButton
                variant="default"
                size="xs"
                data-testid="insights-complete-deload-btn"
                class="active:scale-95"
                @click="completeDeloadEarly"
              >
                {{ t("deload.completeButton") }}
              </UiButton>
              <UiButton
                variant="ghost"
                size="xs"
                data-testid="insights-discard-deload-btn"
                class="text-muted-foreground active:scale-95"
                @click="isEndDeloadSheetOpen = true"
              >
                {{ t("deload.discardDeload") }}
              </UiButton>
            </div>
          </div>

          <div
            v-else-if="deloadFooterState === 'active'"
            data-testid="insights-active-deload-banner"
            class="rounded-xl border border-orange-500/20 bg-orange-500/10 p-3"
          >
            <div class="flex justify-between items-center mb-2 gap-2">
              <div class="min-w-0">
                <p class="text-micro text-orange-400 font-bold uppercase tracking-wider">{{ t("deload.activeTitle") }}</p>
                <p class="text-xs font-medium text-foreground/80 mt-0.5">
                  {{
                    t("deload.daysRemaining", {
                      days: deloadDaysRemaining,
                      date: insights.deloadEndsAt
                        ? formatMediumDate(new Date(insights.deloadEndsAt))
                        : t("common.notAvailable"),
                    })
                  }}
                </p>
              </div>
              <UiButton
                variant="ghost"
                size="sm"
                data-testid="insights-end-deload-btn"
                class="text-xs text-orange-400 border border-orange-500/20 hover:bg-white/10 h-7 px-2.5 active:scale-95 shrink-0"
                @click="isEndDeloadSheetOpen = true"
              >
                {{ t("deload.endButton") }}
              </UiButton>
            </div>
            <div class="h-1.5 rounded-full bg-orange-900/30 overflow-hidden">
              <div class="h-full rounded-full bg-orange-400/80 transition-all duration-300" :style="{ width: `${deloadProgressPercent}%` }"></div>
            </div>
          </div>

          <div
            v-else-if="deloadFooterState === 'reactive'"
            data-testid="insights-reactive-deload-banner"
            class="rounded-xl border border-orange-500/20 bg-orange-500/10 p-3 flex flex-col gap-3"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="flex flex-col">
                <span class="text-micro text-orange-400 font-bold uppercase tracking-wider">{{ t("deload.reactiveAlertTitle") }}</span>
                <span class="text-xs font-medium text-foreground/80 mt-0.5">{{ t("deload.reactiveAlertDesc") }}</span>
              </div>
              <UiBadge variant="warning" class="uppercase tracking-wider shrink-0">
                {{ t("insights.highLoad") }}
              </UiBadge>
            </div>
            <div class="flex items-center gap-2">
              <UiButton
                variant="default"
                size="xs"
                data-testid="insights-start-reactive-deload-btn"
                class="active:scale-95"
                @click="startReactiveDeload"
              >
                {{ t("deload.startDeload") }}
              </UiButton>
            </div>
          </div>

          <div
            v-else-if="deloadFooterState === 'proactive'"
            data-testid="insights-proactive-deload-banner"
            class="rounded-xl border border-primary/20 bg-primary/10 p-3 flex flex-col gap-3"
          >
            <div class="flex flex-col">
              <span class="text-micro text-primary font-bold uppercase tracking-wider">
                {{ t("deload.proactiveCheckInTitle", { weeks: accumulatedWeeks }) }}
              </span>
              <span class="text-xs font-medium text-foreground/80 mt-0.5">
                {{ t("deload.proactiveCheckInDesc", { weeks: accumulatedWeeks, threshold: thresholdWeeks }) }}
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <UiButton
                variant="default"
                size="xs"
                data-testid="insights-start-proactive-deload-btn"
                class="active:scale-95"
                @click="startProactiveDeload"
              >
                {{ t("deload.startDeload") }}
              </UiButton>
              <UiButton
                variant="secondary"
                size="xs"
                data-testid="insights-snooze-deload-btn"
                class="active:scale-95"
                @click="snoozeDeloadCheckIn"
              >
                {{ t("deload.snoozeCheckIn") }}
              </UiButton>
            </div>
          </div>

          <div
            v-else-if="deloadFooterState === 'post-deload'"
            data-testid="insights-post-deload-transition"
            class="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 flex flex-col gap-3"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="text-micro text-emerald-400 font-bold uppercase tracking-wider">
                  {{ t("deload.transitionTitle") }}
                </p>
                <p class="text-xs font-medium text-foreground/80 mt-0.5">
                  {{ t("deload.transitionDesc") }}
                </p>
              </div>
              <button
                type="button"
                :aria-label="t('common.close')"
                class="rounded-full p-2.5 bg-white/5 hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95 text-muted-foreground shrink-0"
                @click="dismissPostDeloadTransition"
              >
                <X class="w-3.5 h-3.5" />
              </button>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <UiButton
                variant="secondary"
                size="xs"
                class="active:scale-95"
                @click="buildNewMesocycleWithCoach"
              >
                {{ t("deload.buildNewMesocycle") }}
              </UiButton>
            </div>
          </div>

          <div
            v-else
            data-testid="insights-fatigue-footer"
            class="pt-3 border-t border-white/5 flex items-center justify-between gap-3"
          >
            <div class="flex items-center gap-2 min-w-0">
              <span class="w-2 h-2 rounded-full shrink-0" :class="fatigueStatus.dotClass"></span>
              <span class="text-xs font-semibold text-muted-foreground truncate">
                {{ t("insights.fatigueLabel") }}:
                <span class="font-bold ml-1" :class="fatigueStatus.toneClass">{{ fatigueStatus.label }}</span>
              </span>
            </div>
            <UiButton
              variant="secondary"
              size="xs"
              data-testid="insights-manual-deload-btn"
              class="active:scale-95 shrink-0"
              @click="startManualDeload"
            >
              {{ t("deload.startDeload") }}
            </UiButton>
          </div>
        </UiCard>
      </section>

      <!-- ── Section: Muscle Workload ── -->
      <section>
        <UiCard class="p-4 overflow-visible">
          <div>
            <div class="flex items-center justify-between gap-2 mb-3">
              <div>
                <h3 class="text-sm font-bold text-foreground">{{ t("insights.muscleWorkloadTitle") }}</h3>
                <p class="text-xs text-muted-foreground mt-0.5 line-clamp-1">{{ t("insights.muscleWorkloadSubtitle") }}</p>
              </div>
            </div>
            <div class="overflow-hidden rounded-xl">
              <MuscleActivationMap :muscle-groups="insights.muscleGroups" />
            </div>
          </div>
        </UiCard>
      </section>

      <!-- ── Section: Exercise Highlights ── -->
      <section>
        <UiCard class="p-4 overflow-visible">
          <div class="flex items-center justify-between mb-3">
            <div>
              <h3 class="text-sm font-bold text-foreground">{{ t("insights.strengthTrendsTitle") }}</h3>
              <p class="text-xs text-muted-foreground mt-0.5 line-clamp-1">{{ t("insights.strengthTrendsSubtitle") }}</p>
            </div>
            <UiButton variant="secondary" size="xs" @click="isAllExercisesOpen = true">
              {{ t("insights.viewAll", { count: allExerciseMetrics.length }) }}
            </UiButton>
          </div>

          <!-- Highlight Lists -->
          <div class="flex flex-col gap-4">
            <div v-if="topImprovingExercises.length > 0" class="flex flex-col gap-2">
              <h4 class="text-micro text-muted-foreground tracking-widest px-1">{{ t("insights.topProgress") }}</h4>
              <div class="flex flex-col divide-y divide-white/5">
                <div v-for="metric in topImprovingExercises" :key="metric.name" class="flex items-center justify-between py-2.5 px-1 hover:bg-white/5 transition-colors">
                  <div class="flex flex-col min-w-0 mr-3">
                    <p class="text-sm font-semibold text-foreground/90 truncate">{{ metric.name }}</p>
                    <div class="flex items-center gap-2 mt-0.5">
                      <span class="text-micro text-muted-foreground/60">{{ metric.unit === 'reps' ? t('insights.estMaxReps') : t('insights.est1RM') }}</span>
                      <span class="text-xs font-bold text-foreground tabular-nums">{{ metric.unit === 'reps' ? Math.round(metric.e1rm) : formatNumber(metric.e1rm, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }}</span>
                    </div>
                  </div>
                  <UiBadge variant="success" class="flex items-center gap-1 tabular-nums font-bold">
                    <TrendingUp class="w-3 h-3" />
                    +{{ metric.deltaPct }}%
                  </UiBadge>
                </div>
              </div>
            </div>

            <div v-if="attentionRequiredExercises.length > 0" class="flex flex-col gap-2">
              <h4 class="text-micro text-muted-foreground tracking-widest px-1">{{ t("insights.needsAttention") }}</h4>
              <div class="flex flex-col divide-y divide-white/5">
                <div v-for="metric in attentionRequiredExercises" :key="metric.name" class="flex items-center justify-between py-2.5 px-1 hover:bg-white/5 transition-colors">
                  <div class="flex flex-col min-w-0 mr-3">
                    <p class="text-sm font-semibold text-foreground/90 truncate">{{ metric.name }}</p>
                    <div class="flex items-center gap-2 mt-0.5">
                      <span class="text-micro text-muted-foreground/60">{{ metric.unit === 'reps' ? t('insights.estMaxReps') : t('insights.est1RM') }}</span>
                      <span class="text-xs font-bold text-foreground tabular-nums">{{ metric.unit === 'reps' ? Math.round(metric.e1rm) : formatNumber(metric.e1rm, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }}</span>
                    </div>
                  </div>
                  <UiBadge :variant="metric.status === 'plateau' ? 'warning' : 'danger'" class="flex items-center gap-1 tabular-nums font-bold">
                    <ArrowRight v-if="metric.status === 'plateau'" class="w-3 h-3" />
                    <TrendingDown v-else class="w-3 h-3" />
                    {{ metric.status === 'plateau' ? t('insights.plateau') : metric.deltaPct + '%' }}
                  </UiBadge>
                </div>
              </div>
            </div>

            <div v-if="topImprovingExercises.length === 0 && attentionRequiredExercises.length === 0" class="text-xs text-muted-foreground py-6 text-center bg-white/5 rounded-xl border border-white/5">
              {{ t("insights.noTrendsYet") }}
            </div>
          </div>
        </UiCard>
      </section>

    </main>

    <UiBottomSheet
      v-model:open="isAllExercisesOpen"
      :title="t('insights.allExercises')"
      :subtitle="exerciseStatusNote"
      header-border
      content-class="h-[85vh]"
    >
      <div class="flex-1 overflow-y-auto no-scrollbar pb-safe">
        <template v-if="allExerciseMetrics.length > 0">
          <template v-for="(metric, index) in allExerciseMetrics" :key="metric.name">
            <div 
              v-if="metric.isStale && (index === 0 || !allExerciseMetrics[index - 1].isStale)"
              class="px-6 py-2 bg-white/5 border-y border-white/5 text-micro text-muted-foreground/60 tracking-widest sticky top-0 z-10 backdrop-blur-md"
            >
              {{ t("insights.inactiveDivider") }}
            </div>
            <div
              class="px-6 py-3 border-b border-white/5 last:border-0 transition-colors hover:bg-white/5"
              :class="{ 'opacity-50': metric.isStale }"
            >
              <div class="flex items-center justify-between gap-3">
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2">
                    <p class="text-sm font-semibold text-foreground/90 truncate">{{ metric.name }}</p>
                    <div 
                      class="w-1.5 h-1.5 rounded-full shrink-0"
                      :class="{
                        'bg-orange-400': metric.status === 'plateau',
                        'bg-emerald-400': metric.status === 'improving',
                        'bg-red-400': metric.status === 'dropping',
                        'bg-white/20': metric.status === 'stable',
                      }"
                    ></div>
                  </div>
                  <div class="mt-1 flex items-center gap-2 text-xs font-medium text-foreground/50 truncate">
                    <span class="truncate max-w-[140px] sm:max-w-[200px]">
                      {{
                        metric.learnedMuscleGroups.length > 0
                          ? metric.learnedMuscleGroups.map((mg) => t(`muscles.${mg}`)).join(", ")
                          : t("insights.noMuscleTags")
                      }}
                    </span>
                    <span class="w-1 h-1 rounded-full bg-white/20 shrink-0"></span>
                    <span class="shrink-0 text-foreground/70">{{ metric.lastTrainedLabel }}</span>
                  </div>
                </div>

                <div class="shrink-0 flex items-center gap-3">
                  <div class="text-right flex flex-col items-end">
                    <p class="text-micro text-muted-foreground/60 mb-0.5">
                      {{ metric.unit === 'reps' ? t('insights.estMaxReps') : t('insights.est1RM') }}
                    </p>
                    <p class="text-sm font-bold tabular-nums text-foreground leading-none">
                      {{ metric.unit === 'reps' ? Math.round(metric.e1rm) : formatNumber(metric.e1rm, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }}
                    </p>
                  </div>
                  <!-- Delta Pill -->
                  <UiBadge 
                    class="w-[46px] justify-center shrink-0 h-6"
                    :variant="metric.deltaPct !== null && metric.deltaPct > 0 ? 'success' : metric.deltaPct !== null && metric.deltaPct < 0 ? 'danger' : 'surface'"
                  >
                    {{ metric.deltaPct === null ? "-" : `${metric.deltaPct > 0 ? "+" : ""}${metric.deltaPct}%` }}
                  </UiBadge>
                </div>
              </div>
            </div>
          </template>
        </template>
        <div
          v-else
          class="px-6 py-8 text-center text-xs text-foreground/55"
        >
          {{ t("insights.noExerciseStats") }}
        </div>
      </div>
    </UiBottomSheet>

    <DeloadEndSheet
      v-model:open="isEndDeloadSheetOpen"
      :can-complete-early="canCompleteDeloadEarly"
      @complete-early="completeDeloadEarly"
      @cancel-deload="cancelDeload"
    />
  </div>
</template>

<style scoped>
.no-scrollbar::-webkit-scrollbar {
  display: none;
}
.no-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
}
</style>
