"use client";

import React, { useMemo, useState } from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import { formatCompact, formatPriceValue, inferDecimals, priceDecimals, VENUE_LABEL } from "@/lib/format";
import { Icon } from "@/components/ui/Icons";
import { Panel, Segmented } from "@/components/ui/Primitives";
import { showTooltip, hideTooltip } from "./GlobalTooltip";
import type { OrderBookLevel } from "@/lib/types/market";
import { useLocale } from "@/hooks/useLocale";
import { venueDisplayName } from "@/lib/i18n";

// ─── Order Book Ladder ───────────────────────────────────────────
// Price ladder with per-level size bars, cumulative depth shading,
// liquidity-wall highlighting and a top-of-book imbalance meter.

const LEVELS_PER_SIDE = 24;
const GROUPS = [0, 1, 5, 25] as const; // multiples of the footprint tick; 0 = raw book
type Group = (typeof GROUPS)[number];

interface Row {
  price: number;
  size: number;
  cum: number;
}

function groupLevels(levels: OrderBookLevel[], step: number, side: "bid" | "ask", decimals: number): Row[] {
  const map = new Map<number, number>();
  for (const level of levels) {
    const key = step > 0
      ? Number(((side === "ask" ? Math.ceil(level.price / step - 1e-9) : Math.floor(level.price / step + 1e-9)) * step).toFixed(decimals + 2))
      : level.price;
    map.set(key, (map.get(key) ?? 0) + level.size);
  }
  const rows = [...map.entries()]
    .sort((a, b) => (side === "ask" ? a[0] - b[0] : b[0] - a[0]))
    .slice(0, LEVELS_PER_SIDE);
  let cum = 0;
  return rows.map(([price, size]) => ({ price, size, cum: (cum += size) }));
}

export default function OrderBookPanel() {
  const { locale, t } = useLocale();
  const orderBook = useSessionStore((s) => s.orderBook);
  const aggregatedBook = useSessionStore((s) => s.aggregatedBook);
  const mode = useSessionStore((s) => s.orderBookMode);
  const setMode = useSessionStore((s) => s.setOrderBookMode);
  const selectedVenues = useSessionStore((s) => s.selectedVenues);
  const tickSize = useSessionStore((s) => s.tickSize);
  const marketType = useSessionStore((s) => s.marketType);
  const lastTrade = useSessionStore((s) => s.ticker);
  const [group, setGroup] = useState<Group>(0);

  const multiVenue = selectedVenues.length > 1;
  const book = mode === "aggregated" || mode === "compact" ? aggregatedBook ?? orderBook : orderBook ?? aggregatedBook;
  const step = group === 0 ? 0 : tickSize * group;
  const rawDecimals = useMemo(
    () => (book ? inferDecimals([...book.bids.slice(0, 20), ...book.asks.slice(0, 20)].map((l) => l.price)) : 0),
    [book]
  );
  const decimals = step ? priceDecimals(step, lastTrade?.price) : Math.max(rawDecimals, priceDecimals(tickSize));

  const view = useMemo(() => {
    if (!book) return null;
    const asks = groupLevels(book.asks, step, "ask", decimals);
    const bids = groupLevels(book.bids, step, "bid", decimals);
    const sizes = [...asks, ...bids].map((r) => r.size).sort((a, b) => a - b);
    const median = sizes[Math.floor(sizes.length / 2)] || 0;
    // A wall must be both far above the typical level and in the top decile.
    const wallSize = Math.max(median * 4, sizes[Math.floor(sizes.length * 0.9)] ?? Infinity);
    const maxSize = sizes[sizes.length - 1] || 1;
    const maxCum = Math.max(asks[asks.length - 1]?.cum ?? 0, bids[bids.length - 1]?.cum ?? 0) || 1;
    const bestBid = book.bids[0]?.price ?? 0;
    const bestAsk = book.asks[0]?.price ?? 0;
    const spread = bestAsk && bestBid ? bestAsk - bestBid : 0;
    const mid = bestAsk && bestBid ? (bestAsk + bestBid) / 2 : bestAsk || bestBid;
    const bidTotal = bids[bids.length - 1]?.cum ?? 0;
    const askTotal = asks[asks.length - 1]?.cum ?? 0;
    // Microprice: size-weighted mid that leans toward the thinner side.
    const bidSize = book.bids[0]?.size ?? 0;
    const askSize = book.asks[0]?.size ?? 0;
    const micro = bidSize + askSize > 0 ? (bestAsk * bidSize + bestBid * askSize) / (bidSize + askSize) : mid;
    return { asks, bids, median, wallSize, maxSize, maxCum, spread, mid, bidTotal, askTotal, micro };
  }, [book, step, decimals]);

  const groupOptions = GROUPS.map((g) => ({
    value: g,
    label: g === 0 ? t("原始", "Raw") : formatPriceValue(tickSize * g, priceDecimals(tickSize * g)),
    title: g === 0 ? t("交易所原始报价档位", "Exchange price levels") : t(`按 ${tickSize * g} 步长聚合档位`, `Group levels into ${tickSize * g} buckets`),
  }));

  const sourceLabel = book && "venue" in book ? venueDisplayName(book.venue, locale) : t("多所聚合", "Consolidated");

  return (
    <Panel
      title={t("订单簿深度", "Order Book")} icon={<Icon.Book />}
      subtitle={marketType === "forex" ? t("报价代理", "quote proxy") : sourceLabel}
      className="orderbook-panel"
      actions={
        <>
          {multiVenue && (
            <Segmented
              size="xs"
              value={mode === "single" ? "single" : "aggregated"}
              onChange={(value) => setMode(value)}
              options={[
                { value: "aggregated", label: t("聚合", "Consolidated") },
                { value: "single", label: VENUE_LABEL[selectedVenues[0]]?.split(" ")[0] ?? t("主所", "Primary") },
              ]}
              ariaLabel={t("订单簿来源", "Book source")}
            />
          )}
          <Segmented size="xs" value={group} onChange={setGroup} options={groupOptions} ariaLabel={t("价位合并步长", "Price grouping")} />
        </>
      }
      footer={
        view && (
          <div className="book-imbalance" title={t("可见档位内的被动挂单总量对比", "Resting size within the displayed levels")}>
            <span className="tone-buy">{formatCompact(view.bidTotal)}</span>
            <div className="imbalance-track">
              <div
                className="imbalance-bid"
                style={{ width: `${(view.bidTotal / (view.bidTotal + view.askTotal || 1)) * 100}%` }}
              />
            </div>
            <span className="tone-sell">{formatCompact(view.askTotal)}</span>
            <strong>
              {(((view.bidTotal - view.askTotal) / (view.bidTotal + view.askTotal || 1)) * 100).toFixed(0)}%
            </strong>
          </div>
        )
      }
    >
      {!view ? (
        <div className="empty-state">{t("正在等待实时订单簿推送…", "Waiting for order book…")}</div>
      ) : (
        <div className="ladder">
          <div className="ladder-head">
            <span>{t("价格", "Price")}</span>
            <span>{t("数量", "Size")}</span>
            <span>{t("累计", "Total")}</span>
          </div>
          <div className="ladder-side ladder-asks">
            {[...view.asks].reverse().map((row) => (
              <LadderRow key={`a${row.price}`} row={row} side="ask" view={view} decimals={decimals} />
            ))}
          </div>
          <div className="ladder-spread">
            <strong>{formatPriceValue(view.mid, decimals)}</strong>
            {view.spread < 0 ? (
              <span className="tone-warn" title={t("聚合买一高于另一交易所卖一，代表跨所套利价差", "Consolidated best bid is above the best ask on another venue")}>
                {t("跨所倒挂", "Crossed")} {formatPriceValue(-view.spread, rawDecimals)}
              </span>
            ) : (
              <span title={t("买卖盘口价差", "Bid-ask spread")}>
                {t("价差", "Spread")} {formatPriceValue(view.spread, rawDecimals)}
                {view.mid ? ` · ${((view.spread / view.mid) * 10_000).toFixed(2)} bp` : ""}
              </span>
            )}
            <span title={t("微价格 Microprice：按买一/卖一挂单量加权的中间价", "Microprice: top-of-book size-weighted mid")}>μ {formatPriceValue(view.micro, Math.max(rawDecimals, decimals) + 1)}</span>
          </div>
          <div className="ladder-side ladder-bids">
            {view.bids.map((row) => (
              <LadderRow key={`b${row.price}`} row={row} side="bid" view={view} decimals={decimals} />
            ))}
          </div>
        </div>
      )}
    </Panel>
  );
}

function LadderRow({
  row,
  side,
  view,
  decimals,
}: {
  row: Row;
  side: "bid" | "ask";
  view: { median: number; wallSize: number; maxSize: number; maxCum: number };
  decimals: number;
}) {
  const { t } = useLocale();
  const wall = view.median > 0 && row.size >= view.wallSize;
  return (
    <div
      className={`ladder-row ${side} ${wall ? "is-wall" : ""}`}
      onMouseMove={(e) =>
        showTooltip(
          `${side === "bid" ? t("买盘挂单 Bid", "Bid") : t("卖盘挂单 Ask", "Ask")} ${formatPriceValue(row.price, decimals)}`,
          [
            `${t("挂单量", "Size")}: ${formatCompact(row.size, 3)}`,
            `${t("累计深度", "Cumulative")}: ${formatCompact(row.cum, 3)}`,
            `${t("相对中位数", "vs median level")}: ${view.median ? (row.size / view.median).toFixed(1) : "—"}×`,
            "",
            wall
              ? t("微观含义：该价位挂单量 ≥4× 中位数，形成显著流动性大单墙。", "Liquidity wall (≥4× median level size).")
              : t("微观含义：价格突破该价位所需消耗的被动限价挂单累计总量。", "Cumulative resting limit liquidity that must be consumed to move through this level."),
          ].join("\n"),
          e
        )
      }
      onMouseLeave={hideTooltip}
    >
      <i className="ladder-cum" style={{ width: `${(row.cum / view.maxCum) * 100}%` }} />
      <i className="ladder-bar" style={{ width: `${(row.size / view.maxSize) * 100}%` }} />
      <span className="ladder-price">{formatPriceValue(row.price, decimals)}</span>
      <span className="ladder-size">{formatCompact(row.size, 2)}</span>
      <span className="ladder-total">{formatCompact(row.cum, 1)}</span>
    </div>
  );
}
