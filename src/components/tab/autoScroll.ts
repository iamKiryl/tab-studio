/** Where the current measure is, and which part of the window is not covered by sticky bars. */
export interface ScrollTargetInput {
  /** Top of the current measure, relative to the viewport. */
  measureTop: number;
  /** Bottom of the score system that holds the measure, relative to the viewport. */
  systemBottom: number;
  scrollY: number;
  /** First visible line under the sticky header and instrument monitor. */
  visibleTop: number;
  /** Last visible line above the sticky footer. */
  visibleBottom: number;
}

/** Smaller moves are not worth a scroll; they only make the page twitch. */
const MIN_SCROLL_DELTA_PX = 2;

/**
 * The page scroll position that puts the current measure right under the sticky bars, or
 * null when the measure and its system are already in view (or the scroll would not move).
 * A system taller than the visible area keeps its top in view.
 */
export function measureScrollTarget(input: ScrollTargetInput): number | null {
  const inView = input.measureTop >= input.visibleTop && input.systemBottom <= input.visibleBottom;
  if (inView) {
    return null;
  }

  const target = Math.max(0, input.scrollY + input.measureTop - input.visibleTop);
  return Math.abs(target - input.scrollY) < MIN_SCROLL_DELTA_PX ? null : target;
}

/**
 * The visible band between the sticky header (plus the sticky instrument monitor under it)
 * and the sticky footer, read from the page.
 */
export function readVisibleBand() {
  const headerBottom =
    document.querySelector<HTMLElement>("[data-app-header]")?.getBoundingClientRect().bottom ?? 0;
  // On a low window the monitor scrolls away with the page: it covers nothing. There every pixel
  // counts, and the measure goes closer to the header.
  const monitor = document.querySelector<HTMLElement>("[data-monitor-holder]");
  const monitorHeight =
    monitor && getComputedStyle(monitor).position === "sticky" ? monitor.getBoundingClientRect().height : 0;
  const footerTop =
    document.querySelector<HTMLElement>("[data-app-footer]")?.getBoundingClientRect().top ??
    window.innerHeight;
  return {
    visibleTop: headerBottom + (monitorHeight > 0 ? monitorHeight + 12 : monitor ? 2 : 8),
    visibleBottom: Math.min(window.innerHeight, footerTop) - 8,
  };
}
