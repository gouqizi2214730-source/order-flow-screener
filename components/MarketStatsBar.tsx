"use client";

import React, { useMemo } from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import { resampleBars, rollingRealizedVolatility, rollingVolumeZScores, secondsPerYear } from "@/lib/engine/analytics";
import { formatCompact, formatPercent, formatPriceValue, formatSigned, priceDecimals } from "@/lib/format";
import { Stat } from "@/components/ui/Primitives";
import { AssetLogo } from "@/components/AssetLogo";
import { assetFor } from "@/lib/config/instruments";
import { isStockSymbol, stockFor, stockTicker, usMarketSession, type UsSession } from "@/lib/config/stocks";
import { zTone } from "./VolumeZScorePanel";
import { regimeTone } from "./OpenInterestPanel";
import { useMarketNow } from "@/hooks/useMarketNow";
import { annualizeFunding, fundingRate8h, oiWindowChange, type OIWindowChange } from "@/lib/engine/derivatives";
import type { DerivativesAggregate } from "@/lib/types/market";
import { useLocale } from "@/hooks/useLocale";
import { OI_REGIME_TEXT, US_SESSION_TEXT, venueDisplayName } from "@/lib/i18n";

const REGIME_WINDOW_MS = 5 * 60_000;

function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((n) => n.toString().padStart(2, "0")).join(":");
}

function formatUntil(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

const SESSION_TONE: Record<UsSession["phase"], "buy" | "warn" | "muted"> = {
  regular: "buy",
  pre: "warn",
  after: "warn",
  overnight: "muted",
  closed: "muted",
};

function UsSessionStat({ now }: { now: number }) {
  const { locale, t } = useLocale();
  const minute = Math.floor(now / 60_000);
  const session = useMemo(() => (minute ? usMarketSession(minute * 60_000) : null), [minute]);
  if (!session) return <Stat label={t("美股时段", "US session")} value="—" />;
  const next = formatUntil(session.nextChange - now);
  const sub =
    session.phase === "regular"
      ? `${t("距收盘", "closes in")} ${next}${session.earlyClose ? t(" (提前)", " (early)") : ""}`
      : session.phase === "pre"
        ? `${t("距开盘", "opens in")} ${next}`
        : session.phase === "closed"
          ? `${session.reason === "holiday" ? t("节假日", "Holiday") : t("周末", "Weekend")} · ${next}`
          : `${t("距结束", "ends in")} ${next}`;
  return (
    <Stat
      label={t("美股时段", "US session")}
      value={US_SESSION_TEXT[locale][session.phase]}
      sub={sub}
      tone={SESSION_TONE[session.phase]}
      title={t(
        "美股现货交易时段（纽约时间 ET）。美股永续 24/7 全天候交易，但流动性与指数价格跟随现货盘：盘前 04:00，常规盘 09:30–16:00，盘后至 20:00 ET。",
        "US cash-market session (New York time). Stock perpetuals trade around the clock, but liquidity and the index price follow the cash session."
      )}
    />
  );
}

const pct = (rate: number, digits = 4) => (rate >= 0 ? "+" : "") + (rate * 100).toFixed(digits) + "%";

export default function MarketStatsBar() {
  const { locale, t } = useLocale();
  const session = useSessionStore((s) => s.session);
  const ticker = useSessionStore((s) => s.ticker);
  const tickSize = useSessionStore((s) => s.tickSize);
  const flowBars = useSessionStore((s) => s.flowBars);
  const liveBar = useSessionStore((s) => s.liveBar);
  const profile = useSessionStore((s) => s.volumeProfile);
  const marketType = useSessionStore((s) => s.marketType);
  const symbol = useSessionStore((s) => s.symbol);
  const venue = useSessionStore((s) => s.venue);
  const derivatives = useSessionStore((s) => s.derivatives);
  const oiHistory = useSessionStore((s) => s.oiHistory);
  const selectedVenues = useSessionStore((s) => s.selectedVenues);
  const isPerp = marketType === "perpetual";
  const now = useMarketNow(1000);
  const oiChange = useMemo(() => (isPerp ? oiWindowChange(oiHistory, REGIME_WINDOW_MS) : null), [isPerp, oiHistory]);

  const studies = useMemo(() => {
    const bars = liveBar ? [...flowBars, liveBar] : flowBars;
    const last10 = bars.slice(-11, -1);
    const tradesPerSec = last10.length ? last10.reduce((s, b) => s + b.trades, 0) / last10.length : 0;
    const bars5 = resampleBars(bars.slice(-900), 5);
    const rv = rollingRealizedVolatility(bars5, 60, 5, secondsPerYear(marketType)).at(-1)?.value ?? null;
    const z = rollingVolumeZScores(bars5, 20).at(-1)?.z ?? null;
    return { tradesPerSec, rv, z };
  }, [flowBars, liveBar, marketType]);

  const last = ticker?.price ?? session?.last ?? 0;
  const decimals = priceDecimals(tickSize, last);
  const px = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? "—" : formatPriceValue(v, decimals));
  const change = session ? last - session.open : 0;
  const changePct = session && session.open ? (change / session.open) * 100 : 0;
  const rangeBp = session && session.low ? ((session.high - session.low) / session.low) * 10_000 : 0;
  const vwapDist = session && session.vwap ? ((last - session.vwap) / session.vwap) * 100 : 0;
  const vwapSigma = session && session.vwapStd > 0 ? (last - session.vwap) / session.vwapStd : 0;
  const delta = session ? session.buyVolume - session.sellVolume : 0;
  const buyShare = session && session.volume ? (session.buyVolume / session.volume) * 100 : 50;
  const isStock = isStockSymbol(symbol);
  const base = marketType === "forex" ? symbol.split("/")[0] : isStock ? stockTicker(symbol) : symbol.replace(/USDT?$|USDC$/, "");
  const assetName = marketType === "forex" ? undefined : isStock ? stockFor(symbol)?.name || undefined : assetFor(symbol)?.name;
  const venueLabel = marketType === "forex" ? t("外汇源", "FX feed") : venueDisplayName(venue, locale);
  const quote = marketType === "forex" ? "" : symbol.endsWith("USDT") || isStock ? "$" : "";
  const marketTag = isStock
    ? t("美股永续", "US Perp")
    : marketType === "perpetual"
      ? t("永续合约", "Perp")
      : marketType === "spot"
        ? t("现货", "Spot")
        : t("外汇", "FX");

  return (
    <section className="hero" aria-label={t("会话统计指标", "Session statistics")}>
      <div className="hero-main" title={session ? `${t("会话涨跌", "Since session open")}: ${formatSigned(change, 2)}` : undefined}>
        <div className="hero-id">
          <AssetLogo symbol={symbol} size={30} />
          <div>
            <strong>{marketType === "forex" ? symbol : `${base}/USDT`}</strong>
            <small>
              {assetName ?? venueLabel} · {marketTag}
            </small>
          </div>
        </div>
        <span className={`hero-price-value ${change >= 0 ? "is-up" : "is-down"}`}>{px(last || undefined)}</span>
        <span className={`change-pill ${change >= 0 ? "up" : "down"}`}>
          {change >= 0 ? "▲" : "▼"} {formatPercent(Math.abs(changePct), 2, false)}
        </span>
      </div>
      <div className="hero-stats">
        {isStock && <UsSessionStat now={now} />}
        <Stat
          label={t("当日振幅", "Range")}
          value={session ? `${rangeBp.toFixed(0)} bp` : "—"}
          sub={session ? `${px(session.low)} – ${px(session.high)}` : undefined}
          title={session ? `${t("最高", "High")} ${px(session.high)} · ${t("最低", "Low")} ${px(session.low)}` : t("当日最高 – 最低", "Session high – low")}
        />
        <Stat
          label="VWAP"
          value={px(session?.vwap)}
          sub={session ? `${vwapSigma >= 0 ? "+" : ""}${vwapSigma.toFixed(1)}σ · ${formatPercent(vwapDist, 2)}` : undefined}
          tone="vwap"
          title={t(
            "当日成交量加权均价；σ 为成交量加权价格标准差偏离度",
            "Session volume-weighted average price; σ is the volume-weighted standard deviation of traded prices"
          )}
        />
        <Stat
          label="POC"
          value={px(profile?.poc)}
          sub={profile ? `VA ${px(profile.val)} – ${px(profile.vah)}` : undefined}
          tone="poc"
        />
        <Stat
          label={t("累计 Delta", "Delta")}
          value={session ? formatSigned(delta) : "—"}
          sub={session ? `${t("主动买", "buy")} ${buyShare.toFixed(1)}%` : undefined}
          tone={delta >= 0 ? "buy" : "sell"}
        />
        {isPerp && <DerivativesStats derivatives={derivatives} oiChange={oiChange} now={now} base={base} multiVenue={selectedVenues.length > 1} />}
        <Stat
          className="stat-p2"
          label={marketType === "forex" ? t("Tick 数", "Ticks") : t("成交量", "Volume")}
          value={session ? formatCompact(session.volume) : "—"}
          sub={session && marketType !== "forex" ? `${quote}${formatCompact(session.notional)}` : undefined}
        />
        <Stat
          className="stat-p2"
          label={t("已实现波动率", "Realized vol")}
          value={studies.rv === null ? "—" : `${studies.rv.toFixed(1)}%`}
          sub={t("5m 年化", "5m ann.")}
          tone="warn"
          title={t("基于 60 根 5 秒对数收益率计算的年化已实现波动率", "Annualized realized volatility from 60 × 5-second log returns")}
        />
        <Stat
          className="stat-p3"
          label={t("成交速率", "Trades / s")}
          value={studies.tradesPerSec.toFixed(1)}
          sub={session ? `${t("共", "total")} ${formatCompact(session.trades)}` : undefined}
        />
        <Stat
          className="stat-p3"
          label={t("量能 Z 值", "Volume z")}
          value={studies.z === null ? "—" : `${studies.z >= 0 ? "+" : ""}${studies.z.toFixed(2)}σ`}
          sub="5s vs 20"
          tone={zTone(studies.z)}
          title={t("当前 5 秒成交量相对前 20 根均值的标准差偏离", "Volume in the current 5-second bar versus the previous 20 bars")}
        />
      </div>
    </section>
  );
}

function DerivativesStats({
  derivatives: d,
  oiChange,
  now,
  base,
  multiVenue,
}: {
  derivatives: DerivativesAggregate | null;
  oiChange: OIWindowChange | null;
  now: number;
  base: string;
  multiVenue: boolean;
}) {
  const { locale, t } = useLocale();
  const fundingRate = multiVenue ? d?.fundingRate8h ?? null : d?.primaryFundingRate ?? null;
  const fundingHours = multiVenue ? 8 : d?.fundingIntervalHours ?? 8;
  const fundingTone = fundingRate === null ? undefined : fundingRate > 0 ? "buy" : fundingRate < 0 ? "sell" : "muted";
  const countdown = d?.nextFundingTime && now ? formatCountdown(d.nextFundingTime - now) : null;
  const perVenue = (d?.venues ?? []).flatMap((v) => {
    const rate = fundingRate8h(v);
    if (rate === undefined) return [];
    const label = venueDisplayName(v.venue, locale);
    return [`${label}: ${pct(v.fundingRate ?? 0)} / ${v.fundingIntervalHours ?? 8}h (${pct(rate)} 8h)`];
  });
  const oiPerVenue = (d?.venues ?? []).flatMap((v) =>
    v.openInterest === undefined ? [] : [`${venueDisplayName(v.venue, locale)}: ${formatCompact(v.openInterest, 2)} ${base}`]
  );
  const regime = oiChange?.regime;
  const nl = String.fromCharCode(10);

  return (
    <>
      <Stat
        label={t("持仓量 OI", "Open interest")}
        value={d?.openInterestValue ? `$${formatCompact(d.openInterestValue, 2)}` : "—"}
        sub={
          oiChange ? (
            <>
              {formatPercent(oiChange.oiChange * 100, 2)} ·{" "}
              <span className={`tone-${regimeTone(regime)}`}>{regime ? OI_REGIME_TEXT[locale][regime].label : "—"}</span>
            </>
          ) : d?.openInterest ? (
            `${formatCompact(d.openInterest, 2)} ${base}`
          ) : undefined
        }
        tone="accent"
        title={[
          `${t("未平仓合约", "Open contracts")}: ${d?.openInterest ? `${formatCompact(d.openInterest, 2)} ${base}` : "—"}`,
          ...oiPerVenue,
          "",
          regime && oiChange
            ? `${t("5m 持仓四象限", "5m positioning")}: ${OI_REGIME_TEXT[locale][regime].label} (${t("价", "price")} ${formatPercent(oiChange.priceChange * 100, 2)}, OI ${formatPercent(oiChange.oiChange * 100, 2)})。${OI_REGIME_TEXT[locale][regime].hint}`
            : t("5m 持仓状态机：等待累计持仓历史", "5m positioning: needs open-interest history"),
        ].join(nl)}
      />
      <Stat
        label={multiVenue ? t("8h 均费率", "Funding 8h avg") : t(`${fundingHours}h 费率`, `Funding ${fundingHours}h`)}
        value={fundingRate === null ? "—" : pct(fundingRate)}
        sub={
          fundingRate === null
            ? undefined
            : countdown
              ? `${t("剩余", "in")} ${countdown}`
              : d?.nextFundingTime
                ? "—"
                : t("连续结算", "continuous")
        }
        tone={fundingTone}
        title={[
          t("正费率代表多头支付空头；负费率代表空头支付多头。", "Positive funding: longs pay shorts. Negative: shorts pay longs."),
          fundingRate === null ? "" : `${t("年化费率", "Annualized")}: ${formatPercent(annualizeFunding(fundingRate, fundingHours) * 100, 1)}`,
          ...perVenue,
        ].join(nl)}
      />
      <Stat
        className="stat-p2"
        label={t("期现基差", "Basis")}
        value={d?.basisBps == null ? "—" : `${d.basisBps >= 0 ? "+" : ""}${d.basisBps.toFixed(1)} bp`}
        sub={d?.markPrice && d.indexPrice ? t("相对指数", "vs index") : undefined}
        tone={d?.basisBps == null ? undefined : d.basisBps >= 0 ? "buy" : "sell"}
        title={t("永续标记价相对现货指数价的基点偏离；正值表示永续溢价。", "Perpetual mark price relative to the venue's spot index. Positive: the perp trades at a premium.")}
      />
    </>
  );
}
