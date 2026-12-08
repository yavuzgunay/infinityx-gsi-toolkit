const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("toolkit", {
  detectDevice: () => ipcRenderer.invoke("detect-device"),
  fetchRelease: () => ipcRenderer.invoke("fetch-release"),
  startUpdate: (opts) => ipcRenderer.invoke("start-update", opts),
  refreshIntegrity: (serial) => ipcRenderer.invoke("refresh-integrity", serial),
  fanControl: (opts) => ipcRenderer.invoke("fan-control", opts),
  enableTriggers: (serial) => ipcRenderer.invoke("enable-triggers", serial),
  rebootDevice: (opts) => ipcRenderer.invoke("reboot-device", opts),
  openDownloads: () => ipcRenderer.invoke("open-downloads"),
  pickBootImage: () => ipcRenderer.invoke("pick-boot-image"),
  installMagisk: (opts) => ipcRenderer.invoke("install-magisk", opts),
  uninstallMagisk: (opts) => ipcRenderer.invoke("uninstall-magisk", opts),
  onLog: (cb) => ipcRenderer.on("log-event", (_e, data) => cb(data)),
  onProgress: (cb) => ipcRenderer.on("progress-event", (_e, data) => cb(data)),
});
