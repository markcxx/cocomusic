/**
 * Creates a small cadence gate for requestAnimationFrame callbacks. The first
 * callback paints immediately; later paints follow the target cadence while
 * retaining phase on 90/120 Hz displays instead of drifting below 60 Hz.
 */
export function createFrameThrottle(targetHz = 60): (timestamp: number) => boolean {
  const interval = 1000 / Math.max(1, targetHz);
  let nextFrameAt = Number.NEGATIVE_INFINITY;

  return timestamp => {
    if (!Number.isFinite(timestamp)) return false;
    if (timestamp + 0.1 < nextFrameAt) return false;

    if (!Number.isFinite(nextFrameAt)) {
      nextFrameAt = timestamp + interval;
    } else {
      // Skip elapsed slots after a delayed frame so we do not try to catch up
      // by painting several times in consecutive display refreshes.
      const elapsedSlots = Math.floor(Math.max(0, timestamp - nextFrameAt) / interval);
      nextFrameAt += (elapsedSlots + 1) * interval;
    }
    return true;
  };
}
