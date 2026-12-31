import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import { getCurrentLocale, setLocale } from "@/shared/presentation/i18n";
import PlanProposalCard, { type ChatPlanProposal } from "./PlanProposalCard.vue";

function makeProposal(overrides?: Partial<ChatPlanProposal>): ChatPlanProposal {
  return {
    messageId: "msg-1",
    status: "pending",
    plan: {
      cycleWeeks: 2,
      sessions: [
        {
          id: "W1-S1",
          weekNumber: 1,
          sessionLabel: "Oberkörper A — Brust & Rücken",
          sessionFocus: "upper",
          focusDescription: "Brust-Fokus",
          exercises: [
            {
              exerciseName: "Schrägbankdrücken Kurzhanteln",
              targetSets: 3,
              primaryMuscle: "Chest",
              movementPattern: "compound_push",
              equipmentType: "dumbbell",
              loadType: "external",
              targetWeightKg: 64,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 10,
              supersetId: "A",
            },
            {
              exerciseName: "Klimmzüge",
              targetSets: 3,
              primaryMuscle: "Lats",
              movementPattern: "compound_pull",
              equipmentType: "bodyweight",
              loadType: "bodyweight",
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 10,
              supersetId: "A",
            },
          ],
        },
        {
          id: "W1-S2",
          weekNumber: 1,
          sessionLabel: "Unterkörper & Rumpf — Erhalt",
          sessionFocus: "lower",
          focusDescription: "Erhalt",
          exercises: [
            {
              exerciseName: "Rumänische Deadlifts",
              targetSets: 3,
              primaryMuscle: "Hamstrings",
              movementPattern: "compound_hinge",
              equipmentType: "barbell",
              loadType: "external",
              targetWeightKg: 120,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 10,
            },
          ],
        },
        {
          id: "W2-S1",
          weekNumber: 2,
          sessionLabel: "Oberkörper A — Woche 2",
          sessionFocus: "upper",
          focusDescription: "Progression",
          exercises: [
            {
              exerciseName: "Schrägbankdrücken Kurzhanteln",
              targetSets: 3,
              primaryMuscle: "Chest",
              movementPattern: "compound_push",
              equipmentType: "dumbbell",
              loadType: "external",
              targetWeightKg: 66,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 10,
            },
          ],
        },
      ],
    },
    summary: {
      cycleWeeks: 2,
      sessionsPerWeek: 2,
      minSessionMinutes: 25,
      maxSessionMinutes: 30,
      week1Sessions: [
        {
          id: "W1-S1",
          weekNumber: 1,
          sessionLabel: "Oberkörper A — Brust & Rücken",
          estimatedMinutes: 29,
          exerciseCount: 2,
          hasSupersets: true,
        },
        {
          id: "W1-S2",
          weekNumber: 1,
          sessionLabel: "Unterkörper & Rumpf — Erhalt",
          estimatedMinutes: 25,
          exerciseCount: 1,
          hasSupersets: false,
        },
      ],
      weeklyVolumePreview: [
        { muscle: "Chest", directSets: 6, effectiveSets: 6, priority: "focus" },
      ],
      allWeeklyMuscles: [{ muscle: "Chest", directSets: 6, effectiveSets: 6, priority: "focus" }],
      totalWeeklyDirectSets: 9,
    },
    ...overrides,
  };
}

describe("PlanProposalCard", () => {
  const initialLocale = getCurrentLocale();

  afterEach(() => {
    setLocale(initialLocale);
  });

  it("starts collapsed without volume pills, expands one session inline at a time, and resets on week switch", async () => {
    setLocale("en");
    const container = document.createElement("div");
    const app = createApp(
      defineComponent({
        setup() {
          return () => h(PlanProposalCard, { proposal: makeProposal(), sessionMinsHint: 45 });
        },
      }),
    );
    app.mount(container);
    await nextTick();

    // Minimalist card: no volume pill strip, no inspect button, all sessions collapsed initially
    expect(container.querySelector('[data-testid="plan-proposal-volume-strip"]')).toBeNull();
    expect(container.querySelector('[data-testid="plan-proposal-inspect-btn"]')).toBeNull();
    expect(container.querySelector('[data-testid="plan-proposal-session-body-W1-S1"]')).toBeNull();
    expect(container.textContent).toContain("Oberkörper A — Brust & Rücken");
    expect(container.textContent).not.toContain("Schrägbankdrücken Kurzhanteln");

    // Expand session 1
    container
      .querySelector<HTMLButtonElement>('[data-testid="plan-proposal-session-toggle-W1-S1"]')
      ?.click();
    await nextTick();
    const s1Body = container.querySelector('[data-testid="plan-proposal-session-body-W1-S1"]');
    expect(s1Body).not.toBeNull();
    expect(s1Body?.textContent).toContain("Schrägbankdrücken Kurzhanteln");
    expect(s1Body?.textContent).toContain("64 kg");

    // Expanding session 2 collapses session 1
    container
      .querySelector<HTMLButtonElement>('[data-testid="plan-proposal-session-toggle-W1-S2"]')
      ?.click();
    await nextTick();
    expect(container.querySelector('[data-testid="plan-proposal-session-body-W1-S1"]')).toBeNull();
    expect(
      container.querySelector('[data-testid="plan-proposal-session-body-W1-S2"]')?.textContent,
    ).toContain("Rumänische Deadlifts");

    // Switching to Week 2 displays Week 2 sessions and collapses expanded session
    container.querySelector<HTMLButtonElement>('[data-testid="plan-proposal-week-2"]')?.click();
    await nextTick();
    expect(container.textContent).toContain("Oberkörper A — Woche 2");
    expect(container.querySelector('[data-testid="plan-proposal-session-body-W2-S1"]')).toBeNull();

    // Expanding Week 2 session shows progressed load
    container
      .querySelector<HTMLButtonElement>('[data-testid="plan-proposal-session-toggle-W2-S1"]')
      ?.click();
    await nextTick();
    expect(
      container.querySelector('[data-testid="plan-proposal-session-body-W2-S1"]')?.textContent,
    ).toContain("66 kg");

    app.unmount();
  });

  it("emits adopt directly when pending, requires confirmation when mid-workout, opens plan when applied, and hides CTA when superseded", async () => {
    setLocale("en");

    // 1. Direct pending adopt (needsMidWorkoutConfirm = false)
    const directAdopt = vi.fn();
    const directContainer = document.createElement("div");
    const directApp = createApp(
      defineComponent({
        setup() {
          return () =>
            h(PlanProposalCard, {
              proposal: makeProposal(),
              needsMidWorkoutConfirm: false,
              onAdopt: directAdopt,
            });
        },
      }),
    );
    directApp.mount(directContainer);
    await nextTick();
    directContainer
      .querySelector<HTMLButtonElement>('[data-testid="plan-proposal-adopt-btn"]')
      ?.click();
    expect(directAdopt).toHaveBeenCalledWith("msg-1");
    directApp.unmount();

    // 2. Mid-workout confirm guard (needsMidWorkoutConfirm = true)
    const guardedAdopt = vi.fn();
    const guardedContainer = document.createElement("div");
    const guardedApp = createApp(
      defineComponent({
        setup() {
          return () =>
            h(PlanProposalCard, {
              proposal: makeProposal(),
              needsMidWorkoutConfirm: true,
              onAdopt: guardedAdopt,
            });
        },
      }),
    );
    guardedApp.mount(guardedContainer);
    await nextTick();
    guardedContainer
      .querySelector<HTMLButtonElement>('[data-testid="plan-proposal-adopt-btn"]')
      ?.click();
    await nextTick();
    expect(guardedAdopt).not.toHaveBeenCalled();
    guardedContainer
      .querySelector<HTMLButtonElement>('[data-testid="plan-proposal-confirm-adopt-btn"]')
      ?.click();
    await nextTick();
    expect(guardedAdopt).toHaveBeenCalledWith("msg-1");
    guardedApp.unmount();

    // 3. Applied state shows Open in Plan Tab CTA
    const onOpenPlan = vi.fn();
    const appliedContainer = document.createElement("div");
    const appliedApp = createApp(
      defineComponent({
        setup() {
          return () =>
            h(PlanProposalCard, {
              proposal: makeProposal({ status: "applied" }),
              onOpenPlan,
            });
        },
      }),
    );
    appliedApp.mount(appliedContainer);
    await nextTick();
    expect(appliedContainer.querySelector('[data-testid="plan-proposal-adopt-btn"]')).toBeNull();
    appliedContainer
      .querySelector<HTMLButtonElement>('[data-testid="plan-proposal-open-plan-btn"]')
      ?.click();
    expect(onOpenPlan).toHaveBeenCalledTimes(1);
    appliedApp.unmount();

    // 4. Superseded state hides all footer CTAs
    const supersededContainer = document.createElement("div");
    const supersededApp = createApp(
      defineComponent({
        setup() {
          return () => h(PlanProposalCard, { proposal: makeProposal({ status: "superseded" }) });
        },
      }),
    );
    supersededApp.mount(supersededContainer);
    await nextTick();
    expect(supersededContainer.querySelector('[data-testid="plan-proposal-adopt-btn"]')).toBeNull();
    expect(
      supersededContainer.querySelector('[data-testid="plan-proposal-open-plan-btn"]'),
    ).toBeNull();
    supersededApp.unmount();
  });
});
