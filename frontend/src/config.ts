import { Capacitor } from '@capacitor/core';

/**
 * Sonora API Base Configuration.
 * Handles environment-specific API endpoint resolution:
 * - Desktop Electron (dynamic local FastAPI port via preload bridge)
 * - Android / iOS Mobile (Capacitor native shell)
 * - Production Web
 * - User custom server override
 */

export const getApiBase = (): string => {
  if (typeof window === 'undefined') return 'http://127.0.0.1:8000';

  // 1. User manual override (persisted in localStorage)
  const customUrl = localStorage.getItem('sonora_server_url');
  if (customUrl) return customUrl.replace(/\/+$/, '');

  // 2. Capacitor Android/iOS native runtime detection
  const isCapacitor =
    Capacitor.isNativePlatform() ||
    !!(window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.() ||
    window.location.protocol === 'capacitor:' ||
    (window.location.hostname === 'localhost' && !window.location.port) ||
    ((window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
      window.location.hostname === 'localhost' &&
      typeof (window as unknown as { Capacitor?: unknown }).Capacitor !== 'undefined');

  if (isCapacitor) {
    return 'https://sonora-five-lac.vercel.app';
  }

  // 3. Electron desktop runtime with dynamic backend port
  if (window.electronAPI?.apiBase) {
    return window.electronAPI.apiBase.replace(/\/+$/, '');
  }

  // 4. Web browser running on HTTP/HTTPS
  if (window.location.protocol.startsWith('http')) {
    return '';
  }

  // 5. Fallback
  return 'http://127.0.0.1:8000';
};

export const waitForBackendReady = async (): Promise<boolean> => {
  if (typeof window === 'undefined') return true;
  if (localStorage.getItem('sonora_server_url')) return true;
  if (!window.electronAPI?.waitForBackend) return true;
  try {
    const result = await window.electronAPI.waitForBackend();
    return Boolean(result?.ok);
  } catch {
    return false;
  }
};

export const API_BASE = getApiBase();

export const setApiBase = (url: string) => {
  if (typeof window !== 'undefined') {
    if (url) {
      localStorage.setItem('sonora_server_url', url.replace(/\/+$/, ''));
    } else {
      localStorage.removeItem('sonora_server_url');
    }
    window.location.reload();
  }
};
