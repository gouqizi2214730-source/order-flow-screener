"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import { useUIStore } from "@/lib/store/uiStore";
import { useLocalHistoryStore } from "@/lib/store/localHistoryStore";
import { useCanvas, withAlpha, monoFont, type Palette } from "@/hooks/useCanvas";
import { useLocale } from "@/hooks/useLocale";
import { formatCompact, formatPriceValue, formatSigned, priceDecimals } from "@/lib/format";
import { displaySymbol } from "@/lib/config/stocks";
import { Icon } from "@/components/ui/Icons";
import { Button, Panel, Segmented } from "@/components/ui/Primitives";
import {
  barDelta,
  computeAnchoredVWAP,
  computeBollinger,
  computeEMA,
  computeHeikinAshi,
  effectiveBuyVolume,
  HISTORICAL_INTERVAL_MS,
  stitchLiveBarToKlines,
  type HistoricalInterval,
  type HistoricalKlineBar,
  type KlineChartStyle,
} from "@/lib/engine/historicalKlines";
import type { HistoricalKlinesApiResponse, HistorySourceTag } from "@/hooks/useHistoricalKlines";

const INTERVALS: { value: HistoricalInterval; label: string }[] = [
  { value: "1m", label: "1m" },
  { value: "5m", label: "5m" },
  { value: "15m", label: "15m" },
  { value: "30m", label: "30m" },
  { value: "1h", label: "1H" },
  { value: "4h", label: "4H" },
  { value: "1d", label: "1D" },
];

const RANGE_PRESETS: { days: number; labelZh: string; labelEn: string }[] = [
  { days: 1, labelZh: "24小时", labelEn: "24H" },
  { days: 3, labelZh: "3天", labelEn: "3D" },
  { days: 7, labelZh: "7天", labelEn: "7D" },
  { days: 30, labelZh: "30天", labelEn: "30D" },
  { days: 90, labelZh: "90天", labelEn: "90D" },
  { days: 180, labelZh: "半年", labelEn: "180D" },
  { days: 365, labelZh: "1年", labelEn: "1Y" },
  { days: 730, labelZh: "2年", labelEn: "2Y" },
];

const AXIS_W = 82;
const TIME_H = 24;
const RIGHT_MARGIN_BARS = 4;

interface ViewState {
  barW: number;
  scrollBars: number; // bars scrolled left from right edge (0 = pinned to latest bar)
  autoY: boolean;
  minY: number;
  maxY: number;
}

type DragMode =
  | { kind: "pan"; startX: number; startY: number; scrollBars: number; minY: number; maxY: number }
  | { kind: "price"; startY: number; minY: number; maxY: number };

function formatAxisTime(ms: number, interval: HistoricalInterval): string {
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  if (interval === "1d") {
    return `${d.getFullYear()}-${mm}-${dd}`;
  }
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}/${dd} ${hh}:${mi}`;
}

function formatFullTime(ms: number): string {
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

function toInputDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export default function HistoricalKlineChart() {
  const { locale, t } = useLocale();
  const sessionSymbol = useSessionStore((s) => s.symbol);
  const sessionVenue = useSessionStore((s) => s.venue);
  const sessionMarketType = useSessionStore((s) => s.marketType);
  const sessionTimeframe = useSessionStore((s) => s.timeframe);
  const tickSize = useSessionStore((s) => s.tickSize);
  const liveCandles = useSessionStore((s) => s.candles);
  const liveCurrent = useSessionStore((s) => s.currentCandle);
  const ticker = useSessionStore((s) => s.ticker);

  const setView = useUIStore((s) => s.setView);
  const setControlCenterTab = useUIStore((s) => s.setControlCenterTab);
  const klineTarget = useLocalHistoryStore((s) => s.klineTarget);
  const clearKlineTarget = useLocalHistoryStore((s) => s.clearKlineTarget);
  const cacheVersion = useLocalHistoryStore((s) => s.cacheVersion);

  const [overrideFeed, setOverrideFeed] = useState<string | null>(null);
  const [overrideSymbol, setOverrideSymbol] = useState<string | null>(null);
  const [interval, setInterval] = useState<HistoricalInterval>(sessionTimeframe);
  const [rangeDays, setRangeDays] = useState<number>(7);
  const [customFrom, setCustomFrom] = useState<string>("");
  const [customTo, setCustomTo] = useState<string>("");
  const [cacheOnly, setCacheOnly] = useState<boolean>(false);

  const [chartStyle, setChartStyle] = useState<KlineChartStyle>("candles");
  const [showEma, setShowEma] = useState<boolean>(true);
  const [showVwap, setShowVwap] = useState<boolean>(true);
  const [showBoll, setShowBoll] = useState<boolean>(false);
  const [subPane, setSubPane] = useState<"volume" | "delta">("volume");

  const [rawBars, setRawBars] = useState<HistoricalKlineBar[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [sourceTag, setSourceTag] = useState<HistorySourceTag>("empty");
  const [resolvedFeed, setResolvedFeed] = useState<string>("binance-futures");
  const [cachedMonths, setCachedMonths] = useState<number>(0);
  const [fetchedMonths, setFetchedMonths] = useState<number>(0);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string>("");
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  // Consume external navigation target from Local Data Manager
  useEffect(() => {
    if (!klineTarget) return;
    const id = setTimeout(() => {
      setOverrideFeed(klineTarget.feedId);
      setOverrideSymbol(klineTarget.symbol);
      if (klineTarget.interval) setInterval(klineTarget.interval);
      if (klineTarget.fromMs && klineTarget.toMs) {
        setCustomFrom(toInputDate(klineTarget.fromMs));
        setCustomTo(toInputDate(klineTarget.toMs));
      } else {
        setCustomFrom("");
        setCustomTo("");
      }
      if (typeof klineTarget.cacheOnly === "boolean") setCacheOnly(klineTarget.cacheOnly);
      clearKlineTarget();
    }, 0);
    return () => clearTimeout(id);
  }, [klineTarget, clearKlineTarget]);

  const activeSymbol = overrideSymbol ?? sessionSymbol;
  const activeVenue = overrideFeed ?? sessionVenue;
  const isSameAsSession =
    activeSymbol.toUpperCase() === sessionSymbol.toUpperCase() &&
    (!overrideFeed || overrideFeed === sessionVenue || sessionVenue === "all-perps" || sessionVenue === "all-spot");

  const [refreshNonce, setRefreshNonce] = useState(0);

  // Fetch historical K-lines from local KVP .bin cache + exchange API
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      setError("");

      const now = Date.now();
      const fromMs = customFrom
        ? Date.parse(`${customFrom}T00:00:00Z`)
        : now - rangeDays * 86_400_000;
      const toMs = customTo
        ? Math.min(now + HISTORICAL_INTERVAL_MS[interval], Date.parse(`${customTo}T23:59:59Z`))
        : now;

      const qs = new URLSearchParams({
        symbol: activeSymbol,
        venue: activeVenue,
        marketType: overrideFeed?.includes("spot") ? "spot" : sessionMarketType,
        interval,
        from: String(Number.isFinite(fromMs) ? fromMs : now - rangeDays * 86_400_000),
        to: String(Number.isFinite(toMs) ? toMs : now),
        cacheOnly: cacheOnly ? "1" : "0",
      });

      fetch(`/api/history/klines?${qs.toString()}`, {
        signal: controller.signal,
        cache: "no-store",
      })
        .then(async (r) => {
          const data = (await r.json()) as HistoricalKlinesApiResponse;
          if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
          return data;
        })
        .then((data) => {
          if (controller.signal.aborted) return;
          setRawBars(data.klines ?? []);
          setSourceTag(data.source ?? "empty");
          setResolvedFeed(data.feedId || activeVenue);
          setCachedMonths(data.cachedMonths ?? 0);
          setFetchedMonths(data.fetchedMonths ?? 0);
          setWarnings(data.warnings ?? []);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        });
    }, 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    activeSymbol,
    activeVenue,
    overrideFeed,
    sessionMarketType,
    interval,
    rangeDays,
    customFrom,
    customTo,
    cacheOnly,
    cacheVersion,
    refreshNonce,
  ]);

  // Stitch live WebSocket updates into the rightmost K-line when viewing current range
  const bars = useMemo(() => {
    if (!isSameAsSession || cacheOnly || customTo) return rawBars;
    return stitchLiveBarToKlines(rawBars, interval, liveCandles, liveCurrent, ticker?.price);
  }, [rawBars, isSameAsSession, cacheOnly, customTo, interval, liveCandles, liveCurrent, ticker?.price]);

  const renderBars = useMemo(
    () => (chartStyle === "heikinAshi" ? computeHeikinAshi(bars) : bars),
    [bars, chartStyle]
  );

  const ema20 = useMemo(() => (showEma ? computeEMA(bars, 20) : []), [bars, showEma]);
  const ema50 = useMemo(() => (showEma ? computeEMA(bars, 50) : []), [bars, showEma]);
  const boll = useMemo(() => (showBoll ? computeBollinger(bars, 20, 2) : []), [bars, showBoll]);
  const vwap = useMemo(() => (showVwap ? computeAnchoredVWAP(bars) : []), [bars, showVwap]);

  const cvdSeries = useMemo(() => {
    const out: number[] = new Array(bars.length);
    let acc = 0;
    for (let i = 0; i < bars.length; i++) {
      acc += barDelta(bars[i]);
      out[i] = acc;
    }
    return out;
  }, [bars]);

  const decimals = useMemo(() => {
    const refPrice = bars[bars.length - 1]?.close ?? ticker?.price ?? 100;
    if (refPrice >= 1000) return 1;
    if (refPrice >= 10) return 2;
    if (refPrice >= 1) return 3;
    return Math.max(4, priceDecimals(tickSize, refPrice));
  }, [bars, ticker?.price, tickSize]);

  const viewRef = useRef<ViewState>({
    barW: 9,
    scrollBars: 0,
    autoY: true,
    minY: 0,
    maxY: 1,
  });
  const mouseRef = useRef<{ x: number; y: number } | null>(null);
  const dragRef = useRef<DragMode | null>(null);
  const layoutRef = useRef<{
    W: number;
    H: number;
    plotR: number;
    mainB: number;
    subT: number;
    subB: number;
    firstIdx: number;
    lastIdx: number;
    indexToX: (idx: number) => number;
    xToIndex: (x: number) => number;
  } | null>(null);

  const draw = useCallback(
    (ctx: CanvasRenderingContext2D, W: number, H: number, p: Palette) => {
      ctx.fillStyle = p.bgPanel;
      ctx.fillRect(0, 0, W, H);
      layoutRef.current = null;
      if (!renderBars.length) return;

      const view = viewRef.current;
      const plotL = 0;
      const plotR = W - AXIS_W;
      const plotW = Math.max(40, plotR - plotL);
      const totalPlotH = Math.max(80, H - TIME_H);
      const mainH = Math.floor(totalPlotH * 0.72);
      const mainT = 8;
      const mainB = mainH;
      const subT = mainB + 6;
      const subB = totalPlotH;
      const subH = Math.max(24, subB - subT);

      const n = renderBars.length;
      const barW = Math.max(2, Math.min(44, view.barW));
      view.barW = barW;
      const visibleCount = Math.ceil(plotW / barW);
      const maxScroll = Math.max(0, n - Math.max(4, Math.floor(visibleCount * 0.25)));
      view.scrollBars = Math.min(Math.max(0, view.scrollBars), maxScroll);

      const rightEdgeIndex = n - 1 - view.scrollBars + RIGHT_MARGIN_BARS;
      const indexToX = (idx: number) => plotR - (rightEdgeIndex - idx + 0.5) * barW;
      const xToIndex = (x: number) => Math.round(rightEdgeIndex - (plotR - x) / barW - 0.5);

      const firstIdx = Math.max(0, Math.floor(xToIndex(plotL)) - 1);
      const lastIdx = Math.min(n - 1, Math.ceil(xToIndex(plotR)) + 1);

      // Price bounds for visible window
      let minP = Infinity;
      let maxP = -Infinity;
      for (let i = firstIdx; i <= lastIdx; i++) {
        const b = renderBars[i];
        if (b.low < minP) minP = b.low;
        if (b.high > maxP) maxP = b.high;
        if (showBoll && boll[i]?.upper != null && boll[i]?.lower != null) {
          maxP = Math.max(maxP, boll[i].upper!);
          minP = Math.min(minP, boll[i].lower!);
        }
      }
      if (!Number.isFinite(minP) || !Number.isFinite(maxP)) return;
      const pad = Math.max((maxP - minP) * 0.08, maxP * 0.0005, 1e-6);
      if (view.autoY) {
        view.minY = minP - pad;
        view.maxY = maxP + pad;
      }
      const spanY = Math.max(1e-9, view.maxY - view.minY);
      const priceY = (price: number) => mainT + ((view.maxY - price) / spanY) * (mainB - mainT);
      const yPrice = (y: number) => view.maxY - ((y - mainT) / (mainB - mainT)) * spanY;

      layoutRef.current = { W, H, plotR, mainB, subT, subB, firstIdx, lastIdx, indexToX, xToIndex };

      // ── Gridlines (horizontal + vertical) ──
      ctx.strokeStyle = p.grid;
      ctx.lineWidth = 1;
      const priceTicks = Math.max(3, Math.floor((mainB - mainT) / 56));
      const rawStep = spanY / priceTicks;
      const pow10 = 10 ** Math.floor(Math.log10(rawStep));
      const norm = rawStep / pow10;
      const niceStep = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * pow10;
      const firstTick = Math.ceil(view.minY / niceStep) * niceStep;

      ctx.beginPath();
      for (let val = firstTick; val <= view.maxY; val += niceStep) {
        const y = Math.round(priceY(val)) + 0.5;
        if (y < mainT || y > mainB) continue;
        ctx.moveTo(plotL, y);
        ctx.lineTo(plotR, y);
      }
      const timeStepBars = Math.max(1, Math.ceil(115 / barW));
      for (let i = firstIdx; i <= lastIdx; i++) {
        if (i % timeStepBars !== 0) continue;
        const x = Math.round(indexToX(i)) + 0.5;
        if (x < plotL || x > plotR) continue;
        ctx.moveTo(x, mainT);
        ctx.lineTo(x, subB);
      }
      ctx.stroke();

      // ── Main pane clip ──
      ctx.save();
      ctx.beginPath();
      ctx.rect(plotL, mainT, plotW, mainB - mainT);
      ctx.clip();

      // Bollinger Band fill + lines
      if (showBoll && boll.length === n) {
        ctx.beginPath();
        let started = false;
        const lowerPts: Array<[number, number]> = [];
        for (let i = firstIdx; i <= lastIdx; i++) {
          const pt = boll[i];
          if (pt.upper == null || pt.lower == null) continue;
          const x = indexToX(i);
          const yU = priceY(pt.upper);
          const yL = priceY(pt.lower);
          if (!started) {
            ctx.moveTo(x, yU);
            started = true;
          } else {
            ctx.lineTo(x, yU);
          }
          lowerPts.push([x, yL]);
        }
        if (started && lowerPts.length > 1) {
          for (let i = lowerPts.length - 1; i >= 0; i--) {
            ctx.lineTo(lowerPts[i][0], lowerPts[i][1]);
          }
          ctx.closePath();
          ctx.fillStyle = withAlpha(p.accent, 0.08);
          ctx.fill();

          const drawBollLine = (pick: (idx: number) => number | null, dash: number[], alpha: number) => {
            ctx.beginPath();
            let s = false;
            for (let i = firstIdx; i <= lastIdx; i++) {
              const v = pick(i);
              if (v == null) continue;
              const x = indexToX(i);
              const y = priceY(v);
              if (!s) {
                ctx.moveTo(x, y);
                s = true;
              } else ctx.lineTo(x, y);
            }
            if (s) {
              ctx.setLineDash(dash);
              ctx.strokeStyle = withAlpha(p.accent, alpha);
              ctx.lineWidth = 1;
              ctx.stroke();
              ctx.setLineDash([]);
            }
          };
          drawBollLine((i) => boll[i].upper, [], 0.45);
          drawBollLine((i) => boll[i].mid, [4, 3], 0.5);
          drawBollLine((i) => boll[i].lower, [], 0.45);
        }
      }

      // Candles / Bars / Line
      const bodyW = Math.max(1, Math.floor(barW * 0.68));
      if (chartStyle === "line") {
        ctx.beginPath();
        for (let i = firstIdx; i <= lastIdx; i++) {
          const x = indexToX(i);
          const y = priceY(renderBars[i].close);
          if (i === firstIdx) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = p.accent;
        ctx.lineWidth = 1.75;
        ctx.stroke();
      } else {
        for (let i = firstIdx; i <= lastIdx; i++) {
          const b = renderBars[i];
          const cx = indexToX(i);
          const xLine = Math.round(cx) + 0.5;
          const yO = priceY(b.open);
          const yH = priceY(b.high);
          const yL = priceY(b.low);
          const yC = priceY(b.close);
          const up = b.close >= b.open;
          const col = up ? p.buy : p.sell;

          if (chartStyle === "bars") {
            ctx.strokeStyle = col;
            ctx.lineWidth = bodyW >= 6 ? 1.75 : 1;
            const half = Math.max(2, bodyW / 2);
            ctx.beginPath();
            ctx.moveTo(xLine, yH);
            ctx.lineTo(xLine, yL);
            ctx.moveTo(xLine - half, yO);
            ctx.lineTo(xLine, yO);
            ctx.moveTo(xLine, yC);
            ctx.lineTo(xLine + half, yC);
            ctx.stroke();
          } else {
            ctx.strokeStyle = col;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(xLine, yH);
            ctx.lineTo(xLine, yL);
            ctx.stroke();

            const top = Math.min(yO, yC);
            const h = Math.max(1.2, Math.abs(yC - yO));
            const left = Math.round(cx - bodyW / 2);
            ctx.fillStyle = col;
            ctx.fillRect(left, top, bodyW, h);
          }
        }
      }

      // Overlays: EMA 20 / EMA 50 / VWAP
      const drawSeriesLine = (arr: Array<number | null>, color: string, width = 1.4, dash: number[] = []) => {
        if (!arr.length) return;
        ctx.beginPath();
        let started = false;
        for (let i = firstIdx; i <= lastIdx; i++) {
          const v = arr[i];
          if (v == null || !Number.isFinite(v)) continue;
          const x = indexToX(i);
          const y = priceY(v);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else ctx.lineTo(x, y);
        }
        if (started) {
          ctx.setLineDash(dash);
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.stroke();
          ctx.setLineDash([]);
        }
      };

      if (showEma) {
        drawSeriesLine(ema20, "#38bdf8", 1.35);
        drawSeriesLine(ema50, "#c084fc", 1.35);
      }
      if (showVwap) {
        drawSeriesLine(vwap, p.vwap, 1.5, [5, 3]);
      }

      // Last price line
      const lastBar = bars[n - 1];
      const lastY = Math.round(priceY(lastBar.close)) + 0.5;
      const lastUp = lastBar.close >= lastBar.open;
      ctx.strokeStyle = withAlpha(lastUp ? p.buy : p.sell, 0.7);
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plotL, lastY);
      ctx.lineTo(plotR, lastY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // ── Sub-pane divider ──
      ctx.fillStyle = p.borderMuted;
      ctx.fillRect(plotL, mainB + 2, W, 1);

      // ── Sub-pane (Volume or Delta + CVD) ──
      ctx.save();
      ctx.beginPath();
      ctx.rect(plotL, subT, plotW, subH);
      ctx.clip();

      if (subPane === "volume") {
        let maxVol = 0;
        for (let i = firstIdx; i <= lastIdx; i++) {
          if (bars[i].volume > maxVol) maxVol = bars[i].volume;
        }
        maxVol = maxVol || 1;
        for (let i = firstIdx; i <= lastIdx; i++) {
          const b = bars[i];
          const cx = indexToX(i);
          const h = (b.volume / maxVol) * (subH - 12);
          const up = b.close >= b.open;
          ctx.fillStyle = withAlpha(up ? p.buy : p.sell, 0.45);
          ctx.fillRect(Math.round(cx - bodyW / 2), subB - h, bodyW, h);
        }
        // Subtle CVD overlay line inside volume pane
        let minCvd = Infinity;
        let maxCvd = -Infinity;
        for (let i = firstIdx; i <= lastIdx; i++) {
          if (cvdSeries[i] < minCvd) minCvd = cvdSeries[i];
          if (cvdSeries[i] > maxCvd) maxCvd = cvdSeries[i];
        }
        const cvdSpan = Math.max(1e-9, maxCvd - minCvd);
        ctx.beginPath();
        for (let i = firstIdx; i <= lastIdx; i++) {
          const x = indexToX(i);
          const y = subT + 8 + ((maxCvd - cvdSeries[i]) / cvdSpan) * (subH - 16);
          if (i === firstIdx) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = p.poc;
        ctx.lineWidth = 1.3;
        ctx.stroke();
      } else {
        let maxAbsDelta = 0;
        let minCvd = Infinity;
        let maxCvd = -Infinity;
        for (let i = firstIdx; i <= lastIdx; i++) {
          maxAbsDelta = Math.max(maxAbsDelta, Math.abs(barDelta(bars[i])));
          if (cvdSeries[i] < minCvd) minCvd = cvdSeries[i];
          if (cvdSeries[i] > maxCvd) maxCvd = cvdSeries[i];
        }
        maxAbsDelta = maxAbsDelta || 1;
        const midY = subT + subH / 2;
        ctx.strokeStyle = p.borderMuted;
        ctx.beginPath();
        ctx.moveTo(plotL, Math.round(midY) + 0.5);
        ctx.lineTo(plotR, Math.round(midY) + 0.5);
        ctx.stroke();

        for (let i = firstIdx; i <= lastIdx; i++) {
          const d = barDelta(bars[i]);
          const cx = indexToX(i);
          const h = (Math.abs(d) / maxAbsDelta) * (subH / 2 - 6);
          ctx.fillStyle = withAlpha(d >= 0 ? p.buy : p.sell, 0.65);
          ctx.fillRect(Math.round(cx - bodyW / 2), d >= 0 ? midY - h : midY, bodyW, h);
        }
        const cvdSpan = Math.max(1e-9, maxCvd - minCvd);
        ctx.beginPath();
        for (let i = firstIdx; i <= lastIdx; i++) {
          const x = indexToX(i);
          const y = subT + 6 + ((maxCvd - cvdSeries[i]) / cvdSpan) * (subH - 12);
          if (i === firstIdx) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = p.vwap;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      // Sub-pane label
      ctx.font = monoFont(9, 600);
      ctx.textAlign = "left";
      ctx.fillStyle = p.textMuted;
      ctx.fillText(subPane === "volume" ? "VOL + CVD" : "DELTA + CVD", 10, subT + 12);
      ctx.restore();

      // ── Right Price Axis ──
      ctx.fillStyle = p.bgPanel;
      ctx.fillRect(plotR, 0, AXIS_W, H);
      ctx.fillStyle = p.borderMuted;
      ctx.fillRect(plotR, 0, 1, subB);

      ctx.font = monoFont(10);
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillStyle = p.textMuted;
      for (let val = firstTick; val <= view.maxY; val += niceStep) {
        const y = priceY(val);
        if (y < mainT + 8 || y > mainB - 8) continue;
        ctx.fillText(formatPriceValue(val, decimals), W - 8, y);
      }

      // Last price pill
      if (lastY >= mainT && lastY <= mainB) {
        ctx.fillStyle = lastUp ? p.buy : p.sell;
        ctx.beginPath();
        ctx.roundRect(plotR + 4, lastY - 9, AXIS_W - 8, 18, 4);
        ctx.fill();
        ctx.fillStyle = p.light ? "#ffffff" : p.bgBase;
        ctx.font = monoFont(10, 700);
        ctx.textAlign = "center";
        ctx.fillText(formatPriceValue(lastBar.close, decimals), plotR + AXIS_W / 2, lastY + 0.5);
      }

      // ── Bottom Time Axis ──
      ctx.fillStyle = p.bgPanel;
      ctx.fillRect(plotL, subB, W, TIME_H);
      ctx.fillStyle = p.borderMuted;
      ctx.fillRect(plotL, subB, W, 1);
      ctx.font = monoFont(10);
      ctx.textAlign = "center";
      ctx.fillStyle = p.textMuted;
      for (let i = firstIdx; i <= lastIdx; i++) {
        if (i % timeStepBars !== 0) continue;
        const x = indexToX(i);
        if (x < plotL + 36 || x > plotR - 36) continue;
        ctx.fillText(formatAxisTime(bars[i].openTimeMs, interval), x, subB + TIME_H / 2 + 1);
      }

      // ── Crosshair ──
      const mouse = mouseRef.current;
      if (mouse && mouse.x >= plotL && mouse.x <= plotR && mouse.y >= mainT && mouse.y <= subB && !dragRef.current) {
        const idx = Math.min(n - 1, Math.max(0, xToIndex(mouse.x)));
        const cx = Math.round(indexToX(idx)) + 0.5;
        const my = Math.round(mouse.y) + 0.5;
        ctx.strokeStyle = withAlpha(p.textSecondary, 0.45);
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, mainT);
        ctx.lineTo(cx, subB);
        ctx.moveTo(plotL, my);
        ctx.lineTo(plotR, my);
        ctx.stroke();
        ctx.setLineDash([]);

        // Price pill
        if (mouse.y <= mainB) {
          const hp = yPrice(mouse.y);
          ctx.fillStyle = p.text;
          ctx.beginPath();
          ctx.roundRect(plotR + 4, mouse.y - 9, AXIS_W - 8, 18, 4);
          ctx.fill();
          ctx.fillStyle = p.bgBase;
          ctx.font = monoFont(10, 700);
          ctx.textAlign = "center";
          ctx.fillText(formatPriceValue(hp, decimals), plotR + AXIS_W / 2, mouse.y + 0.5);
        }

        // Time pill
        const label = formatFullTime(bars[idx].openTimeMs);
        ctx.font = monoFont(10, 600);
        const tw = ctx.measureText(label).width + 14;
        const tx = Math.min(plotR - tw / 2, Math.max(tw / 2, cx));
        ctx.fillStyle = p.text;
        ctx.beginPath();
        ctx.roundRect(tx - tw / 2, subB + 3, tw, TIME_H - 6, 4);
        ctx.fill();
        ctx.fillStyle = p.bgBase;
        ctx.fillText(label, tx, subB + TIME_H / 2 + 1);
      }
    },
    [renderBars, bars, chartStyle, showEma, ema20, ema50, showVwap, vwap, showBoll, boll, subPane, cvdSeries, decimals, interval]
  );

  const { containerRef, canvasRef, redraw } = useCanvas(draw);

  // Wheel zoom around cursor
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const view = viewRef.current;
      const factor = e.deltaY > 0 ? 0.88 : 1.14;
      view.barW = Math.max(2, Math.min(44, view.barW * factor));
      redraw();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [containerRef, redraw]);

  const resetView = useCallback(() => {
    viewRef.current = { ...viewRef.current, barW: 9, scrollBars: 0, autoY: true };
    redraw();
  }, [redraw]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !layoutRef.current) return;
    const rect = containerRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const view = viewRef.current;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (x > layoutRef.current.plotR) {
      dragRef.current = { kind: "price", startY: y, minY: view.minY, maxY: view.maxY };
    } else {
      dragRef.current = {
        kind: "pan",
        startX: x,
        startY: y,
        scrollBars: view.scrollBars,
        minY: view.minY,
        maxY: view.maxY,
      };
      containerRef.current!.style.cursor = "grabbing";
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = containerRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    mouseRef.current = { x, y };

    const drag = dragRef.current;
    const view = viewRef.current;
    const layout = layoutRef.current;
    if (drag && layout) {
      if (drag.kind === "price") {
        const scale = Math.exp((y - drag.startY) / 140);
        const mid = (drag.minY + drag.maxY) / 2;
        const half = ((drag.maxY - drag.minY) / 2) * scale;
        view.autoY = false;
        view.minY = mid - half;
        view.maxY = mid + half;
      } else {
        view.scrollBars = Math.max(0, drag.scrollBars + (x - drag.startX) / Math.max(2, view.barW));
        if (!view.autoY) {
          const dy = ((y - drag.startY) / Math.max(1, layout.mainB)) * (drag.maxY - drag.minY);
          view.minY = drag.minY + dy;
          view.maxY = drag.maxY + dy;
        }
      }
      redraw();
      return;
    }

    if (layout && x >= 0 && x <= layout.plotR) {
      const idx = Math.min(bars.length - 1, Math.max(0, layout.xToIndex(x)));
      setHoverIndex(idx);
    } else {
      setHoverIndex(null);
    }
    redraw();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    containerRef.current!.style.cursor = "";
    dragRef.current = null;
    redraw();
  };

  const handlePointerLeave = () => {
    if (dragRef.current) return;
    mouseRef.current = null;
    setHoverIndex(null);
    redraw();
  };

  const loadEarlierRange = () => {
    if (customFrom) {
      const cur = Date.parse(`${customFrom}T00:00:00Z`);
      if (Number.isFinite(cur)) {
        setCustomFrom(toInputDate(cur - Math.max(7, rangeDays) * 86_400_000));
        return;
      }
    }
    setRangeDays((d) => Math.min(730, d <= 1 ? 3 : d <= 3 ? 7 : d <= 7 ? 30 : d <= 30 ? 90 : d <= 90 ? 180 : d <= 180 ? 365 : 730));
  };

  const handleExportCsv = () => {
    const now = Date.now();
    const fromMs = customFrom
      ? Date.parse(`${customFrom}T00:00:00Z`)
      : (bars[0]?.openTimeMs ?? now - rangeDays * 86_400_000);
    const toMs = customTo
      ? Date.parse(`${customTo}T23:59:59Z`)
      : now;
    const qs = new URLSearchParams({
      feedId: resolvedFeed,
      symbol: activeSymbol,
      interval,
      from: String(fromMs),
      to: String(toMs),
      cacheOnly: cacheOnly ? "1" : "0",
    });
    const link = document.createElement("a");
    link.href = `/api/storage/export?${qs.toString()}`;
    link.download = `${resolvedFeed}_${activeSymbol}_${interval}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const activeBar = hoverIndex != null && bars[hoverIndex] ? bars[hoverIndex] : bars[bars.length - 1];
  const activeCvd = hoverIndex != null && cvdSeries[hoverIndex] != null ? cvdSeries[hoverIndex] : cvdSeries[cvdSeries.length - 1] ?? 0;

  const sourceBadge =
    sourceTag === "external-kvp"
      ? t("KVP 本地目录直读", "KVP Local Dir")
      : sourceTag === "local-cache"
        ? t("本地 .bin 离线命中", "Local .bin Cache")
        : sourceTag === "mixed"
          ? t(`混合缓存 (${cachedMonths}月本地 + ${fetchedMonths}月同步)`, `Hybrid (${cachedMonths} cached + ${fetchedMonths} synced)`)
          : sourceTag === "remote-cached"
            ? t("交易所同步并已落盘", "Synced & Cached")
            : t("暂无数据", "No data");

  const styleOptions: { value: KlineChartStyle; label: string }[] = [
    { value: "candles", label: t("蜡烛", "Candles") },
    { value: "bars", label: t("柱线", "Bars") },
    { value: "heikinAshi", label: t("平均K", "Heikin Ashi") },
    { value: "line", label: t("收盘线", "Line") },
  ];

  return (
    <div className="klines-view">
      <Panel
        title={t("历史 K 线工作台（KVP 兼容本地缓存）", "Historical K-Lines (KVP Local Cache)")}
        icon={<Icon.Footprint />}
        subtitle={`${displaySymbol(activeSymbol)} · ${resolvedFeed} · ${interval.toUpperCase()} · ${bars.length.toLocaleString()} ${t("根", "bars")}`}
        className="klines-panel"
        actions={
          <>
            <span className={`kline-source-pill is-${sourceTag}`}>{sourceBadge}</span>
            {overrideSymbol && (
              <Button
                className="chip"
                onClick={() => {
                  setOverrideSymbol(null);
                  setOverrideFeed(null);
                }}
              >
                {t("跟随主终端标的", "Follow Terminal")}
              </Button>
            )}
            <Button
              className="chip is-primary"
              onClick={() => setControlCenterTab("localdata")}
              title={t("打开本地数据下载与 KVP 数据目录管理", "Open Local Data Downloader & KVP Storage")}
            >
              <Icon.Download /> {t("下载到本地", "Download Data")}
            </Button>
            <Button className="chip" onClick={handleExportCsv} title={t("导出当前历史 K 线为 CSV 文件", "Export historical K-lines as CSV")}>
              CSV
            </Button>
            <Button className="chip" onClick={() => setView("terminal")}>
              {t("返回足迹终端", "Back to Footprint")}
            </Button>
          </>
        }
      >
        <div className="klines-toolbar">
          <div className="klines-toolbar-group">
            <Segmented size="xs" accent value={interval} options={INTERVALS} onChange={setInterval} ariaLabel={t("历史周期", "Interval")} />
            <Segmented size="xs" value={chartStyle} options={styleOptions} onChange={setChartStyle} ariaLabel={t("图表样式", "Chart Style")} />
          </div>

          <div className="klines-toolbar-group">
            {RANGE_PRESETS.map((p) => {
              const active = !customFrom && !customTo && rangeDays === p.days;
              return (
                <button
                  key={p.days}
                  type="button"
                  className={`ui-button chip ${active ? "is-active" : ""}`}
                  onClick={() => {
                    setCustomFrom("");
                    setCustomTo("");
                    setRangeDays(p.days);
                  }}
                >
                  {locale === "zh-CN" ? p.labelZh : p.labelEn}
                </button>
              );
            })}
            <input
              type="date"
              className="kline-date-input"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              aria-label={t("开始日期", "From date")}
              title={t("自定义开始日期 (UTC)", "Custom start date (UTC)")}
            />
            <span className="kline-date-sep">→</span>
            <input
              type="date"
              className="kline-date-input"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              aria-label={t("结束日期", "To date")}
              title={t("自定义结束日期 (UTC)", "Custom end date (UTC)")}
            />
          </div>

          <div className="klines-toolbar-group">
            <Button className={`chip ${showEma ? "is-active" : ""}`} onClick={() => setShowEma(!showEma)}>
              EMA 20/50
            </Button>
            <Button className={`chip ${showVwap ? "is-active" : ""}`} onClick={() => setShowVwap(!showVwap)}>
              VWAP
            </Button>
            <Button className={`chip ${showBoll ? "is-active" : ""}`} onClick={() => setShowBoll(!showBoll)}>
              BOLL
            </Button>
            <Segmented
              size="xs"
              value={subPane}
              onChange={setSubPane}
              ariaLabel={t("副图模式", "Sub-pane")}
              options={[
                { value: "volume", label: t("量+CVD", "Vol+CVD") },
                { value: "delta", label: "Delta+CVD" },
              ]}
            />
            <Button
              className={`chip ${cacheOnly ? "is-active" : ""}`}
              onClick={() => setCacheOnly(!cacheOnly)}
              title={t("仅读取本地 .bin 缓存文件（离线模式，不访问交易所网络）", "Read local .bin cache only (offline mode)")}
            >
              {t("仅读本地", "Offline")}
            </Button>
            <Button className="chip" onClick={loadEarlierRange} disabled={loading}>
              {t("← 加载更早", "← Earlier")}
            </Button>
            <Button className="chip" onClick={() => setRefreshNonce((n) => n + 1)} disabled={loading} title={t("重新拉取增量 K 线", "Refresh")}>
              <Icon.Refresh />
            </Button>
            <Button className="chip" onClick={resetView}>
              ⟲ {t("重置", "Reset")}
            </Button>
          </div>
        </div>

        <div
          ref={containerRef}
          className="canvas-host klines-canvas-host"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          onDoubleClick={resetView}
        >
          {activeBar && (
            <div className="kline-hud">
              <span className="kline-hud-time">{formatFullTime(activeBar.openTimeMs)}</span>
              <span>O <strong>{formatPriceValue(activeBar.open, decimals)}</strong></span>
              <span>H <strong>{formatPriceValue(activeBar.high, decimals)}</strong></span>
              <span>L <strong>{formatPriceValue(activeBar.low, decimals)}</strong></span>
              <span>
                C{" "}
                <strong className={activeBar.close >= activeBar.open ? "tone-buy" : "tone-sell"}>
                  {formatPriceValue(activeBar.close, decimals)}
                </strong>
              </span>
              <span className={activeBar.close >= activeBar.open ? "tone-buy" : "tone-sell"}>
                {activeBar.open
                  ? `${activeBar.close >= activeBar.open ? "+" : ""}${(((activeBar.close - activeBar.open) / activeBar.open) * 100).toFixed(2)}%`
                  : "0.00%"}
              </span>
              <span>{t("量", "Vol")} <strong>{formatCompact(activeBar.volume, 2)}</strong></span>
              <span>{t("主买", "Buy")} <strong>{formatCompact(effectiveBuyVolume(activeBar), 2)}</strong></span>
              <span className={barDelta(activeBar) >= 0 ? "tone-buy" : "tone-sell"}>
                Δ <strong>{formatSigned(barDelta(activeBar), 2)}</strong>
              </span>
              <span className={activeCvd >= 0 ? "tone-buy" : "tone-sell"}>
                CVD <strong>{formatSigned(activeCvd, 2)}</strong>
              </span>
              {showEma && (
                <span className="kline-hud-ind">
                  <i style={{ background: "#38bdf8" }} />EMA20
                  <i style={{ background: "#c084fc" }} />EMA50
                </span>
              )}
            </div>
          )}

          {warnings.length > 0 && (
            <div className="kline-warn-strip">
              {t("部分月份增量同步提示", "Partial sync notice")}: {warnings[0]}
            </div>
          )}

          <canvas ref={canvasRef} />

          {loading && bars.length === 0 && (
            <div className="canvas-overlay">
              <div className="spinner" />
              <strong>{t("正在加载历史 K 线并写入本地 .bin 缓存…", "Loading historical K-lines & caching locally…")}</strong>
              <span>{t("已收盘月份优先从本地 .bin 与 Binance Vision 月度归档秒级加载", "Closed months load instantaneously from local .bin & Binance Vision archives")}</span>
            </div>
          )}

          {!loading && error && bars.length === 0 && (
            <div className="canvas-overlay">
              <strong>{t("历史 K 线加载失败", "Failed to load historical K-lines")}</strong>
              <span>{error}</span>
            </div>
          )}

          {!loading && !error && bars.length === 0 && (
            <div className="canvas-overlay">
              <strong>{cacheOnly ? t("本地尚未缓存该范围的历史 K 线", "No local .bin cache for this range") : t("该范围暂无 K 线数据", "No K-line data in this range")}</strong>
              <span>
                {cacheOnly
                  ? t("请关闭「仅读本地」自动同步，或点击右上角「下载到本地」批量拉取历史数据（也可挂载已有的 KVP 数据目录）。", "Disable Offline mode or click Download Data to fetch history into local storage.")
                  : t("请尝试切换交易所或扩大日期范围。", "Try switching exchange or adjusting the date range.")}
              </span>
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}
