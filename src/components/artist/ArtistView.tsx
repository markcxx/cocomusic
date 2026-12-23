'use client';

import { AnimatePresence, motion, useTransform } from 'framer-motion';
import { BookOpen, ListPlus, Play } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { ErrorState, SkeletonBlock } from '@/components/common/AsyncState';
import { Cover } from '@/components/common/Cover';
import { fadeSwap } from '@/components/common/motion';
import { Tabs } from '@/components/common/Tabs';
import { useTrackLocator } from '@/components/collection/use-track-locator';
import { useNavigation } from '@/components/layout/navigation';
import { CardGrid } from '@/components/music/CardGrid';
import { FloatingTrackLocator } from '@/components/music/FloatingTrackLocator';
import { PlaylistCard } from '@/components/music/PlaylistCard';
import { SongTable } from '@/components/music/SongTable';
import { usePlayer } from '@/components/player/player-store';
import { Page, StickyBar, useScrollArea } from '@/components/scroll';
import { Button, ListFooter, toast } from '@/components/ui';
import { MvList } from '@/components/mv/MvGrid';
import { catalogApi, mvApi, useCatalog, type CatalogAlbum, type CatalogSource, type CatalogTrack } from '@/lib/catalog-client';
import { useInfiniteList, useReachEnd } from '@/lib/hooks';
import { useSettings } from '@/lib/settings';
import { toTrack } from '@/lib/to-track';
import styles from './ArtistView.module.css';

const tabs = ['热门歌曲', '专辑', 'MV', '歌手简介'] as const;
const MV_PAGE = 24;
type Tab = (typeof tabs)[number];

function Songs({ id, source }: { id: string; source: CatalogSource }) {
  const player = usePlayer();
  const scope = `artist-songs:${source}:${id}`;
  const load = useCallback((offset: number, signal: AbortSignal) => catalogApi.artistSongs(id, offset, 50, signal, source), [id, source]);
  const list = useInfiniteList<CatalogTrack>(scope, load);
  const readMore = list.loadMore;
  const tracks = useMemo(() => {
    const seen = new Set<string>();
    return list.items.map(toTrack).filter(track => {
      if (seen.has(track.id)) return false;
      seen.add(track.id);
      return true;
    });
  }, [list.items]);
  const loadMore = useCallback(async () => {
    const page = await readMore();
    return page ? { ...page, items: page.items.map(toTrack) } : null;
  }, [readMore]);
  const locator = useTrackLocator({
    scope, track: player.track,
    list: { items: tracks, nextOffset: list.nextOffset, hasMore: list.hasMore, loadMore },
    blocked: !player.playing || list.loading || list.refreshing,
    onFound: () => undefined,
  });
  const sentinel = useReachEnd(() => { if (!locator.locating && !list.refreshing) void list.loadMore(); }, [list.items.length, list.hasMore, list.refreshing, locator.locating, scope]);
  if (list.error && !list.items.length) return <ErrorState message={list.error} onRetry={list.retry} />;
  return (
    <>
      <FloatingTrackLocator onLocate={() => void locator.locate()} locating={locator.locating} disabled={list.loading || list.refreshing} available={!list.loading && (tracks.length > 0 || list.hasMore)} />
      <SongTable tracks={tracks} loading={list.loading} animateFrom={Math.max(0, list.items.length - 50)} reveal={locator.reveal} preserveScrollKey={scope} />
      <div ref={sentinel}><ListFooter error={list.error} onRetry={list.retry} loading={list.loadingMore} done={!list.loading && !list.hasMore && list.items.length > 0} doneText={`共 ${list.items.length} 首`} /></div>
    </>
  );
}

function Albums({ id, source }: { id: string; source: CatalogSource }) {
  const { navigate } = useNavigation();
  const load = useCallback((offset: number, signal: AbortSignal) => catalogApi.artistAlbums(id, offset, 30, signal, source), [id, source]);
  const list = useInfiniteList<CatalogAlbum>(`artist-albums:${source}:${id}`, load);
  const sentinel = useReachEnd(list.loadMore, [list.items.length, list.hasMore]);
  if (list.error && !list.items.length) return <ErrorState message={list.error} onRetry={list.retry} />;
  const year = (ms?: number) => (ms ? new Date(ms).getFullYear() : '');
  return (
    <>
      <CardGrid loading={list.loading}>
        {list.items.map(album => (
          <PlaylistCard
            key={album.id}
            playlist={{ id: album.id, source: album.source, name: album.name, cover: album.cover, trackCount: album.trackCount }}
            subtitle={[year(album.publishTime), album.trackCount ? `${album.trackCount}首` : ''].filter(Boolean).join(' · ')}
            onOpen={() => navigate({ name: 'album', id: album.id, source: album.source, title: album.name })}
          />
        ))}
      </CardGrid>
      {!list.loading && !list.error && !list.items.length && <p className={styles.empty}>平台暂未提供这位歌手的专辑</p>}
      <div ref={sentinel}><ListFooter error={list.error} onRetry={list.retry} loading={list.loadingMore} done={!list.loading && !list.hasMore && list.items.length > 0} doneText={`共 ${list.items.length} 张专辑`} /></div>
    </>
  );
}

function Videos({ id, source, artist }: { id: string; source: CatalogSource; artist?: string }) {
  const load = useCallback((offset: number, signal: AbortSignal) => mvApi.artist(id, offset, MV_PAGE, signal, source), [id, source]);
  return <MvList listKey={`artist-mvs:${source}:${id}`} load={load} pageSize={MV_PAGE} artist={artist} emptyText="平台暂未提供这位歌手的 MV" />;
}

function Biography({ id, source }: { id: string; source: CatalogSource }) {
  const info = useCatalog(signal => catalogApi.artistBiography(id, signal, source), `artist-biography:${source}:${id}`);
  if (info.error) return <ErrorState message={info.error} onRetry={info.retry} />;
  if (info.loading) return <div className={styles.biography} aria-busy="true"><SkeletonBlock className={styles.bioSkeleton} /><SkeletonBlock className={styles.bioSkeleton} /></div>;
  const biography = info.data;
  if (!biography?.brief && !biography?.sections.length) return <p className={styles.empty}>平台暂未提供这位歌手的详细介绍</p>;
  return <div className={styles.biography}>
    {biography.brief && <section><h2><BookOpen size={18} strokeWidth={1.5} />歌手简介</h2><p>{biography.brief}</p></section>}
    {biography.sections.map((section, index) => <section key={`${section.title}:${index}`}><h2>{section.title}</h2><p>{section.text}</p></section>)}
  </div>;
}

/** Artist page: tinted hero with avatar and biography, sticky tabs for songs / albums. `source` names another platform than the selected one. */
export function ArtistView({ id, source, title }: { id: string; source?: CatalogSource; title?: string }) {
  const player = usePlayer();
  const { scrollY } = useScrollArea();
  const preferredSource = useSettings().catalogSource;
  const resolvedSource = source ?? preferredSource;
  const info = useCatalog(signal => catalogApi.artist(id, signal, resolvedSource), `artist:${resolvedSource}:${id}`);
  const [tab, setTab] = useState<Tab>('热门歌曲');
  const [busy, setBusy] = useState(false);
  const fade = useTransform(scrollY, [40, 240], [1, 0], { clamp: true });
  const lift = useTransform(scrollY, [0, 240], [0, -20], { clamp: true });
  const avatarScale = useTransform(scrollY, [0, 220], [1, 0.86], { clamp: true });
  const artist = info.data;

  const playTop = async (enqueue = false) => {
    if (busy) return;
    setBusy(true);
    try {
      const page = await catalogApi.artistSongs(id, 0, 50, undefined, resolvedSource);
      const queue = page.items.map(toTrack);
      if (!queue[0]) { toast.info('这位歌手暂时没有可播放的歌曲'); return; }
      if (enqueue) { player.enqueue(queue); toast.success(`已将 ${queue.length} 首歌曲加入播放队列`); }
      else player.play(queue[0], queue);
    } catch (error) { toast.error(error instanceof Error ? error.message : '歌曲加载失败，请重试'); }
    finally { setBusy(false); }
  };

  if (info.error) return <Page><ErrorState message={info.error} onRetry={info.retry} /></Page>;

  return (
    <Page gap="sm">
      <header className={styles.hero}>
        <div className={styles.tint} aria-hidden>{artist && <Cover seed={`artist:${id}`} src={artist.cover ?? artist.avatar} className={styles.tintCover} />}</div>
        <motion.div className={styles.heroContent} style={{ opacity: fade, y: lift }}>
          <motion.div className={styles.avatarWrap} style={{ scale: avatarScale }}>
            {artist ? <Cover seed={`artist:${id}`} src={artist.avatar} className={styles.avatar} radius={999} /> : <SkeletonBlock className={styles.avatar} />}
          </motion.div>
          <div className={styles.meta}>
            <span className={styles.eyebrow}>歌手{artist?.identity ? ` · ${artist.identity}` : ''}</span>
            <h1>{artist?.name ?? title ?? <SkeletonBlock className={styles.titleSkeleton} />}</h1>
            {artist?.alias.length ? <p className={styles.alias}>{artist.alias.join(' / ')}</p> : null}
            {artist && (
              <div className={styles.stats}>
                {artist.songCount !== undefined && <span><strong>{artist.songCount}</strong> 首歌曲</span>}
                {artist.albumCount !== undefined && <span><strong>{artist.albumCount}</strong> 张专辑</span>}
              </div>
            )}
            {artist?.description && <p className={styles.description}>{artist.description}</p>}
            <div className={styles.actions}>
              <Button variant="primary" icon={<Play size={16} strokeWidth={0} fill="currentColor" />} onClick={() => void playTop()} disabled={!artist || busy}>{busy ? '正在加载…' : '播放热门歌曲'}</Button>
              <Button icon={<ListPlus size={16} strokeWidth={1.5} />} onClick={() => void playTop(true)} disabled={!artist || busy}>加入播放队列</Button>
            </div>
          </div>
        </motion.div>
      </header>

      <StickyBar compactTitle={artist?.name ?? title}>
        <Tabs items={tabs} value={tab} onChange={setTab} label="歌手内容" />
      </StickyBar>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tab} {...fadeSwap}>
          {tab === '热门歌曲' ? <Songs id={id} source={resolvedSource} />
            : tab === '专辑' ? <Albums id={id} source={resolvedSource} />
              : tab === 'MV' ? <Videos id={id} source={resolvedSource} artist={artist?.name ?? title} />
                : <Biography id={id} source={resolvedSource} />}
        </motion.div>
      </AnimatePresence>
    </Page>
  );
}
