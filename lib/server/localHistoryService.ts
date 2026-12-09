// ============================================================
// LOCAL MARKET DATA STORAGE & HISTORICAL K-LINE ENGINE
// Inspired by KVP (Trading Hub):
// - Monthly binary .bin cache under {dataRoot}/Klines/{feed}/{symbol}/{yyyy-MM}.{minutes}m[.parcial].bin
// - Daily binary .vtk tick archive under {dataRoot}/Ticks/{feed}/{symbol}/{yyyy-MM-dd}.vtk
// - Fast bulk downloads from data.binance.vision & public.bybit.com + paginated REST backfill
// - Optional read-only mounting of existing KVP data folders (zero duplicate downloads)
// - Resumable background download jobs & incremental KlineKeeper sync
// ============================================================

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getDataDir, loadConfig, saveConfig, type StoredLocalStorageConfig } from "./configStore";
import {
  decodeKvpKlinesBin,
  decodeKvpVtk,
  encodeKvpKlinesBin,
  encodeKvpVtk,
  estimateBuyVolume,
  extractFirstCsvFromZip,
  extractGzipText,
  mergeKlines,
  parseBinanceAggTradesCsv,
  parseBinanceKlineCsv,
  parseBybitTradingCsv,
  readKvpVtkHeader,
  resampleKlines,
  type HistoricalKline,
  type KvpTick,
} from "./kvpCodecs";
import { getAutoTickSize, roundToTick } from "@/lib/engine/orderFlowEngine";
import type { Timeframe, Venue } from "@/lib/types/market";

export type SupportedHistoryFeed =
  | "binance-futures"
  | "binance-spot"
  | "bybit-linear"
  | "bybit-spot"
  | "okx-futures"
  | "okx-spot";

export type HistoricalInterval = Timeframe | "1d";

export const INTERVAL_MINUTES: Record<HistoricalInterval, number> = {
  "1m": 1,
  "5m": 5,
  "15m": 15,
  "30m": 30,
  "1h": 60,
  "4h": 240,
  "1d": 1440,
};

export function baseMinutesForInterval(minutes: number): 1 | 5 | 15 {
  if (minutes % 15 === 0) return 15;
  if (minutes % 5 === 0) return 5;
  return 1;
}

/** Map any terminal VenueSelection + MarketType to a canonical KVP history feed id. */
export function resolveHistoryFeed(venue: string, marketType?: string): SupportedHistoryFeed {
  const v = venue.toLowerCase();
  if (v === "binance-futures") return "binance-futures";
  if (v === "binance-spot") return "binance-spot";
  if (v === "bybit-futures" || v === "bybit-linear") return "bybit-linear";
  if (v === "bybit-spot") return "bybit-spot";
  if (v === "okx-futures") return "okx-futures";
  if (v === "okx-spot") return "okx-spot";
  if (v === "all-spot" || marketType === "spot" || v.endsWith("-spot")) return "binance-spot";
  return "binance-futures";
}

export function supportsPublicTickArchive(feedId: string): boolean {
  return feedId === "binance-futures" || feedId === "binance-spot" || feedId === "bybit-linear";
}

// ------------------------------------------------------------
// Safe path helpers (strict path-traversal prevention)
// ------------------------------------------------------------
const SAFE_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;

export function sanitizeSegment(raw: string, label: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "." || trimmed === ".." || !SAFE_SEGMENT_RE.test(trimmed)) {
    throw new Error(`Invalid ${label}: "${raw}"`);
  }
  return trimmed;
}

export function assertPathInside(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error("Path traversal blocked");
  }
  return resolvedTarget;
}

export function getPrimaryMarketDataRoot(cfg?: { storage: StoredLocalStorageConfig }): string {
  const effective = cfg ?? loadConfig();
  if (effective.storage.dataDir) {
    return path.resolve(effective.storage.dataDir);
  }
  return path.join(getDataDir(), "data");
}

export function getKlinesRoot(baseRoot?: string): string {
  return path.join(baseRoot ?? getPrimaryMarketDataRoot(), "Klines");
}

export function getTicksRoot(baseRoot?: string): string {
  return path.join(baseRoot ?? getPrimaryMarketDataRoot(), "Ticks");
}

/** Resolve all read-only KVP external search roots for Klines or Ticks. */
function getReadRoots(kind: "Klines" | "Ticks"): Array<{ root: string; external: boolean }> {
  const cfg = loadConfig();
  const primary = path.join(getPrimaryMarketDataRoot(cfg), kind);
  const roots: Array<{ root: string; external: boolean }> = [{ root: primary, external: false }];

  for (const dir of cfg.storage.externalKvpDirs) {
    const resolved = path.resolve(dir);
    if (!fs.existsSync(resolved)) continue;
    const sub = path.join(resolved, kind);
    if (fs.existsSync(sub)) {
      roots.push({ root: sub, external: true });
    } else if (kind === "Ticks") {
      // KVP users often move Ticks directly onto another drive (e.g. H:\binance-futures\BTCUSDT\*.vtk)
      roots.push({ root: resolved, external: true });
    }
  }
  return roots;
}

export function formatUtcMonth(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function formatUtcDay(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function monthFileName(monthStr: string, minutes: number, partial: boolean): string {
  return `${monthStr}.${minutes}m${partial ? ".parcial" : ""}.bin`;
}

function klineCachePath(
  klinesRoot: string,
  feedId: string,
  symbol: string,
  monthStr: string,
  minutes: number,
  partial: boolean
): string {
  const safeFeed = sanitizeSegment(feedId, "feedId");
  const safeSym = sanitizeSegment(symbol.toUpperCase(), "symbol");
  const fileName = sanitizeSegment(monthFileName(monthStr, minutes, partial), "fileName");
  return assertPathInside(klinesRoot, path.join(klinesRoot, safeFeed, safeSym, fileName));
}

function tickDayPath(ticksRoot: string, feedId: string, symbol: string, dayStr: string): string {
  const safeFeed = sanitizeSegment(feedId, "feedId");
  const safeSym = sanitizeSegment(symbol.toUpperCase(), "symbol");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayStr)) {
    throw new Error(`Invalid UTC date: ${dayStr}`);
  }
  return assertPathInside(ticksRoot, path.join(ticksRoot, safeFeed, safeSym, `${dayStr}.vtk`));
}

function readKlineCacheAnyRoot(
  feedId: string,
  symbol: string,
  monthStr: string,
  minutes: number,
  partial: boolean
): { klines: HistoricalKline[]; external: boolean } | null {
  // Check exact resolution first, then finer cached resolutions (e.g., 5m or 1m can instantly build 15m/1h/4h/1d)
  const candidateMinutes: number[] =
    minutes === 15 ? [15, 5, 1] : minutes === 5 ? [5, 1] : [minutes];

  for (const resMin of candidateMinutes) {
    for (const entry of getReadRoots("Klines")) {
      try {
        const p = klineCachePath(entry.root, feedId, symbol, monthStr, resMin, partial);
        if (!fs.existsSync(p)) continue;
        const buf = fs.readFileSync(p);
        const parsed = decodeKvpKlinesBin(buf);
        if (parsed.length > 0) {
          const bars = resMin === minutes ? parsed : resampleKlines(parsed, minutes);
          return { klines: bars, external: entry.external };
        }
      } catch {
        // Corrupted or unreadable cache entry — ignore and continue fallback
      }
    }
  }
  return null;
}

function writeKlineCachePrimary(
  feedId: string,
  symbol: string,
  monthStr: string,
  minutes: number,
  klines: HistoricalKline[],
  partial: boolean
): void {
  const root = getKlinesRoot();
  const target = klineCachePath(root, feedId, symbol, monthStr, minutes, partial);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, encodeKvpKlinesBin(klines));
  fs.renameSync(tmp, target);
  if (!partial) {
    // Closed month supersedes partial cache (exact KVP KlineHistory behavior)
    try {
      const partialPath = klineCachePath(root, feedId, symbol, monthStr, minutes, true);
      if (fs.existsSync(partialPath)) fs.unlinkSync(partialPath);
    } catch {
      // Non-fatal
    }
  }
}

// ------------------------------------------------------------
// Remote Exchange Fetchers (Binance Vision + REST / Bybit / OKX)
// ------------------------------------------------------------
const USER_AGENT = "OrderFlowScreener/2.8 (KVP-Compatible)";

async function fetchBufferWithRetry(url: string, signal?: AbortSignal, retries = 2): Promise<Response> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const resp = await fetch(url, {
        headers: { "User-Agent": USER_AGENT },
        signal,
      });
      if (resp.status === 404) return resp;
      if (resp.status >= 500 && attempt < retries) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }
      return resp;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function fetchBinanceMonthlyZipKlines(
  futures: boolean,
  symbol: string,
  minutes: number,
  monthStr: string,
  signal?: AbortSignal
): Promise<HistoricalKline[] | null> {
  const kind = futures ? "futures/um" : "spot";
  const interval = `${minutes}m`;
  const url = `https://data.binance.vision/data/${kind}/monthly/klines/${encodeURIComponent(symbol)}/${interval}/${encodeURIComponent(symbol)}-${interval}-${monthStr}.zip`;
  try {
    const resp = await fetchBufferWithRetry(url, signal, 1);
    if (!resp.ok) return null;
    const buf = Buffer.from(await resp.arrayBuffer());
    const csv = extractFirstCsvFromZip(buf);
    const parsed = parseBinanceKlineCsv(csv);
    return parsed.length > 0 ? parsed : null;
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  }
}

async function fetchBinanceRestKlines(
  futures: boolean,
  symbol: string,
  minutes: number,
  fromMs: number,
  toMs: number,
  signal?: AbortSignal
): Promise<HistoricalKline[]> {
  const base = futures ? "https://fapi.binance.com/fapi/v1/klines" : "https://api.binance.com/api/v3/klines";
  const limit = futures ? 1500 : 1000;
  const stepMs = minutes * 60_000;
  const interval = `${minutes}m`;
  const out: HistoricalKline[] = [];
  let cur = Math.floor(fromMs / stepMs) * stepMs;

  while (cur < toMs && !signal?.aborted) {
    const pageEnd = Math.min(toMs, cur + limit * stepMs) - 1;
    const url = `${base}?symbol=${encodeURIComponent(symbol)}&interval=${interval}&startTime=${cur}&endTime=${pageEnd}&limit=${limit}`;
    const resp = await fetchBufferWithRetry(url, signal, 2);
    if (!resp.ok) {
      throw new Error(`Binance klines HTTP ${resp.status}`);
    }
    const rows = (await resp.json()) as unknown[][];
    if (!Array.isArray(rows) || rows.length === 0) break;

    let lastOpen = cur;
    for (const r of rows) {
      const openTimeMs = Number(r[0]);
      const open = Number(r[1]);
      const high = Number(r[2]);
      const low = Number(r[3]);
      const close = Number(r[4]);
      const volume = Number(r[5]);
      const buyVolume = Number(r[9]);
      if (!Number.isFinite(openTimeMs) || !Number.isFinite(open)) continue;
      out.push({
        openTimeMs,
        open,
        high,
        low,
        close,
        volume: Number.isFinite(volume) ? volume : 0,
        buyVolume: Number.isFinite(buyVolume) ? buyVolume : 0,
        hasBuyVolume: true,
      });
      lastOpen = openTimeMs;
    }
    const next = lastOpen + stepMs;
    if (next <= cur || rows.length < limit) {
      if (next <= cur) break;
      if (next >= toMs) break;
      cur = next;
      if (rows.length < limit && pageEnd + 1 >= toMs) break;
    } else {
      cur = next;
    }
  }
  return out;
}

async function fetchBybitRestKlines(
  spot: boolean,
  symbol: string,
  minutes: number,
  fromMs: number,
  toMs: number,
  signal?: AbortSignal
): Promise<HistoricalKline[]> {
  const category = spot ? "spot" : "linear";
  const stepMs = minutes * 60_000;
  const out: HistoricalKline[] = [];
  let cur = Math.floor(fromMs / stepMs) * stepMs;

  while (cur < toMs && !signal?.aborted) {
    const pageEnd = Math.min(toMs, cur + 1000 * stepMs) - 1;
    const url = `https://api.bybit.com/v5/market/kline?category=${category}&symbol=${encodeURIComponent(symbol)}&interval=${minutes}&start=${cur}&end=${pageEnd}&limit=1000`;
    const resp = await fetchBufferWithRetry(url, signal, 2);
    if (!resp.ok) throw new Error(`Bybit klines HTTP ${resp.status}`);
    const payload = (await resp.json()) as { retCode?: number; retMsg?: string; result?: { list?: string[][] } };
    if (payload.retCode && payload.retCode !== 0) {
      throw new Error(`Bybit API error ${payload.retCode}: ${payload.retMsg ?? ""}`);
    }
    const list = payload.result?.list ?? [];
    const batch: HistoricalKline[] = [];
    for (const r of list) {
      const openTimeMs = Number(r[0]);
      const open = Number(r[1]);
      const high = Number(r[2]);
      const low = Number(r[3]);
      const close = Number(r[4]);
      const volume = Number(r[5]);
      if (!Number.isFinite(openTimeMs) || !Number.isFinite(open)) continue;
      batch.push({
        openTimeMs,
        open,
        high,
        low,
        close,
        volume: Number.isFinite(volume) ? volume : 0,
        buyVolume: 0,
        hasBuyVolume: false,
      });
    }
    batch.reverse(); // Bybit returns newest-first
    out.push(...batch);
    cur = pageEnd + 1;
  }
  return out;
}

function toOkxInstId(symbol: string, futures: boolean): string {
  const upper = symbol.toUpperCase();
  if (upper.includes("-")) return upper;
  const quotes = ["USDT", "USDC", "USD"];
  for (const q of quotes) {
    if (upper.endsWith(q) && upper.length > q.length) {
      const base = upper.slice(0, -q.length);
      return futures ? `${base}-${q}-SWAP` : `${base}-${q}`;
    }
  }
  return futures ? `${upper}-USDT-SWAP` : `${upper}-USDT`;
}

async function fetchOkxRestKlines(
  futures: boolean,
  symbol: string,
  minutes: number,
  fromMs: number,
  toMs: number,
  signal?: AbortSignal
): Promise<HistoricalKline[]> {
  const instId = toOkxInstId(symbol, futures);
  const bar = minutes >= 60 ? `${minutes / 60}H` : `${minutes}m`;
  const stepMs = minutes * 60_000;
  const out: HistoricalKline[] = [];
  let cursorAfter = toMs;
  const maxPages = 60;

  for (let page = 0; page < maxPages && cursorAfter > fromMs && !signal?.aborted; page++) {
    const endpoint = page === 0 ? "candles" : "history-candles";
    const url = `https://www.okx.com/api/v5/market/${endpoint}?instId=${encodeURIComponent(instId)}&bar=${bar}&after=${cursorAfter}&limit=300`;
    const resp = await fetchBufferWithRetry(url, signal, 2);
    if (!resp.ok) throw new Error(`OKX klines HTTP ${resp.status}`);
    const payload = (await resp.json()) as { code?: string; msg?: string; data?: string[][] };
    const rows = payload.data ?? [];
    if (!rows.length) break;

    let oldest = cursorAfter;
    for (const r of rows) {
      const openTimeMs = Number(r[0]);
      const open = Number(r[1]);
      const high = Number(r[2]);
      const low = Number(r[3]);
      const close = Number(r[4]);
      const volume = Number(r[5]);
      if (!Number.isFinite(openTimeMs) || !Number.isFinite(open)) continue;
      if (openTimeMs < oldest) oldest = openTimeMs;
      if (openTimeMs >= fromMs && openTimeMs < toMs) {
        out.push({
          openTimeMs,
          open,
          high,
          low,
          close,
          volume: Number.isFinite(volume) ? volume : 0,
          buyVolume: 0,
          hasBuyVolume: false,
        });
      }
    }
    if (oldest >= cursorAfter || oldest <= fromMs) break;
    cursorAfter = oldest;
    if (rows.length < 100 && page > 0 && oldest - stepMs <= fromMs) break;
  }

  out.sort((a, b) => a.openTimeMs - b.openTimeMs);
  return out;
}

async function fetchRemoteKlinesSegment(
  feedId: SupportedHistoryFeed,
  symbol: string,
  minutes: 1 | 5 | 15,
  fromMs: number,
  toMs: number,
  monthStr: string,
  isWholeClosedMonth: boolean,
  signal?: AbortSignal
): Promise<HistoricalKline[]> {
  if (feedId === "binance-futures" || feedId === "binance-spot") {
    const futures = feedId === "binance-futures";
    if (isWholeClosedMonth) {
      const zipBars = await fetchBinanceMonthlyZipKlines(futures, symbol, minutes, monthStr, signal);
      if (zipBars && zipBars.length > 0) return zipBars;
    }
    return fetchBinanceRestKlines(futures, symbol, minutes, fromMs, toMs, signal);
  }
  if (feedId === "bybit-linear" || feedId === "bybit-spot") {
    return fetchBybitRestKlines(feedId === "bybit-spot", symbol, minutes, fromMs, toMs, signal);
  }
  return fetchOkxRestKlines(feedId === "okx-futures", symbol, minutes, fromMs, toMs, signal);
}

// ------------------------------------------------------------
// Core Historical K-Line Loader (KVP Monthly Cache + Incremental Sync)
// ------------------------------------------------------------
export interface LoadHistoricalKlinesParams {
  feedId: SupportedHistoryFeed;
  symbol: string;
  interval: HistoricalInterval;
  fromMs: number;
  toMs: number;
  cacheOnly?: boolean;
  signal?: AbortSignal;
  onProgress?: (fraction: number, message: string) => void;
}

export interface LoadHistoricalKlinesResult {
  feedId: SupportedHistoryFeed;
  symbol: string;
  interval: HistoricalInterval;
  baseMinutes: 1 | 5 | 15;
  fromMs: number;
  toMs: number;
  klines: HistoricalKline[];
  source: "local-cache" | "external-kvp" | "remote-cached" | "mixed" | "empty";
  cachedMonths: number;
  fetchedMonths: number;
  warnings: string[];
}

function enumerateUtcMonths(fromMs: number, toMs: number): Array<{ start: Date; end: Date; key: string }> {
  const out: Array<{ start: Date; end: Date; key: string }> = [];
  const startDate = new Date(fromMs);
  let y = startDate.getUTCFullYear();
  let m = startDate.getUTCMonth();
  while (true) {
    const start = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0));
    if (start.getTime() >= toMs) break;
    const end = new Date(Date.UTC(y, m + 1, 1, 0, 0, 0, 0));
    out.push({ start, end, key: formatUtcMonth(start) });
    m++;
    if (m > 11) {
      m = 0;
      y++;
    }
  }
  return out;
}

export async function loadHistoricalKlines(
  params: LoadHistoricalKlinesParams
): Promise<LoadHistoricalKlinesResult> {
  const feedId = params.feedId;
  const symbol = sanitizeSegment(params.symbol.toUpperCase(), "symbol");
  const targetMinutes = INTERVAL_MINUTES[params.interval] ?? 5;
  const baseMinutes = baseMinutesForInterval(targetMinutes);
  const stepMs = targetMinutes * 60_000;
  const alignedFrom = Math.floor(params.fromMs / stepMs) * stepMs;
  const toMs = Math.max(alignedFrom + stepMs, params.toMs);

  const months = enumerateUtcMonths(alignedFrom, toMs);
  const closedCutoffMs = Date.now() - 2 * 86_400_000; // KVP rule: closed 2 days after month end
  const rawBars: HistoricalKline[] = [];
  const warnings: string[] = [];

  let localHits = 0;
  let externalHits = 0;
  let remoteFetches = 0;

  for (let i = 0; i < months.length; i++) {
    if (params.signal?.aborted) {
      throw new Error("Download cancelled");
    }
    const m = months[i];
    const monthStartMs = m.start.getTime();
    const monthEndMs = m.end.getTime();
    const closed = monthEndMs <= closedCutoffMs;

    params.onProgress?.(i / Math.max(1, months.length), `${symbol} ${m.key} (${baseMinutes}m)`);

    // 1. Try complete closed-month cache first
    const completeHit = readKlineCacheAnyRoot(feedId, symbol, m.key, baseMinutes, false);
    if (closed && completeHit) {
      if (completeHit.external) externalHits++;
      else localHits++;
      for (const k of completeHit.klines) {
        if (k.openTimeMs >= alignedFrom && k.openTimeMs < toMs) rawBars.push(k);
      }
      continue;
    }

    // 2. Check partial cache (either open month or partial closed month)
    const partialHit = completeHit ?? readKlineCacheAnyRoot(feedId, symbol, m.key, baseMinutes, true);
    if (params.cacheOnly) {
      if (partialHit) {
        if (partialHit.external) externalHits++;
        else localHits++;
        for (const k of partialHit.klines) {
          if (k.openTimeMs >= alignedFrom && k.openTimeMs < toMs) rawBars.push(k);
        }
      }
      continue;
    }

    // Determine incremental fetch window (exact KVP KlineHistory algorithm)
    let fetchFrom = closed ? monthStartMs : Math.max(alignedFrom, monthStartMs);
    const fetchTo = closed ? monthEndMs : Math.min(toMs, monthEndMs);
    let canPersist = Boolean(partialHit) || fetchFrom <= monthStartMs;

    if (partialHit && partialHit.klines.length > 0) {
      const lastSavedMs = partialHit.klines[partialHit.klines.length - 1].openTimeMs;
      // Re-fetch from the last saved candle (it may have been open/incomplete)
      if (lastSavedMs >= fetchFrom && partialHit.klines[0].openTimeMs <= fetchFrom + baseMinutes * 60_000) {
        fetchFrom = lastSavedMs;
      }
    }

    let fresh: HistoricalKline[] = [];
    const wholeClosedMonth = closed && fetchFrom === monthStartMs && fetchTo === monthEndMs;
    if (fetchTo > fetchFrom) {
      try {
        fresh = await fetchRemoteKlinesSegment(
          feedId,
          symbol,
          baseMinutes,
          fetchFrom,
          fetchTo,
          m.key,
          wholeClosedMonth,
          params.signal
        );
        if (fresh.length > 0) remoteFetches++;
      } catch (err) {
        if (params.signal?.aborted) throw err;
        warnings.push(`${m.key}: ${err instanceof Error ? err.message : String(err)}`);
        canPersist = false;
      }
    } else if (partialHit) {
      if (partialHit.external) externalHits++;
      else localHits++;
    }

    const combined = partialHit ? mergeKlines(partialHit.klines, fresh) : fresh;
    if (canPersist && combined.length > 0 && fresh.length > 0) {
      try {
        writeKlineCachePrimary(feedId, symbol, m.key, baseMinutes, combined, !closed);
      } catch (err) {
        warnings.push(`cache write ${m.key}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    for (const k of combined) {
      if (k.openTimeMs >= alignedFrom && k.openTimeMs < toMs) rawBars.push(k);
    }
  }

  params.onProgress?.(1, `${symbol} complete`);

  const deduped = mergeKlines([], rawBars);
  const resampled = targetMinutes === baseMinutes ? deduped : resampleKlines(deduped, targetMinutes);

  let source: LoadHistoricalKlinesResult["source"] = "empty";
  if (resampled.length > 0) {
    if (remoteFetches === 0 && externalHits > 0 && localHits === 0) source = "external-kvp";
    else if (remoteFetches === 0) source = "local-cache";
    else if (localHits > 0 || externalHits > 0) source = "mixed";
    else source = "remote-cached";
  }

  return {
    feedId,
    symbol,
    interval: params.interval,
    baseMinutes,
    fromMs: alignedFrom,
    toMs,
    klines: resampled,
    source,
    cachedMonths: localHits + externalHits,
    fetchedMonths: remoteFetches,
    warnings,
  };
}

// ------------------------------------------------------------
// Daily Public Tick Archive Downloader (KVP PublicArchives -> .vtk)
// ------------------------------------------------------------
export function publicTickArchiveUrl(feedId: SupportedHistoryFeed, symbol: string, dayStr: string): string | null {
  const sym = encodeURIComponent(symbol.toUpperCase());
  switch (feedId) {
    case "binance-futures":
      return `https://data.binance.vision/data/futures/um/daily/aggTrades/${sym}/${sym}-aggTrades-${dayStr}.zip`;
    case "binance-spot":
      return `https://data.binance.vision/data/spot/daily/aggTrades/${sym}/${sym}-aggTrades-${dayStr}.zip`;
    case "bybit-linear":
      return `https://public.bybit.com/trading/${sym}/${sym}${dayStr}.csv.gz`;
    default:
      return null;
  }
}

export async function downloadTickDayToVtk(
  feedId: SupportedHistoryFeed,
  symbol: string,
  dayStr: string,
  signal?: AbortSignal
): Promise<{ status: "downloaded" | "skipped" | "missing"; trades: number; bytes: number }> {
  const safeSym = sanitizeSegment(symbol.toUpperCase(), "symbol");
  const ticksRoot = getTicksRoot();
  const target = tickDayPath(ticksRoot, feedId, safeSym, dayStr);

  // Skip already-complete days (matching KVP DataView.cs resume behavior)
  if (fs.existsSync(target)) {
    const stat = fs.statSync(target);
    if (stat.size > 1024) {
      return { status: "skipped", trades: Math.round(stat.size / 6), bytes: stat.size };
    }
  }

  const url = publicTickArchiveUrl(feedId, safeSym, dayStr);
  if (!url) throw new Error(`Feed ${feedId} does not publish daily public tick archives`);

  const resp = await fetchBufferWithRetry(url, signal, 2);
  if (resp.status === 404) {
    return { status: "missing", trades: 0, bytes: 0 };
  }
  if (!resp.ok) {
    throw new Error(`Archive HTTP ${resp.status} for ${dayStr}`);
  }

  const rawBuf = Buffer.from(await resp.arrayBuffer());
  const csv = feedId === "bybit-linear" ? extractGzipText(rawBuf) : extractFirstCsvFromZip(rawBuf);
  const ticks = feedId === "bybit-linear" ? parseBybitTradingCsv(csv) : parseBinanceAggTradesCsv(csv);

  if (ticks.length === 0) {
    return { status: "missing", trades: 0, bytes: 0 };
  }

  // Infer tickSize from first trade price precision (e.g. 0.1 for BTCUSDT perps, 0.01 for ETH, etc.)
  const tickSize = inferTickSizeFromTrades(ticks);
  const encoded = encodeKvpVtk(ticks, tickSize);

  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, encoded);
  fs.renameSync(tmp, target);

  return { status: "downloaded", trades: ticks.length, bytes: encoded.length };
}

function inferTickSizeFromTrades(ticks: KvpTick[]): number {
  let maxDecimals = 0;
  const sampleStep = Math.max(1, Math.floor(ticks.length / 200));
  for (let i = 0; i < ticks.length; i += sampleStep) {
    const s = String(ticks[i].price);
    const dot = s.indexOf(".");
    if (dot >= 0) {
      maxDecimals = Math.max(maxDecimals, Math.min(8, s.length - dot - 1));
    }
  }
  return maxDecimals === 0 ? 1 : Number((10 ** -maxDecimals).toFixed(maxDecimals));
}

// ------------------------------------------------------------
// Local .vtk Tick Day -> Serialized Footprint Candles
// Allows loading any local KVP .vtk day directly into the Footprint Chart!
// ------------------------------------------------------------
export interface SerializedFootprintLevel {
  price: number;
  bidVolume: number;
  askVolume: number;
  totalVolume: number;
  delta: number;
  tradeCount: number;
  buyTrades: number;
  sellTrades: number;
  maxTradeSize: number;
  imbalance: "ask" | "bid" | "neutral";
  isHighVolume: boolean;
  zScore: number;
}

export interface SerializedFootprintCandle {
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  delta: number;
  cumulativeDelta: number;
  levels: SerializedFootprintLevel[];
  sortedPrices: number[];
  tradeCount: number;
  maxVolumeAtLevel: number;
  complete: boolean;
  vwap: number;
  vwapStd: number;
  venueVolumes: Record<string, number>;
  isSynthetic: boolean;
}

export function loadLocalTickDayFootprint(params: {
  feedId: string;
  symbol: string;
  dayStr: string;
  timeframe: Timeframe;
  tickSize?: number;
  imbalanceThreshold?: number;
  maxCandles?: number;
}): {
  feedId: string;
  symbol: string;
  day: string;
  filePath: string;
  source: "local-vtk" | "external-kvp-vtk";
  tickSize: number;
  totalTrades: number;
  candles: SerializedFootprintCandle[];
} {
  const safeFeed = sanitizeSegment(params.feedId, "feedId");
  const safeSym = sanitizeSegment(params.symbol.toUpperCase(), "symbol");
  const stepMs = (INTERVAL_MINUTES[params.timeframe] ?? 5) * 60_000;
  const imbRatio = params.imbalanceThreshold ?? 3;

  let foundPath: string | null = null;
  let isExternal = false;
  for (const entry of getReadRoots("Ticks")) {
    try {
      const candidate = tickDayPath(entry.root, safeFeed, safeSym, params.dayStr);
      if (fs.existsSync(candidate)) {
        foundPath = candidate;
        isExternal = entry.external;
        break;
      }
    } catch {
      // ignore
    }
  }
  if (!foundPath) {
    throw new Error(`Local tick file not found for ${safeFeed}/${safeSym}/${params.dayStr}.vtk`);
  }

  const buf = fs.readFileSync(foundPath);
  const { tickSize: fileTick, ticks } = decodeKvpVtk(buf);
  if (!ticks.length) {
    return {
      feedId: safeFeed,
      symbol: safeSym,
      day: params.dayStr,
      filePath: foundPath,
      source: isExternal ? "external-kvp-vtk" : "local-vtk",
      tickSize: params.tickSize || fileTick,
      totalTrades: 0,
      candles: [],
    };
  }

  const chartTick = params.tickSize && params.tickSize > 0 ? params.tickSize : getAutoTickSize(ticks[0].price);
  const candleMap = new Map<
    number,
    {
      openTime: number;
      closeTime: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      delta: number;
      tradeCount: number;
      maxVolumeAtLevel: number;
      levels: Map<number, SerializedFootprintLevel>;
      vwap: number;
      vwapStd: number;
    }
  >();

  let sumPQ = 0;
  let sumP2Q = 0;
  let sumQ = 0;

  for (let i = 0; i < ticks.length; i++) {
    const tr = ticks[i];
    const openTime = Math.floor(tr.timeMs / stepMs) * stepMs;
    let c = candleMap.get(openTime);
    if (!c) {
      c = {
        openTime,
        closeTime: openTime + stepMs - 1,
        open: tr.price,
        high: tr.price,
        low: tr.price,
        close: tr.price,
        volume: 0,
        delta: 0,
        tradeCount: 0,
        maxVolumeAtLevel: 0,
        levels: new Map(),
        vwap: tr.price,
        vwapStd: 0,
      };
      candleMap.set(openTime, c);
    }

    if (tr.price > c.high) c.high = tr.price;
    if (tr.price < c.low) c.low = tr.price;
    c.close = tr.price;
    c.volume += tr.volume;
    c.tradeCount += 1;

    const isBuy = tr.side === "buy" || (tr.side === "none" && tr.price >= c.open);
    c.delta += isBuy ? tr.volume : -tr.volume;

    const rounded = roundToTick(tr.price, chartTick);
    let lv = c.levels.get(rounded);
    if (!lv) {
      lv = {
        price: rounded,
        bidVolume: 0,
        askVolume: 0,
        totalVolume: 0,
        delta: 0,
        tradeCount: 0,
        buyTrades: 0,
        sellTrades: 0,
        maxTradeSize: 0,
        imbalance: "neutral",
        isHighVolume: false,
        zScore: 0,
      };
      c.levels.set(rounded, lv);
    }
    if (isBuy) {
      lv.askVolume += tr.volume;
      lv.buyTrades += 1;
    } else {
      lv.bidVolume += tr.volume;
      lv.sellTrades += 1;
    }
    lv.totalVolume += tr.volume;
    lv.delta = lv.askVolume - lv.bidVolume;
    lv.tradeCount += 1;
    if (tr.volume > lv.maxTradeSize) lv.maxTradeSize = tr.volume;
    if (lv.totalVolume > c.maxVolumeAtLevel) c.maxVolumeAtLevel = lv.totalVolume;

    sumQ += tr.volume;
    sumPQ += tr.price * tr.volume;
    sumP2Q += tr.price * tr.price * tr.volume;
    if (sumQ > 0) {
      const vwap = sumPQ / sumQ;
      const variance = Math.max(0, sumP2Q / sumQ - vwap * vwap);
      c.vwap = vwap;
      c.vwapStd = Math.sqrt(variance);
    }
  }

  let cvd = 0;
  const venueKey = (safeFeed === "bybit-linear" ? "bybit-futures" : safeFeed) as Venue;
  const sortedKeys = [...candleMap.keys()].sort((a, b) => a - b);
  const limit = params.maxCandles ?? 500;
  const sliceKeys = sortedKeys.length > limit ? sortedKeys.slice(-limit) : sortedKeys;

  const candles: SerializedFootprintCandle[] = sliceKeys.map((k) => {
    const c = candleMap.get(k)!;
    cvd += c.delta;
    const sortedPrices = [...c.levels.keys()].sort((a, b) => a - b);
    const levels: SerializedFootprintLevel[] = sortedPrices.map((p) => {
      const lv = c.levels.get(p)!;
      if (lv.bidVolume > 0 && lv.askVolume / lv.bidVolume >= imbRatio) lv.imbalance = "ask";
      else if (lv.askVolume > 0 && lv.bidVolume / lv.askVolume >= imbRatio) lv.imbalance = "bid";
      return lv;
    });
    return {
      openTime: c.openTime,
      closeTime: c.closeTime,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
      delta: c.delta,
      cumulativeDelta: cvd,
      levels,
      sortedPrices,
      tradeCount: c.tradeCount,
      maxVolumeAtLevel: c.maxVolumeAtLevel,
      complete: true,
      vwap: c.vwap,
      vwapStd: c.vwapStd,
      venueVolumes: { [venueKey]: c.volume },
      isSynthetic: false,
    };
  });

  return {
    feedId: safeFeed,
    symbol: safeSym,
    day: params.dayStr,
    filePath: foundPath,
    source: isExternal ? "external-kvp-vtk" : "local-vtk",
    tickSize: chartTick,
    totalTrades: ticks.length,
    candles,
  };
}

// ------------------------------------------------------------
// Local Datasets Inventory Scanner (Klines + Ticks across primary & external KVP dirs)
// ------------------------------------------------------------
export interface LocalFileEntry {
  key: string; // "2025-06.5m.bin" or "2026-10-24.vtk"
  period: string; // "2025-06" or "2026-10-24"
  resolution?: string; // "1m" | "5m" | "15m"
  partial?: boolean;
  bytes: number;
  estimatedCount: number; // bars or ticks
  external: boolean;
  modifiedAt: number;
  tickSize?: number;
}

export interface LocalDatasetSummary {
  id: string;
  kind: "klines" | "ticks";
  feedId: string;
  symbol: string;
  totalBytes: number;
  fileCount: number;
  firstPeriod: string;
  lastPeriod: string;
  resolutions: string[];
  external: boolean;
  files: LocalFileEntry[];
}

export interface LocalStorageInventory {
  primaryRoot: string;
  externalKvpDirs: string[];
  detectedKvpDirs: string[];
  totalBytes: number;
  klineBytes: number;
  tickBytes: number;
  freeBytes: number | null;
  datasets: LocalDatasetSummary[];
  storage: StoredLocalStorageConfig;
}

/** Detect common local KVP (Trading Hub) installation folders so users can link them in one click. */
export function detectExistingKvpDirs(): string[] {
  const candidates = [
    "D:\\Trading Hub",
    "C:\\Trading Hub",
    "E:\\Trading Hub",
    "H:\\",
  ];
  const found: string[] = [];
  for (const c of candidates) {
    try {
      if (!fs.existsSync(/*turbopackIgnore: true*/ c)) continue;
      const hasKlines = fs.existsSync(/*turbopackIgnore: true*/ path.join(c, "Klines"));
      const hasTicks =
        fs.existsSync(/*turbopackIgnore: true*/ path.join(c, "Ticks")) ||
        fs.existsSync(/*turbopackIgnore: true*/ path.join(c, "binance-futures"));
      if (hasKlines || hasTicks) found.push(c);
    } catch {
      // ignore permission errors
    }
  }
  return found;
}

function getAvailableDiskSpace(dir: string): number | null {
  try {
    const checkDir = fs.existsSync(dir) ? dir : path.dirname(dir);
    if (typeof fs.statfsSync === "function") {
      const st = fs.statfsSync(checkDir);
      return Number(st.bavail) * Number(st.bsize);
    }
  } catch {
    // Not supported or inaccessible
  }
  return null;
}

export function scanLocalDatasets(): LocalStorageInventory {
  const cfg = loadConfig();
  const primaryRoot = getPrimaryMarketDataRoot(cfg);
  const byKey = new Map<string, LocalDatasetSummary>();

  const scanRoot = (root: string, kind: "klines" | "ticks", external: boolean) => {
    if (!fs.existsSync(root)) return;
    let feedDirs: fs.Dirent[];
    try {
      feedDirs = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      return;
    }

    for (const feedEnt of feedDirs) {
      if (!feedEnt.isDirectory()) continue;
      const feedId = feedEnt.name;
      // Skip unrelated root directories if scanning a drive root like H:\
      if (external && !/^(binance|bybit|okx|bitget|hyperliquid|deribit|coinbase|gate|kucoin|kraken|htx|rithmic|databento|tradovate|importado)/i.test(feedId)) {
        continue;
      }
      const feedPath = path.join(root, feedId);
      let symDirs: fs.Dirent[];
      try {
        symDirs = fs.readdirSync(feedPath, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const symEnt of symDirs) {
        if (!symEnt.isDirectory()) continue;
        const symbol = symEnt.name.toUpperCase();
        const symPath = path.join(feedPath, symEnt.name);
        let files: fs.Dirent[];
        try {
          files = fs.readdirSync(symPath, { withFileTypes: true });
        } catch {
          continue;
        }

        const entries: LocalFileEntry[] = [];
        for (const f of files) {
          if (!f.isFile()) continue;
          const full = path.join(symPath, f.name);
          let st: fs.Stats;
          try {
            st = fs.statSync(full);
          } catch {
            continue;
          }

          if (kind === "klines") {
            const match = /^(\d{4}-\d{2})\.(\d+m)(?:\.[^.]+)?(\.parcial)?\.bin$/i.exec(f.name);
            if (!match) continue;
            entries.push({
              key: f.name,
              period: match[1],
              resolution: match[2],
              partial: Boolean(match[3]),
              bytes: st.size,
              estimatedCount: Math.max(0, Math.floor((st.size - 4) / 105)),
              external,
              modifiedAt: st.mtimeMs,
            });
          } else {
            const match = /^(\d{4}-\d{2}-\d{2})\.vtk$/i.exec(f.name);
            if (!match) continue;
            let tickSize: number | undefined;
            try {
              const fd = fs.openSync(full, "r");
              const head = Buffer.alloc(32);
              const read = fs.readSync(fd, head, 0, 32, 0);
              fs.closeSync(fd);
              tickSize = readKvpVtkHeader(head.subarray(0, read))?.tickSize;
            } catch {
              // ignore
            }
            entries.push({
              key: f.name,
              period: match[1],
              bytes: st.size,
              estimatedCount: Math.max(0, Math.floor(st.size / 6)),
              external,
              modifiedAt: st.mtimeMs,
              tickSize,
            });
          }
        }

        if (!entries.length) continue;

        const id = `${kind}:${feedId}:${symbol}:${external ? "ext" : "local"}`;
        const existing = byKey.get(id);
        if (existing) {
          existing.files.push(...entries);
        } else {
          byKey.set(id, {
            id,
            kind,
            feedId,
            symbol,
            totalBytes: 0,
            fileCount: 0,
            firstPeriod: "",
            lastPeriod: "",
            resolutions: [],
            external,
            files: entries,
          });
        }
      }
    }
  };

  for (const r of getReadRoots("Klines")) scanRoot(r.root, "klines", r.external);
  for (const r of getReadRoots("Ticks")) scanRoot(r.root, "ticks", r.external);

  let klineBytes = 0;
  let tickBytes = 0;
  const datasets: LocalDatasetSummary[] = [];

  for (const ds of byKey.values()) {
    ds.files.sort((a, b) => b.period.localeCompare(a.period) || a.key.localeCompare(b.key));
    ds.fileCount = ds.files.length;
    ds.totalBytes = ds.files.reduce((sum, f) => sum + f.bytes, 0);
    ds.lastPeriod = ds.files[0]?.period ?? "";
    ds.firstPeriod = ds.files[ds.files.length - 1]?.period ?? "";
    ds.resolutions = [...new Set(ds.files.map((f) => f.resolution).filter((r): r is string => Boolean(r)))].sort(
      (a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10)
    );
    if (ds.kind === "klines") klineBytes += ds.totalBytes;
    else tickBytes += ds.totalBytes;
    datasets.push(ds);
  }

  datasets.sort((a, b) => b.totalBytes - a.totalBytes);

  return {
    primaryRoot,
    externalKvpDirs: cfg.storage.externalKvpDirs,
    detectedKvpDirs: detectExistingKvpDirs(),
    totalBytes: klineBytes + tickBytes,
    klineBytes,
    tickBytes,
    freeBytes: getAvailableDiskSpace(primaryRoot),
    datasets,
    storage: cfg.storage,
  };
}

export function deleteLocalFiles(params: {
  kind: "klines" | "ticks";
  feedId: string;
  symbol: string;
  fileNames?: string[]; // omit to delete entire symbol folder in primary root
}): { deletedCount: number; freedBytes: number } {
  const safeFeed = sanitizeSegment(params.feedId, "feedId");
  const safeSym = sanitizeSegment(params.symbol.toUpperCase(), "symbol");
  const root = params.kind === "klines" ? getKlinesRoot() : getTicksRoot();
  const symDir = assertPathInside(root, path.join(root, safeFeed, safeSym));

  if (!fs.existsSync(symDir)) return { deletedCount: 0, freedBytes: 0 };

  let deletedCount = 0;
  let freedBytes = 0;

  const targets = params.fileNames?.length
    ? params.fileNames.map((f) => assertPathInside(symDir, path.join(symDir, sanitizeSegment(f, "fileName"))))
    : fs.readdirSync(symDir).map((f) => assertPathInside(symDir, path.join(symDir, f)));

  for (const filePath of targets) {
    if (!fs.existsSync(filePath)) continue;
    const st = fs.statSync(filePath);
    if (!st.isFile()) continue;
    fs.unlinkSync(filePath);
    deletedCount++;
    freedBytes += st.size;
  }

  // Clean up empty symbol folder
  try {
    if (fs.existsSync(symDir) && fs.readdirSync(symDir).length === 0) {
      fs.rmdirSync(symDir);
    }
  } catch {
    // ignore
  }

  return { deletedCount, freedBytes };
}

// ------------------------------------------------------------
// Background Download Job Manager (Klines & Ticks) + KlineKeeper Sync
// ------------------------------------------------------------
export interface DownloadJobState {
  id: string;
  kind: "klines" | "ticks" | "keeper";
  feedId: string;
  symbol: string;
  status: "running" | "done" | "cancelled" | "error";
  progress: number; // 0..1
  message: string;
  startedAt: number;
  finishedAt?: number;
  completedUnits: number;
  totalUnits: number;
  skippedUnits: number;
  missingUnits: number;
  recordCount: number; // klines or trades
  error?: string;
}

interface ActiveJobInternal {
  state: DownloadJobState;
  controller: AbortController;
}

const globalJobs = globalThis as unknown as {
  __orderflowDownloadJobs?: Map<string, ActiveJobInternal>;
  __orderflowKeeperStatus?: { running: boolean; lastRunAt: number | null; message: string; items: Record<string, string> };
};

function jobsMap(): Map<string, ActiveJobInternal> {
  if (!globalJobs.__orderflowDownloadJobs) {
    globalJobs.__orderflowDownloadJobs = new Map();
  }
  return globalJobs.__orderflowDownloadJobs;
}

function keeperState() {
  if (!globalJobs.__orderflowKeeperStatus) {
    globalJobs.__orderflowKeeperStatus = { running: false, lastRunAt: null, message: "", items: {} };
  }
  return globalJobs.__orderflowKeeperStatus;
}

function pruneOldJobs(): void {
  const map = jobsMap();
  if (map.size <= 20) return;
  const completed = [...map.entries()]
    .filter(([, j]) => j.state.status !== "running")
    .sort((a, b) => a[1].state.startedAt - b[1].state.startedAt);
  for (const [id] of completed.slice(0, map.size - 20)) {
    map.delete(id);
  }
}

export function listDownloadJobs(): DownloadJobState[] {
  return [...jobsMap().values()]
    .map((j) => ({ ...j.state }))
    .sort((a, b) => b.startedAt - a.startedAt);
}

export function getDownloadJob(id: string): DownloadJobState | null {
  const entry = jobsMap().get(id);
  return entry ? { ...entry.state } : null;
}

export function cancelDownloadJob(id: string): boolean {
  const entry = jobsMap().get(id);
  if (!entry || entry.state.status !== "running") return false;
  entry.controller.abort();
  entry.state.status = "cancelled";
  entry.state.finishedAt = Date.now();
  entry.state.message = "已取消下载（已落盘数据保留）";
  return true;
}

export function startKlinesDownloadJob(params: {
  feedId: SupportedHistoryFeed;
  symbol: string;
  resolutions: Array<"1m" | "5m" | "15m">;
  fromMs: number;
  toMs: number;
}): DownloadJobState {
  pruneOldJobs();
  const safeSym = sanitizeSegment(params.symbol.toUpperCase(), "symbol");
  const resolutions: Array<"1m" | "5m" | "15m"> = params.resolutions.length ? params.resolutions : ["5m"];
  const id = crypto.randomUUID().slice(0, 12);
  const controller = new AbortController();
  const state: DownloadJobState = {
    id,
    kind: "klines",
    feedId: params.feedId,
    symbol: safeSym,
    status: "running",
    progress: 0,
    message: `准备下载 ${safeSym} (${resolutions.join(", ")}) 历史 K 线…`,
    startedAt: Date.now(),
    completedUnits: 0,
    totalUnits: resolutions.length,
    skippedUnits: 0,
    missingUnits: 0,
    recordCount: 0,
  };
  jobsMap().set(id, { state, controller });

  void (async () => {
    try {
      for (let i = 0; i < resolutions.length; i++) {
        if (controller.signal.aborted) break;
        const res = resolutions[i];
        const result = await loadHistoricalKlines({
          feedId: params.feedId,
          symbol: safeSym,
          interval: res,
          fromMs: params.fromMs,
          toMs: params.toMs,
          signal: controller.signal,
          onProgress: (frac, msg) => {
            state.progress = Math.min(0.99, (i + frac) / resolutions.length);
            state.message = `${msg} (${i + 1}/${resolutions.length})`;
          },
        });
        state.recordCount += result.klines.length;
        state.completedUnits = i + 1;
        state.skippedUnits += result.cachedMonths;
      }
      if (!controller.signal.aborted) {
        state.status = "done";
        state.progress = 1;
        state.finishedAt = Date.now();
        state.message = `下载完成：共 ${state.recordCount.toLocaleString()} 根 K 线（已按月缓存为 KVP 兼容 .bin）`;
      }
    } catch (err) {
      if (controller.signal.aborted) {
        state.status = "cancelled";
        state.message = "下载已取消，已完成的月份缓存保留";
      } else {
        state.status = "error";
        state.error = err instanceof Error ? err.message : String(err);
        state.message = `下载失败: ${state.error}`;
      }
      state.finishedAt = Date.now();
    }
  })();

  return { ...state };
}

function enumerateUtcDays(fromDateStr: string, toDateStr: string): string[] {
  const from = new Date(`${fromDateStr}T00:00:00Z`);
  const to = new Date(`${toDateStr}T00:00:00Z`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new Error("Invalid UTC date range");
  }
  // Yesterday UTC is the latest complete day published by Binance/Bybit public archives
  const todayUtc = new Date();
  todayUtc.setUTCHours(0, 0, 0, 0);
  const maxDayMs = todayUtc.getTime() - 86_400_000;
  const endMs = Math.min(to.getTime(), maxDayMs);

  const days: string[] = [];
  for (let ms = from.getTime(); ms <= endMs; ms += 86_400_000) {
    days.push(formatUtcDay(new Date(ms)));
    if (days.length >= 730) break; // safety guard
  }
  return days;
}

export function startTicksDownloadJob(params: {
  feedId: SupportedHistoryFeed;
  symbol: string;
  fromDate: string; // yyyy-MM-dd
  toDate: string; // yyyy-MM-dd
}): DownloadJobState {
  pruneOldJobs();
  if (!supportsPublicTickArchive(params.feedId)) {
    throw new Error(`Feed ${params.feedId} does not support public daily tick archives (use binance-futures, binance-spot, or bybit-linear).`);
  }
  const safeSym = sanitizeSegment(params.symbol.toUpperCase(), "symbol");
  const days = enumerateUtcDays(params.fromDate, params.toDate);
  if (days.length === 0) {
    throw new Error("日期范围内没有已收盘的完整 UTC 交易日（今日归档将于次日发布）");
  }

  const id = crypto.randomUUID().slice(0, 12);
  const controller = new AbortController();
  const state: DownloadJobState = {
    id,
    kind: "ticks",
    feedId: params.feedId,
    symbol: safeSym,
    status: "running",
    progress: 0,
    message: `准备下载 ${safeSym} ${days.length} 天逐笔归档 (.vtk)…`,
    startedAt: Date.now(),
    completedUnits: 0,
    totalUnits: days.length,
    skippedUnits: 0,
    missingUnits: 0,
    recordCount: 0,
  };
  jobsMap().set(id, { state, controller });

  void (async () => {
    try {
      let fetchedCount = 0;
      for (let i = 0; i < days.length; i++) {
        if (controller.signal.aborted) break;
        const day = days[i];
        let eta = "";
        if (fetchedCount > 0) {
          const avgMs = (Date.now() - state.startedAt) / fetchedCount;
          const leftSec = Math.round((avgMs * (days.length - i)) / 1000);
          eta = leftSec < 60 ? ` · 预计剩余 ~${leftSec}s` : ` · 预计剩余 ~${Math.ceil(leftSec / 60)}m`;
        }
        state.message = `${safeSym} ${day}: 下载并转换为 .vtk… (${i + 1}/${days.length})${eta}`;
        const r = await downloadTickDayToVtk(params.feedId, safeSym, day, controller.signal);
        if (r.status === "downloaded") {
          fetchedCount++;
          state.completedUnits++;
          state.recordCount += r.trades;
        } else if (r.status === "skipped") {
          state.skippedUnits++;
        } else {
          state.missingUnits++;
        }
        state.progress = (i + 1) / days.length;
      }
      if (!controller.signal.aborted) {
        state.status = "done";
        state.progress = 1;
        state.finishedAt = Date.now();
        state.message = `完成：下载 ${state.completedUnits} 天 (${state.recordCount.toLocaleString()} 笔成交)` +
          (state.skippedUnits ? `，跳过已有 ${state.skippedUnits} 天` : "") +
          (state.missingUnits ? `，尚未发布 ${state.missingUnits} 天` : "");
      }
    } catch (err) {
      if (controller.signal.aborted) {
        state.status = "cancelled";
        state.message = `已取消：保留已下载的 ${state.completedUnits} 天 .vtk 文件`;
      } else {
        state.status = "error";
        state.error = err instanceof Error ? err.message : String(err);
        state.message = `逐笔下载失败: ${state.error}`;
      }
      state.finishedAt = Date.now();
    }
  })();

  return { ...state };
}

// ------------------------------------------------------------
// KlineKeeper — Background incremental sync (KVP KlineKeeper.cs)
// ------------------------------------------------------------
export function getKlineKeeperStatus() {
  return { ...keeperState(), items: { ...keeperState().items } };
}

export function trackInstrumentInKeeper(feedId: SupportedHistoryFeed, symbol: string): void {
  const cfg = loadConfig();
  if (!cfg.storage.klineKeeper.enabled || !cfg.storage.klineKeeper.autoTrackOpenCharts) return;
  const key = `${feedId}|${symbol.toUpperCase()}`;
  if (cfg.storage.klineKeeper.instruments.includes(key)) return;
  if (cfg.storage.klineKeeper.instruments.length >= 60) return;
  cfg.storage.klineKeeper.instruments.push(key);
  saveConfig(cfg);
}

export function triggerKlineKeeperSync(): { started: boolean; status: ReturnType<typeof getKlineKeeperStatus> } {
  const st = keeperState();
  if (st.running) return { started: false, status: getKlineKeeperStatus() };

  const cfg = loadConfig();
  const keys = [...cfg.storage.klineKeeper.instruments];
  const daysBack = Math.min(1825, Math.max(7, cfg.storage.klineKeeper.daysBack));

  st.running = true;
  st.message = keys.length ? `正在增量同步 ${keys.length} 个关注品种…` : "关注列表为空";

  void (async () => {
    try {
      const now = Date.now();
      const fromMs = now - daysBack * 86_400_000;
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        const [rawFeed, rawSym] = key.split("|");
        if (!rawFeed || !rawSym) continue;
        const feedId = resolveHistoryFeed(rawFeed);
        const sym = rawSym.toUpperCase();
        st.message = `同步 K 线 (${i + 1}/${keys.length}): ${sym} · ${feedId}`;
        try {
          const r5 = await loadHistoricalKlines({ feedId, symbol: sym, interval: "5m", fromMs, toMs: now });
          const r15 = await loadHistoricalKlines({ feedId, symbol: sym, interval: "15m", fromMs, toMs: now });
          st.items[key] = `已同步 5m(${r5.klines.length.toLocaleString()}) / 15m(${r15.klines.length.toLocaleString()})`;
        } catch (err) {
          st.items[key] = `失败: ${err instanceof Error ? err.message : String(err)}`;
        }
      }
      st.lastRunAt = Date.now();
      st.message = keys.length ? `同步完成（${keys.length} 个品种已更新至本地 .bin）` : "关注列表为空";
    } finally {
      st.running = false;
    }
  })();

  return { started: true, status: getKlineKeeperStatus() };
}

export function normalizeExternalKvpDirs(dirs: string[]): string[] {
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const raw of dirs) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const resolved = path.resolve(trimmed);
    const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`目录不存在或不可访问: ${trimmed}`);
    }
    seen.add(key);
    valid.push(resolved);
  }
  return valid;
}

export { estimateBuyVolume };
