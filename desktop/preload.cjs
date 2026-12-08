"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("orderflowDesktop", {
  installUpdate: (downloadUrl) => ipcRenderer.invoke("orderflow:install-update", downloadUrl),
  openExternal: (url) => ipcRenderer.invoke("orderflow:open-external", url),
  getInfo: () => ipcRenderer.invoke("orderflow:get-info"),
});
