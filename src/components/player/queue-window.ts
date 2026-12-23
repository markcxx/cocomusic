export const QUEUE_ROW_HEIGHT = 52;
export const QUEUE_ROW_GAP = 2;
export const QUEUE_ROW_PITCH = QUEUE_ROW_HEIGHT + QUEUE_ROW_GAP;
export const QUEUE_VIRTUALIZE_AT = 80;
export const QUEUE_OVERSCAN_ROWS = 8;

export type QueueWindow = { start: number; end: number; totalHeight: number };
export type QueueAutoCenterState = { open: boolean; trackId: string; hasQueue: boolean };

/** Center only on open, track change, or transition from an empty queue. */
export function shouldAutoCenterQueue(previous: QueueAutoCenterState, next: QueueAutoCenterState) {
  return next.open && next.hasQueue
    && (!previous.open || previous.trackId !== next.trackId || (!previous.hasQueue && next.hasQueue));
}

/** Return an overscanned row window. `end` is exclusive; queue operations still use the full queue. */
export function getQueueWindow(total: number, scrollTop: number, viewportHeight: number, options: {
  rowPitch?: number;
  overscan?: number;
  virtualizeAt?: number;
} = {}): QueueWindow {
  const count = Math.max(0, Math.floor(total));
  const rowPitch = options.rowPitch ?? QUEUE_ROW_PITCH;
  const overscan = Math.max(0, Math.floor(options.overscan ?? QUEUE_OVERSCAN_ROWS));
  const totalHeight = count * rowPitch;
  const virtualizeAt = options.virtualizeAt ?? QUEUE_VIRTUALIZE_AT;
  if (count <= virtualizeAt) return { start: 0, end: count, totalHeight };
  const first = Math.min(count - 1, Math.max(0, Math.floor(Math.max(0, scrollTop) / rowPitch)));
  const visibleCount = Math.ceil(Math.max(0, viewportHeight) / rowPitch);
  const end = Math.min(count, first + Math.max(1, visibleCount) + overscan);
  const start = Math.max(0, Math.min(first - overscan, count - (end - first + overscan)));
  return {
    start,
    end,
    totalHeight,
  };
}

/** Map a viewport pointer into unscaled scroll-content coordinates and return a full-queue index. */
export function queueIndexAtPointer(clientY: number, contentTop: number, scrollTop: number, total: number, rowPitch = QUEUE_ROW_PITCH, coordinateScale = 1) {
  if (total <= 0) return 0;
  const scale = Number.isFinite(coordinateScale) && coordinateScale > 0 ? coordinateScale : 1;
  const contentY = (clientY - contentTop) / scale + scrollTop;
  return Math.max(0, Math.min(total - 1, Math.floor(contentY / rowPitch)));
}

export function captureQueueAnchor(ids: readonly string[], scrollTop: number, rowPitch = QUEUE_ROW_PITCH) {
  if (!ids.length) return null;
  const index = Math.max(0, Math.min(ids.length - 1, Math.floor(Math.max(0, scrollTop) / rowPitch)));
  return { id: ids[index], offset: Math.max(0, scrollTop - index * rowPitch) };
}

/** Keep the first visible row; if removed, use the next survivor then the previous one. */
export function resolveQueueAnchor(previousIds: readonly string[], nextIds: readonly string[], anchorId: string) {
  if (nextIds.includes(anchorId)) return anchorId;
  const previousIndex = previousIds.indexOf(anchorId);
  if (previousIndex < 0) return nextIds[0] ?? null;
  const nextSet = new Set(nextIds);
  for (let index = previousIndex + 1; index < previousIds.length; index++) {
    if (nextSet.has(previousIds[index])) return previousIds[index];
  }
  for (let index = previousIndex - 1; index >= 0; index--) {
    if (nextSet.has(previousIds[index])) return previousIds[index];
  }
  return nextIds[0] ?? null;
}
