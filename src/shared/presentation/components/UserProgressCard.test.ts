import { describe, expect, it } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import type { UserProgress } from "@/modules/sharedKernel/presentation";
import UserProgressCard from "./UserProgressCard.vue";

function makeMockProgress(overrides: Partial<UserProgress> = {}): UserProgress {
  return {
    level: 42,
    totalXP: 12500,
    xpIntoLevel: 250,
    xpForNextLevel: 1000,
    progressPercent: 25,
    readiness: 1.2,
    rankId: "methodical",
    title: "Pro II",
    description: "Measured overload and sharp execution block after block.",
    avatar: "/assets/ranks/male/rank-8.webp",
    nextRankId: "seasoned",
    levelsToNextRank: 8,
    totalWorkoutDays: 48,
    totalVolumeKg: 52400,
    totalSets: 320,
    totalReps: 3200,
    journeyDurationWeeks: 14,
    firstSessionDate: new Date("2026-01-01"),
    xpBreakdown: { discipline: 4000, intensity: 3500, progression: 3000, mastery: 2000 },
    ...overrides,
  };
}

function mountComponent(progress: UserProgress) {
  const container = document.createElement("div");
  const Host = defineComponent({
    setup() {
      return () => h(UserProgressCard, { progress });
    },
  });
  const app = createApp(Host);
  app.mount(container);
  return { container, unmount: () => app.unmount() };
}

describe("UserProgressCard", () => {
  it("renders full-width hero avatar, level badge, XP bar, next rank, and 4 KPIs", async () => {
    const { container, unmount } = mountComponent(makeMockProgress());
    await nextTick();

    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe("/assets/ranks/male/rank-8.webp");
    expect(img?.className).toContain("object-top");

    const hero = img?.parentElement;
    expect(hero?.className).toContain("aspect-[3/4]");

    const progressbar = container.querySelector('[role="progressbar"]');
    expect(progressbar?.getAttribute("aria-valuenow")).toBe("25");

    expect(container.textContent).toContain("Pro II");
    expect(container.textContent).toContain("Lvl 42");
    expect(container.textContent).toContain("25% · 250 / 1,000 XP");
    expect(container.textContent).toContain("8 lvls to Pro III");
    expect(container.textContent).toContain("52.4 t");
    expect(container.textContent).toContain("3 mos");
    expect(container.textContent).toContain("48");
    expect(container.textContent).toMatch(/12[.,\s]?500/);
    expect(container.textContent).not.toMatch(/12[.,\s]?500 XP/);

    unmount();
  });

  it("hides broken image safely when avatar fails to load", async () => {
    const { container, unmount } = mountComponent(makeMockProgress());
    await nextTick();

    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    img?.dispatchEvent(new Event("error"));
    await nextTick();

    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("Pro II");

    unmount();
  });

  it("renders peak rank caption when already at maximum rank", async () => {
    const { container, unmount } = mountComponent(
      makeMockProgress({
        level: 300,
        rankId: "pinnacle",
        title: "G.O.A.T.",
        nextRankId: undefined,
        levelsToNextRank: undefined,
      }),
    );
    await nextTick();

    expect(container.textContent).toContain("Peak Rank");

    unmount();
  });

  it("formats kilograms when tonnage is below 1,000 kg", async () => {
    const { container, unmount } = mountComponent(makeMockProgress({ totalVolumeKg: 750 }));
    await nextTick();

    expect(container.textContent).toContain("750 kg");

    unmount();
  });

  it("formats years when journey exceeds 52 weeks", async () => {
    const { container, unmount } = mountComponent(makeMockProgress({ journeyDurationWeeks: 78 }));
    await nextTick();

    expect(container.textContent).toContain("1.5 yrs");

    unmount();
  });
});
