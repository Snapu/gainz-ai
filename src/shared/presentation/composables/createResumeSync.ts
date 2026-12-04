const DEFAULT_RESYNC_DELAY_MS = 350;

/**
 * Coordinates immediate and delayed re-synchronization across Web/PWA resume and
 * keyboard-dismiss transitions (`visibilitychange`, `pageshow`, `focus`, `focusout`)
 * so iOS WebKit layout/viewport state recovers even when `visualViewport.resize`
 * is skipped or fires mid-animation.
 */
export function createResumeSync(
  onSync: () => void,
  delayMs = DEFAULT_RESYNC_DELAY_MS,
): {
  start: () => void;
  stop: () => void;
} {
  let active = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clearTimer(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function scheduleSync(): void {
    onSync();
    if (!active) return;
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      if (!active) return;
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        onSync();
      }
    }, delayMs);
  }

  function handleVisibilityChange(): void {
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      scheduleSync();
    }
  }

  function start(): void {
    if (active) return;
    active = true;
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
      document.addEventListener("focusout", scheduleSync);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("pageshow", scheduleSync);
      window.addEventListener("focus", scheduleSync);
    }
  }

  function stop(): void {
    clearTimer();
    if (!active) return;
    active = false;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      document.removeEventListener("focusout", scheduleSync);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("pageshow", scheduleSync);
      window.removeEventListener("focus", scheduleSync);
    }
  }

  return { start, stop };
}
