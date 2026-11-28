import { Capacitor } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent } from "vue";
import { _resetKeyboardStateForTesting, useKeyboard } from "./useKeyboard";

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
  },
}));

vi.mock("@capacitor/keyboard", () => ({
  Keyboard: {
    addListener: vi.fn().mockImplementation(() => {
      return Promise.resolve({
        remove: vi.fn(),
      });
    }),
  },
}));

function restorePropertyDescriptor(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor);
  } else {
    delete (target as Record<PropertyKey, unknown>)[key];
  }
}

describe("useKeyboard", () => {
  const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, "visibilityState");
  const originalViewportDescriptor = Object.getOwnPropertyDescriptor(window, "visualViewport");
  const originalInnerHeightDescriptor = Object.getOwnPropertyDescriptor(window, "innerHeight");

  beforeEach(() => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    _resetKeyboardStateForTesting();
  });

  afterEach(() => {
    vi.useRealTimers();
    _resetKeyboardStateForTesting();
    restorePropertyDescriptor(document, "visibilityState", originalVisibilityDescriptor);
    restorePropertyDescriptor(window, "visualViewport", originalViewportDescriptor);
    restorePropertyDescriptor(window, "innerHeight", originalInnerHeightDescriptor);
    vi.restoreAllMocks();
  });

  it("provides reactive readonly isKeyboardVisible", () => {
    const { isKeyboardVisible } = useKeyboard();
    expect(isKeyboardVisible.value).toBe(false);
  });

  it("subscribes and unsubscribes to keyboard events on native component mount/unmount", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    const callbacks: Record<string, () => void> = {};
    const mockRemove = vi.fn();

    vi.mocked(Keyboard.addListener).mockImplementation((event: string, cb: () => void) => {
      callbacks[event] = cb;
      return Promise.resolve({ remove: mockRemove });
    });

    let vmInstance: { isKeyboardVisible: { value: boolean } } | undefined;
    const TestComponent = defineComponent({
      setup() {
        const { isKeyboardVisible } = useKeyboard();
        vmInstance = { isKeyboardVisible };
        return { isKeyboardVisible };
      },
      template: `<div></div>`,
    });

    const el = document.createElement("div");
    const app = createApp(TestComponent);
    app.mount(el);

    expect(vmInstance?.isKeyboardVisible.value).toBe(false);

    // iOS willShow
    callbacks.keyboardWillShow?.();
    expect(vmInstance?.isKeyboardVisible.value).toBe(true);

    // iOS willHide
    callbacks.keyboardWillHide?.();
    expect(vmInstance?.isKeyboardVisible.value).toBe(false);

    // Android didShow
    callbacks.keyboardDidShow?.();
    expect(vmInstance?.isKeyboardVisible.value).toBe(true);

    // Android didHide
    callbacks.keyboardDidHide?.();
    expect(vmInstance?.isKeyboardVisible.value).toBe(false);

    app.unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockRemove).toHaveBeenCalledTimes(4);
  });

  it("resets isKeyboardVisible to false when all subscribers unmount while keyboard was visible", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    const callbacks: Record<string, () => void> = {};
    vi.mocked(Keyboard.addListener).mockImplementation((event: string, cb: () => void) => {
      callbacks[event] = cb;
      return Promise.resolve({ remove: vi.fn() });
    });

    let vmInstance: { isKeyboardVisible: { value: boolean } } | undefined;
    const TestComponent = defineComponent({
      setup() {
        const { isKeyboardVisible } = useKeyboard();
        vmInstance = { isKeyboardVisible };
        return { isKeyboardVisible };
      },
      template: `<div></div>`,
    });

    const el = document.createElement("div");
    const app = createApp(TestComponent);
    app.mount(el);

    callbacks.keyboardWillShow?.();
    expect(vmInstance?.isKeyboardVisible.value).toBe(true);

    app.unmount();
    expect(vmInstance?.isKeyboardVisible.value).toBe(false);
  });

  it("safely handles rejected listener promises without unhandled errors", async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Keyboard.addListener).mockReturnValue(
      Promise.reject(new Error('"Keyboard" plugin is not implemented on web')),
    );

    const TestComponent = defineComponent({
      setup() {
        const { isKeyboardVisible } = useKeyboard();
        return { isKeyboardVisible };
      },
      template: `<div></div>`,
    });

    const el = document.createElement("div");
    const app = createApp(TestComponent);

    expect(() => app.mount(el)).not.toThrow();
    app.unmount();
  });

  it("does not attach web viewport listeners on native Capacitor platforms so body resize does not reset keyboard visibility", () => {
    vi.useFakeTimers();
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);

    const callbacks: Record<string, () => void> = {};
    vi.mocked(Keyboard.addListener).mockImplementation((event: string, cb: () => void) => {
      callbacks[event] = cb;
      return Promise.resolve({ remove: vi.fn() });
    });

    const mockViewport = {
      height: 800,
      scale: 1,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    Object.defineProperty(window, "visualViewport", {
      value: mockViewport,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 800,
      writable: true,
      configurable: true,
    });

    let vmInstance: { isKeyboardVisible: { value: boolean } } | undefined;
    const TestComponent = defineComponent({
      setup() {
        const { isKeyboardVisible } = useKeyboard();
        vmInstance = { isKeyboardVisible };
        return { isKeyboardVisible };
      },
      template: `<div></div>`,
    });

    const app = createApp(TestComponent);
    app.mount(document.createElement("div"));

    expect(mockViewport.addEventListener).not.toHaveBeenCalled();

    // Native keyboard opens and Capacitor resize="body" shrinks window.innerHeight to match visualViewport
    callbacks.keyboardWillShow?.();
    expect(vmInstance?.isKeyboardVisible.value).toBe(true);

    mockViewport.height = 500;
    Object.defineProperty(window, "innerHeight", {
      value: 500,
      writable: true,
      configurable: true,
    });
    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pageshow"));
    document.dispatchEvent(new Event("focusout"));
    vi.advanceTimersByTime(350);

    expect(vmInstance?.isKeyboardVisible.value).toBe(true);

    app.unmount();
  });

  it("detects keyboard via window.visualViewport in mobile PWA mode", async () => {
    let triggerResize = () => {};
    const mockViewport = {
      height: 800,
      scale: 1,
      addEventListener: vi.fn((event: string, cb: () => void) => {
        if (event === "resize") triggerResize = cb;
      }),
      removeEventListener: vi.fn(),
    };

    Object.defineProperty(window, "visualViewport", {
      value: mockViewport,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 800,
      writable: true,
      configurable: true,
    });

    let vmInstance: { isKeyboardVisible: { value: boolean } } | undefined;
    const TestComponent = defineComponent({
      setup() {
        const { isKeyboardVisible } = useKeyboard();
        vmInstance = { isKeyboardVisible };
        return { isKeyboardVisible };
      },
      template: `<div></div>`,
    });

    const el = document.createElement("div");
    const app = createApp(TestComponent);
    app.mount(el);

    expect(mockViewport.addEventListener).toHaveBeenCalledWith("resize", expect.any(Function));
    expect(vmInstance?.isKeyboardVisible.value).toBe(false);

    // Virtual keyboard opens (takes 300px, viewport shrinks from 800 to 500)
    mockViewport.height = 500;
    triggerResize();
    expect(vmInstance?.isKeyboardVisible.value).toBe(true);

    // Virtual keyboard closes (restores to 800)
    mockViewport.height = 800;
    triggerResize();
    expect(vmInstance?.isKeyboardVisible.value).toBe(false);

    app.unmount();
    expect(mockViewport.removeEventListener).toHaveBeenCalledWith("resize", expect.any(Function));
  });

  it("resets stuck isKeyboardVisible on visibilitychange, pageshow, focus, focusout, and window resize including delayed restoration", () => {
    vi.useFakeTimers();
    let visibilityState: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      get: () => visibilityState,
      configurable: true,
    });

    let triggerViewportResize = () => {};
    const mockViewport = {
      height: 800,
      scale: 1,
      addEventListener: vi.fn((event: string, cb: () => void) => {
        if (event === "resize") triggerViewportResize = cb;
      }),
      removeEventListener: vi.fn(),
    };

    Object.defineProperty(window, "visualViewport", {
      value: mockViewport,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 800,
      writable: true,
      configurable: true,
    });

    let vmInstance: { isKeyboardVisible: { value: boolean } } | undefined;
    const TestComponent = defineComponent({
      setup() {
        const { isKeyboardVisible } = useKeyboard();
        vmInstance = { isKeyboardVisible };
        return { isKeyboardVisible };
      },
      template: `<div></div>`,
    });

    const app = createApp(TestComponent);
    app.mount(document.createElement("div"));

    const openKeyboard = () => {
      mockViewport.height = 500;
      triggerViewportResize();
      expect(vmInstance?.isKeyboardVisible.value).toBe(true);
    };

    // 1. visibilitychange -> hidden is ignored, visible syncs
    openKeyboard();
    mockViewport.height = 800;
    visibilityState = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(vmInstance?.isKeyboardVisible.value).toBe(true);

    visibilityState = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(vmInstance?.isKeyboardVisible.value).toBe(false);

    // 2. pageshow
    openKeyboard();
    mockViewport.height = 800;
    window.dispatchEvent(new Event("pageshow"));
    expect(vmInstance?.isKeyboardVisible.value).toBe(false);

    // 3. focus with delayed restoration after 350ms
    openKeyboard();
    window.dispatchEvent(new Event("focus"));
    expect(vmInstance?.isKeyboardVisible.value).toBe(true);
    mockViewport.height = 800;
    vi.advanceTimersByTime(350);
    expect(vmInstance?.isKeyboardVisible.value).toBe(false);

    // 4. focusout with delayed restoration after 350ms
    openKeyboard();
    document.dispatchEvent(new Event("focusout"));
    expect(vmInstance?.isKeyboardVisible.value).toBe(true);
    mockViewport.height = 800;
    vi.advanceTimersByTime(350);
    expect(vmInstance?.isKeyboardVisible.value).toBe(false);

    // 5. window resize
    openKeyboard();
    mockViewport.height = 800;
    window.dispatchEvent(new Event("resize"));
    expect(vmInstance?.isKeyboardVisible.value).toBe(false);

    // Cleanup on unmount cancels pending timer & removes all listeners
    openKeyboard();
    window.dispatchEvent(new Event("focus"));
    app.unmount();
    expect(vmInstance?.isKeyboardVisible.value).toBe(false);

    mockViewport.height = 500;
    vi.advanceTimersByTime(350);
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pageshow"));
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("focusout"));
    window.dispatchEvent(new Event("resize"));
    expect(vmInstance?.isKeyboardVisible.value).toBe(false);
  });
});
