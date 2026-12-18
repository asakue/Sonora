import React, { useEffect, useRef, useState } from 'react';
import { useAudioPlayer } from '../../context/AudioPlayerContext';
import {
  DEFAULT_COVER_PALETTE,
  extractPaletteFromImage,
  getCachedCoverPalette,
  type CoverPalette,
} from '../../utils/colorExtractor';

function applyCssPalette(pal: CoverPalette): void {
  const root = document.documentElement.style;
  root.setProperty('--cover-a', pal.coverA);
  root.setProperty('--cover-b', pal.coverB);
  root.setProperty('--cover-c', pal.coverC);
  root.setProperty('--cover-glow', pal.glowColor);
  window.dispatchEvent(new Event('sonora:palette-change'));
}

let cachedNoiseDataUrl: string | null = null;
function getNoiseTileDataUrl(): string {
  if (cachedNoiseDataUrl) return cachedNoiseDataUrl;
  try {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let i = 0; i < data.length; i += 4) {
      const v = (Math.random() * 255) | 0;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    cachedNoiseDataUrl = canvas.toDataURL('image/png');
    return cachedNoiseDataUrl;
  } catch {
    return '';
  }
}

export const AmbientBackdrop: React.FC = React.memo(() => {
  const { currentTrack } = useAudioPlayer();
  const [palette, setPalette] = useState<CoverPalette>(DEFAULT_COVER_PALETTE);
  const [noiseUrl] = useState<string>(() => (typeof document !== 'undefined' ? getNoiseTileDataUrl() : ''));

  // Dual Canvas Crossfader for smooth 1.2s crossfade between album arts
  const canvasRefA = useRef<HTMLCanvasElement | null>(null);
  const canvasRefB = useRef<HTMLCanvasElement | null>(null);
  const activeCanvasRef = useRef<'A' | 'B'>('A');
  const [activeCanvas, setActiveCanvas] = useState<'A' | 'B'>('A');
  const [hasArtwork, setHasArtwork] = useState(false);

  const artworkUrl = currentTrack?.artwork_url || null;

  useEffect(() => {
    let isMounted = true;

    if (!artworkUrl) {
      setPalette(DEFAULT_COVER_PALETTE);
      applyCssPalette(DEFAULT_COVER_PALETTE);
      setHasArtwork(false);
      return;
    }

    const cachedPal = getCachedCoverPalette(artworkUrl);
    if (cachedPal) {
      setPalette(cachedPal);
      applyCssPalette(cachedPal);
    }

    // Load artwork ONCE and reuse it for both palette extraction and blurred canvas backdrop
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!isMounted) return;

      const pal = cachedPal ?? extractPaletteFromImage(img, artworkUrl);
      if (!cachedPal) {
        setPalette(pal);
        applyCssPalette(pal);
      }

      const nextSlot: 'A' | 'B' = activeCanvasRef.current === 'A' ? 'B' : 'A';
      const targetCanvas = nextSlot === 'A' ? canvasRefA.current : canvasRefB.current;
      if (!targetCanvas) return;
      const ctx = targetCanvas.getContext('2d');
      if (!ctx) return;

      const size = 96;
      ctx.clearRect(0, 0, size, size);

      // Pre-bake blur, saturation, and brightness into the 96x96 bitmap once (zero per-frame GPU filter overhead)
      try {
        ctx.filter = 'blur(6px) saturate(2.2) brightness(0.95)';
      } catch {
        // fallback if canvas filter unsupported
      }
      ctx.drawImage(img, -8, -8, size + 16, size + 16);
      try {
        ctx.filter = 'none';
      } catch {}

      activeCanvasRef.current = nextSlot;
      setActiveCanvas(nextSlot);
      setHasArtwork(true);
    };
    img.onerror = () => {
      if (isMounted) setHasArtwork(false);
    };
    img.src = artworkUrl;

    return () => {
      isMounted = false;
      img.onload = null;
      img.onerror = null;
    };
  }, [artworkUrl]);

  return (
    <div
      className="fixed inset-0 pointer-events-none z-0 overflow-hidden select-none"
      style={{ contain: 'strict', transform: 'translateZ(0)' }}
    >
      {/* 1. Deep Cosmic Foundation Layer */}
      <div
        className="absolute inset-0 transition-opacity duration-1000 ease-out"
        style={{
          background: `radial-gradient(ellipse at 50% 30%, ${palette.coverA}40 0%, #0a0b10 80%)`,
        }}
      />

      {/* 2. Pre-blurred Dual-Crossfade Canvas (no live CSS filter) */}
      <canvas
        ref={canvasRefA}
        width={96}
        height={96}
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-1000 ease-in-out ${
          hasArtwork && activeCanvas === 'A' ? 'opacity-80' : 'opacity-0'
        }`}
        style={{ transform: 'translateZ(0) scale(1.3)' }}
      />
      <canvas
        ref={canvasRefB}
        width={96}
        height={96}
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-1000 ease-in-out ${
          hasArtwork && activeCanvas === 'B' ? 'opacity-80' : 'opacity-0'
        }`}
        style={{ transform: 'translateZ(0) scale(1.3)' }}
      />

      {/* 3. Four Organic Aurora Nebulas */}
      <div
        className="absolute -top-[15%] -right-[30%] md:-top-[20%] md:-right-[15%] w-[650px] md:w-[950px] h-[650px] md:h-[900px] rounded-full opacity-60 pointer-events-none"
        style={{
          background: `radial-gradient(circle at 60% 40%, ${palette.coverB}, transparent 70%)`,
        }}
      />
      <div
        className="absolute -bottom-[20%] -left-[20%] md:-bottom-[25%] md:-left-[15%] w-[700px] md:w-[1050px] h-[700px] md:h-[950px] rounded-full opacity-55 pointer-events-none"
        style={{
          background: `radial-gradient(circle at 40% 60%, ${palette.coverA}, transparent 72%)`,
        }}
      />
      <div
        className="absolute top-[20%] left-[10%] md:left-[15%] w-[500px] md:w-[750px] h-[500px] md:h-[750px] rounded-full opacity-45 pointer-events-none"
        style={{
          background: `radial-gradient(circle, ${palette.coverC}, transparent 65%)`,
        }}
      />
      <div
        className="absolute bottom-[5%] right-[5%] md:right-[10%] w-[550px] md:w-[800px] h-[550px] md:h-[750px] rounded-full opacity-40 pointer-events-none"
        style={{
          background: `radial-gradient(circle, ${palette.glowColor}, transparent 65%)`,
        }}
      />

      {/* 4. Pre-baked 128x128 Film Grain Tile (replaces costly full-screen SVG feTurbulence) */}
      {noiseUrl && (
        <div
          className="hidden md:block absolute inset-0 w-full h-full opacity-[0.035] pointer-events-none"
          style={{
            backgroundImage: `url(${noiseUrl})`,
            backgroundRepeat: 'repeat',
          }}
        />
      )}

      {/* 5. Center & Bottom Vignette Mask */}
      <div className="absolute inset-0 bg-gradient-to-t from-[#0a0b10]/85 via-transparent to-[#0a0b10]/30" />
    </div>
  );
});
