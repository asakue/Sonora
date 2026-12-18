import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type HlsType from 'hls.js';
import type { PlaybackStatus, StreamInfo, Track } from '../types/music';
import {
  type MixerSettings,
  MIXER_PRESETS,
  getInitialMixerSettings,
  STORAGE_KEY,
} from '../types/mixer';
import { QUEUE_STORAGE_KEY, CURRENT_TRACK_STORAGE_KEY } from '../services/recommendation';
import { getApiBase, waitForBackendReady } from '../config';

type ProgressListener = (time: number, duration: number) => void;

export interface AudioProgressContextType {
  currentTime: number;
  duration: number;
  seek: (seconds: number) => void;
  subscribeProgress: (listener: ProgressListener) => () => void;
}

export type RemixMode = 'original' | 'slowed' | 'speed_up';

const VOLUME_STORAGE_KEY = 'sonora_volume_v1';
const REMIX_STORAGE_KEY = 'sonora_remix_mode';

let hlsModulePromise: Promise<typeof import('hls.js')> | null = null;
function loadHlsModule(): Promise<typeof import('hls.js')> {
  if (!hlsModulePromise) {
    hlsModulePromise = import('hls.js');
  }
  return hlsModulePromise;
}

function toDurationSeconds(durationMs?: number): number {
  if (!durationMs || !isFinite(durationMs) || durationMs <= 0) return 0;
  return durationMs / 1000;
}

function cloneMixerSettings(s: MixerSettings): MixerSettings {
  return { ...s, bands: { ...s.bands } };
}

export const AudioProgressContext = createContext<AudioProgressContextType>({
  currentTime: 0,
  duration: 0,
  seek: () => {},
  subscribeProgress: () => () => {},
});

export const useAudioProgress = () => useContext(AudioProgressContext);

interface AudioPlayerContextType {
  currentTrack: Track | null;
  status: PlaybackStatus;
  isPlaying: boolean;
  isLoading: boolean;
  volume: number;
  isMuted: boolean;
  queue: Track[];
  queueIndex: number;
  isShuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
  errorMessage: string | null;

  playTrack: (track: Track, newQueue?: Track[]) => Promise<void>;
  togglePlay: () => void;
  seek: (seconds: number) => void;
  nextTrack: () => void;
  prevTrack: () => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  addToQueue: (track: Track) => void;
  removeFromQueue: (index: number) => void;
  setQueue: React.Dispatch<React.SetStateAction<Track[]>>;
  toggleShuffle: () => void;
  toggleRepeat: () => void;
  getFrequencyData: () => Uint8Array | null;

  // Audio Mixer & Equalizer
  mixerSettings: MixerSettings;
  setBandGain: (freq: 60 | 250 | 1000 | 4000 | 12000, gain: number) => void;
  setBandGainLive: (freq: 60 | 250 | 1000 | 4000 | 12000, gain: number) => void;
  setBassBoost: (val: number) => void;
  setBassBoostLive: (val: number) => void;
  setPan: (val: number) => void;
  setPanLive: (val: number) => void;
  setPreamp: (val: number) => void;
  setPreampLive: (val: number) => void;
  toggleSpatialStereo: () => void;
  applyPreset: (presetKey: string) => void;
  resetMixer: () => void;
  isMixerOpen: boolean;
  setIsMixerOpen: (open: boolean) => void;

  // Live Remix DSP
  remixMode: RemixMode;
  setRemixMode: (mode: RemixMode) => void;
}

const AudioPlayerContext = createContext<AudioPlayerContextType | null>(null);

/**
 * Isolated AudioProgressProvider:
 * - Emits continuous 60/120 FPS playback position through `subscribeProgress` so the
 *   scrubber dot moves smoothly via direct DOM mutation with ZERO React re-renders per frame.
 * - Updates React `currentTime` state only when the displayed whole second changes (~1 Hz).
 */
const AudioProgressProvider: React.FC<{
  audio: HTMLAudioElement | null;
  currentTrack: Track | null;
  isPlaying: boolean;
  seek: (seconds: number) => void;
  children: React.ReactNode;
}> = ({ audio, currentTrack, isPlaying, seek, children }) => {
  const [currentTime, setCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [trackIdForTime, setTrackIdForTime] = useState<number | null>(currentTrack?.id ?? null);

  const listenersRef = useRef<Set<ProgressListener>>(new Set());
  const lastWholeSecRef = useRef<number>(-1);
  const fallbackDurationSec = toDurationSeconds(currentTrack?.duration);
  const effectiveDurationRef = useRef<number>(fallbackDurationSec);

  const resetForTrack = trackIdForTime !== (currentTrack?.id ?? null);
  const displayCurrentTime = resetForTrack ? 0 : currentTime;
  const displayDuration = resetForTrack
    ? fallbackDurationSec
    : audioDuration > 0
      ? audioDuration
      : fallbackDurationSec;

  useEffect(() => {
    effectiveDurationRef.current = displayDuration;
  }, [displayDuration]);

  const notifyListeners = useCallback((time: number, dur: number) => {
    listenersRef.current.forEach((fn) => fn(time, dur));
  }, []);

  const subscribeProgress = useCallback(
    (listener: ProgressListener) => {
      listenersRef.current.add(listener);
      const t = audio && !isNaN(audio.currentTime) ? audio.currentTime : 0;
      listener(t, effectiveDurationRef.current);
      return () => {
        listenersRef.current.delete(listener);
      };
    },
    [audio]
  );

  useEffect(() => {
    if (!audio) return;

    const getDur = () => {
      if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration) && audio.duration > 0) {
        return audio.duration;
      }
      return fallbackDurationSec;
    };

    const syncAll = () => {
      const t = !isNaN(audio.currentTime) ? audio.currentTime : 0;
      const d = getDur();
      effectiveDurationRef.current = d;
      setTrackIdForTime(currentTrack?.id ?? null);
      setAudioDuration(d);
      const whole = Math.floor(t);
      if (whole !== lastWholeSecRef.current) {
        lastWholeSecRef.current = whole;
        setCurrentTime(t);
      }
      notifyListeners(t, d);
    };

    const onTimeUpdate = () => {
      const t = !isNaN(audio.currentTime) ? audio.currentTime : 0;
      const d = getDur();
      notifyListeners(t, d);
      const whole = Math.floor(t);
      if (whole !== lastWholeSecRef.current) {
        lastWholeSecRef.current = whole;
        setTrackIdForTime(currentTrack?.id ?? null);
        setCurrentTime(t);
      }
    };

    const onDurationChange = () => {
      const d = getDur();
      effectiveDurationRef.current = d;
      setTrackIdForTime(currentTrack?.id ?? null);
      setAudioDuration(d);
      notifyListeners(!isNaN(audio.currentTime) ? audio.currentTime : 0, d);
    };

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('durationchange', onDurationChange);
    audio.addEventListener('loadedmetadata', onDurationChange);
    audio.addEventListener('canplay', onDurationChange);
    audio.addEventListener('play', syncAll);
    audio.addEventListener('playing', syncAll);
    audio.addEventListener('seeked', syncAll);

    // Sync asynchronously via microtask to avoid cascading render warning
    queueMicrotask(() => {
      lastWholeSecRef.current = -1;
      syncAll();
    });

    return () => {
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('durationchange', onDurationChange);
      audio.removeEventListener('loadedmetadata', onDurationChange);
      audio.removeEventListener('canplay', onDurationChange);
      audio.removeEventListener('play', syncAll);
      audio.removeEventListener('playing', syncAll);
      audio.removeEventListener('seeked', syncAll);
    };
  }, [audio, currentTrack?.id, fallbackDurationSec, notifyListeners]);

  // Smooth RAF ticker that drives scrubber DOM listeners directly; pauses when window is hidden
  useEffect(() => {
    if (!isPlaying || !audio) return;
    let animId = 0;

    const tick = () => {
      if (!document.hidden && !audio.paused && !isNaN(audio.currentTime)) {
        const t = audio.currentTime;
        const d =
          audio.duration && !isNaN(audio.duration) && isFinite(audio.duration) && audio.duration > 0
            ? audio.duration
            : effectiveDurationRef.current;
        notifyListeners(t, d);
        const whole = Math.floor(t);
        if (whole !== lastWholeSecRef.current) {
          lastWholeSecRef.current = whole;
          setCurrentTime(t);
        }
      }
      animId = requestAnimationFrame(tick);
    };

    animId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animId);
  }, [isPlaying, audio, notifyListeners]);

  const progressValue = useMemo<AudioProgressContextType>(
    () => ({
      currentTime: displayCurrentTime,
      duration: displayDuration,
      seek,
      subscribeProgress,
    }),
    [displayCurrentTime, displayDuration, seek, subscribeProgress]
  );

  return <AudioProgressContext.Provider value={progressValue}>{children}</AudioProgressContext.Provider>;
};

/**
 * Synthetic impulse response for hall/ambient reverb in Slowed + Reverb mode.
 * Built lazily only when Slowed + Reverb is activated so startup & first play stay instant.
 */
function createReverbImpulse(ctx: AudioContext, duration = 2.4, decay = 2.0): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * duration);
  const impulse = ctx.createBuffer(2, length, sampleRate);
  const left = impulse.getChannelData(0);
  const right = impulse.getChannelData(1);

  for (let i = 0; i < length; i++) {
    const factor = Math.exp(-i / (sampleRate * (decay / 4)));
    left[i] = (Math.random() * 2 - 1) * factor;
    right[i] = (Math.random() * 2 - 1) * factor;
  }
  return impulse;
}

export const AudioPlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [audioInstance] = useState<HTMLAudioElement | null>(() => {
    if (typeof Audio === 'undefined') return null;
    const a = new Audio();
    a.crossOrigin = 'anonymous';
    a.preload = 'auto';
    return a;
  });

  const audioRef = useRef<HTMLAudioElement | null>(audioInstance);
  const playRequestIdRef = useRef<number>(0);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const lastPrevClickRef = useRef<number>(0);
  const hlsRef = useRef<HlsType | null>(null);
  const freqBufferRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

  // Web Audio API refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);

  // EQ & Mixer Audio Nodes
  const filtersRef = useRef<{ [freq: number]: BiquadFilterNode }>({});
  const pannerNodeRef = useRef<StereoPannerNode | null>(null);
  const preampNodeRef = useRef<GainNode | null>(null);
  const spatialDryGainRef = useRef<GainNode | null>(null);
  const spatialWetGainRef = useRef<GainNode | null>(null);

  // Remix Live DSP Nodes & State (reverb impulse generated lazily on demand)
  const [remixMode, setRemixModeState] = useState<RemixMode>(() => {
    try {
      const saved = localStorage.getItem(REMIX_STORAGE_KEY) as RemixMode;
      if (saved === 'slowed' || saved === 'speed_up') return saved;
    } catch {}
    return 'original';
  });
  const remixModeRef = useRef<RemixMode>(remixMode);
  const reverbConvolverRef = useRef<ConvolverNode | null>(null);
  const reverbGainRef = useRef<GainNode | null>(null);
  const reverbSendSourceRef = useRef<AudioNode | null>(null);

  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [status, setStatus] = useState<PlaybackStatus>('idle');
  const [volume, setVolumeState] = useState<number>(() => {
    try {
      const saved = parseFloat(localStorage.getItem(VOLUME_STORAGE_KEY) || '');
      if (!isNaN(saved) && saved >= 0 && saved <= 1) return saved;
    } catch {}
    return 0.85;
  });
  const [isMuted, setIsMuted] = useState(false);
  const [queue, setQueue] = useState<Track[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'one'>('off');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Mixer & Equalizer State + cloned mutable DSP ref (never mutates React state)
  const [mixerSettings, setMixerSettings] = useState<MixerSettings>(getInitialMixerSettings);
  const liveMixerRef = useRef<MixerSettings>(cloneMixerSettings(mixerSettings));
  const [isMixerOpen, setIsMixerOpen] = useState(false);

  const queueRef = useRef<Track[]>(queue);
  const queueIndexRef = useRef<number>(queueIndex);
  const statusRef = useRef<PlaybackStatus>(status);
  const currentTrackRef = useRef<Track | null>(currentTrack);
  const repeatModeRef = useRef<'off' | 'all' | 'one'>(repeatMode);
  const isShuffleRef = useRef<boolean>(isShuffle);
  const volumeRef = useRef<number>(volume);
  const isMutedRef = useRef<boolean>(isMuted);

  useEffect(() => {
    audioRef.current = audioInstance;
  }, [audioInstance]);
  useEffect(() => {
    remixModeRef.current = remixMode;
  }, [remixMode]);
  useEffect(() => {
    liveMixerRef.current = cloneMixerSettings(mixerSettings);
  }, [mixerSettings]);
  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);
  useEffect(() => {
    queueIndexRef.current = queueIndex;
  }, [queueIndex]);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  useEffect(() => {
    currentTrackRef.current = currentTrack;
  }, [currentTrack]);
  useEffect(() => {
    repeatModeRef.current = repeatMode;
  }, [repeatMode]);
  useEffect(() => {
    isShuffleRef.current = isShuffle;
  }, [isShuffle]);
  useEffect(() => {
    volumeRef.current = volume;
  }, [volume]);
  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  // Apply initial volume on audio element before Web Audio is attached
  useEffect(() => {
    const audio = audioRef.current;
    if (audio && !sourceNodeRef.current) {
      audio.volume = volume;
    }
  }, [volume]);

  // Debounced persistence of queue and volume
  useEffect(() => {
    if (queue.length === 0) return;
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue.slice(0, 30)));
      } catch {}
    }, 300);
    return () => window.clearTimeout(t);
  }, [queue]);

  useEffect(() => {
    if (!currentTrack) return;
    try {
      localStorage.setItem(CURRENT_TRACK_STORAGE_KEY, JSON.stringify(currentTrack));
    } catch {}
  }, [currentTrack]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(VOLUME_STORAGE_KEY, String(volume));
      } catch {}
    }, 250);
    return () => window.clearTimeout(t);
  }, [volume]);

  // Initialize HTMLAudioElement event listeners
  useEffect(() => {
    const audio = audioInstance;
    if (!audio) return;

    const onWaiting = () => setStatus('loading');
    const onPlaying = () => {
      statusRef.current = 'playing';
      setStatus('playing');
      setErrorMessage(null);
    };
    const onPause = () => {
      if (statusRef.current !== 'loading') {
        statusRef.current = 'paused';
        setStatus('paused');
      }
    };
    const onError = () => {
      // Ignore empty src reset errors when switching tracks
      if (!audio.currentSrc && !hlsRef.current) return;
      statusRef.current = 'error';
      setStatus('error');
      setErrorMessage('Ошибка воспроизведения аудиопотока');
    };

    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('error', onError);

    return () => {
      if (fetchAbortRef.current) {
        fetchAbortRef.current.abort();
      }
      audio.pause();
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('error', onError);
    };
  }, [audioInstance]);

  // Lazily construct reverb convolver only when Slowed + Reverb is used
  const ensureReverbNode = useCallback(() => {
    const ctx = audioCtxRef.current;
    const analyser = analyserRef.current;
    const sendSource = reverbSendSourceRef.current;
    if (!ctx || !analyser || !sendSource || reverbConvolverRef.current) return;

    const convolver = ctx.createConvolver();
    convolver.buffer = createReverbImpulse(ctx, 2.4, 2.0);
    const reverbGain = ctx.createGain();
    reverbGain.gain.value = remixModeRef.current === 'slowed' ? 0.35 : 0.0;

    sendSource.connect(convolver);
    convolver.connect(reverbGain);
    reverbGain.connect(analyser);

    reverbConvolverRef.current = convolver;
    reverbGainRef.current = reverbGain;
  }, []);

  // Smoothly apply DSP audio parameters using setTargetAtTime (pop-free transition)
  const applyAudioParams = useCallback((settings: MixerSettings) => {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    const now = ctx.currentTime;

    const f60 = filtersRef.current[60];
    const f250 = filtersRef.current[250];
    const f1000 = filtersRef.current[1000];
    const f4000 = filtersRef.current[4000];
    const f12000 = filtersRef.current[12000];

    if (f60) f60.gain.setTargetAtTime(settings.bands[60] + settings.bassBoost, now, 0.02);
    if (f250) f250.gain.setTargetAtTime(settings.bands[250] + settings.bassBoost * 0.4, now, 0.02);
    if (f1000) f1000.gain.setTargetAtTime(settings.bands[1000], now, 0.02);
    if (f4000) f4000.gain.setTargetAtTime(settings.bands[4000], now, 0.02);
    if (f12000) f12000.gain.setTargetAtTime(settings.bands[12000], now, 0.02);

    if (pannerNodeRef.current) {
      try {
        pannerNodeRef.current.pan.setValueAtTime(settings.pan, now);
        pannerNodeRef.current.pan.setTargetAtTime(settings.pan, now, 0.015);
      } catch {
        pannerNodeRef.current.pan.value = settings.pan;
      }
    }
    if (preampNodeRef.current) {
      const mult = Math.pow(10, settings.preamp / 20);
      preampNodeRef.current.gain.setTargetAtTime(mult, now, 0.02);
    }
    if (spatialDryGainRef.current && spatialWetGainRef.current) {
      const isSpatial = !!settings.spatialStereo;
      try {
        spatialDryGainRef.current.gain.cancelScheduledValues(now);
        spatialWetGainRef.current.gain.cancelScheduledValues(now);
        spatialDryGainRef.current.gain.setValueAtTime(spatialDryGainRef.current.gain.value, now);
        spatialWetGainRef.current.gain.setValueAtTime(spatialWetGainRef.current.gain.value, now);
        spatialDryGainRef.current.gain.setTargetAtTime(isSpatial ? 0 : 1, now, 0.015);
        spatialWetGainRef.current.gain.setTargetAtTime(isSpatial ? 1 : 0, now, 0.015);
      } catch {
        spatialDryGainRef.current.gain.value = isSpatial ? 0 : 1;
        spatialWetGainRef.current.gain.value = isSpatial ? 1 : 0;
      }
    }
  }, []);

  // Web Audio Context lazy setup
  const initWebAudio = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || audioCtxRef.current) return;
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.82;

      // Avoid double volume attenuation: HTMLAudioElement stays at 1.0 when Web Audio GainNode handles volume
      audio.volume = 1.0;
      audio.muted = false;

      const gain = ctx.createGain();
      gain.gain.value = isMutedRef.current ? 0 : volumeRef.current;

      const source = ctx.createMediaElementSource(audio);
      const settings = liveMixerRef.current;

      const preamp = ctx.createGain();
      preamp.gain.value = Math.pow(10, settings.preamp / 20);

      const f60 = ctx.createBiquadFilter();
      f60.type = 'lowshelf';
      f60.frequency.value = 60;
      f60.gain.value = settings.bands[60] + settings.bassBoost;

      const f250 = ctx.createBiquadFilter();
      f250.type = 'peaking';
      f250.frequency.value = 250;
      f250.Q.value = 1.0;
      f250.gain.value = settings.bands[250] + settings.bassBoost * 0.4;

      const f1000 = ctx.createBiquadFilter();
      f1000.type = 'peaking';
      f1000.frequency.value = 1000;
      f1000.Q.value = 1.0;
      f1000.gain.value = settings.bands[1000];

      const f4000 = ctx.createBiquadFilter();
      f4000.type = 'peaking';
      f4000.frequency.value = 4000;
      f4000.Q.value = 1.0;
      f4000.gain.value = settings.bands[4000];

      const f12000 = ctx.createBiquadFilter();
      f12000.type = 'highshelf';
      f12000.frequency.value = 12000;
      f12000.gain.value = settings.bands[12000];

      // Smart 3D Spatial Stereo Widener
      const isSpatial = !!settings.spatialStereo;
      const dryGain = ctx.createGain();
      dryGain.gain.value = isSpatial ? 0 : 1;
      const wetGain = ctx.createGain();
      wetGain.gain.value = isSpatial ? 1 : 0;

      const splitter = ctx.createChannelSplitter(2);
      const merger = ctx.createChannelMerger(2);

      const directL = ctx.createGain();
      const directR = ctx.createGain();
      splitter.connect(directL, 0);
      splitter.connect(directR, 1);
      directL.connect(merger, 0, 0);
      directR.connect(merger, 0, 1);

      const crossR_hp = ctx.createBiquadFilter();
      crossR_hp.type = 'highpass';
      crossR_hp.frequency.value = 220;
      crossR_hp.Q.value = 0.707;
      const crossR_ap = ctx.createBiquadFilter();
      crossR_ap.type = 'allpass';
      crossR_ap.frequency.value = 1200;
      crossR_ap.Q.value = 1.5;
      const crossR_delay = ctx.createDelay(0.05);
      crossR_delay.delayTime.value = 0.014;
      const crossR_gain = ctx.createGain();
      crossR_gain.gain.value = 0.6;

      splitter.connect(crossR_hp, 1);
      crossR_hp.connect(crossR_ap);
      crossR_ap.connect(crossR_delay);
      crossR_delay.connect(crossR_gain);
      crossR_gain.connect(merger, 0, 0);

      const crossL_hp = ctx.createBiquadFilter();
      crossL_hp.type = 'highpass';
      crossL_hp.frequency.value = 220;
      crossL_hp.Q.value = 0.707;
      const crossL_ap = ctx.createBiquadFilter();
      crossL_ap.type = 'allpass';
      crossL_ap.frequency.value = 1200;
      crossL_ap.Q.value = 1.5;
      const crossL_delay = ctx.createDelay(0.05);
      crossL_delay.delayTime.value = 0.014;
      const crossL_gain = ctx.createGain();
      crossL_gain.gain.value = -0.6;

      splitter.connect(crossL_hp, 0);
      crossL_hp.connect(crossL_ap);
      crossL_ap.connect(crossL_delay);
      crossL_delay.connect(crossL_gain);
      crossL_gain.connect(merger, 0, 1);

      f12000.connect(dryGain);
      f12000.connect(splitter);
      merger.connect(wetGain);

      const spatialMix = ctx.createGain();
      dryGain.connect(spatialMix);
      wetGain.connect(spatialMix);

      let panner: StereoPannerNode | null = null;
      if (typeof ctx.createStereoPanner === 'function') {
        panner = ctx.createStereoPanner();
        panner.pan.value = settings.pan;
      }

      source.connect(preamp);
      preamp.connect(f60);
      f60.connect(f250);
      f250.connect(f1000);
      f1000.connect(f4000);
      f4000.connect(f12000);

      const sendSource = panner || spatialMix;
      if (panner) {
        spatialMix.connect(panner);
        panner.connect(analyser);
      } else {
        spatialMix.connect(analyser);
      }

      analyser.connect(gain);
      gain.connect(ctx.destination);

      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      sourceNodeRef.current = source;
      gainNodeRef.current = gain;
      preampNodeRef.current = preamp;
      pannerNodeRef.current = panner;
      spatialDryGainRef.current = dryGain;
      spatialWetGainRef.current = wetGain;
      reverbSendSourceRef.current = sendSource;
      filtersRef.current = {
        60: f60,
        250: f250,
        1000: f1000,
        4000: f4000,
        12000: f12000,
      };

      // Only allocate convolver buffer immediately if user previously persisted Slowed + Reverb
      if (remixModeRef.current === 'slowed') {
        ensureReverbNode();
      }
    } catch (e) {
      console.warn('Web Audio API not initialized (might require user interaction):', e);
    }
  }, [ensureReverbNode]);

  const resumeAudioContext = useCallback(() => {
    const ctx = audioCtxRef.current;
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }, []);

  const saveTimeoutRef = useRef<number | null>(null);
  const saveMixerSettings = useCallback((newSettings: MixerSettings) => {
    if (saveTimeoutRef.current !== null) {
      window.clearTimeout(saveTimeoutRef.current);
    }
    saveTimeoutRef.current = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(newSettings));
      } catch {}
    }, 400);
  }, []);

  const setBandGainLive = useCallback(
    (freq: 60 | 250 | 1000 | 4000 | 12000, gain: number) => {
      initWebAudio();
      liveMixerRef.current.bands[freq] = gain;
      liveMixerRef.current.preset = 'custom';
      const filter = filtersRef.current[freq];
      if (filter && audioCtxRef.current) {
        const boost =
          freq === 60
            ? liveMixerRef.current.bassBoost
            : freq === 250
              ? liveMixerRef.current.bassBoost * 0.4
              : 0;
        filter.gain.setTargetAtTime(gain + boost, audioCtxRef.current.currentTime, 0.015);
      }
    },
    [initWebAudio]
  );

  const setBandGain = useCallback(
    (freq: 60 | 250 | 1000 | 4000 | 12000, gain: number) => {
      initWebAudio();
      setMixerSettings((prev) => {
        const updated: MixerSettings = {
          ...prev,
          bands: { ...prev.bands, [freq]: gain },
          preset: 'custom',
        };
        liveMixerRef.current = cloneMixerSettings(updated);
        saveMixerSettings(updated);
        applyAudioParams(updated);
        return updated;
      });
    },
    [initWebAudio, applyAudioParams, saveMixerSettings]
  );

  const setBassBoostLive = useCallback(
    (val: number) => {
      initWebAudio();
      liveMixerRef.current.bassBoost = val;
      liveMixerRef.current.preset = 'custom';
      const ctx = audioCtxRef.current;
      if (!ctx) return;
      const f60 = filtersRef.current[60];
      const f250 = filtersRef.current[250];
      if (f60) f60.gain.setTargetAtTime(liveMixerRef.current.bands[60] + val, ctx.currentTime, 0.015);
      if (f250) f250.gain.setTargetAtTime(liveMixerRef.current.bands[250] + val * 0.4, ctx.currentTime, 0.015);
    },
    [initWebAudio]
  );

  const setBassBoost = useCallback(
    (val: number) => {
      initWebAudio();
      setMixerSettings((prev) => {
        const updated: MixerSettings = {
          ...prev,
          bassBoost: val,
          preset: 'custom',
        };
        liveMixerRef.current = cloneMixerSettings(updated);
        saveMixerSettings(updated);
        applyAudioParams(updated);
        return updated;
      });
    },
    [initWebAudio, applyAudioParams, saveMixerSettings]
  );

  const setPanLive = useCallback(
    (val: number) => {
      initWebAudio();
      liveMixerRef.current.pan = val;
      liveMixerRef.current.preset = 'custom';
      if (pannerNodeRef.current && audioCtxRef.current) {
        const now = audioCtxRef.current.currentTime;
        try {
          pannerNodeRef.current.pan.setValueAtTime(val, now);
          pannerNodeRef.current.pan.setTargetAtTime(val, now, 0.015);
        } catch {
          pannerNodeRef.current.pan.value = val;
        }
      }
    },
    [initWebAudio]
  );

  const setPan = useCallback(
    (val: number) => {
      initWebAudio();
      setMixerSettings((prev) => {
        const updated: MixerSettings = {
          ...prev,
          pan: val,
          preset: 'custom',
        };
        liveMixerRef.current = cloneMixerSettings(updated);
        saveMixerSettings(updated);
        applyAudioParams(updated);
        return updated;
      });
    },
    [initWebAudio, applyAudioParams, saveMixerSettings]
  );

  const toggleSpatialStereo = useCallback(() => {
    initWebAudio();
    resumeAudioContext();
    setMixerSettings((prev) => {
      const updated: MixerSettings = {
        ...prev,
        spatialStereo: !prev.spatialStereo,
      };
      liveMixerRef.current = cloneMixerSettings(updated);
      saveMixerSettings(updated);
      applyAudioParams(updated);
      return updated;
    });
  }, [initWebAudio, resumeAudioContext, applyAudioParams, saveMixerSettings]);

  const setPreampLive = useCallback(
    (val: number) => {
      initWebAudio();
      liveMixerRef.current.preamp = val;
      liveMixerRef.current.preset = 'custom';
      if (preampNodeRef.current && audioCtxRef.current) {
        const mult = Math.pow(10, val / 20);
        preampNodeRef.current.gain.setTargetAtTime(mult, audioCtxRef.current.currentTime, 0.015);
      }
    },
    [initWebAudio]
  );

  const setPreamp = useCallback(
    (val: number) => {
      initWebAudio();
      setMixerSettings((prev) => {
        const updated: MixerSettings = {
          ...prev,
          preamp: val,
          preset: 'custom',
        };
        liveMixerRef.current = cloneMixerSettings(updated);
        saveMixerSettings(updated);
        applyAudioParams(updated);
        return updated;
      });
    },
    [initWebAudio, applyAudioParams, saveMixerSettings]
  );

  const applyPreset = useCallback(
    (presetKey: string) => {
      initWebAudio();
      const preset = MIXER_PRESETS.find((p) => p.key === presetKey);
      if (!preset) return;
      setMixerSettings((prev) => {
        const updated: MixerSettings = {
          ...prev,
          bands: { ...preset.bands },
          bassBoost: preset.bassBoost,
          preamp: preset.preamp ?? 0,
          preset: presetKey,
        };
        liveMixerRef.current = cloneMixerSettings(updated);
        saveMixerSettings(updated);
        applyAudioParams(updated);
        return updated;
      });
    },
    [initWebAudio, applyAudioParams, saveMixerSettings]
  );

  const resetMixer = useCallback(() => {
    initWebAudio();
    const updated: MixerSettings = {
      bands: { 60: 0, 250: 0, 1000: 0, 4000: 0, 12000: 0 },
      bassBoost: 0,
      pan: 0,
      preamp: 0,
      preset: 'flat',
      spatialStereo: false,
    };
    liveMixerRef.current = cloneMixerSettings(updated);
    setMixerSettings(updated);
    saveMixerSettings(updated);
    applyAudioParams(updated);
  }, [initWebAudio, applyAudioParams, saveMixerSettings]);

  // Reuses one persistent buffer — zero per-frame garbage collection allocations
  const getFrequencyData = useCallback((): Uint8Array | null => {
    const analyser = analyserRef.current;
    if (!analyser) return null;
    const bufferLength = analyser.frequencyBinCount;
    if (!freqBufferRef.current || freqBufferRef.current.length !== bufferLength) {
      freqBufferRef.current = new Uint8Array(new ArrayBuffer(bufferLength));
    }
    analyser.getByteFrequencyData(freqBufferRef.current);
    return freqBufferRef.current;
  }, []);

  const applyRemixMode = useCallback(
    (mode: RemixMode) => {
      const audio = audioRef.current;
      const ctx = audioCtxRef.current;

      let targetRate = 1.0;
      let targetPreservesPitch = true;
      let targetReverbGain = 0.0;

      if (mode === 'slowed') {
        ensureReverbNode();
        targetRate = 0.85;
        targetPreservesPitch = false;
        targetReverbGain = 0.35;
      } else if (mode === 'speed_up') {
        targetRate = 1.2;
        targetPreservesPitch = false;
        targetReverbGain = 0.0;
      }

      if (audio) {
        try {
          audio.playbackRate = targetRate;
          audio.defaultPlaybackRate = targetRate;
          audio.preservesPitch = targetPreservesPitch;
          (audio as HTMLAudioElement & { webkitPreservesPitch?: boolean; mozPreservesPitch?: boolean }).webkitPreservesPitch =
            targetPreservesPitch;
          (audio as HTMLAudioElement & { webkitPreservesPitch?: boolean; mozPreservesPitch?: boolean }).mozPreservesPitch =
            targetPreservesPitch;
        } catch (e) {
          console.warn('Error applying playbackRate / preservesPitch:', e);
        }
      }

      if (ctx && reverbGainRef.current) {
        try {
          const now = ctx.currentTime;
          reverbGainRef.current.gain.cancelScheduledValues(now);
          reverbGainRef.current.gain.setValueAtTime(reverbGainRef.current.gain.value, now);
          reverbGainRef.current.gain.setTargetAtTime(targetReverbGain, now, 0.04);
        } catch {
          reverbGainRef.current.gain.value = targetReverbGain;
        }
      }
    },
    [ensureReverbNode]
  );

  const setRemixMode = useCallback(
    (mode: RemixMode) => {
      initWebAudio();
      resumeAudioContext();
      remixModeRef.current = mode;
      setRemixModeState(mode);
      try {
        localStorage.setItem(REMIX_STORAGE_KEY, mode);
      } catch {}
      applyRemixMode(mode);
    },
    [initWebAudio, resumeAudioContext, applyRemixMode]
  );

  useEffect(() => {
    const audio = audioInstance;
    if (!audio) return;

    const handleMediaReady = () => {
      applyRemixMode(remixModeRef.current);
    };

    audio.addEventListener('loadedmetadata', handleMediaReady);
    audio.addEventListener('play', handleMediaReady);
    audio.addEventListener('playing', handleMediaReady);
    return () => {
      audio.removeEventListener('loadedmetadata', handleMediaReady);
      audio.removeEventListener('play', handleMediaReady);
      audio.removeEventListener('playing', handleMediaReady);
    };
  }, [audioInstance, applyRemixMode]);

  const playTrack = useCallback(
    async (track: Track, newQueue?: Track[]) => {
      const currentRequestId = ++playRequestIdRef.current;

      if (fetchAbortRef.current) {
        fetchAbortRef.current.abort();
      }
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      // Initialize Web Audio and resume non-blocking (never await resume before loading track)
      initWebAudio();
      resumeAudioContext();

      if (newQueue) {
        queueRef.current = newQueue;
        setQueue(newQueue);
        const idx = newQueue.findIndex((t) => t.id === track.id);
        const chosenIdx = idx !== -1 ? idx : 0;
        queueIndexRef.current = chosenIdx;
        setQueueIndex(chosenIdx);
      } else {
        const q = queueRef.current;
        const existingIdx = q.findIndex((t) => t.id === track.id);
        if (existingIdx !== -1) {
          queueIndexRef.current = existingIdx;
          setQueueIndex(existingIdx);
        } else {
          const updated = [track, ...q];
          queueRef.current = updated;
          setQueue(updated);
          queueIndexRef.current = 0;
          setQueueIndex(0);
        }
      }

      currentTrackRef.current = track;
      statusRef.current = 'loading';
      setCurrentTrack(track);
      setStatus('loading');
      setErrorMessage(null);

      const audio = audioRef.current;
      if (!audio) return;

      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }

      try {
        const backendOk = await waitForBackendReady();
        if (currentRequestId !== playRequestIdRef.current) return;
        if (!backendOk) {
          throw new Error('Локальный аудиосервер не запустился');
        }

        const apiBase = getApiBase();
        const res = await fetch(`${apiBase}/api/stream/${track.id}/info`, {
          signal: controller.signal,
        });
        if (currentRequestId !== playRequestIdRef.current) return;
        if (!res.ok) {
          throw new Error(`Бэкенд вернул статус ${res.status}`);
        }

        const streamInfo: StreamInfo = await res.json();
        if (currentRequestId !== playRequestIdRef.current) return;

        const rawStreamUrl = streamInfo.stream_url;
        const streamUrl = rawStreamUrl.startsWith('http')
          ? rawStreamUrl
          : `${apiBase}${rawStreamUrl.startsWith('/') ? '' : '/'}${rawStreamUrl}`;

        if (streamInfo.protocol === 'hls') {
          const { default: Hls } = await loadHlsModule();
          if (currentRequestId !== playRequestIdRef.current) return;

          if (Hls.isSupported()) {
            let networkRetries = 0;
            let mediaRetries = 0;

            const hls = new Hls({
              enableWorker: true,
              lowLatencyMode: false, // Music tracks are VOD, not live LL-HLS
              maxBufferLength: 30,
              backBufferLength: 30,
            });
            hls.loadSource(streamUrl);
            hls.attachMedia(audio);

            hls.on(Hls.Events.MANIFEST_PARSED, () => {
              if (currentRequestId !== playRequestIdRef.current) return;
              applyRemixMode(remixModeRef.current);
              audio.play().catch((err) => {
                if (currentRequestId !== playRequestIdRef.current) return;
                console.warn('Autoplay prevented:', err);
                statusRef.current = 'paused';
                setStatus('paused');
              });
            });

            hls.on(Hls.Events.ERROR, (_, data) => {
              if (currentRequestId !== playRequestIdRef.current || !data.fatal) return;
              if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 2) {
                networkRetries += 1;
                hls.startLoad();
                return;
              }
              if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
                mediaRetries += 1;
                hls.recoverMediaError();
                return;
              }
              console.error('Fatal HLS error:', data);
              statusRef.current = 'error';
              setStatus('error');
              setErrorMessage('Ошибка воспроизведения HLS потока');
            });

            hlsRef.current = hls;
            return;
          }
        }

        audio.src = streamUrl;
        applyRemixMode(remixModeRef.current);
        await audio.play().catch((err) => {
          if (currentRequestId !== playRequestIdRef.current) return;
          console.warn('Autoplay prevented:', err);
          statusRef.current = 'paused';
          setStatus('paused');
        });
      } catch (e: unknown) {
        if ((e as Error)?.name === 'AbortError' || currentRequestId !== playRequestIdRef.current) return;
        console.error('Track playback failed:', e);
        statusRef.current = 'error';
        setStatus('error');
        setErrorMessage((e as Error)?.message || 'Не удалось воспроизвести трек');
      }
    },
    [initWebAudio, resumeAudioContext, applyRemixMode]
  );

  const togglePlay = useCallback(() => {
    initWebAudio();
    resumeAudioContext();

    const audio = audioRef.current;
    if (!audio || !currentTrackRef.current) return;

    if (statusRef.current === 'playing') {
      audio.pause();
      statusRef.current = 'paused';
      setStatus('paused');
    } else {
      audio.play().catch((err) => console.warn('Play interrupted:', err));
    }
  }, [initWebAudio, resumeAudioContext]);

  const seek = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const dur =
      audio.duration && isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : toDurationSeconds(currentTrackRef.current?.duration);
    audio.currentTime = Math.max(0, Math.min(seconds, dur || 0));
  }, []);

  const nextTrack = useCallback(() => {
    const q = queueRef.current;
    if (q.length === 0) return;

    let nextIdx = queueIndexRef.current + 1;
    if (isShuffleRef.current && q.length > 1) {
      nextIdx = Math.floor(Math.random() * q.length);
      if (nextIdx === queueIndexRef.current) {
        nextIdx = (nextIdx + 1) % q.length;
      }
    }

    if (nextIdx >= q.length) {
      nextIdx = 0;
    }

    const next = q[nextIdx];
    if (next) {
      queueIndexRef.current = nextIdx;
      setQueueIndex(nextIdx);
      playTrack(next);
    }
  }, [playTrack]);

  const prevTrack = useCallback(() => {
    const audio = audioRef.current;
    const now = Date.now();
    const isRapidClick = now - lastPrevClickRef.current < 1500;
    lastPrevClickRef.current = now;

    if (audio && audio.currentTime > 3 && !isRapidClick) {
      audio.currentTime = 0;
      return;
    }

    const q = queueRef.current;
    if (q.length === 0) return;
    let prevIdx = queueIndexRef.current - 1;
    if (prevIdx < 0) {
      prevIdx = q.length - 1;
    }

    const prev = q[prevIdx];
    if (prev) {
      queueIndexRef.current = prevIdx;
      setQueueIndex(prevIdx);
      playTrack(prev);
    }
  }, [playTrack]);

  // Track ended event listener
  useEffect(() => {
    const audio = audioInstance;
    if (!audio) return;

    const onEnded = () => {
      if (repeatModeRef.current === 'one') {
        audio.currentTime = 0;
        audio.play().catch(console.error);
      } else {
        nextTrack();
      }
    };

    audio.addEventListener('ended', onEnded);
    return () => audio.removeEventListener('ended', onEnded);
  }, [audioInstance, nextTrack]);

  const setVolume = useCallback((val: number) => {
    const clamped = Math.max(0, Math.min(1, val));
    const shouldMute = clamped === 0;
    volumeRef.current = clamped;
    isMutedRef.current = shouldMute;
    setVolumeState(clamped);
    setIsMuted(shouldMute);

    if (gainNodeRef.current && audioCtxRef.current) {
      gainNodeRef.current.gain.setTargetAtTime(shouldMute ? 0 : clamped, audioCtxRef.current.currentTime, 0.01);
      if (audioRef.current) {
        audioRef.current.volume = 1.0;
        audioRef.current.muted = false;
      }
    } else if (audioRef.current) {
      audioRef.current.volume = clamped;
      audioRef.current.muted = shouldMute;
    }
  }, []);

  const toggleMute = useCallback(() => {
    const nextMuted = !isMutedRef.current;
    isMutedRef.current = nextMuted;
    setIsMuted(nextMuted);
    if (gainNodeRef.current && audioCtxRef.current) {
      gainNodeRef.current.gain.setTargetAtTime(
        nextMuted ? 0 : volumeRef.current,
        audioCtxRef.current.currentTime,
        0.01
      );
      if (audioRef.current) {
        audioRef.current.muted = false;
      }
    } else if (audioRef.current) {
      audioRef.current.muted = nextMuted;
    }
  }, []);

  const addToQueue = useCallback((track: Track) => {
    setQueue((prev) => {
      const next = [...prev, track];
      queueRef.current = next;
      return next;
    });
  }, []);

  const removeFromQueue = useCallback((index: number) => {
    setQueue((prev) => {
      if (index < 0 || index >= prev.length) return prev;
      const next = prev.filter((_, i) => i !== index);
      queueRef.current = next;
      const curIdx = queueIndexRef.current;
      let nextIdx = curIdx;
      if (next.length === 0) {
        nextIdx = 0;
      } else if (index < curIdx) {
        nextIdx = curIdx - 1;
      } else if (index === curIdx && curIdx >= next.length) {
        nextIdx = next.length - 1;
      }
      if (nextIdx !== curIdx) {
        queueIndexRef.current = nextIdx;
        setQueueIndex(nextIdx);
      }
      return next;
    });
  }, []);

  const toggleShuffle = useCallback(() => {
    setIsShuffle((prev) => !prev);
  }, []);

  const toggleRepeat = useCallback(() => {
    setRepeatMode((prev) => {
      if (prev === 'off') return 'all';
      if (prev === 'all') return 'one';
      return 'off';
    });
  }, []);

  const isPlaying = status === 'playing';
  const isLoading = status === 'loading';

  const playerValue = useMemo<AudioPlayerContextType>(
    () => ({
      currentTrack,
      status,
      isPlaying,
      isLoading,
      volume,
      isMuted,
      queue,
      queueIndex,
      isShuffle,
      repeatMode,
      errorMessage,

      playTrack,
      togglePlay,
      seek,
      nextTrack,
      prevTrack,
      setVolume,
      toggleMute,
      addToQueue,
      removeFromQueue,
      setQueue,
      toggleShuffle,
      toggleRepeat,
      getFrequencyData,

      mixerSettings,
      setBandGain,
      setBandGainLive,
      setBassBoost,
      setBassBoostLive,
      setPan,
      setPanLive,
      setPreamp,
      setPreampLive,
      toggleSpatialStereo,
      applyPreset,
      resetMixer,
      isMixerOpen,
      setIsMixerOpen,

      remixMode,
      setRemixMode,
    }),
    [
      currentTrack,
      status,
      isPlaying,
      isLoading,
      volume,
      isMuted,
      queue,
      queueIndex,
      isShuffle,
      repeatMode,
      errorMessage,
      playTrack,
      togglePlay,
      seek,
      nextTrack,
      prevTrack,
      setVolume,
      toggleMute,
      addToQueue,
      removeFromQueue,
      setQueue,
      toggleShuffle,
      toggleRepeat,
      getFrequencyData,
      mixerSettings,
      setBandGain,
      setBandGainLive,
      setBassBoost,
      setBassBoostLive,
      setPan,
      setPanLive,
      setPreamp,
      setPreampLive,
      toggleSpatialStereo,
      applyPreset,
      resetMixer,
      isMixerOpen,
      setIsMixerOpen,
      remixMode,
      setRemixMode,
    ]
  );

  return (
    <AudioPlayerContext.Provider value={playerValue}>
      <AudioProgressProvider audio={audioInstance} currentTrack={currentTrack} isPlaying={isPlaying} seek={seek}>
        {children}
      </AudioProgressProvider>
    </AudioPlayerContext.Provider>
  );
};

export const useAudioPlayer = () => {
  const context = useContext(AudioPlayerContext);
  if (!context) {
    throw new Error('useAudioPlayer must be used within an AudioPlayerProvider');
  }
  return context;
};
