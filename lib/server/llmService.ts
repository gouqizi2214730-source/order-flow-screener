// ============================================================
// SERVER-SIDE LLM SERVICE
// Supports local key-free endpoints (Ollama / LM Studio / vLLM),
// cloud OpenAI-compatible providers, SSE streaming, and a real-data
// deterministic microstructure fallback engine when offline.
// ============================================================

import {
  loadConfig,
  saveConfig,
  sanitizeProvider,
  type LLMProviderConfig,
  type SanitizedLLMProvider,
} from "./configStore";
import type { MicrostructureSnapshot } from "@/lib/engine/snapshotBuilder";
import { formatSnapshotForPrompt } from "@/lib/engine/snapshotBuilder";

export const SYSTEM_PROMPT_ZH = [
  "你是一位资深加密货币、美股永续与外汇高频订单流 (Order Flow) 及市场微观结构量化分析师。",
  "请严格基于用户提供的实时盘口快照数据（足迹图失衡/堆叠失衡、Session VWAP ±σ、70% 价值区 POC/VAH/VAL、",
  "累计成交量差 CVD 与现货/永续背离、订单簿失衡度 OBI、成交量 Z-Score、年化已实现波动率 RV/ATR/Parkinson、",
  "跨交易所 Lead/Lag 领先滞后、持仓量 OI 四象限状态机、8h 资金费率、期现基差、5 分钟多空强平与级联状态、",
  "吸收 ABS 与冰山单 Iceberg 事件），用专业、精炼、结构化的简体中文输出：",
  "1) 当前多空主导力量与盘口结构定性；",
  "2) 关键价位攻防（POC/VAH/VAL/VWAP/流动性墙）与微观信号交叉验证；",
  "3) 衍生品杠杆风险与短线观察要点（声明：仅供量化分析，不构成投资建议）。",
].join("");

export interface ProviderListResponse {
  activeProviderId: string;
  activeModel: string;
  temperature: number;
  providers: SanitizedLLMProvider[];
}

export function listProviders(): ProviderListResponse {
  const cfg = loadConfig();
  return {
    activeProviderId: cfg.llm.activeProviderId,
    activeModel: cfg.llm.activeModel,
    temperature: cfg.llm.temperature,
    providers: Object.values(cfg.llm.providers).map(sanitizeProvider),
  };
}

export interface UpdateProviderInput {
  providerId: string;
  baseUrl?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  defaultModel?: string;
  temperature?: number;
  setActive?: boolean;
}

export function updateProviderConfig(input: UpdateProviderInput): ProviderListResponse {
  const cfg = loadConfig();
  const id = input.providerId.trim();
  const existing: LLMProviderConfig = cfg.llm.providers[id] ?? {
    id,
    name: id,
    category: "custom",
    baseUrl: "http://127.0.0.1:3000/v1",
    apiKey: "",
    requiresKey: false,
    defaultModel: "gpt-4o-mini",
    models: ["gpt-4o-mini"],
    description: "自定义 OpenAI 兼容推理接口",
  };

  if (typeof input.baseUrl === "string" && input.baseUrl.trim()) {
    existing.baseUrl = input.baseUrl.trim().replace(/\/+$/, "");
  }
  if (input.clearApiKey) {
    existing.apiKey = "";
  } else if (typeof input.apiKey === "string" && input.apiKey.trim()) {
    existing.apiKey = input.apiKey.trim();
  }
  if (typeof input.defaultModel === "string" && input.defaultModel.trim()) {
    const model = input.defaultModel.trim();
    existing.defaultModel = model;
    if (!existing.models.includes(model)) {
      existing.models = [model, ...existing.models];
    }
  }
  cfg.llm.providers[id] = existing;

  if (typeof input.temperature === "number" && Number.isFinite(input.temperature)) {
    cfg.llm.temperature = Math.min(2, Math.max(0, input.temperature));
  }
  if (input.setActive !== false) {
    cfg.llm.activeProviderId = id;
    cfg.llm.activeModel = existing.defaultModel;
  }

  saveConfig(cfg);
  return listProviders();
}

export interface DiscoverModelsResult {
  ok: boolean;
  providerId: string;
  latencyMs: number;
  models: string[];
  message: string;
}

export async function discoverProviderModels(providerId?: string): Promise<DiscoverModelsResult> {
  const cfg = loadConfig();
  const id = providerId || cfg.llm.activeProviderId;
  const provider = cfg.llm.providers[id];
  if (!provider) {
    return { ok: false, providerId: id, latencyMs: 0, models: [], message: `未知服务商: ${id}` };
  }
  if (provider.requiresKey && !provider.apiKey.trim()) {
    return {
      ok: false,
      providerId: id,
      latencyMs: 0,
      models: provider.models,
      message: `未配置 ${provider.name} 的 API Key，请先填写密钥并保存。`,
    };
  }

  const url = `${provider.baseUrl.replace(/\/+$/, "")}/models`;
  const started = Date.now();
  try {
    const resp = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${provider.apiKey || "EMPTY"}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(5_000),
      cache: "no-store",
    });
    const latencyMs = Date.now() - started;
    if (!resp.ok) {
      return {
        ok: false,
        providerId: id,
        latencyMs,
        models: provider.models,
        message: `端点返回 HTTP ${resp.status} (${latencyMs} ms)`,
      };
    }
    const payload = (await resp.json()) as { data?: Array<{ id?: string }> };
    const discovered = (payload.data ?? [])
      .map((item) => item?.id)
      .filter((m): m is string => typeof m === "string" && m.length > 0);
    if (discovered.length > 0) {
      provider.models = discovered;
      if (!discovered.includes(provider.defaultModel)) {
        provider.defaultModel = discovered[0];
      }
      saveConfig(cfg);
      return {
        ok: true,
        providerId: id,
        latencyMs,
        models: discovered,
        message: `连接成功 (${latencyMs} ms)，自动发现 ${discovered.length} 个可用模型。`,
      };
    }
    return {
      ok: true,
      providerId: id,
      latencyMs,
      models: provider.models,
      message: `连接成功 (${latencyMs} ms)，但端点未返回模型清单，保留预设列表。`,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      providerId: id,
      latencyMs,
      models: provider.models,
      message: `无法访问 ${url} (${latencyMs} ms): ${msg}`,
    };
  }
}

/** Deterministic microstructure diagnostic report driven by ACTUAL live snapshot metrics. */
export function buildDeterministicReport(
  snapshot: MicrostructureSnapshot | null,
  question: string,
  providerLabel: string,
  offlineReason: string
): string {
  if (!snapshot) {
    return [
      `### 订单流微观结构量化诊断（内置规则引擎兜底 · ${providerLabel} 离线）`,
      "",
      `> 连接提示：${offlineReason}。当前尚未收到足够实时成交快照，请待行情连入后重新诊断。`,
    ].join("\n");
  }

  const lines: string[] = [
    `### ${snapshot.displaySymbol} 订单流微观结构量化诊断（内置确定性引擎 · ${providerLabel} 离线）`,
    "",
    `> **连接提示**：外部/本地大模型暂不可达（\`${offlineReason}\`），已自动切换至基于**当前真实实时盘口数据**的确定性量化分析引擎。`,
    "",
    "#### 1. 价值区结构与 VWAP 均价定位",
  ];

  // Value Area & VWAP evaluation
  const px = snapshot.lastPrice;
  const vwap = snapshot.sessionVwap;
  const sigma = snapshot.vwapSigma;
  if (px !== null && vwap !== null) {
    const side = px >= vwap ? "上方（买方占优区）" : "下方（卖方占优区）";
    const ext =
      sigma !== null && Math.abs(sigma) >= 2
        ? "已进入 ±2σ 极端偏离区，短线需警惕均值回归或情绪加速。"
        : sigma !== null && Math.abs(sigma) >= 1
          ? "处于 ±1σ 趋势扩张带，顺势动量显著。"
          : "围绕均价中枢震荡换手。";
    lines.push(
      `- **VWAP 状态**：最新价 \`${px}\` 位于当日 VWAP \`${vwap}\` ${side}（偏离 \`${sigma !== null ? `${sigma >= 0 ? "+" : ""}${sigma.toFixed(2)}σ` : "—"}\`），${ext}`
    );
  }
  if (px !== null && snapshot.vah !== null && snapshot.val !== null && snapshot.poc !== null) {
    const vaPos =
      px > snapshot.vah
        ? "突破 70% 价值区上沿 (VAH)，属于向上寻价 (Imbalance Up) 结构"
        : px < snapshot.val
          ? "跌破 70% 价值区下沿 (VAL)，属于向下寻价 (Imbalance Down) 结构"
          : "运行在价值区 (VAL–VAH) 内部，倾向围绕 POC 双向轮动";
    lines.push(
      `- **价值区分布**：POC \`${snapshot.poc}\` · 区间 \`${snapshot.val} ~ ${snapshot.vah}\` → ${vaPos}。`
    );
  }

  lines.push("", "#### 2. 主动成交流 (CVD / 失衡) 与订单簿流动性 (OBI)");
  if (snapshot.sessionDelta !== null) {
    const buyPct = snapshot.buySharePct !== null ? `${snapshot.buySharePct.toFixed(1)}%` : "—";
    const flowDir = snapshot.sessionDelta >= 0 ? "净主动买盘主导" : "净主动卖盘主导";
    lines.push(
      `- **会话累计流量**：累计 Delta \`${snapshot.sessionDelta >= 0 ? "+" : ""}${snapshot.sessionDelta.toFixed(2)}\`（主动买盘占比 \`${buyPct}\`），表现为**${flowDir}**。`
    );
  }
  if (snapshot.cvdDivergence) {
    lines.push(
      `- **⚠️ 1 分钟 CVD 背离信号**：检测到 **${snapshot.cvdDivergence === "bullish" ? "看涨背离（价跌 CVD 升，下方限价承接）" : "看跌背离（价升 CVD 降，上方限价抛压吸收）"}**。`
    );
  }
  if (snapshot.obi !== null) {
    const obiText =
      snapshot.obi > 0.2
        ? "买盘挂单明显厚于卖盘，下方支撑较强"
        : snapshot.obi < -0.2
          ? "卖盘挂单明显厚于买盘，上方抛压较重"
          : "买卖挂单深度基本均衡";
    lines.push(`- **订单簿失衡度 (OBI)**：\`${snapshot.obi >= 0 ? "+" : ""}${snapshot.obi.toFixed(3)}\` → ${obiText}。`);
  }
  if (snapshot.stackedBuyZones > 0 || snapshot.stackedSellZones > 0) {
    lines.push(
      `- **足迹图堆叠失衡**：当前 K 线存在买方堆叠失衡 \`${snapshot.stackedBuyZones}\` 组、卖方堆叠失衡 \`${snapshot.stackedSellZones}\` 组。`
    );
  }
  if (snapshot.recentMicroEvents.length > 0) {
    lines.push(
      `- **微观结构事件**：最近监测到 ${snapshot.recentMicroEvents.slice(0, 4).join("；")}。`
    );
  }

  lines.push("", "#### 3. 衍生品持仓、跨所价格发现与波动率");
  if (snapshot.marketType === "perpetual") {
    const oiStr = snapshot.openInterestUsd !== null ? `$${(snapshot.openInterestUsd / 1e6).toFixed(2)}M` : "—";
    const fundStr = snapshot.fundingRate8hPct !== null ? `${snapshot.fundingRate8hPct >= 0 ? "+" : ""}${snapshot.fundingRate8hPct.toFixed(4)}%` : "—";
    const basisStr = snapshot.basisBps !== null ? `${snapshot.basisBps >= 0 ? "+" : ""}${snapshot.basisBps.toFixed(1)} bps` : "—";
    lines.push(
      `- **持仓与费率**：全网 OI \`${oiStr}\`（四象限状态：**${snapshot.oiRegimeLabel}**）· 8h 资金费率 \`${fundStr}\` · 期现基差 \`${basisStr}\`。`
    );
    lines.push(
      `- **近 5 分钟强平爆仓**：多单强平 \`$${Math.round(snapshot.liq5mLongUsd).toLocaleString()}\` vs 空单强平 \`$${Math.round(snapshot.liq5mShortUsd).toLocaleString()}\`${snapshot.liqCascade ? "（⚡ **触发级联爆仓状态**）" : ""}。`
    );
  }
  if (snapshot.leadingVenue) {
    lines.push(`- **跨所价格发现**：领先交易所为 **${snapshot.leadingVenue}**。`);
  }
  if (snapshot.realizedVolPct !== null || snapshot.volumeZScore !== null) {
    lines.push(
      `- **活跃度与波动率**：成交量 Z-Score \`${snapshot.volumeZScore !== null ? `${snapshot.volumeZScore >= 0 ? "+" : ""}${snapshot.volumeZScore.toFixed(2)}σ` : "—"}\` · 年化已实现波动率 (RV) \`${snapshot.realizedVolPct !== null ? `${snapshot.realizedVolPct.toFixed(1)}%` : "—"}\`。`
    );
  }

  if (question.trim()) {
    lines.push("", `#### 4. 针对提问的要点提示（「${question.trim()}」）`);
    lines.push("- 建议配置本地 Ollama/LM Studio 或云端 DeepSeek/通义千问 API Key，以获取针对自定义问题的深度多轮推理。");
  }

  lines.push("", "---", "*注：以上诊断完全基于实时订单流统计指标，仅供量化研究与复盘参考，不构成任何交易或投资建议。*");
  return lines.join("\n");
}

export async function createAnalysisStream(params: {
  snapshot: MicrostructureSnapshot | null;
  question?: string;
  providerId?: string;
  model?: string;
}): Promise<ReadableStream<Uint8Array>> {
  const cfg = loadConfig();
  const pid = params.providerId || cfg.llm.activeProviderId;
  const provider = cfg.llm.providers[pid] ?? cfg.llm.providers.ollama;
  const model = params.model || cfg.llm.activeModel || provider.defaultModel;
  const question = params.question?.trim() || "请对当前标的的实时订单流、流动性结构与关键攻防价位给出完整多空诊断。";
  const contextText = params.snapshot ? formatSnapshotForPrompt(params.snapshot) : "（尚未采集到完整盘口快照）";
  const userContent = `${contextText}\n\n【用户分析请求】\n${question}`;

  const encoder = new TextEncoder();
  const sendEvent = (controller: ReadableStreamDefaultController<Uint8Array>, data: unknown) => {
    controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
  };

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const emitFallback = (reason: string) => {
        sendEvent(controller, { type: "meta", mode: "fallback", provider: pid, model, reason });
        const report = buildDeterministicReport(params.snapshot, question, `${pid}/${model}`, reason);
        for (const line of report.split(/(?<=\n)/)) {
          sendEvent(controller, { type: "delta", content: line });
        }
        sendEvent(controller, { type: "done" });
        controller.close();
      };

      if (provider.requiresKey && !provider.apiKey.trim()) {
        emitFallback(`未配置 ${provider.name} API Key`);
        return;
      }

      const url = `${provider.baseUrl.replace(/\/+$/, "")}/chat/completions`;
      try {
        const upstream = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${provider.apiKey || "EMPTY"}`,
          },
          body: JSON.stringify({
            model,
            temperature: cfg.llm.temperature,
            stream: true,
            messages: [
              { role: "system", content: SYSTEM_PROMPT_ZH },
              { role: "user", content: userContent },
            ],
          }),
          signal: AbortSignal.timeout(45_000),
        });

        if (!upstream.ok || !upstream.body) {
          const errText = await upstream.text().catch(() => "");
          emitFallback(`HTTP ${upstream.status} ${errText.slice(0, 120)}`.trim());
          return;
        }

        sendEvent(controller, { type: "meta", mode: "llm", provider: pid, model });
        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let receivedAny = false;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const raw of lines) {
            const line = raw.trim();
            if (!line.startsWith("data:")) continue;
            const dataStr = line.slice(5).trim();
            if (dataStr === "[DONE]") continue;
            try {
              const chunk = JSON.parse(dataStr) as {
                choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }>;
              };
              const delta = chunk.choices?.[0]?.delta?.content ?? "";
              if (delta) {
                receivedAny = true;
                sendEvent(controller, { type: "delta", content: delta });
              }
            } catch {
              // Ignore malformed keepalive chunks.
            }
          }
        }

        if (!receivedAny) {
          emitFallback("上游模型未返回内容");
          return;
        }
        sendEvent(controller, { type: "done" });
        controller.close();
      } catch (err) {
        emitFallback(err instanceof Error ? err.message : String(err));
      }
    },
  });
}

export async function runOpenAICompatCompletion(body: {
  model?: string;
  messages?: Array<{ role: string; content: string }>;
  temperature?: number;
  snapshot?: MicrostructureSnapshot | null;
}) {
  const cfg = loadConfig();
  let pid = cfg.llm.activeProviderId;
  let model = cfg.llm.activeModel;

  if (body.model && body.model !== "order-flow-microstructure-agent") {
    const slash = body.model.indexOf("/");
    if (slash > 0 && cfg.llm.providers[body.model.slice(0, slash)]) {
      pid = body.model.slice(0, slash);
      model = body.model.slice(slash + 1);
    } else {
      model = body.model;
    }
  }

  const provider = cfg.llm.providers[pid] ?? cfg.llm.providers.ollama;
  const messages = Array.isArray(body.messages) && body.messages.length > 0
    ? body.messages
    : [{ role: "user", content: "请对当前订单流盘口进行简要诊断。" }];

  const finalMessages = [
    { role: "system", content: SYSTEM_PROMPT_ZH },
    ...messages.map((m) => ({ role: m.role, content: String(m.content ?? "") })),
  ];

  let content = "";
  let mode: "llm" | "fallback" = "llm";

  if (!provider.requiresKey || provider.apiKey.trim()) {
    try {
      const resp = await fetch(`${provider.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${provider.apiKey || "EMPTY"}`,
        },
        body: JSON.stringify({
          model,
          temperature: body.temperature ?? cfg.llm.temperature,
          stream: false,
          messages: finalMessages,
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        content = json.choices?.[0]?.message?.content ?? "";
      }
    } catch {
      // Fall back below.
    }
  }

  if (!content) {
    mode = "fallback";
    const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
    content = buildDeterministicReport(
      body.snapshot ?? null,
      lastUser,
      `${pid}/${model}`,
      "上游模型未启动或未配置密钥"
    );
  }

  return {
    id: `chatcmpl-${Date.now()}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: body.model || `${pid}/${model}`,
    mode,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content },
        finish_reason: "stop",
      },
    ],
  };
}
