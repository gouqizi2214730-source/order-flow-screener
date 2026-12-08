// ============================================================
// SERVER-SIDE DATA SOURCE REGISTRY & CONCURRENT LATENCY PROBE
// Covers all 12 real v2.8.0 gateways (10 crypto exchanges + Coinbase + Finnhub FX)
// Uses Promise.allSettled for true parallel probing (~4s max instead of 48s).
// ============================================================

import { loadConfig, maskSecret, saveConfig } from "./configStore";

export interface DataSourceGateway {
  id: string;
  name: string;
  category: string;
  markets: string[];
  requiresKey: boolean;
  wsEndpoint: string;
  restProbeUrl: string;
  probeMethod?: "GET" | "POST";
  probeBody?: string;
  depthSpec: string;
  capabilities: string[];
}

export const DATA_SOURCE_GATEWAYS: readonly DataSourceGateway[] = [
  {
    id: "binance",
    name: "Binance (币安永续 / 现货 / 美股永续)",
    category: "加密货币 + 美股永续",
    markets: ["Perp", "Spot", "US Perp"],
    requiresKey: false,
    wsEndpoint: "wss://fstream.binance.com",
    restProbeUrl: "https://fapi.binance.com/fapi/v1/time",
    depthSpec: "Top 20 实时 + 每 5s 1000 档 REST + 前日 5m K 线",
    capabilities: ["aggTrade", "1000档深度", "持仓量/费率", "爆仓流", "前日 pPOC/nPOC", "预估爆仓热力图"],
  },
  {
    id: "bybit",
    name: "Bybit (永续 / 现货 / 美股永续)",
    category: "加密货币 + 美股永续",
    markets: ["Perp", "Spot", "US Perp"],
    requiresKey: false,
    wsEndpoint: "wss://stream.bybit.com/v5/public/linear",
    restProbeUrl: "https://api.bybit.com/v5/market/time",
    depthSpec: "orderbook.1000 (永续) / orderbook.200 (现货)",
    capabilities: ["逐笔成交", "1000档订单簿", "持仓与资金费率", "全量爆仓流"],
  },
  {
    id: "okx",
    name: "OKX (欧易永续 / 现货 / 美股永续)",
    category: "加密货币 + 美股永续",
    markets: ["Perp", "Spot", "US Perp"],
    requiresKey: false,
    wsEndpoint: "wss://ws.okx.com:8443/ws/v5/public",
    restProbeUrl: "https://www.okx.com/api/v5/public/time",
    depthSpec: "books 400 档实时深度",
    capabilities: ["逐笔成交", "400档深度", "持仓量/费率", "爆仓订单流", "冰山单检测"],
  },
  {
    id: "bitget",
    name: "Bitget (永续 / 现货 / 美股永续)",
    category: "加密货币 + 美股永续",
    markets: ["Perp", "Spot", "US Perp"],
    requiresKey: false,
    wsEndpoint: "wss://ws.bitget.com/v2/ws/public",
    restProbeUrl: "https://api.bitget.com/api/v2/public/time",
    depthSpec: "books 全量增量订单簿",
    capabilities: ["逐笔成交", "全量增量深度", "持仓与资金费率"],
  },
  {
    id: "hyperliquid",
    name: "Hyperliquid (去中心化永续 + xyz 美股)",
    category: "链上永续 + 美股永续",
    markets: ["Perp", "US Perp (xyz)"],
    requiresKey: false,
    wsEndpoint: "wss://api.hyperliquid.xyz/ws",
    restProbeUrl: "https://api.hyperliquid.xyz/info",
    probeMethod: "POST",
    probeBody: JSON.stringify({ type: "meta" }),
    depthSpec: "20–50 档 L2 Book",
    capabilities: ["链上逐笔成交", "美股 Pre-IPO 永续", "每小时资金费率", "Oracle 预言机基差"],
  },
  {
    id: "deribit",
    name: "Deribit (BTC / ETH 机构永续)",
    category: "机构衍生品",
    markets: ["Perp"],
    requiresKey: false,
    wsEndpoint: "wss://www.deribit.com/ws/api/v2",
    restProbeUrl: "https://www.deribit.com/api/v2/public/get_time",
    depthSpec: "20–50 档机构深度",
    capabilities: ["BTC/ETH 永续成交", "内嵌强平标记", "USD 折算 OI", "8h 资金费率"],
  },
  {
    id: "coinbase",
    name: "Coinbase (美元机构现货)",
    category: "加密货币现货",
    markets: ["Spot"],
    requiresKey: false,
    wsEndpoint: "wss://ws-feed.exchange.coinbase.com",
    restProbeUrl: "https://api.exchange.coinbase.com/time",
    depthSpec: "level2 全量现货订单簿",
    capabilities: ["USD 机构现货流", "全量 L2 热力图", "跨所领涨风向标"],
  },
  {
    id: "gate",
    name: "Gate (芝麻开门永续 / 现货 / 美股)",
    category: "加密货币 + 美股永续",
    markets: ["Perp", "Spot", "US Perp"],
    requiresKey: false,
    wsEndpoint: "wss://fx-ws.gateio.ws/v4/ws/usdt",
    restProbeUrl: "https://api.gateio.ws/api/v4/spot/time",
    depthSpec: "20–50 档深度",
    capabilities: ["逐笔成交", "订单簿深度", "持仓与资金费率", "美股永续"],
  },
  {
    id: "kucoin",
    name: "KuCoin (库币永续 / 现货)",
    category: "加密货币",
    markets: ["Perp", "Spot"],
    requiresKey: false,
    wsEndpoint: "wss://ws-api-futures.kucoin.com",
    restProbeUrl: "https://api.kucoin.com/api/v1/timestamp",
    depthSpec: "level2Depth50 (50 档深度)",
    capabilities: ["服务端 Token 中继", "逐笔成交", "50档深度", "持仓/费率"],
  },
  {
    id: "kraken",
    name: "Kraken (海妖永续 / 现货 / 美股)",
    category: "加密货币 + 美股永续",
    markets: ["Perp", "Spot", "US Perp"],
    requiresKey: false,
    wsEndpoint: "wss://ws.kraken.com/v2",
    restProbeUrl: "https://api.kraken.com/0/public/Time",
    depthSpec: "100 档现货 / 全量增量永续簿",
    capabilities: ["欧美元合规现货", "全量永续订单簿", "持仓与费率"],
  },
  {
    id: "htx",
    name: "HTX (火币永续 / 现货)",
    category: "加密货币",
    markets: ["Perp", "Spot"],
    requiresKey: false,
    wsEndpoint: "wss://api.hbdm.com/linear-swap-ws",
    restProbeUrl: "https://api.huobi.pro/v1/common/timestamp",
    depthSpec: "depth.step0 (150 档深度)",
    capabilities: ["150档订单簿", "服务端 OI/费率中继", "迟到成交修正"],
  },
  {
    id: "finnhub_forex",
    name: "Finnhub Forex (OANDA 外汇 20 货币对)",
    category: "外汇市场 (FX)",
    markets: ["FX"],
    requiresKey: true,
    wsEndpoint: "wss://ws.finnhub.io",
    restProbeUrl: "https://finnhub.io/api/v1/forex/rates?base=USD",
    depthSpec: "Tick 方向分类 + 响应式报价代理 OBI",
    capabilities: ["20 组外汇实时 Tick", "纽约交易时段门控", "动态热更新 Key"],
  },
];

export interface DataSourceProbeResult {
  id: string;
  ok: boolean;
  latencyMs: number;
  statusCode?: number;
  message: string;
}

export function getDataSourcesStatus() {
  const cfg = loadConfig();
  const hasFinnhubKey = Boolean(cfg.dataSources.finnhubApiKey.trim());
  return {
    siteUrl: cfg.dataSources.siteUrl,
    proxyUrl: cfg.dataSources.proxyUrl,
    hasFinnhubKey,
    finnhubKeyMask: maskSecret(cfg.dataSources.finnhubApiKey),
    disabledSources: cfg.dataSources.disabledSources,
    gateways: DATA_SOURCE_GATEWAYS.map((g) => ({
      ...g,
      configured: !g.requiresKey || hasFinnhubKey,
    })),
  };
}

export function updateDataSourcesConfig(input: {
  finnhubApiKey?: string;
  clearFinnhubApiKey?: boolean;
  proxyUrl?: string;
  siteUrl?: string;
}) {
  const cfg = loadConfig();
  if (input.clearFinnhubApiKey) {
    cfg.dataSources.finnhubApiKey = "";
  } else if (typeof input.finnhubApiKey === "string") {
    const cleaned = input.finnhubApiKey.trim();
    if (cleaned) cfg.dataSources.finnhubApiKey = cleaned;
  }
  if (typeof input.proxyUrl === "string") {
    cfg.dataSources.proxyUrl = input.proxyUrl.trim();
  }
  if (typeof input.siteUrl === "string" && input.siteUrl.trim()) {
    cfg.dataSources.siteUrl = input.siteUrl.trim();
  }
  saveConfig(cfg);
  return getDataSourcesStatus();
}

async function probeSingle(gateway: DataSourceGateway, finnhubKey: string): Promise<DataSourceProbeResult> {
  if (gateway.requiresKey && !finnhubKey) {
    return {
      id: gateway.id,
      ok: false,
      latencyMs: 0,
      message: "需先填写 Finnhub API Key 后启用外汇流",
    };
  }

  let url = gateway.restProbeUrl;
  if (gateway.id === "finnhub_forex") {
    url = `${url}&token=${encodeURIComponent(finnhubKey)}`;
  }

  const started = Date.now();
  try {
    const resp = await fetch(url, {
      method: gateway.probeMethod ?? "GET",
      headers: {
        "User-Agent": "OrderFlowScreener-CN/2.8.0",
        ...(gateway.probeBody ? { "Content-Type": "application/json" } : {}),
      },
      body: gateway.probeBody,
      signal: AbortSignal.timeout(4_500),
      cache: "no-store",
    });
    const latencyMs = Date.now() - started;
    if (resp.ok) {
      return {
        id: gateway.id,
        ok: true,
        latencyMs,
        statusCode: resp.status,
        message: `在线 (${latencyMs} ms)`,
      };
    }
    return {
      id: gateway.id,
      ok: false,
      latencyMs,
      statusCode: resp.status,
      message: `HTTP ${resp.status} (${latencyMs} ms)`,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const msg = err instanceof Error ? err.message : String(err);
    return {
      id: gateway.id,
      ok: false,
      latencyMs,
      message: `不可达或需代理 (${latencyMs} ms): ${msg.slice(0, 64)}`,
    };
  }
}

export async function probeAllDataSources(): Promise<{
  totalMs: number;
  onlineCount: number;
  totalCount: number;
  results: DataSourceProbeResult[];
}> {
  const cfg = loadConfig();
  const finnhubKey = cfg.dataSources.finnhubApiKey.trim();
  const started = Date.now();

  const settled = await Promise.allSettled(
    DATA_SOURCE_GATEWAYS.map((gateway) => probeSingle(gateway, finnhubKey))
  );

  const results: DataSourceProbeResult[] = settled.map((item, idx) => {
    if (item.status === "fulfilled") return item.value;
    return {
      id: DATA_SOURCE_GATEWAYS[idx].id,
      ok: false,
      latencyMs: Date.now() - started,
      message: `探测异常: ${String(item.reason).slice(0, 64)}`,
    };
  });

  return {
    totalMs: Date.now() - started,
    onlineCount: results.filter((r) => r.ok).length,
    totalCount: results.length,
    results,
  };
}
