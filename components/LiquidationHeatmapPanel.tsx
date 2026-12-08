"use client";

import React, { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import { LIQUIDATION_WINDOWS, useLiquidationHistory, type LiquidationWindow } from "@/hooks/useLiquidationHistory";
import {
  LEVERAGE_TIERS,
  binOf,
  buildLiquidationMap,
  liquidationPriceRange,
  priceOfBin,
  summarizeClusters,
  type LevelBar,
  type LiquidationMap,
} from "@/lib/engine/liquidationLevels";
import { heatColour, paintLiquidationMap } from "@/lib/render/liquidationHeatmap";
import { useCanvas, withAlpha, monoFont, type Palette } from "@/hooks/useCanvas";
import { STUDY_AXIS_W, STUDY_TIME_H, drawAxisTag, drawEmpty, drawTimeAxis, drawValueAxis } from "@/lib/chartUtils";
import { formatClock, formatCompact, formatPriceValue, priceDecimals } from "@/lib/format";
import { Icon } from "@/components/ui/Icons";
import { Panel, Segmented, Stat } from "@/components/ui/Primitives";
import { showTooltip, hideTooltip } from "./GlobalTooltip";
import { displaySymbol } from "@/lib/config/stocks";
import { useLocale } from "@/hooks/useLocale";

// ─── Liquidation heatmap ─────────────────────────────────────────
// Estimated price levels where leveraged positions would be force-closed,
// built from Binance open interest and taker flow (see liquidationLevels).
// Bright bands are large clusters still waiting; a band ends where price
// traded through it. Realised liquidations from the live feed are dotted
// on top, and the right edge profiles what is waiting right now.

const BINS = 240;
const PROFILE_W = 56;
const usd = (value: number, digits = 1) => `$${formatCompact(value, digits)}`;
const pct = (from: number, to: number) => `${to >= from ? "+" : "−"}${(Math.abs(to / from - 1) * 100).toFixed(2)}%`;

export default function LiquidationHeatmapPanel({ viewToggle }: { viewToggle: ReactNode }) {
  const { t } = useLocale();
  const symbol = useSessionStore((s) => s.symbol);
  const marketType = useSessionStore((s) => s.marketType);
  const flowBars = useSessionStore((s) => s.flowBars);
  const liquidations = useSessionStore((s) => s.liquidations);
  const tickSize = useSessionStore((s) => s.tickSize);
  const replaying = useSessionStore((s) => s.replay !== null);
  const [windowKey, setWindowKey] = useState<LiquidationWindow>("24h");
  const enabled = marketType !== "forex";
  const history = useLiquidationHistory(symbol, windowKey, enabled);
  // Offscreen image of the map, repainted only when the map changes.
  const offscreen = useRef<{ canvas: HTMLCanvasElement; map: LiquidationMap | null; ok: boolean } | null>(null);
  const visibleRef = useRef<{ map: LiquidationMap | null; heatR: number; plotT: number; plotB: number; colW: number }>({
    map: null, heatR: 0, plotT: 0, plotB: 0, colW: 0,
  });

  // The latest REST bar is still open: fold in live prints since it opened,
  // so a level price has just traded through disappears without waiting.
  const bars = useMemo<LevelBar[]>(() => {
    const out = history.bars;
    if (!out.length || replaying) return out;
    const last = out[out.length - 1];
    let high = last.high;
    let low = last.low;
    let close = last.close;
    for (const bar of flowBars) {
      if (bar.time < last.time || !(bar.high > 0)) continue;
      high = Math.max(high, bar.high);
      low = Math.min(low, bar.low);
      close = bar.close;
    }
    if (high === last.high && low === last.low && close === last.close) return out;
    return [...out.slice(0, -1), { ...last, high, low, close }];
  }, [history.bars, flowBars, replaying]);

  const map = useMemo(() => {
    const range = liquidationPriceRange(bars);
    return range && bars.length > 1 ? buildLiquidationMap(bars, range, BINS) : null;
  }, [bars]);

  const lastPrice = bars[bars.length - 1]?.close ?? 0;
  const decimals = priceDecimals(tickSize, lastPrice);
  const clusters = useMemo(() => (map ? summarizeClusters(map, lastPrice) : null), [map, lastPrice]);

  const emptyText =
    !enabled ? t("爆仓热力图仅适用于加密货币与贵金属永续", "Liquidation heatmap is for crypto and metal perpetuals")
    : history.status === "unsupported" ? t(`币安暂无 ${displaySymbol(symbol)} 永续合约持仓历史`, `No Binance perpetual for ${displaySymbol(symbol)}, which the model needs`)
    : history.status === "error" ? `${t("无法加载历史持仓数据", "Couldn't load open interest history")}${history.error ? ` (${history.error})` : ""}`
    : history.status === "loading" || history.status === "idle" ? t("正在加载历史持仓与多空数据…", "Loading open interest history…")
    : t("暂无足够历史持仓数据", "Not enough open interest history yet");

  const draw = useCallback(
    (ctx: CanvasRenderingContext2D, W: number, H: number, p: Palette) => {
      ctx.fillStyle = p.bgPanel;
      ctx.fillRect(0, 0, W, H);
      const plotR = W - STUDY_AXIS_W;
      const heatR = plotR - PROFILE_W;
      const plotT = 8;
      const plotB = H - STUDY_TIME_H;
      const image = (offscreen.current ??= { canvas: document.createElement("canvas"), map: null, ok: false });
      if (map && image.map !== map) {
        image.ok = paintLiquidationMap(map, image.canvas);
        image.map = map;
      }
      if (!map || !image.ok || heatR < 40) {
        drawEmpty(ctx, W, H, emptyText, p);
        visibleRef.current = { map: null, heatR, plotT, plotB, colW: 0 };
        return;
      }
      const cols = map.times.length;
      const colW = heatR / cols;
      const yOf = (price: number) => plotT + ((map.priceMax - price) / (map.priceMax - map.priceMin)) * (plotB - plotT);
      const xOf = (i: number) => i * colW + colW / 2;

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image.canvas, 0, plotT, heatR, plotB - plotT);
      ctx.restore();
      drawValueAxis(ctx, map.priceMin, map.priceMax, yOf, plotR, plotT, plotB, W, p, (v) => formatPriceValue(v, decimals));

      // Price path
      ctx.beginPath();
      map.closes.forEach((c, i) => (i ? ctx.lineTo(xOf(i), yOf(c)) : ctx.moveTo(xOf(i), yOf(c))));
      ctx.strokeStyle = withAlpha(p.text, 0.9);
      ctx.lineWidth = 1.25;
      ctx.stroke();

      // Realised liquidations from the live feed, at their time and price.
      const t0 = map.times[0];
      const span = (map.times[cols - 1] - t0) / Math.max(1, cols - 1) * cols;
      for (const l of liquidations) {
        const fx = (l.timestamp - t0) / span;
        if (fx < 0 || fx > 1 || l.price < map.priceMin || l.price > map.priceMax) continue;
        const r = Math.min(7, 1.5 + Math.sqrt(l.quoteVolume / 25_000));
        ctx.beginPath();
        ctx.arc(fx * heatR, yOf(l.price), r, 0, Math.PI * 2);
        ctx.fillStyle = withAlpha(l.side === "long" ? p.sell : p.buy, 0.85);
        ctx.fill();
        ctx.strokeStyle = withAlpha(p.bgPanel, 0.8);
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Profile of levels still waiting now: longs (forced sells) red, shorts (forced buys) green.
      const offset = (cols - 1) * map.bins;
      let maxBin = 0;
      for (let b = 0; b < map.bins; b++) maxBin = Math.max(maxBin, map.long[offset + b] + map.short[offset + b]);
      ctx.fillStyle = withAlpha(p.bgPanelAlt, 0.9);
      ctx.fillRect(heatR, plotT, PROFILE_W, plotB - plotT);
      ctx.fillStyle = p.border;
      ctx.fillRect(heatR, plotT, 1, plotB - plotT);
      if (maxBin > 0) {
        const rowH = (plotB - plotT) / map.bins;
        for (let b = 0; b < map.bins; b++) {
          const lv = map.long[offset + b];
          const sv = map.short[offset + b];
          if (lv + sv <= 0) continue;
          const y = plotT + (map.bins - 1 - b) * rowH;
          const wl = (lv / maxBin) * (PROFILE_W - 4);
          const ws = (sv / maxBin) * (PROFILE_W - 4);
          ctx.fillStyle = withAlpha(p.sell, 0.8);
          ctx.fillRect(heatR + 2, y, wl, Math.max(1, rowH));
          ctx.fillStyle = withAlpha(p.buy, 0.8);
          ctx.fillRect(heatR + 2 + wl, y, ws, Math.max(1, rowH));
        }
      }

      // Legend: intensity ramp
      ctx.font = monoFont(9, 600);
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      for (let i = 0; i < 40; i++) {
        ctx.fillStyle = heatColour(i / 39);
        ctx.fillRect(6 + i * 1.5, plotT + 3, 1.5, 6);
      }
      ctx.fillStyle = p.textMuted;
      ctx.fillText(`EST. LIQUIDATION LEVELS · max ${usd(maxBin)}`, 72, plotT + 6);

      drawAxisTag(ctx, yOf(lastPrice), plotR, W, formatPriceValue(lastPrice, decimals), p.accent, p);
      drawTimeAxis(ctx, map.times, xOf, plotB, W, p, false);
      visibleRef.current = { map, heatR, plotT, plotB, colW };
    },
    [map, liquidations, lastPrice, decimals, emptyText]
  );

  const { containerRef, canvasRef } = useCanvas(draw);

  const handleMove = (e: React.MouseEvent) => {
    const rect = containerRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const { map: shown, heatR, plotT, plotB, colW } = visibleRef.current;
    if (!shown || y < plotT || y > plotB || x > heatR + PROFILE_W) return hideTooltip();
    const cols = shown.times.length;
    const col = x > heatR ? cols - 1 : Math.min(cols - 1, Math.max(0, Math.floor(x / colW)));
    const price = shown.priceMax - ((y - plotT) / (plotB - plotT)) * (shown.priceMax - shown.priceMin);
    const range = { min: shown.priceMin, max: shown.priceMax };
    const bin = binOf(price, range, shown.bins);
    let lv = 0;
    let sv = 0;
    for (let b = Math.max(0, bin - 1); b <= Math.min(shown.bins - 1, bin + 1); b++) {
      lv += shown.long[col * shown.bins + b];
      sv += shown.short[col * shown.bins + b];
    }
    const close = shown.closes[col];
    showTooltip(
      `≈ ${formatPriceValue(priceOfBin(bin, range, shown.bins), decimals)} · ${x > heatR ? t("当前", "now") : formatClock(shown.times[col])}`,
      [
        `${t("待触发多单强平", "Long liquidations waiting")}: ${usd(lv, 2)}`,
        `${t("待触发空单强平", "Short liquidations waiting")}: ${usd(sv, 2)}`,
        `${t("距当时价格", "Distance from price")}: ${pct(close, price)}`,
      ].join("\n"),
      e
    );
  };

  const total = clusters ? clusters.longTotal + clusters.shortTotal : 0;
  const bias = clusters && total > 0 ? clusters.shortTotal / total : null;

  return (
    <Panel
      title={t("预估爆仓热力图", "Liquidation Heatmap")} icon={<Icon.Flame />}
      subtitle={t(`基于币安 OI × ${LEVERAGE_TIERS[0].leverage}–${LEVERAGE_TIERS[LEVERAGE_TIERS.length - 1].leverage}× 杠杆分布推算`, `estimated · Binance OI × ${LEVERAGE_TIERS[0].leverage}–${LEVERAGE_TIERS[LEVERAGE_TIERS.length - 1].leverage}× leverage`)}
      value={<span className="tone-warn">{total ? usd(total) : "—"}</span>}
      actions={
        <>
          {viewToggle}
          <Segmented size="xs" value={windowKey} onChange={setWindowKey} options={LIQUIDATION_WINDOWS} ariaLabel={t("回看窗口", "Lookback")} />
        </>
      }
      footer={
        <div className="study-stats">
          <Stat
            label={t("上方空单集群", "Shorts above")}
            value={clusters?.above ? usd(clusters.above.notional) : "—"}
            sub={clusters?.above ? `${formatPriceValue(clusters.above.price, decimals)} · ${pct(lastPrice, clusters.above.price)}` : undefined}
            tone="buy"
            title={t("上方最大待清算空头集群：价格冲高触发时产生强制买单", "Largest short-liquidation cluster above price")}
          />
          <Stat
            label={t("下方多单集群", "Longs below")}
            value={clusters?.below ? usd(clusters.below.notional) : "—"}
            sub={clusters?.below ? `${formatPriceValue(clusters.below.price, decimals)} · ${pct(lastPrice, clusters.below.price)}` : undefined}
            tone="sell"
            title={t("下方最大待清算多头集群：价格跌破触发时产生强制卖单", "Largest long-liquidation cluster below price")}
          />
          <Stat
            label={t("风险偏向", "At risk")}
            value={bias === null ? "—" : bias > 0.55 ? t("空头偏危", "Shorts") : bias < 0.45 ? t("多头偏危", "Longs") : t("均衡", "Balanced")}
            sub={bias === null ? undefined : `${Math.round(bias * 100)}% ${t("空", "short")} / ${Math.round((1 - bias) * 100)}% ${t("多", "long")}`}
            tone={bias === null ? "muted" : bias > 0.55 ? "buy" : bias < 0.45 ? "sell" : "muted"}
            title={t("视野内待触发强平集群中空单与多单的相对占比", "Share of estimated waiting liquidations belonging to shorts vs longs")}
          />
        </div>
      }
    >
      <div ref={containerRef} className="canvas-host" onMouseMove={handleMove} onMouseLeave={hideTooltip}>
        <canvas ref={canvasRef} />
      </div>
    </Panel>
  );
}
