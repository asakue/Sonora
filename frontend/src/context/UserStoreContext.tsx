import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { MildWaveStyle, Track } from '../types/music';
import type { TrackListeningStats, UserPreferenceProfile } from '../types/userProfile';
import { recordListeningEvent, deriveAggregatedPreferences } from '../services/preferenceEngine';

interface UserStoreContextType {
  likedTracks: Track[];
  historyTracks: Track[];
  statsByTrackId: Record<number, TrackListeningStats>;
  isLiked: (trackId: number) => boolean;
  toggleLike: (track: Track) => void;
  addToHistory: (track: Track) => void;
  clearHistory: () => void;
  recordListeningSession: (track: Track, listenedSeconds: number) => void;
  mildWaveStyle: MildWaveStyle;
  setMildWaveStyle: (style: MildWaveStyle) => void;
}

const UserStoreContext = createContext<UserStoreContextType | null>(null);

const STORAGE_KEY = 'sonora_user_storage_v1';
const SAVE_DEBOUNCE_MS = 500;

function readJson<T>(key: string, fallback: T): T {
  try {
    const saved = localStorage.getItem(key);
    return saved ? (JSON.parse(saved) as T) : fallback;
  } catch {
    return fallback;
  }
}

export const UserStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [likedTracks, setLikedTracks] = useState<Track[]>(() =>
    readJson<Track[]>(`${STORAGE_KEY}_likes`, [])
  );

  const [historyTracks, setHistoryTracks] = useState<Track[]>(() =>
    readJson<Track[]>(`${STORAGE_KEY}_history`, [])
  );

  const [statsByTrackId, setStatsByTrackId] = useState<Record<number, TrackListeningStats>>(() =>
    readJson<Record<number, TrackListeningStats>>(`${STORAGE_KEY}_stats`, {})
  );

  const [mildWaveStyle, setMildWaveStyle] = useState<MildWaveStyle>(() => {
    try {
      return (localStorage.getItem(`${STORAGE_KEY}_style`) as MildWaveStyle) || 'aura';
    } catch {
      return 'aura';
    }
  });

  const hasHydratedRef = useRef(false);
  const userMutatedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);

  const likedIds = useMemo(() => new Set(likedTracks.map((t) => t.id)), [likedTracks]);
  const likedIdsRef = useRef(likedIds);
  const latestStateRef = useRef({ likedTracks, historyTracks, statsByTrackId, mildWaveStyle });

  useEffect(() => {
    likedIdsRef.current = likedIds;
  }, [likedIds]);

  useEffect(() => {
    latestStateRef.current = { likedTracks, historyTracks, statsByTrackId, mildWaveStyle };
  }, [likedTracks, historyTracks, statsByTrackId, mildWaveStyle]);

  const flushPersist = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const { likedTracks: likes, historyTracks: history, statsByTrackId: stats, mildWaveStyle: style } =
      latestStateRef.current;

    try {
      localStorage.setItem(`${STORAGE_KEY}_likes`, JSON.stringify(likes));
      localStorage.setItem(`${STORAGE_KEY}_history`, JSON.stringify(history));
      localStorage.setItem(`${STORAGE_KEY}_stats`, JSON.stringify(stats));
      localStorage.setItem(`${STORAGE_KEY}_style`, style);
    } catch (e) {
      console.warn('Failed to save to localStorage:', e);
    }

    if (window.electronAPI?.saveUserProfile) {
      const { topArtists, topGenres } = deriveAggregatedPreferences(stats);
      const profileData: UserPreferenceProfile = {
        version: 1,
        lastUpdated: Date.now(),
        statsByTrackId: stats,
        topArtists,
        topGenres,
        likedTracks: likes,
        historyTracks: history,
        mildWaveStyle: style,
      };
      window.electronAPI.saveUserProfile(profileData).catch(() => {});
    }
  }, []);

  // Restore persistent profile from Electron %APPDATA%\Sonora once on mount
  useEffect(() => {
    let cancelled = false;
    if (!window.electronAPI?.getUserProfile) {
      hasHydratedRef.current = true;
      return;
    }

    window.electronAPI
      .getUserProfile()
      .then((profile: UserPreferenceProfile | null) => {
        if (cancelled) return;
        if (profile && !userMutatedRef.current) {
          if (Array.isArray(profile.likedTracks) && profile.likedTracks.length > 0) {
            setLikedTracks(profile.likedTracks);
          }
          if (Array.isArray(profile.historyTracks) && profile.historyTracks.length > 0) {
            setHistoryTracks(profile.historyTracks);
          }
          if (profile.mildWaveStyle) {
            setMildWaveStyle(profile.mildWaveStyle);
          }
          if (profile.statsByTrackId && Object.keys(profile.statsByTrackId).length > 0) {
            setStatsByTrackId(profile.statsByTrackId);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          hasHydratedRef.current = true;
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced persistence (skips initial mount and hydration echo)
  useEffect(() => {
    if (!hasHydratedRef.current || !userMutatedRef.current) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      flushPersist();
    }, SAVE_DEBOUNCE_MS);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [likedTracks, historyTracks, statsByTrackId, mildWaveStyle, flushPersist]);

  // Flush pending profile changes immediately before window closes
  useEffect(() => {
    const handleUnload = () => {
      if (userMutatedRef.current) {
        flushPersist();
      }
    };
    window.addEventListener('beforeunload', handleUnload);
    window.addEventListener('pagehide', handleUnload);
    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      window.removeEventListener('pagehide', handleUnload);
    };
  }, [flushPersist]);

  const isLiked = useCallback(
    (trackId: number): boolean => likedIds.has(trackId),
    [likedIds]
  );

  const toggleLike = useCallback((track: Track) => {
    userMutatedRef.current = true;
    setLikedTracks((prev) => {
      const exists = prev.some((t) => t.id === track.id);
      const willBeLiked = !exists;
      setStatsByTrackId((stats) => {
        if (stats[track.id]) {
          return {
            ...stats,
            [track.id]: {
              ...stats[track.id],
              isLiked: willBeLiked,
            },
          };
        }
        return stats;
      });

      if (exists) {
        return prev.filter((t) => t.id !== track.id);
      }
      return [track, ...prev];
    });
  }, []);

  const addToHistory = useCallback((track: Track) => {
    userMutatedRef.current = true;
    setHistoryTracks((prev) => {
      if (prev.length > 0 && prev[0].id === track.id) return prev;
      const filtered = prev.filter((t) => t.id !== track.id);
      return [track, ...filtered].slice(0, 50);
    });
  }, []);

  const clearHistory = useCallback(() => {
    userMutatedRef.current = true;
    setHistoryTracks([]);
  }, []);

  // Stable callback (uses likedIdsRef) so liking a playing track never triggers a fake listening session
  const recordListeningSession = useCallback((track: Track, listenedSeconds: number) => {
    if (!track || !track.id) return;
    userMutatedRef.current = true;
    const currentlyLiked = likedIdsRef.current.has(track.id);
    setStatsByTrackId((prev) => recordListeningEvent(prev, track, listenedSeconds, currentlyLiked));
  }, []);

  const handleSetMildWaveStyle = useCallback((style: MildWaveStyle) => {
    userMutatedRef.current = true;
    setMildWaveStyle(style);
  }, []);

  const contextValue = useMemo(
    () => ({
      likedTracks,
      historyTracks,
      statsByTrackId,
      isLiked,
      toggleLike,
      addToHistory,
      clearHistory,
      recordListeningSession,
      mildWaveStyle,
      setMildWaveStyle: handleSetMildWaveStyle,
    }),
    [
      likedTracks,
      historyTracks,
      statsByTrackId,
      isLiked,
      toggleLike,
      addToHistory,
      clearHistory,
      recordListeningSession,
      mildWaveStyle,
      handleSetMildWaveStyle,
    ]
  );

  return <UserStoreContext.Provider value={contextValue}>{children}</UserStoreContext.Provider>;
};

export const useUserStore = () => {
  const context = useContext(UserStoreContext);
  if (!context) {
    throw new Error('useUserStore must be used within a UserStoreProvider');
  }
  return context;
};
