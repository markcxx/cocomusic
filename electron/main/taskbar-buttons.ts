import type { EventEmitter } from 'node:events';

const retryDelays = [250, 1000, 3000];
const reattachDelays = [200, 1500, 4000];
const verifyDelay = 80;

const PBT_APMRESUMESUSPEND = 0x0007;
const PBT_APMRESUMEAUTOMATIC = 0x0012;
const PBT_POWERSETTINGCHANGE = 0x8013;

/** Encode a canonical Win32 GUID (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx) in mixed-endian order. */
export function guidToBuffer(guid: string) {
  const parts = guid.split('-');
  if (parts.length !== 5) throw new Error(`Invalid GUID: ${guid}`);
  const buffer = Buffer.alloc(16);
  buffer.writeUInt32LE(Number.parseInt(parts[0], 16), 0);
  buffer.writeUInt16LE(Number.parseInt(parts[1], 16), 4);
  buffer.writeUInt16LE(Number.parseInt(parts[2], 16), 6);
  Buffer.from(parts[3] + parts[4], 'hex').copy(buffer, 8);
  return buffer;
}

/** Whether a WM_POWERBROADCAST wParam signals a display power transition or system wake. */
export function isTaskbarPowerEvent(wParam: Buffer) {
  if (wParam.length < 4) return false;
  const event = wParam.readUInt32LE(0);
  return event === PBT_POWERSETTINGCHANGE || event === PBT_APMRESUMEAUTOMATIC || event === PBT_APMRESUMESUSPEND;
}

export interface TaskbarButtonsOptions {
  power: EventEmitter;
  screen?: EventEmitter;
  isVisible?: () => boolean;
  apply: () => boolean;
  restoreNative?: () => void;
}

/** Explorer and the player can lose sync across cold boot, display off/on, unlock, or re-show. */
export function taskbarButtons({ power, screen, isVisible, apply, restoreNative }: TaskbarButtonsOptions) {
  let retryTimer: NodeJS.Timeout | undefined;
  let verifyTimer: NodeJS.Timeout | undefined;
  let reattachTimers: NodeJS.Timeout[] = [];
  let failures = 0;
  let disposed = false;

  const visible = () => !disposed && (isVisible ? isVisible() : true);

  function clearRetry() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    failures = 0;
  }

  function clearVerify() {
    clearTimeout(verifyTimer);
    verifyTimer = undefined;
  }

  function clearReattach() {
    for (const timer of reattachTimers) clearTimeout(timer);
    reattachTimers = [];
  }

  function scheduleRetry() {
    if (retryTimer || failures >= retryDelays.length) return;
    // Electron 45 remembers the toolbar as added even if Explorer dropped it.
    // Its TaskbarCreated handler re-adds the buttons saved by the failed update.
    restoreNative?.();
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      update();
    }, retryDelays[failures++]);
  }

  function update() {
    if (!visible()) return;
    if (apply()) {
      clearRetry();
      return;
    }
    scheduleRetry();
  }

  function forceRestore() {
    if (!visible()) return;
    clearRetry();
    clearVerify();
    // Save the latest buttons inside Electron first so RestoreThumbarButtons re-adds current state.
    const ok = apply();
    if (!restoreNative) {
      if (!ok) scheduleRetry();
      return;
    }
    // ThumbBarUpdateButtons can silently return S_OK (true) even when Explorer dropped the
    // toolbar or missed an early add, so always force Electron's TaskbarCreated re-add here.
    restoreNative();
    verifyTimer = setTimeout(() => {
      verifyTimer = undefined;
      update();
    }, verifyDelay);
  }

  function reattach() {
    if (disposed) return;
    clearRetry();
    clearVerify();
    clearReattach();
    // Leave native message handlers before calling back into the taskbar, and re-verify
    // across Windows 11's slower XAML taskbar rebuild window (cold boot / display wake / unlock).
    for (const delay of reattachDelays) {
      const timer = setTimeout(() => {
        reattachTimers = reattachTimers.filter(item => item !== timer);
        forceRestore();
      }, delay);
      reattachTimers.push(timer);
    }
  }

  power.on('resume', reattach);
  power.on('unlock-screen', reattach);
  screen?.on('display-added', reattach);
  screen?.on('display-removed', reattach);
  screen?.on('display-metrics-changed', reattach);

  return {
    update,
    reattach,
    onReady: reattach,
    dispose() {
      if (disposed) return;
      disposed = true;
      clearRetry();
      clearVerify();
      clearReattach();
      power.off('resume', reattach);
      power.off('unlock-screen', reattach);
      screen?.off('display-added', reattach);
      screen?.off('display-removed', reattach);
      screen?.off('display-metrics-changed', reattach);
    },
  };
}
