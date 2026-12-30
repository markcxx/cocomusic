'use client';

import { motion } from 'framer-motion';
import dynamic from 'next/dynamic';
import { useLayoutEffect } from 'react';
import { SkeletonBlock } from '@/components/common/AsyncState';
import { easeOut } from '@/components/common/motion';
import { DailySongs } from '@/components/home/DailySongs';
import { HomeView } from '@/components/home/HomeView';
import { AppShell } from '@/components/layout/AppShell';
import { useNavigation, type Route } from '@/components/layout/navigation';
import { useScrollArea } from '@/components/scroll';

/** Route-only views should not be parsed with the home screen at app startup. */
function ViewLoading() {
  return <div className="routeViewLoading" aria-busy="true"><SkeletonBlock /><SkeletonBlock /><SkeletonBlock /></div>;
}

const LikedView = dynamic(() => import('@/components/account/LikedView').then(module => module.LikedView), { loading: ViewLoading });
const ArtistsView = dynamic(() => import('@/components/artist/ArtistsView').then(module => module.ArtistsView), { loading: ViewLoading });
const ArtistView = dynamic(() => import('@/components/artist/ArtistView').then(module => module.ArtistView), { loading: ViewLoading });
const ChartsView = dynamic(() => import('@/components/charts/ChartsView').then(module => module.ChartsView), { loading: ViewLoading });
const CommentsView = dynamic(() => import('@/components/comments/CommentsView').then(module => module.CommentsView), { loading: ViewLoading });
const DownloadsView = dynamic(() => import('@/components/downloads/DownloadsView').then(module => module.DownloadsView), { loading: ViewLoading });
const InsightsView = dynamic(() => import('@/components/insights/InsightsView').then(module => module.InsightsView), { loading: ViewLoading });
const MvDiscoverView = dynamic(() => import('@/components/mv/MvDiscoverView').then(module => module.MvDiscoverView), { loading: ViewLoading });
const MvView = dynamic(() => import('@/components/mv/MvView').then(module => module.MvView), { loading: ViewLoading });
const LocalView = dynamic(() => import('@/components/library/LocalView').then(module => module.LocalView), { loading: ViewLoading });
const RecentView = dynamic(() => import('@/components/library/RecentView').then(module => module.RecentView), { loading: ViewLoading });
const CollectionView = dynamic(() => import('@/components/collection/CollectionView').then(module => module.CollectionView), { loading: ViewLoading });
const DiscoverView = dynamic(() => import('@/components/discover/DiscoverView').then(module => module.DiscoverView), { loading: ViewLoading });
const LocalPlaylistView = dynamic(() => import('@/components/playlists/LocalPlaylistView').then(module => module.LocalPlaylistView), { loading: ViewLoading });
const SearchResultsView = dynamic(() => import('@/components/search/SearchResultsView').then(module => module.SearchResultsView), { loading: ViewLoading });
const SettingsView = dynamic(() => import('@/components/settings/SettingsView').then(module => module.SettingsView), { loading: ViewLoading });

function View({ route }: { route: Route }) {
  switch (route.name) {
    case 'home': return <HomeView />;
    case 'discover': return <DiscoverView />;
    case 'artists': return <ArtistsView />;
    case 'charts': return <ChartsView />;
    case 'playlist': return <CollectionView kind="playlist" id={route.id} source={route.source} title={route.title} />;
    case 'album': return <CollectionView kind="album" id={route.id} source={route.source} title={route.title} />;
    case 'artist': return <ArtistView id={route.id} source={route.source} title={route.title} />;
    case 'local-playlist': return <LocalPlaylistView id={route.id} title={route.title} />;
    case 'daily-songs': return <DailySongs />;
    case 'liked': return <LikedView />;
    case 'recent': return <RecentView />;
    case 'insights': return <InsightsView />;
    case 'local': return <LocalView />;
    case 'downloads': return <DownloadsView />;
    case 'settings': return <SettingsView />;
    case 'search': return <SearchResultsView source={route.source} keyword={route.keyword} type={route.type ?? 'song'} />;
    case 'comments': return <CommentsView id={route.id} kind={route.kind} source={route.source} title={route.title} artist={route.artist} cover={route.cover} />;
    case 'mv': return <MvView songId={route.songId} mvId={route.mvId} source={route.source} title={route.title} artist={route.artist} artistId={route.artistId} cover={route.cover} />;
    case 'mvs': return <MvDiscoverView />;
    default: {
      // Every route has a page; this fails to compile if a new route is added without one.
      const unhandled: never = route;
      return unhandled;
    }
  }
}

/** Restore the entry's scroll offset once its view has mounted (fresh pages start at 0). */
function ScrollRestorer({ top }: { top: number }) {
  const { scrollTo } = useScrollArea();
  useLayoutEffect(() => {
    scrollTo(top);
    // Images and data may grow the page after mount; retry once content settles.
    const timer = setTimeout(() => scrollTo(top), 120);
    return () => clearTimeout(timer);
  }, [scrollTo, top]);
  return null;
}

function CurrentView() {
  const { route, entryKey, restoreScrollTop } = useNavigation();
  return (
    <motion.div
      key={entryKey}
      initial={{ opacity: 0, y: 5 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.14, ease: easeOut }}
    >
      <ScrollRestorer top={restoreScrollTop} />
      <View route={route} />
    </motion.div>
  );
}

export default function Page() {
  return (
    <AppShell>
      <CurrentView />
    </AppShell>
  );
}
