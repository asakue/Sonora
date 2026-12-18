import React, { useEffect, useRef } from 'react';
import { useAudioPlayer } from '../../context/AudioPlayerContext';

interface VisualizerProps {
  className?: string;
  barsCount?: number;
}

function parseHexToHsl(hex: string): [number, number, number] {
  let clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    clean = clean
      .split('')
      .map((c) => c + c)
      .join('');
  }
  const num = parseInt(clean, 16);
  if (isNaN(num)) return [0.68, 0.75, 0.55];
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;

  const rN = r / 255;
  const gN = g / 255;
  const bN = b / 255;
  const max = Math.max(rN, gN, bN);
  const min = Math.min(rN, gN, bN);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rN:
        h = (gN - bN) / d + (gN < bN ? 6 : 0);
        break;
      case gN:
        h = (bN - rN) / d + 2;
        break;
      case bN:
        h = (rN - gN) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue2rgb = (p: number, q: number, t: number) => {
    let tN = t;
    if (tN < 0) tN += 1;
    if (tN > 1) tN -= 1;
    if (tN < 1 / 6) return p + (q - p) * 6 * tN;
    if (tN < 1 / 2) return q;
    if (tN < 2 / 3) return p + (q - p) * (2 / 3 - tN) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const r = Math.round(hue2rgb(p, q, h + 1 / 3) * 255);
  const g = Math.round(hue2rgb(p, q, h) * 255);
  const b = Math.round(hue2rgb(p, q, h - 1 / 3) * 255);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function getMonochromaticGradient(baseHex: string): { bottom: string; top: string } {
  const [h, s, l] = parseHexToHsl(baseHex);
  const bottomL = Math.max(0.35, Math.min(0.5, l * 0.85));
  const bottomS = Math.min(1.0, Math.max(0.7, s * 1.15));
  const bottom = hslToHex(h, bottomS, bottomL);

  const topL = Math.min(0.85, Math.max(0.68, l * 1.35 + 0.12));
  const topS = Math.min(1.0, Math.max(0.55, s * 0.95));
  const top = hslToHex(h, topS, topL);

  return { bottom, top };
}

export const Visualizer: React.FC<VisualizerProps> = ({ className = '', barsCount = 28 }) => {
  const { isPlaying, getFrequencyData } = useAudioPlayer();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const smoothedHeights = useRef<number[]>(new Array(barsCount).fill(4));

  const monoGradientRef = useRef<{ bottom: string; top: string }>({
    bottom: '#4f46e5',
    top: '#c7d2fe',
  });
  const cachedCanvasGradRef = useRef<{
    bottom: string;
    top: string;
    height: number;
    grad: CanvasGradient | null;
  }>({ bottom: '', top: '', height: 0, grad: null });

  // React to cover palette updates via custom event instead of polling every second
  useEffect(() => {
    const updateColors = () => {
      try {
        const style = getComputedStyle(document.documentElement);
        const coverColor = style.getPropertyValue('--cover-b').trim() || '#6366f1';
        monoGradientRef.current = getMonochromaticGradient(coverColor);
      } catch {}
    };
    updateColors();
    window.addEventListener('sonora:palette-change', updateColors);
    return () => {
      window.removeEventListener('sonora:palette-change', updateColors);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (smoothedHeights.current.length !== barsCount) {
      smoothedHeights.current = new Array(barsCount).fill(4);
    }

    const getSharedGradient = (height: number): CanvasGradient => {
      const { bottom, top } = monoGradientRef.current;
      const cached = cachedCanvasGradRef.current;
      if (cached.grad && cached.bottom === bottom && cached.top === top && cached.height === height) {
        return cached.grad;
      }
      const grad = ctx.createLinearGradient(0, height, 0, 0);
      grad.addColorStop(0, bottom);
      grad.addColorStop(1, top);
      cachedCanvasGradRef.current = { bottom, top, height, grad };
      return grad;
    };

    const drawFrame = () => {
      const width = canvas.width;
      const height = canvas.height;
      ctx.clearRect(0, 0, width, height);

      const freqData = isPlaying ? getFrequencyData() : null;
      const gap = 3;
      const barWidth = Math.max(3, (width - gap * (barsCount - 1)) / barsCount);
      const radius = barWidth / 2;

      // One shared gradient object per frame instead of barsCount allocations per frame
      ctx.fillStyle = getSharedGradient(height);

      for (let i = 0; i < barsCount; i++) {
        let targetHeight = 4;

        if (freqData && isPlaying) {
          const dataIdx = Math.floor((i / barsCount) * (freqData.length * 0.75));
          const val = freqData[dataIdx] || 0;
          targetHeight = Math.max(4, (val / 255) * (height - 8));
        }

        const prevH = smoothedHeights.current[i] ?? 4;
        const nextH =
          targetHeight > prevH
            ? prevH + (targetHeight - prevH) * 0.38
            : prevH + (targetHeight - prevH) * 0.12;
        smoothedHeights.current[i] = nextH;

        const x = i * (barWidth + gap);
        const y = height - nextH;

        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(x, y, barWidth, nextH, radius);
        } else {
          ctx.moveTo(x + radius, y);
          ctx.lineTo(x + barWidth - radius, y);
          ctx.quadraticCurveTo(x + barWidth, y, x + barWidth, y + radius);
          ctx.lineTo(x + barWidth, height - radius);
          ctx.quadraticCurveTo(x + barWidth, height, x + barWidth - radius, height);
          ctx.lineTo(x + radius, height);
          ctx.quadraticCurveTo(x, height, x, height - radius);
          ctx.lineTo(x, y + radius);
          ctx.quadraticCurveTo(x, y, x + radius, y);
          ctx.closePath();
        }
        ctx.fill();
      }
    };

    const startLoop = () => {
      if (animFrameRef.current !== null) return;
      const tick = () => {
        if (document.hidden || !isPlaying) {
          animFrameRef.current = null;
          return;
        }
        drawFrame();
        animFrameRef.current = requestAnimationFrame(tick);
      };
      animFrameRef.current = requestAnimationFrame(tick);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (animFrameRef.current !== null) {
          cancelAnimationFrame(animFrameRef.current);
          animFrameRef.current = null;
        }
      } else if (isPlaying) {
        startLoop();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    if (isPlaying && !document.hidden) {
      drawFrame();
      startLoop();
    } else {
      smoothedHeights.current.fill(4);
      drawFrame();
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
    };
  }, [isPlaying, getFrequencyData, barsCount]);

  return (
    <div className={`relative flex items-center justify-center ${className}`}>
      <canvas ref={canvasRef} width={320} height={120} className="w-full h-full max-h-[150px]" />
    </div>
  );
};
