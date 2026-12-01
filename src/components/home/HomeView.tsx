'use client';

import { Import } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '@/components/account/account-store';
import { ErrorState } from '@/components/common/AsyncState';
import { ImportPlaylistDialog } from '@/components/playlists/ImportPlaylistDialog';
import { CollapsingHeader, Page } from '@/components/scroll';
import { Button } from '@/components/ui';
import { catalogApi, useCatalog } from '@/lib/catalog-client';
import { useSettings } from '@/lib/settings';
import { ArtistsTab } from './ArtistsTab';
import { useRecommendationDay } from './DailySongs';
import { FeaturedTab } from './FeaturedTab';
import { NewReleasesTab } from './NewReleasesTab';
import styles from './Home.module.css';

export function HomeView() {
  const [importing, setImporting] = useState(false);
  const [batch, setBatch] = useState(0);
  const { profile } = useAccount();
  const source = useSettings().catalogSource;
  const viewer = profile?.source === source ? profile.id : 'guest';
  const day = useRecommendationDay();
  const recommendationKey = viewer !== 'guest' ? `${viewer}:${day}` : 'public';

  const featured = useCatalog(signal => catalogApi.featured(signal, batch > 0), `featured:${recommendationKey}:${batch}`);
  const newReleases = useCatalog(catalogApi.newReleases, 'new-releases');
  const artists = useCatalog(catalogApi.artists, 'artists');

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
            onRefreshPlaylists={() => setBatch(value => value + 1)}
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
