'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// The only bridge between the window and the main process. API keys never cross it.
contextBridge.exposeInMainWorld('copilot', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  getMeta: () => ipcRenderer.invoke('meta:get'),
  captureScreen: () => ipcRenderer.invoke('screen:capture'),
  transcribe: (clip) => ipcRenderer.invoke('stt:transcribe', clip),
  ask: (req) => ipcRenderer.invoke('llm:ask', req),
  cancel: (id) => ipcRenderer.invoke('llm:cancel', id),
  exportTranscript: (md) => ipcRenderer.invoke('transcript:export', md),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  close: () => ipcRenderer.invoke('window:close'),
  onDelta: (fn) => {
    const h = (_e, p) => fn(p);
    ipcRenderer.on('llm:delta', h);
    return () => ipcRenderer.removeListener('llm:delta', h);
  },
  onShortcut: (fn) => {
    const h = (_e, action) => fn(action);
    ipcRenderer.on('shortcut', h);
    return () => ipcRenderer.removeListener('shortcut', h);
  },
});
