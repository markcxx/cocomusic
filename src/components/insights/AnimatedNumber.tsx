'use client';

import { motion } from 'framer-motion';
import type { MouseEvent, ReactNode } from 'react';
import { useSettings } from '@/lib/settings';
import styles from './AnimatedNumber.module.css';

// 11-slot reel (0..9 + trailing 0) so even a '0' digit in a non-zero number visibly rolls in.
const REEL = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0'] as const;
const CELL_EM = 1.08;

/**
 * Mechanical odometer-style vertical rolling digit counter.
 * Every mount (each time the page or tab opens) triggers a staggered vertical roll
 * from 0 into the target digits, and subsequent value changes smoothly roll each wheel.
 */
export function AnimatedNumber({ value, decimals = 0, format }: {
  value: number;
  decimals?: number;
  format?: (val: number) => string;
}) {
  const { reduceMotion } = useSettings();
  const formatted = format
    ? format(value)
    : decimals > 0
      ? value.toFixed(decimals)
      : Math.round(value).toLocaleString('zh-CN');

  if (reduceMotion) {
    return <span className={styles.root}>{formatted}</span>;
  }

  const chars = [...formatted];
  const nonZero = value > 0;

  return (
    <span className={styles.root}>
      <span className={styles.srOnly}>{formatted}</span>
      {chars.map((char, idx) => {
        if (char < '0' || char > '9') {
          return (
            <span key={`sep-${idx}-${char}`} className={styles.sep} aria-hidden>
              {char}
            </span>
          );
        }
        const digit = Number(char);
        const stopIndex = digit === 0 && nonZero ? 10 : digit;
        return (
          <span key={`slot-${chars.length - idx}`} className={styles.viewport} aria-hidden>
            <motion.span
              className={styles.strip}
              initial={{ y: '0em' }}
              animate={{ y: `-${(stopIndex * CELL_EM).toFixed(3)}em` }}
              transition={{
                duration: 0.7 + idx * 0.06,
                delay: idx * 0.045,
                ease: [0.22, 1, 0.36, 1],
              }}
            >
              {REEL.map((n, ri) => (
                <span key={ri} className={styles.cell}>{n}</span>
              ))}
            </motion.span>
          </span>
        );
      })}
    </span>
  );
}

/**
 * Interactive chart/content panel with staggered entrance reveal and subtle
 * horizontal pointer-tracking aurora shift (--mx).
 */
export function RevealPanel({ index = 0, className, children }: {
  index?: number;
  className?: string;
  children: ReactNode;
}) {
  const { reduceMotion } = useSettings();
  const onMove = (event: MouseEvent<HTMLElement>) => {
    if (reduceMotion) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const pct = Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100));
    event.currentTarget.style.setProperty('--mx', `${pct.toFixed(1)}%`);
  };

  return (
    <motion.section
      className={className}
      onMouseMove={onMove}
      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: reduceMotion ? 0 : 0.38,
        delay: reduceMotion ? 0 : Math.min(0.32, index * 0.045),
        ease: [0.22, 1, 0.36, 1],
      }}
    >
      {children}
    </motion.section>
  );
}
