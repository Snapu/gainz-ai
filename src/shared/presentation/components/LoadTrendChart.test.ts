import { beforeEach, describe, expect, it } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import { setLocale } from "@/shared/presentation/i18n";
import LoadTrendChart, { type LoadTrendPoint } from "./LoadTrendChart.vue";

function mountChart(props: { points: LoadTrendPoint[]; hasSufficientHistory: boolean }) {
  const Host = defineComponent({
    setup() {
      return () => h(LoadTrendChart, props);
    },
  });
  const container = document.createElement("div");
  const app = createApp(Host);
  app.mount(container);
  return { container, unmount: () => app.unmount() };
}

function parseSvgYs(pathD: string): number[] {
  return Array.from(pathD.matchAll(/[ML]([\d.]+),([\d.]+)/g)).map((m) => Number(m[2]));
}

describe("LoadTrendChart", () => {
  beforeEach(() => {
    setLocale("de");
  });

  it("renders dual 0-based lines with 4 aligned week columns and compact tonnage formatting", async () => {
    const points: LoadTrendPoint[] = [
      { key: "w3", label: "Vor 3 Wo.", sets: 40, tonnage: 11400 },
      { key: "w2", label: "Vor 2 Wo.", sets: 20, tonnage: 5700 },
      { key: "w1", label: "Letzte Wo.", sets: 0, tonnage: 950 },
      { key: "current", label: "Aktuell", sets: 32, tonnage: 9121 },
    ];

    const { container, unmount } = mountChart({ points, hasSufficientHistory: true });
    await nextTick();

    const setsLine = container.querySelector('[data-testid="load-chart-sets-line"]');
    const tonnageLine = container.querySelector('[data-testid="load-chart-tonnage-line"]');
    expect(setsLine).toBeTruthy();
    expect(tonnageLine).toBeTruthy();
    expect(tonnageLine?.getAttribute("stroke-dasharray")).toBeTruthy();

    // 0-based scaling invariant: 50% of peak (20) sits midway between peak (40) and zero baseline (0)
    const [yPeak, yHalf, yZero, yCurrent] = parseSvgYs(setsLine?.getAttribute("d") ?? "");
    expect(yPeak).toBeLessThan(yHalf);
    expect(yHalf).toBeLessThan(yZero);
    expect(yHalf).toBeCloseTo((yPeak + yZero) / 2, 4);
    expect(yCurrent).toBeLessThan(yHalf);

    const legend = container.querySelector('[data-testid="load-chart-legend"]');
    expect(legend?.textContent).toContain("Sätze");
    expect(legend?.textContent).toContain("Gewicht");
    expect(legend?.textContent).not.toContain("%");

    const columns = container.querySelectorAll('[data-testid="load-chart-column"]');
    expect(columns).toHaveLength(4);
    expect(columns[0]?.textContent).toContain("40");
    expect(columns[0]?.textContent).toContain("11,4 t");
    expect(columns[0]?.textContent).toContain("Vor 3 Wo.");
    expect(columns[2]?.textContent).toContain("950 kg");
    expect(columns[3]?.textContent).toContain("32");
    expect(columns[3]?.textContent).toContain("9,1 t");
    expect(columns[3]?.textContent).toContain("Aktuell");

    unmount();
  });

  it("hides tonnage legend, dashed line, and tonnage row for bodyweight-only training", async () => {
    const points: LoadTrendPoint[] = [
      { key: "w3", label: "Vor 3 Wo.", sets: 18, tonnage: 0 },
      { key: "w2", label: "Vor 2 Wo.", sets: 22, tonnage: 0 },
      { key: "w1", label: "Letzte Wo.", sets: 20, tonnage: 0 },
      { key: "current", label: "Aktuell", sets: 24, tonnage: 0 },
    ];

    const { container, unmount } = mountChart({ points, hasSufficientHistory: true });
    await nextTick();

    expect(container.querySelector('[data-testid="load-chart-sets-line"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="load-chart-tonnage-line"]')).toBeNull();
    expect(container.querySelector('[data-testid="load-chart-tonnage-legend"]')).toBeNull();
    expect(container.querySelectorAll('[data-testid="load-chart-tonnage-value"]')).toHaveLength(0);

    unmount();
  });

  it("renders EmptyState when history is insufficient or all sets are zero", async () => {
    const emptyPoints: LoadTrendPoint[] = [
      { key: "w3", label: "Vor 3 Wo.", sets: 0, tonnage: 0 },
      { key: "w2", label: "Vor 2 Wo.", sets: 0, tonnage: 0 },
      { key: "w1", label: "Letzte Wo.", sets: 0, tonnage: 0 },
      { key: "current", label: "Aktuell", sets: 0, tonnage: 0 },
    ];

    const { container: c1, unmount: u1 } = mountChart({
      points: emptyPoints,
      hasSufficientHistory: false,
    });
    await nextTick();
    expect(c1.querySelector('[data-testid="load-chart-empty"]')).toBeTruthy();
    expect(c1.querySelector('[data-testid="load-chart-sets-line"]')).toBeNull();
    u1();

    const { container: c2, unmount: u2 } = mountChart({
      points: emptyPoints,
      hasSufficientHistory: true,
    });
    await nextTick();
    expect(c2.querySelector('[data-testid="load-chart-empty"]')).toBeTruthy();
    u2();

    // Decayed sub-0.5 EWMA values round to 0 in all columns -> treat as empty rather than drawing over 0s
    const decayedPoints: LoadTrendPoint[] = [
      { key: "w3", label: "Vor 3 Wo.", sets: 0.4, tonnage: 0.3 },
      { key: "w2", label: "Vor 2 Wo.", sets: 0.2, tonnage: 0.1 },
      { key: "w1", label: "Letzte Wo.", sets: 0.1, tonnage: 0 },
      { key: "current", label: "Aktuell", sets: 0.05, tonnage: 0 },
    ];
    const { container: c3, unmount: u3 } = mountChart({
      points: decayedPoints,
      hasSufficientHistory: true,
    });
    await nextTick();
    expect(c3.querySelector('[data-testid="load-chart-empty"]')).toBeTruthy();
    expect(c3.querySelector('[data-testid="load-chart-sets-line"]')).toBeNull();
    u3();
  });
});
