'use client';

import { motion } from 'framer-motion';
import { Disc3, List } from 'lucide-react';
import { useId } from 'react';
import { cn } from '@/lib/cn';
import styles from './ViewModeToggle.module.css';

export type CollectionViewMode = 'list' | 'crate';

/**
 * Segmented capsule switching a track collection between the classic list table
 * and the tactile Vinyl Crate (唱片架) view.
 */
export function ViewModeToggle({
  value,
  onChange,
}: {
  value: CollectionViewMode;
  onChange: (next: CollectionViewMode) => void;
}) {
  const pillId = useId();
  const options: Array<{ id: CollectionViewMode; label: string; icon: typeof List; spin?: boolean }> = [
    { id: 'list', label: '列表', icon: List },
    { id: 'crate', label: '唱片架', icon: Disc3, spin: true },
  ];

  return (
    <div className={styles.toggle} role="radiogroup" aria-label="视图模式">
      {options.map(option => {
        const active = value === option.id;
        const Icon = option.icon;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={active}
            className={cn(styles.option, active && styles.optionActive)}
            onClick={() => { if (!active) onChange(option.id); }}
          >
            {active && (
              <motion.span
                layoutId={`view-pill-${pillId}`}
                className={styles.pill}
                transition={{ type: 'spring', stiffness: 520, damping: 38 }}
                aria-hidden
              />
            )}
            <span className={styles.content}>
              <Icon size={14} strokeWidth={1.7} className={option.spin ? styles.spinIcon : undefined} aria-hidden />
              <span>{option.label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
