"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const modApi = {
  getInfo: () => ipcRenderer.invoke("mod:get-info"),
  getConfig: () => ipcRenderer.invoke("mod:get-config"),
  setConfig: (patch) => ipcRenderer.invoke("mod:set-config", patch),
  relaunch: () => ipcRenderer.invoke("mod:relaunch"),
  onConfigChanged: (cb) => {
    const handler = (_event, next) => cb(next);
    ipcRenderer.on("mod:config-changed", handler);
    return () => ipcRenderer.removeListener("mod:config-changed", handler);
  },
  getTelemetryStats: () => ipcRenderer.invoke("mod:telemetry:stats"),
  clearTelemetryQueue: () => ipcRenderer.invoke("mod:telemetry:clear-queue"),
  onTelemetryStats: (cb) => {
    const handler = (_event, stats) => cb(stats);
    ipcRenderer.on("mod:telemetry-stats", handler);
    return () => ipcRenderer.removeListener("mod:telemetry-stats", handler);
  }
};

try {
  contextBridge.exposeInMainWorld("typeMod", modApi);
} catch (err) {
  console.error("[TypeMod] Failed to expose window.typeMod:", err);
}
