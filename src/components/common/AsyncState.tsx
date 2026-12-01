'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRightLeft, RotateCw, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { settings, useSettings } from '@/lib/settings';
import styles from './AsyncState.module.css';

const FALLBACK_TARGET: Record<'netease' | 'qq' | 'kugou' | 'kugou-lite', { id: 'netease' | 'qq'; label: string }> = {
  netease: { id: 'qq', label: 'QQ 音乐' },
  qq: { id: 'netease', label: '网易云音乐' },
  kugou: { id: 'netease', label: '网易云音乐' },
  'kugou-lite': { id: 'netease', label: '网易云音乐' },
};

/**
 * Clean, transparent-background minimalist 404-style vector illustration:
 * a resting vinyl sleeve beside a gently unplugged audio cable, adapting
 * automatically to the active theme accent and light/dark/glass appearance.
 */
function DisconnectedMusicArt() {
  return (
    <svg
      className={styles.spotSvg}
      viewBox="0 0 240 136"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
    >
      {/* Soft ambient floor shadow */}
      <ellipse cx="120" cy="120" rx="76" ry="7" fill="currentColor" fillOpacity="0.06" />

      {/* Subtle accent halo behind the vinyl */}
      <circle cx="96" cy="64" r="44" fill="var(--accent)" fillOpacity="0.08" />

      {/* Dashed disconnected signal arc */}
      <path
        d="M150 38C159 34 169 36 175 43"
        stroke="var(--accent)"
        strokeOpacity="0.45"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeDasharray="3 5"
      />
      <path
        d="M156 28C168 23 181 27 188 36"
        stroke="var(--accent)"
        strokeOpacity="0.25"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray="3 5"
      />

      {/* Vinyl record peeking out to the right of the sleeve */}
      <g className={styles.svgDisc}>
        <circle cx="114" cy="68" r="30" fill="currentColor" fillOpacity="0.07" stroke="currentColor" strokeOpacity="0.34" strokeWidth="1.6" />
        <path d="M114 45A23 23 0 0 1 137 68" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1.2" strokeLinecap="round" />
        <path d="M114 51A17 17 0 0 1 131 68" stroke="currentColor" strokeOpacity="0.16" strokeWidth="1.2" strokeLinecap="round" />
        <circle cx="114" cy="68" r="10.5" fill="var(--accent)" fillOpacity="0.2" stroke="var(--accent)" strokeOpacity="0.65" strokeWidth="1.5" />
        <circle cx="114" cy="68" r="2.8" fill="var(--accent)" fillOpacity="0.75" />
      </g>

      {/* Clean rounded album sleeve */}
      <rect
        x="48"
        y="36"
        width="64"
        height="64"
        rx="12"
        fill="var(--surface, #ffffff)"
        stroke="currentColor"
        strokeOpacity="0.32"
        strokeWidth="1.6"
      />
      <rect x="57" y="45" width="46" height="32" rx="6" fill="var(--accent)" fillOpacity="0.12" />
      {/* Minimal broken equalizer bars inside sleeve */}
      <line x1="71" y1="67" x2="71" y2="57" stroke="var(--accent)" strokeOpacity="0.7" strokeWidth="2.4" strokeLinecap="round" />
      <line x1="80" y1="67" x2="80" y2="52" stroke="var(--accent)" strokeOpacity="0.9" strokeWidth="2.4" strokeLinecap="round" />
      <line x1="89" y1="67" x2="89" y2="60" stroke="var(--accent)" strokeOpacity="0.45" strokeWidth="2.4" strokeLinecap="round" />
      <line x1="59" y1="86" x2="83" y2="86" stroke="currentColor" strokeOpacity="0.24" strokeWidth="2.2" strokeLinecap="round" />
      <line x1="59" y1="92" x2="74" y2="92" stroke="currentColor" strokeOpacity="0.14" strokeWidth="2" strokeLinecap="round" />

      {/* Unplugged audio cable & 3.5mm jack on the right */}
      <path
        d="M144 96C152 108 172 108 176 95C179 84 166 80 163 87C160 94 174 96 184 86"
        stroke="currentColor"
        strokeOpacity="0.34"
        strokeWidth="1.7"
        strokeLinecap="round"
        fill="none"
      />
      {/* Plug body */}
      <g transform="translate(182 79) rotate(-42)">
        <rect x="0" y="0" width="12" height="7" rx="2.5" fill="var(--surface, #ffffff)" stroke="currentColor" strokeOpacity="0.48" strokeWidth="1.5" />
        <line x1="12" y1="3.5" x2="21" y2="3.5" stroke="var(--accent)" strokeWidth="2.1" strokeLinecap="round" />
        <line x1="16" y1="2.2" x2="16" y2="4.8" stroke="var(--surface, #ffffff)" strokeWidth="1.2" />
      </g>

      {/* Tiny floating music note */}
      <g className={styles.svgNote}>
        <path
          d="M141 33V20.5L151 18V29.5"
          stroke="var(--accent)"
          strokeOpacity="0.72"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="138.8" cy="33.5" r="2.4" fill="var(--accent)" fillOpacity="0.75" />
        <circle cx="148.8" cy="30.5" r="2.4" fill="var(--accent)" fillOpacity="0.75" />
      </g>

      {/* Subtle geometric accent dots */}
      <circle cx="42" cy="32" r="2.2" fill="var(--accent)" fillOpacity="0.32" />
      <circle cx="198" cy="54" r="2" fill="currentColor" fillOpacity="0.18" />
    </svg>
  );
}

/**
 * Clean 404-style error state shared by data-backed views.
 * Transparent theme-adaptive vector spot illustration, one concise message,
 * and clean retry / switch-platform actions. Pass `compact` for inline strips.
 */
export function ErrorState({
  message,
  onRetry,
  compact = false,
}: {
  message: string;
  onRetry: () => void;
  compact?: boolean;
}) {
  const { catalogSource, reduceMotion } = useSettings();
  const isPlatformError = /网易云|QQ\s*音乐|酷狗/i.test(message);
  const fallback = FALLBACK_TARGET[catalogSource];

  if (compact) {
    return (
      <motion.div
        className={styles.errorCompact}
        role="alert"
        initial={reduceMotion ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      >
        <span className={styles.compactBadge} aria-hidden>
          <WifiOff size={14} strokeWidth={1.7} />
        </span>
        <span className={styles.compactText}>{message}</span>
        <motion.button
          type="button"
          className={styles.compactRetry}
          onClick={onRetry}
          whileTap={reduceMotion ? undefined : { scale: 0.95 }}
          initial="rest"
          whileHover="hover"
        >
          <motion.span
            variants={{ rest: { rotate: 0 }, hover: { rotate: 180 } }}
            transition={{ type: 'spring', stiffness: 220, damping: 16 }}
            className={styles.icon}
          >
            <RotateCw size={13} strokeWidth={1.8} />
          </motion.span>
          重试
        </motion.button>
      </motion.div>
    );
  }

  return (
    <motion.div
      className={styles.errorStage}
      role="alert"
      initial={reduceMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.34, ease: [0.16, 1, 0.3, 1] }}
    >
      <DisconnectedMusicArt />

      <p className={styles.errorMessage}>{message}</p>

      <div className={styles.errorActions}>
        <motion.button
          type="button"
          className={styles.primaryRetry}
          onClick={onRetry}
          whileTap={reduceMotion ? undefined : { scale: 0.96 }}
          initial="rest"
          whileHover="hover"
        >
          <motion.span
            variants={{ rest: { rotate: 0 }, hover: { rotate: 180 } }}
            transition={{ type: 'spring', stiffness: 220, damping: 16 }}
            className={styles.icon}
          >
            <RotateCw size={14} strokeWidth={1.9} />
          </motion.span>
          <span>重试</span>
        </motion.button>

        {isPlatformError && (
          <motion.button
            type="button"
            className={styles.secondaryAction}
            onClick={() => settings.set('catalogSource', fallback.id)}
            whileTap={reduceMotion ? undefined : { scale: 0.96 }}
          >
            <ArrowRightLeft size={13} strokeWidth={1.7} />
            <span>切到 {fallback.label}</span>
          </motion.button>
        )}
      </div>
    </motion.div>
  );
}

/** Centered icon + message for a page with nothing to show (missing item, empty list). */
export function EmptyState({ icon, message }: { icon: ReactNode; message: ReactNode }) {
  return (
    <motion.div
      className={styles.empty}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
    >
      <span className={styles.emptyBadge} aria-hidden>{icon}</span>
      <span className={styles.emptyMessage}>{message}</span>
    </motion.div>
  );
}

/** Cross-fades skeleton → content so data arrival never pops. */
export function Swap({ loading, skeleton, children }: { loading: boolean; skeleton: ReactNode; children: ReactNode }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={loading ? 'skeleton' : 'content'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
        {loading ? skeleton : children}
      </motion.div>
    </AnimatePresence>
  );
}

export function SkeletonBlock({ className }: { className?: string }) {
  return <span className={`${styles.skeleton} ${className ?? ''}`} aria-hidden />;
}
