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

function mountSheet(props: { open: boolean; canCompleteEarly: boolean }) {
  const host = document.createElement("div");
  const events: Array<{ name: string; payload?: unknown }> = [];

  const Root = defineComponent({
    setup() {
      return () =>
        h(DeloadEndSheet, {
          open: props.open,
          canCompleteEarly: props.canCompleteEarly,
          "onUpdate:open": (val: boolean) => events.push({ name: "update:open", payload: val }),
          onCompleteEarly: () => events.push({ name: "completeEarly" }),
          onCancelDeload: () => events.push({ name: "cancelDeload" }),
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
  it("renders Day 1-3 options (Cancel deload destructive, Keep deloading) without bare Cancel or Extend", () => {
    setLocale("en");
    const mounted = mountSheet({ open: true, canCompleteEarly: false });
    try {
      const labels = mounted.buttons().map((btn) => btn.textContent?.trim());
      expect(labels).toEqual(["Cancel deload", "Keep deloading"]);
      expect(labels).not.toContain("Complete deload now");
      expect(labels).not.toContain("Extend +3 days");
      expect(labels).not.toContain("Cancel");

      const cancelBtn = mounted.buttons()[0];
      expect(cancelBtn?.getAttribute("data-variant")).toBe("destructive");

      mounted.buttons()[0]?.click();
      mounted.buttons()[1]?.click();

      expect(mounted.events).toEqual([
        { name: "cancelDeload" },
        { name: "update:open", payload: false },
        { name: "update:open", payload: false },
      ]);
    } finally {
      mounted.unmount();
    }
  });

  it("renders Day 4+ options (Complete deload now, Discard deload destructive, Keep deloading) without Extend", () => {
    setLocale("en");
    const mounted = mountSheet({ open: true, canCompleteEarly: true });
    try {
      const labels = mounted.buttons().map((btn) => btn.textContent?.trim());
      expect(labels).toEqual(["Complete deload now", "Discard deload", "Keep deloading"]);
      expect(labels).not.toContain("Extend +3 days");
      expect(mounted.buttons()[1]?.getAttribute("data-variant")).toBe("destructive");

      mounted.buttons()[0]?.click();
      expect(mounted.events).toEqual([
        { name: "completeEarly" },
        { name: "update:open", payload: false },
      ]);
    } finally {
      mounted.unmount();
    }
  });
});
