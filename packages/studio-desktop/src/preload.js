/**
 * Electron preload — exposes safe IPC bridge ke renderer (web studio).
 * contextBridge memastikan renderer tidak punya akses ke Node.js API langsung.
 */
const { contextBridge, ipcRenderer } = require("electron")

contextBridge.exposeInMainWorld("studioDesktop", {
  /** Get current project directory path */
  getProjectPath: () => ipcRenderer.invoke("get-project-path"),

  /** Open native file picker, return selected path or null */
  openFilePicker: () => ipcRenderer.invoke("open-file-picker"),

  /** Switch to a different project */
  changeProject: (projectPath) => ipcRenderer.invoke("change-project", projectPath),

  /** Check if running in Electron (vs browser) */
  isElectron: true,

  /** Platform: darwin | win32 | linux */
  platform: process.platform,
})
