export type HomeCacheEntry<T> = { value: T; storedAt: number };

/** Small bounded in-memory cache for the three home shelves. */
export class HomeResourceCache<T> {
  private readonly entries = new Map<string, HomeCacheEntry<T>>();

  constructor(private readonly capacity = 24) {}

  get(key: string): HomeCacheEntry<T> | undefined {
    const entry = this.entries.get(key);
    // Keep shelves that are still being displayed when featured batches rotate.
    // FIFO eviction could discard them without changing their active request key.
    if (entry) {
      this.entries.delete(key);
      this.entries.set(key, entry);
    }
    return entry;
  }

  set(key: string, value: T, storedAt = Date.now()): void {
    this.entries.delete(key);
    this.entries.set(key, { value, storedAt });
    while (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  clear(): void {
    this.entries.clear();
  }
}

/** The selected featured batch survives HomeView unmounts for this session/day only. */
const latestBatch = new Map<string, number>();
export function getHomeBatch(scope: string): number { return latestBatch.get(scope) ?? 0; }
export function advanceHomeBatch(scope: string): number {
  const next = getHomeBatch(scope) + 1;
  latestBatch.delete(scope);
  latestBatch.set(scope, next);
  while (latestBatch.size > 12) latestBatch.delete(latestBatch.keys().next().value as string);
  return next;
}
export function clearHomeBatches(): void { latestBatch.clear(); }

export type HomeResourceKeys = { scope: string; featured: string; newReleases: string; artists: string };

/** Public shelves depend on the platform; the featured feed also depends on listener and session. */
export function getHomeResourceKeys(source: string, sessionRevision: number, viewer: string, day: string, batch: number): HomeResourceKeys {
  const scope = `${source}:${sessionRevision}:${viewer}:${day}`;
  return {
    scope,
    featured: `${scope}:featured:${batch}`,
    newReleases: `${source}:new-releases`,
    artists: `${source}:artists`,
  };
}
