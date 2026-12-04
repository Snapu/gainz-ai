import { Capacitor } from "@capacitor/core";
import { onMounted, onUnmounted } from "vue";

const RECOVERY_DELAY_MS = 350;

function isIOSDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function isEditableElement(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
}

function recoverViewport(): void {
  if (isEditableElement(document.activeElement)) return;
  const ios = isIOSDevice();
  if (ios || window.scrollX !== 0 || window.scrollY !== 0) {
    window.scrollTo(0, 0);
  }
  if (ios && document.body) {
    const prevBottom = document.body.style.bottom;
    document.body.style.bottom = "1px";
    void document.body.offsetHeight;
    document.body.style.bottom = prevBottom;
  }
}

/**
 * Recovers the iOS standalone PWA viewport when returning from the app switcher
 * or bfcache by resetting accidental document scroll and nudging a synchronous
 * fixed-body layout recalculation without unmounting or hiding `#app`.
 */
export function useViewportRecovery(): void {
  if (
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    Capacitor.isNativePlatform()
  ) {
    return;
  }

  let rafId: number | null = null;
  let recoveryTimer: ReturnType<typeof setTimeout> | null = null;

  function clearPending(): void {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (recoveryTimer !== null) {
      clearTimeout(recoveryTimer);
      recoveryTimer = null;
    }
  }

  function scheduleRecovery(): void {
    if (isEditableElement(document.activeElement)) {
      clearPending();
      return;
    }
    if (rafId === null) {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (document.visibilityState === "visible") {
          recoverViewport();
        }
      });
    }
    if (recoveryTimer !== null) {
      clearTimeout(recoveryTimer);
    }
    recoveryTimer = setTimeout(() => {
      recoveryTimer = null;
      if (document.visibilityState === "visible") {
        recoverViewport();
      }
    }, RECOVERY_DELAY_MS);
  }

  function handleVisibilityChange(): void {
    if (document.visibilityState === "visible") {
      scheduleRecovery();
    }
  }

  function handlePageShow(event: PageTransitionEvent): void {
    if (event.persisted) {
      scheduleRecovery();
    }
  }

  function handleFocusIn(event: FocusEvent): void {
    if (isEditableElement(event.target instanceof Element ? event.target : null)) {
      clearPending();
    }
  }

  onMounted(() => {
    document.addEventListener("visibilitychange", handleVisibilityChange);
    document.addEventListener("focusin", handleFocusIn);
    window.addEventListener("pageshow", handlePageShow);
    window.addEventListener("focus", scheduleRecovery);
  });

  onUnmounted(() => {
    clearPending();
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    document.removeEventListener("focusin", handleFocusIn);
    window.removeEventListener("pageshow", handlePageShow);
    window.removeEventListener("focus", scheduleRecovery);
  });
}
