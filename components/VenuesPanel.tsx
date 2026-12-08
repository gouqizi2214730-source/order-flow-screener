"use client";

import React, { useMemo } from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import { useMarketNow } from "@/hooks/useMarketNow";
import { venueSummary } from "@/lib/engine/venues";
import { formatCompact, formatPriceValue, formatSigned, priceDecimals } from "@/lib/format";
import { VenueLogo } from "@/components/AssetLogo";
import { Icon } from "@/components/ui/Icons";
import { Panel, Stat } from "@/components/ui/Primitives";
import { useLocale } from "@/hooks/useLocale";
import { venueDisplayName } from "@/lib/i18n";

export default function VenuesPanel() {
  const { locale, t } = useLocale();
  const buckets = useSessionStore((s) => s.venueBuckets);
  const selected = useSessionStore((s) => s.selectedVenues);
  const tickSize = useSessionStore((s) => s.tickSize);
  const now = useMarketNow(1000);

  const summary = useMemo(() => (now ? venueSummary(buckets, now) : { stats: [], leader: null }), [buckets, now]);
  const decimals = priceDecimals(tickSize, summary.stats[0]?.last);
  const maxShare = Math.max(0.01, ...summary.stats.map((s) => s.share));
  const leader = summary.leader;

  const leadLabel = (ms: number | null): string => {
    if (ms === null) return "—";
    if (ms === 0) return t("同步", "in sync");
    return ms > 0 ? t(`领先 ${ms}ms`, `leads ${ms} ms`) : t(`滞后 ${-ms}ms`, `lags ${-ms} ms`);
  };

  return (
    <Panel
      title={t("跨交易所对比", "Venues")}
      icon={<Icon.Network />}
      subtitle={selected.length > 1 ? t("价差、成交份额与领先/滞后相关性", "price, flow and lead / lag by venue") : t("需选择 2 家及以上交易所", "needs two or more venues")}
      value={leader ? <span className="tone-accent">{venueDisplayName(leader.venue, locale)} {t("领涨", "leads")}</span> : undefined}
      className="venues-panel"
      footer={
        <div className="study-stats">
          <Stat
            label={t("价格发现领跑", "Leader")}
            value={leader ? venueDisplayName(leader.venue, locale) : "—"}
            sub={leader ? `${leader.leadMs} ms · ρ ${leader.leadCorr!.toFixed(2)}` : t("暂无明显领涨所", "no clear lead")}
            tone={leader ? "accent" : "muted"}
            title={t("过去 2.5 分钟内以 250ms 步进计算价格变动互相关系数最高的领先交易所", "Venue whose 250 ms price changes best predict the other venues'")}
          />
          <Stat
            label={t("最大偏离价差", "Widest gap")}
            value={summary.stats.length > 1 ? `${Math.max(...summary.stats.map((s) => Math.abs(s.premiumBps))).toFixed(1)} bp` : "—"}
            sub={t("相对中位价", "vs median venue")}
            title={t("各交易所最新成交价相对全网中位价的最大基点偏离", "Largest distance of any venue's last price from the median venue price")}
          />
        </div>
      }
    >
      {selected.length < 2 ? (
        <div className="empty-state">{t("请切换为「全网永续聚合」或「全网现货聚合」以启用跨所对比。", "Choose All perps or All spot to compare venues.")}</div>
      ) : summary.stats.length === 0 ? (
        <div className="empty-state">{t("正在等待跨交易所实时成交…", "Waiting for trades…")}</div>
      ) : (
        <div className="venues-table" role="table" aria-label={t("跨交易所对比矩阵", "Venue comparison")}>
          <div className="venues-row venues-head" role="row">
            <span role="columnheader">{t("交易所", "Venue")}</span>
            <span role="columnheader">{t("最新价", "Last")}</span>
            <span role="columnheader" title={t("相对中位价基点偏离 (bps)", "Last price vs the median venue, basis points")}>{t("价差 bp", "vs mid")}</span>
            <span role="columnheader" title={t("近 1 分钟成交份额", "Share of the last minute's volume")}>{t("1m 占比", "Vol 1m")}</span>
            <span role="columnheader" title={t("近 1 分钟净主动买卖差", "Aggressive buy − sell volume over the last minute")}>Δ 1m</span>
            <span role="columnheader" title={t("250ms 步进互相关领先/滞后延迟", "Lag at which this venue's price changes best match others")}>{t("领先/滞后", "Lead")}</span>
          </div>
          {summary.stats.map((s) => (
            <div key={s.venue} className={`venues-row ${leader?.venue === s.venue ? "is-leader" : ""}`} role="row">
              <span className="venues-name" role="cell">
                <VenueLogo venue={s.venue} size={16} />
                {venueDisplayName(s.venue, locale)}
              </span>
              <span role="cell">{formatPriceValue(s.last, decimals)}</span>
              <span role="cell" className={Math.abs(s.premiumBps) < 0.5 ? "tone-muted" : s.premiumBps > 0 ? "tone-buy" : "tone-sell"}>
                {s.premiumBps >= 0 ? "+" : ""}{s.premiumBps.toFixed(1)}
              </span>
              <span role="cell" className="venues-share" title={`${formatCompact(s.volume, 3)} ${t("成交", "traded")}`}>
                <i style={{ width: `${(s.share / maxShare) * 100}%` }} />
                <b>{(s.share * 100).toFixed(0)}%</b>
              </span>
              <span role="cell" className={s.delta >= 0 ? "tone-buy" : "tone-sell"}>{formatSigned(s.delta)}</span>
              <span
                role="cell"
                className={s.leadMs !== null && s.leadMs > 0 ? "tone-accent" : "tone-muted"}
                title={s.leadCorr !== null ? `${t("相关系数 ρ =", "Correlation")} ${s.leadCorr.toFixed(2)}` : t("协同波动样本不足", "Not enough co-movement to estimate")}
              >
                {leadLabel(s.leadMs)}
              </span>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
