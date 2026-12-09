import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { isAllowedOrigin, loadConfig, saveConfig } from "@/lib/server/configStore";
import { normalizeExternalKvpDirs, scanLocalDatasets } from "@/lib/server/localHistoryService";

export async function POST(request: Request) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }

  try {
    const body = (await request.json()) as {
      dataDir?: string;
      externalKvpDirs?: string[];
      autoBackfillFootprint?: boolean;
      klineKeeper?: {
        enabled?: boolean;
        autoTrackOpenCharts?: boolean;
        daysBack?: number;
        instruments?: string[];
      };
    };

    const cfg = loadConfig();

    if (typeof body.dataDir === "string") {
      const trimmed = body.dataDir.trim();
      if (!trimmed) {
        cfg.storage.dataDir = "";
      } else {
        const resolved = path.resolve(trimmed);
        fs.mkdirSync(resolved, { recursive: true });
        // Write-access probe (matching KVP DataLocation.Problem)
        const probe = path.join(resolved, `.ofs-probe-${process.pid}`);
        fs.writeFileSync(probe, "ok", "utf8");
        fs.unlinkSync(probe);
        cfg.storage.dataDir = resolved;
      }
    }

    if (Array.isArray(body.externalKvpDirs)) {
      cfg.storage.externalKvpDirs = normalizeExternalKvpDirs(body.externalKvpDirs);
    }

    if (typeof body.autoBackfillFootprint === "boolean") {
      cfg.storage.autoBackfillFootprint = body.autoBackfillFootprint;
    }

    if (body.klineKeeper && typeof body.klineKeeper === "object") {
      const kk = body.klineKeeper;
      if (typeof kk.enabled === "boolean") cfg.storage.klineKeeper.enabled = kk.enabled;
      if (typeof kk.autoTrackOpenCharts === "boolean") {
        cfg.storage.klineKeeper.autoTrackOpenCharts = kk.autoTrackOpenCharts;
      }
      if (typeof kk.daysBack === "number" && Number.isFinite(kk.daysBack)) {
        cfg.storage.klineKeeper.daysBack = Math.min(3650, Math.max(1, Math.round(kk.daysBack)));
      }
      if (Array.isArray(kk.instruments)) {
        cfg.storage.klineKeeper.instruments = [
          ...new Set(
            kk.instruments
              .filter((x): x is string => typeof x === "string" && x.includes("|"))
              .map((x) => {
                const [f, s] = x.split("|", 2);
                return `${f.trim()}|${s.trim().toUpperCase()}`;
              })
          ),
        ].slice(0, 60);
      }
    }

    saveConfig(cfg);
    return NextResponse.json({ ok: true, inventory: scanLocalDatasets() });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 }
    );
  }
}
