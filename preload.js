const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openFolderDialog: () => ipcRenderer.invoke('dialog:openFolder'),
  listFolder: (p) => ipcRenderer.invoke('fs:listFolder', p),
  readFile: (p) => ipcRenderer.invoke('fs:readFile', p),
  writeFile: (p, c) => ipcRenderer.invoke('fs:writeFile', p, c),
  stat: (p) => ipcRenderer.invoke('fs:stat', p),
  zoomIn: () => ipcRenderer.invoke('win:zoomIn'),
  zoomOut: () => ipcRenderer.invoke('win:zoomOut'),
  zoomReset: () => ipcRenderer.invoke('win:zoomReset'),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url)
});