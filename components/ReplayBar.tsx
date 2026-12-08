"use client";

import React from "react";
import { useMarketSession, useSessionStore } from "@/lib/session/SessionContext";
import { formatClock, formatDuration } from "@/lib/format";
import { Icon } from "@/components/ui/Icons";
import { Segmented } from "@/components/ui/Primitives";
import type { ReplaySpeed } from "@/lib/recording/types";
import { useLocale } from "@/hooks/useLocale";
import { venueDisplayName } from "@/lib/i18n";

const SPEEDS: { value: ReplaySpeed; label: string }[] = [
  { value: 1, label: "1×" },
  { value: 5, label: "5×" },
  { value: 20, label: "20×" },
];

export default function ReplayBar() {
  const { locale, t } = useLocale();
  const session = useMarketSession();
  const replay = useSessionStore((s) => s.replay);
  if (!replay) return null;

  const { meta, position, playing, speed, ended, seeking } = replay;
  const duration = Math.max(1, meta.endedAt - meta.startedAt);
  const progress = Math.min(1, Math.max(0, (position - meta.startedAt) / duration));
  const venues = meta.selectedVenues.map((v) => venueDisplayName(v, locale)).join(", ");

  const seekFromPointer = (event: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    void session.replaySeek(meta.startedAt + fraction * duration);
  };

  return (
    <section className="replay-bar" aria-label={t("回放控制条", "Replay controls")}>
      <span className="replay-badge">{t("回放", "Replay")}</span>
      <button
        type="button"
        className="ui-button chip icon-only"
        onClick={() => (playing ? session.replayPause() : session.replayPlay())}
        disabled={seeking}
        aria-label={playing ? t("暂停", "Pause") : ended ? t("从头播放", "Play from start") : t("播放", "Play")}
        data-hint={playing ? t("暂停", "Pause") : ended ? t("从头播放", "Play from start") : t("播放", "Play")}
      >
        {playing ? <Icon.Pause /> : <Icon.Play />}
      </button>
      <button
        type="button"
        className="ui-button chip icon-only"
        onClick={() => void session.replaySeek(meta.startedAt)}
        disabled={seeking}
        aria-label={t("重头开始", "Restart")}
        data-hint={t("重头开始", "Restart")}
      >
        <Icon.Restart />
      </button>
      <Segmented size="xs" value={speed} onChange={(v) => session.replaySpeed(v)} options={SPEEDS} ariaLabel={t("回放倍速", "Replay speed")} />
      <span className="replay-time">{formatClock(position)}</span>
      <div
        className="replay-track"
        role="slider"
        tabIndex={0}
        aria-label={t("回放进度", "Replay position")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        onClick={seekFromPointer}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 60_000 : 10_000;
          if (e.key === "ArrowRight") void session.replaySeek(position + step);
          if (e.key === "ArrowLeft") void session.replaySeek(position - step);
        }}
        title={t("点击跳转进度；← / → 快退/快进 10 秒（按住 Shift 为 1 分钟）", "Click to jump. ← / → move 10 s (Shift: 1 min)")}
      >
        <div className="replay-fill" style={{ width: `${progress * 100}%` }} />
      </div>
      <span className="replay-time muted">
        {formatDuration(position - meta.startedAt)} / {formatDuration(duration)}
      </span>
      <span className="replay-meta" title={`${meta.symbol} · ${venues} · ${new Date(meta.startedAt).toLocaleString(locale)}`}>
        {seeking
          ? t("跳转定位中…", "Seeking…")
          : ended
            ? t("回放已结束", "End of recording")
            : `${meta.symbol} · ${meta.selectedVenues.length > 1 ? `${meta.selectedVenues.length} ${t("家交易所", "venues")}` : venues}`}
      </span>
      <button type="button" className="ui-button chip" onClick={() => session.exitReplay()} data-hint={t("退出回放并返回实时行情", "Back to the live feed")}>
        <Icon.Close /> {t("退出回放", "Exit")}
      </button>
    </section>
  );
}
