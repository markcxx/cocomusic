'use client';

import { Info } from 'lucide-react';
import hotToast, { Toaster as HotToaster, type ToastOptions } from 'react-hot-toast';
import styles from './toast.module.css';

function withDefaults(message: string, duration: number, options?: ToastOptions): ToastOptions {
  return {
    id: message,
    duration,
    ...options,
  };
}

/**
 * Fire-and-forget notifications backed by `react-hot-toast`.
 * Keeps `success`, `error`, and `info` ergonomics while exposing `loading`,
 * `dismiss`, `promise`, and custom `ToastOptions` (such as custom `icon`).
 */
export const toast = {
  success: (message: string, options?: ToastOptions) =>
    hotToast.success(message, withDefaults(message, 2600, options)),
  error: (message: string, durationOrOptions?: number | ToastOptions) => {
    const options = typeof durationOrOptions === 'number' ? { duration: durationOrOptions } : durationOrOptions;
    return hotToast.error(message, withDefaults(message, 4000, options));
  },
  info: (message: string, options?: ToastOptions) =>
    hotToast(message, {
      icon: <Info size={16} strokeWidth={1.8} className={styles.infoIcon} />,
      ...withDefaults(message, 2600, options),
    }),
  loading: (message: string, options?: ToastOptions) =>
    hotToast.loading(message, options),
  promise: hotToast.promise,
  dismiss: hotToast.dismiss,
};

export function Toaster() {
  return (
    <HotToaster
      position="top-center"
      gutter={8}
      containerStyle={{ top: 18, zIndex: 200 }}
      toastOptions={{
        className: styles.toast,
        success: {
          iconTheme: {
            primary: '#3fa96b',
            secondary: '#ffffff',
          },
        },
        error: {
          iconTheme: {
            primary: 'var(--like)',
            secondary: '#ffffff',
          },
        },
      }}
    />
  );
}
