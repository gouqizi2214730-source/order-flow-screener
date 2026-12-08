"use client";

import React, { useEffect, useState } from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import { formatDuration } from "@/lib/format";
import { useLocale } from "@/hooks/useLocale";
import { translateConnectionStatus, venueDisplayName } from "@/lib/i18n";

// ─── Status bar ──────────────────────────────────────────────────
// Feed health per venue, data lag, session age and a UTC clock.

function useNow(intervalMs = 1000) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export default function StatusBar() {
  const { locale, t } = useLocale();
  const connections = useSessionStore((s) => s.connections);
  const selectedVenues = useSessionStore((s) => s.selectedVenues);
  const marketType = useSessionStore((s) => s.marketType);
  const session = useSessionStore((s) => s.session);
  const candles = useSessionStore((s) => s.candles.length);
  const now = useNow();
  const replay = useSessionStore((s) => s.replay);

  const venues = marketType === "forex" ? (["finnhub-forex"] as const) : selectedVenues;
  const live = venues.filter((v) => connections[v]?.status === "live").length;
  const lag = session?.lastTradeLagMs ?? null;
  const lagTone = lag === null ? "" : lag < 250 ? "tone-buy" : lag < 1000 ? "tone-warn" : "tone-sell";

  return (
    <footer className="statusbar">
      <div className="statusbar-feeds">
        {replay && (
          <span
            className="feed"
            title={t("回放录制数据时实时行情流处于暂停状态", "The live feed is disconnected while a recording plays back")}
          >
            <span className="status-dot stale" />
            {t("正在回放录制数据 · 实时流已暂停", "Replaying recorded data · live feed paused")}
          </span>
        )}
        {!replay &&
          venues.map((venue) => {
            const conn = connections[venue];
            const status = conn?.status ?? "connecting";
            const vName = venueDisplayName(venue, locale);
            const statusText = conn?.stateFlag ?? translateConnectionStatus(status, locale);
            return (
              <span
                key={venue}
                className="feed"
                title={`${vName}: ${statusText}${conn?.error ? ` — ${conn.error}` : ""}${conn?.reconnectAttempts ? ` · ${t("重连", "reconnects")} ${conn.reconnectAttempts}` : ""}`}
              >
                <span className={`status-dot ${status}`} />
                {vName}
                <em>{statusText}</em>
              </span>
            );
          })}
        {!replay && venues.length > 1 && (
          <strong>
            {live}/{venues.length} {t("在线", "live")}
          </strong>
        )}
      </div>
      <div className="statusbar-meta">
        <span
          title={t(
            "最新成交从交易所时间戳到本机接收的延迟（含时钟偏差）",
            "Exchange timestamp to local receive time for the latest print (includes clock skew)"
          )}
        >
          {t("行情延迟", "Feed lag")} <b className={lagTone}>{lag === null ? "—" : `${lag.toFixed(0)} ms`}</b>
        </span>
        <span>
          {t("会话时长", "Session")} <b>{session && now ? formatDuration(now - session.startTime) : "—"}</b>
        </span>
        <span>
          {t("K 线数", "Candles")} <b>{candles + (session ? 1 : 0)}</b>
        </span>
        <span className="statusbar-clock">
          {now ? new Date(now).toISOString().slice(11, 19) : "--:--:--"} <small>UTC</small>
        </span>
      </div>
    </footer>
  );
}
