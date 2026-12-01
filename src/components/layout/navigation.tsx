'use client';

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSettings } from '@/lib/settings';
import type { CatalogSource, CommentTarget } from '@/server/music/types';

/**
 * In-app routes. Detail and search routes carry their parameters. Catalog
 * detail routes may name their platform (`source`): pages of songs from other
 * platforms (a mixed local playlist, an imported link) open on the right one.
 * Without it they belong to the platform selected in 设置 › 曲库.
 */
export type Route =
  | { name: 'home' }
  | { name: 'discover' }
  | { name: 'artists' }
  | { name: 'charts' }
  | { name: 'liked' }
  | { name: 'daily-songs' }
  | { name: 'recent' }
  | { name: 'insights' }
  | { name: 'local' }
  | { name: 'downloads' }
  | { name: 'settings' }
  | { name: 'playlist'; id: string; source?: CatalogSource; title?: string }
  | { name: 'album'; id: string; source?: CatalogSource; title?: string }
  | { name: 'artist'; id: string; source?: CatalogSource; title?: string }
  /** A playlist kept on this machine (no login, songs from any platform and local files). */
  | { name: 'local-playlist'; id: string; title?: string }
  | { name: 'search'; keyword: string; source?: CatalogSource; type?: 'song' | 'playlist' | 'album' | 'artist' | 'mv' }
  /**
   * Comments of a song (default), playlist or album; `id` is the platform id of that item.
   * Carries display info so the header renders before data loads.
   */
  | { name: 'comments'; id: string; kind?: CommentTarget; source?: CatalogSource; title?: string; artist?: string; cover?: string }
  /**
   * A video: the song's official MV (`songId`) or one picked from an MV list (`mvId`).
   * Same display info as comments.
   */
  | { name: 'mv'; songId?: string; mvId?: string; source?: CatalogSource; title?: string; artist?: string; artistId?: string; cover?: string }
  /** MV 发现: ranked, hot and latest videos of the selected platform. */
  | { name: 'mvs' };

export type RouteName = Route['name'];

export const routeTitles: Record<RouteName, string> = {
  home: '首页',
  discover: '发现音乐',
  artists: '歌手',
  charts: '排行榜',
  liked: '我喜欢',
  'daily-songs': '每日推荐歌曲',
  recent: '最近播放',
  insights: '听歌印记',
  local: '本地音乐',
  downloads: '下载管理',
  settings: '设置',
  playlist: '歌单',
  album: '专辑',
  artist: '歌手',
  'local-playlist': '本地歌单',
  search: '搜索',
  comments: '评论',
  mv: 'MV',
  mvs: 'MV',
};

export const routeKey = (route: Route) => {
  switch (route.name) {
    case 'playlist': case 'album': case 'artist': return `${route.name}:${route.source ?? ''}:${route.id}`;
    case 'local-playlist': return `${route.name}:${route.id}`;
    case 'search': return `search:${route.source ?? 'current'}:${route.keyword}:${route.type ?? 'song'}`;
    case 'comments': return `comments:${route.source ?? 'netease'}:${route.kind ?? 'song'}:${route.id}`;
    case 'mv': return `mv:${route.source ?? 'netease'}:${route.mvId ? `video:${route.mvId}` : route.songId}`;
    default: return route.name;
  }
};

/** `id` is stable for the entry's lifetime so pages keep their state across history rewrites. */
type Entry = { id: number; route: Route; scrollTop: number };
type History = { stack: Entry[]; index: number; source: string };

/** Routes whose ids belong to one platform; they are dropped when the user switches platform. */
const PLATFORM_ROUTES = new Set<RouteName>(['playlist', 'album', 'artist', 'liked', 'daily-songs', 'mvs']);
/** Song pages carry their own source, but the stack still drops them on a platform switch. */
const SONG_ROUTES = new Set<RouteName>(['comments', 'mv']);

/** Kept across a platform switch: neutral pages, and catalog pages that name their own platform. */
const survivesPlatformSwitch = (route: Route) => {
  if (SONG_ROUTES.has(route.name)) return false;
  if (!PLATFORM_ROUTES.has(route.name)) return true;
  return 'source' in route && Boolean(route.source);
};


type NavigationState = {
  route: Route;
  /** Unique per history entry; pages key their state and animations on it. */
  entryKey: string;
  navigate: (route: Route) => void;
  /** Change params of the current page without adding history (e.g. search tab). */
  replace: (route: Route) => void;
  back: () => void;
  forward: () => void;
  canBack: boolean;
  canForward: boolean;
  /** Scroll offset to restore when returning to this entry. */
  restoreScrollTop: number;
  /** Pages report scroll here so back/forward lands where the user left. */
  rememberScroll: (top: number) => void;
};

const NavigationContext = createContext<NavigationState | null>(null);

/**
 * Single-window history (no URL bar): back/forward restore each page's scroll
 * position, and detail/search routes keep their parameters.
 */
export function NavigationProvider({ children }: { children: ReactNode }) {
  const source = useSettings().catalogSource;
  const [history, setHistory] = useState<History>(() => ({ stack: [{ id: 0, route: { name: 'home' }, scrollTop: 0 }], index: 0, source }));
  const scrollRef = useRef(0);

  // Switching platform (设置 › 曲库): ids of the old platform are meaningless on the new one.
  // Keep platform-neutral entries (home, settings, local…) and drop the rest; the
  // current page stays mounted when it is neutral, otherwise we land on home.
  if (history.source !== source) {
    const currentEntry = history.stack[history.index];
    const keep = history.stack.filter(entry => survivesPlatformSwitch(entry.route));
    let stack = keep;
    let index = stack.indexOf(currentEntry);
    if (index < 0) {
      // A fresh home entry; ids only need to be unique within this stack.
      const id = Math.max(0, ...history.stack.map(entry => entry.id)) + 1;
      stack = [...keep.filter(entry => entry.route.name !== 'home'), { id, route: { name: 'home' }, scrollTop: 0 }];
      index = stack.length - 1;
    }
    setHistory({ stack, index, source });
  }

  const commitScroll = (state: History) => {
    const stack = state.stack.slice();
    stack[state.index] = { ...stack[state.index], scrollTop: scrollRef.current };
    return stack;
  };

  const navigate = useCallback((route: Route) => {
    setHistory(previous => {
      if (routeKey(previous.stack[previous.index].route) === routeKey(route)) return previous;
      const id = Math.max(0, ...previous.stack.map(entry => entry.id)) + 1;
      const stack = [...commitScroll(previous).slice(0, previous.index + 1), { id, route, scrollTop: 0 }];
      scrollRef.current = 0;
      return { ...previous, stack, index: stack.length - 1 };
    });
  }, []);

  const replace = useCallback((route: Route) => {
    setHistory(previous => {
      const stack = previous.stack.slice();
      stack[previous.index] = { ...stack[previous.index], route, scrollTop: scrollRef.current };
      return { ...previous, stack };
    });
  }, []);

  const go = useCallback((delta: number) => {
    setHistory(previous => {
      const index = Math.min(previous.stack.length - 1, Math.max(0, previous.index + delta));
      if (index === previous.index) return previous;
      const stack = commitScroll(previous);
      scrollRef.current = stack[index].scrollTop;
      return { ...previous, stack, index };
    });
  }, []);
  const back = useCallback(() => go(-1), [go]);
  const forward = useCallback(() => go(1), [go]);
  const rememberScroll = useCallback((top: number) => { scrollRef.current = top; }, []);

  const current = history.stack[history.index];
  const value = useMemo<NavigationState>(() => ({
    route: current.route,
    // The platform is part of the key so pages with local state (selected category, paging) start fresh.
    entryKey: `${history.source}:${current.id}:${current.route.name === 'search' ? 'search' : routeKey(current.route)}`,
    navigate,
    replace,
    back,
    forward,
    canBack: history.index > 0,
    canForward: history.index < history.stack.length - 1,
    restoreScrollTop: current.scrollTop,
    rememberScroll,
  }), [current, history.index, history.source, history.stack.length, navigate, replace, back, forward, rememberScroll]);

  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>;
}

export function useNavigation() {
  const value = useContext(NavigationContext);
  if (!value) throw new Error('NavigationProvider is required');
  return value;
}
