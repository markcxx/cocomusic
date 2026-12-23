/** A visible row and its offset in layout pixels from the usable viewport top. */
export type SongScrollAnchor = { trackId: string; index: number; offset: number };
export type SongScrollSnapshot = { key?: string; ids: string[]; anchor: SongScrollAnchor | null };

/** DOM rects include zoom; scrollTop and clientHeight use layout pixels. */
export function scrollScale(rectHeight: number, layoutHeight: number) {
  return rectHeight > 0 && layoutHeight > 0 && Number.isFinite(rectHeight / layoutHeight) ? rectHeight / layoutHeight : 1;
}

/**
 * The row-group rect is already expressed in viewport pixels, so dividing its
 * full virtual height by the item count automatically accounts for CSS zoom.
 */
export function rowHeightFromRect(height: number, count: number) {
  return count > 0 && Number.isFinite(height) && height > 0 ? height / count : 0;
}

/** Only a sticky bar that currently overlaps the scroll viewport is an inset. */
export function stickyInset(rootTop: number, rootBottom: number, stickyTop: number, stickyBottom: number) {
  if (![rootTop, rootBottom, stickyTop, stickyBottom].every(Number.isFinite)) return 0;
  if (stickyTop > rootTop + 1 || stickyBottom <= rootTop) return 0;
  return Math.max(0, Math.min(rootBottom, stickyBottom) - rootTop);
}

/** A reveal token is consumed once, after its complete target id is available. */
export function revealIndexForRequest(ids: readonly string[], reveal: { trackId: string; request: number } | undefined, consumed?: number) {
  if (!reveal || reveal.request === consumed) return null;
  const index = ids.indexOf(reveal.trackId);
  return index < 0 ? null : index;
}

/** First row that is at least partly visible below the sticky obstruction. */
export function firstVisibleIndex(viewportTop: number, rowsTop: number, rowHeight: number, stickyInsetPx = 0) {
  if (!rowHeight || !Number.isFinite(rowHeight)) return 0;
  return Math.max(0, Math.floor((viewportTop + stickyInsetPx - rowsTop) / rowHeight));
}

/** Select the same track after a prefix refresh, or the closest surviving row after deletion. */
export function survivingAnchorIndex(anchor: SongScrollAnchor, previousIds: readonly string[], nextIds: readonly string[]) {
  if (!nextIds.length) return null;
  const positions = new Map(nextIds.map((id, index) => [id, index]));
  const same = positions.get(anchor.trackId);
  if (same !== undefined) return same;
  // Prefer the following row at equal distance, matching removal in a list.
  for (let distance = 1; distance < previousIds.length; distance += 1) {
    const after = positions.get(previousIds[anchor.index + distance]);
    if (after !== undefined) return after;
    const before = positions.get(previousIds[anchor.index - distance]);
    if (before !== undefined) return before;
  }
  return null;
}

/** Appending rows leaves the user's current view untouched. */
export function isAppendOnly(previousIds: readonly string[], nextIds: readonly string[]) {
  return nextIds.length > previousIds.length && previousIds.every((id, index) => nextIds[index] === id);
}

/** Changing the scope deliberately resets anchoring (new page, sorting, filtering). */
export function anchorForUpdate(previous: SongScrollSnapshot | null, nextIds: readonly string[], key?: string) {
  if (key === undefined || previous?.key !== key || !previous.anchor || isAppendOnly(previous.ids, nextIds)) return null;
  if (previous.ids.length === nextIds.length && previous.ids.every((id, index) => id === nextIds[index])) return null;
  const index = survivingAnchorIndex(previous.anchor, previous.ids, nextIds);
  return index === null ? null : { index, offset: previous.anchor.offset };
}

/**
 * Convert an item index and desired in-row offset into the scroll-root offset.
 * All rect coordinates and rowHeight include zoom; divide their difference
 * by scale before adding it to the layout-pixel scrollTop.
 */
export function scrollTopForRow({
  rootTop,
  rootScrollTop,
  maxScrollTop,
  rowsTop,
  index,
  rowHeight,
  inset = 0,
  offset = 0,
  scale = 1,
}: {
  rootTop: number;
  rootScrollTop: number;
  maxScrollTop: number;
  rowsTop: number;
  index: number;
  rowHeight: number;
  inset?: number;
  offset?: number;
  scale?: number;
}) {
  if (!Number.isFinite(rowHeight) || rowHeight <= 0) return Math.max(0, Math.min(maxScrollTop, rootScrollTop));
  const safeScale = scale > 0 && Number.isFinite(scale) ? scale : 1;
  const desired = rootScrollTop + (rowsTop + index * rowHeight - (rootTop + inset + offset)) / safeScale;
  return Math.max(0, Math.min(Math.max(0, maxScrollTop), desired));
}
