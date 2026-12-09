"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import { useUIStore } from "@/lib/store/uiStore";
import { useLocalHistoryStore } from "@/lib/store/localHistoryStore";
import { useLocale } from "@/hooks/useLocale";
import { Button, Segmented } from "@/components/ui/Primitives";
import { Icon } from "@/components/ui/Icons";
import {
  hydrateSerializedFootprintCandles,
  type HistoricalInterval,
  type SerializedFootprintCandleDTO,
} from "@/lib/engine/historicalKlines";
import type {
  DownloadJobState,
  LocalDatasetSummary,
  LocalStorageInventory,
  SupportedHistoryFeed,
} from "@/lib/server/localHistoryService";

interface DatasetsApiResponse extends LocalStorageInventory {
  jobs: DownloadJobState[];
  keeper: {
    running: boolean;
    lastRunAt: number | null;
    message: string;
    items: Record<string, string>;
  };
}

interface DesktopBridge {
  openPath?: (targetPath: string) => Promise<{ ok: boolean; error?: string }>;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function daysAgoIso(days: number): string {
  const d = new Date(Date.now() - days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

const KLINE_FEEDS: { value: SupportedHistoryFeed; label: string }[] = [
  { value: "binance-futures", label: "Binance Futures (永续)" },
  { value: "binance-spot", label: "Binance Spot (现货)" },
  { value: "bybit-linear", label: "Bybit Linear (永续)" },
  { value: "bybit-spot", label: "Bybit Spot (现货)" },
  { value: "okx-futures", label: "OKX Futures (永续)" },
  { value: "okx-spot", label: "OKX Spot (现货)" },
];

const TICK_FEEDS: { value: SupportedHistoryFeed; label: string }[] = [
  { value: "binance-futures", label: "Binance Futures (Vision 公开归档)" },
  { value: "binance-spot", label: "Binance Spot (Vision 公开归档)" },
  { value: "bybit-linear", label: "Bybit Linear (公开归档)" },
];

export default function LocalDataCenter() {
  const { t } = useLocale();
  const activeSymbol = useSessionStore((s) => s.symbol);
  const activeTimeframe = useSessionStore((s) => s.timeframe);
  const activeTickSize = useSessionStore((s) => s.tickSize);
  const setAppView = useUIStore((s) => s.setView);
  const setControlCenterTab = useUIStore((s) => s.setControlCenterTab);
  const openKlineTarget = useLocalHistoryStore((s) => s.openKlineTarget);
  const setLocalTickView = useLocalHistoryStore((s) => s.setLocalTickView);
  const bumpCacheVersion = useLocalHistoryStore((s) => s.bumpCacheVersion);

  const [inventory, setInventory] = useState<DatasetsApiResponse | null>(null);
  const [filterKind, setFilterKind] = useState<"all" | "klines" | "ticks">("all");
  const [selectedId, setSelectedId] = useState<string>("");
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [notice, setNotice] = useState<string>("");
  const [loadingTickDay, setLoadingTickDay] = useState<boolean>(false);

  // Right column: K-Line download form
  const [dlFeed, setDlFeed] = useState<SupportedHistoryFeed>("binance-futures");
  const [dlSymbol, setDlSymbol] = useState<string>(activeSymbol.replace(/^stock:/i, "").toUpperCase() || "BTCUSDT");
  const [dlRes, setDlRes] = useState<Array<"1m" | "5m" | "15m">>(["5m", "15m"]);
  const [dlDays, setDlDays] = useState<number>(30);
  const [dlFrom, setDlFrom] = useState<string>(daysAgoIso(30));
  const [dlTo, setDlTo] = useState<string>(daysAgoIso(0));

  // Right column: Tick (.vtk) download form
  const [tickFeed, setTickFeed] = useState<SupportedHistoryFeed>("binance-futures");
  const [tickSymbol, setTickSymbol] = useState<string>(activeSymbol.replace(/^stock:/i, "").toUpperCase() || "BTCUSDT");
  const [tickFrom, setTickFrom] = useState<string>(daysAgoIso(3));
  const [tickTo, setTickTo] = useState<string>(daysAgoIso(1));

  // Storage settings & KVP external dir mounting
  const [dataDirInput, setDataDirInput] = useState<string>("");
  const [extDirsInput, setExtDirsInput] = useState<string>("");
  const [keeperEnabled, setKeeperEnabled] = useState<boolean>(false);
  const [keeperAuto, setKeeperAuto] = useState<boolean>(true);
  const [keeperDays, setKeeperDays] = useState<number>(90);
  const [keeperInstruments, setKeeperInstruments] = useState<string[]>([]);
  const [savingSettings, setSavingSettings] = useState<boolean>(false);
  const [settingsLoaded, setSettingsLoaded] = useState<boolean>(false);

  const refresh = useCallback(async () => {
    try {
      const resp = await fetch("/api/storage/datasets", { cache: "no-store" });
      if (!resp.ok) return;
      const data = (await resp.json()) as DatasetsApiResponse;
      setInventory(data);
      if (!settingsLoaded) {
        setDataDirInput(data.storage.dataDir || "");
        setExtDirsInput(data.storage.externalKvpDirs.join("\n"));
        setKeeperEnabled(data.storage.klineKeeper.enabled);
        setKeeperAuto(data.storage.klineKeeper.autoTrackOpenCharts);
        setKeeperDays(data.storage.klineKeeper.daysBack);
        setKeeperInstruments(data.storage.klineKeeper.instruments);
        setSettingsLoaded(true);
      }
    } catch {
      // ignore transient errors
    }
  }, [settingsLoaded]);

  useEffect(() => {
    const id = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(id);
  }, [refresh]);

  // Poll while any download job or KlineKeeper sync is running
  const hasActiveWork = Boolean(
    inventory?.jobs.some((j) => j.status === "running") || inventory?.keeper.running
  );
  useEffect(() => {
    if (!hasActiveWork) return;
    const timer = setInterval(() => {
      void refresh();
    }, 1200);
    return () => clearInterval(timer);
  }, [hasActiveWork, refresh]);

  const filteredDatasets = useMemo(() => {
    if (!inventory) return [];
    if (filterKind === "all") return inventory.datasets;
    return inventory.datasets.filter((d) => d.kind === filterKind);
  }, [inventory, filterKind]);

  const selectedDataset: LocalDatasetSummary | null = useMemo(() => {
    if (!filteredDatasets.length) return null;
    return filteredDatasets.find((d) => d.id === selectedId) ?? filteredDatasets[0];
  }, [filteredDatasets, selectedId]);

  const handleSelectDataset = (ds: LocalDatasetSummary) => {
    setSelectedId(ds.id);
    setSelectedFiles([]);
  };

  const toggleFileSelection = (key: string) => {
    setSelectedFiles((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const openFolderInOs = async (folderPath: string) => {
    const bridge = (window as unknown as { orderflowDesktop?: DesktopBridge }).orderflowDesktop;
    if (bridge?.openPath) {
      const res = await bridge.openPath(folderPath);
      if (!res.ok) setNotice(res.error || t("无法打开目录", "Unable to open folder"));
      return;
    }
    try {
      await navigator.clipboard.writeText(folderPath);
      setNotice(t(`已复制本地数据路径: ${folderPath}`, `Copied path: ${folderPath}`));
    } catch {
      setNotice(folderPath);
    }
  };

  const startKlineDownload = async () => {
    setNotice("");
    try {
      const resp = await fetch("/api/storage/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "klines",
          feedId: dlFeed,
          symbol: dlSymbol.trim().toUpperCase(),
          resolutions: dlRes.length ? dlRes : ["5m"],
          fromDate: dlFrom,
          toDate: dlTo,
        }),
      });
      const json = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok) throw new Error(json.error || `HTTP ${resp.status}`);
      setNotice(t("已启动历史 K 线下载任务（已收盘月份自动走 Binance Vision 秒级压缩包）", "Historical K-line download started."));
      bumpCacheVersion();
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const startTickDownload = async () => {
    setNotice("");
    try {
      const resp = await fetch("/api/storage/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "ticks",
          feedId: tickFeed,
          symbol: tickSymbol.trim().toUpperCase(),
          fromDate: tickFrom,
          toDate: tickTo,
        }),
      });
      const json = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok) throw new Error(json.error || `HTTP ${resp.status}`);
      setNotice(t("已启动逐笔 Tick (.vtk) 下载任务（已有完整日期将自动跳过）", "Tick (.vtk) archive download started."));
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const cancelJob = async (jobId: string) => {
    await fetch(`/api/storage/download?id=${encodeURIComponent(jobId)}`, { method: "DELETE" });
    await refresh();
  };

  const deleteSelected = async () => {
    if (!selectedDataset || selectedDataset.external) return;
    const targets = selectedFiles.length ? selectedFiles : undefined;
    const label = targets ? `${targets.length} 个文件` : `整个 ${selectedDataset.symbol} 缓存`;
    if (!window.confirm(t(`确定删除本地 ${label}？此操作不可恢复。`, `Delete ${label}? This cannot be undone.`))) {
      return;
    }
    try {
      const resp = await fetch("/api/storage/datasets", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: selectedDataset.kind,
          feedId: selectedDataset.feedId,
          symbol: selectedDataset.symbol,
          fileNames: targets,
        }),
      });
      const json = (await resp.json()) as { deletedCount?: number; freedBytes?: number; error?: string };
      if (!resp.ok) throw new Error(json.error || `HTTP ${resp.status}`);
      setSelectedFiles([]);
      setNotice(t(`已删除 ${json.deletedCount ?? 0} 个文件，释放 ${formatBytes(json.freedBytes ?? 0)}`, `Deleted ${json.deletedCount ?? 0} files`));
      bumpCacheVersion();
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const openDatasetInKlines = (ds: LocalDatasetSummary) => {
    const firstMonth = ds.firstPeriod;
    const lastMonth = ds.lastPeriod;
    const fromMs = /^\d{4}-\d{2}$/.test(firstMonth) ? Date.parse(`${firstMonth}-01T00:00:00Z`) : undefined;
    let toMs: number | undefined;
    if (/^\d{4}-\d{2}$/.test(lastMonth)) {
      const [y, m] = lastMonth.split("-").map(Number);
      toMs = Math.min(Date.now(), Date.UTC(y, m, 1, 0, 0, 0));
    }
    const interval: HistoricalInterval = ds.resolutions.includes("5m")
      ? "5m"
      : ds.resolutions.includes("15m")
        ? "15m"
        : ds.resolutions.includes("1m")
          ? "1m"
          : "15m";
    openKlineTarget({
      feedId: ds.feedId,
      symbol: ds.symbol,
      interval,
      fromMs,
      toMs,
      cacheOnly: true,
    });
    setAppView("klines");
    setControlCenterTab(null);
  };

  const openTickDayInFootprint = async (ds: LocalDatasetSummary, dayStr: string) => {
    setLoadingTickDay(true);
    setNotice(t(`正在解码 ${ds.symbol} ${dayStr}.vtk 并构建真实逐笔足迹…`, `Decoding ${ds.symbol} ${dayStr}.vtk…`));
    try {
      const qs = new URLSearchParams({
        feedId: ds.feedId,
        symbol: ds.symbol,
        day: dayStr,
        timeframe: activeTimeframe,
        tickSize: String(activeTickSize > 0 ? activeTickSize : ""),
      });
      const resp = await fetch(`/api/history/ticks?${qs.toString()}`, { cache: "no-store" });
      const data = (await resp.json()) as {
        feedId: string;
        symbol: string;
        day: string;
        source: "local-vtk" | "external-kvp-vtk";
        tickSize: number;
        totalTrades: number;
        candles: SerializedFootprintCandleDTO[];
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setLocalTickView({
        feedId: data.feedId,
        symbol: data.symbol,
        day: data.day,
        timeframe: activeTimeframe,
        tickSize: data.tickSize,
        totalTrades: data.totalTrades,
        source: data.source,
        candles: hydrateSerializedFootprintCandles(data.candles),
      });
      setAppView("terminal");
      setControlCenterTab(null);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingTickDay(false);
    }
  };

  const saveStorageSettings = async (overrideExtDirs?: string[]) => {
    setSavingSettings(true);
    setNotice("");
    try {
      const externalKvpDirs =
        overrideExtDirs ??
        extDirsInput
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
      const resp = await fetch("/api/storage/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dataDir: dataDirInput.trim(),
          externalKvpDirs,
          klineKeeper: {
            enabled: keeperEnabled,
            autoTrackOpenCharts: keeperAuto,
            daysBack: keeperDays,
            instruments: keeperInstruments,
          },
        }),
      });
      const json = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok) throw new Error(json.error || `HTTP ${resp.status}`);
      setExtDirsInput(externalKvpDirs.join("\n"));
      setNotice(t("已保存本地存储与 KVP 共享目录设置", "Local storage & KVP mount settings saved"));
      bumpCacheVersion();
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const mountDetectedKvpDir = (dir: string) => {
    const existing = extDirsInput
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (existing.some((x) => x.toLowerCase() === dir.toLowerCase())) return;
    const next = [...existing, dir];
    setExtDirsInput(next.join("\n"));
    void saveStorageSettings(next);
  };

  const triggerKeeperNow = async () => {
    await saveStorageSettings();
    await fetch("/api/storage/keeper", { method: "POST" });
    setNotice(t("已启动后台 K 线自动增量同步（KVP KlineKeeper 模式）", "Background K-line sync started"));
    await refresh();
  };

  const toggleResolution = (r: "1m" | "5m" | "15m") => {
    setDlRes((prev) => (prev.includes(r) ? (prev.length > 1 ? prev.filter((x) => x !== r) : prev) : [...prev, r]));
  };

  const applyKlinePreset = (days: number) => {
    setDlDays(days);
    setDlFrom(daysAgoIso(days));
    setDlTo(daysAgoIso(0));
  };

  const applyTickPreset = (days: number) => {
    setTickFrom(daysAgoIso(days));
    setTickTo(daysAgoIso(1));
  };

  const maxFileBytes = useMemo(() => {
    if (!selectedDataset?.files.length) return 1;
    return Math.max(1, ...selectedDataset.files.map((f) => f.bytes));
  }, [selectedDataset]);

  const activeJobs = inventory?.jobs.slice(0, 4) ?? [];

  return (
    <div className="ld-root">
      {/* Top storage summary strip */}
      <div className="ld-summary-bar">
        <div className="ld-summary-meta">
          <span>
            <strong>{t("本地数据目录", "Data Root")}:</strong>{" "}
            <code>{inventory?.primaryRoot ?? "~/.order_flow_screener/data"}</code>
          </span>
          <span>
            {t("已存 K 线", "Klines")}: <strong>{formatBytes(inventory?.klineBytes ?? 0)}</strong>
          </span>
          <span>
            {t("已存逐笔", "Ticks")}: <strong>{formatBytes(inventory?.tickBytes ?? 0)}</strong>
          </span>
          {inventory?.freeBytes != null && (
            <span>
              {t("磁盘剩余", "Free")}: <strong>{formatBytes(inventory.freeBytes)}</strong>
            </span>
          )}
        </div>
        <div className="ld-summary-actions">
          <Button className="chip" onClick={() => void refresh()}>
            <Icon.Refresh /> {t("刷新", "Refresh")}
          </Button>
          {inventory?.primaryRoot && (
            <Button className="chip" onClick={() => void openFolderInOs(inventory.primaryRoot)}>
              <Icon.Folder /> {t("打开本地目录", "Open Folder")}
            </Button>
          )}
        </div>
      </div>

      {notice && <div className="cc-notice">{notice}</div>}

      {/* Active download jobs progress strip */}
      {activeJobs.length > 0 && (
        <div className="ld-jobs-strip">
          {activeJobs.map((job) => (
            <div key={job.id} className={`ld-job-row is-${job.status}`}>
              <div className="ld-job-head">
                <strong>
                  [{job.kind === "ticks" ? "VTK 逐笔" : "BIN K线"}] {job.symbol} · {job.feedId}
                </strong>
                <span>{job.message}</span>
                {job.status === "running" && (
                  <Button className="chip" onClick={() => void cancelJob(job.id)}>
                    {t("取消", "Cancel")}
                  </Button>
                )}
              </div>
              <div className="ld-progress-track">
                <div className="ld-progress-fill" style={{ width: `${Math.round(job.progress * 100)}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* KVP-style 3-column workspace */}
      <div className="ld-grid">
        {/* Column 1: Saved Datasets */}
        <section className="ld-card ld-col-list">
          <div className="ld-card-head">
            <h3>{t("本地已保存数据", "Saved Datasets")}</h3>
            <Segmented
              size="xs"
              value={filterKind}
              onChange={setFilterKind}
              ariaLabel={t("数据类型筛选", "Dataset type")}
              options={[
                { value: "all", label: t("全部", "All") },
                { value: "klines", label: "K线 .bin" },
                { value: "ticks", label: "逐笔 .vtk" },
              ]}
            />
          </div>
          <div className="ld-list-scroll">
            {filteredDatasets.map((ds) => {
              const active = selectedDataset?.id === ds.id;
              return (
                <button
                  key={ds.id}
                  type="button"
                  className={`ld-ds-item ${active ? "is-active" : ""}`}
                  onClick={() => handleSelectDataset(ds)}
                >
                  <div className="ld-ds-main">
                    <strong>
                      {ds.symbol}
                      <span className={`ld-tag ${ds.kind === "ticks" ? "is-vtk" : "is-bin"}`}>
                        {ds.kind === "ticks" ? "VTK" : "BIN"}
                      </span>
                      {ds.external && <span className="ld-tag is-kvp">KVP</span>}
                    </strong>
                    <small>
                      {ds.feedId} · {ds.fileCount} {ds.kind === "ticks" ? t("天", "days") : t("个分片", "files")}
                      {ds.resolutions.length ? ` (${ds.resolutions.join("/")})` : ""}
                    </small>
                  </div>
                  <div className="ld-ds-right">
                    <strong>{formatBytes(ds.totalBytes)}</strong>
                    <small>{ds.lastPeriod}</small>
                  </div>
                </button>
              );
            })}
            {filteredDatasets.length === 0 && (
              <div className="ld-empty">
                {t(
                  "尚未发现本地缓存文件。请在右侧下载历史 K 线 / 逐笔，或一键挂载您已有的 KVP 数据目录。",
                  "No local datasets found yet. Download K-lines/Ticks on the right or mount an existing KVP directory."
                )}
              </div>
            )}
          </div>
        </section>

        {/* Column 2: Files / Days / Months Breakdown */}
        <section className="ld-card ld-col-files">
          <div className="ld-card-head">
            <div>
              <h3>
                {selectedDataset
                  ? `${selectedDataset.symbol} · ${selectedDataset.feedId}`
                  : t("文件明细", "Files Breakdown")}
              </h3>
              {selectedDataset && (
                <small className="ld-sub">
                  {selectedDataset.firstPeriod} → {selectedDataset.lastPeriod} · {formatBytes(selectedDataset.totalBytes)}
                  {selectedDataset.external ? t(" · 只读挂载 (KVP 目录)", " · Read-only KVP mount") : ""}
                </small>
              )}
            </div>
            {selectedDataset && (
              <div className="ld-head-btns">
                {selectedDataset.kind === "klines" && (
                  <>
                    <Button className="chip is-primary" onClick={() => openDatasetInKlines(selectedDataset)}>
                      {t("打开历史 K 线", "Open K-Lines")}
                    </Button>
                    <a
                      className="ui-button chip"
                      href={`/api/storage/export?feedId=${encodeURIComponent(selectedDataset.feedId)}&symbol=${encodeURIComponent(selectedDataset.symbol)}&interval=${selectedDataset.resolutions[0] || "5m"}&cacheOnly=1`}
                      download
                    >
                      CSV
                    </a>
                  </>
                )}
                {!selectedDataset.external && (
                  <Button className="chip" onClick={() => void deleteSelected()}>
                    {selectedFiles.length
                      ? t(`删除选中 (${selectedFiles.length})`, `Delete (${selectedFiles.length})`)
                      : t("清空全部", "Delete All")}
                  </Button>
                )}
              </div>
            )}
          </div>

          <div className="ld-list-scroll">
            {selectedDataset?.files.map((f) => {
              const checked = selectedFiles.includes(f.key);
              const pct = Math.max(4, Math.round((f.bytes / maxFileBytes) * 100));
              return (
                <div key={f.key} className={`ld-file-row ${checked ? "is-selected" : ""}`}>
                  {!selectedDataset.external && (
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleFileSelection(f.key)}
                      aria-label={f.key}
                    />
                  )}
                  <span className="ld-file-name">
                    <strong>{f.period}</strong>
                    {f.resolution && <span className="ld-tag is-bin">{f.resolution}</span>}
                    {f.partial && <span className="ld-tag">{t("增量", "part")}</span>}
                  </span>
                  <div className="ld-file-bar-wrap" title={`≈ ${f.estimatedCount.toLocaleString()} ${selectedDataset.kind === "ticks" ? "ticks" : "bars"}`}>
                    <div className="ld-file-bar" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="ld-file-size">{formatBytes(f.bytes)}</span>
                  {selectedDataset.kind === "ticks" && (
                    <Button
                      className="chip"
                      disabled={loadingTickDay}
                      onClick={() => void openTickDayInFootprint(selectedDataset, f.period)}
                      title={t("用本地 .vtk 真实逐笔成交构建足迹图", "Load real .vtk tick footprint into main chart")}
                    >
                      {t("足迹复盘", "Footprint")}
                    </Button>
                  )}
                </div>
              );
            })}
            {!selectedDataset && (
              <div className="ld-empty">{t("请在左侧选择一个品种查看分片明细。", "Select a dataset on the left.")}</div>
            )}
          </div>
        </section>

        {/* Column 3: Download & KVP Keeper / Mount Cards */}
        <div className="ld-col-actions">
          {/* Card 1: Historical K-Lines Download */}
          <section className="ld-card">
            <h3>{t("下载历史 K 线到本地 (.bin)", "Download Historical K-Lines (.bin)")}</h3>
            <p className="ld-hint">
              {t(
                "采用 KVP 同款按月二进制 .bin 缓存：已收盘月份直连 Binance Vision 月包秒级落盘，当月自动增量补齐，切换 1m~1D 周期与离线复盘零等待。",
                "KVP-compatible monthly .bin cache: closed months download in seconds via Binance Vision zips, open month syncs incrementally."
              )}
            </p>
            <div className="ld-form-grid">
              <label>
                <span>{t("交易所源", "Feed")}</span>
                <select value={dlFeed} onChange={(e) => setDlFeed(e.target.value as SupportedHistoryFeed)}>
                  {KLINE_FEEDS.map((f) => (
                    <option key={f.value} value={f.value}>{f.label}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t("交易对", "Symbol")}</span>
                <input value={dlSymbol} onChange={(e) => setDlSymbol(e.target.value.toUpperCase())} placeholder="BTCUSDT" />
              </label>
            </div>
            <div className="ld-chip-row">
              {(["1m", "5m", "15m"] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`ui-button chip ${dlRes.includes(r) ? "is-active" : ""}`}
                  onClick={() => toggleResolution(r)}
                >
                  {r} {t("基础粒度", "base")}
                </button>
              ))}
            </div>
            <div className="ld-chip-row">
              {[7, 30, 90, 180, 365, 730].map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`ui-button chip ${dlDays === d ? "is-active" : ""}`}
                  onClick={() => applyKlinePreset(d)}
                >
                  {d >= 365 ? `${d / 365}${t("年", "Y")}` : `${d}${t("天", "D")}`}
                </button>
              ))}
            </div>
            <div className="ld-form-grid">
              <label>
                <span>{t("开始 (UTC)", "From")}</span>
                <input type="date" value={dlFrom} onChange={(e) => { setDlDays(0); setDlFrom(e.target.value); }} />
              </label>
              <label>
                <span>{t("结束 (UTC)", "To")}</span>
                <input type="date" value={dlTo} onChange={(e) => { setDlDays(0); setDlTo(e.target.value); }} />
              </label>
            </div>
            <Button className="chip is-primary ld-full-btn" onClick={() => void startKlineDownload()}>
              <Icon.Download /> {t("开始下载 K 线到本地", "Download K-Lines Locally")}
            </Button>
          </section>

          {/* Card 2: Daily Tick Archive Download (.vtk) */}
          <section className="ld-card">
            <h3>{t("下载逐笔 Tick 归档 (.vtk)", "Download Daily Tick Archives (.vtk)")}</h3>
            <p className="ld-hint">
              {t(
                "免 API Key 下载 Binance Vision / Bybit 公开逐笔 aggTrades，压缩为 KVP VTK1 格式（≈6 字节/笔），可直接加载进足迹图做真实逐笔复盘。",
                "Key-free Binance Vision & Bybit daily aggTrades compressed into KVP VTK1 binary format for real tick-level footprint replay."
              )}
            </p>
            <div className="ld-form-grid">
              <label>
                <span>{t("归档源", "Archive")}</span>
                <select value={tickFeed} onChange={(e) => setTickFeed(e.target.value as SupportedHistoryFeed)}>
                  {TICK_FEEDS.map((f) => (
                    <option key={f.value} value={f.value}>{f.label}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t("交易对", "Symbol")}</span>
                <input value={tickSymbol} onChange={(e) => setTickSymbol(e.target.value.toUpperCase())} placeholder="BTCUSDT" />
              </label>
            </div>
            <div className="ld-chip-row">
              {[1, 3, 7, 30].map((d) => (
                <button key={d} type="button" className="ui-button chip" onClick={() => applyTickPreset(d)}>
                  {d === 1 ? t("昨天", "Yesterday") : `${d}${t("天", "D")}`}
                </button>
              ))}
            </div>
            <div className="ld-form-grid">
              <label>
                <span>{t("开始 (UTC)", "From")}</span>
                <input type="date" value={tickFrom} onChange={(e) => setTickFrom(e.target.value)} />
              </label>
              <label>
                <span>{t("结束 (UTC)", "To")}</span>
                <input type="date" value={tickTo} onChange={(e) => setTickTo(e.target.value)} />
              </label>
            </div>
            <Button className="chip is-primary ld-full-btn" onClick={() => void startTickDownload()}>
              <Icon.Download /> {t("下载逐笔 .vtk 到本地", "Download .vtk Ticks")}
            </Button>
          </section>

          {/* Card 3: KVP Auto Kline Keeper */}
          <section className="ld-card">
            <h3>{t("自动 K 线同步 (KVP KlineKeeper)", "Auto K-Line Sync (KlineKeeper)")}</h3>
            <div className="ld-toggle-row">
              <label className="ld-check">
                <input type="checkbox" checked={keeperEnabled} onChange={(e) => setKeeperEnabled(e.target.checked)} />
                <span>{t("开启自动关注品种增量同步", "Enable auto sync")}</span>
              </label>
              <label className="ld-check">
                <input type="checkbox" checked={keeperAuto} onChange={(e) => setKeeperAuto(e.target.checked)} />
                <span>{t("自动收录打开的图表", "Auto-track opened symbols")}</span>
              </label>
            </div>
            <div className="ld-form-grid">
              <label>
                <span>{t("保留回溯天数", "Lookback Days")}</span>
                <input
                  type="number"
                  min={7}
                  max={1825}
                  value={keeperDays}
                  onChange={(e) => setKeeperDays(Number(e.target.value) || 90)}
                />
              </label>
              <div className="ld-keeper-add">
                <Button
                  className="chip"
                  onClick={() => {
                    const key = `${dlFeed}|${dlSymbol.trim().toUpperCase()}`;
                    if (!keeperInstruments.includes(key)) setKeeperInstruments([...keeperInstruments, key]);
                  }}
                >
                  + {t("加入当前品种", "Track Symbol")}
                </Button>
              </div>
            </div>
            <div className="ld-chip-row">
              {keeperInstruments.map((k) => (
                <span key={k} className="ld-pill">
                  {k.replace("|", " · ")}
                  <button
                    type="button"
                    aria-label="Remove"
                    onClick={() => setKeeperInstruments(keeperInstruments.filter((x) => x !== k))}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            {inventory?.keeper.message && <small className="ld-sub">{inventory.keeper.message}</small>}
            <Button
              className="chip ld-full-btn"
              disabled={inventory?.keeper.running}
              onClick={() => void triggerKeeperNow()}
            >
              <Icon.Refresh /> {inventory?.keeper.running ? t("同步中…", "Syncing…") : t("立即增量同步全部关注品种", "Sync Tracked Now")}
            </Button>
          </section>

          {/* Card 4: Storage Path & Existing KVP Folder Mount */}
          <section className="ld-card">
            <h3>{t("本地存储路径 & KVP 数据共享挂载", "Storage Path & KVP Mount")}</h3>
            <p className="ld-hint">
              {t(
                "兼容您的 KVP (Trading Hub) 二进制格式：可直接挂载已有的 KVP 数据目录（只读共享，无需重复下载）。",
                "Bit-compatible with KVP (Trading Hub): mount existing KVP folders read-only without re-downloading."
              )}
            </p>
            {inventory && inventory.detectedKvpDirs.length > 0 && (
              <div className="ld-detected-box">
                <small>{t("检测到本机已有 KVP 数据目录：", "Detected local KVP data folders:")}</small>
                <div className="ld-chip-row">
                  {inventory.detectedKvpDirs.map((dir) => {
                    const mounted = inventory.externalKvpDirs.some((x) => x.toLowerCase() === dir.toLowerCase());
                    return (
                      <Button
                        key={dir}
                        className={`chip ${mounted ? "is-active" : ""}`}
                        onClick={() => mountDetectedKvpDir(dir)}
                        disabled={mounted || savingSettings}
                      >
                        {mounted ? `✓ ${dir}` : `+ ${t("一键挂载", "Mount")} ${dir}`}
                      </Button>
                    );
                  })}
                </div>
              </div>
            )}
            <label className="ld-block-field">
              <span>{t("主存储目录（留空则使用默认 ~/.order_flow_screener/data）", "Primary Data Dir (blank = default)")}</span>
              <input
                value={dataDirInput}
                onChange={(e) => setDataDirInput(e.target.value)}
                placeholder="D:\OrderFlowData"
              />
            </label>
            <label className="ld-block-field">
              <span>{t("外部 KVP 只读目录（每行一个路径，如 D:\\Trading Hub）", "External KVP Read-Only Dirs (one per line)")}</span>
              <textarea
                rows={2}
                value={extDirsInput}
                onChange={(e) => setExtDirsInput(e.target.value)}
                placeholder={"D:\\Trading Hub\nH:\\"}
              />
            </label>
            <Button
              className="chip is-primary ld-full-btn"
              disabled={savingSettings}
              onClick={() => void saveStorageSettings()}
            >
              {savingSettings ? t("保存中…", "Saving…") : t("保存存储与挂载设置", "Save Storage Settings")}
            </Button>
          </section>
        </div>
      </div>
    </div>
  );
}
