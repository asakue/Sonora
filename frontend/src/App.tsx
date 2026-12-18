import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AmbientBackdrop } from './components/layout/AmbientBackdrop';
import { BottomNavigation } from './components/layout/BottomNavigation';
import { RecentlyPlayedPanel } from './components/layout/RecentlyPlayedPanel';
import { Sidebar, type NavTab } from './components/layout/Sidebar';
import { Topbar } from './components/layout/Topbar';
import { HeroPlayer } from './components/player/HeroPlayer';
import { ListeningDetailsPanel } from './components/player/ListeningDetailsPanel';
import { QueuePanel } from './components/queue/QueuePanel';
import { AudioPlayerProvider, useAudioPlayer } from './context/AudioPlayerContext';
import { UserStoreProvider, useUserStore } from './context/UserStoreContext';
import { getInitialOrRestoredQueue } from './services/recommendation';
import { checkForAppUpdates, type UpdateInfo } from './services/updateChecker';
import type { Track } from './types/music';

const SearchDrawer = lazy(() =>
  import('./components/search/SearchDrawer').then((m) => ({ default: m.SearchDrawer }))
);
const MildWaveDrawer = lazy(() =>
  import('./components/wave/MildWaveDrawer').then((m) => ({ default: m.MildWaveDrawer }))
);
const MixerModal = lazy(() =>
  import('./components/mixer/MixerModal').then((m) => ({ default: m.MixerModal }))
);
const HistoryView = lazy(() =>
  import('./components/views/HistoryView').then((m) => ({ default: m.HistoryView }))
);
const LikedSongsView = lazy(() =>
  import('./components/views/LikedSongsView').then((m) => ({ default: m.LikedSongsView }))
);
const MobileLeftDrawer = lazy(() =>
  import('./components/layout/MobileLeftDrawer').then((m) => ({ default: m.MobileLeftDrawer }))
);
const MobileRightDrawer = lazy(() =>
  import('./components/layout/MobileRightDrawer').then((m) => ({ default: m.MobileRightDrawer }))
);
const UpdateNotificationModal = lazy(() =>
  import('./components/common/UpdateNotificationModal').then((m) => ({
    default: m.UpdateNotificationModal,
  }))
);

const MainApp: React.FC = React.memo(() => {
  const [currentTab, setCurrentTab] = useState<NavTab>('listen');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isWaveOpen, setIsWaveOpen] = useState(false);
  const [isLeftDrawerOpen, setIsLeftDrawerOpen] = useState(false);
  const [isRightDrawerOpen, setIsRightDrawerOpen] = useState(false);
  const [isBottomNavOpen, setIsBottomNavOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);

  const { currentTrack, setQueue, playTrack, isMixerOpen } = useAudioPlayer();
  const { addToHistory, likedTracks, historyTracks, statsByTrackId, recordListeningSession } = useUserStore();

  const activeTrackRef = useRef<Track | null>(null);
  const activeStartTimeRef = useRef<number>(0);
  const currentTrackRef = useRef<Track | null>(currentTrack);
  const initDataRef = useRef({ likedTracks, historyTracks, statsByTrackId, setQueue, playTrack });
  const touchStartXRef = useRef<number>(0);
  const touchStartYRef = useRef<number>(0);
  const touchIsInteractiveRef = useRef<boolean>(false);

  useEffect(() => {
    currentTrackRef.current = currentTrack;
  }, [currentTrack]);

  useEffect(() => {
    initDataRef.current = { likedTracks, historyTracks, statsByTrackId, setQueue, playTrack };
  }, [likedTracks, historyTracks, statsByTrackId, setQueue, playTrack]);

  const handleToggleSidebar = useCallback(() => setIsSidebarCollapsed((prev) => !prev), []);
  const handleSelectTab = useCallback((tab: NavTab) => {
    setIsLeftDrawerOpen(false);
    setIsRightDrawerOpen(false);
    setIsBottomNavOpen(false);
    setCurrentTab(tab);
  }, []);
  const handleOpenSearch = useCallback(() => setIsSearchOpen(true), []);
  const handleCloseSearch = useCallback(() => setIsSearchOpen(false), []);
  const handleOpenWave = useCallback(() => setIsWaveOpen(true), []);
  const handleCloseWave = useCallback(() => setIsWaveOpen(false), []);
  const handleCloseDrawers = useCallback(() => {
    setIsLeftDrawerOpen(false);
    setIsRightDrawerOpen(false);
  }, []);

  // Check for GitHub Release updates after startup settles
  useEffect(() => {
    const timer = window.setTimeout(() => {
      checkForAppUpdates().then((info) => {
        if (info) {
          setUpdateInfo(info);
        }
      });
    }, 3500);
    return () => window.clearTimeout(timer);
  }, []);

  // Record history and compute listening duration / weights on track transition
  useEffect(() => {
    const previousTrack = activeTrackRef.current;
    const previousStart = activeStartTimeRef.current;
    const track = currentTrackRef.current;

    if (previousTrack && previousStart > 0 && previousTrack.id !== track?.id) {
      const durationSec = Math.max(0, (Date.now() - previousStart) / 1000);
      recordListeningSession(previousTrack, durationSec);
    }

    if (track && previousTrack?.id !== track.id) {
      activeTrackRef.current = track;
      activeStartTimeRef.current = Date.now();
      addToHistory(track);
    } else if (!track) {
      activeTrackRef.current = null;
      activeStartTimeRef.current = 0;
    }
  }, [currentTrack?.id, addToHistory, recordListeningSession]);

  // Record in-flight listening session before app closes
  useEffect(() => {
    const handleBeforeUnload = () => {
      const previousTrack = activeTrackRef.current;
      const previousStart = activeStartTimeRef.current;
      if (previousTrack && previousStart > 0) {
        const durationSec = Math.max(0, (Date.now() - previousStart) / 1000);
        recordListeningSession(previousTrack, durationSec);
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [recordListeningSession]);

  // Smart initialization: restore saved session immediately or build personalized queue
  useEffect(() => {
    let isCancelled = false;
    const initPersonalizedQueue = async () => {
      try {
        const { likedTracks: likes, historyTracks: history, statsByTrackId: stats, setQueue: applyQueue, playTrack: startTrack } =
          initDataRef.current;
        const { queue: smartQueue, initialTrack } = await getInitialOrRestoredQueue(likes, history, stats);
        if (!isCancelled && smartQueue.length > 0) {
          applyQueue(smartQueue);
          if (!currentTrackRef.current && initialTrack) {
            startTrack(initialTrack, smartQueue);
          }
        }
      } catch (e) {
        console.warn('Initial personalized queue load failed:', e);
      }
    };
    initPersonalizedQueue();
    return () => {
      isCancelled = true;
    };
  }, []);

  // Global Ctrl+K / Cmd+K listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleTouchStart = (e: React.TouchEvent) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'BUTTON' ||
        target.closest('input') ||
        target.closest('button') ||
        target.closest('.no-swipe'))
    ) {
      touchIsInteractiveRef.current = true;
      return;
    }
    touchIsInteractiveRef.current = false;
    touchStartXRef.current = e.touches[0].clientX;
    touchStartYRef.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchIsInteractiveRef.current) return;
    const deltaX = e.changedTouches[0].clientX - touchStartXRef.current;
    const deltaY = e.changedTouches[0].clientY - touchStartYRef.current;

    if (Math.abs(deltaX) > 38 && Math.abs(deltaX) > Math.abs(deltaY) * 1.1) {
      if (deltaX > 0) {
        setIsLeftDrawerOpen(true);
        setIsRightDrawerOpen(false);
        setIsBottomNavOpen(false);
      } else {
        setIsRightDrawerOpen(true);
        setIsLeftDrawerOpen(false);
        setIsBottomNavOpen(false);
      }
      return;
    }

    if (Math.abs(deltaY) > 35 && Math.abs(deltaY) > Math.abs(deltaX) * 1.2) {
      if (deltaY < 0) {
        setIsBottomNavOpen(true);
      } else {
        setIsBottomNavOpen(false);
      }
    }
  };

  return (
    <div className="relative h-screen h-[100dvh] max-h-screen w-full max-w-full overflow-hidden bg-[#0a0b0e] text-[#ededf0] selection:bg-indigo-500/30 selection:text-white flex flex-col">
      <AmbientBackdrop />

      <div
        className="relative z-10 flex-1 h-full max-h-full max-w-[1700px] w-full mx-auto p-0 md:p-4 pb-0 md:pb-4 flex md:gap-4 min-h-0 overflow-hidden"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <Sidebar
          currentTab={currentTab}
          onSelectTab={handleSelectTab}
          isCollapsed={isSidebarCollapsed}
          onToggleCollapse={handleToggleSidebar}
          onOpenSearch={handleOpenSearch}
          onOpenWave={handleOpenWave}
        />

        <main className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden w-full">
          <div className="hidden md:block">
            <Topbar
              currentTab={currentTab}
              onOpenSearch={handleOpenSearch}
              onOpenWave={handleOpenWave}
            />
          </div>

          {currentTab === 'listen' && (
            <>
              <div
                key="listen-desktop"
                className="hidden md:grid flex-1 min-h-0 h-full grid-cols-1 xl:grid-cols-12 gap-4 animate-view-enter overflow-hidden"
              >
                <div className="xl:col-span-8 flex flex-col gap-4 min-h-0 h-full overflow-hidden">
                  <HeroPlayer />
                  <RecentlyPlayedPanel />
                </div>

                <div className="xl:col-span-4 flex flex-col gap-4 min-h-0 h-full overflow-hidden">
                  <ListeningDetailsPanel />
                  <QueuePanel />
                </div>
              </div>

              <div
                key="listen-mobile"
                className="flex md:hidden flex-1 min-h-0 h-full flex-col animate-view-enter overflow-hidden w-full"
              >
                <HeroPlayer isBottomNavOpen={isBottomNavOpen} />
              </div>
            </>
          )}

          {currentTab === 'liked' && (
            <div
              key="liked"
              className="flex-1 min-h-0 h-full flex flex-col animate-view-enter overflow-hidden p-3 md:p-0 pb-[calc(4.5rem+env(safe-area-inset-bottom,0px))] md:pb-0"
            >
              <Suspense fallback={null}>
                <LikedSongsView />
              </Suspense>
            </div>
          )}

          {currentTab === 'history' && (
            <div
              key="history"
              className="flex-1 min-h-0 h-full flex flex-col animate-view-enter overflow-hidden p-3 md:p-0 pb-[calc(4.5rem+env(safe-area-inset-bottom,0px))] md:pb-0"
            >
              <Suspense fallback={null}>
                <HistoryView />
              </Suspense>
            </div>
          )}
        </main>
      </div>

      <BottomNavigation
        currentTab={currentTab}
        onSelectTab={handleSelectTab}
        onOpenSearch={handleOpenSearch}
        onOpenWave={handleOpenWave}
        onCloseDrawers={handleCloseDrawers}
        isLeftDrawerOpen={isLeftDrawerOpen}
        isRightDrawerOpen={isRightDrawerOpen}
        isOpen={isBottomNavOpen}
        onClose={() => setIsBottomNavOpen(false)}
      />

      {/* Mount mobile drawers only when opened so desktop never runs a duplicate Visualizer RAF loop */}
      <Suspense fallback={null}>
        {isLeftDrawerOpen && (
          <MobileLeftDrawer isOpen={isLeftDrawerOpen} onClose={() => setIsLeftDrawerOpen(false)} />
        )}
        {isRightDrawerOpen && (
          <MobileRightDrawer isOpen={isRightDrawerOpen} onClose={() => setIsRightDrawerOpen(false)} />
        )}
        {isSearchOpen && <SearchDrawer isOpen={isSearchOpen} onClose={handleCloseSearch} />}
        {isWaveOpen && <MildWaveDrawer isOpen={isWaveOpen} onClose={handleCloseWave} />}
        {isMixerOpen && <MixerModal />}
        {updateInfo && (
          <UpdateNotificationModal updateInfo={updateInfo} onClose={() => setUpdateInfo(null)} />
        )}
      </Suspense>
    </div>
  );
});

export default function App() {
  return (
    <UserStoreProvider>
      <AudioPlayerProvider>
        <MainApp />
      </AudioPlayerProvider>
    </UserStoreProvider>
  );
}
