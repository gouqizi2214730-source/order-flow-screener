import { NextResponse } from "next/server";
import { isAllowedOrigin } from "@/lib/server/configStore";
import { formatKlinesAsCsv } from "@/lib/server/kvpCodecs";
import {
  INTERVAL_MINUTES,
  loadHistoricalKlines,
  resolveHistoryFeed,
  sanitizeSegment,
  type HistoricalInterval,
} from "@/lib/server/localHistoryService";

const ALLOWED_INTERVALS = new Set<HistoricalInterval>(["1m", "5m", "15m", "30m", "1h", "4h", "1d"]);

export async function GET(request: Request) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const feedId = resolveHistoryFeed(searchParams.get("feedId") ?? "binance-futures");
    const symbol = sanitizeSegment((searchParams.get("symbol") ?? "BTCUSDT").toUpperCase(), "symbol");
    const rawInterval = (searchParams.get("interval") ?? "5m") as HistoricalInterval;
    const interval: HistoricalInterval = ALLOWED_INTERVALS.has(rawInterval) ? rawInterval : "5m";
    const fromParam = Number(searchParams.get("from"));
    const toParam = Number(searchParams.get("to"));
    const cacheOnly = searchParams.get("cacheOnly") !== "0";

    const now = Date.now();
    const toMs = Number.isFinite(toParam) && toParam > 0 ? toParam : now;
    const fromMs =
      Number.isFinite(fromParam) && fromParam > 0
        ? fromParam
        : toMs - Math.max(30 * 86_400_000, INTERVAL_MINUTES[interval] * 60_000 * 500);

    const data = await loadHistoricalKlines({
      feedId,
      symbol,
      interval,
      fromMs,
      toMs,
      cacheOnly,
      signal: request.signal,
    });

    const csv = formatKlinesAsCsv(data.klines);
    const filename = `${feedId}_${symbol}_${interval}.csv`;

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 }
    );
  }
}
