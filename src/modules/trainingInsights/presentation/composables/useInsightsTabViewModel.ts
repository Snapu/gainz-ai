import { storeToRefs } from "pinia";
import { computed, onMounted, watch } from "vue";
import { useRouter } from "vue-router";
import { useAiOrchestratorStore } from "@/modules/aiCoach/presentation";
import { useBillingStore } from "@/modules/billing/presentation";
import { useDeloadStore } from "@/modules/deload/presentation";
import { useExerciseMuscleMapStore, useUserProgressStore } from "@/modules/platform/presentation";
import { useMetricsStore } from "@/modules/profile/presentation";
import { getLocalDayIndex, type MuscleGroup } from "@/modules/sharedKernel/domain";
import {
  type FatigueRiskLevel,
  normalizeExerciseName,
  resolveDeloadRecommendationKind,
  resolveFatigueRiskLevel,
  resolveVolumeLandmarks,
  useTrainingInsightsStore,
  VOLUME_LANDMARKS,
  type VolumeLandmarks,
} from "@/modules/trainingInsights/presentation";
import { t } from "@/shared/presentation/i18n";

const FATIGUE_STATUS_STYLES: Record<FatigueRiskLevel, { toneClass: string; dotClass: string }> = {
  low: { toneClass: "text-foreground/85", dotClass: "bg-emerald-400" },
  mild: { toneClass: "text-orange-400/80", dotClass: "bg-orange-400/80" },
  elevated: { toneClass: "text-orange-400", dotClass: "bg-orange-400" },
  high: { toneClass: "text-red-400", dotClass: "bg-red-400" },
};

type DeloadFooterState = "ready" | "active" | "reactive" | "proactive" | "post-deload" | "normal";

type ExerciseMetric = {
  name: string;
  e1rm: number;
  deltaPct: number | null;
  plateau: boolean;
  bestRPE: number | null;
  learnedMuscleGroups: string[];
  status: "plateau" | "improving" | "dropping" | "stable";
  lastLoggedAt: Date;
  lastTrainedLabel: string;
  isStale: boolean;
  unit: "kg" | "reps";
};

export function useInsightsTabViewModel() {
  const router = useRouter();
  const muscleMapStore = useExerciseMuscleMapStore();
  const userProgressStore = useUserProgressStore();
  const deloadStore = useDeloadStore();
  const orchestratorStore = useAiOrchestratorStore();
  const billingStore = useBillingStore();
  const trainingInsightsStore = useTrainingInsightsStore();
  const metricsStore = useMetricsStore();
  const { insights, effectiveNow } = storeToRefs(trainingInsightsStore);

  const userProgress = computed(() => userProgressStore.userProgress);
  const deloadDaysRemaining = computed(() => deloadStore.daysRemaining ?? 0);
  const deloadProgressPercent = computed(() => deloadStore.progressPercent ?? 0);
  const deloadCurrentDay = computed(() => deloadStore.currentDay);
  const canCompleteDeloadEarly = computed(() => deloadStore.canCompleteEarly);
  const isCoachLocked = computed(() => !billingStore.canUseCoach);

  const deloadFooterState = computed<DeloadFooterState>(() => {
    if (deloadStore.active) {
      return deloadStore.isReadyToComplete ? "ready" : "active";
    }
    const recommendation = resolveDeloadRecommendationKind(insights.value.fatigue, false);
    if (recommendation === "reactive") return "reactive";
    if (recommendation === "proactive") return "proactive";
    if (deloadStore.showPostDeloadTransition) return "post-deload";
    return "normal";
  });
  const accumulatedWeeks = computed(
    () => insights.value.fatigue.deloadCheckIn?.accumulatedWeeks ?? 0,
  );
  const thresholdWeeks = computed(() => insights.value.fatigue.deloadCheckIn?.thresholdWeeks ?? 6);

  function triggerDeload(fallback: "manual" | "accumulatedWeeks") {
    const fatigue = insights.value.fatigue;
    deloadStore.startDeload(
      fatigue.riskScore,
      fatigue.triggeredBy.length > 0 ? fatigue.triggeredBy : [fallback],
    );
  }

  function startReactiveDeload() {
    triggerDeload("manual");
  }

  function startProactiveDeload() {
    triggerDeload("accumulatedWeeks");
  }

  function startManualDeload() {
    triggerDeload("manual");
  }

  function snoozeDeloadCheckIn() {
    deloadStore.snoozeDeloadCheckIn();
  }

  function completeDeloadEarly() {
    deloadStore.completeDeloadEarly();
  }

  function cancelDeload() {
    deloadStore.cancelDeload();
  }

  function buildNewMesocycleWithCoach() {
    deloadStore.dismissPostDeloadTransition();
    if (!isCoachLocked.value) {
      void orchestratorStore.generateNewPlan();
    }
    void router.push({ name: "plan" });
  }

  function dismissPostDeloadTransition() {
    deloadStore.dismissPostDeloadTransition();
  }

  onMounted(() => {
    void orchestratorStore.classifyExercisesIfNeeded();
  });

  watch(
    [() => insights.value.muscleGroups, () => metricsStore.isLoading] as const,
    ([muscleGroups, isMetricsLoading]) => {
      if (isMetricsLoading) return;
      for (const [group, insight] of Object.entries(muscleGroups)) {
        if (!insight) continue;
        const muscle = group as MuscleGroup;

        // Pass the insight data + static population baseline to the Application layer (Store)
        // to orchestrate the domain policy evaluation and persistence without feedback loops.
        const baseline = VOLUME_LANDMARKS[muscle];
        metricsStore.evaluateInsight(
          muscle,
          {
            sets: insight.sets, // Use EWMA sets for discovery
            landmark: insight.landmark,
            trendStatus: insight.trendStatus,
            baseline: {
              mavLow: baseline.mavLow,
              mavHigh: baseline.mavHigh,
              mrv: baseline.mrv,
            },
          },
          effectiveNow.value,
        );
      }
    },
    { immediate: true, deep: true },
  );

  const fatigueStatus = computed(() => {
    const level = resolveFatigueRiskLevel(insights.value.fatigue.riskScore);
    return {
      label: t(`insights.fatigueLevels.${level}`),
      ...FATIGUE_STATUS_STYLES[level],
    };
  });

  const fatigueWeekRows = computed(() => {
    const loadWindow = insights.value.fatigue.loadWindow;
    return [
      {
        key: "weekMinus3",
        label: t("insights.weekRows.w3"),
        sets: loadWindow.sets.weekMinus3,
        tonnage: loadWindow.tonnage.weekMinus3,
      },
      {
        key: "weekMinus2",
        label: t("insights.weekRows.w2"),
        sets: loadWindow.sets.weekMinus2,
        tonnage: loadWindow.tonnage.weekMinus2,
      },
      {
        key: "weekMinus1",
        label: t("insights.weekRows.w1"),
        sets: loadWindow.sets.weekMinus1,
        tonnage: loadWindow.tonnage.weekMinus1,
      },
      {
        key: "current",
        label: t("insights.weekRows.current"),
        sets: loadWindow.sets.current,
        tonnage: loadWindow.tonnage.current,
      },
    ];
  });

  const allExerciseMetrics = computed((): ExerciseMetric[] => {
    // Build a map of exercise name to its latest loggedAt date
    const latestDates = new Map<string, number>();
    for (const log of trainingInsightsStore.allLogs) {
      const canonical = normalizeExerciseName(log.exerciseName);
      const time = log.loggedAt.getTime();
      const existing = latestDates.get(canonical) ?? 0;
      if (time > existing) {
        latestDates.set(canonical, time);
      }
    }

    const todayDayIndex = getLocalDayIndex(new Date());

    return Object.entries(insights.value.e1rm)
      .map(([name, data]) => {
        const trend = data.trend;
        const current = trend[trend.length - 1] ?? data.e1rm;
        const previous = trend.length >= 2 ? (trend[trend.length - 2] ?? null) : null;
        const deltaPct =
          previous && previous > 0 ? Math.round(((current - previous) / previous) * 100) : null;

        let status: ExerciseMetric["status"] = "stable";
        const isDeloading = insights.value.plateauPaused;

        if (data.plateau) {
          status = isDeloading ? "stable" : "plateau";
        } else if (deltaPct !== null && deltaPct >= 2) {
          status = "improving";
        } else if (deltaPct !== null && deltaPct <= -2) {
          status = isDeloading ? "stable" : "dropping";
        }

        const activation = muscleMapStore.resolveMuscleActivation(name);
        const learnedMuscleGroups = activation
          ? [activation.primaryMuscle, ...activation.secondaryMuscles.map((m) => m.muscleGroup)]
          : [];

        const canonical = normalizeExerciseName(name);
        const lastLogTime = latestDates.get(canonical) ?? 0;

        const daysAgo =
          lastLogTime > 0
            ? Math.max(0, todayDayIndex - getLocalDayIndex(new Date(lastLogTime)))
            : Number.POSITIVE_INFINITY;
        let lastTrainedLabel = "";
        if (daysAgo === 0) lastTrainedLabel = t("relativeTime.today");
        else if (daysAgo < 7) lastTrainedLabel = t("relativeTime.daysAgo", { count: daysAgo });
        else if (daysAgo < 28)
          lastTrainedLabel = t("relativeTime.weeksAgo", { count: Math.floor(daysAgo / 7) });
        else lastTrainedLabel = t("relativeTime.fourWeeksPlus");

        return {
          name,
          e1rm: current,
          deltaPct,
          plateau: data.plateau,
          bestRPE: data.bestRPE ?? null,
          learnedMuscleGroups: Array.from(new Set(learnedMuscleGroups)),
          status,
          lastLoggedAt: new Date(lastLogTime),
          lastTrainedLabel,
          isStale: daysAgo >= 28,
          unit: data.unit,
        };
      })
      .sort((a, b) => {
        return b.lastLoggedAt.getTime() - a.lastLoggedAt.getTime();
      });
  });

  const activeExerciseMetrics = computed(() => allExerciseMetrics.value.filter((m) => !m.isStale));

  const exerciseStatusNote = computed(() => {
    if (insights.value.plateauPaused) return t("insights.statusNote.deloadPaused");
    const plateaus = activeExerciseMetrics.value.filter((m) => m.status === "plateau").length;
    const improving = activeExerciseMetrics.value.filter((m) => m.status === "improving").length;
    if (plateaus === 0 && improving === 0) return t("insights.statusNote.none");
    const parts: string[] = [];
    if (improving > 0)
      parts.push(t("insights.statusNote.improving", { count: improving }, improving));
    if (plateaus > 0) parts.push(t("insights.statusNote.plateaus", { count: plateaus }, plateaus));
    return `${parts.join(", ")}.`;
  });

  const topImprovingExercises = computed(() => {
    return activeExerciseMetrics.value
      .filter((m) => m.status === "improving")
      .sort((a, b) => (b.deltaPct ?? 0) - (a.deltaPct ?? 0))
      .slice(0, 3);
  });

  const attentionRequiredExercises = computed(() => {
    return activeExerciseMetrics.value
      .filter((m) => m.status === "plateau" || m.status === "dropping")
      .sort((a, b) => {
        if (a.status === "dropping" && b.status !== "dropping") return -1;
        if (b.status === "dropping" && a.status !== "dropping") return 1;
        if (a.status === "dropping" && b.status === "dropping") {
          return (a.deltaPct ?? 0) - (b.deltaPct ?? 0);
        }
        return 0;
      })
      .slice(0, 3);
  });

  const resolvedMuscleLandmarks = computed<Partial<Record<MuscleGroup, VolumeLandmarks>>>(() => {
    const map: Partial<Record<MuscleGroup, VolumeLandmarks>> = {};
    for (const [group, metric] of Object.entries(metricsStore.metrics)) {
      if (!metric) continue;
      const muscle = group as MuscleGroup;
      if (insights.value.muscleGroups[muscle]) continue;
      map[muscle] = resolveVolumeLandmarks(muscle, metric, effectiveNow.value);
    }
    return map;
  });

  return {
    userProgress,
    insights,
    resolvedMuscleLandmarks,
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
    isCoachLocked,
    startReactiveDeload,
    startProactiveDeload,
    startManualDeload,
    snoozeDeloadCheckIn,
    completeDeloadEarly,
    cancelDeload,
    buildNewMesocycleWithCoach,
    dismissPostDeloadTransition,
  };
}
