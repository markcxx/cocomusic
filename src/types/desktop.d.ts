/**
 * Renderer-side view of the preload bridge (electron/preload/index.ts).
 * Optional on Window: absent when the UI is opened in a plain browser (`npm run dev:web`).
 */
interface CocoDesktopBridge {
  storage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  };
  platform: NodeJS.Platform;
  /** OS backdrop material behind the transparent window. */
  material: 'acrylic' | 'vibrancy' | 'transparent' | 'none';
  window: {
    minimize(): void;
    toggleMaximize(): void;
    close(): void;
    isMaximized(): Promise<boolean>;
    /** Maximized/restored. Returns an unsubscribe function. */
    onMaximizeChange(listener: (maximized: boolean) => void): () => void;
    /** Morph into the floating mini player bar, or restore the full window. */
    toggleMini(): void;
    /** Drive mini-player edge docking ('peek' | 'collapse' | 'dock-nearest' | 'undock' | 'enable' | 'disable'). */
    miniDock(command: 'peek' | 'collapse' | 'dock-nearest' | 'undock' | 'enable' | 'disable'): void;
    /** Mini edge-docking state changed. */
    onMiniDockChange(listener: (state: { side: 'left' | 'right' | null; expanded: boolean }) => void): () => void;
    /** Mini mode entered/left (main process decides). Returns an unsubscribe function. */
    onMiniChange(listener: (mini: boolean) => void): () => void;
  };
  files: {
    /** System folder picker; null when cancelled. */
    pickFolder(): Promise<string | null>;
    /** System file picker filtered to audio; empty when cancelled. */
    pickAudioFiles(): Promise<string[]>;
    /** Show a file in Finder / Explorer (only locations the user picked or downloads). */
    reveal(file: string): void;
    /** Absolute path of a File from drag & drop; null when unavailable. */
    pathForFile(file: File): string | null;
    /** Audio files opened with the app. Subscribing marks the renderer ready. */
    onOpen(listener: (files: string[]) => void): () => void;
  };
  app: {
    getSettings(): Promise<CocoAppSettingsResult>;
    setSettings(patch: Partial<CocoAppSettings>): Promise<CocoAppSettingsResult>;
    /** OS material behind the main window (unsupported values fall back per platform). */
    setScenicRegions(railFraction: number, footerFraction: number, strength: number): void;
    setMaterial(effect: 'acrylic' | 'mica' | 'vibrancy' | 'transparent' | 'none'): void;
    /** Light/dark for native chrome and the OS material tint. */
    setColorScheme(mode: 'system' | 'light' | 'dark'): void;
    openDataFolder(): void;
    /** Restart the app (applies window transparency). */
    relaunch(): void;
    /** Global media shortcut fired (only while enabled in settings). */
    onShortcut(listener: (action: 'toggle' | 'next' | 'previous' | 'volume-up' | 'volume-down' | 'lyrics' | string) => void): () => void;
  };
  system: {
    /** Player state for the Dock / tray / taskbar menus (electron/main/system-menu.ts PlayerState). */
    setPlayerState(state: CocoSystemPlayerState): void;
    /** Action picked in a Dock / tray / taskbar / app menu. */
    onAction(listener: (action: string) => void): () => void;
  };
  tray: {
    /** Tray panel / menu-bar lyrics windows only: player state (TrayPanelState). */
    onState(listener: (state: CocoTrayState) => void): () => void;
    action(action: string): void;
    resize(height: number): void;
  };
  /** Updates from GitHub Releases (electron/main/updater.ts). */
  updates: {
    getState(): Promise<CocoUpdateState>;
    onState(listener: (state: CocoUpdateState) => void): () => void;
    /** Check now; resolves when the check is done. */
    check(): Promise<CocoUpdateState>;
    download(): void;
    cancel(): void;
    /** Run the verified installer ('restart' quits the app). */
    install(): void;
    skip(version: string): void;
    dismiss(what: 'notify' | 'whatsNew'): void;
    setSettings(patch: Partial<CocoUpdateSettings>): Promise<CocoUpdateState>;
    changelog(): Promise<{ releases: CocoReleaseNote[]; error: string }>;
  };
  lyrics: {
    setDesktop(visible: boolean | 'toggle'): void;
    setLocked(locked: boolean): void;
    onDesktopChange(listener: (visible: boolean) => void): () => void;
    onLockChange(listener: (locked: boolean) => void): () => void;
    /** Desktop lyrics window only: accept mouse input while locked (pointer over a control). */
    setInteractive(interactive: boolean): void;
    /** Desktop lyrics window only: move the window with the cursor until 'end'. */
    drag(phase: 'start' | 'end'): void;
  };
}

interface CocoTrayState extends CocoSystemPlayerState {
  /** Present with the fresh state sent when the tray panel opens. */
  opened?: number;
  desktopLyrics: boolean;
  desktopLyricsLocked: boolean;
  mini: boolean;
  /** Menu bar is dark (macOS menu-bar lyrics text colour). */
  menuBarDark: boolean;
  platform: string;
  /** Menu-bar strip is hovered: show the four buttons. */
  hover?: boolean;
  /** Windows taskbar appearance, independent of the main window's theme. */
  taskbarDark?: boolean;
  /** DIP shift that centers text/cover on the visible taskbar strip when the native window is taller. */
  taskbarContentOffsetY?: number;
}

interface CocoSystemPlayerState {
  hasTrack: boolean;
  title: string;
  artist: string;
  playing: boolean;
  /** null when the song cannot be liked right now. */
  liked: boolean | null;
  mode: 'loop' | 'shuffle' | 'one' | 'order';
  lyric: string;
  lyricTranslation?: string;
  progress: number;
  lyricColor: string;
  volume: number;
  cover: string;
  coverAccent?: string;
  nickname: string;
  showTray: boolean;
  trayLyrics: boolean;
  menuBarText: 'white' | 'black' | 'auto';
  taskbarLyrics: boolean;
  taskbarWidth: number;
  taskbarPosition: 'auto' | 'left' | 'right';
}

interface CocoAppSettings {
  openAtLogin: boolean;
  closeBehavior: 'quit' | 'minimize';
  globalShortcuts: boolean;
  /** Create the main window see-through at the next launch (设置 › 外观 › 透明). */
  transparentWindow: boolean;
}

interface CocoAppSettingsResult {
  settings: CocoAppSettings;
  info: { version: string; electron: string; chrome: string; node: string; platform: string; arch: string; dataDir: string; packaged: boolean; loginItemSupported: boolean; transparentWindow: boolean };
  shortcuts: Array<{ accelerator: string; action: string; label: string; conflict: boolean }>;
}

interface CocoUpdateSettings {
  autoCheck: boolean;
  /** 'beta' also offers pre-releases (-rc / -beta tags). */
  channel: 'stable' | 'beta';
}

interface CocoReleaseNote {
  version: string;
  name: string;
  publishedAt: string;
  url: string;
  prerelease: boolean;
  /** Markdown release notes. */
  notes: string;
}

/** Mirror of UpdateState in electron/main/updater.ts. */
interface CocoUpdateState {
  status: 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error';
  current: string;
  settings: CocoUpdateSettings;
  lastCheck: number | null;
  update: (CocoReleaseNote & { size: number; file: string; changes: CocoReleaseNote[] }) | null;
  progress: { received: number; total: number; speed: number } | null;
  install: 'restart' | 'open';
  error: string;
  skipped: string;
  notify: string;
  whatsNew: string;
}

interface Window {
  coco?: CocoDesktopBridge;
}
