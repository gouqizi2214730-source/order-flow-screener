// ============================================================
// INTERNATIONALIZATION (zh-CN default / en-US toggleable)
// Centralized domain dictionaries + compact bilingual helper.
// ============================================================

import type { Theme } from "@/lib/theme";
import type { OIRegime } from "@/lib/engine/derivatives";
import type { AlertRuleId } from "@/lib/engine/alerts";
import type { StockKind, UsSessionPhase } from "@/lib/config/stocks";
import type { GridPanelId } from "@/lib/layout/gridPanels";
import type { SurfaceKind } from "@/lib/engine/surfaces";
import { VENUE_LABEL } from "@/lib/format";

export type Locale = "zh-CN" | "en-US";
export const DEFAULT_LOCALE: Locale = "zh-CN";

export function pickText(locale: Locale, zh: string, en: string): string {
  return locale === "zh-CN" ? zh : en;
}

export const THEME_LABELS: Record<Locale, Record<Theme, string>> = {
  "zh-CN": {
    dark: "曜石黑 (Obsidian)",
    light: "日光白 (Daylight)",
    forest: "森绿 (Forest)",
    futuristic: "赛博霓虹 (Neon)",
    "dark-dull": "石墨灰 (Graphite)",
    "light-dull": "纸墨白 (Paper)",
  },
  "en-US": {
    dark: "Obsidian",
    light: "Daylight",
    forest: "Forest",
    futuristic: "Neon",
    "dark-dull": "Graphite",
    "light-dull": "Paper",
  },
};

export const VENUE_LABEL_ZH: Record<string, string> = {
  "binance-futures": "币安永续",
  "binance-spot": "币安现货",
  "bybit-futures": "Bybit 永续",
  "bybit-spot": "Bybit 现货",
  "okx-futures": "OKX 永续",
  "okx-spot": "OKX 现货",
  "bitget-futures": "Bitget 永续",
  "bitget-spot": "Bitget 现货",
  hyperliquid: "Hyperliquid",
  deribit: "Deribit",
  "coinbase-spot": "Coinbase 现货",
  "gate-futures": "Gate 永续",
  "gate-spot": "Gate 现货",
  "kucoin-futures": "KuCoin 永续",
  "kucoin-spot": "KuCoin 现货",
  "kraken-futures": "Kraken 永续",
  "kraken-spot": "Kraken 现货",
  "htx-futures": "HTX 永续",
  "htx-spot": "HTX 现货",
  "finnhub-forex": "外汇源 (OANDA)",
  "all-perps": "全网永续聚合",
  "all-spot": "全网现货聚合",
};

export function venueDisplayName(venue: string, locale: Locale): string {
  if (locale === "zh-CN") return VENUE_LABEL_ZH[venue] ?? VENUE_LABEL[venue] ?? venue;
  return VENUE_LABEL[venue] ?? venue;
}

export const OI_REGIME_TEXT: Record<Locale, Record<OIRegime, { label: string; hint: string }>> = {
  "zh-CN": {
    "new-longs": {
      label: "新多入场",
      hint: "价升仓增：新增多头资金主导上攻。",
    },
    "short-covering": {
      label: "空头回补",
      hint: "价升仓减：空单平仓推动反弹，非新增买盘主导。",
    },
    "new-shorts": {
      label: "新空入场",
      hint: "价跌仓增：新增空头主动打压主导下跌。",
    },
    "long-unwind": {
      label: "多头平仓",
      hint: "价跌仓减：多单主动减仓或强平引发下行。",
    },
    neutral: {
      label: "多空均衡",
      hint: "窗口内价格或持仓变动幅度较小。",
    },
  },
  "en-US": {
    "new-longs": {
      label: "New longs",
      hint: "Price up with rising open interest: fresh long positioning is driving the move.",
    },
    "short-covering": {
      label: "Short covering",
      hint: "Price up with falling open interest: shorts are closing; the rally is driven by exits, not new demand.",
    },
    "new-shorts": {
      label: "New shorts",
      hint: "Price down with rising open interest: fresh short positioning is driving the move.",
    },
    "long-unwind": {
      label: "Long unwind",
      hint: "Price down with falling open interest: longs are closing or being liquidated.",
    },
    neutral: {
      label: "Balanced",
      hint: "Price or open interest is roughly flat over the window.",
    },
  },
};

export const ALERT_RULE_TEXT: Record<Locale, Record<AlertRuleId, { short: string; label: string; hint: string }>> = {
  "zh-CN": {
    vwapCross: { short: "VWAP", label: "VWAP 均价穿越", hint: "价格向上或向下穿越当日 VWAP" },
    valueAreaCross: { short: "价值区", label: "价值区边缘突破", hint: "价格穿越 VAH 或 VAL 边界" },
    volumeZ: { short: "放量异常", label: "成交量 Z-Score 激增", hint: "5 秒成交量 Z-Score 突破设定标准差" },
    stackedImbalance: { short: "堆叠失衡", label: "连续堆叠失衡", hint: "当前 K 线形成连续多档单边失衡" },
    blockPrint: { short: "机构大单", label: "大单打印 (Block)", hint: "单笔成交量远超当前会话均笔" },
    cvdDivergence: { short: "CVD 背离", label: "CVD 价格背离", hint: "1 分钟 CVD 与价格走势出现反向背离" },
    liquidation: { short: "大额强平", label: "大额爆仓强平", hint: "单笔强平名义金额超过设定阈值" },
    absorption: { short: "限价吸收", label: "被动限价吸收 (ABS)", hint: "高频主动吃单未能穿透该价位" },
    iceberg: { short: "冰山单", label: "机构冰山单 (Iceberg)", hint: "某价位成交超挂单量后迅速补单" },
  },
  "en-US": {
    vwapCross: { short: "VWAP", label: "VWAP cross", hint: "Price crosses the session VWAP" },
    valueAreaCross: { short: "Value area", label: "Value area edge", hint: "Price crosses VAH or VAL" },
    volumeZ: { short: "Volume", label: "Volume spike", hint: "5-second volume z-score above threshold" },
    stackedImbalance: { short: "Imbalance", label: "Stacked imbalance", hint: "New stack in the live candle (Indicators ratio)" },
    blockPrint: { short: "Block print", label: "Block print", hint: "A print far above the average print" },
    cvdDivergence: { short: "CVD", label: "CVD divergence", hint: "1-minute CVD and price move apart" },
    liquidation: { short: "Liquidation", label: "Large liquidation", hint: "A forced close above a notional size" },
    absorption: { short: "Absorption", label: "Absorption", hint: "Heavy aggressive volume at a price that held" },
    iceberg: { short: "Iceberg", label: "Iceberg", hint: "A level that kept refilling after trading through its size" },
  },
};

export const STOCK_GROUP_TEXT: Record<Locale, Record<StockKind, string>> = {
  "zh-CN": {
    stock: "美股个股",
    etf: "指数与行业 ETF",
    "leveraged-etf": "杠杆 ETF",
    "pre-ipo": "Pre-IPO 盘前永续",
  },
  "en-US": {
    stock: "Stocks",
    etf: "ETFs",
    "leveraged-etf": "Leveraged ETFs",
    "pre-ipo": "Pre-IPO",
  },
};

export const US_SESSION_TEXT: Record<Locale, Record<UsSessionPhase, string>> = {
  "zh-CN": {
    pre: "美股盘前",
    regular: "美股常规盘",
    after: "美股盘后",
    overnight: "美股夜盘",
    closed: "休市中",
  },
  "en-US": {
    pre: "Pre-market",
    regular: "Regular hours",
    after: "After-hours",
    overnight: "Overnight",
    closed: "Closed",
  },
};

export const GRID_PANEL_TEXT: Record<Locale, Record<GridPanelId, { label: string; hint: string }>> = {
  "zh-CN": {
    footprint: { label: "足迹图", hint: "价位×时间×主动成交量与分布" },
    orderBook: { label: "订单簿", hint: "多档深度阶梯与流动性墙" },
    obi: { label: "买卖失衡 OBI", hint: "订单簿失衡度仪表与历史曲线" },
    timeSales: { label: "逐笔成交", hint: "实时逐笔打印、大单与强平流" },
    cvd: { label: "累计 Delta (CVD)", hint: "累计主动买卖差 / 现货 vs 永续" },
    volumeZ: { label: "成交量 Z-Score", hint: "异常活跃度与放量监控" },
    openInterest: { label: "持仓量 (OI)", hint: "全网聚合持仓与四象限状态机" },
    liquidations: { label: "强平爆仓", hint: "实时爆仓分桶与预估爆仓热力图" },
    venues: { label: "跨交易所对比", hint: "价差、成交份额与领先/滞后" },
    volatility: { label: "已实现波动率", hint: "RV、ATR 与 Parkinson 波动率" },
    depthOfMarket: { label: "市场深度曲线", hint: "买卖累计挂单流动性曲线" },
  },
  "en-US": {
    footprint: { label: "Footprint", hint: "Price × time × volume with session profile" },
    orderBook: { label: "Order book", hint: "Price ladder with liquidity walls" },
    obi: { label: "Book imbalance", hint: "OBI gauge and history" },
    timeSales: { label: "Time & sales", hint: "Executed prints and block trades" },
    cvd: { label: "Cumulative delta", hint: "CVD, or spot vs perp split" },
    volumeZ: { label: "Volume z-score", hint: "Unusual participation" },
    openInterest: { label: "Open interest", hint: "Aggregated OI and funding" },
    liquidations: { label: "Liquidations", hint: "Forced closes and liquidation heatmap" },
    venues: { label: "Venues", hint: "Cross-venue comparison" },
    volatility: { label: "Realized volatility", hint: "RV, ATR, Parkinson" },
    depthOfMarket: { label: "Market depth", hint: "Cumulative liquidity curve" },
  },
};

export const GRID_PRESET_TEXT: Record<Locale, Record<string, { name: string; description: string }>> = {
  "zh-CN": {
    "order-flow": { name: "订单流标准", description: "足迹图、订单簿、逐笔与核心量化副图" },
    liquidity: { name: "流动性监控", description: "订单簿、深度曲线、OBI 与跨所对比" },
    volatility: { name: "波动率研究", description: "已实现波动率、成交 Z-Score 与持仓量" },
    scalper: { name: "超短剥头皮", description: "全高足迹图配合订单簿与逐笔成交流" },
    focus: { name: "全屏专注", description: "全宽足迹图搭配 CVD 与成交量异常" },
  },
  "en-US": {
    "order-flow": { name: "Order flow", description: "Footprint, book, tape and flow studies" },
    liquidity: { name: "Liquidity", description: "Book, depth, imbalance and venues" },
    volatility: { name: "Volatility", description: "Realized vol, volume z-score and OI" },
    scalper: { name: "Scalper", description: "Tall footprint with ladder and tape" },
    focus: { name: "Focus", description: "Full-width footprint with two studies" },
  },
};

export const SURFACE_TEXT: Record<
  Locale,
  Record<SurfaceKind, { title: string; y: string; z: string; use: string; source: string; note: string }>
> = {
  "zh-CN": {
    liquidity: {
      title: "订单簿流动性曲面",
      y: "距中间价距离 (bps)",
      z: "累计挂单深度",
      use: "滑点估算与撤单欺骗 (Spoofing) 识别",
      source: "实时",
      note: "每秒聚合各交易所完整订单簿，从中间价向两侧累计。近端为买盘挂单，远端为卖盘挂单。价格逼近时突然出现又消失的流动性墙会表现为陡峭的瞬时山脊。",
    },
    liquidation: {
      title: "预估强平爆仓集群",
      y: "价格档位",
      z: "预估爆仓规模",
      use: "级联清算磁吸位与猎杀止损目标",
      source: "模型",
      note: "交易所不公开单账户仓位，此曲面基于持仓量增减与主动成交方向，按多档杠杆分布实时推算待触发爆仓集群；价格扫过对应档位时集群自动消融。",
    },
    funding: {
      title: "资金费率与期现基差",
      y: "交易所",
      z: "年化费率 / 基差",
      use: "Delta 中性套利与跨所资金费率对比",
      source: "实时",
      note: "将各永续合约交易所当前预测资金费率折算为年化收益率，或对比标记价相对指数价的基点溢价。建议在“全网永续聚合”模式下观察。",
    },
    flow: {
      title: "持仓 / 成交量分布曲面",
      y: "价格区间",
      z: "净 ΔOI / 成交量",
      use: "主力建仓吸筹 vs 派发平仓识别",
      source: "实时",
      note: "将每秒的持仓量变化按该秒各价位成交占比分配至对应价格区间。累计模式下，持续隆起的山脊代表主动建仓，回落则代表平仓离场。",
    },
  },
  "en-US": {
    liquidity: {
      title: "Order book liquidity",
      y: "Distance from mid",
      z: "Cumulative depth",
      use: "Slippage estimation & spoofing detection",
      source: "Live",
      note: "Every venue's book, summed and accumulated outward from the mid each second. Bids sit on the near side, asks on the far side. A wall that appears and disappears as price approaches is a ridge that comes and goes.",
    },
    liquidation: {
      title: "Liquidation clusters",
      y: "Price level",
      z: "Est. liquidation size",
      use: "Cascade levels & stop-hunt targets",
      source: "Model",
      note: "Exchanges don't publish open positions, so this is an estimate built from OI rises and aggressor flow spread across leverage tiers. Price trading through a level clears it.",
    },
    funding: {
      title: "Funding & basis",
      y: "Venue",
      z: "Annualized yield",
      use: "Delta-neutral carry & cross-venue arbitrage",
      source: "Live",
      note: "Each venue's current (predicted) funding rate restated as an annual yield, or its mark-to-index premium. Works best with All perps selected.",
    },
    flow: {
      title: "OI / volume profile",
      y: "Price bins",
      z: "Net Δ OI / volume",
      use: "Institutional accumulation vs. distribution",
      source: "Live",
      note: "Each second's change in open interest is placed at the prices that traded in that second, in proportion to their volume. Cumulative mode builds the profile across the window.",
    },
  },
};

export function translateConnectionStatus(status: string, locale: Locale): string {
  if (locale !== "zh-CN") return status;
  switch (status) {
    case "live":
      return "在线";
    case "connecting":
      return "连接中";
    case "stale":
      return "延迟";
    case "error":
      return "异常";
    case "offline":
      return "离线";
    default:
      return status;
  }
}
