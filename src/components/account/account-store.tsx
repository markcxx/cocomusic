'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ACCOUNT_RECHECK_EVENT, AccountError, accountApi, type UserPlaylist, type UserProfile } from '@/lib/account-client';
import { toast } from '@/components/ui/toast';
import { settings } from '@/lib/settings';
import { SOURCE_NAMES } from '@/server/music/ids';
import { accountRecheckMatches } from '@/lib/account-events';

/** Background login check cadence, and the minimum gap between checks (focus can fire often). */
const RECHECK_INTERVAL_MS = 3 * 60 * 60_000;
const RECHECK_MIN_MS = 10 * 60_000;

type AccountState = {
  /** undefined while the stored session is being checked. */
  profile: UserProfile | null | undefined;
  playlists: UserPlaylist[];
  likedPlaylist?: UserPlaylist;
  likesRevision: number;
  /** Changes on every platform/account session transition, even A → B → A. */
  sessionRevision: number;
  likesPending: boolean;
  isLikePending: (songId: string) => boolean;
  loginOpen: boolean;
  openLogin: () => void;
  closeLogin: () => void;
  onLoggedIn: (profile: UserProfile) => void;
  logout: () => Promise<void>;
  /** Raw song id (platform id, no source prefix). */
  isLiked: (songId: string) => boolean;
  /** Optimistic toggle; reverts and toasts on failure. Opens login when logged out. */
  toggleLike: (songId: string, title: string) => Promise<void>;
  isSubscribed: (playlistId: string) => boolean;
  isOwnPlaylist: (playlistId: string) => boolean;
  /** Resolves true when the change went through. */
  toggleSubscribe: (playlist: { id: string; name: string }) => Promise<boolean>;
  createPlaylist: (name: string, privacy: 'public' | 'private') => Promise<UserPlaylist>;
  deletePlaylist: (id: string) => Promise<void>;
  renamePlaylist: (id: string, name: string) => Promise<void>;
  addToPlaylist: (playlistId: string, songIds: string[]) => Promise<void>;
  refreshPlaylists: () => Promise<void>;
};

const AccountContext = createContext<AccountState | null>(null);
type AccountSession = { revision: number; source: UserProfile['source']; profile: UserProfile | null | undefined };
type PendingLike = { id: string; title: string; like: boolean; wasLiked: boolean; source: UserProfile['source']; accountId: string };

export function AccountProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<UserProfile | null | undefined>(undefined);
  const [liked, setLiked] = useState<Set<string>>(() => new Set());
  const [likesRevision, setLikesRevision] = useState(0);
  const [sessionRevision, setSessionRevision] = useState(0);
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => new Set());
  const [playlists, setPlaylists] = useState<UserPlaylist[]>([]);
  const [loginOpen, setLoginOpen] = useState(false);
  const pendingLike = useRef<PendingLike | null>(null);
  const sessionRef = useRef<AccountSession>({ revision: 0, source: settings.get().catalogSource, profile: undefined });
  const likedRef = useRef(liked);
  const inFlightLikes = useRef(new Map<string, object>());
  const mounted = useRef(false);
  const libraryRequest = useRef(0);
  const likeRevisionRef = useRef(0);
  const libraryNeedsRefresh = useRef(false);
  const setLikes = useCallback((next: Set<string>) => { likedRef.current = next; setLiked(next); }, []);
  const sameSession = useCallback((viewer: AccountSession) => mounted.current
    && sessionRef.current.revision === viewer.revision
    && settings.get().catalogSource === viewer.source, []);
  const beginSession = useCallback((next: UserProfile | null | undefined, source: UserProfile['source']) => {
    const viewer = { revision: sessionRef.current.revision + 1, source, profile: next };
    sessionRef.current = viewer;
    libraryRequest.current += 1;
    libraryNeedsRefresh.current = false;
    inFlightLikes.current.clear();
    pendingLike.current = null;
    setPendingIds(new Set());
    setSessionRevision(viewer.revision);
    setProfile(next);
    setLikes(new Set());
    setPlaylists([]);
    return viewer;
  }, [setLikes]);

  const loadLibrary = useCallback(async () => {
    const viewer = sessionRef.current;
    if (!viewer.profile || !sameSession(viewer)) return;
    // A write during a read makes that snapshot stale, even if the write has
    // already finished when the old library response arrives.
    for (;;) {
      const request = ++libraryRequest.current;
      const mutation = likeRevisionRef.current;
      const [likes, lists] = await Promise.allSettled([accountApi.likes(), accountApi.playlists()]);
      if (!sameSession(viewer) || request !== libraryRequest.current) return;
      if (mutation !== likeRevisionRef.current || inFlightLikes.current.size) {
        libraryNeedsRefresh.current = true;
        if (inFlightLikes.current.size) return;
        continue;
      }
      libraryNeedsRefresh.current = false;
      if (likes.status === 'fulfilled') setLikes(new Set(likes.value.ids));
      if (lists.status === 'fulfilled') setPlaylists(lists.value.playlists);
      return;
    }
  }, [sameSession, setLikes]);

  /** The platform dropped the stored login: say so and offer to sign in again. */
  const onExpired = useCallback(() => {
    beginSession(null, settings.get().catalogSource);
    toast.error(`${SOURCE_NAMES[settings.get().catalogSource]}登录已过期，请重新登录`);
    setLoginOpen(true);
  }, [beginSession]);

  // Each platform has its own login: re-check whenever 设置 › 曲库 changes.
  useEffect(() => {
    mounted.current = true;
    const operations = inFlightLikes.current;
    const initialRevision = sessionRef.current.revision;
    const checkSource = (initial = false) => {
      const source = settings.get().catalogSource;
      if (!initial && sessionRef.current.source === source) return;
      const viewer = beginSession(undefined, source);
      void accountApi.me(source).then(({ profile: next, expired }) => {
        if (!sameSession(viewer)) return;
        if (expired) { onExpired(); return; }
        beginSession(next, source);
        if (next) void loadLibrary();
      }).catch(() => { if (sameSession(viewer)) beginSession(null, source); });
    };
    // Subscribe synchronously so batched A → B → A switches still invalidate
    // responses belonging to the first A session.
    const unsubscribe = settings.subscribe(() => checkSource());
    const timer = setTimeout(() => { if (sessionRef.current.revision === initialRevision) checkSource(true); }, 0);
    return () => {
      mounted.current = false;
      sessionRef.current = { ...sessionRef.current, revision: sessionRef.current.revision + 1 };
      operations.clear();
      libraryRequest.current += 1;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [beginSession, loadLibrary, onExpired, sameSession]);

  // Logins lapse while the app stays open for days: re-check (and let the server
  // renew the key) every few hours and when the window comes back into focus.
  useEffect(() => {
    let last = Date.now();
    let busy = false;
    let cancelled = false;
    const check = (force = false) => {
      const viewer = sessionRef.current;
      if (busy || !viewer.profile || !sameSession(viewer) || (!force && Date.now() - last < RECHECK_MIN_MS)) return;
      busy = true;
      last = Date.now();
      accountApi.me(viewer.source)
        .then(({ profile: current, expired }) => {
          if (cancelled || !sameSession(viewer)) return;
          if (expired || !current) onExpired();
          else if (current.source !== viewer.source || current.id !== viewer.profile?.id) {
            beginSession(current, current.source);
            void loadLibrary();
          } else { sessionRef.current = { ...sessionRef.current, profile: current }; setProfile(current); }
        })
        .catch(() => undefined)
        .finally(() => { busy = false; });
    };
    const timer = setInterval(() => check(), RECHECK_INTERVAL_MS);
    const onFocus = () => check();
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    // The player asks right away when a logged-in account only gets a preview clip.
    const onRequest = (event: Event) => { if (accountRecheckMatches(event, sessionRef.current.source)) check(true); };
    window.addEventListener('focus', onFocus);
    window.addEventListener(ACCOUNT_RECHECK_EVENT, onRequest);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener(ACCOUNT_RECHECK_EVENT, onRequest);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [beginSession, loadLibrary, onExpired, sameSession]);

  const requireLogin = useCallback(() => {
    if (sessionRef.current.profile && sameSession(sessionRef.current)) return true;
    setLoginOpen(true);
    return false;
  }, [sameSession]);

  const writeLike = useCallback(async (id: string, title: string, next: boolean, viewer: AccountSession, wasLiked = likedRef.current.has(id)) => {
    if (!viewer.profile || !sameSession(viewer) || inFlightLikes.current.has(id)) return false;
    const operation = {};
    inFlightLikes.current.set(id, operation);
    setPendingIds(new Set(inFlightLikes.current.keys()));
    likeRevisionRef.current += 1;
    const apply = (like: boolean) => {
      const copy = new Set(likedRef.current);
      if (like) copy.add(id); else copy.delete(id);
      setLikes(copy);
    };
    apply(next);
    try {
      await accountApi.like(id, next, title, viewer.source === 'qq' ? viewer.profile.id : undefined);
      if (!sameSession(viewer)) return false;
      setLikesRevision(value => value + 1);
      const delta = wasLiked === next ? 0 : next ? 1 : -1;
      setPlaylists(previous => previous.map(item => item.liked && item.source === viewer.source && item.trackCount !== undefined
        ? { ...item, trackCount: Math.max(0, item.trackCount + delta) } : item));
      return true;
    } catch (error) {
      if (!sameSession(viewer)) return false;
      apply(wasLiked);
      if (viewer.source === 'qq' && error instanceof AccountError && error.code === 80105) {
        pendingLike.current = { id, title, like: next, wasLiked, source: viewer.source, accountId: viewer.profile.id };
        toast.info('请重新扫码登录 QQ 音乐，登录后会继续刚才的收藏操作');
        setLoginOpen(true);
      } else toast.error(error instanceof Error ? error.message : '操作失败');
      return false;
    } finally {
      if (sameSession(viewer) && inFlightLikes.current.get(id) === operation) {
        likeRevisionRef.current += 1;
        inFlightLikes.current.delete(id);
        setPendingIds(new Set(inFlightLikes.current.keys()));
        if (!inFlightLikes.current.size && libraryNeedsRefresh.current) void loadLibrary();
      }
    }
  }, [loadLibrary, sameSession, setLikes]);

  const value = useMemo<AccountState>(() => ({
    profile,
    playlists,
    likedPlaylist: playlists.find(item => item.liked),
    likesRevision,
    sessionRevision,
    likesPending: pendingIds.size > 0,
    isLikePending: id => pendingIds.has(id),
    loginOpen,
    openLogin: () => setLoginOpen(true),
    closeLogin: () => { pendingLike.current = null; setLoginOpen(false); },
    onLoggedIn: next => {
      if (next.source !== settings.get().catalogSource) return;
      const pending = pendingLike.current;
      const viewer = beginSession(next, next.source);
      setLoginOpen(false);
      if (pending && pending.source === next.source && pending.accountId === next.id) {
        void writeLike(pending.id, pending.title, pending.like, viewer, pending.wasLiked).then(ok => {
          if (ok && sameSession(viewer)) toast.success(`已${pending.like ? '收藏' : '取消收藏'}《${pending.title}》`);
        }).finally(() => { if (sameSession(viewer)) void loadLibrary(); });
      } else {
        toast.success(`欢迎回来，${next.nickname}`);
        void loadLibrary();
      }
    },
    logout: async () => {
      const viewer = beginSession(null, settings.get().catalogSource);
      await accountApi.logout().catch(() => undefined);
      if (sameSession(viewer)) toast.info('已退出登录');
    },
    isLiked: id => liked.has(id),
    toggleLike: async (id, title) => {
      if (!requireLogin()) return;
      await writeLike(id, title, !likedRef.current.has(id), sessionRef.current);
    },
    isSubscribed: id => playlists.some(item => item.id === id && !item.own),
    isOwnPlaylist: id => playlists.some(item => item.id === id && item.own),
    toggleSubscribe: async playlist => {
      if (!requireLogin()) return false;
      const viewer = sessionRef.current;
      const subscribed = playlists.some(item => item.id === playlist.id && !item.own);
      try {
        await accountApi.subscribe(playlist.id, !subscribed);
      } catch (error) {
        if (!sameSession(viewer)) return false;
        toast.error(error instanceof Error ? error.message : '操作失败');
        return false;
      }
      if (!sameSession(viewer)) return false;
      toast.success(subscribed ? '已取消收藏' : `已收藏「${playlist.name}」`);
      await accountApi.playlists().then(({ playlists: next }) => { if (sameSession(viewer)) setPlaylists(next); }).catch(() => undefined);
      return true;
    },
    createPlaylist: async (name, privacy) => {
      const viewer = sessionRef.current;
      const { playlist } = await accountApi.createPlaylist(name, privacy);
      if (!sameSession(viewer)) return playlist;
      // New own playlists appear right after 我喜欢的音乐.
      setPlaylists(previous => {
        const ownEnd = previous.findIndex(item => !item.own);
        const at = ownEnd < 0 ? previous.length : ownEnd;
        return [...previous.slice(0, at), playlist, ...previous.slice(at)];
      });
      toast.success(`已创建歌单「${playlist.name}」`);
      return playlist;
    },
    deletePlaylist: async id => {
      const viewer = sessionRef.current;
      await accountApi.deletePlaylist(id);
      if (!sameSession(viewer)) return;
      setPlaylists(previous => previous.filter(item => item.id !== id));
      toast.info('歌单已删除');
    },
    renamePlaylist: async (id, name) => {
      const viewer = sessionRef.current;
      await accountApi.renamePlaylist(id, name);
      if (!sameSession(viewer)) return;
      setPlaylists(previous => previous.map(item => (item.id === id ? { ...item, name } : item)));
      toast.success('歌单已重命名');
    },
    addToPlaylist: async (playlistId, songIds) => {
      if (!requireLogin()) return;
      const viewer = sessionRef.current;
      try {
        await accountApi.editTracks(playlistId, songIds, 'add');
        if (!sameSession(viewer)) return;
        const target = playlists.find(item => item.id === playlistId);
        toast.success(`已添加 ${songIds.length} 首到「${target?.name ?? '歌单'}」`);
        setPlaylists(previous => previous.map(item => (item.id === playlistId ? { ...item, trackCount: (item.trackCount ?? 0) + songIds.length } : item)));
      } catch (error) {
        if (sameSession(viewer)) toast.error(error instanceof Error ? error.message : '添加失败');
      }
    },
    refreshPlaylists: async () => {
      const viewer = sessionRef.current;
      const { playlists: next } = await accountApi.playlists();
      if (sameSession(viewer)) setPlaylists(next);
    },
  }), [profile, playlists, loginOpen, liked, likesRevision, sessionRevision, pendingIds, beginSession, loadLibrary, requireLogin, sameSession, writeLike]);

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccount() {
  const value = useContext(AccountContext);
  if (!value) throw new Error('AccountProvider is required');
  return value;
}
