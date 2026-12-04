import type { EventEmitter } from 'node:events';

const retryDelays = [250, 1000, 3000];

/** Explorer and the player can lose sync even when the song and window never change. */
export function taskbarButtons(power: EventEmitter, apply: () => boolean, restoreNative?: () => void) {
  let timer: NodeJS.Timeout | undefined;
  let failures = 0;

  function update() {
    if (apply()) {
      clearTimeout(timer);
      timer = undefined;
      failures = 0;
      return;
    }
    if (timer || failures >= retryDelays.length) return;
    // Electron 45 remembers the toolbar as added even if Explorer dropped it.
    // Its TaskbarCreated handler re-adds the buttons saved by the failed update.
    restoreNative?.();
    timer = setTimeout(() => {
      timer = undefined;
      update();
    }, retryDelays[failures++]);
  }

  function onReady() {
    clearTimeout(timer);
    failures = 0;
    // Leave the native message handler before calling back into the taskbar.
    timer = setTimeout(() => {
      timer = undefined;
      update();
    }, 100);
  }

  power.on('resume', onReady);
  power.on('unlock-screen', onReady);
  return {
    update, onReady,
    dispose() {
      clearTimeout(timer);
      power.off('resume', onReady);
      power.off('unlock-screen', onReady);
    },
  };
}
