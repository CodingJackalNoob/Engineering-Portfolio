/** Extra viewport heights the last step stays pinned, so its motion can be watched. */
const HOLD = 0.8;

/** Pixels of scrolling from the first step to the last. */
export const tourTravel = (section: HTMLElement) =>
  Math.max(1, section.offsetHeight - window.innerHeight * (1 + HOLD));
