'use client';

import { Import } from 'lucide-react';
import { useReducer, useState } from 'react';
import { useAccount } from '@/components/account/account-store';
import { ErrorState } from '@/components/common/AsyncState';
import { ImportPlaylistDialog } from '@/components/playlists/ImportPlaylistDialog';
import { CollapsingHeader, Page } from '@/components/scroll';
import { Button } from '@/components/ui';
import { catalogApi } from '@/lib/catalog-client';
import { useSettings } from '@/lib/settings';
import { ArtistsTab } from './ArtistsTab';
import { useRecommendationDay } from './DailySongs';
import { FeaturedTab } from './FeaturedTab';
import { NewReleasesTab } from './NewReleasesTab';
import { advanceHomeBatch, getHomeBatch, getHomeResourceKeys } from './home-resource-cache';
import { useHomeResource } from './use-home-resource';
import styles from './Home.module.css';

export function HomeView() {
  const [importing, setImporting] = useState(false);
  const [, refreshHome] = useReducer(value => value + 1, 0);
  const { profile, sessionRevision } = useAccount();
  const source = useSettings().catalogSource;
  const viewer = profile?.source === source ? profile.id : 'guest';
  const day = useRecommendationDay();
  const scope = `${source}:${sessionRevision}:${viewer}:${day}`;
  const batch = getHomeBatch(scope);
  const keys = getHomeResourceKeys(source, sessionRevision, viewer, day, batch);

  const featured = useHomeResource(keys.featured, signal => catalogApi.featured(signal, batch > 0));
  // These shelves are public for the selected platform. Account bootstrap and
  // login changes must not abort and restart the same requests.
  const newReleases = useHomeResource(keys.newReleases, catalogApi.newReleases);
  const artists = useHomeResource(keys.artists, catalogApi.artists);

  const personal = (source === 'qq' || source === 'netease') && profile?.source === source;
  const title = personal ? (profile.nickname ? `Hi ${profile.nickname}，今日为你推荐` : '今日为你推荐') : '发现好音乐';

  const allFailed = Boolean(featured.error && newReleases.error && artists.error);
  const retryAll = () => {
    featured.retry();
    newReleases.retry();
    artists.retry();
  };

  return (
    <Page>
      <CollapsingHeader
        title={title}
        actions={<Button icon={<Import size={15} strokeWidth={1.4} />} onClick={() => setImporting(true)}>导入歌单</Button>}
      />

      {allFailed ? (
        <ErrorState message={featured.error ?? newReleases.error ?? artists.error ?? '内容加载失败'} onRetry={retryAll} />
      ) : (
        <div className={styles.panel}>
          <FeaturedTab
            data={featured.data}
            loading={featured.loading}
            error={featured.error}
            retry={featured.retry}
            onRefreshPlaylists={() => { advanceHomeBatch(scope); refreshHome(); }}
          />
          <NewReleasesTab
            data={newReleases.data}
            loading={newReleases.loading}
            error={newReleases.error}
            retry={newReleases.retry}
          />
          <ArtistsTab
            data={artists.data}
            loading={artists.loading}
            error={artists.error}
            retry={artists.retry}
          />
        </div>
      )}

      <ImportPlaylistDialog open={importing} onClose={() => setImporting(false)} />
    </Page>
  );
}
