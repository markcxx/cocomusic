import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { app, BrowserWindow, Menu, powerMonitor, screen } from 'electron';
import { IPC } from '../shared/ipc';
import type { MenuAction, PlayerState } from './system-menu';
import {
  isTaskbarRect, parseTaskbarProbe, planTaskbarPlacement, resolveTaskbarSlot, retainTaskbarProbe,
  type TaskbarDisplayMapping, type TaskbarProbe, type TaskbarRect,
} from './taskbar-lyrics-layout';

/** A small taskbar surface. Geometry is queried outside Electron's UI thread. */
export function setupTaskbarLyrics(main: BrowserWindow, origin: string, preload: string, action: (value: MenuAction) => void) {
  if (process.platform !== 'win32') return undefined;
  const displayMapping = (rect: TaskbarRect) => {
    const display = screen.getDisplayMatching(screen.screenToDipRect(null, rect));
    const physical = screen.dipToScreenRect(null, display.bounds);
    const mapping: TaskbarDisplayMapping = {
      scale: display.scaleFactor,
      dipOriginX: display.bounds.x, dipOriginY: display.bounds.y,
      physicalOriginX: physical.x, physicalOriginY: physical.y,
    };
    return { display, physical, mapping };
  };
  const warnedDisplays = new Set<number>();
  /** Electron's display scale is authoritative; the helper value is only a cross-check. */
  const normalizeProbe = (raw: unknown): unknown => {
    if (!raw || typeof raw !== 'object') return raw;
    const packet = raw as Record<string, unknown>;
    if (!isTaskbarRect(packet.bar)) return raw;
    const { display, mapping } = displayMapping(packet.bar);
    if (typeof packet.scale === 'number' && Number.isFinite(packet.scale) &&
        Math.abs(packet.scale - mapping.scale) > 0.02 && !warnedDisplays.has(display.id)) {
      warnedDisplays.add(display.id);
      console.warn(`[taskbar-lyrics] Probe DPI ${packet.scale} differs from display scale ${mapping.scale}; using Electron's scale.`);
    }
    return { ...packet, scale: mapping.scale };
  };
  const rectsEqual = (a: TaskbarRect, b: TaskbarRect) =>
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
  const taskbarEdge = (bar: TaskbarRect, monitor: TaskbarRect): 'top' | 'bottom' | null => {
    if (Math.abs(bar.y - monitor.y) <= 1) return 'top';
    if (Math.abs(bar.y + bar.height - monitor.y - monitor.height) <= 1) return 'bottom';
    return null;
  };
  let window: BrowserWindow | undefined;
  let worker: ChildProcess | undefined;
  let probe: TaskbarProbe | null = null;
  let state: PlayerState | undefined;
  let ready = false;
  let screenLocked = false;
  let quitting = false;
  let retry: NodeJS.Timeout | undefined;
  let watchdog: NodeJS.Timeout | undefined;
  let lastPacket = 0;
  let lastValidAt = 0;
  let lastForeground = '';
  let lastRaisedAt = 0;
  let menuOpen = false;
  let contentOffsetY = 0;
  let layoutKey = '';
  let appliedBounds: TaskbarRect | null = null;
  const alive = () => Boolean(window && !window.isDestroyed());
  const send = () => {
    if (alive() && state) {
      window!.webContents.send(IPC.trayState, {
        ...state, taskbarDark: probe?.dark ?? false, taskbarContentOffsetY: contentOffsetY, platform: 'win32',
      });
    }
  };
  const hideWindow = () => {
    contentOffsetY = 0;
    layoutKey = '';
    appliedBounds = null;
    send();
    if (alive() && window!.isVisible()) window!.hide();
  };
  const present = () => {
    if (!alive()) return;
    const slot = state?.taskbarLyrics && state.hasTrack && !main.isDestroyed() && !main.isFullScreen()
      ? resolveTaskbarSlot(probe, state.taskbarWidth, state.taskbarPosition) : null;
    if (!slot || !ready || !probe || !state) { hideWindow(); return; }

    const { display, physical: monitor, mapping } = displayMapping(probe.bar);
    const edge = taskbarEdge(probe.bar, monitor);
    const key = JSON.stringify([
      display.id, mapping.scale, mapping.dipOriginX, mapping.dipOriginY, mapping.physicalOriginX, mapping.physicalOriginY,
      probe.bar.x, probe.bar.y, probe.bar.width, probe.bar.height,
      slot.x, slot.y, slot.width, slot.height, state.taskbarWidth, edge,
    ]);
    const actual = window!.getBounds();
    if (key !== layoutKey || !appliedBounds || !rectsEqual(actual, appliedBounds)) {
      // Replan after Windows moves or resizes the native window behind our back.
      const placement = planTaskbarPlacement(slot, mapping, state.taskbarWidth, bounds => {
        window!.setBounds(bounds, false);
        const dip = window!.getBounds();
        return { dip, physical: screen.dipToScreenRect(window!, dip) };
      }, edge);
      if (!placement) { hideWindow(); return; }
      contentOffsetY = placement.contentOffsetY;
      appliedBounds = placement.applied;
      layoutKey = key;
    }
    send();
    const foreground = probe.foreground ?? '';
    const needsRaise = !window!.isVisible() || foreground !== lastForeground || Date.now() - lastRaisedAt > 2000;
    if (!window!.isVisible()) window!.showInactive();
    if (needsRaise && !menuOpen) {
      // Windows can place Explorer above an already-visible topmost window
      // after app activation. Restore z-order without activating the lyric.
      window!.setAlwaysOnTop(true, 'pop-up-menu');
      window!.moveTop();
      lastRaisedAt = Date.now(); lastForeground = foreground;
    }
  };
  const stopWorker = () => {
    clearTimeout(retry); retry = undefined;
    clearInterval(watchdog); watchdog = undefined;
    const previous = worker; worker = undefined;
    previous?.kill();
    probe = null;
  };
  const startWorker = () => {
    if (worker || retry || quitting || screenLocked || !state?.taskbarLyrics) return;
    const script = app.isPackaged ? path.join(process.resourcesPath, 'windows', 'taskbar-layout.ps1') : path.join(app.getAppPath(), 'build', 'windows', 'taskbar-layout.ps1');
    const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    worker = child;
    lastPacket = Date.now();
    let buffer = '';
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      if (worker !== child) return;
      buffer += chunk;
      if (buffer.length > 512_000) { buffer = ''; probe = null; present(); return; }
      const lines = buffer.split('\n'); buffer = lines.pop() ?? '';
      for (const line of lines) {
        let raw: unknown;
        try { raw = JSON.parse(line.trim()); } catch { continue; }
        const normalized = normalizeProbe(raw);
        const now = Date.now();
        const parsed = parseTaskbarProbe(normalized);
        probe = parsed ?? retainTaskbarProbe(probe, normalized, lastValidAt, now);
        if (parsed) lastValidAt = now;
        lastPacket = now;
      }
      present();
    });
    const ended = () => {
      if (worker !== child) return;
      worker = undefined; probe = null;
      clearInterval(watchdog); watchdog = undefined;
      present();
      if (!quitting && state?.taskbarLyrics) retry = setTimeout(() => { retry = undefined; startWorker(); }, 1500);
    };
    child.on('error', ended);
    child.on('exit', ended);
    watchdog = setInterval(() => {
      if (Date.now() - lastPacket > 6000) { probe = null; present(); child.kill(); }
    }, 1000);
  };
  const destroyWindow = () => {
    ready = false;
    const previous = window; window = undefined;
    if (previous && !previous.isDestroyed()) previous.destroy();
  };
  const ensureWindow = () => {
    if (alive() || quitting) return;
    const candidate = new BrowserWindow({
      title: 'CoCo Music 任务栏歌词', width: 340, height: 40,
      frame: false, thickFrame: false, transparent: true, backgroundColor: '#00000000',
      show: false, skipTaskbar: true, resizable: false, movable: false, hasShadow: false,
      minimizable: false, maximizable: false, fullscreenable: false,
      // showInactive avoids stealing focus on display. Allow activation on an actual
      // click so Windows delivers the first mouse press to the lyric buttons.
      focusable: true,
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    window = candidate;
    candidate.setAlwaysOnTop(true, 'pop-up-menu');
    candidate.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    candidate.webContents.on('will-navigate', event => event.preventDefault());
    candidate.webContents.on('context-menu', () => {
      menuOpen = true;
      Menu.buildFromTemplate([
        { label: '打开 CoCo Music', click: () => action('show') },
        { label: '设置…', click: () => action('settings') },
        { type: 'separator' },
        { label: '关闭任务栏歌词', click: () => { if (!main.isDestroyed()) main.webContents.send(IPC.systemAction, 'taskbar-off'); } },
      ]).popup({ window: candidate, callback: () => { menuOpen = false; } });
    });
    candidate.once('ready-to-show', () => { if (window === candidate) { ready = true; send(); present(); } });
    candidate.on('closed', () => { if (window === candidate) { window = undefined; ready = false; } });
    void candidate.loadURL(`${origin}/tray/taskbar`).catch(error => {
      if (window !== candidate) return;
      console.warn('[taskbar-lyrics] Page failed to load:', error.message);
      destroyWindow();
    });
  };
  const fullscreenChanged = () => present();
  const screenDidLock = () => {
    screenLocked = true;
    stopWorker();
    present();
  };
  const screenDidUnlock = () => {
    screenLocked = false;
    startWorker();
  };
  powerMonitor.on('lock-screen', screenDidLock);
  powerMonitor.on('unlock-screen', screenDidUnlock);
  main.on('enter-full-screen', fullscreenChanged);
  main.on('leave-full-screen', fullscreenChanged);
  const dispose = () => {
    quitting = true;
    stopWorker(); destroyWindow();
    powerMonitor.off('lock-screen', screenDidLock);
    powerMonitor.off('unlock-screen', screenDidUnlock);
    main.off('enter-full-screen', fullscreenChanged);
    main.off('leave-full-screen', fullscreenChanged);
    app.off('before-quit', dispose);
  };
  app.on('before-quit', dispose);
  return {
    update(next: PlayerState) {
      state = next;
      if (!next.taskbarLyrics) { stopWorker(); destroyWindow(); return; }
      ensureWindow(); startWorker(); send(); present();
    },
    isWindow: (value: BrowserWindow | null) => Boolean(value && alive() && window!.id === value.id),
    send,
    dispose,
  };
}
