'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { AccountProvider } from '@/components/account/account-store';
import { LoginDialog } from '@/components/account/LoginDialog';
import { ConceptAutoCheckIn } from '@/components/account/ConceptAutoCheckIn';
import { ApplyAppearance, useFluentStyle } from '@/components/settings/ApplyAppearance';
import { WindowEffectRestartDialog } from '@/components/settings/WindowEffectRestartDialog';
import { MiniPlayer } from '@/components/mini/MiniPlayer';
import { useSettings } from '@/lib/settings';
import { useMiniMode } from '@/components/mini/use-mini-mode';
import { LyricsDrawer } from '@/components/player/LyricsDrawer';
import { PlayerBar } from '@/components/player/PlayerBar';
import { PlayerProvider } from '@/components/player/player-store';
import { QueuePanel } from '@/components/player/QueuePanel';
import { LocalDropOverlay } from '@/components/library/LocalDropOverlay';
import { UpdateDialog } from '@/components/updates/UpdateDialog';
import { DownloadDialog } from '@/components/downloads/DownloadDialog';
import { ScrollArea } from '@/components/scroll';
import { Toaster, TooltipLayer } from '@/components/ui';
import { LegacyDataNotice } from './LegacyDataNotice';
import { NavigationProvider, useNavigation } from './navigation';
import { FluentNavigation } from './FluentNavigation';
import { Sidebar } from './Sidebar';
import { SystemBridge } from './SystemBridge';
import { setSidebarCollapsed, useSidebarCollapsed } from './sidebar-state';
import { TopBar } from './TopBar';
import styles from './AppShell.module.css';

function useWindowMaterial() {
  useEffect(() => {
    // data-material (OS acrylic/vibrancy) is owned by ApplyAppearance, which follows settings.
    // macOS keeps native traffic lights in the top-left; layout reserves room for them.
    document.documentElement.dataset.platform = window.coco?.platform ?? 'web';
  }, []);
}

function ContentSheet({ children }: { children: ReactNode }) {
  const { rememberScroll } = useNavigation();
  return (
    <main className={`glass ${styles.sheet}`}>
      <ScrollArea id="content-sheet" className={styles.scroll} onScrollTop={rememberScroll}>{children}</ScrollArea>
      <div id="content-sheet-overlay" className={styles.contentActions} />
    </main>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  useWindowMaterial();
  const collapsed = useSidebarCollapsed();
  const fluent = useFluentStyle();
  const mini = useMiniMode();
  const { windowEffect } = useSettings();
  const rail = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bridge = window.coco;
    const sidebar = rail.current, bar = footer.current;
    const shell = bar?.parentElement;
    if (mini || windowEffect !== 'scenic' || bridge?.material !== 'transparent' || bridge.platform !== 'darwin' || !sidebar || !bar || !shell) return;
    const update = () => {
      const bounds = shell.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      bridge.app.setScenicRegions(sidebar.getBoundingClientRect().width / bounds.width,
        bar.getBoundingClientRect().height / bounds.height, 1);
    };
    const observer = new ResizeObserver(update);
    for (const element of [shell, sidebar, bar]) observer.observe(element);
    update();
    return () => { observer.disconnect(); bridge.app.setScenicRegions(0, 0, 0); };
  }, [mini, windowEffect]);
  // Lets global CSS drop the window backdrop so the capsule's corners are see-through.
  useEffect(() => { document.documentElement.dataset.mini = mini ? 'true' : 'false'; }, [mini]);
  return (
    // reducedMotion="user" disables transform/layout animations when the OS asks for it.
    <ApplyAppearance>
      <NavigationProvider>
        <AccountProvider>
          <ConceptAutoCheckIn />
          <PlayerProvider>
            <div className="backdrop" aria-hidden />
            {/* The full UI stays mounted under the mini bar: playback and state carry over. */}
            <div className={`${styles.shell} ${collapsed ? styles.collapsed : ''}`} inert={mini} aria-hidden={mini || undefined} style={mini ? { visibility: 'hidden' } : undefined}>
              {/* The window's top edge (padding above the toolbar) drags the window too. */}
              <div className={styles.dragStrip} aria-hidden />
              {fluent ? <FluentNavigation /> : (
                <div className={styles.sidebar} ref={rail}>
                  <Sidebar collapsed={collapsed} onToggle={() => setSidebarCollapsed(!collapsed)} />
                </div>
              )}
              <div className={styles.main}>
                <div className={styles.topBar}>
                  <TopBar />
                </div>
                <ContentSheet>{children}</ContentSheet>
              </div>
              <div className={styles.player} ref={footer}>
                <PlayerBar />
              </div>
            </div>
            {mini ? <MiniPlayer /> : <LyricsDrawer />}
            {!mini && <QueuePanel />}
            {!mini && <LocalDropOverlay />}
            <SystemBridge />
            <LegacyDataNotice />
            <WindowEffectRestartDialog />
            <LoginDialog />
            <DownloadDialog />
            {!mini && <UpdateDialog />}
            <Toaster />
            <TooltipLayer />
          </PlayerProvider>
        </AccountProvider>
      </NavigationProvider>
    </ApplyAppearance>
  );
}
