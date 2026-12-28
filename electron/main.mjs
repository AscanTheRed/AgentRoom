// Electron desktop entry point for AgentRoom.
// Runs the bundled Nitro + PGlite server using Electron's embedded Node runtime
// (ELECTRON_RUN_AS_NODE=1) and stays alive in the system tray when the window is closed.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, Menu, nativeImage, shell, Tray } from "electron";
import {
  buildAppUrl,
  chooseServerPort,
  classifyNavigationAction,
  createTrayMenuSpec,
  DEFAULT_HOST,
  parseRequestedPort,
  resolveDataDir,
  resolveRuntimePaths,
} from "./helpers.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

let mainWindow = null;
let tray = null;
let serverProcess = null;
let serverPort = parseRequestedPort();
let dataDir = "";
let isQuitting = false;
let shownTrayHint = false;
let recentServerStderr = "";

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

function getAssetPath(filename) {
  return path.join(__dirname, "assets", filename);
}

function createAppIcon() {
  const iconFile = process.platform === "win32" ? "icon.ico" : "icon.png";
  const image = nativeImage.createFromPath(getAssetPath(iconFile));
  return image.isEmpty() ? nativeImage.createFromPath(getAssetPath("icon.png")) : image;
}

function createTrayIcon() {
  const size = process.platform === "darwin" ? 18 : 32;
  const base = nativeImage.createFromPath(getAssetPath("tray-icon.png"));
  if (base.isEmpty()) return createAppIcon().resize({ width: size, height: size });
  return base.resize({ width: size, height: size });
}

function loadingPageDataUrl() {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>AgentRoom</title>
<style>
  html, body { margin: 0; height: 100%; background: #090a0d; color: #f2f3f5; font-family: system-ui, -apple-system, sans-serif; }
  body { display: grid; place-items: center; }
  .wrap { text-align: center; padding: 24px; }
  .dot { width: 12px; height: 12px; border-radius: 999px; background: #c6f432; margin: 0 auto 14px; animation: pulse 1.2s ease-in-out infinite; }
  h1 { font-size: 18px; font-weight: 600; margin: 0 0 6px; }
  p { font-size: 13px; color: #9aa0aa; margin: 0; }
  @keyframes pulse { 0%, 100% { opacity: 0.35; transform: scale(0.9); } 50% { opacity: 1; transform: scale(1.1); } }
</style>
</head>
<body>
  <div class="wrap">
    <div class="dot"></div>
    <h1>Starting AgentRoom…</h1>
    <p>Preparing your local workspace and database</p>
  </div>
</body>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

async function waitForServer(port, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  const probeUrl = buildAppUrl(port, "/manifest.webmanifest");
  while (Date.now() < deadline) {
    if (serverProcess && serverProcess.exitCode !== null) {
      throw new Error(
        `AgentRoom server exited early with code ${serverProcess.exitCode}.${recentServerStderr ? `\n\n${recentServerStderr.slice(-800)}` : ""}`,
      );
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1200);
      const res = await fetch(probeUrl, { signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) return;
    } catch {
      // Server still booting; keep polling.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for AgentRoom server on http://${DEFAULT_HOST}:${port}`);
}

function startEmbeddedServer(port) {
  const { serverRoot, serverEntry } = resolveRuntimePaths({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    repoRoot,
  });

  if (!fs.existsSync(serverEntry)) {
    throw new Error(
      `Built AgentRoom server not found at ${serverEntry}. Run "npm run build" in the repository root first.`,
    );
  }

  recentServerStderr = "";
  const child = spawn(process.execPath, [serverEntry], {
    cwd: serverRoot,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      NODE_ENV: "production",
      HOST: DEFAULT_HOST,
      NITRO_HOST: DEFAULT_HOST,
      PORT: String(port),
      NITRO_PORT: String(port),
      AGENTROOM_DATA_DIR: dataDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  child.stderr?.on("data", (chunk) => {
    recentServerStderr = (recentServerStderr + chunk.toString("utf8")).slice(-4000);
  });

  child.on("exit", (code) => {
    if (serverProcess === child) {
      serverProcess = null;
    }
    if (!isQuitting && code !== 0 && code !== null) {
      console.error(`AgentRoom server exited unexpectedly (code ${code})`);
    }
  });

  serverProcess = child;
}

function stopEmbeddedServer({ force = false } = {}) {
  const child = serverProcess;
  if (!child) return;
  if (child.exitCode !== null) {
    serverProcess = null;
    return;
  }

  const pid = child.pid;
  try {
    if (process.platform === "win32" && pid) {
      spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } else {
      child.kill(force ? "SIGKILL" : "SIGTERM");
    }
  } catch {
    // ignore
  }

  if (force) {
    serverProcess = null;
    return;
  }

  const forceKillTimer = setTimeout(() => {
    try {
      if (child.exitCode === null) {
        child.kill("SIGKILL");
      }
    } catch {
      // ignore
    }
    if (serverProcess === child) serverProcess = null;
  }, 1500);
  forceKillTimer.unref();
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
  refreshTrayMenu();
}

function refreshTrayMenu() {
  if (!tray) return;
  const visible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());
  const spec = createTrayMenuSpec({ port: serverPort, isWindowVisible: visible });
  const template = spec.map((item) => {
    if (item.type === "separator") return { type: "separator" };
    if (item.id === "open-window") {
      return { label: item.label, click: () => showMainWindow() };
    }
    if (item.id === "open-browser") {
      return {
        label: item.label,
        click: () => {
          void shell.openExternal(buildAppUrl(serverPort, "/app"));
        },
      };
    }
    if (item.id === "open-data") {
      return {
        label: item.label,
        click: () => {
          fs.mkdirSync(dataDir, { recursive: true });
          void shell.openPath(dataDir);
        },
      };
    }
    if (item.id === "quit") {
      return {
        label: item.label,
        click: () => {
          isQuitting = true;
          app.quit();
        },
      };
    }
    return { label: item.label };
  });

  tray.setContextMenu(Menu.buildFromTemplate(template));
  tray.setToolTip(`AgentRoom — http://${DEFAULT_HOST}:${serverPort}`);
}

function createTray() {
  if (tray) return;
  tray = new Tray(createTrayIcon());
  tray.on("click", () => {
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
      mainWindow.focus();
    } else {
      showMainWindow();
    }
  });
  tray.on("double-click", () => showMainWindow());
  refreshTrayMenu();
}

function createMainWindow() {
  const localOrigin = `http://${DEFAULT_HOST}:${serverPort}`;
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 420,
    minHeight: 600,
    title: "AgentRoom",
    backgroundColor: "#090a0d",
    icon: createAppIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.setMenuBarVisibility(false);

  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    const action = classifyNavigationAction({ url, localOrigin, frameName });
    if (action === "allow-popup") {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 540,
          height: 740,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    if (action === "open-external") {
      void shell.openExternal(url);
      return { action: "deny" };
    }
    if (action === "allow-local") {
      return { action: "allow" };
    }
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    const action = classifyNavigationAction({ url, localOrigin });
    if (action === "open-external") {
      event.preventDefault();
      void shell.openExternal(url);
    } else if (action === "deny") {
      event.preventDefault();
    }
  });

  win.on("close", (event) => {
    if (isQuitting) return;
    event.preventDefault();
    win.hide();
    refreshTrayMenu();
    if (!shownTrayHint && tray && process.platform === "win32") {
      shownTrayHint = true;
      tray.displayBalloon({
        title: "AgentRoom is still running",
        content: "Minimized to the system tray so your rooms and mobile access stay active. Right-click the tray icon to quit.",
      });
    }
  });

  win.on("show", () => refreshTrayMenu());
  win.on("hide", () => refreshTrayMenu());
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });

  mainWindow = win;
  return win;
}

if (gotSingleInstanceLock) {
  app.on("second-instance", () => {
    showMainWindow();
  });

  app.on("activate", () => {
    showMainWindow();
  });

  app.on("before-quit", () => {
    isQuitting = true;
    stopEmbeddedServer();
  });

  app.on("will-quit", () => {
    stopEmbeddedServer({ force: true });
  });

  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      isQuitting = true;
      stopEmbeddedServer({ force: true });
      app.quit();
    });
  }

  app.on("window-all-closed", () => {
    // Keep running in the system tray until the user chooses "Quit AgentRoom".
    if (isQuitting) {
      app.quit();
    }
  });

  app.whenReady().then(async () => {
    if (process.platform !== "darwin") {
      Menu.setApplicationMenu(null);
    }

    dataDir = resolveDataDir({ userDataPath: app.getPath("userData") });
    fs.mkdirSync(dataDir, { recursive: true });

    const preferredPort = parseRequestedPort();
    const chosen = await chooseServerPort({ preferredPort });
    serverPort = chosen.port;

    createTray();
    const win = createMainWindow();
    await win.loadURL(loadingPageDataUrl());

    try {
      if (!chosen.reuseExisting) {
        startEmbeddedServer(serverPort);
        await waitForServer(serverPort);
      }
      await win.loadURL(buildAppUrl(serverPort, "/app"));
      refreshTrayMenu();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      dialog.showErrorBox("AgentRoom could not start", message);
      isQuitting = true;
      stopEmbeddedServer();
      app.quit();
    }
  });
}
