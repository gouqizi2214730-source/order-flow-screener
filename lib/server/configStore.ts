// ============================================================
// SERVER-SIDE ATOMIC CONFIG STORE
// Stores LLM & data-source settings in ~/.order_flow_screener/config.json
// Never returns plaintext API keys in GET responses.
// ============================================================

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type ProviderCategory = "local" | "cloud" | "custom";

export interface LLMProviderConfig {
  id: string;
  name: string;
  category: ProviderCategory;
  baseUrl: string;
  apiKey: string;
  envKey?: string;
  requiresKey: boolean;
  defaultModel: string;
  models: string[];
  description: string;
}

export interface SanitizedLLMProvider {
  id: string;
  name: string;
  category: ProviderCategory;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyMask: string;
  envKey?: string;
  requiresKey: boolean;
  defaultModel: string;
  models: string[];
  description: string;
}

export interface StoredDataSourceConfig {
  finnhubApiKey: string;
  proxyUrl: string;
  siteUrl: string;
  disabledSources: string[];
}

export interface StoredKlineKeeperConfig {
  enabled: boolean;
  autoTrackOpenCharts: boolean;
  daysBack: number;
  instruments: string[]; // "feedId|symbol" (matching KVP KlineKeeper)
}

export interface StoredLocalStorageConfig {
  /** Custom primary local data root; empty means ~/.order_flow_screener/data */
  dataDir: string;
  /** Optional read-only external KVP folders (e.g. D:\Trading Hub or H:\) to read existing .bin / .vtk files */
  externalKvpDirs: string[];
  /** Auto-backfill historical K-lines into the Footprint chart */
  autoBackfillFootprint: boolean;
  klineKeeper: StoredKlineKeeperConfig;
}

export interface AppConfig {
  llm: {
    activeProviderId: string;
    activeModel: string;
    temperature: number;
    providers: Record<string, LLMProviderConfig>;
  };
  dataSources: StoredDataSourceConfig;
  storage: StoredLocalStorageConfig;
}

export const DEFAULT_LLM_PROVIDERS: Record<string, LLMProviderConfig> = {
  ollama: {
    id: "ollama",
    name: "Ollama (本地免 Key 推理)",
    category: "local",
    baseUrl: "http://127.0.0.1:11434/v1",
    apiKey: "ollama",
    requiresKey: false,
    defaultModel: "qwen2.5:14b",
    models: ["qwen2.5:14b", "qwen2.5:7b", "deepseek-r1:14b", "deepseek-r1:8b", "llama3.1:8b"],
    description: "本地 Ollama 推理服务，默认端口 11434，免 Key 直连并支持一键探测已拉取模型。",
  },
  lm_studio: {
    id: "lm_studio",
    name: "LM Studio (本地免 Key 推理)",
    category: "local",
    baseUrl: "http://127.0.0.1:1234/v1",
    apiKey: "lm-studio",
    requiresKey: false,
    defaultModel: "qwen2.5-14b-instruct",
    models: ["qwen2.5-14b-instruct", "deepseek-r1-distill-qwen-14b", "local-model"],
    description: "本地 LM Studio OpenAI 兼容端点，默认端口 1234，零配置免 Key 直连。",
  },
  vllm: {
    id: "vllm",
    name: "vLLM / LocalAI (本地高并发)",
    category: "local",
    baseUrl: "http://127.0.0.1:8000/v1",
    apiKey: "EMPTY",
    requiresKey: false,
    defaultModel: "Qwen/Qwen2.5-14B-Instruct",
    models: ["Qwen/Qwen2.5-14B-Instruct", "deepseek-ai/DeepSeek-R1-Distill-Qwen-14B"],
    description: "本地或内网 vLLM / LocalAI 高吞吐推理端点，默认端口 8000。",
  },
  deepseek: {
    id: "deepseek",
    name: "DeepSeek (深度求索官方)",
    category: "cloud",
    baseUrl: "https://api.deepseek.com/v1",
    apiKey: "",
    envKey: "DEEPSEEK_API_KEY",
    requiresKey: true,
    defaultModel: "deepseek-chat",
    models: ["deepseek-chat", "deepseek-reasoner"],
    description: "DeepSeek V3 / R1 官方云端 API，适合高频订单流与微观结构推理。",
  },
  siliconflow: {
    id: "siliconflow",
    name: "SiliconFlow (硅基流动)",
    category: "cloud",
    baseUrl: "https://api.siliconflow.cn/v1",
    apiKey: "",
    envKey: "SILICONFLOW_API_KEY",
    requiresKey: true,
    defaultModel: "deepseek-ai/DeepSeek-V3",
    models: [
      "deepseek-ai/DeepSeek-V3",
      "deepseek-ai/DeepSeek-R1",
      "Qwen/Qwen2.5-72B-Instruct",
      "Qwen/Qwen2.5-7B-Instruct",
    ],
    description: "国内高速聚合推理平台，支持满血 DeepSeek-R1/V3 与 Qwen 全系列。",
  },
  dashscope: {
    id: "dashscope",
    name: "阿里云百炼 / 通义千问",
    category: "cloud",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    apiKey: "",
    envKey: "DASHSCOPE_API_KEY",
    requiresKey: true,
    defaultModel: "qwen-plus",
    models: ["qwen-max", "qwen-plus", "qwen-turbo", "qwq-32b"],
    description: "阿里云百炼 OpenAI 兼容接口，支持 Qwen-Max 与 QwQ 推理模型。",
  },
  zhipu: {
    id: "zhipu",
    name: "智谱清言 (GLM-4)",
    category: "cloud",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    apiKey: "",
    envKey: "ZHIPU_API_KEY",
    requiresKey: true,
    defaultModel: "glm-4-plus",
    models: ["glm-4-plus", "glm-4-air", "glm-4-flash"],
    description: "智谱 AI 开放平台，支持 GLM-4 全系列与免费高并发模型。",
  },
  moonshot: {
    id: "moonshot",
    name: "月之暗面 (Kimi / Moonshot)",
    category: "cloud",
    baseUrl: "https://api.moonshot.cn/v1",
    apiKey: "",
    envKey: "MOONSHOT_API_KEY",
    requiresKey: true,
    defaultModel: "moonshot-v1-32k",
    models: ["moonshot-v1-8k", "moonshot-v1-32k", "moonshot-v1-128k"],
    description: "Kimi 长上下文大模型，适合跨周期多所盘口复盘。",
  },
  openai: {
    id: "openai",
    name: "OpenAI 官方接口",
    category: "cloud",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    envKey: "OPENAI_API_KEY",
    requiresKey: true,
    defaultModel: "gpt-4o",
    models: ["gpt-4o", "gpt-4o-mini", "o3-mini"],
    description: "OpenAI 官方云端接口。",
  },
  gemini: {
    id: "gemini",
    name: "Google Gemini (OpenAI 兼容)",
    category: "cloud",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    apiKey: "",
    envKey: "GEMINI_API_KEY",
    requiresKey: true,
    defaultModel: "gemini-2.5-flash",
    models: ["gemini-2.5-pro", "gemini-2.5-flash"],
    description: "Google Gemini 官方 OpenAI 兼容推理接口。",
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic Claude (OpenRouter)",
    category: "cloud",
    baseUrl: "https://openrouter.ai/api/v1",
    apiKey: "",
    envKey: "OPENROUTER_API_KEY",
    requiresKey: true,
    defaultModel: "anthropic/claude-3.7-sonnet",
    models: ["anthropic/claude-3.7-sonnet", "anthropic/claude-3.5-haiku"],
    description: "通过 OpenRouter 或兼容网关调用 Claude 3.7 Sonnet。",
  },
  custom: {
    id: "custom",
    name: "自定义 OpenAI 兼容网关",
    category: "custom",
    baseUrl: "http://127.0.0.1:3000/v1",
    apiKey: "",
    envKey: "CUSTOM_LLM_API_KEY",
    requiresKey: false,
    defaultModel: "gpt-4o-mini",
    models: ["gpt-4o-mini"],
    description: "任意兼容 OpenAI /v1/chat/completions 规范的本地或私有云端点。",
  },
};

export function getDataDir(): string {
  const override = process.env.ORDERFLOW_DATA_DIR?.trim();
  if (override) return override;
  return path.join(os.homedir(), ".order_flow_screener");
}

export function getConfigPath(): string {
  return path.join(getDataDir(), "config.json");
}

export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 6) return "••••••";
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`;
}

export function createDefaultConfig(): AppConfig {
  const providers: Record<string, LLMProviderConfig> = {};
  for (const [id, p] of Object.entries(DEFAULT_LLM_PROVIDERS)) {
    providers[id] = { ...p, models: [...p.models] };
  }
  return {
    llm: {
      activeProviderId: "ollama",
      activeModel: "qwen2.5:14b",
      temperature: 0.25,
      providers,
    },
    dataSources: {
      finnhubApiKey: process.env.NEXT_PUBLIC_FINNHUB_API_KEY ?? "",
      proxyUrl: process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY ?? "",
      siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
      disabledSources: [],
    },
    storage: {
      dataDir: "",
      externalKvpDirs: [],
      autoBackfillFootprint: true,
      klineKeeper: {
        enabled: false,
        autoTrackOpenCharts: true,
        daysBack: 90,
        instruments: ["binance-futures|BTCUSDT"],
      },
    },
  };
}

export function loadConfig(): AppConfig {
  const cfg = createDefaultConfig();
  const filePath = getConfigPath();

  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<AppConfig>;
      if (parsed.llm) {
        if (typeof parsed.llm.activeProviderId === "string" && parsed.llm.activeProviderId) {
          cfg.llm.activeProviderId = parsed.llm.activeProviderId;
        }
        if (typeof parsed.llm.activeModel === "string" && parsed.llm.activeModel) {
          cfg.llm.activeModel = parsed.llm.activeModel;
        }
        if (typeof parsed.llm.temperature === "number" && Number.isFinite(parsed.llm.temperature)) {
          cfg.llm.temperature = Math.min(2, Math.max(0, parsed.llm.temperature));
        }
        if (parsed.llm.providers && typeof parsed.llm.providers === "object") {
          for (const [id, saved] of Object.entries(parsed.llm.providers)) {
            if (!saved || typeof saved !== "object") continue;
            if (cfg.llm.providers[id]) {
              cfg.llm.providers[id] = {
                ...cfg.llm.providers[id],
                ...saved,
                id,
                models: Array.isArray(saved.models) && saved.models.length
                  ? saved.models
                  : cfg.llm.providers[id].models,
              };
            } else {
              cfg.llm.providers[id] = {
                id,
                name: saved.name || id,
                category: saved.category || "custom",
                baseUrl: saved.baseUrl || "",
                apiKey: saved.apiKey || "",
                requiresKey: Boolean(saved.requiresKey),
                defaultModel: saved.defaultModel || "",
                models: Array.isArray(saved.models) ? saved.models : [],
                description: saved.description || "",
              };
            }
          }
        }
      }
      if (parsed.dataSources && typeof parsed.dataSources === "object") {
        cfg.dataSources = {
          finnhubApiKey:
            typeof parsed.dataSources.finnhubApiKey === "string"
              ? parsed.dataSources.finnhubApiKey
              : cfg.dataSources.finnhubApiKey,
          proxyUrl:
            typeof parsed.dataSources.proxyUrl === "string"
              ? parsed.dataSources.proxyUrl
              : cfg.dataSources.proxyUrl,
          siteUrl:
            typeof parsed.dataSources.siteUrl === "string" && parsed.dataSources.siteUrl
              ? parsed.dataSources.siteUrl
              : cfg.dataSources.siteUrl,
          disabledSources: Array.isArray(parsed.dataSources.disabledSources)
            ? parsed.dataSources.disabledSources.filter((s): s is string => typeof s === "string")
            : [],
        };
      }
      if (parsed.storage && typeof parsed.storage === "object") {
        const s = parsed.storage as Partial<StoredLocalStorageConfig>;
        const kk = (s.klineKeeper ?? {}) as Partial<StoredKlineKeeperConfig>;
        cfg.storage = {
          dataDir: typeof s.dataDir === "string" ? s.dataDir.trim() : cfg.storage.dataDir,
          externalKvpDirs: Array.isArray(s.externalKvpDirs)
            ? s.externalKvpDirs.filter((d): d is string => typeof d === "string" && d.trim().length > 0).map((d) => d.trim())
            : cfg.storage.externalKvpDirs,
          autoBackfillFootprint:
            typeof s.autoBackfillFootprint === "boolean"
              ? s.autoBackfillFootprint
              : cfg.storage.autoBackfillFootprint,
          klineKeeper: {
            enabled: typeof kk.enabled === "boolean" ? kk.enabled : cfg.storage.klineKeeper.enabled,
            autoTrackOpenCharts:
              typeof kk.autoTrackOpenCharts === "boolean"
                ? kk.autoTrackOpenCharts
                : cfg.storage.klineKeeper.autoTrackOpenCharts,
            daysBack:
              typeof kk.daysBack === "number" && Number.isFinite(kk.daysBack)
                ? Math.min(3650, Math.max(1, Math.round(kk.daysBack)))
                : cfg.storage.klineKeeper.daysBack,
            instruments: Array.isArray(kk.instruments)
              ? kk.instruments.filter((x): x is string => typeof x === "string" && x.includes("|")).slice(0, 60)
              : cfg.storage.klineKeeper.instruments,
          },
        };
      }
    } catch {
      // Malformed config file: fall back safely to defaults.
    }
  }

  // Fallback to environment variables without mutating persisted files.
  for (const p of Object.values(cfg.llm.providers)) {
    if (p.envKey && !p.apiKey && process.env[p.envKey]) {
      p.apiKey = process.env[p.envKey] ?? "";
    }
  }
  if (!cfg.dataSources.finnhubApiKey && process.env.NEXT_PUBLIC_FINNHUB_API_KEY) {
    cfg.dataSources.finnhubApiKey = process.env.NEXT_PUBLIC_FINNHUB_API_KEY;
  }

  return cfg;
}

export function saveConfig(cfg: AppConfig): void {
  const dir = getDataDir();
  fs.mkdirSync(dir, { recursive: true });
  const target = getConfigPath();
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(cfg, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temp, target);
  syncEnvLocal(cfg);
}

function syncEnvLocal(cfg: AppConfig): void {
  // Only mirror .env.local when running inside a writable project checkout (not packaged Program Files).
  if (process.env.ORDERFLOW_DESKTOP === "1" || process.env.ORDERFLOW_DATA_DIR) return;
  try {
    const envPath = path.join(process.cwd(), ".env.local");
    const lines = [
      "# Order Flow Screener 自动同步配置文件（请勿提交至公开仓库）",
      `NEXT_PUBLIC_FINNHUB_API_KEY=${cfg.dataSources.finnhubApiKey}`,
      `NEXT_PUBLIC_SITE_URL=${cfg.dataSources.siteUrl}`,
    ];
    if (cfg.dataSources.proxyUrl) {
      lines.push(`HTTP_PROXY=${cfg.dataSources.proxyUrl}`);
      lines.push(`HTTPS_PROXY=${cfg.dataSources.proxyUrl}`);
    }
    fs.writeFileSync(envPath, `${lines.join("\n")}\n`, "utf8");
  } catch {
    // Non-fatal in read-only environments.
  }
}

export function sanitizeProvider(p: LLMProviderConfig): SanitizedLLMProvider {
  const effectiveKey = p.apiKey?.trim() ?? "";
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    baseUrl: p.baseUrl,
    hasApiKey: Boolean(effectiveKey) && (!p.requiresKey || effectiveKey !== "EMPTY"),
    apiKeyMask: p.requiresKey ? maskSecret(effectiveKey) : effectiveKey ? "(免 Key)" : "",
    envKey: p.envKey,
    requiresKey: p.requiresKey,
    defaultModel: p.defaultModel,
    models: p.models,
    description: p.description,
  };
}

/** Guard local management APIs against cross-site browser requests. */
export function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true; // Same-origin navigation, curl, or desktop IPC
  try {
    const u = new URL(origin);
    const host = u.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}
