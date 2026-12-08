"use client";

import React, { useState } from "react";
import { useMarketSession, useSessionStore } from "@/lib/session/SessionContext";
import {
  candlesCsv,
  exportFilename,
  footprintLevelsCsv,
  liquidationsCsv,
  openInterestCsv,
  profileCsv,
  tapeCsv,
} from "@/lib/export/csv";
import { canvasPng, downloadBlob, downloadText, workspacePng } from "@/lib/export/download";
import { TAPE_LOG_SIZE } from "@/lib/managers/marketDataManager";
import { formatCompact } from "@/lib/format";
import { Icon } from "@/components/ui/Icons";
import { Menu, MenuSection } from "@/components/ui/Primitives";
import { displaySymbol, isStockSymbol } from "@/lib/config/stocks";
import { useLocale } from "@/hooks/useLocale";
import { venueDisplayName } from "@/lib/i18n";

function Item({ label, hint, disabled, onClick }: { label: string; hint: string; disabled?: boolean; onClick: () => void | Promise<void> }) {
  return (
    <button type="button" className="menu-item menu-action" role="menuitem" disabled={disabled} onClick={() => void onClick()}>
      <span className="menu-item-text">
        <span>{label}</span>
        <small>{hint}</small>
      </span>
    </button>
  );
}

export default function ExportMenu() {
  const { t } = useLocale();
  return (
    <Menu hint={t("数据导出", "Export")} label={<><Icon.Download /><span className="hide-compact">{t("导出", "Export")}</span></>}>
      <ExportItems />
    </Menu>
  );
}

function ExportItems() {
  const { locale, t } = useLocale();
  const session = useMarketSession();
  const store = session.store;
  const symbol = useSessionStore((s) => s.symbol);
  const timeframe = useSessionStore((s) => s.timeframe);
  const marketType = useSessionStore((s) => s.marketType);
  const candleCount = useSessionStore((s) => s.candles.length + (s.currentCandle ? 1 : 0));
  const hasProfile = useSessionStore((s) => Boolean(s.volumeProfile?.levels.length));
  const liqCount = useSessionStore((s) => s.liquidations.length);
  const oiCount = useSessionStore((s) => s.oiHistory.length);
  const [error, setError] = useState<string | null>(null);

  const name = (kind: string, ext = "csv") => exportFilename(symbol, timeframe, kind, ext);
  const candles = () => {
    const s = store.getState();
    return s.currentCandle ? [...s.candles, s.currentCandle] : s.candles;
  };
  const run = async (fn: () => void | Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const isPerp = marketType === "perpetual";
  const tapeSize = session.manager.tapeLogSize;

  return (
    <div className="export-menu">
      <MenuSection title={t("CSV 原始量化数据", "CSV")}>
        <Item
          label={t("足迹图 K 线汇总", "Footprint candles")}
          hint={`${candleCount} ${t("根 K 线 · OHLC、量、Delta、CVD、VWAP", "candles · OHLC, volume, delta, CVD, VWAP")}`}
          disabled={!candleCount}
          onClick={() => run(() => downloadText(candlesCsv(candles()), name("candles")))}
        />
        <Item
          label={t("足迹图逐档位明细", "Footprint levels")}
          hint={t("每根 K 线每个价位的 Bid/Ask 主动成交量", "Bid / ask volume per price per candle")}
          disabled={!candleCount}
          onClick={() => run(() => downloadText(footprintLevelsCsv(candles()), name("footprint")))}
        />
        <Item
          label={t("当日成交量分布 Profile", "Session profile")}
          hint={t("按价位分布成交量与 POC / VAH / VAL", "Volume by price with POC and value area")}
          disabled={!hasProfile}
          onClick={() => run(() => { const p = store.getState().volumeProfile; if (p) downloadText(profileCsv(p), name("profile")); })}
        />
        <Item
          label={t("逐笔成交明细 (Time & Sales)", "Time & sales")}
          hint={t(
            `最近 ${formatCompact(Math.min(tapeSize, TAPE_LOG_SIZE), 0)} 笔（上限 ${formatCompact(TAPE_LOG_SIZE, 0)}）`,
            `Last ${formatCompact(Math.min(tapeSize, TAPE_LOG_SIZE), 0)} prints (up to ${formatCompact(TAPE_LOG_SIZE, 0)})`
          )}
          disabled={!tapeSize}
          onClick={() => run(() => downloadText(tapeCsv(session.manager.getTapeLog()), name("tape")))}
        />
        {isPerp && (
          <>
            <Item
              label={t("强平爆仓流水", "Liquidations")}
              hint={`${liqCount} ${t("笔本次会话记录", "this session")}`}
              disabled={!liqCount}
              onClick={() => run(() => downloadText(liquidationsCsv(store.getState().liquidations), name("liquidations")))}
            />
            <Item
              label={t("持仓量 (OI) 序列", "Open interest")}
              hint={`${oiCount} ${t("条秒级采样", "one-second samples")}`}
              disabled={!oiCount}
              onClick={() => run(() => downloadText(openInterestCsv(store.getState().oiHistory), name("open-interest")))}
            />
          </>
        )}
      </MenuSection>
      <MenuSection title={t("高清画布快照 (PNG)", "Image")}>
        <Item
          label={t("足迹图高清 PNG", "Footprint PNG")}
          hint={t("导出主足迹图当前屏幕分辨率画布", "The footprint chart at screen resolution")}
          disabled={!candleCount}
          onClick={() =>
            run(async () => {
              const canvas = document.querySelector<HTMLCanvasElement>(".footprint-panel canvas");
              if (!canvas) throw new Error(t("当前未显示足迹图画布", "Footprint chart is not visible"));
              downloadBlob(await canvasPng(canvas), name("footprint", "png"));
            })
          }
        />
        <Item
          label={t("整套工作区合成 PNG", "Workspace PNG")}
          hint={t("将全部可见图表面板合成一张高清复盘图", "All chart panels composited into one image")}
          onClick={() =>
            run(async () => {
              const root = document.querySelector<HTMLElement>(".workspace");
              if (!root) throw new Error(t("请先切换回主终端视图", "Workspace not found"));
              const s = store.getState();
              const venue = s.selectedVenues.length > 1 ? venueDisplayName(s.venue, locale) : venueDisplayName(s.selectedVenues[0], locale);
              const caption = `orderflow. · ${displaySymbol(s.symbol)}${isStockSymbol(s.symbol) ? " US Perp" : ""} · ${venue} · ${s.timeframe.toUpperCase()} · ${new Date(s.replay ? s.replay.position : Date.now()).toISOString().slice(0, 19).replace("T", " ")} UTC${s.replay ? " (replay)" : ""}`;
              downloadBlob(await workspacePng(root, caption), name("workspace", "png"));
            })
          }
        />
      </MenuSection>
      {error && <div className="menu-note tone-sell">{error}</div>}
    </div>
  );
}
