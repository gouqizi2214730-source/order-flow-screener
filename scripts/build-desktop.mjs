#!/usr/bin/env node
// ============================================================
// DESKTOP STAGING & ELECTRON PACKAGING SCRIPT
// Bundles Next.js standalone output + Electron shell into
// dist/OrderFlowScreener/OrderFlowScreener.exe (onedir layout)
// ready for --mode self-test and Inno Setup packaging.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const root = process.cwd();
const standaloneSrc = path.join(root, ".next", "standalone");
const staticSrc = path.join(root, ".next", "static");
const publicSrc = path.join(root, "public");
const iconSrc = path.join(root, "app_icon_v230.ico");
const desktopDir = path.join(root, "desktop");
const stageDir = path.join(desktopDir, "stage");
const distDir = path.join(root, "dist");
const outAppDir = path.join(distDir, "OrderFlowScreener");

function assertExists(target, hint) {
  if (!fs.existsSync(target)) {
    throw new Error(`Missing required build artifact: ${target}${hint ? ` (${hint})` : ""}`);
  }
}

async function main() {
  assertExists(path.join(standaloneSrc, "server.js"), "Run `npm run build` first");
  assertExists(staticSrc, "Run `npm run build` first");
  assertExists(publicSrc);
  assertExists(iconSrc);

  console.log("[1/3] Cleaning previous staging and dist/OrderFlowScreener...");
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.rmSync(outAppDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });
  fs.mkdirSync(distDir, { recursive: true });

  console.log("[2/3] Staging Next.js standalone server, static assets, and Electron shell...");
  const stagedStandalone = path.join(stageDir, "standalone");
  // Dereference symlinks/junctions so the packaged output is 100% relocatable on Windows.
  fs.cpSync(standaloneSrc, stagedStandalone, { recursive: true, dereference: true });
  fs.cpSync(staticSrc, path.join(stagedStandalone, ".next", "static"), { recursive: true, dereference: true });
  fs.cpSync(publicSrc, path.join(stagedStandalone, "public"), { recursive: true, dereference: true });

  fs.copyFileSync(path.join(desktopDir, "main.cjs"), path.join(stageDir, "main.cjs"));
  fs.copyFileSync(path.join(desktopDir, "preload.cjs"), path.join(stageDir, "preload.cjs"));
  fs.copyFileSync(iconSrc, path.join(stageDir, "app_icon_v230.ico"));

  const rootPkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const stagePkg = {
    name: "order-flow-screener",
    version: rootPkg.version || "2.8.0",
    main: "main.cjs",
  };
  fs.writeFileSync(path.join(stageDir, "package.json"), JSON.stringify(stagePkg, null, 2), "utf8");

  console.log("[3/3] Packaging Windows x64 Electron application into dist/OrderFlowScreener...");
  const desktopRequire = createRequire(path.join(desktopDir, "package.json"));
  const { packager } = desktopRequire("@electron/packager");
  const electronPkg = desktopRequire("electron/package.json");

  const appPaths = await packager({
    dir: stageDir,
    out: distDir,
    name: "OrderFlowScreener",
    platform: "win32",
    arch: "x64",
    electronVersion: electronPkg.version,
    icon: iconSrc,
    overwrite: true,
    asar: false,
    prune: false,
    win32metadata: {
      CompanyName: "gouqizi2214730-source",
      FileDescription: "Order Flow Screener 订单流微观结构量化终端",
      OriginalFilename: "OrderFlowScreener.exe",
      ProductName: "Order Flow Screener",
      InternalName: "OrderFlowScreener",
    },
  });

  const produced = appPaths[0];
  if (!produced || !fs.existsSync(produced)) {
    throw new Error("Electron packager did not produce an output directory");
  }
  if (path.resolve(produced) !== path.resolve(outAppDir)) {
    fs.renameSync(produced, outAppDir);
  }
  const exePath = path.join(outAppDir, "OrderFlowScreener.exe");
  assertExists(exePath);
  console.log(`✅ Packaged desktop app successfully: ${exePath}`);
}

main().catch((err) => {
  console.error("Desktop build failed:", err);
  process.exit(1);
});
