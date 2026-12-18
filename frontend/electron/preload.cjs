const { contextBridge, ipcRenderer } = require('electron');

const apiBaseArg = process.argv.find((arg) => arg.startsWith('--sonora-api-base='));
const apiBase = apiBaseArg ? apiBaseArg.slice('--sonora-api-base='.length) : 'http://127.0.0.1:8000';

contextBridge.exposeInMainWorld('electronAPI', {
  getUserProfile: () => ipcRenderer.invoke('get-user-profile'),
  saveUserProfile: (data) => ipcRenderer.invoke('save-user-profile', data),
  openExternal: (url) => ipcRenderer.invoke('open-external-url', url),
  waitForBackend: () => ipcRenderer.invoke('wait-for-backend'),
  apiBase,
  isElectron: true,
});
