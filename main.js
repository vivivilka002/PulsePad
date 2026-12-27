'use strict';

const {
  app, BrowserWindow, ipcMain, protocol, shell, Menu, Tray,
  globalShortcut, nativeImage, screen, session, dialog,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = fs.promises;
const crypto = require('node:crypto');

const APP_NAME = 'PulsePad';
app.setName(APP_NAME);
app.setAppUserModelId('com.pulsepad.studio');

// Audio must be able to start without a click and keep running when the window
// is hidden to the tray, so both switches are set before the app is ready.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

const SRC_DIR = path.join(__dirname, 'src');
let MEDIA_DIR = '';
let STATE_FILE = '';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm',
  '.aif': 'audio/aiff',
  '.aiff': 'audio/aiff',
};

const AUDIO_EXT = new Set([
  '.mp3', '.wav', '.ogg', '.oga', '.m4a', '.aac', '.flac', '.opus', '.webm', '.aif', '.aiff',
]);
const MAX_SOUND_BYTES = 200 * 1024 * 1024;
const ALLOWED_URLS = new Set([
  'https://vb-audio.com/Cable/',
  'ms-settings:sound',
  'ms-settings:privacy-microphone',
]);

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'pulse',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

let mainWindow = null;
let tray = null;
let isQuitting = false;
let closeToTray = false;
let saveChain = Promise.resolve();

function safeJoin(base, rel) {
  const baseResolved = path.resolve(base);
  const abs = path.resolve(baseResolved, rel);
  if (abs !== baseResolved && !abs.startsWith(baseResolved + path.sep)) return null;
  return abs;
}

function registerProtocol() {
  protocol.handle('pulse', async (request) => {
    try {
      const url = new URL(request.url);
      let base;
      if (url.host === 'app') base = SRC_DIR;
      else if (url.host === 'media') base = MEDIA_DIR;
      else return new Response('Not found', { status: 404 });

      let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      if (url.host === 'app' && !rel) rel = 'index.html';
      if (!rel) return new Response('Not found', { status: 404 });

      const abs = safeJoin(base, rel);
      if (!abs) return new Response('Forbidden', { status: 403 });

      const data = await fsp.readFile(abs);
      const ext = path.extname(abs).toLowerCase();
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          'content-type': MIME[ext] || 'application/octet-stream',
          'cache-control': url.host === 'app' ? 'no-cache' : 'public, max-age=3600',
          'x-content-type-options': 'nosniff',
          'access-control-allow-origin': '*',
        },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function createWindow() {
  const display = screen.getPrimaryDisplay();
  const area = display.workAreaSize;
  const scale = display.scaleFactor || 1;
  const width = Math.min(1500 * Math.min(scale, 1.25), Math.max(1120, area.width - 56));
  const height = Math.min(950 * Math.min(scale, 1.25), Math.max(700, area.height - 56));

  mainWindow = new BrowserWindow({
    width: Math.round(width),
    height: Math.round(height),
    minWidth: 1100,
    minHeight: 690,
    show: false,
    frame: false,
    center: true,
    backgroundColor: '#051642',
    title: APP_NAME,
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (!mainWindow) return;
    mainWindow.show();
    if (process.argv.includes('--dev')) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });

  const emitMaximized = () => sendToRenderer('window:maximized', mainWindow ? mainWindow.isMaximized() : false);
  mainWindow.on('maximize', emitMaximized);
  mainWindow.on('unmaximize', emitMaximized);
  mainWindow.on('restore', emitMaximized);

  mainWindow.on('close', (event) => {
    if (closeToTray && !isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('pulse://app/')) event.preventDefault();
  });

  mainWindow.loadURL('pulse://app/index.html');
}

function createTray() {
  try {
    const iconPath = path.join(__dirname, 'assets', 'tray.png');
    let image = nativeImage.createFromPath(iconPath);
    if (image.isEmpty()) return;
    image = image.resize({ width: 16, height: 16, quality: 'best' });
    tray = new Tray(image);
    tray.setToolTip('PulsePad — soundpad and virtual microphone');
    const menu = Menu.buildFromTemplate([
      { label: 'Open PulsePad', click: showWindow },
      { label: 'Stop all sounds', click: () => sendToRenderer('app:stop-all') },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
    tray.on('click', showWindow);
    tray.on('double-click', showWindow);
  } catch (error) {
    console.warn('Tray is unavailable:', error.message);
  }
}

function setupPermissions() {
  const ses = session.defaultSession;
  const allowed = new Set([
    'media', 'audioCapture', 'speaker-selection', 'clipboard-sanitized-write', 'fullscreen',
  ]);
  ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
    if (permission === 'media') {
      const types = (details && details.mediaTypes) || [];
      callback(types.length === 0 || types.includes('audio'));
      return;
    }
    callback(allowed.has(permission));
  });
  ses.setPermissionCheckHandler((_wc, permission) => {
    if (permission === 'media' || permission === 'audioCapture') return true;
    return allowed.has(permission);
  });
}

function setupIpc() {
  ipcMain.handle('window:minimize', () => {
    if (mainWindow) mainWindow.minimize();
    return true;
  });
  ipcMain.handle('window:toggle-maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  ipcMain.handle('window:close', () => {
    if (mainWindow) mainWindow.close();
    return true;
  });
  ipcMain.handle('window:is-maximized', () => (mainWindow ? mainWindow.isMaximized() : false));

  ipcMain.handle('store:load', async () => {
    try {
      const raw = await fsp.readFile(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  });
  ipcMain.handle('store:save', async (_event, data) => {
    if (!data || typeof data !== 'object') return false;
    const json = JSON.stringify(data, null, 2);
    saveChain = saveChain
      .then(async () => {
        await fsp.mkdir(path.dirname(STATE_FILE), { recursive: true });
        const tmp = `${STATE_FILE}.tmp`;
        await fsp.writeFile(tmp, json, 'utf8');
        try {
          await fsp.rename(tmp, STATE_FILE);
        } catch {
          await fsp.writeFile(STATE_FILE, json, 'utf8');
          await fsp.unlink(tmp).catch(() => {});
        }
      })
      .catch((error) => console.error('Failed to save state:', error.message));
    await saveChain;
    return true;
  });

  ipcMain.handle('library:pick-files', async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose audio for PulsePad',
        buttonLabel: 'Open',
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: 'Audio files', extensions: ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'webm', 'aif', 'aiff'] },
          { name: 'All files', extensions: ['*'] },
        ],
      });
      if (result.canceled || !result.filePaths || !result.filePaths.length) {
        return { canceled: true, paths: [] };
      }
      return { canceled: false, paths: result.filePaths };
    } catch (error) {
      return { canceled: true, paths: [], error: error.message || String(error) };
    }
  });

  ipcMain.handle('library:import-paths', async (_event, payload = {}) => {
    const paths = Array.isArray(payload.paths) ? payload.paths.slice(0, 80) : [];
    const imported = [];
    const errors = [];
    await fsp.mkdir(MEDIA_DIR, { recursive: true });
    for (const filePath of paths) {
      const name = typeof filePath === 'string' ? path.basename(filePath) : 'file';
      try {
        if (typeof filePath !== 'string' || !filePath) throw Object.assign(new Error('bad_path'), { code: 'bad_path' });
        const stat = await fsp.stat(filePath);
        if (!stat.isFile()) {
          errors.push({ name, error: 'not_a_file' });
          continue;
        }
        const ext = path.extname(filePath).toLowerCase();
        if (!AUDIO_EXT.has(ext)) {
          errors.push({ name, error: 'unsupported' });
          continue;
        }
        if (stat.size > MAX_SOUND_BYTES) {
          errors.push({ name, error: 'too_large' });
          continue;
        }
        if (stat.size === 0) {
          errors.push({ name, error: 'empty' });
          continue;
        }
        const id = crypto.randomUUID();
        const file = `${id}${ext}`;
        await fsp.copyFile(filePath, path.join(MEDIA_DIR, file));
        imported.push({ id, file, originalName: name, size: stat.size });
      } catch (error) {
        errors.push({ name, error: (error && error.code) || 'read_error' });
      }
    }
    return { imported, errors };
  });

  ipcMain.handle('library:import-buffer', async (_event, payload = {}) => {
    let name = typeof payload.name === 'string' ? payload.name : 'sound.wav';
    const ext = path.extname(name).toLowerCase();
    if (!AUDIO_EXT.has(ext)) return { error: 'unsupported' };
    if (!payload.data) return { error: 'empty' };
    const buffer = Buffer.from(payload.data);
    if (buffer.length === 0) return { error: 'empty' };
    if (buffer.length > MAX_SOUND_BYTES) return { error: 'too_large' };
    await fsp.mkdir(MEDIA_DIR, { recursive: true });
    const id = crypto.randomUUID();
    const file = `${id}${ext}`;
    await fsp.writeFile(path.join(MEDIA_DIR, file), buffer);
    return { imported: { id, file, originalName: path.basename(name), size: buffer.length } };
  });

  ipcMain.handle('library:remove-file', async (_event, payload = {}) => {
    const file = typeof payload.file === 'string' ? payload.file : '';
    if (!file || path.basename(file) !== file) return false;
    const abs = safeJoin(MEDIA_DIR, file);
    if (!abs) return false;
    try {
      await fsp.unlink(abs);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('library:open-folder', async () => {
    await fsp.mkdir(MEDIA_DIR, { recursive: true });
    const error = await shell.openPath(MEDIA_DIR);
    return error || '';
  });

  ipcMain.handle('hotkeys:register', (_event, items = []) => {
    globalShortcut.unregisterAll();
    const registered = [];
    const failed = [];
    const list = Array.isArray(items) ? items.slice(0, 60) : [];
    for (const item of list) {
      if (!item || typeof item.accelerator !== 'string' || !item.accelerator) continue;
      try {
        if (globalShortcut.isRegistered(item.accelerator)) {
          failed.push({ id: item.id, accelerator: item.accelerator, reason: 'duplicate' });
          continue;
        }
        const ok = globalShortcut.register(item.accelerator, () => {
          sendToRenderer('hotkey:pressed', { id: item.id, accelerator: item.accelerator });
        });
        if (ok) registered.push({ id: item.id, accelerator: item.accelerator });
        else failed.push({ id: item.id, accelerator: item.accelerator, reason: 'busy' });
      } catch (error) {
        failed.push({ id: item.id, accelerator: item.accelerator, reason: error.message });
      }
    }
    return { registered, failed };
  });

  ipcMain.handle('hotkeys:unregister', () => {
    globalShortcut.unregisterAll();
    return true;
  });

  ipcMain.handle('app:open-external', async (_event, url) => {
    if (typeof url !== 'string' || !ALLOWED_URLS.has(url)) return false;
    await shell.openExternal(url);
    return true;
  });

  ipcMain.handle('app:get-info', () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    userData: app.getPath('userData'),
    soundsDir: MEDIA_DIR,
  }));

  ipcMain.handle('app:set-close-to-tray', (_event, value) => {
    closeToTray = !!value;
    return closeToTray;
  });

  ipcMain.handle('app:set-background', (_event, color) => {
    if (mainWindow && !mainWindow.isDestroyed() && /^#[0-9a-fA-F]{6}$/.test(String(color))) {
      mainWindow.setBackgroundColor(String(color));
    }
    return true;
  });

  ipcMain.handle('cable:install', async () => {
    if (process.env.PULSEPAD_TEST === '1') return { ok: false, error: 'test-mode' };
    try {
      const { installVBCable } = require('./installer.js');
      await installVBCable();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message || String(error) };
    }
  });
}

if (gotLock) {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    MEDIA_DIR = path.join(app.getPath('userData'), 'sounds');
    STATE_FILE = path.join(app.getPath('userData'), 'pulsepad-state.json');
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    Menu.setApplicationMenu(null);
    registerProtocol();
    setupPermissions();
    setupIpc();
    createWindow();
    createTray();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else showWindow();
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
