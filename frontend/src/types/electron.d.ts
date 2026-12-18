import type { UserPreferenceProfile } from './userProfile';

export interface BackendReadyResult {
  ok: boolean;
  port: number;
  apiBase?: string;
  error?: string;
}

export interface ElectronAPI {
  getUserProfile: () => Promise<UserPreferenceProfile | null>;
  saveUserProfile: (data: UserPreferenceProfile) => Promise<{ success: boolean; error?: string }>;
  openExternal: (url: string) => Promise<boolean>;
  waitForBackend?: () => Promise<BackendReadyResult>;
  apiBase?: string;
  isElectron?: boolean;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export {};
