import { NextResponse } from "next/server";
import { isAllowedOrigin } from "@/lib/server/configStore";
import {
  cancelDownloadJob,
  getDownloadJob,
  listDownloadJobs,
  resolveHistoryFeed,
  startKlinesDownloadJob,
  startTicksDownloadJob,
} from "@/lib/server/localHistoryService";

export async function GET(request: Request) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (id) {
    const job = getDownloadJob(id);
    if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });
    return NextResponse.json({ job }, { headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json({ jobs: listDownloadJobs() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }

  try {
    const body = (await request.json()) as {
      kind?: "klines" | "ticks";
      feedId?: string;
      symbol?: string;
      resolutions?: Array<"1m" | "5m" | "15m">;
      fromDate?: string;
      toDate?: string;
      days?: number;
    };

    const feedId = resolveHistoryFeed(body.feedId ?? "binance-futures");
    const symbol = (body.symbol ?? "BTCUSDT").trim().toUpperCase();
    if (!symbol) {
      return NextResponse.json({ error: "Symbol is required" }, { status: 400 });
    }

    if (body.kind === "ticks") {
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const yesterday = new Date(today.getTime() - 86_400_000);
      const daysBack = Math.min(365, Math.max(1, Number(body.days) || 7));
      const defaultFrom = new Date(today.getTime() - daysBack * 86_400_000).toISOString().slice(0, 10);
      const defaultTo = yesterday.toISOString().slice(0, 10);

      const job = startTicksDownloadJob({
        feedId,
        symbol,
        fromDate: body.fromDate || defaultFrom,
        toDate: body.toDate || defaultTo,
      });
      return NextResponse.json({ ok: true, job }, { status: 202 });
    }

    // Default: klines download
    const now = Date.now();
    const daysBack = Math.min(1825, Math.max(1, Number(body.days) || 30));
    const fromMs = body.fromDate ? Date.parse(`${body.fromDate}T00:00:00Z`) : now - daysBack * 86_400_000;
    const toMs = body.toDate ? Date.parse(`${body.toDate}T23:59:59Z`) : now;

    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
      return NextResponse.json({ error: "Invalid date range" }, { status: 400 });
    }

    const allowedRes = new Set<"1m" | "5m" | "15m">(["1m", "5m", "15m"]);
    const resolutions = (body.resolutions ?? ["5m", "15m"]).filter((r): r is "1m" | "5m" | "15m" =>
      allowedRes.has(r)
    );

    const job = startKlinesDownloadJob({
      feedId,
      symbol,
      resolutions: resolutions.length ? resolutions : ["5m"],
      fromMs,
      toMs,
    });
    return NextResponse.json({ ok: true, job }, { status: 202 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 }
    );
  }
}

export async function DELETE(request: Request) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin" }, { status: 403 });
  }
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id") ?? "";
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
  const cancelled = cancelDownloadJob(id);
  return NextResponse.json({ ok: cancelled });
}
