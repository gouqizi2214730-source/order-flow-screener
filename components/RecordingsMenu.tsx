"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useMarketSession, useSessionStore } from "@/lib/session/SessionContext";
import { useNow } from "@/hooks/useNow";
import type { RecordingMeta } from "@/lib/recording/types";
import { formatCompact, formatDuration } from "@/lib/format";
import { Icon } from "@/components/ui/Icons";
import { Menu, MenuSection } from "@/components/ui/Primitives";
import { displaySymbol, isStockSymbol } from "@/lib/config/stocks";
import { useLocale } from "@/hooks/useLocale";
import { venueDisplayName } from "@/lib/i18n";

export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

function formatStart(ms: number, locale: string): string {
  const d = new Date(ms);
  const date = d.toLocaleDateString(locale, { month: "short", day: "numeric" });
  const time = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${date} ${time}`;
}

export default function RecordingsMenu() {
  const { t } = useLocale();
  const session = useMarketSession();
  const recording = useSessionStore((s) => s.recording);
  const replaying = useSessionStore((s) => s.replay !== null);
  const now = useNow(1000);
  const [supported, setSupported] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setSupported(session.storage !== null), 0);
    return () => clearTimeout(id);
  }, [session]);

  return (
    <div className="record-controls">
      <button
        type="button"
        className={`ui-button record-button ${recording ? "is-recording" : ""}`}
        disabled={!supported || replaying}
        onClick={() => (recording ? void session.stopRecording() : void session.startRecording())}
        aria-label={recording ? t("停止录制", "Stop recording") : t("录制实时行情", "Record session")}
        data-hint={
          !supported
            ? t("当前环境不支持本地 IndexedDB 录制", "Recording isn't available in this browser")
            : recording
              ? `${t("停止录制", "Stop recording")} · ${formatCompact(recording.events, 1)} ${t("事件", "events")} · ${formatBytes(recording.bytes)}`
              : t("开始录制当前实时行情流", "Record session")
        }
      >
        <Icon.Record />
        {recording ? (
          <span className="record-elapsed">{now ? formatDuration(now - recording.startedAt) : "0s"}</span>
        ) : (
          <span className="hide-compact">{t("录制", "Rec")}</span>
        )}
      </button>
      <Menu hint={t("历史回放", "Replay recordings")} label={<><Icon.History /><span className="hide-compact">{t("回放", "Replay")}</span></>}>
        <RecordingList />
      </Menu>
    </div>
  );
}

function RecordingList() {
  const { locale, t } = useLocale();
  const session = useMarketSession();
  const recordingId = useSessionStore((s) => s.recording?.id);
  const replayId = useSessionStore((s) => s.replay?.meta.id);
  const [items, setItems] = useState<RecordingMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const storage = session.storage;
    if (!storage) return setError(t("当前环境不支持录制存储。", "Recording isn't available in this browser."));
    try {
      setItems(await storage.listMeta());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [session, t]);

  useEffect(() => {
    const id = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(id);
  }, [refresh, recordingId]);

  const remove = async (meta: RecordingMeta) => {
    const msg = t(
      `确定删除 ${displaySymbol(meta.symbol)} (${formatStart(meta.startedAt, locale)}) 的录制记录吗？删除后无法恢复。`,
      `Delete the ${displaySymbol(meta.symbol)} recording from ${formatStart(meta.startedAt, locale)}? This can't be undone.`
    );
    if (!window.confirm(msg)) return;
    await session.storage?.delete(meta.id);
    void refresh();
  };

  return (
    <div className="recordings-menu">
      <MenuSection title={t("已保存的实时录制会话", "Saved sessions")}>
        {session.recordingNotice && <div className="menu-note">{session.recordingNotice}</div>}
        {error && <div className="menu-empty">{error}</div>}
        {!error && items === null && <div className="menu-empty">{t("加载中…", "Loading…")}</div>}
        {!error && items?.length === 0 && (
          <div className="menu-empty">
            {t(
              "尚无录制会话。点击「录制」即可将逐笔成交、订单簿、爆仓与深度热力图分块存入本地，随时支持 1× / 5× / 20× 虚拟时钟复盘。",
              "No recordings yet. Press Rec to capture the live stream; replay it here later at 1×, 5× or 20×."
            )}
          </div>
        )}
        <ul className="recording-list">
          {items?.map((meta) => {
            const live = meta.id === recordingId;
            const active = meta.id === replayId;
            const venues =
              meta.selectedVenues.length > 1
                ? `${meta.selectedVenues.length} ${t("家交易所", "venues")}`
                : venueDisplayName(meta.selectedVenues[0], locale);
            const marketTag = isStockSymbol(meta.symbol)
              ? t("美股永续", "US Perp")
              : meta.marketType === "perpetual"
                ? t("永续", "Perp")
                : meta.marketType === "spot"
                  ? t("现货", "Spot")
                  : t("外汇", "FX");
            return (
              <li key={meta.id} className={active ? "is-active" : ""}>
                <div className="recording-info">
                  <strong>
                    {displaySymbol(meta.symbol)} <span>{marketTag} · {venues}</span>
                  </strong>
                  <small>
                    {formatStart(meta.startedAt, locale)} · {formatDuration(meta.endedAt - meta.startedAt)} · {formatCompact(meta.events, 1)} {t("事件", "events")} · {formatBytes(meta.bytes)}
                    {live ? ` · ${t("录制中", "recording")}` : !meta.complete ? ` · ${t("已中断", "interrupted")}` : ""}
                  </small>
                </div>
                <div className="recording-actions">
                  <button
                    type="button"
                    className="ui-button chip"
                    disabled={live || meta.events === 0}
                    onClick={() => void session.startReplay(meta)}
                    data-hint={t("回放此会话", "Replay this session")}
                  >
                    <Icon.Play /> {t("回放", "Play")}
                  </button>
                  <button
                    type="button"
                    className="ui-button chip icon-only"
                    disabled={live || active}
                    onClick={() => void remove(meta)}
                    aria-label={t("删除录制", "Delete recording")}
                    data-hint={t("删除录制", "Delete recording")}
                  >
                    <Icon.Close />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </MenuSection>
    </div>
  );
}
