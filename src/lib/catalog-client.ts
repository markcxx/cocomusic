'use client';

import { useCallback, useEffect, useState } from 'react';
import { settings as appSettings, useSettings } from './settings';
import { requestAccountRecheck } from './account-events';
import type { ArtistDirectoryQuery } from './artist-directory';
import type { ArtistDirectoryPage } from '@/server/music/artist-directory';
import { useLatest } from './use-latest';
import type { MusicVideo } from '@/server/music/mv';
import type { MvArea, MvBrowseKind } from '@/server/music/mv-features';
import type { MvPage, MvSummary } from '@/server/music/mv-list';
import type {
  ArtistBiography, ArtistInfo, AudioQuality, BestMatch, CatalogAlbum, CatalogSource, CatalogArtist, CatalogChart, CatalogTrack, CategoryGroup, CollectionDetail, CommentPage, CommentSort, CommentTarget, HomeFeatured, Lyrics,
  PlaylistOrder, PlaylistPage, SearchDiscovery, SearchResult, SearchSuggestion, SearchType, SongComment, SongSource, SongStats,
} from '@/server/music/types';

export type { MusicVideo, MvArea, MvBrowseKind, MvPage, MvSummary };
export type {
  ArtistInfo, AudioQuality, CatalogAlbum, CatalogArtist, CatalogChart, CatalogPlaylist, CatalogSource, CatalogTrack, CategoryGroup, CollectionDetail, CollectionInfo, CommentPage, CommentSort, CommentTarget,
  LyricLine, Lyrics, PlaylistOrder, PlaylistPage, SearchDiscovery, SearchResult, SearchSuggestion, SearchType, SongComment, SongSource, SongStats,
} from '@/server/music/types';

/**
 * Browsing goes to the platform chosen in 设置 › 曲库; song-scoped calls
 * (url, lyrics, stats, comments) pass the song's own platform so a queued
 * NetEase song keeps playing after switching to QQ, and vice versa.
 */
let source: CatalogSource = 'netease';
let synced = false;
/** Explicit override (tests); normally the source follows the setting. */
export const setCatalogSource = (value: CatalogSource) => { source = value; synced = true; };
export const currentSource = (): CatalogSource => {
  // Read lazily from settings so the very first request already uses the saved platform.
  if (!synced && typeof window !== 'undefined') {
    synced = true;
    source = appSettings.get().catalogSource;
    appSettings.subscribe(() => { source = appSettings.get().catalogSource; });
  }
  return source;
};

export class CatalogRequestError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: number, public readonly verificationUrl?: string, public readonly playbackUnavailable = false) { super(message); }
}

async function get<T>(path: string, params: Record<string, string | number | undefined> = {}, signal?: AbortSignal, from: CatalogSource = currentSource()): Promise<T> {
  const query = new URLSearchParams({ source: from });
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') query.set(key, String(value));
  const response = await fetch(`/api/music/${path}?${query}`, { signal: signal ?? AbortSignal.timeout(30000) });
  const data = await response.json().catch(() => ({ error: '曲库返回了无法解析的数据' }));
  if (!response.ok) {
    if (response.status === 401) requestAccountRecheck(from);
    throw new CatalogRequestError(data.error || '曲库请求失败，请稍后重试', response.status, data.code, data.verificationUrl, data.playbackUnavailable === true);
  }
  return data as T;
}

type SongMetadata = Lyrics | SongStats;
type MetadataRequest = { controller: AbortController; promise: Promise<SongMetadata>; consumers: number };
const SONG_METADATA_CAPACITY = 64;
const SONG_METADATA_TTL = { lyrics: 5 * 60_000, stats: 30_000 };
const metadataResults = new Map<string, { value: SongMetadata; expiresAt: number }>();
const metadataRequests = new Map<string, MetadataRequest>();

/**
 * Only public lyrics and aggregate counts are shared. Personal likes stay in
 * the account store; streams, comments and library requests are never cached here.
 * Resolve the platform before starting a request so queued songs keep their own.
 */
function songMetadata<T extends SongMetadata>(section: keyof typeof SONG_METADATA_TTL, id: string, signal?: AbortSignal, from: CatalogSource = currentSource()): Promise<T> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const key = JSON.stringify([from, section, id]);
  const now = Date.now();
  for (const [storedKey, entry] of metadataResults) if (entry.expiresAt <= now) metadataResults.delete(storedKey);
  const cached = metadataResults.get(key);
  if (cached) {
    metadataResults.delete(key);
    metadataResults.set(key, cached);
    return Promise.resolve(cached.value as T);
  }

  let pending = metadataRequests.get(key);
  if (!pending) {
    // Keep active consumers intact at capacity; additional keys use an ordinary
    // uncached request instead of growing the map or cancelling another song.
    if (metadataRequests.size >= SONG_METADATA_CAPACITY) return get<T>('song', { id, section }, signal, from);
    const controller = new AbortController();
    const request = get<SongMetadata>('song', { id, section }, AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]), from);
    const entry: MetadataRequest = { controller, consumers: 0, promise: request };
    entry.promise = request.then(
      value => {
        if (metadataRequests.get(key) === entry) {
          metadataRequests.delete(key);
          if (!controller.signal.aborted) {
            metadataResults.set(key, { value, expiresAt: Date.now() + SONG_METADATA_TTL[section] });
            while (metadataResults.size > SONG_METADATA_CAPACITY) metadataResults.delete(metadataResults.keys().next().value!);
          }
        }
        return value;
      },
      error => {
        if (metadataRequests.get(key) === entry) metadataRequests.delete(key);
        throw error;
      },
    );
    metadataRequests.set(key, entry);
    pending = entry;
  }
  return consumeMetadata<T>(key, pending, signal);
}

/** An unmount must cancel only its own wait, not another mounted consumer. */
function consumeMetadata<T extends SongMetadata>(key: string, entry: MetadataRequest, signal?: AbortSignal): Promise<T> {
  entry.consumers += 1;
  return new Promise<T>((resolve, reject) => {
    let active = true;
    const release = () => {
      active = false;
      signal?.removeEventListener('abort', cancel);
      entry.consumers -= 1;
      if (entry.consumers === 0 && metadataRequests.get(key) === entry) {
        metadataRequests.delete(key);
        entry.controller.abort();
      }
    };
    const cancel = () => {
      if (!active) return;
      release();
      reject(signal?.reason);
    };
    entry.promise.then(value => {
      if (!active) return;
      release();
      resolve(value as T);
    }, error => {
      if (!active) return;
      release();
      reject(error);
    });
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
  });
}

async function send<T>(path: string, body: unknown, from: CatalogSource): Promise<T> {
  const response = await fetch(`/api/music/${path}?${new URLSearchParams({ source: from })}`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json().catch(() => ({ error: '曲库返回了无法解析的数据' }));
  if (!response.ok) {
    if (response.status === 401) requestAccountRecheck(from);
    throw new CatalogRequestError(data.error || '操作失败，请稍后重试', response.status, data.code, data.verificationUrl, data.playbackUnavailable === true);
  }
  return data as T;
}

/** A comment thread: a song (platform song id), playlist or album. */
export type CommentThread = { kind: CommentTarget; id: string; source?: CatalogSource };

export const commentsApi = {
  list: (thread: CommentThread, sort: CommentSort, cursor?: string, signal?: AbortSignal) =>
    get<CommentPage>('comments', { kind: thread.kind, id: thread.id, sort, cursor, limit: 20 }, signal, thread.source),
  replies: (thread: CommentThread, parent: SongComment, cursor?: string, signal?: AbortSignal) =>
    get<CommentPage>('comments', { kind: thread.kind, id: thread.id, parent: parent.id, floor: parent.floor, cursor, limit: 10 }, signal, thread.source),
  post: (thread: CommentThread, content: string, replyTo?: string) =>
    send<{ comment: SongComment | null }>('comments', { kind: thread.kind, id: thread.id, action: 'post', content, commentId: replyTo }, thread.source ?? currentSource()),
  remove: (thread: CommentThread, commentId: string) =>
    send<{ ok: true }>('comments', { kind: thread.kind, id: thread.id, action: 'delete', commentId }, thread.source ?? currentSource()),
  like: (thread: CommentThread, commentId: string, like: boolean) =>
    send<{ ok: true }>('comments', { kind: thread.kind, id: thread.id, action: 'like', commentId, like }, thread.source ?? currentSource()),
};

export const mvApi = {
  /** Browsable lists of the selected platform. */
  browse: (kind: MvBrowseKind, area: MvArea, offset: number, limit: number, signal?: AbortSignal) => get<MvPage>('mvs', { kind, area, offset, limit }, signal),
  search: (keyword: string, offset: number, limit: number, signal?: AbortSignal, from?: CatalogSource) => get<MvPage>('mvs', { kind: 'search', keyword, offset, limit }, signal, from),
  artist: (artistId: string, offset: number, limit: number, signal?: AbortSignal, from?: CatalogSource) => get<MvPage>('mvs', { kind: 'artist', id: artistId, offset, limit }, signal, from),
  /** Playable video: by song (its official MV) or by an id from an MV list. */
  video: (target: { songId?: string; mvId?: string }, from: CatalogSource, signal?: AbortSignal) =>
    get<MusicVideo>('mv', target.mvId ? { mvid: target.mvId } : { id: target.songId }, signal, from),
};

export const catalogApi = {
  artistDirectory: (query: ArtistDirectoryQuery, signal?: AbortSignal) => get<ArtistDirectoryPage>('artists', { ...query }, signal),
  personalFm: (from: CatalogSource, signal: AbortSignal) => get<{ tracks: CatalogTrack[] }>('home', { section: 'radio' }, signal, from),
  dailySongs: (signal?: AbortSignal) => get<{ tracks: CatalogTrack[] }>('home', { section: 'daily-songs' }, signal),
  featured: (signal?: AbortSignal, refresh = false) => get<HomeFeatured>('home', { section: 'featured', ...(refresh ? { refresh: '1' } : {}) }, signal),
  newReleases: (signal?: AbortSignal) => get<{ tracks: CatalogTrack[]; albums: CatalogAlbum[] }>('home', { section: 'new' }, signal),
  artists: (signal?: AbortSignal) => get<{ artists: CatalogArtist[] }>('home', { section: 'artists' }, signal),
  charts: (limit = 8, signal?: AbortSignal) => get<{ charts: CatalogChart[] }>('charts', { limit }, signal),
  categories: (signal?: AbortSignal) => get<{ groups: CategoryGroup[] }>('categories', {}, signal),
  playlists: (query: { category: string; order: PlaylistOrder; cursor?: string; limit?: number }, signal?: AbortSignal) =>
    get<PlaylistPage>('playlists', { ...query, limit: query.limit ?? 24 }, signal),
  playlist: (id: string, offset = 0, limit = 50, signal?: AbortSignal, from?: CatalogSource, reverse?: boolean) => get<CollectionDetail>('playlist', { id, offset, limit, reverse: reverse ? 1 : undefined }, signal, from),
  album: (id: string, signal?: AbortSignal, from?: CatalogSource) => get<CollectionDetail>('album', { id }, signal, from),
  search: (keyword: string, type: SearchType, offset = 0, limit = 30, signal?: AbortSignal, from?: CatalogSource) => get<SearchResult>('search', { keyword, type, offset, limit }, signal, from),
  suggest: (keyword: string, signal?: AbortSignal, from?: CatalogSource) => get<SearchSuggestion>('search/suggest', { keyword }, signal, from),
  bestMatch: (keyword: string, signal?: AbortSignal, from?: CatalogSource) => get<BestMatch>('search/best', { keyword }, signal, from),
  artist: (id: string, signal?: AbortSignal, from?: CatalogSource) => get<ArtistInfo>('artist', { id, section: 'info' }, signal, from),
  artistBiography: (id: string, signal?: AbortSignal, from?: CatalogSource) => get<ArtistBiography>('artist', { id, section: 'biography' }, signal, from),
  artistSongs: (id: string, offset = 0, limit = 50, signal?: AbortSignal, from?: CatalogSource) => get<{ items: CatalogTrack[]; total: number; hasMore: boolean }>('artist', { id, section: 'songs', offset, limit }, signal, from),
  artistAlbums: (id: string, offset = 0, limit = 30, signal?: AbortSignal, from?: CatalogSource) => get<{ items: CatalogAlbum[]; total: number; hasMore: boolean }>('artist', { id, section: 'albums', offset, limit }, signal, from),
  /** Playlist behind pasted share text (long link or short link); the platform is part of the answer. */
  sharedPlaylist: (text: string, signal?: AbortSignal) => get<{ source: CatalogSource; id: string }>('share', { text }, signal),
  searchDiscovery: (signal?: AbortSignal, from?: CatalogSource) => get<SearchDiscovery>('search/hot', {}, signal, from),
  songSource: (id: string, signal?: AbortSignal, quality?: AudioQuality, from?: CatalogSource) => get<SongSource>('song', { id, section: 'url', quality }, signal, from),
  lyrics: (id: string, signal?: AbortSignal, from?: CatalogSource) => songMetadata<Lyrics>('lyrics', id, signal, from),
  songStats: (id: string, signal?: AbortSignal, from?: CatalogSource) => songMetadata<SongStats>('stats', id, signal, from),
};

export type Resource<T> = { data: T | null; loading: boolean; error: string; retry: () => void };

/**
 * Load once per `key`; aborts stale requests when the key changes or the component unmounts.
 * Loading is derived (the settled result belongs to a different request), so the
 * effect never sets state synchronously.
 */
export function useCatalog<T>(load: (signal: AbortSignal) => Promise<T>, key: string): Resource<T> {
  const [revision, setRevision] = useState(0);
  // Browsing data belongs to the selected platform: switching it reloads every resource.
  const platform = useSettings().catalogSource;
  const request = `${platform}:${key}#${revision}`;
  const [settled, setSettled] = useState<{ request: string; data: T | null; error: string } | null>(null);
  const loader = useLatest(load);

  useEffect(() => {
    const controller = new AbortController();
    loader.current(controller.signal)
      .then(data => { if (!controller.signal.aborted) setSettled({ request, data, error: '' }); })
      .catch(error => {
        if (!controller.signal.aborted) setSettled({ request, data: null, error: error instanceof Error ? error.message : '加载失败' });
      });
    return () => controller.abort();
  }, [request, loader]);

  const retry = useCallback(() => setRevision(value => value + 1), []);
  const done = settled?.request === request;
  return { data: done ? settled.data : null, loading: !done, error: done ? settled.error : '', retry };
}

export function formatCount(value?: number) {
  if (value === undefined) return '';
  if (value >= 1e8) return `${(value / 1e8).toFixed(1)}亿`;
  if (value >= 1e4) return `${(value / 1e4).toFixed(1)}万`;
  return String(value);
}
