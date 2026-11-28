import { Capacitor } from "@capacitor/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent } from "vue";
import { useViewportRecovery } from "./useViewportRecovery";

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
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

describe("useViewportRecovery", () => {
  const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, "visibilityState");
  const originalScrollXDescriptor = Object.getOwnPropertyDescriptor(window, "scrollX");
  const originalScrollYDescriptor = Object.getOwnPropertyDescriptor(window, "scrollY");
  const originalScrollToDescriptor = Object.getOwnPropertyDescriptor(window, "scrollTo");
  const originalUserAgentDescriptor = Object.getOwnPropertyDescriptor(navigator, "userAgent");
  const originalMaxTouchPointsDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    "maxTouchPoints",
  );

  let scrollToSpy: ReturnType<typeof vi.fn>;
  let visibilityState: DocumentVisibilityState;

  function setUserAgent(ua: string, maxTouchPoints = 0): void {
    Object.defineProperty(navigator, "userAgent", {
      value: ua,
      configurable: true,
    });
    Object.defineProperty(navigator, "maxTouchPoints", {
      value: maxTouchPoints,
      configurable: true,
    });
  }

  function mountHost() {
    const Host = defineComponent({
      setup() {
        useViewportRecovery();
        return () => null;
      },
    });
    const app = createApp(Host);
    app.mount(document.createElement("div"));
    return app;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    visibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      get: () => visibilityState,
      configurable: true,
    });
    Object.defineProperty(window, "scrollX", { value: 0, writable: true, configurable: true });
    Object.defineProperty(window, "scrollY", { value: 0, writable: true, configurable: true });
    scrollToSpy = vi.fn();
    Object.defineProperty(window, "scrollTo", {
      value: scrollToSpy,
      writable: true,
      configurable: true,
    });
    document.body.style.bottom = "";
  });

  afterEach(() => {
    vi.useRealTimers();
    restorePropertyDescriptor(document, "visibilityState", originalVisibilityDescriptor);
    restorePropertyDescriptor(window, "scrollX", originalScrollXDescriptor);
    restorePropertyDescriptor(window, "scrollY", originalScrollYDescriptor);
    restorePropertyDescriptor(window, "scrollTo", originalScrollToDescriptor);
    restorePropertyDescriptor(navigator, "userAgent", originalUserAgentDescriptor);
    restorePropertyDescriptor(navigator, "maxTouchPoints", originalMaxTouchPointsDescriptor);
    document.body.style.bottom = "";
    vi.restoreAllMocks();
  });

  it("coalesces back-to-back resume events via rAF and runs 350ms follow-up on iOS", () => {
    setUserAgent(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    );
    document.body.style.bottom = "0px";
    const bottomValues: string[] = [];
    const style = document.body.style;
    const originalSet = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, "bottom");
    vi.spyOn(style, "bottom", "set").mockImplementation((val: string) => {
      bottomValues.push(val);
      originalSet?.set?.call(style, val);
    });

    const app = mountHost();

    // 1. visibilitychange + focus in the same frame coalesce to one rAF reflow
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    expect(scrollToSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(16);
    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).toHaveBeenLastCalledWith(0, 0);
    expect(bottomValues).toEqual(["1px", "0px"]);

    // Follow-up at 350ms when still visible
    vi.advanceTimersByTime(350);
    expect(scrollToSpy).toHaveBeenCalledTimes(2);
    expect(bottomValues).toEqual(["1px", "0px", "1px", "0px"]);

    // 2. pageshow with persisted = true
    const pageshowEvent = new Event("pageshow") as PageTransitionEvent;
    Object.defineProperty(pageshowEvent, "persisted", { value: true });
    window.dispatchEvent(pageshowEvent);
    vi.advanceTimersByTime(16);
    expect(scrollToSpy).toHaveBeenCalledTimes(3);

    // Follow-up skipped if document became hidden before 350ms
    visibilityState = "hidden";
    vi.advanceTimersByTime(350);
    expect(scrollToSpy).toHaveBeenCalledTimes(3);

    app.unmount();
  });

  it("treats iPadOS desktop UA (Macintosh with maxTouchPoints > 1) as iOS", () => {
    setUserAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
      5,
    );
    const app = mountHost();

    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(16);
    expect(scrollToSpy).toHaveBeenCalledWith(0, 0);

    app.unmount();
  });

  it("skips recovery when an editable element is focused and cancels pending follow-up on focusin", () => {
    setUserAgent(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    );
    const input = document.createElement("input");
    document.body.appendChild(input);

    const app = mountHost();

    // Case A: input receives focus right after resume, cancelling pending rAF / 350ms timer even if blurred afterwards
    document.dispatchEvent(new Event("visibilitychange"));
    input.focus();
    input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    input.blur();
    vi.advanceTimersByTime(400);
    expect(scrollToSpy).not.toHaveBeenCalled();

    // Case B: window focus fires while input is already activeElement
    input.focus();
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(400);
    expect(scrollToSpy).not.toHaveBeenCalled();

    input.remove();
    app.unmount();
  });

  it("does nothing on native Capacitor platforms", () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    setUserAgent(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    );

    const app = mountHost();
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(400);
    expect(scrollToSpy).not.toHaveBeenCalled();

    app.unmount();
  });

  it("ignores visibilitychange when hidden and pageshow when persisted is false", () => {
    setUserAgent(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    );
    const app = mountHost();

    visibilityState = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));

    const pageshowEvent = new Event("pageshow") as PageTransitionEvent;
    Object.defineProperty(pageshowEvent, "persisted", { value: false });
    window.dispatchEvent(pageshowEvent);

    vi.advanceTimersByTime(400);
    expect(scrollToSpy).not.toHaveBeenCalled();

    app.unmount();
  });

  it("only calls scrollTo(0, 0) on non-iOS when window is scrolled, without touching body.style.bottom", () => {
    setUserAgent("Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0.0.0");
    const bottomSetterSpy = vi.spyOn(document.body.style, "bottom", "set");

    const app = mountHost();

    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(16);
    expect(scrollToSpy).not.toHaveBeenCalled();
    expect(bottomSetterSpy).not.toHaveBeenCalled();

    Object.defineProperty(window, "scrollY", { value: 120, configurable: true });
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(16);
    expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
    expect(bottomSetterSpy).not.toHaveBeenCalled();

    app.unmount();
  });

  it("removes event listeners and clears pending timer and rAF on unmount", () => {
    setUserAgent(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    );
    const app = mountHost();

    window.dispatchEvent(new Event("focus"));
    app.unmount();

    vi.advanceTimersByTime(400);
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(400);
    expect(scrollToSpy).not.toHaveBeenCalled();
  });
});
