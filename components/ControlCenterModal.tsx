"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useUIStore } from "@/lib/store/uiStore";
import { useRuntimeConfigStore } from "@/lib/store/runtimeConfigStore";
import { Icon } from "@/components/ui/Icons";
import { Button, Segmented } from "@/components/ui/Primitives";
import { useLocale } from "@/hooks/useLocale";
import LocalDataCenter from "@/components/LocalDataCenter";
import type { DataSourceGateway, DataSourceProbeResult } from "@/lib/server/dataSourceService";
import type { UpdateCheckResult } from "@/lib/server/updaterService";

interface DataSourcesStatusResponse {
  siteUrl: string;
  proxyUrl: string;
  hasFinnhubKey: boolean;
  finnhubKeyMask: string;
  gateways: Array<DataSourceGateway & { configured: boolean }>;
}

interface DesktopBridge {
  installUpdate?: (downloadUrl: string) => Promise<{ ok: boolean; message: string }>;
  openExternal?: (url: string) => Promise<void>;
}

export default function ControlCenterModal() {
  const { t } = useLocale();
  const tab = useUIStore((s) => s.controlCenterTab);
  const setTab = useUIStore((s) => s.setControlCenterTab);
  const setFinnhubKeyRuntime = useRuntimeConfigStore((s) => s.setFinnhubApiKey);

  const [dsStatus, setDsStatus] = useState<DataSourcesStatusResponse | null>(null);
  const [finnhubInput, setFinnhubInput] = useState("");
  const [proxyInput, setProxyInput] = useState("");
  const [dsNotice, setDsNotice] = useState("");
  const [probing, setProbing] = useState(false);
  const [probeMap, setProbeMap] = useState<Record<string, DataSourceProbeResult>>({});
  const [probeSummary, setProbeSummary] = useState("");

  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateNotice, setUpdateNotice] = useState("");

  const loadDataSources = useCallback(async () => {
    try {
      const resp = await fetch("/api/datasources", { cache: "no-store" });
      if (!resp.ok) return;
      const data = (await resp.json()) as DataSourcesStatusResponse;
      setDsStatus(data);
      setProxyInput(data.proxyUrl || "");
    } catch {
      // Ignore transient errors.
    }
  }, []);

  const checkUpdates = useCallback(async () => {
    setCheckingUpdate(true);
    setUpdateNotice("");
    try {
      const resp = await fetch("/api/updater/check", { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as UpdateCheckResult;
      setUpdateInfo(data);
    } catch (err) {
      setUpdateNotice(t(`检查更新失败: ${err instanceof Error ? err.message : String(err)}`, "Update check failed"));
    } finally {
      setCheckingUpdate(false);
    }
  }, [t]);

  useEffect(() => {
    if (!tab) return;
    const id = setTimeout(() => {
      if (tab === "datasources") void loadDataSources();
      if (tab === "updater" && !updateInfo) void checkUpdates();
    }, 0);
    return () => clearTimeout(id);
  }, [tab, loadDataSources, checkUpdates, updateInfo]);

  if (!tab) return null;

  const saveDataSources = async () => {
    setDsNotice(t("正在保存配置…", "Saving…"));
    try {
      const resp = await fetch("/api/datasources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          finnhubApiKey: finnhubInput.trim() || undefined,
          proxyUrl: proxyInput.trim(),
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as DataSourcesStatusResponse;
      setDsStatus(data);
      if (finnhubInput.trim()) {
        setFinnhubKeyRuntime(finnhubInput.trim());
        setFinnhubInput("");
      }
      setDsNotice(t("已保存配置并立即热生效（无需重启终端）", "Saved and applied immediately"));
    } catch (err) {
      setDsNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const probeAll = async () => {
    setProbing(true);
    setProbeSummary(t("正在使用 Promise.allSettled 并发探测全部 12 家网关…", "Concurrently probing all 12 gateways…"));
    try {
      const resp = await fetch("/api/datasources/probe", { method: "POST" });
      const data = (await resp.json()) as {
        totalMs: number;
        onlineCount: number;
        totalCount: number;
        results: DataSourceProbeResult[];
      };
      const next: Record<string, DataSourceProbeResult> = {};
      for (const r of data.results) next[r.id] = r;
      setProbeMap(next);
      setProbeSummary(
        t(
          `并发探测完成（总耗时 ${(data.totalMs / 1000).toFixed(2)}s）：${data.onlineCount}/${data.totalCount} 家网关直接在线`,
          `Completed in ${(data.totalMs / 1000).toFixed(2)}s: ${data.onlineCount}/${data.totalCount} gateways online`
        )
      );
    } catch (err) {
      setProbeSummary(err instanceof Error ? err.message : String(err));
    } finally {
      setProbing(false);
    }
  };

  const triggerSilentUpgrade = async () => {
    if (!updateInfo?.downloadUrl) return;
    const bridge = (window as unknown as { orderflowDesktop?: DesktopBridge }).orderflowDesktop;
    if (!bridge?.installUpdate) {
      window.open(updateInfo.releaseUrl, "_blank", "noopener,noreferrer");
      return;
    }
    setInstallingUpdate(true);
    setUpdateNotice(t("正在下载最新 Windows 安装包并准备静默覆盖升级…", "Downloading installer for silent upgrade…"));
    try {
      const res = await bridge.installUpdate(updateInfo.downloadUrl);
      setUpdateNotice(res.message);
    } catch (err) {
      setUpdateNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setInstallingUpdate(false);
    }
  };

  return (
    <div
      className="cc-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setTab(null);
      }}
    >
      <section
        className={`cc-modal ${tab === "localdata" ? "is-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={t("系统控制中心", "Control Center")}
      >
        <header className="cc-head">
          <div className="cc-head-left">
            <Icon.Server />
            <strong>{t("终端控制中心 · v2.8 统一架构", "Terminal Control Center · v2.8")}</strong>
          </div>
          <Segmented
            size="xs"
            value={tab}
            onChange={setTab}
            ariaLabel={t("控制中心模块", "Control center section")}
            options={[
              { value: "localdata", label: t("本地数据与 KVP 存储", "Local Data & KVP") },
              { value: "datasources", label: t("12 大数据源网关", "12 Data Sources") },
              { value: "updater", label: t("自动更新与上游同步", "Updates & Sync") },
            ]}
          />
          <Button className="chip icon-only" onClick={() => setTab(null)} aria-label={t("关闭", "Close")}>
            <Icon.Close />
          </Button>
        </header>

        {tab === "localdata" ? (
          <div className="cc-body cc-body-localdata">
            <LocalDataCenter />
          </div>
        ) : tab === "datasources" ? (
          <div className="cc-body">
            <div className="cc-toolbar">
              <div className="cc-field">
                <label>
                  Finnhub {t("外汇 API Key", "Forex API Key")}
                  {dsStatus?.hasFinnhubKey && (
                    <span className="ai-key-badge">
                      {t("已配置", "Configured")}: {dsStatus.finnhubKeyMask}
                    </span>
                  )}
                </label>
                <input
                  type="password"
                  value={finnhubInput}
                  onChange={(e) => setFinnhubInput(e.target.value)}
                  placeholder={t("填写 NEXT_PUBLIC_FINNHUB_API_KEY（保存后立即热生效）", "Enter Finnhub API key (applies immediately)")}
                />
              </div>
              <div className="cc-field">
                <label>{t("HTTP / HTTPS 代理地址（可选）", "HTTP / HTTPS Proxy (optional)")}</label>
                <input
                  value={proxyInput}
                  onChange={(e) => setProxyInput(e.target.value)}
                  placeholder="http://127.0.0.1:7890"
                />
              </div>
              <div className="cc-toolbar-btns">
                <Button className="chip is-primary" onClick={() => void saveDataSources()}>
                  {t("保存并热生效", "Save")}
                </Button>
                <Button className="chip" disabled={probing} onClick={() => void probeAll()}>
                  <Icon.Refresh /> {probing ? t("并发探测中…", "Probing…") : t("并发探测 12 家网关", "Probe All 12")}
                </Button>
              </div>
            </div>

            {(dsNotice || probeSummary) && (
              <div className="cc-notice">{probeSummary || dsNotice}</div>
            )}

            <div className="cc-table-wrap">
              <table className="cc-table">
                <thead>
                  <tr>
                    <th>{t("数据源网关", "Gateway")}</th>
                    <th>{t("覆盖市场", "Markets")}</th>
                    <th>{t("订单簿深度规格", "Depth Reach")}</th>
                    <th>{t("核心微观结构能力", "Capabilities")}</th>
                    <th>{t("实时连通状态", "Status / Latency")}</th>
                  </tr>
                </thead>
                <tbody>
                  {dsStatus?.gateways.map((g) => {
                    const pr = probeMap[g.id];
                    return (
                      <tr key={g.id}>
                        <td>
                          <strong>{g.name}</strong>
                          <small className="cc-endpoint">{g.wsEndpoint}</small>
                        </td>
                        <td>{g.markets.join(" / ")}</td>
                        <td>{g.depthSpec}</td>
                        <td>{g.capabilities.slice(0, 3).join(" · ")}</td>
                        <td>
                          {pr ? (
                            <span className={pr.ok ? "tone-buy" : "tone-warn"}>{pr.message}</span>
                          ) : g.configured ? (
                            <span className="tone-buy">{g.requiresKey ? t("已配置 Key", "Key Ready") : t("免 Key 直连", "Key-Free")}</span>
                          ) : (
                            <span className="tone-muted">{t("待配置 Finnhub Key", "Key Required")}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="cc-body">
            <div className="cc-update-card">
              <div className="cc-update-grid">
                <div>
                  <span>{t("当前客户端版本", "Current Version")}</span>
                  <strong>{updateInfo?.currentVersion ?? "v2.8.0"}</strong>
                </div>
                <div>
                  <span>{t("中文桌面发布版 (Fork)", "Latest Fork Release")}</span>
                  <strong className={updateInfo?.hasUpdate ? "tone-buy" : ""}>{updateInfo?.latestForkTag ?? "—"}</strong>
                </div>
                <div>
                  <span>{t("上游引擎基准 (Upstream)", "Upstream Baseline")}</span>
                  <strong>{updateInfo?.latestUpstreamTag ?? "—"}</strong>
                </div>
              </div>

              <p className="cc-update-status">{updateInfo?.statusMessage ?? t("点击下方按钮对比 GitHub Releases 最新版本。", "Click below to check GitHub Releases.")}</p>

              <div className="cc-update-actions">
                <Button className="chip is-primary" disabled={checkingUpdate} onClick={() => void checkUpdates()}>
                  <Icon.Refresh /> {checkingUpdate ? t("检查中…", "Checking…") : t("立即检查更新", "Check for Updates")}
                </Button>
                {updateInfo?.hasUpdate && (
                  <Button className="chip" disabled={installingUpdate} onClick={() => void triggerSilentUpgrade()}>
                    <Icon.Rocket />{" "}
                    {updateInfo.desktopCapable
                      ? t("一键下载并静默覆盖升级 (/VERYSILENT)", "Download & Silent Upgrade")
                      : t("前往 GitHub Releases 下载安装包", "Open Releases Page")}
                  </Button>
                )}
                {updateInfo?.releaseUrl && (
                  <a className="ui-button chip" href={updateInfo.releaseUrl} target="_blank" rel="noopener noreferrer">
                    {t("查看发布说明", "Release Notes")}
                  </a>
                )}
              </div>

              {updateNotice && <div className="cc-notice">{updateNotice}</div>}

              {updateInfo?.releaseNotes && (
                <pre className="cc-release-notes">{updateInfo.releaseNotes}</pre>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
