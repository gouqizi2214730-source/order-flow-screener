// ============================================================
// HISTORICAL K-LINE ENGINE (Client-safe pure helpers)
// - Converts historical K-line bars into KVP-style synthetic FootprintCandles
// - Merges historical bars seamlessly with live WebSocket candles
// - Hydrates serialized local .vtk tick footprints
// - Computes EMA, Bollinger Bands, VWAP, and Heikin Ashi
// ============================================================

import { roundToTick } from "@/lib/engine/orderFlowEngine";
import type { FootprintCandle, FootprintLevel, Timeframe, Venue } from "@/lib/types/market";

export type HistoricalInterval = Timeframe | "1d";
export type KlineChartStyle = "candles" | "bars" | "heikinAshi" | "line";

export interface HistoricalKlineBar {
  openTimeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  buyVolume: number;
  hasBuyVolume: boolean;
}

export interface SerializedFootprintCandleDTO {
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  delta: number;
  cumulativeDelta: number;
  levels: FootprintLevel[];
  sortedPrices: number[];
  tradeCount: number;
  maxVolumeAtLevel: number;
  complete: boolean;
  vwap: number;
  vwapStd: number;
  venueVolumes: Partial<Record<Venue, number>>;
  isSynthetic: boolean;
}

export const HISTORICAL_INTERVAL_MS: Record<HistoricalInterval, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

/** Estimate taker buy volume from candle shape when exchange omits buyVolume (exact KVP formula). */
export function effectiveBuyVolume(bar: HistoricalKlineBar): number {
  if (bar.hasBuyVolume) {
    return Math.min(bar.volume, Math.max(0, bar.buyVolume));
  }
  const range = bar.high - bar.low;
  if (!(range > 0) || !(bar.volume > 0)) return bar.volume / 2;
  const frac = Math.min(1, Math.max(0, (bar.close - bar.low) / range));
  return bar.volume * frac;
}

export function barDelta(bar: HistoricalKlineBar): number {
  const buy = effectiveBuyVolume(bar);
  const sell = Math.max(0, bar.volume - buy);
  return buy - sell;
}

/**
 * Convert historical K-lines into KVP-style synthetic FootprintCandles:
 * authentic OHLC, volume, delta, CVD, and VWAP, with empty footprint levels so the
 * renderer draws clean historical candlesticks instead of fabricated price-level clusters.
 */
export function klinesToSyntheticFootprintCandles(
  klines: HistoricalKlineBar[],
  timeframe: Timeframe,
  tickSize: number,
  venue: Venue
): FootprintCandle[] {
  const stepMs = HISTORICAL_INTERVAL_MS[timeframe];
  const sorted = [...klines].sort((a, b) => a.openTimeMs - b.openTimeMs);
  const safeTick = tickSize > 0 && Number.isFinite(tickSize) ? tickSize : 1;

  let cvd = 0;
  let sumQ = 0;
  let sumPQ = 0;
  let sumP2Q = 0;

  return sorted.map((bar) => {
    const buy = effectiveBuyVolume(bar);
    const delta = buy - Math.max(0, bar.volume - buy);
    cvd += delta;

    const typical = (bar.high + bar.low + bar.close) / 3;
    sumQ += bar.volume;
    sumPQ += typical * bar.volume;
    sumP2Q += typical * typical * bar.volume;
    const vwap = sumQ > 0 ? sumPQ / sumQ : bar.close;
    const vwapStd = sumQ > 0 ? Math.sqrt(Math.max(0, sumP2Q / sumQ - vwap * vwap)) : 0;

    const rLow = roundToTick(bar.low, safeTick);
    const rHigh = roundToTick(bar.high, safeTick);
    const sortedPrices = rLow === rHigh ? [rLow] : [Math.min(rLow, rHigh), Math.max(rLow, rHigh)];

    return {
      openTime: bar.openTimeMs,
      closeTime: bar.openTimeMs + stepMs - 1,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume,
      delta,
      cumulativeDelta: cvd,
      levels: new Map<number, FootprintLevel>(),
      sortedPrices,
      tradeCount: Math.max(1, Math.round(bar.volume > 0 ? 4 : 0)),
      maxVolumeAtLevel: 0,
      complete: true,
      vwap,
      vwapStd,
      venueVolumes: { [venue]: bar.volume },
      isSynthetic: true,
      buyVolume: buy,
    };
  });
}

/**
 * Seamlessly stitch historical synthetic candles before live WebSocket candles.
 * Live candles always own openTime >= firstLiveOpenTime; CVD continues smoothly.
 */
export function mergeHistoricalAndLiveCandles(
  historical: FootprintCandle[],
  liveCandles: FootprintCandle[],
  liveCurrent: FootprintCandle | null
): FootprintCandle[] {
  const liveAll = liveCurrent ? [...liveCandles, liveCurrent] : [...liveCandles];
  if (!historical.length) return liveAll;
  if (!liveAll.length) return historical;

  const firstLiveOpen = liveAll[0].openTime;
  const prefix = historical.filter((c) => c.openTime < firstLiveOpen);
  if (!prefix.length) return liveAll;

  const histEndCvd = prefix[prefix.length - 1].cumulativeDelta;
  const liveShifted = liveAll.map((c) => ({
    ...c,
    cumulativeDelta: histEndCvd + c.cumulativeDelta,
  }));

  return [...prefix, ...liveShifted];
}

/** Stitch live currentCandle / ticker into a HistoricalKlineBar array so the right edge ticks live. */
export function stitchLiveBarToKlines(
  historical: HistoricalKlineBar[],
  interval: HistoricalInterval,
  liveCandles: FootprintCandle[],
  liveCurrent: FootprintCandle | null,
  livePrice?: number
): HistoricalKlineBar[] {
  if (!liveCandles.length && !liveCurrent && !livePrice) return historical;
  const stepMs = HISTORICAL_INTERVAL_MS[interval];
  const map = new Map<number, HistoricalKlineBar>();
  for (const k of historical) {
    map.set(k.openTimeMs, { ...k });
  }

  const allLive = liveCurrent ? [...liveCandles, liveCurrent] : [...liveCandles];
  for (const c of allLive) {
    if (!(c.open > 0) || !Number.isFinite(c.high) || !Number.isFinite(c.low)) continue;
    const bucket = Math.floor(c.openTime / stepMs) * stepMs;
    const buyVol = (c.volume + c.delta) / 2;
    const existing = map.get(bucket);
    if (!existing) {
      map.set(bucket, {
        openTimeMs: bucket,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
        buyVolume: Math.max(0, buyVol),
        hasBuyVolume: true,
      });
    } else if (c.openTime === bucket && c.closeTime - c.openTime + 1 === stepMs) {
      // Exact same timeframe bucket: live candle may have partial session data; merge extremes
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      if (c.volume > existing.volume) {
        existing.volume = c.volume;
        existing.buyVolume = Math.max(0, buyVol);
        existing.hasBuyVolume = true;
      }
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
    }
  }

  const out = [...map.values()].sort((a, b) => a.openTimeMs - b.openTimeMs);
  if (out.length && livePrice && Number.isFinite(livePrice) && livePrice > 0) {
    const last = out[out.length - 1];
    if (Date.now() - last.openTimeMs < stepMs * 2) {
      last.close = livePrice;
      if (livePrice > last.high) last.high = livePrice;
      if (livePrice < last.low) last.low = livePrice;
    }
  }
  return out;
}

export function hydrateSerializedFootprintCandles(dtos: SerializedFootprintCandleDTO[]): FootprintCandle[] {
  return dtos.map((d) => ({
    openTime: d.openTime,
    closeTime: d.closeTime,
    open: d.open,
    high: d.high,
    low: d.low,
    close: d.close,
    volume: d.volume,
    delta: d.delta,
    cumulativeDelta: d.cumulativeDelta,
    levels: new Map(d.levels.map((lv) => [lv.price, lv])),
    sortedPrices: d.sortedPrices,
    tradeCount: d.tradeCount,
    maxVolumeAtLevel: d.maxVolumeAtLevel,
    complete: d.complete,
    vwap: d.vwap,
    vwapStd: d.vwapStd,
    venueVolumes: d.venueVolumes,
    isSynthetic: d.isSynthetic,
  }));
}

// ------------------------------------------------------------
// Technical Overlays for Historical K-Line Chart
// ------------------------------------------------------------
export function computeEMA(bars: HistoricalKlineBar[], period: number): Array<number | null> {
  if (!bars.length || period <= 0) return [];
  const k = 2 / (period + 1);
  const out: Array<number | null> = new Array(bars.length).fill(null);
  let sum = 0;
  let ema = 0;
  for (let i = 0; i < bars.length; i++) {
    const close = bars[i].close;
    if (i < period - 1) {
      sum += close;
    } else if (i === period - 1) {
      sum += close;
      ema = sum / period;
      out[i] = ema;
    } else {
      ema = close * k + ema * (1 - k);
      out[i] = ema;
    }
  }
  return out;
}

export interface BollingerPoint {
  mid: number | null;
  upper: number | null;
  lower: number | null;
}

export function computeBollinger(
  bars: HistoricalKlineBar[],
  period = 20,
  mult = 2
): BollingerPoint[] {
  const out: BollingerPoint[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i++) {
    if (i < period - 1) {
      out[i] = { mid: null, upper: null, lower: null };
      continue;
    }
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += bars[j].close;
    const mean = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const diff = bars[j].close - mean;
      sq += diff * diff;
    }
    const std = Math.sqrt(sq / period);
    out[i] = { mid: mean, upper: mean + mult * std, lower: mean - mult * std };
  }
  return out;
}

export function computeAnchoredVWAP(bars: HistoricalKlineBar[]): number[] {
  const out: number[] = new Array(bars.length);
  let sumQ = 0;
  let sumPQ = 0;
  let lastDay = -1;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const day = Math.floor(b.openTimeMs / 86_400_000);
    // Reset VWAP at UTC session boundary when viewing intraday (< 1d)
    if (bars.length > 1 && bars[1].openTimeMs - bars[0].openTimeMs < 86_400_000 && day !== lastDay) {
      sumQ = 0;
      sumPQ = 0;
      lastDay = day;
    }
    const tp = (b.high + b.low + b.close) / 3;
    sumQ += b.volume;
    sumPQ += tp * b.volume;
    out[i] = sumQ > 0 ? sumPQ / sumQ : b.close;
  }
  return out;
}

export function computeHeikinAshi(bars: HistoricalKlineBar[]): HistoricalKlineBar[] {
  const out: HistoricalKlineBar[] = new Array(bars.length);
  let prevOpen = 0;
  let prevClose = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const haClose = (b.open + b.high + b.low + b.close) / 4;
    const haOpen = i === 0 ? (b.open + b.close) / 2 : (prevOpen + prevClose) / 2;
    const haHigh = Math.max(b.high, haOpen, haClose);
    const haLow = Math.min(b.low, haOpen, haClose);
    out[i] = { ...b, open: haOpen, high: haHigh, low: haLow, close: haClose };
    prevOpen = haOpen;
    prevClose = haClose;
  }
  return out;
}
