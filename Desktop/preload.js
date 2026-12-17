const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tokenBar', {
  refresh: (period, rolling) => ipcRenderer.send('refresh', period, rolling),
  onUsage: callback => ipcRenderer.on('usage', (_, data) => callback(data)),
  onFailure: callback => ipcRenderer.on('failed', callback),
  rendered: () => ipcRenderer.send('rendered'),
  quit: () => ipcRenderer.send('quit')
});
