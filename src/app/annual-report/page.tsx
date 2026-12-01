'use client';

import { useEffect, useRef, useState } from 'react';
import { AnnualReportExperience } from '@/components/library/AnnualReportExperience';
import { Spinner, Toaster, toast } from '@/components/ui';
import { meApi, type ListeningInsights } from '@/lib/me-client';
import type { Track } from '@/types/music';
import styles from './page.module.css';

function parseYearFromSearch(): number | undefined {
  if (typeof window === 'undefined') return undefined;
  const raw = new URLSearchParams(window.location.search).get('year');
  const parsed = raw ? Number(raw) : NaN;
  return Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100 ? parsed : undefined;
}

/**
 * Standalone full-screen web route (`/annual-report`) for CoCo Music's Annual Listening Report.
 * Accessible directly in the system browser (both in plain web mode and from Electron via a
 * short-lived read-only ticket) with built-in audio preview and 900×1600 poster export.
 */
export default function AnnualReportPage() {
  const [year, setYear] = useState<number | undefined>(() => parseYearFromSearch());
  const [reloadRev, setReloadRev] = useState(0);
  const [insights, setInsights] = useState<ListeningInsights | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Built-in lightweight HTML5 audio preview so users can listen to their Song of the Year
  // directly inside the standalone browser tab.
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingTrackId, setPlayingTrackId] = useState<string | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void meApi.insights({ year }).then(data => {
      if (cancelled) return;
      setInsights(data);
      setError(null);
      setLoading(false);
    }).catch(() => {
      if (cancelled) return;
      setError('未能读取年度听歌数据，请从 CoCo Music 内重新打开。');
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [year, reloadRev]);

  useEffect(() => {
    if (!insights) return;
    document.title = `${insights.report.year} 年度听歌报告 · CoCo Music`;
  }, [insights]);

  const handleSelectYear = (nextYear: number) => {
    setLoading(true);
    setError(null);
    setYear(nextYear);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('year', String(nextYear));
      window.history.replaceState(null, '', url.toString());
    }
  };

  const handleRetry = () => {
    setLoading(true);
    setError(null);
    setReloadRev(rev => rev + 1);
  };

  const handlePlayTrack = async (track: Track) => {
    const audio = audioRef.current;
    if (!audio) return;

    if (playingTrackId === track.id) {
      audio.pause();
      setPlayingTrackId(null);
      return;
    }

    if (track.localId || !track.songId) {
      toast.info('本地歌曲请在 CoCo Music 客户端内播放');
      return;
    }

    setPreviewLoadingId(track.id);
    try {
      const params = new URLSearchParams({
        source: track.source ?? 'netease',
        id: track.songId,
        section: 'url',
        quality: 'exhigh',
      });
      const res = await fetch(`/api/music/song?${params.toString()}`);
      const payload = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (!res.ok || !payload?.url) {
        throw new Error(payload?.error || '暂时无法获取试听音频');
      }

      audio.pause();
      audio.src = payload.url;
      await audio.play();
      setPlayingTrackId(track.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '暂时无法播放试听');
      setPlayingTrackId(null);
    } finally {
      setPreviewLoadingId(null);
    }
  };

  return (
    <div className={styles.page}>
      <Toaster />
      <audio
        ref={audioRef}
        hidden
        onEnded={() => setPlayingTrackId(null)}
        onError={() => setPlayingTrackId(null)}
      />

      {loading && !insights ? (
        <div className={styles.centerState}>
          <Spinner size={24} />
          <span>正在铺展你的年度听歌记忆…</span>
        </div>
      ) : error || !insights ? (
        <div className={styles.centerState}>
          <strong>无法加载年度报告</strong>
          <span>{error ?? '暂无可用的年度听歌数据'}</span>
          <button type="button" className={styles.retryBtn} onClick={handleRetry}>
            重试
          </button>
        </div>
      ) : (
        <AnnualReportExperience
          report={insights.report}
          years={insights.years}
          onSelectYear={handleSelectYear}
          onPlayTrack={handlePlayTrack}
          playingTrackId={playingTrackId}
          previewLoadingId={previewLoadingId}
        />
      )}
    </div>
  );
}
