'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

function on(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('pulse', {
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
    onMaximized: (callback) => on('window:maximized', callback),
  },
  store: {
    load: () => ipcRenderer.invoke('store:load'),
    save: (data) => ipcRenderer.invoke('store:save', data),
  },
  library: {
    pickFiles: () => ipcRenderer.invoke('library:pick-files'),
    importPaths: (paths) => ipcRenderer.invoke('library:import-paths', { paths }),
    importBuffer: (name, data) => ipcRenderer.invoke('library:import-buffer', { name, data }),
    removeFile: (file) => ipcRenderer.invoke('library:remove-file', { file }),
    openFolder: () => ipcRenderer.invoke('library:open-folder'),
    pathForFile: (file) => {
      try {
        return webUtils.getPathForFile(file) || '';
      } catch {
        return '';
      }
    },
  },
  hotkeys: {
    register: (items) => ipcRenderer.invoke('hotkeys:register', items),
    unregister: () => ipcRenderer.invoke('hotkeys:unregister'),
    onPressed: (callback) => on('hotkey:pressed', callback),
  },
  app: {
    openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
    getInfo: () => ipcRenderer.invoke('app:get-info'),
    setCloseToTray: (value) => ipcRenderer.invoke('app:set-close-to-tray', value),
    setBackgroundColor: (color) => ipcRenderer.invoke('app:set-background', color),
    installCable: () => ipcRenderer.invoke('cable:install'),
    testMode: process.env.PULSEPAD_TEST === '1',
    onStopAll: (callback) => on('app:stop-all', callback),
  },
});
