'use client';

import { useEffect, useState } from 'react';

export const SYSTEM_CLOCK_INTERVAL_MS = 250;

type SystemClock = { trackId: string; seconds: number };

/**
 * A low-frequency playback clock for OS surfaces. The visible player keeps
 * its frame-rate position context; tray and taskbar lyrics only need a bounded
 * sample. Transport and seek events still publish immediately.
 */
export function useSystemPlaybackClock(audioElement: () => HTMLAudioElement | null, trackId: string, playing: boolean) {
  const [clock, setClock] = useState<SystemClock>(() => ({
    trackId,
    seconds: audioElement()?.currentTime ?? 0,
  }));

  useEffect(() => {
    const sample = () => {
      const audio = audioElement();
      const seconds = audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      setClock(previous => (
        previous.trackId === trackId && previous.seconds === seconds
          ? previous
          : { trackId, seconds }
      ));
    };

    // Track changes and pause/seek transitions should be reflected without
    // waiting for the next timer tick.
    sample();
    if (typeof window === 'undefined' || !window.coco?.system) return undefined;

    const audio = audioElement();
    if (!audio) return undefined;
    const events = ['seeked', 'play', 'pause', 'ended', 'loadedmetadata'] as const;
    for (const event of events) audio.addEventListener(event, sample);
    const timer = playing ? window.setInterval(sample, SYSTEM_CLOCK_INTERVAL_MS) : undefined;

    return () => {
      for (const event of events) audio.removeEventListener(event, sample);
      if (timer !== undefined) window.clearInterval(timer);
    };
  }, [audioElement, trackId, playing]);

  return clock.trackId === trackId ? clock.seconds : 0;
}
