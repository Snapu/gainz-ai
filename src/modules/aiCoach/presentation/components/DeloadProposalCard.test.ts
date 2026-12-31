import { describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import { setLocale } from "@/shared/presentation/i18n";
import DeloadProposalCard, { type ChatDeloadProposal } from "./DeloadProposalCard.vue";

function makeProposal(overrides: Partial<ChatDeloadProposal> = {}): ChatDeloadProposal {
  return {
    messageId: "msg-deload-1",
    proposal: { reason: "Accumulated fatigue over 6 consecutive weeks warrants a recovery week." },
    status: "pending",
    ...overrides,
  };
}

describe("DeloadProposalCard", () => {
  it("renders rationale, approximate protocol summary, and emits accept on 1-tap when no mid-workout confirmation is required", async () => {
    setLocale("en");
    const onAccept = vi.fn();
    const Host = defineComponent({
      setup() {
        return () =>
          h(DeloadProposalCard, {
            proposal: makeProposal(),
            needsMidWorkoutConfirm: false,
            onAccept,
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    expect(container.textContent).toContain("7-Day Deload Week");
    expect(container.textContent).toContain("−45% sets · −10% load · RPE 6.5 · 7 days");
    expect(container.textContent).toContain("Accumulated fatigue over 6 consecutive weeks");
    expect(
      container.querySelector("[data-testid='deload-proposal-status-badge']")?.textContent,
    ).toContain("Proposal");

    const startBtn = container.querySelector<HTMLButtonElement>(
      "[data-testid='deload-proposal-start-btn']",
    );
    expect(startBtn).not.toBeNull();
    startBtn?.click();
    await nextTick();

    expect(onAccept).toHaveBeenCalledTimes(1);
    expect(onAccept).toHaveBeenCalledWith("msg-deload-1");
    app.unmount();
  });

  it("requires inline mid-workout confirmation before emitting accept when today already has logged non-deload sets", async () => {
    setLocale("de");
    const onAccept = vi.fn();
    const Host = defineComponent({
      setup() {
        return () =>
          h(DeloadProposalCard, {
            proposal: makeProposal(),
            needsMidWorkoutConfirm: true,
            onAccept,
          });
      },
    });

    const container = document.createElement("div");
    const app = createApp(Host);
    app.mount(container);
    await nextTick();

    container
      .querySelector<HTMLButtonElement>("[data-testid='deload-proposal-start-btn']")
      ?.click();
    await nextTick();

    expect(onAccept).not.toHaveBeenCalled();
    expect(
      container.querySelector("[data-testid='deload-proposal-midworkout-confirm']"),
    ).not.toBeNull();

    container
      .querySelector<HTMLButtonElement>("[data-testid='deload-proposal-confirm-start-btn']")
      ?.click();
    await nextTick();

    expect(onAccept).toHaveBeenCalledTimes(1);
    expect(onAccept).toHaveBeenCalledWith("msg-deload-1");
    app.unmount();
  });

  it("renders Open in Train Tab link when accepted and dims card without CTA when superseded", async () => {
    setLocale("en");
    const onOpenTrain = vi.fn();
    const AcceptedHost = defineComponent({
      setup() {
        return () =>
          h(DeloadProposalCard, {
            proposal: makeProposal({ status: "accepted" }),
            onOpenTrain,
          });
      },
    });
    const acceptedContainer = document.createElement("div");
    const acceptedApp = createApp(AcceptedHost);
    acceptedApp.mount(acceptedContainer);
    await nextTick();

    expect(acceptedContainer.querySelector("[data-testid='deload-proposal-start-btn']")).toBeNull();
    const openBtn = acceptedContainer.querySelector<HTMLButtonElement>(
      "[data-testid='deload-proposal-open-train-btn']",
    );
    expect(openBtn).not.toBeNull();
    openBtn?.click();
    expect(onOpenTrain).toHaveBeenCalledTimes(1);
    acceptedApp.unmount();

    const SupersededHost = defineComponent({
      setup() {
        return () =>
          h(DeloadProposalCard, {
            proposal: makeProposal({ status: "superseded" }),
          });
      },
    });
    const supersededContainer = document.createElement("div");
    const supersededApp = createApp(SupersededHost);
    supersededApp.mount(supersededContainer);
    await nextTick();

    expect(
      supersededContainer.querySelector("[data-testid='deload-proposal-card']")?.className,
    ).toContain("opacity-60");
    expect(
      supersededContainer.querySelector("[data-testid='deload-proposal-start-btn']"),
    ).toBeNull();
    expect(
      supersededContainer.querySelector("[data-testid='deload-proposal-open-train-btn']"),
    ).toBeNull();
    supersededApp.unmount();
  });
});
