'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAccount } from '@/components/account/account-store';
import { ErrorState } from '@/components/common/AsyncState';
import { useNavigation } from '@/components/layout/navigation';
import { SelectionBar } from '@/components/music/SelectionBar';
import { SongTable } from '@/components/music/SongTable';
import { FloatingTrackLocator } from '@/components/music/FloatingTrackLocator';
import { type CollectionViewMode } from '@/components/music/ViewModeToggle';
import { VinylCrateView } from '@/components/music/VinylCrateView';
import { usePlayer } from '@/components/player/player-store';
import { Page } from '@/components/scroll';
import { ListFooter, toast } from '@/components/ui';
import { downloads } from '@/components/downloads/download-store';
import { catalogApi, type CollectionInfo } from '@/lib/catalog-client';
import { fetchCollectionTracks, saveCollectionLocally, type CollectionRef } from '@/lib/collection-tracks';
import { useInfiniteList, useReachEnd } from '@/lib/hooks';
import { settings as appSettings, useSettings } from '@/lib/settings';
import { catalogTracks, toTrack } from '@/lib/to-track';
import type { Track } from '@/types/music';
import { CollectionHeader } from './CollectionHeader';
import { CollectionToolbar, useTrackFilter } from './CollectionToolbar';
import { useTrackLocator } from './use-track-locator';

const PAGE = 50;
/** Queue and download batches stop here (the queue holds 2000). */
const QUEUE_CAP = 2000;
const DOWNLOAD_CAP = 1000;

/**
 * Playlist or album detail: hero, sticky toolbar (filter, multi-select), paged
 * song table. `source` opens a collection of another platform than the
 * selected one (imported links, links from mixed lists).
 */
export function CollectionView({ kind, id, source, title, favorites = false }: CollectionRef & { title?: string; favorites?: boolean }) {
  const player = usePlayer();
  const account = useAccount();
  const { navigate } = useNavigation();
  const [info, setInfo] = useState<CollectionInfo>();
  const [reverse, setReverse] = useState(false);
  const [viewMode, setViewMode] = useState<CollectionViewMode>('list');
  const selectedSource = useSettings().catalogSource;
  const resolvedSource = source ?? selectedSource;
  const newestFirst = resolvedSource === 'kugou-lite' && !/^\d+$/.test(id);
  // Likes update contents, never the identity of the collection being browsed.
  const listKey = `${kind}:${resolvedSource}:${id}:${reverse}:${account.sessionRevision}`;
  const paused = favorites && account.likesPending;
  const ref = useMemo<CollectionRef>(() => ({ kind, id, source: resolvedSource, reverse }), [kind, id, resolvedSource, reverse]);

  const loadPage = useCallback(async (offset: number, signal: AbortSignal) => {
    const detail = kind === 'album' ? await catalogApi.album(id, signal, resolvedSource) : await catalogApi.playlist(id, offset, PAGE, signal, resolvedSource, reverse);
    if (!signal.aborted) setInfo(detail.info);
    return { items: detail.tracks.map(toTrack), total: detail.info.trackCount, hasMore: detail.hasMore, nextOffset: detail.nextOffset };
  }, [kind, id, resolvedSource, reverse]);
  const list = useInfiniteList<Track>(listKey, loadPage, paused);
  const refresh = list.refresh;
  const tracks = useMemo(() => {
    const seen = new Set<string>();
    return list.items.filter(track => {
      if (seen.has(track.id)) return false;
      seen.add(track.id);
      return true;
    });
  }, [list.items]);
  const revision = useRef({ key: listKey, value: account.likesRevision, paused: false });
  useEffect(() => {
    if (revision.current.key !== listKey) { revision.current = { key: listKey, value: account.likesRevision, paused }; return; }
    if (!favorites) return;
    if (paused) { revision.current.paused = true; return; }
    if (!revision.current.paused && revision.current.value === account.likesRevision) return;
    revision.current.value = account.likesRevision;
    revision.current.paused = false;
    // Re-read only the loaded prefix and publish it once; old rows stay usable.
    void refresh();
  }, [account.likesRevision, favorites, listKey, paused, refresh]);
  const { filter, setFilter, filtering, visible, selection, selectedTracks } = useTrackFilter(tracks);
  const locator = useTrackLocator({
    scope: listKey,
    track: player.track,
    list: { ...list, items: tracks },
    blocked: !player.playing || paused || list.loading || list.refreshing,
    onFound: () => {
      if (filtering) { setFilter(''); toast.info('已清除筛选，显示当前播放歌曲'); }
      setViewMode('list');
    },
  });
  const sentinel = useReachEnd(() => { if (!locator.locating) void list.loadMore(); }, [list.items.length, list.hasMore, locator.locating, paused]);
  const complete = kind === 'album' || !list.hasMore;

  /**
   * Play from the collection with the whole list as the queue. Playback starts
   * at once with the rows loaded so far; the remaining pages are fetched in the
   * background and appended — unless the user replaced the queue meanwhile.
   * A filtered view plays just its matches (they are all loaded already).
   */
  const playCollection = (start: Track | undefined, mode: 'play' | 'list') => {
    // A favorite write temporarily leaves the old prefix on screen while its
    // replacement is being fetched. Do not build a mixed old/new full queue.
    // A single loaded row remains playable while the refresh is in flight.
    if (!start && !filtering && (paused || list.refreshing)) {
      toast.info('歌单正在更新，请稍后再试');
      return;
    }
    const queue = filtering ? visible : tracks;
    const first = start ?? queue[0];
    if (!first) return;
    if (mode === 'list') player.playFromList(first, queue); else player.play(first, queue);
    // 设置 › 播放 › 双击歌曲 = 插入: only that song joins the queue, nothing to extend.
    if (filtering || paused || list.refreshing || complete || (mode === 'list' && appSettings.get().doubleClick === 'insert')) return;
    const before = queue.map(item => item.id).join('|');
    void fetchCollectionTracks(ref, tracks, Math.min(info?.trackCount ?? QUEUE_CAP, QUEUE_CAP), list.nextOffset).then(all => {
      // Only extend the queue we set (the user may have played something else since).
      if (player.queueIds() !== before) return;
      player.enqueue(all.slice(tracks.length));
    }).catch(() => undefined);
  };

  const downloadAll = async () => {
    if (paused || list.refreshing) {
      toast.info('歌单正在更新，请稍后再试');
      return;
    }
    const all = complete ? tracks : await fetchCollectionTracks(ref, tracks, Math.min(info?.trackCount ?? 0, DOWNLOAD_CAP), list.nextOffset);
    await downloads.add(catalogTracks(all));
  };

  const saveLocally = async () => {
    if (!info) return;
    try {
      const playlist = await saveCollectionLocally(ref, info, complete ? tracks : []);
      toast.success(`已存为本地歌单「${playlist.name}」，共 ${playlist.trackCount} 首`);
      navigate({ name: 'local-playlist', id: playlist.id, title: playlist.name });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败');
    }
  };

  const failed = Boolean(list.error && !list.items.length);
  const albumTracksDuration = useMemo(
    () => (kind === 'album' ? tracks.reduce((sum, item) => sum + (item.duration ?? 0), 0) : 0),
    [kind, tracks],
  );
  const playingThisAlbum = Boolean(
    kind === 'album'
    && player.playing
    && (tracks.some(item => item.id === player.track.id) || (player.track.albumId && player.track.albumId === id)),
  );
  const toggleAlbumPlay = () => {
    if (playingThisAlbum) player.togglePlay();
    else playCollection(undefined, 'play');
  };

  const playlistRef = kind === 'playlist' ? { kind: 'platform' as const, id } : undefined;
  return (
    <Page gap="sm">
      <CollectionHeader
        info={info && !list.loading ? { ...info, trackCount: list.total } : info}
        fallbackTitle={title}
        playingAlbum={playingThisAlbum}
        totalDuration={albumTracksDuration}
        onPlayAll={() => playCollection(undefined, 'play')}
        onToggleAlbumPlay={toggleAlbumPlay}
        onDownloadAll={() => void downloadAll()}
        onSaveLocally={saveLocally}
      />
      <CollectionToolbar
        title={info?.name ?? title}
        total={list.loading ? info?.trackCount : list.total}
        filter={filter}
        onFilter={setFilter}
        visibleCount={visible.length}
        selection={selection}
        sortLabel={newestFirst ? (reverse ? '最早在前' : '最新在前') : (reverse ? '倒序' : '正序')}
        onToggleSort={kind === 'playlist' ? () => { selection.exit(); setReverse(value => !value); } : undefined}
        onPlayAll={() => playCollection(undefined, 'play')}
        viewMode={kind === 'playlist' ? viewMode : undefined}
        onViewModeChange={kind === 'playlist' ? mode => { locator.clearReveal(); setViewMode(mode); } : undefined}
      />
      <FloatingTrackLocator
        onLocate={() => void locator.locate()}
        locating={locator.locating}
        disabled={paused || list.loading || list.refreshing}
        available={!failed && (tracks.length > 0 || list.hasMore)}
      />
      {failed ? <ErrorState message={list.error} onRetry={list.retry} /> : kind === 'playlist' && viewMode === 'crate' ? (
        <VinylCrateView
          tracks={visible}
          loading={list.loading}
          onPlayTrack={playCollection}
          emptyText={filtering ? '没有匹配的唱片' : '暂无公开歌曲'}
        />
      ) : (
        <SongTable
          tracks={visible}
          preserveScrollKey={`${listKey}:${filter}`}
          reveal={locator.reveal}
          loading={list.loading}
          showAlbum={kind === 'playlist'}
          selection={selection}
          playlist={playlistRef}
          onRemoved={() => void refresh()}
          onPlayTrack={playCollection}
          animateFrom={filtering ? 0 : Math.max(0, tracks.length - PAGE)}
          emptyText={filtering ? '没有匹配的歌曲' : '暂无公开歌曲'}
        />
      )}
      <div ref={sentinel} hidden={failed}>
        {!failed && <ListFooter error={list.error} onRetry={list.retry} loading={list.loadingMore} loadingText="正在加载更多歌曲" done={!list.loading && !list.hasMore && tracks.length > PAGE && !filtering} doneText={`已显示全部 ${tracks.length} 首`} />}
      </div>
      <SelectionBar
        selection={selection}
        selectedTracks={selectedTracks}
        playlist={playlistRef}
        onPlay={() => { const tracks = selectedTracks(); if (tracks[0]) player.play(tracks[0], tracks); selection.exit(); }}
        onQueue={() => { player.enqueue(selectedTracks()); selection.exit(); }}
        onDownload={() => { void downloads.add(catalogTracks(selectedTracks())); selection.exit(); }}
      />
    </Page>
  );
}
