import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";
import {
  type DeepReadonly,
  getCurrentInstance,
  onMounted,
  onUnmounted,
  type Ref,
  readonly,
  ref,
} from "vue";
import { createResumeSync } from "./createResumeSync";

const isKeyboardVisible = ref(false);
let activeSubscribers = 0;
let listenerHandles: Promise<PluginListenerHandle>[] = [];
let visualViewportHandler: (() => void) | null = null;

function handleViewportResize(): void {
  if (typeof window === "undefined" || !window.visualViewport) return;
  const viewport = window.visualViewport;
  const heightDiff = window.innerHeight - viewport.height;
  // Ignore pinch-zoom (scale > 1.05) and detect virtual keyboard height (> 150px)
  if (viewport.scale <= 1.05 && heightDiff > 150) {
    isKeyboardVisible.value = true;
  } else if (heightDiff <= 50) {
    isKeyboardVisible.value = false;
  }
}

const resumeSync = createResumeSync(handleViewportResize);

function cleanupWebListeners(): void {
  resumeSync.stop();
  if (typeof window !== "undefined") {
    window.removeEventListener("resize", handleViewportResize);
    if (window.visualViewport && visualViewportHandler) {
      window.visualViewport.removeEventListener("resize", visualViewportHandler);
    }
  }
  visualViewportHandler = null;
}

function registerWebListeners(): void {
  if (typeof window !== "undefined") {
    if (window.visualViewport) {
      visualViewportHandler = handleViewportResize;
      window.visualViewport.addEventListener("resize", visualViewportHandler);
    }
    window.addEventListener("resize", handleViewportResize);
  }
  resumeSync.start();
}

function registerNativeListeners(): void {
  try {
    const show = () => {
      isKeyboardVisible.value = true;
    };
    const hide = () => {
      isKeyboardVisible.value = false;
    };

    const p1 = Keyboard.addListener("keyboardWillShow", show);
    const p2 = Keyboard.addListener("keyboardDidShow", show);
    const p3 = Keyboard.addListener("keyboardWillHide", hide);
    const p4 = Keyboard.addListener("keyboardDidHide", hide);

    for (const promise of [p1, p2, p3, p4]) {
      promise.catch(() => {});
    }

    listenerHandles = [p1, p2, p3, p4];
  } catch {
    // Keyboard plugin not supported on web
  }
}

export function useKeyboard(): {
  isKeyboardVisible: DeepReadonly<Ref<boolean>>;
} {
  if (getCurrentInstance()) {
    onMounted(() => {
      activeSubscribers++;
      if (activeSubscribers === 1) {
        if (Capacitor.isNativePlatform()) {
          registerNativeListeners();
        } else {
          registerWebListeners();
        }
      }
    });

    onUnmounted(() => {
      activeSubscribers--;
      if (activeSubscribers <= 0) {
        activeSubscribers = 0;
        isKeyboardVisible.value = false;

        cleanupWebListeners();

        for (const promise of listenerHandles) {
          promise.then((handle) => handle.remove()).catch(() => {});
        }
        listenerHandles = [];
      }
    });
  }

  return {
    isKeyboardVisible: readonly(isKeyboardVisible),
  };
}

export function _resetKeyboardStateForTesting(): void {
  activeSubscribers = 0;
  isKeyboardVisible.value = false;
  cleanupWebListeners();
  listenerHandles = [];
}
