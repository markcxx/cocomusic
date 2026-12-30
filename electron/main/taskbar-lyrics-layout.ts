export type TaskbarRect = { x: number; y: number; width: number; height: number };
export type TaskbarProbe = {
  available: boolean; visible: boolean; fullscreen: boolean; dark: boolean; scale: number;
  bar: TaskbarRect; occupied: TaskbarRect[]; content: { start: number; end: number };
  centered?: boolean;
  foreground?: string;
};
export type TaskbarDisplayMapping = {
  scale: number;
  dipOriginX: number; dipOriginY: number;
  physicalOriginX: number; physicalOriginY: number;
};
export type TaskbarReadback = { dip: TaskbarRect; physical: TaskbarRect };
export type TaskbarMeasure = (bounds: TaskbarRect) => TaskbarReadback;
export type TaskbarPlacement = {
  requested: TaskbarRect;
  applied: TaskbarRect;
  physical: TaskbarRect;
  contentOffsetY: number;
};

/** The 8-DIP gap margin in resolveTaskbarSlot leaves room for one physical pixel of OS rounding. */
const HORIZONTAL_SLACK = 1;
const VERTICAL_TOLERANCE = 2;
const MIN_SLOT_WIDTH_DIP = 167;

export const isTaskbarRect = (value: unknown): value is TaskbarRect => Boolean(value && typeof value === 'object' &&
  ['x', 'y', 'width', 'height'].every(key => Number.isFinite((value as Record<string, unknown>)[key])) &&
  (value as TaskbarRect).width > 0 && (value as TaskbarRect).height > 0);
const noNegativeZero = (value: number) => (value === 0 ? 0 : value);
const dipX = (x: number, mapping: TaskbarDisplayMapping) =>
  noNegativeZero(mapping.dipOriginX + (x - mapping.physicalOriginX) / mapping.scale);
const dipY = (y: number, mapping: TaskbarDisplayMapping) =>
  noNegativeZero(mapping.dipOriginY + (y - mapping.physicalOriginY) / mapping.scale);

/** Helper output is bounded and checked before it can position a native window. */
export function parseTaskbarProbe(value: unknown): TaskbarProbe | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as TaskbarProbe;
  if (!v.available || !isTaskbarRect(v.bar) || !Array.isArray(v.occupied) || v.occupied.length > 2048 || !v.occupied.every(isTaskbarRect) ||
      !v.content || !Number.isFinite(v.content.start) || !Number.isFinite(v.content.end) || v.content.end <= v.content.start ||
      !Number.isFinite(v.scale) || v.scale < 1 || v.scale > 5) return null;
  if (v.content.start < v.bar.x || v.content.end > v.bar.x + v.bar.width) return null;
  return { ...v, visible: v.visible === true, fullscreen: v.fullscreen === true, dark: v.dark === true };
}

/** Use a contiguous gap outside the whole icon block, never a gap between apps. */
export function resolveTaskbarSlot(probe: TaskbarProbe | null, width: number, side: 'auto' | 'left' | 'right'): TaskbarRect | null {
  if (!probe?.available || !probe.visible || probe.fullscreen) return null;
  const { bar, scale, content } = probe;
  if (bar.height > bar.width || bar.height / scale < 28 || bar.height / scale > 100) return null;
  const margin = Math.ceil(8 * scale);
  const occupied = [...probe.occupied.map(r => [r.x - margin, r.x + r.width + margin]), [content.start - margin, content.end + margin]]
    .sort((a, b) => a[0] - b[0]);
  const gaps: Array<{ start: number; end: number; side: 'left' | 'right' }> = [];
  let cursor = bar.x + margin;
  for (const [start, end] of [...occupied, [bar.x + bar.width - margin, bar.x + bar.width]]) {
    const edge = Math.min(start, bar.x + bar.width - margin);
    if (edge > cursor && (edge <= content.start || cursor >= content.end)) gaps.push({ start: cursor, end: edge, side: edge <= content.start ? 'left' : 'right' });
    cursor = Math.max(cursor, end);
  }
  const minimum = 168 * scale;
  const preferred = gaps.filter(gap => gap.end - gap.start >= minimum).sort((a, b) => {
    if (side !== 'auto' && a.side !== b.side) return a.side === side ? -1 : 1;
    // Auto starts at the screen's first safe space, rather than attaching to
    // the left edge of the centered Start/app block.
    return side === 'right' ? b.end - a.end : a.start - b.start;
  })[0];
  if (!preferred) return null;
  const desired = Math.max(168, Math.min(560, Number.isFinite(width) ? width : 340));
  const w = Math.floor(Math.min(desired * scale, preferred.end - preferred.start));
  return { x: Math.round(side === 'right' ? preferred.end - w : preferred.start), y: bar.y, width: w, height: bar.height };
}

/** DIP rectangles to try, in order: inward edge first, then 1-2 DIP narrower to absorb Chromium's rounding. */
export function taskbarPlacementCandidates(slot: TaskbarRect, mapping: TaskbarDisplayMapping, desiredWidth: number): TaskbarRect[] {
  if (!isTaskbarRect(slot) || !Number.isFinite(mapping.scale) || mapping.scale < 1 || mapping.scale > 5) return [];
  const baseWidth = Math.floor(Math.min(Number.isFinite(desiredWidth) ? desiredWidth : 340, slot.width / mapping.scale + 1e-7));
  if (baseWidth < MIN_SLOT_WIDTH_DIP) return [];
  const height = Math.floor(slot.height / mapping.scale);
  if (height < 1) return [];
  const y = Math.floor(dipY(slot.y, mapping) + 1e-7);
  const exact = dipX(slot.x, mapping);
  const inward = Math.ceil(exact - 1e-7);
  const outward = Math.floor(exact + 1e-7);
  const xs = inward === outward ? [inward] : [inward, outward];
  const widths: number[] = [];
  for (let w = baseWidth; w >= Math.max(MIN_SLOT_WIDTH_DIP, baseWidth - 2); w--) widths.push(w);
  const candidates: TaskbarRect[] = [];
  for (const x of xs) for (const w of widths) candidates.push({ x: noNegativeZero(x), y, width: w, height });
  return candidates;
}

/** The physical window must stay inside the safe taskbar slot (one pixel of rounding slack). */
export function fitsTaskbarSlot(physical: TaskbarRect, slot: TaskbarRect): boolean {
  return physical.x >= slot.x - HORIZONTAL_SLACK && physical.x + physical.width <= slot.x + slot.width + HORIZONTAL_SLACK;
}

/** Shift text/covers in DIP so they center on the taskbar strip even when Windows grows or rounds the window. */
export function taskbarContentOffsetY(slot: TaskbarRect, physical: TaskbarRect, scale: number): number {
  if (!Number.isFinite(scale) || scale < 1) return 0;
  const windowCenter = physical.y + physical.height / 2;
  if (physical.height <= slot.height) return (slot.y + slot.height / 2 - windowCenter) / scale;
  const top = Math.max(slot.y, physical.y);
  const bottom = Math.min(slot.y + slot.height, physical.y + physical.height);
  if (bottom <= top) return 0;
  return ((top + bottom) / 2 - windowCenter) / scale;
}

/**
 * Place the overlay window for a physical slot. Windows clamps minimum window size and Chromium
 * rounds DIP->physical conversions, so each candidate is measured (setBounds + getBounds) and
 * the first one whose real physical bounds fit the slot and center on the taskbar wins.
 */
export function planTaskbarPlacement(
  slot: TaskbarRect,
  mapping: TaskbarDisplayMapping,
  desiredWidth: number,
  measure: TaskbarMeasure,
  edge: 'top' | 'bottom' | null = null,
): TaskbarPlacement | null {
  const candidates = taskbarPlacementCandidates(slot, mapping, desiredWidth);
  if (!candidates.length) return null;
  const targetTop = (physical: TaskbarRect): number | null => {
    if (physical.height <= slot.height) return slot.y + (slot.height - physical.height) / 2;
    if (edge === 'bottom') return slot.y;
    if (edge === 'top') return slot.y + slot.height - physical.height;
    return null;
  };
  const attempt = (requested: TaskbarRect) => {
    const readback = measure(requested);
    if (!isTaskbarRect(readback.physical) || !isTaskbarRect(readback.dip)) return null;
    const target = targetTop(readback.physical);
    if (target === null) return null;
    return { requested, readback, error: Math.abs(readback.physical.y - target) };
  };

  for (const candidate of candidates) {
    let best = attempt(candidate);
    if (!best) continue;
    if (!fitsTaskbarSlot(best.readback.physical, slot)) continue;
    if (best.error > 1.5) {
      // A half-pixel DIP y can make Chromium add 1 DIP of height; try the adjacent DIP row.
      const target = targetTop(best.readback.physical)!;
      const exactY = dipY(target, mapping);
      const ys = [...new Set([Math.floor(exactY + 1e-7), Math.ceil(exactY - 1e-7)])].filter(y => y !== candidate.y).slice(0, 2);
      // Each measurement moves the real window, even when the readback is rejected.
      let lastY = candidate.y;
      for (const y of ys) {
        lastY = y;
        const alternative = attempt({ ...candidate, y: noNegativeZero(y) });
        if (!alternative || !fitsTaskbarSlot(alternative.readback.physical, slot)) continue;
        if (alternative.error < best.error) best = alternative;
      }
      if (lastY !== best.requested.y && best.error <= VERTICAL_TOLERANCE) {
        best = attempt(best.requested);
        if (!best || !fitsTaskbarSlot(best.readback.physical, slot)) continue;
      }
    }
    if (best.error > VERTICAL_TOLERANCE) continue;
    return {
      requested: best.requested,
      applied: best.readback.dip,
      physical: best.readback.physical,
      contentOffsetY: taskbarContentOffsetY(slot, best.readback.physical, mapping.scale),
    };
  }
  return null;
}

/** A temporary UIA failure on app switching must not blink an unchanged bar.
 * Visibility/fullscreen and geometry changes always take effect immediately. */
export function retainTaskbarProbe(previous: TaskbarProbe | null, raw: unknown, lastValidAt: number, now: number): TaskbarProbe | null {
  const parsed = parseTaskbarProbe(raw);
  if (parsed) return parsed;
  if (!previous || now - lastValidAt > 1800 || !raw || typeof raw !== 'object') return null;
  const value = raw as Partial<TaskbarProbe> & { transient?: boolean };
  if (!value.transient || value.visible !== true || value.fullscreen || !isTaskbarRect(value.bar) ||
      typeof value.scale !== 'number' || !Number.isFinite(value.scale) ||
      Math.abs(value.scale - previous.scale) > 0.001 || value.centered !== previous.centered) return null;
  if (['x', 'y', 'width', 'height'].some(key => value.bar![key as keyof TaskbarRect] !== previous.bar[key as keyof TaskbarRect])) return null;
  return { ...previous, foreground: value.foreground ?? previous.foreground };
}
