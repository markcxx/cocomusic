'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { createPortal } from 'react-dom';
import { usePlayer } from '@/components/player/player-store';
import type { AnnualReport } from '@/lib/me-client';
import type { Track } from '@/types/music';
import { AnnualReportExperience } from './AnnualReportExperience';
import styles from './AnnualReportModal.module.css';

/**
 * Full-screen in-app portal modal hosting the 12-chapter interactive
 * CoCo Annual Listening Report with direct player preview integration.
 */
export function AnnualReportModal({ open, onClose, report, years, onSelectYear }: {
  open: boolean;
  onClose: () => void;
  report: AnnualReport | null;
  years: number[];
  onSelectYear: (year: number) => void;
}) {
  const player = usePlayer();

  if (typeof document === 'undefined' || !open || !report) return null;

  const handlePlayTrack = (track: Track) => {
    if (player.track.id === track.id) {
      player.togglePlay();
    } else {
      player.play(track);
    }
  };

  return createPortal(
    <AnimatePresence>
      <motion.div
        className={styles.overlay}
        role="dialog"
        aria-modal="true"
        aria-label={`${report.year} 年度听歌报告`}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.24 }}
      >
        <AnnualReportExperience
          report={report}
          years={years}
          onSelectYear={onSelectYear}
          onClose={onClose}
          onPlayTrack={handlePlayTrack}
          playingTrackId={player.playing ? player.track.id : null}
        />
      </motion.div>
    </AnimatePresence>,
    document.body,
  );
}
