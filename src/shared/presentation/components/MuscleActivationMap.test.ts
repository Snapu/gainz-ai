import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import type {
  MuscleGroup,
  MuscleGroupInsight,
  VolumeLandmarks,
} from "@/modules/trainingInsights/presentation";
import MuscleActivationMap from "./MuscleActivationMap.vue";

function createTouch(target: Element, identifier: number, x: number, y: number): Touch {
  return {
    identifier,
    target,
    clientX: x,
    clientY: y,
    pageX: x,
    pageY: y,
    screenX: x,
    screenY: y,
    radiusX: 1,
    radiusY: 1,
    rotationAngle: 0,
    force: 1,
  };
}

function simulateSwipe(
  element: HTMLElement,
  startX: number,
  endX: number,
  startY = 200,
  endY = 200,
) {
  const touchStart = createTouch(element, 1, startX, startY);
  const touchEnd = createTouch(element, 1, endX, endY);

  element.dispatchEvent(
    new TouchEvent("touchstart", {
      bubbles: true,
      cancelable: true,
      touches: [touchStart],
      targetTouches: [touchStart],
      changedTouches: [touchStart],
    }),
  );

  element.dispatchEvent(
    new TouchEvent("touchmove", {
      bubbles: true,
      cancelable: true,
      touches: [touchEnd],
      targetTouches: [touchEnd],
      changedTouches: [touchEnd],
    }),
  );

  element.dispatchEvent(
    new TouchEvent("touchend", {
      bubbles: true,
      cancelable: true,
      touches: [],
      targetTouches: [],
      changedTouches: [touchEnd],
    }),
  );
}

function getMapContainer(container: HTMLElement): HTMLElement {
  const el = container.querySelector<HTMLElement>(".touch-pan-y");
  if (!el) {
    throw new Error("Map container (.touch-pan-y) not found");
  }
  return el;
}

function clickMuscle(container: HTMLElement, label: string): void {
  const muscleSpan = Array.from(container.querySelectorAll("span")).find(
    (el) => el.textContent?.trim() === label,
  );
  if (!muscleSpan) {
    throw new Error(`${label} label not found`);
  }
  muscleSpan.click();
}

function mountMap(
  muscleGroups: Partial<Record<MuscleGroup, MuscleGroupInsight>> = {},
  resolvedLandmarks?: Partial<Record<MuscleGroup, VolumeLandmarks>>,
) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const container = document.createElement("div");
  document.body.appendChild(container);

  const Host = defineComponent({
    setup() {
      return () => h(MuscleActivationMap, { muscleGroups, resolvedLandmarks });
    },
  });

  const app = createApp(Host);
  app.use(pinia);
  app.mount(container);

  return {
    container,
    unmount: () => {
      app.unmount();
      container.remove();
    },
  };
}

describe("MuscleActivationMap.vue", () => {
  let unmountMap: (() => void) | undefined;

  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    unmountMap?.();
    unmountMap = undefined;
  });

  it("renders section header, compact front/back toggle, and anterior muscles by default", async () => {
    const mounted = mountMap();
    unmountMap = mounted.unmount;
    await nextTick();

    expect(mounted.container.textContent).toContain("Muscle Groups");
    expect(mounted.container.textContent).toContain("This week · tap for details");
    expect(mounted.container.textContent).toContain("Front");
    expect(mounted.container.textContent).toContain("Back");
    expect(mounted.container.textContent).toContain("Chest");
    expect(mounted.container.textContent).toContain("Abs");
    expect(mounted.container.textContent).not.toContain("Lats");
    expect(mounted.container.textContent).not.toContain("Glutes");
  });

  it("flips view to posterior and back when swiping horizontally", async () => {
    const mounted = mountMap();
    unmountMap = mounted.unmount;
    await nextTick();

    const mapContainer = getMapContainer(mounted.container);

    // Swipe left (startX=250, endX=50) to flip to posterior
    simulateSwipe(mapContainer, 250, 50);
    await nextTick();

    expect(mounted.container.textContent).toContain("Lats");
    expect(mounted.container.textContent).toContain("Upper Back");
    expect(mounted.container.textContent).not.toContain("Chest");

    // Swipe right (startX=50, endX=250) to flip back to anterior
    simulateSwipe(mapContainer, 50, 250);
    await nextTick();

    expect(mounted.container.textContent).toContain("Chest");
    expect(mounted.container.textContent).toContain("Abs");
    expect(mounted.container.textContent).not.toContain("Lats");
  });

  it("does not flip view on vertical swipe", async () => {
    const mounted = mountMap();
    unmountMap = mounted.unmount;
    await nextTick();

    const mapContainer = getMapContainer(mounted.container);

    // Swipe up (startY=300, endY=100) — should not flip
    simulateSwipe(mapContainer, 150, 150, 300, 100);
    await nextTick();

    expect(mounted.container.textContent).toContain("Chest");
    expect(mounted.container.textContent).not.toContain("Lats");

    // Swipe down (startY=100, endY=300) — should not flip
    simulateSwipe(mapContainer, 150, 150, 100, 300);
    await nextTick();

    expect(mounted.container.textContent).toContain("Chest");
    expect(mounted.container.textContent).not.toContain("Lats");
  });

  it("closes an open muscle selection when flipping views via swipe or toggle", async () => {
    const mounted = mountMap();
    unmountMap = mounted.unmount;
    await nextTick();

    const mapContainer = getMapContainer(mounted.container);

    // Click the Chest callout label to select it
    clickMuscle(mounted.container, "Chest");
    await nextTick();

    // Selected muscle dims unselected callouts (opacity-40)
    expect(mounted.container.querySelector(".opacity-40")).not.toBeNull();

    // Horizontal swipe flips view and clears selection
    simulateSwipe(mapContainer, 250, 50);
    await nextTick();

    expect(mounted.container.textContent).toContain("Lats");
    expect(mounted.container.querySelector(".opacity-40")).toBeNull();

    // Select Lats, then switch back via segmented control button
    clickMuscle(mounted.container, "Lats");
    await nextTick();
    expect(mounted.container.querySelector(".opacity-40")).not.toBeNull();

    const anteriorBtn = Array.from(mounted.container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Front",
    );
    if (!anteriorBtn) throw new Error("Front toggle button not found");
    anteriorBtn.click();
    await nextTick();

    expect(mounted.container.textContent).toContain("Chest");
    expect(mounted.container.querySelector(".opacity-40")).toBeNull();
  });

  it("renders minimalist unisex WebP blueprints without legacy anime image and opens detail sheet when tapping a muscle dot", async () => {
    const mounted = mountMap({
      Chest: {
        sets: 12,
        directSets: 12,
        isoWeekSets: 12,
        isoWeekDirectSets: 12,
        landmark: "at_MAV",
        resolvedLandmarks: { mv: 4, mev: 8, mavLow: 12, mavHigh: 16, mrv: 20 },
        isTrendOverridden: false,
        frequencyPerWeek: 2,
        hoursSinceLastTrained: 24,
        recoveryHours: 48,
        recoveryReady: false,
        volumeTrend: "up",
      },
    });
    unmountMap = mounted.unmount;
    await nextTick();

    const frontImg = mounted.container.querySelector("img");
    expect(frontImg).not.toBeNull();
    expect(frontImg?.getAttribute("src")).toMatch(/\/assets\/muscle\/unisex-front\.webp$/);
    expect(frontImg?.getAttribute("src")).not.toContain("muscle-map-anime.png");

    const chestBtn = mounted.container.querySelector<HTMLButtonElement>('[data-muscle="Chest"]');
    const bicepsBtn = mounted.container.querySelector<HTMLButtonElement>('[data-muscle="Biceps"]');
    expect(chestBtn).not.toBeNull();
    expect(bicepsBtn).not.toBeNull();

    const chestDot = chestBtn?.querySelector<HTMLSpanElement>('[data-testid="muscle-dot"]');
    const bicepsDot = bicepsBtn?.querySelector<HTMLSpanElement>('[data-testid="muscle-dot"]');
    expect(chestDot?.style.backgroundColor).toBe("var(--color-primary)");
    expect(bicepsDot?.style.backgroundColor).toBe("rgb(148, 163, 184)");

    chestBtn?.click();
    await nextTick();
    expect(document.body.textContent ?? "").toContain("12 sets");
    expect(mounted.container.querySelector(".opacity-40")).not.toBeNull();

    const mapContainer = getMapContainer(mounted.container);
    simulateSwipe(mapContainer, 250, 50);
    await nextTick();

    const backImg = mounted.container.querySelector("img");
    expect(backImg?.getAttribute("src")).toMatch(/\/assets\/muscle\/unisex-back\.webp$/);
    expect(mounted.container.querySelector('[data-muscle="Lats"]')).not.toBeNull();
    expect(mounted.container.querySelector('[data-muscle="Glutes"]')).not.toBeNull();
    expect(mounted.container.querySelector('[data-muscle="Chest"]')).toBeNull();
  });

  it("renders simplified volume labels, weekly set count, rolling trend context, and day-formatted recovery in the detail sheet", async () => {
    const mounted = mountMap({
      Quads: {
        sets: 11.4,
        directSets: 11.4,
        isoWeekSets: 2,
        isoWeekDirectSets: 2,
        landmark: "at_MAV",
        resolvedLandmarks: { mv: 3, mev: 6, mavLow: 12, mavHigh: 16, mrv: 18 },
        isTrendOverridden: true,
        frequencyPerWeek: 1,
        hoursSinceLastTrained: 228,
        recoveryHours: 72,
        recoveryReady: true,
        volumeTrend: "flat",
      },
    });
    unmountMap = mounted.unmount;
    await nextTick();

    clickMuscle(mounted.container, "Quads");
    await nextTick();

    // UiBottomSheet teleports content into document.body
    const bodyText = document.body.textContent ?? "";
    expect(bodyText).toContain("2 sets");
    expect(bodyText).not.toContain("MEV");
    expect(bodyText).not.toContain("MAV");
    expect(bodyText).not.toContain("MRV");
    expect(bodyText).toContain("Min 6");
    expect(bodyText).toContain("Optimal 12–16");
    expect(bodyText).toContain("Limit 18");
    expect(bodyText).toContain("Rolling trend: ~11 sets/wk · incl. strength trend");
    expect(bodyText).toContain("10d ago");
    expect(bodyText).not.toContain("228h ago");
  });

  it("hides the rolling trend context note when weekly sets match smoothed sets without a trend override", async () => {
    const mounted = mountMap({
      Chest: {
        sets: 12.2,
        directSets: 12.2,
        isoWeekSets: 12,
        isoWeekDirectSets: 12,
        landmark: "at_MAV",
        resolvedLandmarks: { mv: 4, mev: 8, mavLow: 12, mavHigh: 18, mrv: 22 },
        isTrendOverridden: false,
        frequencyPerWeek: 2,
        hoursSinceLastTrained: 30,
        recoveryHours: 48,
        recoveryReady: false,
        volumeTrend: "up",
      },
    });
    unmountMap = mounted.unmount;
    await nextTick();

    clickMuscle(mounted.container, "Chest");
    await nextTick();

    const bodyText = document.body.textContent ?? "";
    expect(bodyText).toContain("12 sets");
    expect(bodyText).not.toContain("Rolling trend");
    expect(bodyText).not.toContain("strength trend");
    expect(bodyText).toContain("18h remaining");
  });

  it("keeps displayed rounding, fill visibility, and bar color consistent at fractional boundaries and preserves resolved landmarks for untrained muscles", async () => {
    const mounted = mountMap(
      {
        Biceps: {
          sets: 0.3,
          directSets: 0,
          isoWeekSets: 0.3,
          isoWeekDirectSets: 0,
          landmark: "detraining",
          resolvedLandmarks: { mv: 2, mev: 4, mavLow: 8, mavHigh: 18, mrv: 24 },
          isTrendOverridden: false,
          frequencyPerWeek: 1,
          hoursSinceLastTrained: 12,
          recoveryHours: 48,
          recoveryReady: false,
          volumeTrend: "flat",
        },
        Chest: {
          sets: 11.5,
          directSets: 11.5,
          isoWeekSets: 11.5,
          isoWeekDirectSets: 11.5,
          landmark: "at_MEV",
          resolvedLandmarks: { mv: 4, mev: 8, mavLow: 12, mavHigh: 18, mrv: 22 },
          isTrendOverridden: false,
          frequencyPerWeek: 2,
          hoursSinceLastTrained: 24,
          recoveryHours: 48,
          recoveryReady: false,
          volumeTrend: "up",
        },
      },
      {
        Quads: { mv: 3, mev: 6, mavLow: 12, mavHigh: 15, mrv: 17 },
      },
    );
    unmountMap = mounted.unmount;
    await nextTick();

    // 0.3 rounds to 0 sets -> no volume progress fill bar
    clickMuscle(mounted.container, "Biceps");
    await nextTick();
    expect(document.body.textContent).toContain("0 sets");
    expect(document.body.querySelector("[data-testid='muscle-volume-fill']")).toBeNull();

    // 11.5 rounds to 12 sets (Chest mavLow=12) -> fill uses primary (at_MAV) matching displayed 12
    clickMuscle(mounted.container, "Chest");
    await nextTick();
    expect(document.body.textContent).toContain("12 sets");
    expect(document.body.querySelector("[data-testid='muscle-volume-fill']")?.className).toContain(
      "bg-primary",
    );

    // Untrained Quads still show resolved personal landmarks from prop
    clickMuscle(mounted.container, "Quads");
    await nextTick();
    expect(document.body.textContent).toContain("Optimal 12–15");
    expect(document.body.textContent).toContain("Limit 17");
  });
});
