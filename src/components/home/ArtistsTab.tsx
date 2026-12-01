'use client';

import { motion } from 'framer-motion';
import { ErrorState, SkeletonBlock } from '@/components/common/AsyncState';
import { staggerList } from '@/components/common/motion';
import { useNavigation } from '@/components/layout/navigation';
import { ArtistCard } from '@/components/music/ArtistCard';
import { SectionHeader } from '@/components/music/SectionHeader';
import { catalogApi } from '@/lib/catalog-client';
import styles from './Home.module.css';

type ArtistsData = Awaited<ReturnType<typeof catalogApi.artists>>;

export function ArtistsTab({
  data,
  loading,
  error,
  retry,
}: {
  data: ArtistsData | null;
  loading: boolean;
  error: string | null;
  retry: () => void;
}) {
  const { navigate } = useNavigation();

  if (error) {
    return (
      <section className={styles.section}>
        <SectionHeader title="热门歌手" actionLabel="查看全部" onAction={() => navigate({ name: 'artists' })} />
        <ErrorState compact message={error} onRetry={retry} />
      </section>
    );
  }

  return (
    <section className={styles.section}>
      <SectionHeader title="热门歌手" actionLabel="查看全部" onAction={() => navigate({ name: 'artists' })} />
      {loading || !data ? (
        <div className={styles.artistGrid} aria-busy="true">
          {Array.from({ length: 12 }, (_, index) => <SkeletonBlock key={index} className={styles.skeletonArtist} />)}
        </div>
      ) : (
        <motion.div className={styles.artistGrid} variants={staggerList} initial="hidden" animate="show">
          {data.artists.map(artist => <ArtistCard key={artist.id} artist={artist} />)}
        </motion.div>
      )}
    </section>
  );
}
