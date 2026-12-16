const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dropprint', {
  getConfig: () => ipcRenderer.invoke('get-config'),
  getPrinters: () => ipcRenderer.invoke('get-printers'),
  addBox: () => ipcRenderer.invoke('add-box'),
  removeBox: (boxId) => ipcRenderer.invoke('remove-box', boxId),
  setBoxPrinter: (boxId, printerName) => ipcRenderer.invoke('set-box-printer', boxId, printerName),
  chooseFile: () => ipcRenderer.invoke('choose-file'),
  printFile: (boxId, filePath) => ipcRenderer.invoke('print-file', boxId, filePath)
});
