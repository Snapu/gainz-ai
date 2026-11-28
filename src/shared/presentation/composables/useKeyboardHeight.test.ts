import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent } from "vue";
import { useKeyboardHeight } from "./useKeyboardHeight";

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

describe("useKeyboardHeight", () => {
  const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, "visibilityState");
  const originalViewportDescriptor = Object.getOwnPropertyDescriptor(window, "visualViewport");
  const originalInnerHeightDescriptor = Object.getOwnPropertyDescriptor(window, "innerHeight");

  let resizeListeners: Array<() => void> = [];
  let scrollListeners: Array<() => void> = [];
  let mockViewport: {
    height: number;
    offsetTop: number;
    addEventListener: ReturnType<typeof vi.fn>;
    removeEventListener: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    resizeListeners = [];
    scrollListeners = [];
    mockViewport = {
      height: 852,
      offsetTop: 0,
      addEventListener: vi.fn((event: string, cb: () => void) => {
        if (event === "resize") resizeListeners.push(cb);
        if (event === "scroll") scrollListeners.push(cb);
      }),
      removeEventListener: vi.fn((event: string, cb: () => void) => {
        if (event === "resize") resizeListeners = resizeListeners.filter((l) => l !== cb);
        if (event === "scroll") scrollListeners = scrollListeners.filter((l) => l !== cb);
      }),
    };

    Object.defineProperty(window, "visualViewport", {
      value: mockViewport,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(window, "innerHeight", {
      value: 852,
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    restorePropertyDescriptor(document, "visibilityState", originalVisibilityDescriptor);
    restorePropertyDescriptor(window, "visualViewport", originalViewportDescriptor);
    restorePropertyDescriptor(window, "innerHeight", originalInnerHeightDescriptor);
    vi.restoreAllMocks();
  });

  it("computes keyboardHeight when visualViewport shrinks without offsetTop panning (e.g. ExerciseSelector top search input)", () => {
    let api: ReturnType<typeof useKeyboardHeight> | undefined;
    const Host = defineComponent({
      setup() {
        api = useKeyboardHeight();
        return () => null;
      },
    });
    const app = createApp(Host);
    app.mount(document.createElement("div"));

    api?.startTracking();
    expect(api?.visibleHeight.value).toBe(852);
    expect(api?.keyboardHeight.value).toBe(0);

    // Keyboard opens (394px tall), offsetTop stays 0
    mockViewport.height = 458;
    for (const cb of resizeListeners) cb();

    expect(api?.visibleHeight.value).toBe(458);
    expect(api?.keyboardHeight.value).toBe(394);

    app.unmount();
  });

  it("subtracts visualViewport.offsetTop on iOS so fixed bottom sheets are not double-shifted above the keyboard", () => {
    let api: ReturnType<typeof useKeyboardHeight> | undefined;
    const Host = defineComponent({
      setup() {
        api = useKeyboardHeight();
        return () => null;
      },
    });
    const app = createApp(Host);
    app.mount(document.createElement("div"));

    api?.startTracking();

    // iOS opens 394px keyboard AND pans visualViewport down by 394px (offsetTop = 394)
    mockViewport.height = 458;
    mockViewport.offsetTop = 394;
    for (const cb of resizeListeners) cb();
    for (const cb of scrollListeners) cb();

    expect(api?.visibleHeight.value).toBe(458);
    // In layout viewport coordinates, bottom of visual viewport is at 394 + 458 = 852 (bottom: 0px)
    expect(api?.keyboardHeight.value).toBe(0);

    // Partial visualViewport pan (offsetTop = 150)
    mockViewport.offsetTop = 150;
    for (const cb of scrollListeners) cb();
    expect(api?.keyboardHeight.value).toBe(244);

    // Stop tracking resets values
    api?.stopTracking();
    expect(api?.visibleHeight.value).toBe(852);
    expect(api?.keyboardHeight.value).toBe(0);

    app.unmount();
  });

  it("re-syncs stuck keyboardHeight when visualViewport recovers without resize on visibilitychange, pageshow, focus, and focusout", () => {
    vi.useFakeTimers();
    let visibilityState: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      get: () => visibilityState,
      configurable: true,
    });

    let api: ReturnType<typeof useKeyboardHeight> | undefined;
    const Host = defineComponent({
      setup() {
        api = useKeyboardHeight();
        return () => null;
      },
    });
    const app = createApp(Host);
    app.mount(document.createElement("div"));

    api?.startTracking();

    const triggerStuckKeyboard = () => {
      mockViewport.height = 458;
      mockViewport.offsetTop = 0;
      for (const cb of resizeListeners) cb();
      expect(api?.keyboardHeight.value).toBe(394);
    };

    // 1. visibilitychange -> visible
    triggerStuckKeyboard();
    mockViewport.height = 852; // Recovered silently in WebKit without firing resize
    visibilityState = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(api?.visibleHeight.value).toBe(852);
    expect(api?.keyboardHeight.value).toBe(0);

    // 2. pageshow
    triggerStuckKeyboard();
    mockViewport.height = 852;
    window.dispatchEvent(new Event("pageshow"));
    expect(api?.visibleHeight.value).toBe(852);
    expect(api?.keyboardHeight.value).toBe(0);

    // 3. focus
    triggerStuckKeyboard();
    mockViewport.height = 852;
    window.dispatchEvent(new Event("focus"));
    expect(api?.visibleHeight.value).toBe(852);
    expect(api?.keyboardHeight.value).toBe(0);

    // 4. focusout with delayed iOS restoration after 350ms
    triggerStuckKeyboard();
    document.dispatchEvent(new Event("focusout"));
    expect(api?.keyboardHeight.value).toBe(394);
    mockViewport.height = 852;
    vi.advanceTimersByTime(350);
    expect(api?.visibleHeight.value).toBe(852);
    expect(api?.keyboardHeight.value).toBe(0);

    app.unmount();
  });

  it("ignores visibilitychange when hidden, skips delayed timer if hidden, and cancels pending resync timer on stopTracking", () => {
    vi.useFakeTimers();
    let visibilityState: DocumentVisibilityState = "hidden";
    Object.defineProperty(document, "visibilityState", {
      get: () => visibilityState,
      configurable: true,
    });

    let api: ReturnType<typeof useKeyboardHeight> | undefined;
    const Host = defineComponent({
      setup() {
        api = useKeyboardHeight();
        return () => null;
      },
    });
    const app = createApp(Host);
    app.mount(document.createElement("div"));

    api?.startTracking();
    mockViewport.height = 458;
    for (const cb of resizeListeners) cb();
    expect(api?.keyboardHeight.value).toBe(394);

    // Silent recovery while still hidden should NOT sync on hidden event
    mockViewport.height = 852;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(api?.keyboardHeight.value).toBe(394);

    // Delayed timer should skip update if document is still hidden when 350ms elapses
    mockViewport.height = 458;
    for (const cb of resizeListeners) cb();
    window.dispatchEvent(new Event("focus"));
    mockViewport.height = 852;
    vi.advanceTimersByTime(350);
    expect(api?.keyboardHeight.value).toBe(394);

    // Schedule delayed sync via focus while visible, then stopTracking before 350ms
    visibilityState = "visible";
    mockViewport.height = 458;
    for (const cb of resizeListeners) cb();
    window.dispatchEvent(new Event("focus"));
    api?.stopTracking();
    mockViewport.height = 600;
    vi.advanceTimersByTime(350);
    expect(api?.visibleHeight.value).toBe(852);

    app.unmount();
  });

  it("handles duplicate startTracking calls cleanly and ignores startTracking after unmount", () => {
    let api: ReturnType<typeof useKeyboardHeight> | undefined;
    const Host = defineComponent({
      setup() {
        api = useKeyboardHeight();
        return () => null;
      },
    });
    const app = createApp(Host);
    app.mount(document.createElement("div"));

    // Calling startTracking twice (e.g. from @update:open and watch(props.open))
    api?.startTracking();
    api?.startTracking();

    api?.stopTracking();
    mockViewport.height = 500;
    window.dispatchEvent(new Event("focus"));
    expect(api?.visibleHeight.value).toBe(852);
    expect(resizeListeners).toHaveLength(0);

    // Unmount and verify a late nextTick startTracking() call is a no-op
    app.unmount();
    api?.startTracking();
    expect(resizeListeners).toHaveLength(0);
    expect(scrollListeners).toHaveLength(0);
  });
});
