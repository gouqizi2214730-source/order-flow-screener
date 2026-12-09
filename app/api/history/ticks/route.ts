import { NextResponse } from "next/server";
import { isAllowedOrigin } from "@/lib/server/configStore";
import { loadLocalTickDayFootprint } from "@/lib/server/localHistoryService";
import type { Timeframe } from "@/lib/types/market";

const ALLOWED_TF = new Set<Timeframe>(["1m", "5m", "15m", "30m", "1h", "4h"]);

export async function GET(request: Request) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const feedId = (searchParams.get("feedId") ?? "binance-futures").trim();
    const symbol = (searchParams.get("symbol") ?? "BTCUSDT").trim().toUpperCase();
    const dayStr = (searchParams.get("day") ?? "").trim();
    const rawTf = (searchParams.get("timeframe") ?? "5m").trim() as Timeframe;
    const timeframe: Timeframe = ALLOWED_TF.has(rawTf) ? rawTf : "5m";
    const tickSizeRaw = Number(searchParams.get("tickSize"));
    const imbRaw = Number(searchParams.get("imbalanceThreshold"));

    if (!dayStr) {
      return NextResponse.json({ error: "Missing required parameter: day (yyyy-MM-dd)" }, { status: 400 });
    }

    const result = loadLocalTickDayFootprint({
      feedId,
      symbol,
      dayStr,
      timeframe,
      tickSize: Number.isFinite(tickSizeRaw) && tickSizeRaw > 0 ? tickSizeRaw : undefined,
      imbalanceThreshold: Number.isFinite(imbRaw) && imbRaw > 1 ? imbRaw : 3,
    });

    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = message.includes("not found") ? 404 : message.startsWith("Invalid") ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
