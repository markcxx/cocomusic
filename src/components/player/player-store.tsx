'use client';

import { Flame } from 'lucide-react';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from '@/components/ui/toast';
import { requestAccountRecheck } from '@/lib/account-events';
import { CatalogRequestError, catalogApi, type Lyrics, type SongSource } from '@/lib/catalog-client';
import { localApi, localAudioUrl } from '@/lib/local-client';
import { loadPlayerState } from '@/lib/me-client';
import { emptyTrack } from '@/lib/mock-data';
import { recentPlays } from '@/lib/recent-plays';
import { settings as appSettings } from '@/lib/settings';
import { useLatest } from '@/lib/use-latest';
import { requestKugouVerification } from '@/lib/kugou-verification';
import { isPlayable, type Track } from '@/types/music';
import { playModeLabels, playModes, randomOtherIndex, type PlayMode } from './play-mode';
import { QUEUE_LIMIT } from '@/server/user-data/types';
import { freshTracks, nextRadioBatch } from './radio-queue';
import { resolvePlayback } from './playback-fallback';
import { takePreloadedSource } from './preload-next';
import { DEFAULT_VOLUME, readMode, readVolume, saveVolume } from './player-prefs';
import type { PlaybackStatus, PlayerState } from './player-types';
import { appendTracks, capQueue, insertAfterCurrent, moveTrack, playNextTracks } from './queue-ops';
import { useAudioOutput } from './use-audio-output';
import { usePlayerIntegrations } from './use-player-integrations';
import { usePlayerPersistence } from './use-player-persistence';
import { useWarmNext, visualizerWantsSamples } from './use-warm-next';
import { useTrackLyrics } from './use-track-lyrics';
import { resolveActiveChorus } from './use-progress-scrubber';
import { rampVolume } from './volume-ramp';
import { hasGraph } from './visualizer/audio-graph';

export { playModeLabels, playModes, type PlayMode } from './play-mode';
export type { PlaybackStatus } from './player-types';

const PlayerContext = createContext<PlayerState | null>(null);
// Position changes every frame; isolating it keeps the rest of the UI from re-rendering at 60fps.
const PositionContext = createContext(0);

/**
 * Playback backed by a single <audio> element. Catalog songs fetch a fresh
 * stream URL (they expire); local files stream from the app server. `ended`
 * advances per play mode. Failing tracks are skipped, with a cap so a queue
 * of unplayable songs stops.
 */
export function PlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const mvMedia = useRef<HTMLVideoElement | null>(null);
  const mvSession = useRef<{ id: string; playing: boolean } | null>(null);
  const [queue, setQueue] = useState<Track[]>([]);
  const [radioSource, setRadioSource] = useState<PlayerState['radioSource']>(null);
  const pendingRadio = useRef<{ controller: AbortController; advance: boolean } | null>(null);
  const retryRadio = useRef(false);
  const cancelRadioRequest = () => {
    pendingRadio.current?.controller.abort();
    pendingRadio.current = null;
    retryRadio.current = false;
  };
  useEffect(() => cancelRadioRequest, []);
  const leaveRadio = () => {
    cancelRadioRequest();
    setRadioSource(null);
  };
  const [track, setTrack] = useState(emptyTrack);
  // Bumped to (re)load the current track, including the same one again.
  const [loadKey, setLoadKey] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [status, setStatus] = useState<PlaybackStatus>('idle');
  const [position, setPosition] = useState(0);
  const [mediaDuration, setMediaDuration] = useState<number>();
  const [trial, setTrial] = useState<SongSource['trial']>();
  const [alternatePlatform, setAlternatePlatform] = useState<PlayerState['alternatePlatform']>();
  const [chorus, setChorus] = useState<SongSource['chorus']>();
  const [level, setLevel] = useState<string>();
  const [bitrate, setBitrate] = useState<number>();
  const [volume, setVolumeState] = useState(DEFAULT_VOLUME);
  const lastVolume = useRef(DEFAULT_VOLUME);
  const [mode, setMode] = useState<PlayMode>('loop');
  const [chorusOnly, setChorusOnly] = useState(false);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [restored, setRestored] = useState(false);
  /** The saved queue was read back; only then may changes overwrite it. */
  const [queueSynced, setQueueSynced] = useState(false);

  const failures = useRef(0);
  /** Resume point after re-fetching an expired stream URL. */
  const resumeAt = useRef<{ seconds: number; songTime?: boolean } | null>(null);
  /** True while attach() is waiting for metadata/seek before starting audible playback (e.g. chorus-only mode). */
  const pendingStartSeek = useRef(false);
  const clipStart = useRef(0);
  /** Played tracks, so 上一首 in shuffle mode walks back instead of rolling again. */
  const history = useRef<Track[]>([]);
  /** Track id already counted in 最近播放 for the current load (count once per play). */
  const recorded = useRef<string | null>(null);

  const select = (next: Track, options: { autoplay?: boolean; remember?: boolean } = {}) => {
    retryRadio.current = false;
    if (pendingRadio.current) pendingRadio.current.advance = false;
    if (options.remember !== false && isPlayable(latest.current.track)) history.current = [...history.current.slice(-49), latest.current.track];
    mvMedia.current?.pause();
    mvSession.current = null;
    setTrack(next);
    setPosition(0);
    setMediaDuration(undefined);
    setTrial(undefined);
    resumeAt.current = null;
    clipStart.current = 0;
    setAlternatePlatform(undefined);
    setChorus(undefined);
    setLevel(undefined);
    setBitrate(undefined);
    setStatus(isPlayable(next) ? 'loading' : 'idle');
    setPlaying(options.autoplay !== false && isPlayable(next));
    recorded.current = null;
    setLoadKey(value => value + 1);
  };

  /** Nothing left to play: back to the empty state. */
  const stop = () => {
    mvMedia.current?.pause();
    mvSession.current = null;
    const audio = audioRef.current;
    audio?.pause();
    audio?.removeAttribute('src');
    audio?.load();
    setTrack(emptyTrack);
    setPlaying(false);
    setStatus('idle');
    setPosition(0);
    setMediaDuration(undefined);
    setTrial(undefined);
    resumeAt.current = null;
    clipStart.current = 0;
    setAlternatePlatform(undefined);
    setChorus(undefined);
    setLevel(undefined);
    setBitrate(undefined);
  };

  const refillRadio = (advance: boolean) => {
    const { radioSource: source, queue: list } = latest.current;
    if (!source) return;
    if (pendingRadio.current) {
      if (advance) pendingRadio.current.advance = true;
      return;
    }
    const request = { controller: new AbortController(), advance };
    pendingRadio.current = request;
    void nextRadioBatch(source, list, request.controller.signal).then(batch => {
      if (pendingRadio.current !== request) return;
      const live = latest.current.queue;
      const additions = freshTracks(batch, live);
      if (!additions.length) throw new Error('电台暂时没有推荐新歌，可点下一首重试');
      // Keep the newest part of a long-running station when queue storage reaches its limit.
      setQueue(previous => [...previous, ...freshTracks(additions, previous)].slice(-QUEUE_LIMIT));
      if (request.advance) {
        const index = live.findIndex(item => item.id === latest.current.track.id);
        select(live[index + 1] ?? additions[0]);
      }
    }).catch(error => {
      if (pendingRadio.current !== request || !request.advance) return;
      retryRadio.current = true;
      setPlaying(false);
      toast.error(error instanceof Error ? error.message : '电台推荐加载失败，可点下一首重试');
    }).finally(() => {
      if (pendingRadio.current === request) pendingRadio.current = null;
    });
  };

  /**
   * Move through the queue. `auto` marks a song ending by itself: only then does
   * 顺序播放 stop at the end of the list (manual 下一首 still wraps around).
   */
  const step = (offset: 1 | -1, auto = false) => {
    const { queue: list, track: current, mode: playMode } = latest.current;
    if (!list.length) return;
    const index = list.findIndex(item => item.id === current.id);
    if (latest.current.radioSource) {
      if (offset === 1 && index === list.length - 1) refillRadio(true);
      else select(list[Math.max(0, index + offset)]);
      return;
    }
    const random = playMode === 'shuffle';
    if (offset === -1 && random && history.current.length) {
      select(history.current.pop()!, { remember: false });
      return;
    }
    if (auto && playMode === 'order' && index === list.length - 1) {
      setPlaying(false);
      return;
    }
    let nextIndex = (Math.max(0, index) + offset + list.length) % list.length;
    if (random && list.length > 1) nextIndex = randomOtherIndex(index, list.length);
    select(list[nextIndex]);
  };

  /** A track could not play: skip ahead unless every recent attempt failed too. */
  const fail = (message: string) => {
    failures.current += 1;
    const { queue: list } = latest.current;
    const canSkip = appSettings.get().skipOnError && list.filter(isPlayable).length > 1 && failures.current < Math.min(list.length, 5);
    toast.error(canSkip ? `${message}，已跳到下一首` : message);
    if (canSkip) { step(1); return; }
    failures.current = 0;
    setStatus('error');
    setPlaying(false);
  };

  const latest = useLatest({ queue, radioSource, refillRadio, track, mode, chorusOnly, playing, step, fail, select, volume });
  /** Running volume ramp (fade in/out); cancelled when a new one starts. */
  const fade = useRef<(() => void) | null>(null);

  // Restore saved volume and play mode once mounted (the desktop bridge is browser-only),
  // then the queue the app server keeps.
  useEffect(() => {
    const saved = readVolume();
    lastVolume.current = saved || DEFAULT_VOLUME;
    let cancelled = false;
    const timer = setTimeout(() => {
      setVolumeState(saved);
      setMode(readMode());
      setRestored(true);
    }, 0);
    // Saving starts only once the saved state is known to be complete (see loadPlayerState).
    void loadPlayerState().then(stored => {
      if (cancelled || !stored) return;
      // Something started playing meanwhile (an opened file, a click): that wins.
      const { queue: live, track: current } = latest.current;
      if (!live.length && !isPlayable(current)) {
        const prefsNow = appSettings.get();
        const start = stored.queue.find(item => item.id === stored.currentId) ?? stored.queue[0];
        if (stored.queue.length) setQueue(stored.queue);
        if (prefsNow.resumeOnLaunch && start) {
          // Restored paused: autoplay on launch would be a surprise.
          const at = prefsNow.resumePosition && stored.position?.id === start.id ? stored.position.t : 0;
          latest.current.select(start, { autoplay: false, remember: false });
          if (at > 0) resumeAt.current = { seconds: at };
          if (at > 0) setPosition(at);
        }
      }
      setQueueSynced(true);
    });
    return () => { cancelled = true; clearTimeout(timer); };
  }, [latest]);

  usePlayerPersistence({ queue, track, position, mode, restored, queueSynced });

  useEffect(() => {
    // Moving the slider mid-fade wins: cancel the ramp (a fade-out still pauses via `playing`).
    if (audioRef.current && fade.current && latest.current.playing) { fade.current(); fade.current = null; }
    if (audioRef.current && !fade.current) audioRef.current.volume = volume;
    if (!restored) return;
    saveVolume(volume);
  }, [volume, latest, restored]);

  // Load the stream whenever a track is (re)selected: local file, or a fresh catalog URL.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !isPlayable(track)) return;
    const controller = new AbortController();
    let cancelled = false;
    let clearPendingListeners: (() => void) | null = null;
    pendingStartSeek.current = false;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();

    // When 只听高潮 is on, pre-fetch lyrics in parallel so tracks without upstream
    // chorus metadata can still jump straight to the chorus before playing a note.
    const fetchTrackLyrics = async (): Promise<Lyrics | null> => {
      if (track.localId) {
        const local = await localApi.lyrics(track.localId, controller.signal).catch(() => null);
        if (local?.lines.length || !track.songId || track.trialClip) return local;
      }
      return track.songId ? catalogApi.lyrics(track.songId, controller.signal, track.source).catch(() => null) : null;
    };
    const lyricsPromise = latest.current.chorusOnly ? fetchTrackLyrics() : null;

    const resolveStartChorus = async (sourceChorus?: SongSource['chorus'], sourceTrial?: SongSource['trial']) => {
      if (!latest.current.chorusOnly || sourceTrial) return undefined;
      const estimatedDuration = track.duration ?? 240;
      const direct = resolveActiveChorus({ trial: sourceTrial, duration: estimatedDuration, chorus: sourceChorus, synced: false, lines: [] });
      if (direct) return direct;
      if (!lyricsPromise) return undefined;
      const lyrics = await Promise.race<Lyrics | null>([
        lyricsPromise,
        new Promise(resolve => setTimeout(() => resolve(null), 900)),
      ]);
      if (cancelled || !lyrics?.synced || !lyrics.lines.length) return undefined;
      return resolveActiveChorus({ trial: sourceTrial, duration: estimatedDuration, chorus: undefined, synced: true, lines: lyrics.lines });
    };

    const attach = (url: string, trial?: SongSource['trial'], startAt?: number) => {
      if (cancelled) return;
      // Once the element feeds the visualizer graph it must stay in CORS mode:
      // a tainted stream would play silent through Web Audio.
      // Users without a visualizer keep the plain (non-CORS) request.
      const wantsSamples = visualizerWantsSamples() || hasGraph(audio);
      if (wantsSamples && !track.localId) audio.crossOrigin = 'anonymous';
      else if (!hasGraph(audio)) audio.removeAttribute('crossorigin');
      clearPendingListeners?.();
      clearPendingListeners = null;
      clipStart.current = trial?.start ?? 0;

      let targetAt = 0;
      if (resumeAt.current) {
        const at = resumeAt.current.seconds - (resumeAt.current.songTime ? clipStart.current : 0);
        targetAt = at >= 0 && (!trial || at < trial.end - trial.start) ? at : 0;
        resumeAt.current = null;
      } else if (startAt && startAt > 0) {
        targetAt = startAt;
      }

      if (targetAt > 0) {
        // Seek after metadata loads and wait for `seeked` before calling play()
        // so zero milliseconds of the intro ever play audibly.
        pendingStartSeek.current = true;
        setPosition(targetAt);
        const beginAfterSeek = () => {
          clearPendingListeners?.();
          clearPendingListeners = null;
          pendingStartSeek.current = false;
          if (!cancelled && latest.current.playing) audio.play().catch(() => undefined);
        };
        const applySeek = () => {
          if (cancelled) return;
          const max = Number.isFinite(audio.duration) ? Math.max(0, audio.duration - 0.25) : targetAt;
          const clamped = Math.min(targetAt, max);
          if (Math.abs(audio.currentTime - clamped) < 0.15) {
            beginAfterSeek();
            return;
          }
          audio.addEventListener('seeked', beginAfterSeek, { once: true });
          audio.currentTime = clamped;
        };
        audio.addEventListener('loadedmetadata', applySeek, { once: true });
        audio.addEventListener('error', beginAfterSeek, { once: true });
        clearPendingListeners = () => {
          audio.removeEventListener('loadedmetadata', applySeek);
          audio.removeEventListener('seeked', beginAfterSeek);
          audio.removeEventListener('error', beginAfterSeek);
        };
        audio.src = url;
        audio.load();
        return;
      }

      audio.src = url;
      if (latest.current.playing) audio.play().catch(() => undefined);
    };

    if (track.localId) {
      void resolveStartChorus(undefined, undefined).then(resolved => {
        if (cancelled) return;
        if (resolved) setChorus(resolved);
        attach(localAudioUrl(track.localId!), undefined, resolved?.start);
      });
      return () => {
        cancelled = true;
        pendingStartSeek.current = false;
        clearPendingListeners?.();
        controller.abort();
      };
    }

    const quality = appSettings.get().quality;
    const applySource = (source: SongSource, platform?: PlayerState['alternatePlatform'], continuingPreview = false) => {
      if (continuingPreview) resumeAt.current = { seconds: clipStart.current + audio.currentTime, songTime: true };
      setAlternatePlatform(platform);
      setTrial(source.trial);
      setChorus(source.chorus);
      setLevel(source.level);
      setBitrate(source.bitrate);
      if (source.trial && appSettings.get().trialNotice) toast.info('当前仅可试听片段，登录有权限的账号可播放完整歌曲');
      // Previews can mean the login lapsed: let the account store verify it now.
      if (source.trial) requestAccountRecheck(track.source ?? 'netease');
      if (!continuingPreview && latest.current.chorusOnly && !source.trial) {
        void resolveStartChorus(source.chorus, source.trial).then(resolved => {
          if (cancelled) return;
          if (resolved && !source.chorus) setChorus(resolved);
          attach(source.url, source.trial, resolved?.start);
        });
        return;
      }
      attach(source.url, source.trial);
    };
    const cached = takePreloadedSource(track.id, quality);
    void resolvePlayback(track, quality, cached, controller.signal, applySource)
      .catch(error => {
        if (controller.signal.aborted) return;
        if (error instanceof CatalogRequestError && error.status === 401) {
          setStatus('error'); setPlaying(false);
          toast.error(error.message);
          return;
        }
        if (error instanceof CatalogRequestError && error.code === 20028) {
          setStatus('error'); setPlaying(false);
          requestKugouVerification(error.verificationUrl);
          toast.error(error.message);
          return;
        }
        latest.current.fail(error instanceof Error ? error.message : '无法获取播放地址');
      });
    return () => {
      cancelled = true;
      pendingStartSeek.current = false;
      clearPendingListeners?.();
      controller.abort();
    };
    // Keyed on identity (id) and loadKey; track object changes alone must not reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.id, loadKey, latest]);

  useEffect(() => {
    if (!radioSource || !playing || status !== 'ready') return;
    const index = queue.findIndex(item => item.id === track.id);
    if (index >= 0 && queue.length - index <= 2) latest.current.refillRadio(false);
  }, [radioSource, queue, track.id, status, playing, latest]);
  useWarmNext(queue, track.id, radioSource && mode !== 'one' ? 'order' : mode, status, playing);
  useAudioOutput(audioRef, loadKey);

  // Desired play state → element. Skipped while the URL is still loading (no src yet).
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !audio.getAttribute('src')) return;
    const fadeMs = appSettings.get().fadeMs;
    let active = true;
    const restoreVolume = () => { audio.volume = latest.current.volume; };
    if (playing && audio.paused) {
      // Wait for attach() to finish its pre-play chorus seek before calling play().
      if (pendingStartSeek.current) return;
      // Fade in to the current volume; the handle clears when done so the slider owns volume again.
      fade.current = rampVolume(audio, 0, latest.current.volume, fadeMs, () => { fade.current = null; });
      audio.play().catch(error => {
        // AbortError: a newer load/pause interrupted this play() call, not a failure.
        if (!active || (error instanceof DOMException && error.name === 'AbortError')) return;
        setPlaying(false);
      });
    } else if (!playing && !audio.paused) {
      fade.current = rampVolume(audio, audio.volume, 0, fadeMs, () => {
        fade.current = null;
        audio.pause();
        restoreVolume();
      });
    }
    return () => {
      active = false;
      // A newer play request or track must never inherit a pending pause.
      fade.current?.();
      fade.current = null;
      restoreVolume();
    };
  }, [playing, loadKey, latest]);

  // Element events → state.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const sync = () => setPosition(audio.currentTime);
    const onDuration = () => setMediaDuration(Number.isFinite(audio.duration) ? audio.duration : undefined);
    const onPlaying = () => {
      if (mvSession.current) { audio.pause(); return; }
      failures.current = 0;
      setStatus('ready');
      // Count a play once the audio actually starts (not on mere selection).
      const current = latest.current.track;
      if (recorded.current !== current.id) {
        recorded.current = current.id;
        recentPlays.add(current);
        if (appSettings.get().toastOnTrackChange && !document.hasFocus()) toast.info(`正在播放：${current.title} - ${current.artist}`);
      }
    };
    const onWaiting = () => setStatus('loading');
    const onEnded = () => {
      if (mvSession.current) return;
      if (latest.current.mode === 'one') {
        audio.currentTime = 0;
        void audio.play().catch(() => undefined);
        return;
      }
      latest.current.step(1, true);
    };
    const onError = () => {
      if (mvSession.current || !audio.getAttribute('src')) return;
      const current = latest.current.track;
      // Catalog links expire after ~20 minutes; refetch once and resume where we were.
      if (!current.localId && audio.currentTime > 0 && resumeAt.current === null) {
        resumeAt.current = { seconds: audio.currentTime + clipStart.current, songTime: true };
        setLoadKey(value => value + 1);
        return;
      }
      resumeAt.current = null;
      latest.current.fail(current.localId ? '本地文件无法播放（可能已被移动或删除）' : '歌曲播放失败');
    };
    audio.addEventListener('timeupdate', sync);
    audio.addEventListener('seeked', sync);
    audio.addEventListener('durationchange', onDuration);
    audio.addEventListener('loadedmetadata', onDuration);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);
    return () => {
      audio.removeEventListener('timeupdate', sync);
      audio.removeEventListener('seeked', sync);
      audio.removeEventListener('durationchange', onDuration);
      audio.removeEventListener('loadedmetadata', onDuration);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, [latest]);

  // timeupdate fires ~4×/s; sample every frame while playing so lyrics and the bar move smoothly.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      if (audioRef.current) setPosition(audioRef.current.currentTime);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const value = useMemo<PlayerState>(() => {
    const audio = () => audioRef.current;
    return {
      track, queue, radioSource, playing, status, trial, alternatePlatform, chorus, level, bitrate, volume, mode, chorusOnly, lyricsOpen, queueOpen,
      audioElement: audio,
      setMvMedia: media => { mvMedia.current = media; if (media) media.volume = volume; },
      openMv: () => {
        if (mvSession.current) return;
        if (pendingRadio.current) pendingRadio.current.advance = false;
        mvSession.current = { id: track.id, playing };
        fade.current?.(); fade.current = null;
        audio()?.pause();
        setPlaying(false);
      },
      closeMv: () => {
        mvMedia.current?.pause();
        const saved = mvSession.current;
        mvSession.current = null;
        if (saved?.id === track.id && saved.playing) setPlaying(true);
      },
      reloadStream: () => {
        const element = audio();
        if (!isPlayable(track) || track.localId) return;
        if (element && element.currentTime > 0) resumeAt.current = { seconds: element.currentTime + clipStart.current, songTime: true };
        setLoadKey(value => value + 1);
      },
      duration: mediaDuration ?? (trial ? trial.end - trial.start : track.duration ?? 0),
      playRadio: tracks => {
        const list = freshTracks(tracks, []).slice(0, QUEUE_LIMIT);
        if (!list[0]?.source) return;
        cancelRadioRequest();
        setRadioSource(list[0].source);
        setQueue(list);
        failures.current = 0;
        select(list[0]);
      },
      togglePlay: () => {
        if (mvSession.current) {
          // Music takes over from the MV: pause the video and resume the song.
          mvMedia.current?.pause();
          mvSession.current = null;
          if (isPlayable(track)) setPlaying(true);
          return;
        }
        if (!isPlayable(track)) { toast.info('从歌单、排行榜、本地音乐或搜索中选一首歌开始播放'); return; }
        if (retryRadio.current) { refillRadio(true); return; }
        if (pendingRadio.current && playing) pendingRadio.current.advance = false;
        if (status === 'error') { select(track, { remember: false }); return; }
        setPlaying(current => !current);
      },
      play: (next, nextQueue, ifCurrent = 'toggle') => {
        if (nextQueue || !queue.some(item => item.id === next.id)) leaveRadio();
        if (nextQueue) setQueue(capQueue(nextQueue));
        // A single song (search result, opened file) joins the queue after the current one.
        else if (!queue.some(item => item.id === next.id)) setQueue(insertAfterCurrent(queue, track.id, next));
        if (ifCurrent === 'toggle' && next.id === track.id && status !== 'error' && status !== 'idle') {
          if (pendingRadio.current) pendingRadio.current.advance = false;
          setPlaying(current => !current);
          return;
        }
        failures.current = 0;
        select(next);
      },
      playFromList: (next, list) => {
        leaveRadio();
        if (appSettings.get().doubleClick === 'insert') {
          if (next.id === track.id && status !== 'error' && status !== 'idle') { setPlaying(current => !current); return; }
          setQueue(insertAfterCurrent(queue, track.id, next));
          failures.current = 0;
          select(next);
          return;
        }
        if (next.id === track.id && status !== 'error' && status !== 'idle') { setQueue(capQueue(list)); setPlaying(current => !current); return; }
        setQueue(capQueue(list));
        failures.current = 0;
        select(next);
      },
      queueIds: () => latest.current.queue.map(item => item.id).join('|'),
      enqueue: tracks => setQueue(previous => appendTracks(previous, tracks)),
      playNext: tracks => {
        setQueue(previous => playNextTracks(previous, track.id, tracks));
        if (!isPlayable(track) && tracks[0]) select(tracks[0]);
      },
      removeFromQueue: id => {
        const index = queue.findIndex(item => item.id === id);
        if (index < 0) return;
        const rest = queue.filter(item => item.id !== id);
        setQueue(rest);
        if (id !== track.id) return;
        // Removing the playing song: continue with what was after it.
        if (!rest.length) { leaveRadio(); stop(); return; }
        select(rest[Math.min(index, rest.length - 1)], { autoplay: playing });
      },
      moveInQueue: (id, toIndex) => setQueue(previous => moveTrack(previous, id, toIndex)),
      clearQueue: () => { leaveRadio(); setQueue([]); history.current = []; stop(); },
      previous: () => {
        // Like most players: 上一首 restarts the current song after the first few seconds.
        const element = audio();
        if (element && element.currentTime > 3) { element.currentTime = 0; setPosition(0); return; }
        step(-1);
      },
      next: () => step(1),
      seek: seconds => {
        const element = audio();
        if (!element || !element.getAttribute('src')) return;
        const max = Number.isFinite(element.duration) ? element.duration : seconds;
        element.currentTime = Math.max(0, Math.min(max, seconds));
        setPosition(element.currentTime);
      },
      setVolume: next => { if (next > 0) lastVolume.current = next; setVolumeState(next); if (mvMedia.current && mvMedia.current.volume !== next) mvMedia.current.volume = next; },
      toggleMute: () => setVolumeState(current => (current > 0 ? 0 : lastVolume.current || DEFAULT_VOLUME)),
      cycleMode: () => {
        // Side effect stays outside the updater (updaters may run twice in strict mode).
        const next = playModes[(playModes.indexOf(mode) + 1) % playModes.length];
        setMode(next);
        toast.info(playModeLabels[next]);
      },
      setMode,
      toggleChorusOnly: () => {
        const next = !chorusOnly;
        setChorusOnly(next);
        toast.info(next ? '已开启只听高潮：切歌将直接从高潮起播' : '已关闭只听高潮', {
          id: 'chorus-only',
          icon: <Flame size={16} strokeWidth={1.8} fill={next ? 'currentColor' : 'none'} style={{ color: next ? '#f59e0b' : 'var(--text-muted)', flexShrink: 0 }} />,
        });
      },
      openLyrics: () => setLyricsOpen(true),
      closeLyrics: () => setLyricsOpen(false),
      setQueueOpen,
    };
    // select/step/stop only read refs and setters; they are recreated each render but behave identically.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue, radioSource, track, playing, status, trial, alternatePlatform, chorus, level, bitrate, mediaDuration, volume, mode, chorusOnly, lyricsOpen, queueOpen]);

  usePlayerIntegrations(value, position, { audioRef, mvMedia, mvSession });

  return (
    <PlayerContext.Provider value={value}>
      <PositionContext.Provider value={position}>
        {children}
        {chorusOnly && <ChorusOnlyController loadKey={loadKey} />}
        <audio ref={audioRef} preload="auto" hidden />
      </PositionContext.Provider>
    </PlayerContext.Provider>
  );
}

/**
 * Active only while 只听副歌 mode is enabled: jumps each newly ready track to
 * its chorus start (using upstream metadata or synced-lyric chorus detection)
 * and advances automatically once the chorus finishes.
 */
function ChorusOnlyController({ loadKey }: { loadKey: number }) {
  const { track, status, playing, duration, trial, chorus, mode, audioElement, seek, next } = usePlayer();
  const lyrics = useTrackLyrics(track);
  const lines = useMemo(() => lyrics.data?.lines ?? [], [lyrics.data]);
  const synced = Boolean(lyrics.data?.synced);
  const activeChorus = useMemo(
    () => resolveActiveChorus({ trial, duration, chorus, synced, lines }),
    [trial, duration, chorus, synced, lines],
  );

  const sessionKey = `${track.id}:${loadKey}`;
  const jumpedRef = useRef<string | null>(null);
  const enteredRef = useRef<string | null>(null);
  const advancedRef = useRef<string | null>(null);

  // Auto-jump to chorus start once the track is ready and its chorus window is known.
  useEffect(() => {
    if (status !== 'ready' || !activeChorus || jumpedRef.current === sessionKey) return;
    const audio = audioElement();
    if (!audio || !audio.getAttribute('src')) return;
    jumpedRef.current = sessionKey;
    if (audio.currentTime < activeChorus.start - 0.5 || audio.currentTime >= activeChorus.end - 0.5) {
      seek(activeChorus.start);
    }
    enteredRef.current = sessionKey;
  }, [status, activeChorus, sessionKey, audioElement, seek]);

  // Advance (or loop in 单曲循环) once playback crosses the end of the chorus.
  const latest = useLatest({ playing, activeChorus, mode, sessionKey, seek, next });
  useEffect(() => {
    const audio = audioElement();
    if (!audio) return;
    const onTimeUpdate = () => {
      const { playing: isPlaying, activeChorus: win, mode: playMode, sessionKey: key, seek: seekTo, next: skipNext } = latest.current;
      if (!isPlaying || !win) return;
      const t = audio.currentTime;
      if (t >= win.start - 1 && t < win.end - 0.25) {
        enteredRef.current = key;
        return;
      }
      if (enteredRef.current === key && t >= win.end - 0.15) {
        if (playMode === 'one') {
          seekTo(win.start);
          return;
        }
        if (advancedRef.current !== key) {
          advancedRef.current = key;
          skipNext();
        }
      }
    };
    audio.addEventListener('timeupdate', onTimeUpdate);
    return () => audio.removeEventListener('timeupdate', onTimeUpdate);
  }, [audioElement, latest]);

  return null;
}

export function usePlayer() {
  const value = useContext(PlayerContext);
  if (!value) throw new Error('PlayerProvider is required');
  return value;
}

/** Subscribe only where the playhead is drawn (progress bar, lyrics). */
export function usePlaybackPosition() {
  return useContext(PositionContext);
}

export function formatTime(seconds = 0) {
  const total = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
