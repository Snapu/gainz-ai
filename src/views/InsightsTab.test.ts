import { beforeEach, describe, expect, it, vi } from "vitest";
import { computed, createApp, defineComponent, h, nextTick, ref } from "vue";
import { setLocale } from "@/shared/presentation/i18n";

const deloadFooterStateRef = ref<
  "ready" | "active" | "reactive" | "proactive" | "post-deload" | "normal"
>("normal");
const fatigueRiskLabelRef = ref("Niedrig");
const fatigueRiskToneClassRef = ref("text-foreground/85");
const fatigueDotClassRef = ref("bg-emerald-400");
const hasSufficientHistoryRef = ref(true);

const startManualDeloadMock = vi.fn();
const startReactiveDeloadMock = vi.fn();
const startProactiveDeloadMock = vi.fn();
const snoozeDeloadCheckInMock = vi.fn();
const completeDeloadEarlyMock = vi.fn();
const cancelDeloadMock = vi.fn();
const buildNewMesocycleWithCoachMock = vi.fn();
const dismissPostDeloadTransitionMock = vi.fn(() => {
  deloadFooterStateRef.value = "normal";
});

vi.mock("@/modules/trainingInsights/presentation", () => ({
  useInsightsTabViewModel: () => ({
    userProgress: ref(null),
    insights: computed(() => ({
      phase: "Maintain",
      deloadEndsAt: "2026-12-31T00:00:00.000Z",
      muscleGroups: {},
      fatigue: {
        hasSufficientHistory: hasSufficientHistoryRef.value,
      },
    })),
    fatigueStatus: computed(() => ({
      label: fatigueRiskLabelRef.value,
      toneClass: fatigueRiskToneClassRef.value,
      dotClass: fatigueDotClassRef.value,
    })),
    fatigueWeekRows: computed(() => [
      { key: "weekMinus3", label: "Vor 3 Wo.", sets: 41, tonnage: 11400 },
      { key: "weekMinus2", label: "Vor 2 Wo.", sets: 24, tonnage: 9000 },
      { key: "weekMinus1", label: "Letzte Wo.", sets: 24, tonnage: 9100 },
      { key: "current", label: "Aktuell", sets: 32, tonnage: 9121 },
    ]),
    allExerciseMetrics: ref([]),
    exerciseStatusNote: ref(""),
    topImprovingExercises: ref([]),
    attentionRequiredExercises: ref([]),
    deloadFooterState: deloadFooterStateRef,
    deloadDaysRemaining: ref(5),
    deloadProgressPercent: ref(40),
    deloadCurrentDay: ref(7),
    canCompleteDeloadEarly: ref(true),
    accumulatedWeeks: ref(6),
    thresholdWeeks: ref(6),
    startReactiveDeload: startReactiveDeloadMock,
    startProactiveDeload: startProactiveDeloadMock,
    startManualDeload: startManualDeloadMock,
    snoozeDeloadCheckIn: snoozeDeloadCheckInMock,
    completeDeloadEarly: completeDeloadEarlyMock,
    cancelDeload: cancelDeloadMock,
    buildNewMesocycleWithCoach: buildNewMesocycleWithCoachMock,
    dismissPostDeloadTransition: dismissPostDeloadTransitionMock,
  }),
}));

vi.mock("@/modules/deload/presentation", () => ({
  DeloadEndSheet: defineComponent({
    name: "DeloadEndSheet",
    setup: () => () => null,
  }),
}));

vi.mock("@/shared/presentation/components/MuscleActivationMap.vue", () => ({
  default: defineComponent({
    name: "MuscleActivationMap",
    setup: () => () => h("div"),
  }),
}));

vi.mock("@/shared/presentation/components/UserProgressCard.vue", () => ({
  default: defineComponent({
    name: "UserProgressCard",
    setup: () => () => h("div"),
  }),
}));

import InsightsTab from "./InsightsTab.vue";

function mountInsightsTab() {
  const container = document.createElement("div");
  const app = createApp(InsightsTab);
  app.mount(container);
  return { container, unmount: () => app.unmount() };
}

describe("InsightsTab training load section", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale("de");
    deloadFooterStateRef.value = "normal";
    fatigueRiskLabelRef.value = "Niedrig";
    fatigueRiskToneClassRef.value = "text-foreground/85";
    fatigueDotClassRef.value = "bg-emerald-400";
    hasSufficientHistoryRef.value = true;
  });

  it("renders streamlined heading, 4-week chart, and unified fatigue/deload footer without legacy KPI tiles", async () => {
    const { container, unmount } = mountInsightsTab();
    await nextTick();

    expect(container.textContent).toContain("Trainingsbelastung");
    expect(container.textContent).toContain("4-Wochen-Verlauf & Ermüdung");
    expect(container.textContent).toContain("Erhalt");
    expect(container.textContent).not.toContain("ACWR");

    // Chart sits above the unified footer in DOM order
    const chartEl = container.querySelector('[data-testid="load-chart-legend"]');
    const footerEl = container.querySelector('[data-testid="insights-fatigue-footer"]');
    expect(chartEl).toBeTruthy();
    expect(footerEl).toBeTruthy();
    expect(footerEl?.textContent).toContain("Ermüdung:");
    expect(footerEl?.textContent).toContain("Niedrig");
    expect(
      chartEl &&
        footerEl &&
        Boolean(chartEl.compareDocumentPosition(footerEl) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    const startBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="insights-manual-deload-btn"]',
    );
    expect(startBtn?.textContent?.trim()).toBe("Deload starten");
    startBtn?.click();
    expect(startManualDeloadMock).toHaveBeenCalledTimes(1);

    unmount();
  });

  it("switches the fixed bottom slot exclusively across deload lifecycle states", async () => {
    const { container, unmount } = mountInsightsTab();
    await nextTick();

    // Post-deload transition hides the manual trigger in the same slot; dismissing × restores it
    deloadFooterStateRef.value = "post-deload";
    await nextTick();
    expect(container.querySelector('[data-testid="insights-post-deload-transition"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="insights-fatigue-footer"]')).toBeNull();

    const dismissBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="insights-post-deload-transition"] button[aria-label="Schließen"]',
    );
    expect(dismissBtn).toBeTruthy();
    dismissBtn?.click();
    await nextTick();
    expect(dismissPostDeloadTransitionMock).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="insights-post-deload-transition"]')).toBeNull();
    expect(container.querySelector('[data-testid="insights-fatigue-footer"]')).toBeTruthy();

    // Proactive check-in
    deloadFooterStateRef.value = "proactive";
    await nextTick();
    expect(
      container.querySelector('[data-testid="insights-proactive-deload-banner"]'),
    ).toBeTruthy();
    expect(container.querySelector('[data-testid="insights-fatigue-footer"]')).toBeNull();

    // Reactive alert
    deloadFooterStateRef.value = "reactive";
    await nextTick();
    expect(container.querySelector('[data-testid="insights-reactive-deload-banner"]')).toBeTruthy();

    // Active deload stays below chart in the same bottom slot
    deloadFooterStateRef.value = "active";
    await nextTick();
    const chartEl = container.querySelector('[data-testid="load-chart-legend"]');
    const activeBanner = container.querySelector('[data-testid="insights-active-deload-banner"]');
    expect(activeBanner).toBeTruthy();
    expect(
      chartEl &&
        activeBanner &&
        Boolean(chartEl.compareDocumentPosition(activeBanner) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    // Ready-to-complete
    deloadFooterStateRef.value = "ready";
    await nextTick();
    expect(container.querySelector('[data-testid="insights-deload-ready-banner"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="insights-active-deload-banner"]')).toBeNull();

    unmount();
  });
});
