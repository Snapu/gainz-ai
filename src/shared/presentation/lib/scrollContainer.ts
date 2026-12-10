export interface ScrollToChildOptions {
  topOffsetPx?: number;
  behavior?: ScrollBehavior;
  fallbackBlock?: ScrollLogicalPosition;
}

/**
 * Applies a vertical scroll position on a scroll container, falling back to `scrollTop`
 * for test environments like jsdom that may lack `Element.prototype.scrollTo`.
 */
export function applyScrollTop(
  el: HTMLElement,
  top: number,
  behavior: ScrollBehavior = "auto",
): void {
  if (typeof el.scrollTo === "function") {
    el.scrollTo({ top, behavior });
  } else {
    try {
      el.scrollTop = top;
    } catch {
      // Fallback for jsdom
    }
  }
}

/**
 * Vertically scrolls `container` so `child` is positioned below `topOffsetPx`,
 * falling back to `scrollIntoView` when layout metrics are unavailable.
 */
export function scrollContainerToChildElement(
  container: HTMLElement,
  child: HTMLElement,
  options: ScrollToChildOptions = {},
): void {
  const { topOffsetPx = 0, behavior = "auto", fallbackBlock = "nearest" } = options;

  const containerRect = container.getBoundingClientRect();
  const childRect = child.getBoundingClientRect();
  const hasLayoutMetrics =
    containerRect.height > 0 ||
    childRect.height > 0 ||
    childRect.top !== 0 ||
    containerRect.top !== 0;

  if (!hasLayoutMetrics) {
    if (typeof child.scrollIntoView === "function") {
      child.scrollIntoView({ behavior, block: fallbackBlock });
    }
    return;
  }

  const targetScrollTop = Math.max(
    0,
    container.scrollTop + (childRect.top - containerRect.top) - topOffsetPx,
  );
  if (Math.abs(targetScrollTop - container.scrollTop) > 2) {
    applyScrollTop(container, targetScrollTop, behavior);
  }
}
