import React, { useEffect, useRef, useState } from 'react';
import { Disc3 } from 'lucide-react';
import { useAudioPlayer, useAudioProgress } from '../../context/AudioPlayerContext';
import { formatTimeSeconds } from '../../utils/formatters';
import { Controls } from './Controls';

const TimelineScrubber: React.FC<{ disabled: boolean }> = React.memo(({ disabled }) => {
  const { currentTime, duration, seek, subscribeProgress } = useAudioProgress();
  const { currentTrack } = useAudioPlayer();
  const [isHoveringSeek, setIsHoveringSeek] = useState(false);
  const [dragVal, setDragVal] = useState<number | null>(null);
  const dragValRef = useRef<number | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);

  const fallbackDurationSec = currentTrack?.duration ? currentTrack.duration / 1000 : 0;
  const effectiveDuration = duration > 0 ? duration : fallbackDurationSec;
  const displayTime = dragVal !== null ? dragVal : currentTime;

  useEffect(() => {
    dragValRef.current = dragVal;
  }, [dragVal]);

  // Smooth 60/120 FPS thumb movement via direct DOM mutation (zero React re-renders per frame)
  useEffect(() => {
    return subscribeProgress((time, dur) => {
      if (dragValRef.current !== null || !thumbRef.current) return;
      const total = dur > 0 ? dur : fallbackDurationSec;
      const pct = total > 0 ? Math.max(0, Math.min(100, (time / total) * 100)) : 0;
      thumbRef.current.style.left = `calc(${pct}% - 6px)`;
    });
  }, [subscribeProgress, fallbackDurationSec]);

  const progressPercent =
    effectiveDuration > 0 ? Math.max(0, Math.min(100, (displayTime / effectiveDuration) * 100)) : 0;

  return (
    <div className="flex items-center gap-3 text-xs font-mono text-neutral-400">
      <span className="w-10 text-right tabular-nums">{formatTimeSeconds(displayTime)}</span>

      <div
        className="relative flex-1 flex items-center h-6 cursor-pointer"
        onMouseEnter={() => setIsHoveringSeek(true)}
        onMouseLeave={() => setIsHoveringSeek(false)}
      >
        {/* Clean uncolored track groove */}
        <div className="absolute inset-x-0 h-1 bg-white/10 rounded-full" />

        <input
          type="range"
          min={0}
          max={effectiveDuration || 100}
          step={0.1}
          value={Math.min(displayTime, effectiveDuration || 100)}
          onMouseDown={() => setDragVal(currentTime)}
          onTouchStart={() => setDragVal(currentTime)}
          onInput={(e) => {
            const val = parseFloat((e.target as HTMLInputElement).value);
            dragValRef.current = val;
            setDragVal(val);
            if (thumbRef.current && effectiveDuration > 0) {
              const pct = Math.max(0, Math.min(100, (val / effectiveDuration) * 100));
              thumbRef.current.style.left = `calc(${pct}% - 6px)`;
            }
          }}
          onChange={(e) => {
            const val = parseFloat(e.target.value);
            dragValRef.current = null;
            setDragVal(null);
            seek(val);
          }}
          disabled={disabled || effectiveDuration === 0}
          aria-label="Позиция трека"
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
        />

        {/* Clean moving thumb dot */}
        <div
          ref={thumbRef}
          className={`absolute w-3 h-3 bg-white rounded-full shadow-[0_0_8px_rgba(255,255,255,0.7)] pointer-events-none transition-transform duration-100 ${
            isHoveringSeek || dragVal !== null ? 'scale-125' : 'scale-100'
          }`}
          style={{
            left: `calc(${progressPercent}% - 6px)`,
          }}
        />
      </div>

      <span className="w-10 text-left tabular-nums">{formatTimeSeconds(effectiveDuration)}</span>
    </div>
  );
});

interface HeroPlayerProps {
  isBottomNavOpen?: boolean;
}

export const HeroPlayer: React.FC<HeroPlayerProps> = React.memo(({ isBottomNavOpen = false }) => {
  const { currentTrack, isPlaying, errorMessage } = useAudioPlayer();

  return (
    <div
      className="md:glass-panel rounded-none md:rounded-3xl border-0 md:border md:border-white/12 [box-shadow:none] md:[box-shadow:inset_0_1.5px_0.5px_0_rgba(255,255,255,0.28)] px-4 sm:px-7 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] md:pt-7 pb-3 md:pb-7 flex flex-col justify-between flex-1 min-h-0 relative overflow-hidden select-none w-full"
      style={{
        background: `
          radial-gradient(ellipse 75% 55% at 85% 15%, color-mix(in srgb, var(--cover-b, #4338ca) 28%, transparent) 0%, transparent 70%),
          radial-gradient(ellipse 75% 55% at 15% 15%, color-mix(in srgb, var(--cover-c, #ec4899) 18%, transparent) 0%, transparent 70%),
          radial-gradient(ellipse 75% 55% at 85% 85%, color-mix(in srgb, var(--cover-c, #ec4899) 18%, transparent) 0%, transparent 70%),
          radial-gradient(ellipse 75% 55% at 15% 85%, color-mix(in srgb, var(--cover-a, #1e1b4b) 24%, transparent) 0%, transparent 70%),
          linear-gradient(180deg, rgba(255, 255, 255, 0.05) 0%, rgba(12, 15, 24, 0.22) 45%, rgba(6, 8, 14, 0.48) 100%)
        `,
        transition: 'background 0.8s ease',
      }}
    >
      {/* Core display: Cover + Track details */}
      <div className="flex flex-col md:grid md:grid-cols-12 gap-3 sm:gap-4 md:gap-8 items-center my-auto z-10 min-h-0 w-full">
        {/* Cover artwork with waterfall curved glass */}
        <div className="md:col-span-5 flex justify-center w-full">
          <div className="relative group">
            <div
              className="relative w-56 h-56 xs:w-64 xs:h-64 sm:w-72 sm:h-72 md:w-56 md:h-56 lg:w-64 lg:h-64 xl:w-72 xl:h-72 max-h-[36vh] max-w-[36vh] aspect-square rounded-[2rem] overflow-hidden bg-neutral-900 flex items-center justify-center transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.025]"
              style={{
                boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.12)',
              }}
            >
              {currentTrack?.artwork_url ? (
                <img
                  key={currentTrack.id}
                  src={currentTrack.artwork_url}
                  alt={currentTrack.title}
                  decoding="async"
                  className="w-full h-full object-cover animate-track-reveal transition-opacity duration-500"
                />
              ) : (
                <div className="flex items-center justify-center text-neutral-400">
                  <Disc3
                    size={68}
                    strokeWidth={1}
                    className={isPlaying ? 'animate-spin' : ''}
                    style={{ animationDuration: '6s' }}
                  />
                </div>
              )}

              {/* Waterfall Glass 3D Curved Edge Lens */}
              <div
                className="absolute inset-0 rounded-[2rem] pointer-events-none"
                style={{
                  background:
                    'radial-gradient(circle at center, transparent 60%, rgba(0, 0, 0, 0.45) 100%)',
                  boxShadow:
                    'inset 0 1.5px 1px 0 rgba(255, 255, 255, 0.4), inset 0 -1.5px 2px 0 rgba(0, 0, 0, 0.6), inset 1.5px 0 1.5px 0 rgba(255, 255, 255, 0.2), inset -1.5px 0 1.5px 0 rgba(0, 0, 0, 0.35)',
                }}
              />
            </div>
          </div>
        </div>

        {/* Track info */}
        <div className="md:col-span-7 flex flex-col justify-center min-w-0 items-center md:items-start text-center md:text-left w-full max-w-md mx-auto md:max-w-none">
          {currentTrack ? (
            <div key={currentTrack.id} className="animate-track-reveal w-full px-2 md:px-0">
              <h1 className="text-lg xs:text-xl sm:text-2xl md:text-4xl xl:text-5xl font-bold tracking-tight text-white mb-1 leading-tight line-clamp-1 md:line-clamp-2">
                {currentTrack.title}
              </h1>

              <p className="text-xs xs:text-sm sm:text-base md:text-lg text-neutral-300 font-medium truncate max-w-full mt-0.5">
                {currentTrack.artist}
              </p>
            </div>
          ) : null}

          {errorMessage && (
            <div className="mt-2 text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 px-3 py-1.5 rounded-lg">
              {errorMessage}
            </div>
          )}
        </div>
      </div>

      {/* Progress scrubber & Controls */}
      <div
        className="z-10 flex flex-col gap-2 sm:gap-2.5 mt-auto pt-2 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform"
        style={{
          transform: isBottomNavOpen ? 'translateY(-4.75rem)' : 'translateY(0)',
        }}
      >
        <TimelineScrubber disabled={!currentTrack} />
        <Controls />
      </div>
    </div>
  );
});
