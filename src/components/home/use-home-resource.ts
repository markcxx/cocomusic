'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLatest } from '@/lib/use-latest';
import { HomeResourceCache } from './home-resource-cache';

export type HomeResource<T> = { data: T | null; loading: boolean; error: string; retry: () => void };

const CACHE_TTL_MS = 60_000;
const cache = new HomeResourceCache<unknown>(24);

/**
 * Cache only home shelves: a fresh result can be reused immediately when the
 * user returns, while an expired result stays visible as it refreshes.
 */
export function useHomeResource<T>(key: string, load: (signal: AbortSignal) => Promise<T>): HomeResource<T> {
  const [retryState, setRetryState] = useState<{ key: string; count: number }>({ key: '', count: 0 });
  const retryCount = retryState.key === key ? retryState.count : 0;
  const [settled, setSettled] = useState<{ key: string; retryCount: number; error: string } | null>(null);
  const loader = useLatest(load);
  const cached = cache.get(key) as { value: T; storedAt: number } | undefined;

  useEffect(() => {
    const current = cache.get(key);
    if (retryCount === 0 && current && Date.now() - current.storedAt < CACHE_TTL_MS) return;

    const controller = new AbortController();
    loader.current(controller.signal)
      .then(value => {
        if (controller.signal.aborted) return;
        cache.set(key, value);
        setSettled({ key, retryCount, error: '' });
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setSettled({ key, retryCount, error: error instanceof Error ? error.message : '加载失败' });
        }
      });
    return () => controller.abort();
  }, [key, retryCount, loader]);

  const hasResult = Boolean(cached);
  const isSettled = settled?.key === key && settled.retryCount === retryCount;
  const error = isSettled && !hasResult ? settled.error : '';
  const retry = useCallback(() => {
    setRetryState(state => ({ key, count: (state.key === key ? state.count : 0) + 1 }));
  }, [key]);

  return { data: cached?.value ?? null, loading: !hasResult && !error, error, retry };
}

export function clearHomeResourceCache(): void { cache.clear(); }
