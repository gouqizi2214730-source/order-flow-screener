import { NextResponse } from "next/server";
import { isAllowedOrigin } from "@/lib/server/configStore";
import {
  INTERVAL_MINUTES,
  loadHistoricalKlines,
  resolveHistoryFeed,
  trackInstrumentInKeeper,
  type HistoricalInterval,
} from "@/lib/server/localHistoryService";
import { isStockSymbol, stockNativeSymbol } from "@/lib/config/stocks";

const ALLOWED_INTERVALS = new Set<HistoricalInterval>(["1m", "5m", "15m", "30m", "1h", "4h", "1d"]);

export async function GET(request: Request) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const rawSymbol = (searchParams.get("symbol") ?? "BTCUSDT").trim().toUpperCase();
    const rawVenue = (searchParams.get("venue") ?? "binance-futures").trim();
    const marketType = (searchParams.get("marketType") ?? "perpetual").trim();
    const rawInterval = (searchParams.get("interval") ?? "5m").trim() as HistoricalInterval;
    const interval: HistoricalInterval = ALLOWED_INTERVALS.has(rawInterval) ? rawInterval : "5m";
    const cacheOnly = searchParams.get("cacheOnly") === "1" || searchParams.get("cacheOnly") === "true";

    if (marketType === "forex") {
      return NextResponse.json({
        feedId: "finnhub-forex",
        symbol: rawSymbol,
        interval,
        baseMinutes: 5,
        fromMs: 0,
        toMs: 0,
        klines: [],
        source: "empty",
        cachedMonths: 0,
        fetchedMonths: 0,
        warnings: ["Forex historical klines are not available from crypto archives."],
      });
    }

    const fetchSymbol = isStockSymbol(rawSymbol)
      ? stockNativeSymbol("binance-futures", rawSymbol) ?? rawSymbol
      : rawSymbol;
    const feedId = resolveHistoryFeed(rawVenue, marketType);
    const stepMs = INTERVAL_MINUTES[interval] * 60_000;

    const now = Date.now();
    const toParam = Number(searchParams.get("to"));
    const fromParam = Number(searchParams.get("from"));
    const barsParam = Number(searchParams.get("bars"));

    const toMs = Number.isFinite(toParam) && toParam > 0 ? Math.min(toParam, now + stepMs) : now;
    const defaultBars = Number.isFinite(barsParam) && barsParam > 0 ? Math.min(10_000, Math.max(10, barsParam)) : 300;
    const maxRangeMs = 730 * 86_400_000; // cap single query to 2 years for UI responsiveness
    const rawFrom =
      Number.isFinite(fromParam) && fromParam > 0
        ? fromParam
        : toMs - defaultBars * stepMs;
    const fromMs = Math.max(toMs - maxRangeMs, Math.min(rawFrom, toMs - stepMs));

    const result = await loadHistoricalKlines({
      feedId,
      symbol: fetchSymbol,
      interval,
      fromMs,
      toMs,
      cacheOnly,
      signal: request.signal,
    });

    // KVP KlineKeeper auto-tracking (silent, non-blocking)
    try {
      trackInstrumentInKeeper(feedId, fetchSymbol);
    } catch {
      // ignore config write issues
    }

    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = message.startsWith("Invalid") ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
