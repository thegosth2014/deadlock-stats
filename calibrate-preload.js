const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('calib', {
  get: () => ipcRenderer.invoke('calib:get'),
  open: () => ipcRenderer.invoke('calib:open'),
  detect: (regions) => ipcRenderer.invoke('calib:detect', regions),
  save: (regions) => ipcRenderer.invoke('calib:save', regions),
  cancel: () => ipcRenderer.send('calib:cancel'),
});
