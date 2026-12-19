export function getCenteredCarouselScrollLeft(
  scrollLeft: number,
  trackLeft: number,
  trackWidth: number,
  cardLeft: number,
  cardWidth: number
): number {
  return Math.max(0, scrollLeft + cardLeft + cardWidth / 2 - trackLeft - trackWidth / 2);
}

export function createCarouselScrollTracker() {
  let userScrolling = false;
  let timeout: ReturnType<typeof setTimeout> | null = null;

  const cancel = () => {
    userScrolling = false;
    if (timeout !== null) clearTimeout(timeout);
    timeout = null;
  };

  return {
    markUserInteraction() {
      userScrolling = true;
      if (timeout !== null) clearTimeout(timeout);
      timeout = setTimeout(cancel, 300);
    },
    onScroll(selectNearest: () => void) {
      if (!userScrolling) return;
      if (timeout !== null) clearTimeout(timeout);
      timeout = setTimeout(() => {
        cancel();
        selectNearest();
      }, 120);
    },
    cancel
  };
}
