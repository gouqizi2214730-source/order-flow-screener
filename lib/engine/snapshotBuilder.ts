// ============================================================
// MICROSTRUCTURE SNAPSHOT BUILDER
// Extracts an immutable, structured snapshot from the live
// MarketSession (TerminalStore + real order-flow computations)
// for AI diagnosis and the local OpenAI-compatible gateway.
// ============================================================

import type { TerminalStore } from "@/lib/store/terminalStore";
import {
  resampleBars,
  rollingRealizedVolatility,
  rollingVolumeZScores,
  secondsPerYear,
} from "@/lib/engine/analytics";
import {
  OI_REGIME_LABEL,
  bucketLiquidations,
  isLiquidationCascade,
  oiWindowChange,
  summarizeLiquidations,
} from "@/lib/engine/derivatives";
import { cvdDivergence } from "@/lib/engine/alerts";
import { stackedRuns } from "@/lib/engine/imbalance";
import { venueSummary } from "@/lib/engine/venues";
import { displaySymbol, isStockSymbol } from "@/lib/config/stocks";
import { OI_REGIME_TEXT, venueDisplayName } from "@/lib/i18n";

export interface MicrostructureSnapshot {
  capturedAt: string;
  symbol: string;
  displaySymbol: string;
  isStock: boolean;
  marketType: string;
  venue: string;
  selectedVenues: string[];
  timeframe: string;
  lastPrice: number | null;
  sessionHigh: number | null;
  sessionLow: number | null;
  sessionVwap: number | null;
  vwapSigma: number | null;
  poc: number | null;
  vah: number | null;
  val: number | null;
  sessionVolume: number | null;
  sessionDelta: number | null;
  buySharePct: number | null;
  obi: number | null;
  volumeZScore: number | null;
  realizedVolPct: number | null;
  cvdDivergence: "bullish" | "bearish" | null;
  stackedBuyZones: number;
  stackedSellZones: number;
  candleDelta: number | null;
  candleVolume: number | null;
  openInterestUsd: number | null;
  oiChange5mPct: number | null;
  oiRegimeLabel: string;
  fundingRate8hPct: number | null;
  basisBps: number | null;
  liq5mLongUsd: number;
  liq5mShortUsd: number;
  liqCascade: boolean;
  leadingVenue: string | null;
  recentMicroEvents: string[];
  candleCount: number;
  replaying: boolean;
}

export function buildMicrostructureSnapshot(
  state: TerminalStore,
  imbalanceRatio = 3,
  stackedLevels = 3,
  now = Date.now()
): MicrostructureSnapshot {
  const { session, ticker, volumeProfile, currentCandle, candles, flowBars, liveBar } = state;
  const lastPrice = ticker?.price ?? session?.last ?? currentCandle?.close ?? null;
  const vwap = session?.vwap ?? null;
  const vwapSigma =
    lastPrice !== null && session && session.vwapStd > 0
      ? (lastPrice - session.vwap) / session.vwapStd
      : null;

  const sessionDelta = session ? session.buyVolume - session.sellVolume : null;
  const buySharePct =
    session && session.volume > 0 ? (session.buyVolume / session.volume) * 100 : null;

  const allBars = liveBar ? [...flowBars, liveBar] : flowBars;
  const bars5 = resampleBars(allBars.slice(-900), 5);
  const realizedVolPct =
    rollingRealizedVolatility(bars5, 60, 5, secondsPerYear(state.marketType)).at(-1)?.value ?? null;
  const volumeZScore = rollingVolumeZScores(bars5, 20).at(-1)?.z ?? null;
  const divergence = cvdDivergence(allBars, state.tickSize);

  const activeCandle = currentCandle ?? candles.at(-1) ?? null;
  const runs = activeCandle ? stackedRuns(activeCandle, imbalanceRatio, stackedLevels) : [];
  const stackedBuyZones = runs.filter((r) => r.dir === "buy").length;
  const stackedSellZones = runs.filter((r) => r.dir === "sell").length;

  const oiWin = state.marketType === "perpetual" ? oiWindowChange(state.oiHistory, 5 * 60_000) : null;
  const regime = oiWin?.regime ?? "neutral";
  const oiRegimeLabel = `${OI_REGIME_TEXT["zh-CN"][regime].label} (${OI_REGIME_LABEL[regime]})`;

  const liqSummary = summarizeLiquidations(state.liquidations, now - 5 * 60_000);
  const liqBuckets = bucketLiquidations(state.liquidations, 60_000, 15, now);
  const liqCascade = isLiquidationCascade(liqBuckets, 5);

  const vSum = state.selectedVenues.length > 1 ? venueSummary(state.venueBuckets, now) : { stats: [], leader: null };
  const leadingVenue = vSum.leader
    ? `${venueDisplayName(vSum.leader.venue, "zh-CN")} (领先 +${vSum.leader.leadMs}ms, ρ=${vSum.leader.leadCorr?.toFixed(2) ?? "—"})`
    : null;

  const recentMicroEvents = state.microEvents.slice(-6).reverse().map((ev) => {
    const kind = ev.kind === "absorption" ? "限价吸收(ABS)" : "冰山单(Iceberg)";
    const side = ev.side === "bid" ? "买盘承接" : "卖盘压制";
    return `${kind}·${side} @ ${ev.price} (${ev.ratio.toFixed(1)}×)`;
  });

  const d = state.derivatives;
  return {
    capturedAt: new Date(now).toISOString(),
    symbol: state.symbol,
    displaySymbol: displaySymbol(state.symbol),
    isStock: isStockSymbol(state.symbol),
    marketType: state.marketType,
    venue: venueDisplayName(state.venue, "zh-CN"),
    selectedVenues: state.selectedVenues.map((v) => venueDisplayName(v, "zh-CN")),
    timeframe: state.timeframe,
    lastPrice,
    sessionHigh: session?.high ?? null,
    sessionLow: session?.low ?? null,
    sessionVwap: vwap,
    vwapSigma,
    poc: volumeProfile?.poc ?? null,
    vah: volumeProfile?.vah ?? null,
    val: volumeProfile?.val ?? null,
    sessionVolume: session?.volume ?? null,
    sessionDelta,
    buySharePct,
    obi: state.obiHistory.length ? state.currentOBI : null,
    volumeZScore,
    realizedVolPct,
    cvdDivergence: divergence,
    stackedBuyZones,
    stackedSellZones,
    candleDelta: activeCandle?.delta ?? null,
    candleVolume: activeCandle?.volume ?? null,
    openInterestUsd: d?.openInterestValue ?? null,
    oiChange5mPct: oiWin ? oiWin.oiChange * 100 : null,
    oiRegimeLabel,
    fundingRate8hPct: d?.fundingRate8h != null ? d.fundingRate8h * 100 : null,
    basisBps: d?.basisBps ?? null,
    liq5mLongUsd: liqSummary.longNotional,
    liq5mShortUsd: liqSummary.shortNotional,
    liqCascade,
    leadingVenue,
    recentMicroEvents,
    candleCount: candles.length + (currentCandle ? 1 : 0),
    replaying: state.replay !== null,
  };
}

export function formatSnapshotForPrompt(s: MicrostructureSnapshot): string {
  const f = (v: number | null, digits = 2) => (v === null || !Number.isFinite(v) ? "—" : v.toFixed(digits));
  const lines = [
    `【交易标的】${s.displaySymbol} (${s.symbol}) | 市场: ${s.isStock ? "美股永续 (US Perp)" : s.marketType} | 数据源: ${s.venue} (${s.selectedVenues.join(", ")}) | 周期: ${s.timeframe}${s.replaying ? " [回放模式]" : " [实时流]"}`,
    `【价格与区间】最新价: ${s.lastPrice ?? "—"} | 当日高/低: ${s.sessionHigh ?? "—"} / ${s.sessionLow ?? "—"} | K线数: ${s.candleCount}`,
    `【VWAP 与 70% 价值区】VWAP: ${f(s.sessionVwap, 4)} (偏离 ${s.vwapSigma !== null ? `${s.vwapSigma >= 0 ? "+" : ""}${s.vwapSigma.toFixed(2)}σ` : "—"}) | POC: ${s.poc ?? "—"} | VAH: ${s.vah ?? "—"} | VAL: ${s.val ?? "—"}`,
    `【主动成交流】总成交: ${f(s.sessionVolume, 2)} | 累计 Delta(CVD): ${f(s.sessionDelta, 2)} | 买盘占比: ${f(s.buySharePct, 1)}% | 1m CVD 背离: ${s.cvdDivergence ?? "无"}`,
    `【足迹图与流动性】当前K线量/Delta: ${f(s.candleVolume, 2)} / ${f(s.candleDelta, 2)} | 堆叠失衡(买/卖): ${s.stackedBuyZones} / ${s.stackedSellZones} | OBI: ${f(s.obi, 3)} | Vol Z-Score: ${f(s.volumeZScore, 2)}σ | 年化 RV: ${f(s.realizedVolPct, 1)}%`,
  ];
  if (s.leadingVenue) {
    lines.push(`【跨交易所价格发现】领涨交易所: ${s.leadingVenue}`);
  }
  if (s.marketType === "perpetual") {
    lines.push(
      `【衍生品持仓与爆仓】全网 OI: ${s.openInterestUsd !== null ? `$${Math.round(s.openInterestUsd).toLocaleString()}` : "—"} (5m变动 ${s.oiChange5mPct !== null ? `${s.oiChange5mPct >= 0 ? "+" : ""}${s.oiChange5mPct.toFixed(2)}%` : "—"}) | 状态机: ${s.oiRegimeLabel} | 8h 资金费率: ${f(s.fundingRate8hPct, 4)}% | 期现基差: ${f(s.basisBps, 2)} bps | 5m多/空爆仓: $${Math.round(s.liq5mLongUsd).toLocaleString()} / $${Math.round(s.liq5mShortUsd).toLocaleString()}${s.liqCascade ? " [级联清算]" : ""}`
    );
  }
  if (s.recentMicroEvents.length > 0) {
    lines.push(`【微观结构探测】${s.recentMicroEvents.join(" | ")}`);
  }
  return lines.join("\n");
}
