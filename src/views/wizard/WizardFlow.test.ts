import { createPinia, defineStore, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, nextTick, reactive, ref } from "vue";
import type { UserProfile } from "@/modules/profile/presentation";

const route = reactive<{ params: { step?: string }; query: Record<string, string> }>({
  params: { step: "days" },
  query: {},
});
const pushMock = vi.fn();
const replaceMock = vi.fn();
const backMock = vi.fn();
const userProfileRef = ref<UserProfile>({});
const hasCompletedSetupRef = ref(false);
const userLevelRef = ref(1);

const useTestUserProfileStore = defineStore("userProfile", () => ({
  userProfile: userProfileRef,
  hasCompletedSetup: hasCompletedSetupRef,
}));

vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => ({
    push: pushMock,
    replace: replaceMock,
    back: backMock,
  }),
}));

vi.mock("@/modules/platform/presentation", () => ({
  useUserProgressStore: () => ({
    userProgress: {
      level: userLevelRef.value,
    },
  }),
}));

vi.mock("@/modules/profile/presentation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/profile/presentation")>();
  return {
    ...actual,
    useUserProfileStore: () => useTestUserProfileStore(),
  };
});

import WizardFlow from "./WizardFlow.vue";

function mountWizard() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const app = createApp(WizardFlow);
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

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll("button")).find(
    (btn) => btn.textContent?.trim() === text,
  );
  if (!button) {
    throw new Error(`Button with text "${text}" not found`);
  }
  return button;
}

describe("WizardFlow.vue", () => {
  let unmountWizard: (() => void) | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    route.params = { step: "days" };
    route.query = {};
    userProfileRef.value = {};
    hasCompletedSetupRef.value = false;
    userLevelRef.value = 1;
  });

  afterEach(() => {
    unmountWizard?.();
    unmountWizard = undefined;
  });

  it("toggles and deselects workoutDaysPerWeek without setting NaN", async () => {
    const mounted = mountWizard();
    unmountWizard = mounted.unmount;
    await nextTick();

    const fourDaysBtn = findButtonByText(mounted.container, "4");
    fourDaysBtn.click();
    await nextTick();
    expect(userProfileRef.value.workoutDaysPerWeek).toBe(4);

    fourDaysBtn.click();
    await nextTick();
    expect(userProfileRef.value.workoutDaysPerWeek).toBeUndefined();
  });

  it("toggles, switches, and deselects workoutDurationMinutes cleanly", async () => {
    route.params = { step: "duration" };
    const mounted = mountWizard();
    unmountWizard = mounted.unmount;
    await nextTick();

    const min45Btn = findButtonByText(mounted.container, "45 min");
    const min60Btn = findButtonByText(mounted.container, "60 min");

    min45Btn.click();
    await nextTick();
    expect(userProfileRef.value.workoutDurationMinutes).toBe(45);

    min60Btn.click();
    await nextTick();
    expect(userProfileRef.value.workoutDurationMinutes).toBe(60);

    min60Btn.click();
    await nextTick();
    expect(userProfileRef.value.workoutDurationMinutes).toBeUndefined();
  });

  it("renders AppHeader title and navigates back in edit mode", async () => {
    route.params = { step: "days" };
    route.query = { mode: "edit" };
    const mounted = mountWizard();
    unmountWizard = mounted.unmount;
    await nextTick();

    const header = mounted.container.querySelector("header");
    expect(header).not.toBeNull();
    const h1 = header?.querySelector("h1");
    expect(h1?.textContent).toBe("Workout Days");

    const backBtn = header?.querySelector<HTMLButtonElement>('button[aria-label="Go Back"]');
    expect(backBtn).not.toBeNull();
    backBtn?.click();
    await nextTick();
    expect(backMock).toHaveBeenCalledTimes(1);
    expect(pushMock).not.toHaveBeenCalled();
  });

  describe("equipment step", () => {
    function setInputValue(container: HTMLElement, value: string): HTMLInputElement {
      const input = container.querySelector<HTMLInputElement>(
        'input[aria-label="Custom equipment"]',
      );
      if (!input) throw new Error("Custom equipment input not found");
      input.value = value;
      input.dispatchEvent(new Event("input"));
      return input;
    }

    function submitCustomForm(container: HTMLElement): void {
      const button = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Add custom equipment"]',
      );
      if (!button) throw new Error("Add custom equipment button not found");
      button.click();
    }

    it("toggles presets while preserving existing custom items", async () => {
      route.params = { step: "equipment" };
      userProfileRef.value = { equipmentAccess: ["Smith Machine"] };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      findButtonByText(mounted.container, "Dumbbells").click();
      await nextTick();

      expect(userProfileRef.value.equipmentAccess).toEqual(["dumbbells", "Smith Machine"]);
      expect(mounted.container.textContent).toContain("Smith Machine");
    });

    it("adds custom equipment, clears input, and removes custom entry cleanly", async () => {
      route.params = { step: "equipment" };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      const input = setInputValue(mounted.container, "Smith Machine");
      await nextTick();
      submitCustomForm(mounted.container);
      await nextTick();

      expect(userProfileRef.value.equipmentAccess).toEqual(["Smith Machine"]);
      expect(input.value).toBe("");
      expect(mounted.container.textContent).toContain("Smith Machine");

      const removeBtn = mounted.container.querySelector<HTMLButtonElement>(
        'button[aria-label="Remove Smith Machine"]',
      );
      expect(removeBtn).not.toBeNull();
      removeBtn?.click();
      await nextTick();

      expect(userProfileRef.value.equipmentAccess).toBeUndefined();
      expect(mounted.container.textContent).not.toContain("Smith Machine");
    });

    it("maps preset label input to canonical preset id and shows confirmation feedback", async () => {
      route.params = { step: "equipment" };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      const input = setInputValue(mounted.container, "Dumbbells");
      expect(input.placeholder).not.toContain(",");
      await nextTick();
      submitCustomForm(mounted.container);
      await nextTick();

      expect(userProfileRef.value.equipmentAccess).toEqual(["dumbbells"]);
      expect(mounted.container.querySelector('button[aria-label="Remove dumbbells"]')).toBeNull();
      expect(mounted.container.querySelector('[role="status"]')?.textContent?.trim()).toBe(
        "Selected preset: Dumbbells",
      );
    });

    it("shows inline error on invalid or duplicate custom equipment without mutating profile", async () => {
      route.params = { step: "equipment" };
      userProfileRef.value = { equipmentAccess: ["Smith Machine"] };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      setInputValue(mounted.container, "Rack, Bench");
      await nextTick();
      submitCustomForm(mounted.container);
      await nextTick();

      expect(mounted.container.textContent).toContain("Commas and line breaks are not allowed.");
      expect(userProfileRef.value.equipmentAccess).toEqual(["Smith Machine"]);

      setInputValue(mounted.container, "smith machine");
      await nextTick();
      submitCustomForm(mounted.container);
      await nextTick();

      expect(mounted.container.textContent).toContain("This equipment is already added.");
      expect(userProfileRef.value.equipmentAccess).toEqual(["Smith Machine"]);
    });

    it("disables unselected presets at 30 items while keeping selected presets toggleable", async () => {
      route.params = { step: "equipment" };
      const selectedPresets = ["bodyweight", "dumbbells", "kettlebells", "bench", "pull_up_bar"];
      const customItems = Array.from({ length: 25 }, (_, i) => `Custom ${i + 1}`);
      userProfileRef.value = { equipmentAccess: [...selectedPresets, ...customItems] };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      const unselectedBtn = findButtonByText(mounted.container, "Cable machine");
      const selectedBtn = findButtonByText(mounted.container, "Dumbbells");

      expect(unselectedBtn.disabled).toBe(true);
      expect(selectedBtn.disabled).toBe(false);

      unselectedBtn.click();
      await nextTick();
      expect(userProfileRef.value.equipmentAccess).toHaveLength(30);
      expect(userProfileRef.value.equipmentAccess).toContain("Custom 25");

      selectedBtn.click();
      await nextTick();
      expect(userProfileRef.value.equipmentAccess).toHaveLength(29);
      expect(userProfileRef.value.equipmentAccess).not.toContain("dumbbells");
      expect(unselectedBtn.disabled).toBe(false);
    });

    it("auto-commits valid pending custom input when leaving the equipment step", async () => {
      route.params = { step: "equipment" };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      setInputValue(mounted.container, "Leg press");
      await nextTick();

      findButtonByText(mounted.container, "Continue").click();
      await nextTick();

      expect(userProfileRef.value.equipmentAccess).toEqual(["Leg press"]);
    });
  });

  describe("extra step markdown editing", () => {
    const previewSelector = '[role="region"][aria-label="Additional context preview"]';

    function getPreview(container: HTMLElement): HTMLElement | null {
      return container.querySelector<HTMLElement>(previewSelector);
    }

    function getTextareaWrapper(container: HTMLElement): HTMLElement | null {
      return container.querySelector<HTMLTextAreaElement>("textarea")?.closest("div.relative")
        ?.parentElement as HTMLElement | null;
    }

    it("renders semantic region preview with Markdown when freeUserInput is non-empty and keeps textarea hidden", async () => {
      route.params = { step: "extra" };
      route.query = { mode: "edit" };
      userProfileRef.value = {
        freeUserInput: "# Injuries\n\n---\n\n- **Left knee** rehab",
      };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      const preview = getPreview(mounted.container);
      expect(preview).not.toBeNull();
      expect(
        mounted.container.querySelector('[role="button"][aria-label*="Additional"]'),
      ).toBeNull();
      expect(preview?.querySelector("h1")?.textContent).toBe("Injuries");
      expect(preview?.querySelector("hr")).not.toBeNull();
      expect(preview?.querySelector("ul li strong")?.textContent).toBe("Left knee");

      const textarea = mounted.container.querySelector<HTMLTextAreaElement>("textarea");
      expect(textarea).not.toBeNull();
      expect(textarea?.tabIndex).toBe(-1);
      const wrapper = getTextareaWrapper(mounted.container);
      expect(wrapper?.className).toContain("opacity-0");
      expect(wrapper?.className).toContain("pointer-events-none");
      expect(wrapper?.getAttribute("aria-hidden")).toBe("true");
    });

    it("synchronously focuses textarea with raw Markdown when clicking the preview", async () => {
      const rawMarkdown = "## Focus\n\n- **Squat** depth";
      route.params = { step: "extra" };
      route.query = { mode: "edit" };
      userProfileRef.value = { freeUserInput: rawMarkdown };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      const preview = getPreview(mounted.container);
      expect(preview).not.toBeNull();
      preview?.click();

      const textarea = mounted.container.querySelector<HTMLTextAreaElement>("textarea");
      expect(document.activeElement).toBe(textarea);

      await nextTick();
      expect(getPreview(mounted.container)).toBeNull();
      expect(textarea?.value).toBe(rawMarkdown);
      expect(textarea?.getAttribute("tabindex")).toBeNull();
      expect(getTextareaWrapper(mounted.container)?.className).not.toContain("opacity-0");
    });

    it("switches between preview and edit mode via Edit and Done buttons", async () => {
      route.params = { step: "extra" };
      route.query = { mode: "edit" };
      userProfileRef.value = { freeUserInput: "**Upper** focus" };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      const editBtn = findButtonByText(mounted.container, "Edit");
      editBtn.click();
      const textarea = mounted.container.querySelector<HTMLTextAreaElement>("textarea");
      expect(document.activeElement).toBe(textarea);
      await nextTick();

      expect(getPreview(mounted.container)).toBeNull();
      const doneBtn = findButtonByText(mounted.container, "Done");
      doneBtn.click();
      await nextTick();

      expect(getPreview(mounted.container)?.querySelector("strong")?.textContent).toBe("Upper");
      expect(document.activeElement).not.toBe(textarea);
    });

    it("does not switch to edit mode when clicking the preview with an active text selection", async () => {
      route.params = { step: "extra" };
      route.query = { mode: "edit" };
      userProfileRef.value = { freeUserInput: "**Selectable** text" };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      const selectionSpy = vi
        .spyOn(window, "getSelection")
        .mockReturnValue({ toString: () => "Selectable" } as Selection);
      try {
        getPreview(mounted.container)?.click();
        await nextTick();

        expect(getPreview(mounted.container)).not.toBeNull();
        expect(getTextareaWrapper(mounted.container)?.className).toContain("opacity-0");
      } finally {
        selectionSpy.mockRestore();
      }
    });

    it("keeps textarea active while typing from empty and renders Markdown on blur", async () => {
      route.params = { step: "extra" };
      route.query = { mode: "edit" };
      userProfileRef.value = {};
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      const textarea = mounted.container.querySelector<HTMLTextAreaElement>("textarea");
      expect(textarea).not.toBeNull();
      expect(getPreview(mounted.container)).toBeNull();
      expect(getTextareaWrapper(mounted.container)?.className).not.toContain("opacity-0");

      textarea?.dispatchEvent(new FocusEvent("focus"));
      await nextTick();

      if (textarea) {
        textarea.value = "# Notes\n\n---\n\n* **Mobility** work";
        textarea.dispatchEvent(new Event("input"));
      }
      await nextTick();

      expect(getPreview(mounted.container)).toBeNull();
      expect(getTextareaWrapper(mounted.container)?.className).not.toContain("opacity-0");

      textarea?.dispatchEvent(new FocusEvent("blur"));
      await nextTick();

      const preview = getPreview(mounted.container);
      expect(preview).not.toBeNull();
      expect(preview?.querySelector("h1")?.textContent).toBe("Notes");
      expect(preview?.querySelector("hr")).not.toBeNull();
      expect(preview?.querySelector("strong")?.textContent).toBe("Mobility");
    });

    it("clears whitespace-only input to undefined on blur so placeholder renders", async () => {
      route.params = { step: "extra" };
      route.query = { mode: "edit" };
      userProfileRef.value = { freeUserInput: "**Temp**" };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      getPreview(mounted.container)?.click();
      await nextTick();

      const textarea = mounted.container.querySelector<HTMLTextAreaElement>("textarea");
      expect(textarea).not.toBeNull();
      if (textarea) {
        textarea.value = "   ";
        textarea.dispatchEvent(new Event("input"));
        textarea.dispatchEvent(new FocusEvent("blur"));
      }
      await nextTick();

      expect(userProfileRef.value.freeUserInput).toBeUndefined();
      expect(getPreview(mounted.container)).toBeNull();
      expect(textarea?.value).toBe("");
      expect(textarea?.placeholder).not.toBe("");
      expect(getTextareaWrapper(mounted.container)?.className).not.toContain("opacity-0");
    });

    it("shows textarea instead of an empty preview when Markdown sanitizes to blank HTML", async () => {
      route.params = { step: "extra" };
      route.query = { mode: "edit" };
      userProfileRef.value = { freeUserInput: "<!-- hidden comment -->" };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      expect(getPreview(mounted.container)).toBeNull();
      expect(getTextareaWrapper(mounted.container)?.className).not.toContain("opacity-0");
    });

    it("strips disallowed HTML/XSS from the extra Markdown preview", async () => {
      route.params = { step: "extra" };
      route.query = { mode: "edit" };
      userProfileRef.value = {
        freeUserInput: "<script>alert(1)</script>\n\n**Safe** note",
      };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      const preview = getPreview(mounted.container);
      expect(preview).not.toBeNull();
      expect(preview?.querySelector("script")).toBeNull();
      expect(preview?.innerHTML).not.toContain("<script");
      expect(preview?.querySelector("strong")?.textContent).toBe("Safe");
    });

    it("resets editing state when navigating away from extra and back", async () => {
      route.params = { step: "extra" };
      route.query = { mode: "edit" };
      userProfileRef.value = { freeUserInput: "**Shoulder** rehab" };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      findButtonByText(mounted.container, "Edit").click();
      await nextTick();
      expect(getPreview(mounted.container)).toBeNull();

      route.params.step = "days";
      await nextTick();
      route.params.step = "extra";
      await nextTick();

      expect(getPreview(mounted.container)?.querySelector("strong")?.textContent).toBe("Shoulder");
    });

    it("normalizes whitespace-only freeUserInput when leaving extra without blur firing", async () => {
      route.params = { step: "extra" };
      route.query = { mode: "edit" };
      userProfileRef.value = { freeUserInput: "   " };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      route.params.step = "days";
      await nextTick();

      expect(userProfileRef.value.freeUserInput).toBeUndefined();
    });

    it("keeps Done button mounted when textarea blurs directly to Done (Shift+Tab) and exits when Done blurs away", async () => {
      route.params = { step: "extra" };
      route.query = { mode: "edit" };
      userProfileRef.value = {};
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      const textarea = mounted.container.querySelector<HTMLTextAreaElement>("textarea");
      textarea?.dispatchEvent(new FocusEvent("focus"));
      await nextTick();

      const doneBtn = findButtonByText(mounted.container, "Done");
      textarea?.dispatchEvent(new FocusEvent("blur", { relatedTarget: doneBtn }));
      await nextTick();

      expect(findButtonByText(mounted.container, "Done")).toBe(doneBtn);

      doneBtn.dispatchEvent(new FocusEvent("blur", { relatedTarget: null }));
      await nextTick();

      expect(
        Array.from(mounted.container.querySelectorAll("button")).find(
          (btn) => btn.textContent?.trim() === "Done",
        ),
      ).toBeUndefined();
    });
  });

  describe("avatar step", () => {
    it("renders image-only Rookie I build cards without body-type adjectives and preserves lazy defaults", async () => {
      route.params = { step: "avatar" };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      // Mounting avatar step must not eagerly mutate userProfile
      expect(userProfileRef.value.avatarGender).toBeUndefined();
      expect(userProfileRef.value.avatarStartBuild).toBeUndefined();

      const slimCard = mounted.container.querySelector<HTMLButtonElement>(
        'button[aria-label="Slim"]',
      );
      const standardCard = mounted.container.querySelector<HTMLButtonElement>(
        'button[aria-label="Standard"]',
      );
      const fullCard = mounted.container.querySelector<HTMLButtonElement>(
        'button[aria-label="Full"]',
      );

      expect(slimCard).not.toBeNull();
      expect(standardCard).not.toBeNull();
      expect(fullCard).not.toBeNull();

      // Visual-only cards must not display visible body-type labels underneath or via img alt fallback
      expect(slimCard?.textContent?.trim()).toBe("");
      expect(fullCard?.textContent?.trim()).toBe("");
      expect(fullCard?.querySelector("img")?.getAttribute("alt")).toBe("");

      // Clicking build card alone sets avatarStartBuild without eagerly mutating avatarGender
      fullCard?.click();
      await nextTick();
      expect(userProfileRef.value.avatarStartBuild).toBe("full");
      expect(userProfileRef.value.avatarGender).toBeUndefined();

      // Switch gender to Female and verify Rookie I card preview updates
      findButtonByText(mounted.container, "Female").click();
      await nextTick();
      expect(userProfileRef.value.avatarGender).toBe("female");
      expect(fullCard?.querySelector("img")?.getAttribute("src")).toBe(
        "/assets/ranks/female/rank-1-full.webp",
      );

      // Clicking already-selected Female toggle must not deselect to undefined
      findButtonByText(mounted.container, "Female").click();
      await nextTick();
      expect(userProfileRef.value.avatarGender).toBe("female");

      // Clicking already-selected build card must not deselect it
      fullCard?.click();
      await nextTick();
      expect(userProfileRef.value.avatarStartBuild).toBe("full");

      // Continue advances cleanly to 'extra' without skipping it
      findButtonByText(mounted.container, "Continue").click();
      await nextTick();
      expect(replaceMock).toHaveBeenCalledWith(
        expect.objectContaining({ params: { step: "extra" } }),
      );
    });

    it("hides merge note and keeps builds enabled at level 14, then locks builds and shows note at level 15", async () => {
      route.params = { step: "avatar" };
      route.query = { mode: "edit" };
      userLevelRef.value = 14;

      const mountedBelow = mountWizard();
      unmountWizard = mountedBelow.unmount;
      await nextTick();
      expect(mountedBelow.container.textContent).not.toContain(
        "Starting physique applies during Rookie I–III; Male/Female stays editable.",
      );
      expect(
        mountedBelow.container.querySelector<HTMLButtonElement>('button[aria-label="Full"]')
          ?.disabled,
      ).toBe(false);
      mountedBelow.unmount();
      unmountWizard = undefined;

      userLevelRef.value = 15;
      const mountedAt = mountWizard();
      unmountWizard = mountedAt.unmount;
      await nextTick();

      expect(mountedAt.container.textContent).toContain(
        "Starting physique applies during Rookie I–III; Male/Female stays editable.",
      );
      expect(
        mountedAt.container.querySelector<HTMLButtonElement>('button[aria-label="Slim"]')?.disabled,
      ).toBe(true);
      expect(
        mountedAt.container.querySelector<HTMLButtonElement>('button[aria-label="Standard"]')
          ?.disabled,
      ).toBe(true);
      expect(
        mountedAt.container.querySelector<HTMLButtonElement>('button[aria-label="Full"]')?.disabled,
      ).toBe(true);
      expect(findButtonByText(mountedAt.container, "Male").disabled).toBe(false);
      expect(findButtonByText(mountedAt.container, "Female").disabled).toBe(false);
    });
  });

  describe("edit-only priorities step", () => {
    it("toggles focus muscles up to max 3, switches mutual exclusivity, and toggles Legs maintain preset without adding to onboarding stepper", async () => {
      route.params = { step: "priorities" };
      route.query = { mode: "edit" };
      const mounted = mountWizard();
      unmountWizard = mounted.unmount;
      await nextTick();

      expect(mounted.container.querySelector("header h1")?.textContent).toBe("Muscle Priorities");

      const focusContainer = mounted.container.querySelector<HTMLElement>(
        '[data-testid="priorities-focus-chips"]',
      )!;
      const maintainContainer = mounted.container.querySelector<HTMLElement>(
        '[data-testid="priorities-maintain-chips"]',
      )!;
      expect(focusContainer).not.toBeNull();
      expect(maintainContainer).not.toBeNull();

      findButtonByText(focusContainer, "Chest").click();
      await nextTick();
      findButtonByText(focusContainer, "Lats").click();
      await nextTick();
      findButtonByText(focusContainer, "Side Delts").click();
      await nextTick();

      expect(userProfileRef.value.musclePriorities).toEqual({
        Chest: "focus",
        Lats: "focus",
        "Side Delts": "focus",
      });
      // 4th focus button is disabled at max 3
      expect(findButtonByText(focusContainer, "Biceps").disabled).toBe(true);

      // 1-tap Legs preset in Maintain sets Quads, Hamstrings, Glutes
      const legsPreset = mounted.container.querySelector<HTMLButtonElement>(
        '[data-testid="priorities-legs-preset"]',
      )!;
      legsPreset.click();
      await nextTick();
      expect(userProfileRef.value.musclePriorities).toEqual({
        Chest: "focus",
        Lats: "focus",
        "Side Delts": "focus",
        Quads: "maintain",
        Hamstrings: "maintain",
        Glutes: "maintain",
      });

      // Clicking Chest in Maintain overrides Focus (mutual exclusivity)
      findButtonByText(maintainContainer, "Chest").click();
      await nextTick();
      expect(userProfileRef.value.musclePriorities?.Chest).toBe("maintain");
      expect(findButtonByText(focusContainer, "Biceps").disabled).toBe(false);
    });
  });
});
