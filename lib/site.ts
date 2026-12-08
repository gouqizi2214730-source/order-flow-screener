// Site-wide identity used by metadata, the web manifest, share images and updater.

function resolveSiteUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
  if (vercel) return `https://${vercel}`;
  return "http://localhost:3000";
}

export const APP_VERSION = "2.8.0";
export const FORK_REPO = "gouqizi2214730-source/order-flow-screener";
export const UPSTREAM_REPO = "zadescoxp/order-flow-screener";

export const SITE = {
  name: "orderflow.",
  title: "Order Flow 订单流微观结构量化终端",
  shortName: "OrderFlow",
  description:
    "实时订单流与市场微观结构量化终端：覆盖加密货币永续/现货、美股永续与外汇的足迹图、流动性热力图、3D 曲面、VWAP、CVD、OBI、持仓四象限、强平爆仓与 AI 盘口研判。",
  url: resolveSiteUrl(),
  repo: `https://github.com/${FORK_REPO}`,
  upstreamRepo: `https://github.com/${UPSTREAM_REPO}`,
  themeColor: "#050506",
  accent: "#d7f75b",
  keywords: [
    "order flow",
    "订单流",
    "足迹图",
    "footprint chart",
    "volume profile",
    "CVD",
    "VWAP",
    "订单簿",
    "流动性热力图",
    "市场微观结构",
    "美股永续",
    "Binance",
    "Bybit",
    "OKX",
    "Hyperliquid",
  ],
};
