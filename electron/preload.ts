import { contextBridge, ipcRenderer } from "electron";
import { createDesktopPreloadBridge } from "./desktop/desktopPreload";
import { createVisionPreloadBridge } from "./vision/visionPreload";

createDesktopPreloadBridge(contextBridge, ipcRenderer);
createVisionPreloadBridge(contextBridge, ipcRenderer);
