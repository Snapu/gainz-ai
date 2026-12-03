import { describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h } from "vue";
import { setLocale } from "@/shared/presentation/i18n";

vi.mock("@/shared/presentation/components/ui/UiBottomSheet.vue", () => ({
  default: defineComponent({
    props: ["open", "title", "subtitle"],
    template:
      '<div v-if="open" data-testid="sheet"><p>{{ title }}</p><p>{{ subtitle }}</p><slot /></div>',
  }),
}));

vi.mock("@/shared/presentation/components/ui/UiButton.vue", () => ({
  default: defineComponent({
    props: ["variant", "size"],
    emits: ["click"],
    template: '<button :data-variant="variant" @click="$emit(\'click\')"><slot /></button>',
  }),
}));

import DeloadEndSheet from "./DeloadEndSheet.vue";

function mountSheet(props: { open: boolean; canCompleteEarly: boolean; canExtend: boolean }) {
  const host = document.createElement("div");
  const events: Array<{ name: string; payload?: unknown }> = [];

  const Root = defineComponent({
    setup() {
      return () =>
        h(DeloadEndSheet, {
          open: props.open,
          canCompleteEarly: props.canCompleteEarly,
          canExtend: props.canExtend,
          "onUpdate:open": (val: boolean) => events.push({ name: "update:open", payload: val }),
          onCompleteEarly: () => events.push({ name: "completeEarly" }),
          onCancelDeload: () => events.push({ name: "cancelDeload" }),
          onExtend: () => events.push({ name: "extend" }),
        });
    },
  });

  const app = createApp(Root);
  app.mount(host);
  return {
    host,
    events,
    buttons: () => Array.from(host.querySelectorAll("button")),
    unmount: () => app.unmount(),
  };
}

describe("DeloadEndSheet.vue", () => {
  it("renders Day 1-3 options (Cancel deload destructive, Extend +3 days, Keep deloading) without bare Cancel", () => {
    setLocale("en");
    const mounted = mountSheet({ open: true, canCompleteEarly: false, canExtend: true });
    try {
      const labels = mounted.buttons().map((btn) => btn.textContent?.trim());
      expect(labels).toEqual(["Extend +3 days", "Cancel deload", "Keep deloading"]);
      expect(labels).not.toContain("Complete deload now");
      expect(labels).not.toContain("Cancel");

      const cancelBtn = mounted.buttons()[1];
      expect(cancelBtn?.getAttribute("data-variant")).toBe("destructive");

      mounted.buttons()[0]?.click();
      mounted.buttons()[1]?.click();
      mounted.buttons()[2]?.click();

      expect(mounted.events).toEqual([
        { name: "extend" },
        { name: "update:open", payload: false },
        { name: "cancelDeload" },
        { name: "update:open", payload: false },
        { name: "update:open", payload: false },
      ]);
    } finally {
      mounted.unmount();
    }
  });

  it("renders Day 4+ options (Complete deload now, Extend +3 days when allowed, Discard deload destructive, Keep deloading)", () => {
    setLocale("en");
    const mounted = mountSheet({ open: true, canCompleteEarly: true, canExtend: true });
    try {
      const labels = mounted.buttons().map((btn) => btn.textContent?.trim());
      expect(labels).toEqual([
        "Complete deload now",
        "Extend +3 days",
        "Discard deload",
        "Keep deloading",
      ]);
      expect(mounted.buttons()[2]?.getAttribute("data-variant")).toBe("destructive");

      mounted.buttons()[0]?.click();
      expect(mounted.events).toEqual([
        { name: "completeEarly" },
        { name: "update:open", payload: false },
      ]);
    } finally {
      mounted.unmount();
    }
  });

  it("hides Extend +3 days when canExtend is false", () => {
    setLocale("en");
    const mounted = mountSheet({ open: true, canCompleteEarly: true, canExtend: false });
    try {
      const labels = mounted.buttons().map((btn) => btn.textContent?.trim());
      expect(labels).toEqual(["Complete deload now", "Discard deload", "Keep deloading"]);
    } finally {
      mounted.unmount();
    }
  });
});
