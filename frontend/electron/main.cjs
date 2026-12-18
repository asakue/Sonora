const { app, BrowserWindow, shell, nativeImage, ipcMain } = require('electron');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');

// Ensure ELECTRON_RUN_AS_NODE is never active
delete process.env.ELECTRON_RUN_AS_NODE;

// Single-instance lock prevents double-clicks from spawning duplicate backends/windows
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

// Windows AppUserModelId for taskbar grouping & icon
if (process.platform === 'win32') {
  app.setAppUserModelId('com.sonora.player');
}
app.setName('Sonora');

// Ensure unified persistent userData directory across all versions/installations/portables
let unifiedUserData = '';
try {
  const appDataRoot = app.getPath('appData');
  unifiedUserData = path.join(appDataRoot, 'Sonora');
  if (!fs.existsSync(unifiedUserData)) {
    fs.mkdirSync(unifiedUserData, { recursive: true });
  }
  app.setPath('userData', unifiedUserData);
} catch {
  unifiedUserData = app.getPath('userData');
}

// Async buffered logger with size cap (never blocks the Electron main thread)
const logFile = path.join(unifiedUserData, 'sonora_desktop.log');
const MAX_LOG_BYTES = 2 * 1024 * 1024;
let logStream = null;
try {
  if (fs.existsSync(logFile) && fs.statSync(logFile).size > MAX_LOG_BYTES) {
    fs.renameSync(logFile, `${logFile}.old`);
  }
  logStream = fs.createWriteStream(logFile, { flags: 'a', encoding: 'utf8' });
  logStream.on('error', () => {
    logStream = null;
  });
} catch {
  logStream = null;
}

function logDesktop(msg) {
  if (!logStream) return;
  try {
    logStream.write(`[${new Date().toISOString()}] ${msg}\n`);
  } catch {}
}

logDesktop('=== Sonora Electron process starting ===');
logDesktop(`execPath: ${process.execPath}, userData: ${unifiedUserData}`);

let mainWindow = null;
let backendProcess = null;
let backendPort = 8000;
let backendOwned = false;
let backendReadyPromise = Promise.resolve({ ok: false, port: 8000, error: 'Not started' });
let isQuitting = false;
let profileWriteChain = Promise.resolve();

function isSafeExternalUrl(url) {
  return typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'));
}

// IPC Handlers for cross-version user profile persistence (async + atomic writes)
ipcMain.handle('get-user-profile', async () => {
  const profilePath = path.join(unifiedUserData, 'user_profile.json');
  const backupPath = path.join(unifiedUserData, 'user_profile.backup.json');
  for (const target of [profilePath, backupPath]) {
    try {
      const content = await fs.promises.readFile(target, 'utf8');
      return JSON.parse(content);
    } catch (err) {
      if (err && err.code !== 'ENOENT') {
        logDesktop(`Error reading ${path.basename(target)}: ${err.message}`);
      }
    }
  }
  return null;
});

ipcMain.handle('save-user-profile', async (_event, profileData) => {
  const task = async () => {
    try {
      const profilePath = path.join(unifiedUserData, 'user_profile.json');
      const backupPath = path.join(unifiedUserData, 'user_profile.backup.json');
      const tmpPath = path.join(unifiedUserData, 'user_profile.json.tmp');
      const raw = JSON.stringify(profileData);

      await fs.promises.writeFile(tmpPath, raw, 'utf8');
      try {
        await fs.promises.access(profilePath);
        await fs.promises.copyFile(profilePath, backupPath);
      } catch {}
      await fs.promises.rename(tmpPath, profilePath);
      return { success: true };
    } catch (err) {
      logDesktop(`Error saving user profile: ${err.message}`);
      return { success: false, error: err.message };
    }
  };
  profileWriteChain = profileWriteChain.then(task, task);
  return profileWriteChain;
});

ipcMain.handle('open-external-url', async (_event, url) => {
  if (isSafeExternalUrl(url)) {
    await shell.openExternal(url);
    return true;
  }
  return false;
});

ipcMain.handle('wait-for-backend', async () => {
  return backendReadyPromise;
});

// Chromium switches to allow media playback without gesture
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-features', 'PreloadMediaEngagementData,MediaEngagementBypassAutoplayPolicies');
app.commandLine.appendSwitch('allow-file-access-from-files');

// Verify whether a port is specifically running the Sonora API backend
function checkBackendHealth(port, timeoutMs = 350) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: '/api/health', timeout: timeoutMs },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(false);
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
          if (body.length > 4096) req.destroy();
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            resolve(parsed && parsed.service === 'Sonora API');
          } catch {
            resolve(false);
          }
        });
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

// Allocate an unused ephemeral TCP port on 127.0.0.1
function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 8000;
      srv.close(() => resolve(port));
    });
  });
}

// Find standalone compiled backend executable (sonora-backend.exe)
function resolveBackendExe() {
  const exeDir = path.dirname(process.execPath);
  const candidates = [
    path.join(process.resourcesPath || '', 'backend', 'sonora-backend.exe'),
    path.join(exeDir, 'resources', 'backend', 'sonora-backend.exe'),
    path.resolve(__dirname, '../../../backend/dist/sonora-backend/sonora-backend.exe'),
    path.resolve(exeDir, '../../../backend/dist/sonora-backend/sonora-backend.exe'),
    path.resolve(process.cwd(), 'backend/dist/sonora-backend/sonora-backend.exe'),
  ];

  for (const c of candidates) {
    if (fs.existsSync(c)) {
      logDesktop(`resolveBackendExe: found ${c}`);
      return c;
    }
  }
  logDesktop('resolveBackendExe: standalone backend not found, will fall back to python');
  return null;
}

// Find backend directory for script mode fallback
function resolveBackendDir() {
  const exeDir = path.dirname(process.execPath);
  const candidates = [
    path.resolve(__dirname, '../../backend'),
    path.resolve(__dirname, '../../../backend'),
    path.resolve(exeDir, '../../../backend'),
    path.resolve(exeDir, '../../backend'),
    path.resolve(exeDir, '../backend'),
    path.resolve(exeDir, 'backend'),
    path.resolve(process.cwd(), 'backend'),
    path.resolve(process.cwd(), '../backend'),
    path.resolve(process.cwd(), '../../backend'),
  ];

  for (const c of candidates) {
    if (fs.existsSync(c) && fs.existsSync(path.join(c, 'run.py'))) {
      logDesktop(`resolveBackendDir: found ${c}`);
      return c;
    }
  }
  return path.resolve(__dirname, '../../backend');
}

// Find Python executable on system or virtualenv for fallback
function resolvePythonPath(backendDir) {
  const commonPaths = [
    path.join(backendDir, '.venv', 'Scripts', 'python.exe'),
    path.join(backendDir, 'venv', 'Scripts', 'python.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python314', 'python.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python313', 'python.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python312', 'python.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python311', 'python.exe'),
    'C:\\Python314\\python.exe',
    'C:\\Python313\\python.exe',
    'C:\\Python312\\python.exe',
    'C:\\Python311\\python.exe',
  ];
  for (const p of commonPaths) {
    if (p && fs.existsSync(p)) {
      logDesktop(`resolvePythonPath: found ${p}`);
      return p;
    }
  }
  return 'python';
}

function attachBackendListeners(proc, state) {
  proc.stdout.on('data', (d) => {
    const text = d.toString().trim();
    if (text) logDesktop(`[Backend stdout] ${text}`);
  });
  proc.stderr.on('data', (d) => {
    const text = d.toString().trim();
    if (text) logDesktop(`[Backend stderr] ${text}`);
  });
  proc.on('error', (err) => {
    logDesktop(`[Backend spawn error] ${err.message}`);
    state.exited = true;
    state.exitError = err.message;
  });
  proc.on('exit', (code, signal) => {
    logDesktop(`[Backend exit] Code: ${code}, Signal: ${signal || 'none'}`);
    state.exited = true;
    state.exitCode = code;
    if (backendProcess === proc) {
      backendProcess = null;
      backendOwned = false;
    }
  });
}

// Start FastAPI backend on the chosen port without blocking UI window creation
async function ensureBackendRunning(port, alreadyRunning) {
  if (alreadyRunning) {
    logDesktop(`ensureBackendRunning: reusing running Sonora backend on port ${port}`);
    return { ok: true, port, apiBase: `http://127.0.0.1:${port}` };
  }

  const backendExe = resolveBackendExe();
  const procState = { exited: false, exitCode: null, exitError: null };
  const childEnv = {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(port),
    SONORA_DATA_DIR: unifiedUserData,
    PYTHONUNBUFFERED: '1',
  };

  try {
    if (backendExe) {
      logDesktop(`Launching standalone backend on 127.0.0.1:${port}: ${backendExe}`);
      backendProcess = spawn(backendExe, [], {
        cwd: path.dirname(backendExe),
        shell: false,
        windowsHide: true,
        env: childEnv,
        stdio: 'pipe',
        detached: false,
      });
    } else {
      const backendDir = resolveBackendDir();
      const pythonCmd = resolvePythonPath(backendDir);
      logDesktop(`Launching python backend on 127.0.0.1:${port}: ${pythonCmd} run.py`);
      backendProcess = spawn(pythonCmd, ['run.py'], {
        cwd: backendDir,
        shell: false,
        windowsHide: true,
        env: { ...childEnv, PYTHONPATH: backendDir },
        stdio: 'pipe',
        detached: false,
      });
    }
    backendOwned = true;
    attachBackendListeners(backendProcess, procState);
  } catch (err) {
    logDesktop(`Failed to spawn backend: ${err.message}`);
    return { ok: false, port, error: err.message };
  }

  // Fast polling loop that exits immediately if the child process crashes
  const startTime = Date.now();
  while (Date.now() - startTime < 15000) {
    if (procState.exited || isQuitting) {
      const reason = procState.exitError || `Backend exited with code ${procState.exitCode}`;
      logDesktop(`ensureBackendRunning: aborting healthcheck — ${reason}`);
      return { ok: false, port, error: reason };
    }
    const healthy = await checkBackendHealth(port, 350);
    if (healthy) {
      logDesktop(`ensureBackendRunning: Backend healthy on port ${port} in ${Date.now() - startTime}ms`);
      return { ok: true, port, apiBase: `http://127.0.0.1:${port}` };
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  logDesktop(`ensureBackendRunning: Backend healthcheck TIMED OUT on port ${port} after 15s`);
  return { ok: false, port, error: 'Backend healthcheck timed out' };
}

function killBackendProcess() {
  if (!backendOwned || !backendProcess) return;
  const proc = backendProcess;
  backendProcess = null;
  backendOwned = false;
  if (proc.killed || !proc.pid) return;

  logDesktop(`Stopping backend process (pid ${proc.pid})...`);
  try {
    proc.kill();
  } catch {}
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/pid', String(proc.pid), '/f', '/t'], {
        windowsHide: true,
        stdio: 'ignore',
        timeout: 2000,
      });
    } catch {}
  }
}

function resolveIconPath() {
  const exeDir = path.dirname(process.execPath);
  const iconCandidates = [
    path.resolve(__dirname, '../dist/favicon.ico'),
    path.resolve(__dirname, '../public/favicon.ico'),
    path.resolve(__dirname, '../../public/favicon.ico'),
    path.resolve(process.resourcesPath || '', 'app.asar/dist/favicon.ico'),
    path.resolve(process.resourcesPath || '', 'app.asar/public/favicon.ico'),
    path.resolve(exeDir, '../../../frontend/public/favicon.ico'),
    path.resolve(process.cwd(), 'dist/favicon.ico'),
    path.resolve(process.cwd(), 'public/favicon.ico'),
  ];

  for (const p of iconCandidates) {
    if (fs.existsSync(p)) {
      return p;
    }
  }
  return null;
}

function resolveDistHtml() {
  const exeDir = path.dirname(process.execPath);
  const candidates = [
    path.resolve(__dirname, '../dist/index.html'),
    path.resolve(process.resourcesPath || '', 'app.asar/dist/index.html'),
    path.resolve(exeDir, 'resources/app.asar/dist/index.html'),
    path.resolve(exeDir, '../../../frontend/dist/index.html'),
    path.resolve(process.cwd(), 'dist/index.html'),
    path.resolve(process.cwd(), 'frontend/dist/index.html'),
  ];

  for (const p of candidates) {
    if (fs.existsSync(p)) {
      logDesktop(`resolveDistHtml: found ${p}`);
      return p;
    }
  }
  logDesktop(`resolveDistHtml: no candidate found`);
  return null;
}

function createWindow(port) {
  const iconFile = resolveIconPath();
  let appIcon = undefined;
  if (iconFile) {
    try {
      appIcon = nativeImage.createFromPath(iconFile);
    } catch {
      appIcon = iconFile;
    }
  }

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1040,
    minHeight: 700,
    title: 'Sonora',
    icon: appIcon || iconFile || undefined,
    autoHideMenuBar: true,
    backgroundColor: '#0a0b0e',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false, // allow local audio streaming & canvas extraction
      allowRunningInsecureContent: true,
      additionalArguments: [`--sonora-api-base=http://127.0.0.1:${port}`],
    },
  });

  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) {
      logDesktop(`[Renderer lvl ${level}] ${message} (${sourceId}:${line})`);
    }
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    logDesktop(`[Renderer did-fail-load] Code: ${errorCode}, ${errorDescription}, URL: ${validatedURL}`);
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const distHtml = resolveDistHtml();

  if (devUrl) {
    logDesktop(`Loading devUrl: ${devUrl}`);
    mainWindow.loadURL(devUrl);
  } else if (distHtml) {
    logDesktop(`Loading file: ${distHtml}`);
    mainWindow.loadFile(distHtml);
  } else {
    logDesktop('Loading fallback URL http://localhost:5173');
    mainWindow.loadURL('http://localhost:5173');
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  logDesktop('app.whenReady triggered');

  // Probe port 8000 quickly for an already-running Sonora API instance; otherwise grab a free ephemeral port
  const sonoraOn8000 = await checkBackendHealth(8000, 180);
  if (sonoraOn8000) {
    backendPort = 8000;
  } else {
    try {
      backendPort = await findFreePort();
    } catch {
      backendPort = 8000;
    }
  }

  // Launch backend and create UI window IN PARALLEL so UI appears immediately
  backendReadyPromise = ensureBackendRunning(backendPort, sonoraOn8000);
  createWindow(backendPort);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow(backendPort);
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  killBackendProcess();
  if (logStream) {
    logStream.end();
    logStream = null;
  }
});

app.on('window-all-closed', () => {
  killBackendProcess();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
