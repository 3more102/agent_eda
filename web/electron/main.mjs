import { app, BrowserWindow, dialog } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startBundledDashboard } from "./dashboard-backend.mjs";

const windowIconPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "icon.ico");

app.setName("Agent EDA");
app.setAppUserModelId("com.agenteda.desktop");

const devServerUrl =
  process.env.HERMES_WEB_DEV_SERVER ?? "http://127.0.0.1:5173";
let dashboardUrl = devServerUrl;
let dashboardBackend;
let dashboardReady = false;
let isQuitting = false;

async function createWindow(url) {
  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 900,
    minHeight: 640,
    title: "Agent EDA",
    icon: windowIconPath,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const allowedOrigin = new URL(url).origin;
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    let targetOrigin;
    try {
      targetOrigin = new URL(url).origin;
    } catch {
      event.preventDefault();
      return;
    }
    if (targetOrigin !== allowedOrigin) {
      event.preventDefault();
    }
  });

  await window.loadURL(url);
}

function showStartupError(error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Could not start Agent EDA: ${message}`);
  dialog.showErrorBox("Agent EDA could not start", message);
  app.quit();
}

app.whenReady().then(async () => {
  try {
    if (app.isPackaged) {
      dashboardBackend = startBundledDashboard({
        resourcesPath: process.resourcesPath,
        userDataPath: app.getPath("userData"),
      });
      dashboardBackend.child.once("exit", (code, signal) => {
        if (isQuitting || !dashboardReady) return;
        const reason = signal ? `signal ${signal}` : `exit code ${code}`;
        dialog.showErrorBox(
          "Agent EDA backend stopped",
          `The dashboard backend stopped unexpectedly (${reason}). Restart Agent EDA to try again.`,
        );
        app.quit();
      });
      dashboardUrl = await dashboardBackend.ready;
      dashboardReady = true;
    }

    await createWindow(dashboardUrl);
  } catch (error) {
    if (!isQuitting) showStartupError(error);
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow(dashboardUrl).catch(showStartupError);
    }
  });
});

app.on("before-quit", () => {
  isQuitting = true;
  if (dashboardBackend?.child.exitCode === null) {
    dashboardBackend.child.kill();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
