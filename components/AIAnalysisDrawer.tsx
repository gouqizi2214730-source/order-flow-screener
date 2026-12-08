"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useMarketSession, useSessionStore } from "@/lib/session/SessionContext";
import { useUIStore } from "@/lib/store/uiStore";
import { buildMicrostructureSnapshot, type MicrostructureSnapshot } from "@/lib/engine/snapshotBuilder";
import { downloadText } from "@/lib/export/download";
import { Icon } from "@/components/ui/Icons";
import { Button } from "@/components/ui/Primitives";
import { useLocale } from "@/hooks/useLocale";
import type { SanitizedLLMProvider } from "@/lib/server/configStore";

interface ProvidersPayload {
  activeProviderId: string;
  activeModel: string;
  temperature: number;
  providers: SanitizedLLMProvider[];
}

const QUICK_PROMPTS_ZH = [
  "综合评估当前足迹图、VWAP、价值区与 CVD 资金流，给出多空攻防关键价位。",
  "重点排查当前盘口是否存在限价吸收 (ABS)、冰山单或 CVD 背离陷阱。",
  "结合全网持仓量 (OI) 四象限、资金费率与爆仓分布，分析衍生品杠杆风险。",
];

const QUICK_PROMPTS_EN = [
  "Analyze current footprint, VWAP, value area and CVD flow with key support/resistance levels.",
  "Check for passive absorption, iceberg orders or CVD divergence traps.",
  "Evaluate derivatives positioning regime, funding rate and liquidation risk.",
];

export default function AIAnalysisDrawer() {
  const { locale, t } = useLocale();
  const open = useUIStore((s) => s.aiDrawerOpen);
  const setOpen = useUIStore((s) => s.setAiDrawerOpen);
  const indicators = useUIStore((s) => s.indicators);
  const session = useMarketSession();
  const symbol = useSessionStore((s) => s.symbol);
  const timeframe = useSessionStore((s) => s.timeframe);

  const [configOpen, setConfigOpen] = useState(false);
  const [providersData, setProvidersData] = useState<ProvidersPayload | null>(null);
  const [selectedPid, setSelectedPid] = useState("ollama");
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:11434/v1");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [modelInput, setModelInput] = useState("qwen2.5:14b");
  const [statusMsg, setStatusMsg] = useState("");

  const [question, setQuestion] = useState("");
  const [output, setOutput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [modeBadge, setModeBadge] = useState<string>("");
  const [snapshot, setSnapshot] = useState<MicrostructureSnapshot | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadProviders = useCallback(async () => {
    try {
      const resp = await fetch("/api/llm/providers", { cache: "no-store" });
      if (!resp.ok) return;
      const data = (await resp.json()) as ProvidersPayload;
      setProvidersData(data);
      const active = data.providers.find((p) => p.id === data.activeProviderId) ?? data.providers[0];
      if (active) {
        setSelectedPid(active.id);
        setBaseUrl(active.baseUrl);
        setModelInput(data.activeModel || active.defaultModel);
        setApiKeyInput("");
      }
    } catch {
      // Ignore transient load error.
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const id = setTimeout(() => {
      void loadProviders();
      const snap = buildMicrostructureSnapshot(
        session.store.getState(),
        indicators.imbalanceRatio,
        indicators.stackedLevels
      );
      setSnapshot(snap);
    }, 0);
    return () => clearTimeout(id);
  }, [open, loadProviders, session, indicators.imbalanceRatio, indicators.stackedLevels]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  const activeProvider = providersData?.providers.find((p) => p.id === selectedPid);

  const onProviderChange = (pid: string) => {
    setSelectedPid(pid);
    const p = providersData?.providers.find((item) => item.id === pid);
    if (p) {
      setBaseUrl(p.baseUrl);
      setModelInput(p.defaultModel);
      setApiKeyInput("");
      setStatusMsg("");
    }
  };

  const onSaveProvider = async () => {
    setStatusMsg(t("正在保存配置…", "Saving…"));
    try {
      const resp = await fetch("/api/llm/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerId: selectedPid,
          baseUrl,
          apiKey: apiKeyInput.trim() || undefined,
          defaultModel: modelInput.trim(),
          setActive: true,
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as ProvidersPayload;
      setProvidersData(data);
      setApiKeyInput("");
      setStatusMsg(t(`已保存并激活 ${data.activeProviderId} / ${data.activeModel}`, `Saved ${data.activeProviderId} / ${data.activeModel}`));
    } catch (err) {
      setStatusMsg(t(`保存失败: ${err instanceof Error ? err.message : String(err)}`, `Save failed`));
    }
  };

  const onDiscover = async () => {
    await onSaveProvider();
    setStatusMsg(t("正在探测模型端点…", "Probing models…"));
    try {
      const resp = await fetch("/api/llm/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: selectedPid }),
      });
      const res = (await resp.json()) as { ok: boolean; models?: string[]; message?: string };
      setStatusMsg(res.message || (res.ok ? t("连接成功", "Connected") : t("连接失败", "Failed")));
      if (res.ok) await loadProviders();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const runAnalysis = async (customPrompt?: string) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const liveSnap = buildMicrostructureSnapshot(
      session.store.getState(),
      indicators.imbalanceRatio,
      indicators.stackedLevels
    );
    setSnapshot(liveSnap);
    setOutput("");
    setModeBadge("");
    setStreaming(true);

    try {
      const resp = await fetch("/api/llm/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          snapshot: liveSnap,
          question: (customPrompt ?? question).trim(),
          providerId: selectedPid,
          model: modelInput.trim() || undefined,
        }),
        signal: controller.signal,
      });
      if (!resp.ok || !resp.body) {
        setOutput(t(`请求失败 (HTTP ${resp.status})`, `Request failed (HTTP ${resp.status})`));
        return;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith("data:")) continue;
          try {
            const evt = JSON.parse(line.slice(5).trim()) as {
              type?: string;
              mode?: string;
              provider?: string;
              model?: string;
              content?: string;
            };
            if (evt.type === "meta") {
              setModeBadge(
                evt.mode === "llm"
                  ? `${evt.provider}/${evt.model}`
                  : t("内置规则引擎兜底（基于实时数据）", "Deterministic real-data fallback")
              );
            } else if (evt.type === "delta" && evt.content) {
              setOutput((prev) => prev + evt.content);
            }
          } catch {
            // Ignore malformed SSE lines.
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== "AbortError") {
        setOutput((prev) => `${prev}\n\n[Error] ${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      setStreaming(false);
    }
  };

  const exportMarkdown = () => {
    if (!output.trim()) return;
    downloadText(output, `orderflow-ai-${symbol}-${timeframe}-${Date.now()}.md`, "text/markdown;charset=utf-8");
  };

  const exportHtml = () => {
    if (!output.trim()) return;
    const escaped = output.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${symbol} AI 订单流微观结构研判报告</title><style>body{background:#050506;color:#f5f5f7;font-family:"Microsoft YaHei",system-ui,sans-serif;padding:32px;line-height:1.7;max-width:920px;margin:0 auto}pre{background:#0c0c0e;border:1px solid #252528;border-radius:10px;padding:20px;white-space:pre-wrap;font-family:inherit}</style></head><body><h2>${symbol} (${timeframe}) 订单流微观结构研判报告</h2><pre>${escaped}</pre></body></html>`;
    downloadText(html, `orderflow-ai-${symbol}-${timeframe}-${Date.now()}.html`, "text/html;charset=utf-8");
  };

  const quickPrompts = locale === "zh-CN" ? QUICK_PROMPTS_ZH : QUICK_PROMPTS_EN;
  const localGatewayUrl = typeof window !== "undefined" ? `${window.location.origin}/api/v1/chat/completions` : "/api/v1/chat/completions";

  return (
    <aside className="ai-drawer" role="dialog" aria-label={t("AI 订单流微观结构诊断", "AI Order Flow Analysis")}>
      <div className="ai-drawer-head">
        <div className="ai-drawer-title">
          <Icon.Sparkles />
          <div>
            <strong>{t("AI 订单流盘口研判", "AI Microstructure Analyst")}</strong>
            <small>
              {providersData ? `${providersData.activeProviderId} / ${providersData.activeModel}` : "Ollama / DeepSeek / OpenAI"}
            </small>
          </div>
        </div>
        <div className="ai-drawer-head-actions">
          <Button className={`chip ${configOpen ? "is-active" : ""}`} onClick={() => setConfigOpen((v) => !v)}>
            <Icon.Sliders /> {t("模型配置", "Models")}
          </Button>
          <Button className="chip icon-only" onClick={() => setOpen(false)} aria-label={t("关闭", "Close")}>
            <Icon.Close />
          </Button>
        </div>
      </div>

      {configOpen && (
        <div className="ai-config-card">
          <div className="ai-field">
            <label>{t("大模型服务商（本地免 Key / 主流云端）", "LLM Provider (Local Key-Free / Cloud)")}</label>
            <select value={selectedPid} onChange={(e) => onProviderChange(e.target.value)}>
              {providersData?.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.hasApiKey ? "✓" : p.requiresKey ? "" : "· 免Key"}
                </option>
              ))}
            </select>
          </div>
          <div className="ai-field">
            <label>{t("OpenAI 兼容接口地址 (Base URL)", "Base URL")}</label>
            <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="http://127.0.0.1:11434/v1" />
          </div>
          <div className="ai-field">
            <label>
              API Key{" "}
              {activeProvider?.hasApiKey && (
                <span className="ai-key-badge">
                  {t("已保存", "Saved")}: {activeProvider.apiKeyMask}
                </span>
              )}
            </label>
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={
                activeProvider?.requiresKey
                  ? t("输入新 API Key（留空保留已存密钥）", "Enter new API key (leave blank to keep)")
                  : t("本地模型免填 API Key", "Not required for local models")
              }
            />
          </div>
          <div className="ai-field">
            <label>{t("模型 ID", "Model ID")}</label>
            <input
              list="ai-model-suggestions"
              value={modelInput}
              onChange={(e) => setModelInput(e.target.value)}
              placeholder="qwen2.5:14b / deepseek-chat"
            />
            <datalist id="ai-model-suggestions">
              {activeProvider?.models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </div>
          <div className="ai-config-actions">
            <Button className="chip" onClick={() => void onDiscover()}>
              <Icon.Refresh /> {t("探测模型/测速", "Discover / Test")}
            </Button>
            <Button className="chip is-primary" onClick={() => void onSaveProvider()}>
              {t("保存并激活", "Save & Activate")}
            </Button>
          </div>
          {statusMsg && <div className="ai-status-line">{statusMsg}</div>}
          <div className="ai-gateway-hint">
            {t("本地 OpenAI 兼容网关", "Local OpenAI-compatible gateway")}: <code>{localGatewayUrl}</code>
          </div>
        </div>
      )}

      <div className="ai-snapshot-strip">
        <div>
          <span>{t("当前标的", "Symbol")}</span>
          <b>{snapshot?.displaySymbol ?? symbol} · {timeframe}</b>
        </div>
        <div>
          <span>{t("最新价 / VWAP", "Last / VWAP")}</span>
          <b>{snapshot?.lastPrice ?? "—"} / {snapshot?.sessionVwap?.toFixed(2) ?? "—"}</b>
        </div>
        <div>
          <span>OBI / Delta</span>
          <b>
            {snapshot?.obi !== null && snapshot?.obi !== undefined ? snapshot.obi.toFixed(2) : "—"} /{" "}
            {snapshot?.sessionDelta !== null && snapshot?.sessionDelta !== undefined ? snapshot.sessionDelta.toFixed(1) : "—"}
          </b>
        </div>
      </div>

      <div className="ai-quick-prompts">
        {quickPrompts.map((p) => (
          <button
            key={p}
            type="button"
            className="ai-prompt-chip"
            disabled={streaming}
            onClick={() => {
              setQuestion(p);
              void runAnalysis(p);
            }}
          >
            {p}
          </button>
        ))}
      </div>

      <div className="ai-input-row">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !streaming) void runAnalysis();
          }}
          placeholder={t("输入自定义分析问题，例如：短线支撑位与爆仓磁吸在哪？", "Ask about key levels, absorption, OI or divergence…")}
        />
        {streaming ? (
          <Button className="chip" onClick={() => abortRef.current?.abort()}>
            {t("停止", "Stop")}
          </Button>
        ) : (
          <Button className="chip is-primary" onClick={() => void runAnalysis()}>
            <Icon.Send /> {t("诊断", "Analyze")}
          </Button>
        )}
      </div>

      <div className="ai-output-wrap">
        {modeBadge && (
          <div className="ai-output-meta">
            <span>{modeBadge}</span>
            <div className="ai-export-btns">
              <button type="button" className="ui-button chip" disabled={!output} onClick={exportMarkdown}>
                Markdown
              </button>
              <button type="button" className="ui-button chip" disabled={!output} onClick={exportHtml}>
                HTML
              </button>
            </div>
          </div>
        )}
        <div className="ai-output-body">
          {output ? (
            <pre>{output}</pre>
          ) : (
            <div className="ai-empty">
              {t(
                "点击「诊断」或上方快捷指令，系统将抽取当前真实实时足迹图、VWAP、POC/VA、CVD、OBI、持仓四象限与微观结构事件送入模型进行流式研判；若未启动 Ollama 或未填云端 Key，将自动切换至真实数据确定性量化诊断引擎。",
                "Click Analyze to stream a real-time microstructure diagnosis from live footprint, VWAP, CVD, OBI, OI and liquidation data."
              )}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
