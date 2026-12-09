"use strict";

const { app, BrowserWindow, Menu, Tray, ipcMain, shell } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const APP_ID = "gouqizi2214730.OrderFlowScreener.CN.v280";
const APP_VERSION = "v2.8.0";
const ALLOWED_UPDATE_HOSTS = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

const LOG_DIR = path.join(os.homedir(), ".order_flow_screener");
const LOG_FILE = path.join(LOG_DIR, "app.log");

function ensureLogDir() {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  } catch {
    // Ignore
  }
}

function logLine(msg) {
  const line = `${new Date().toISOString()} [desktop] ${msg}\n`;
  try {
    ensureLogDir();
    fs.appendFileSync(LOG_FILE, line, "utf8");
  } catch {
    // Ignore
  }
  try {
    process.stdout.write(line);
  } catch {
    // No console attached in GUI mode
  }
}

function isSelfTestMode() {
  const argv = process.argv.slice(1);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--self-test" || argv[i] === "--mode=self-test") return true;
    if (argv[i] === "--mode" && argv[i + 1] === "self-test") return true;
  }
  return false;
}

function resolveAppRoot() {
  return __dirname;
}

function resolveIconPath() {
  const candidates = [
    path.join(resolveAppRoot(), "app_icon_v230.ico"),
    path.join(process.resourcesPath || resolveAppRoot(), "app_icon_v230.ico"),
    path.join(resolveAppRoot(), "..", "app_icon_v230.ico"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

function findAvailablePort(startPort, maxTries = 20) {
  return new Promise((resolve, reject) => {
    let port = startPort;
    const tryNext = () => {
      if (port >= startPort + maxTries) {
        reject(new Error(`No free loopback port found in range ${startPort}-${port - 1}`));
        return;
      }
      const srv = net.createServer();
      srv.unref();
      srv.once("error", () => {
        port += 1;
        tryNext();
      });
      srv.listen(port, "127.0.0.1", () => {
        const chosen = srv.address().port;
        srv.close(() => resolve(chosen));
      });
    };
    tryNext();
  });
}

function httpRequest(url, options = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === "https:" ? https : http;
    const req = mod.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: `${u.pathname}${u.search}`,
        method: options.method || "GET",
        headers: options.headers || {},
        timeout: options.timeout || 5000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode || 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("Request timeout")));
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function waitForHealth(port, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  const url = `http://127.0.0.1:${port}/api/health`;
  while (Date.now() < deadline) {
    try {
      const res = await httpRequest(url, { timeout: 2000 });
      if (res.status === 200) {
        const json = JSON.parse(res.body);
        if (json.status === "ok") return json;
      }
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Embedded Next.js server did not become healthy on port ${port} within ${timeoutMs}ms`);
}

let serverProc = null;
let serverPort = 8787;
let mainWindow = null;
let tray = null;
let isQuitting = false;

function startEmbeddedServer(port) {
  const standaloneDir = path.join(resolveAppRoot(), "standalone");
  const serverJs = path.join(standaloneDir, "server.js");
  if (!fs.existsSync(serverJs)) {
    throw new Error(`Standalone server missing at: ${serverJs}`);
  }

  logLine(`Starting embedded Next.js standalone server on http://127.0.0.1:${port}`);
  serverProc = spawn(process.execPath, [serverJs], {
    cwd: standaloneDir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      NODE_ENV: "production",
      HOSTNAME: "127.0.0.1",
      PORT: String(port),
      ORDERFLOW_DESKTOP: "1",
      NEXT_TELEMETRY_DISABLED: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  serverProc.stdout.on("data", (d) => logLine(`[next:out] ${String(d).trim()}`));
  serverProc.stderr.on("data", (d) => logLine(`[next:err] ${String(d).trim()}`));
  serverProc.on("exit", (code, sig) => {
    logLine(`Embedded Next.js server exited (code=${code}, signal=${sig})`);
    serverProc = null;
  });
}

function stopEmbeddedServer() {
  if (!serverProc) return;
  try {
    serverProc.kill();
  } catch {
    // Ignore
  }
  serverProc = null;
}

async function runSelfTest() {
  logLine("=== [Self-Test] Starting OrderFlowScreener v2.8 Desktop Self-Test ===");
  const iconPath = resolveIconPath();
  if (!iconPath) throw new Error("256px icon app_icon_v230.ico missing");
  logLine(`[PASS] 1/7 Icon verified: ${iconPath}`);

  const port = await findAvailablePort(18787);
  startEmbeddedServer(port);

  try {
    const health = await waitForHealth(port, 35000);
    if (health.status !== "ok") throw new Error("Unexpected /api/health status");
    logLine(`[PASS] 2/7 /api/health OK (${health.version}, runtime=${health.runtime})`);

    const home = await httpRequest(`http://127.0.0.1:${port}/`, { timeout: 10000 });
    if (home.status !== 200 || home.body.length < 200) {
      throw new Error(`Unexpected root HTML status=${home.status}, len=${home.body.length}`);
    }
    logLine(`[PASS] 3/7 Root terminal page rendered (${home.body.length} bytes)`);

    const models = await httpRequest(`http://127.0.0.1:${port}/api/v1/models`, { timeout: 5000 });
    const modelsJson = JSON.parse(models.body);
    if (models.status !== 200 || modelsJson.object !== "list" || !Array.isArray(modelsJson.data)) {
      throw new Error("Invalid /api/v1/models payload");
    }
    logLine(`[PASS] 4/7 OpenAI-compatible /api/v1/models OK (${modelsJson.data.length} models)`);

    const ds = await httpRequest(`http://127.0.0.1:${port}/api/datasources`, { timeout: 5000 });
    const dsJson = JSON.parse(ds.body);
    if (ds.status !== 200 || !Array.isArray(dsJson.gateways) || dsJson.gateways.length !== 12) {
      throw new Error("Expected 12 market data gateways in /api/datasources");
    }
    logLine(`[PASS] 5/7 /api/datasources OK (${dsJson.gateways.length} gateways)`);

    const comp = await httpRequest(`http://127.0.0.1:${port}/api/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "order-flow-microstructure-agent",
        messages: [{ role: "user", content: "Self-test health check" }],
      }),
      timeout: 15000,
    });
    const compJson = JSON.parse(comp.body);
    const content = compJson?.choices?.[0]?.message?.content || "";
    if (comp.status !== 200 || content.length < 20) {
      throw new Error(`Unexpected /api/v1/chat/completions response status=${comp.status}`);
    }
    logLine(`[PASS] 6/7 /api/v1/chat/completions OK (${content.length} chars, mode=${compJson.mode})`);

    const storage = await httpRequest(`http://127.0.0.1:${port}/api/storage/datasets`, { timeout: 5000 });
    const storageJson = JSON.parse(storage.body);
    if (storage.status !== 200 || !storageJson.primaryRoot || !Array.isArray(storageJson.datasets)) {
      throw new Error(`Invalid /api/storage/datasets response status=${storage.status}`);
    }
    logLine(`[PASS] 7/7 /api/storage/datasets OK (root=${storageJson.primaryRoot}, datasets=${storageJson.datasets.length})`);
    logLine("=== [Self-Test] ALL 7 CHECKS PASSED (EXIT 0) ===");
  } finally {
    stopEmbeddedServer();
  }
}

function downloadFileWithRedirects(rawUrl, destPath, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error("Too many redirects"));
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" || !ALLOWED_UPDATE_HOSTS.has(u.hostname.toLowerCase())) {
      return reject(new Error(`Blocked non-allowlisted host: ${u.hostname}`));
    }
    const req = https.get(
      rawUrl,
      { headers: { "User-Agent": `OrderFlowScreener-CN/${APP_VERSION}` }, timeout: 60000 },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          const nextUrl = new URL(res.headers.location, rawUrl).toString();
          downloadFileWithRedirects(nextUrl, destPath, redirects + 1).then(resolve, reject);
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`Download failed with HTTP ${res.statusCode}`));
        }
        const out = fs.createWriteStream(destPath);
        res.pipe(out);
        out.on("finish", () => out.close(() => resolve(destPath)));
        out.on("error", reject);
      }
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("Download timed out")));
  });
}

function setupIpcHandlers() {
  ipcMain.handle("orderflow:get-info", () => ({
    version: APP_VERSION,
    logPath: LOG_FILE,
    port: serverPort,
  }));

  ipcMain.handle("orderflow:open-external", async (_evt, url) => {
    try {
      const u = new URL(url);
      if (u.protocol === "https:" || u.protocol === "http:") {
        await shell.openExternal(u.toString());
      }
    } catch {
      // Ignore invalid URL
    }
  });

  ipcMain.handle("orderflow:open-path", async (_evt, targetPath) => {
    try {
      if (typeof targetPath !== "string" || !targetPath.trim()) {
        return { ok: false, error: "Invalid path" };
      }
      const resolved = path.resolve(targetPath.trim());
      fs.mkdirSync(resolved, { recursive: true });
      const errMsg = await shell.openPath(resolved);
      if (errMsg) return { ok: false, error: errMsg };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("orderflow:install-update", async (_evt, downloadUrl) => {
    try {
      const targetDir = path.join(os.tmpdir(), "OrderFlowScreenerUpdate");
      fs.mkdirSync(targetDir, { recursive: true });
      const installerPath = path.join(targetDir, "OrderFlowScreener-Setup-win64.exe");
      await downloadFileWithRedirects(downloadUrl, installerPath);
      if (process.platform === "win32") {
        const child = spawn(
          installerPath,
          ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/CLOSEAPPLICATIONS"],
          { detached: true, stdio: "ignore", windowsHide: true }
        );
        child.unref();
        setTimeout(() => {
          isQuitting = true;
          app.quit();
        }, 800);
        return { ok: true, message: "安装包已下载并启动静默覆盖升级，终端即将自动重启。" };
      }
      return { ok: true, message: `安装包已下载至 ${installerPath}` };
    } catch (err) {
      return { ok: false, message: `自动升级失败: ${err instanceof Error ? err.message : String(err)}` };
    }
  });
}

function createTray(iconPath) {
  if (!iconPath) return;
  try {
    tray = new Tray(iconPath);
    tray.setToolTip(`Order Flow Screener 订单流终端 ${APP_VERSION}`);
    const contextMenu = Menu.buildFromTemplate([
      {
        label: "显示主终端窗口",
        click: () => {
          if (mainWindow) {
            mainWindow.show();
            mainWindow.focus();
          }
        },
      },
      {
        label: "重新加载终端",
        click: () => mainWindow?.webContents.reload(),
      },
      { type: "separator" },
      {
        label: "彻底退出程序",
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(contextMenu);
    tray.on("click", () => {
      if (mainWindow) {
        if (mainWindow.isVisible()) mainWindow.focus();
        else mainWindow.show();
      }
    });
  } catch (err) {
    logLine(`Tray initialization skipped: ${err.message}`);
  }
}

function createWindow(port, iconPath) {
  mainWindow = new BrowserWindow({
    width: 1540,
    height: 940,
    minWidth: 1080,
    minHeight: 680,
    backgroundColor: "#050506",
    title: `Order Flow Screener 订单流微观结构量化终端 ${APP_VERSION}`,
    icon: iconPath,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(resolveAppRoot(), "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      if (u.protocol === "https:" || u.protocol === "http:") {
        void shell.openExternal(u.toString());
      }
    } catch {
      // Ignore
    }
    return { action: "deny" };
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  mainWindow.on("close", (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  void mainWindow.loadURL(`http://127.0.0.1:${port}`);
}

if (isSelfTestMode()) {
  app.disableHardwareAcceleration();
  app.whenReady().then(async () => {
    try {
      await runSelfTest();
      app.exit(0);
    } catch (err) {
      logLine(`[FAIL] Self-test failed: ${err instanceof Error ? err.stack || err.message : String(err)}`);
      stopEmbeddedServer();
      app.exit(1);
    }
  });
} else {
  if (process.platform === "win32") {
    app.setAppUserModelId(APP_ID);
  }

  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on("second-instance", () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    });

    app.whenReady().then(async () => {
      setupIpcHandlers();
      const iconPath = resolveIconPath();
      try {
        serverPort = await findAvailablePort(8787);
        startEmbeddedServer(serverPort);
        await waitForHealth(serverPort, 35000);
        createWindow(serverPort, iconPath);
        createTray(iconPath);
      } catch (err) {
        logLine(`Startup failed: ${err instanceof Error ? err.stack || err.message : String(err)}`);
        stopEmbeddedServer();
        app.exit(1);
      }
    });

    app.on("before-quit", () => {
      isQuitting = true;
      stopEmbeddedServer();
    });

    app.on("window-all-closed", () => {
      if (process.platform !== "darwin") {
        stopEmbeddedServer();
        app.quit();
      }
    });
  }
}
