"use client";

import Link from "next/link";
import { useFitDensity } from "@/hooks/useFitDensity";
import { useSessionStore } from "@/lib/session/SessionContext";
import type { PanelVisibility, Timeframe, ToolProfile, Venue, VenueSelection } from "@/lib/types/market";
import { FOREX_SYMBOLS, FOREX_GROUPS } from "@/lib/config/venues";
import { THEME_OPTIONS, type Theme } from "@/lib/theme";
import { venueForMarket, venuesForSelection, venueSupports } from "@/lib/adapters/capabilities";
import { ALL_ASSETS, METALS, venuesWithData } from "@/lib/config/instruments";
import { DEFAULT_STOCK_SYMBOL, displaySymbol, isStockSymbol, STOCK_GROUP_LABEL, stockSymbol, stockVenues } from "@/lib/config/stocks";
import { STOCK_LISTINGS, type StockKind } from "@/lib/config/stockListings";
import { AssetLogo, VenueLogo } from "@/components/AssetLogo";
import { Picker, type PickerOption } from "@/components/ui/Picker";
import { useUIStore } from "@/lib/store/uiStore";
import { GitHubIcon, REPO_URL, Wordmark } from "@/components/Logo";
import { Icon } from "@/components/ui/Icons";
import { Menu, MenuCheckbox, MenuSection, Segmented, Select } from "@/components/ui/Primitives";
import AlertsMenu from "@/components/AlertsMenu";
import RecordingsMenu from "@/components/RecordingsMenu";
import ExportMenu from "@/components/ExportMenu";
import LayoutMenu from "@/components/LayoutMenu";
import { useLayoutStore } from "@/lib/store/layoutStore";
import { isGridPanelId } from "@/lib/layout/gridPanels";
import { useLocale } from "@/hooks/useLocale";
import { STOCK_GROUP_TEXT, THEME_LABELS } from "@/lib/i18n";

const TIMEFRAMES: { value: Timeframe; label: string }[] = [
  { value: "1m", label: "1m" }, { value: "5m", label: "5m" }, { value: "15m", label: "15m" },
  { value: "30m", label: "30m" }, { value: "1h", label: "1H" }, { value: "4h", label: "4H" },
];

const VENUES: Record<"perpetual" | "spot", { value: Venue; label: string }[]> = {
  perpetual: [
    { value: "binance-futures", label: "Binance" }, { value: "bybit-futures", label: "Bybit" },
    { value: "okx-futures", label: "OKX" }, { value: "hyperliquid", label: "Hyperliquid" },
    { value: "bitget-futures", label: "Bitget" }, { value: "deribit", label: "Deribit" },
    { value: "gate-futures", label: "Gate" },
    { value: "kucoin-futures", label: "KuCoin" },
    { value: "kraken-futures", label: "Kraken" },
    { value: "htx-futures", label: "HTX" },
  ],
  spot: [
    { value: "binance-spot", label: "Binance" }, { value: "coinbase-spot", label: "Coinbase" },
    { value: "okx-spot", label: "OKX" }, { value: "bybit-spot", label: "Bybit" }, { value: "bitget-spot", label: "Bitget" },
    { value: "gate-spot", label: "Gate" },
    { value: "kucoin-spot", label: "KuCoin" },
    { value: "kraken-spot", label: "Kraken" },
    { value: "htx-spot", label: "HTX" },
  ],
};

type MarketChoice = "perpetual" | "spot" | "forex" | "us-perp";
const STOCK_GROUP_ORDER: StockKind[] = ["stock", "etf", "leveraged-etf", "pre-ipo"];
const CRYPTO_DEFAULT = "BTCUSDT";

export default function TopBar() {
  const { locale, toggleLocale, t } = useLocale();
  const { ref: topbarRef } = useFitDensity<HTMLElement>(3);
  const symbol = useSessionStore((s) => s.symbol);
  const venue = useSessionStore((s) => s.venue);
  const marketType = useSessionStore((s) => s.marketType);
  const timeframe = useSessionStore((s) => s.timeframe);
  const setSymbol = useSessionStore((s) => s.setSymbol);
  const setVenue = useSessionStore((s) => s.setVenue);
  const setSelectedVenues = useSessionStore((s) => s.setSelectedVenues);
  const setMarketType = useSessionStore((s) => s.setMarketType);
  const setTimeframe = useSessionStore((s) => s.setTimeframe);
  const theme = useUIStore((s) => s.theme);
  const setTheme = useUIStore((s) => s.setTheme);
  const panels = useUIStore((s) => s.panels);
  const toolProfile = useUIStore((s) => s.toolProfile);
  const setToolProfile = useUIStore((s) => s.setToolProfile);
  const setPanelVisible = useUIStore((s) => s.setPanelVisible);
  const view = useUIStore((s) => s.view);
  const setView = useUIStore((s) => s.setView);
  const aiDrawerOpen = useUIStore((s) => s.aiDrawerOpen);
  const setAiDrawerOpen = useUIStore((s) => s.setAiDrawerOpen);
  const setControlCenterTab = useUIStore((s) => s.setControlCenterTab);
  const layoutMode = useLayoutStore((s) => s.mode);
  const gridLayout = useLayoutStore((s) => s.layout);
  const addGridPanel = useLayoutStore((s) => s.addPanel);
  const removeGridPanel = useLayoutStore((s) => s.removePanel);
  const replaying = useSessionStore((s) => s.replay !== null);

  const PROFILES: { value: ToolProfile; label: string; title: string }[] = [
    { value: "order-flow", label: t("订单流", "Order Flow"), title: t("足迹图、逐笔、CVD 与量能 Z-Score", "Footprint, tape, CVD and volume z-score") },
    { value: "liquidity", label: t("流动性", "Liquidity"), title: t("订单簿、深度曲线、OBI 与挂单/成交热力图", "Order book, depth, imbalance and liquidity heatmap") },
    { value: "volatility", label: t("波动率", "Volatility"), title: t("已实现波动率、量能 Z-Score 与持仓量", "Realized volatility, volume z-score and tape") },
  ];

  const PANEL_ITEMS: { key: keyof PanelVisibility; label: string; hint: string; group: "Chart" | "Studies" | "Sidebar" }[] = [
    { key: "volumeProfile", label: t("当日成交量分布", "Session profile"), hint: t("贴合价位阶梯的成交量分布 Profile", "Volume by price beside the footprint"), group: "Chart" },
    { key: "heatmap", label: t("成交量热力图", "Traded-volume heatmap"), hint: t("按已成交量着色的价位热力图", "Executed volume by price"), group: "Chart" },
    { key: "cvd", label: t("累计 Delta (CVD)", "Cumulative delta"), hint: t("市场 CVD 或全网现货 vs 永续拆分", "CVD, or spot vs perp CVD split"), group: "Studies" },
    { key: "volumeZ", label: t("成交量 Z-Score", "Volume z-score"), hint: t("异常放量与参与度检测", "Unusual participation"), group: "Studies" },
    { key: "openInterest", label: t("持仓量 (OI)", "Open interest"), hint: t("全网聚合持仓与四象限状态机（永续）", "OI with price and regime (perps)"), group: "Studies" },
    { key: "liquidations", label: t("强平与爆仓热力图", "Liquidations"), hint: t("实时爆仓分桶与预估强平热力图（永续）", "Forced closes, or estimated liquidation heatmap (perps)"), group: "Studies" },
    { key: "venues", label: t("跨交易所对比", "Venues"), hint: t("跨所价差、份额与 250ms 领涨滞后", "Price, flow and lead / lag by venue"), group: "Studies" },
    { key: "volatility", label: t("已实现波动率", "Realized volatility"), hint: t("年化 RV、ATR(14) 与 Parkinson", "RV, ATR, Parkinson"), group: "Studies" },
    { key: "depthOfMarket", label: t("市场深度曲线", "Market depth"), hint: t("买卖两侧累计挂单流动性曲线", "Cumulative liquidity curve"), group: "Studies" },
    { key: "orderBook", label: t("订单簿阶梯", "Order book"), hint: t("多档实时深度与流动性墙", "Price ladder"), group: "Sidebar" },
    { key: "obi", label: t("买卖失衡度 OBI", "Book imbalance"), hint: t("盘口失衡仪表与历史曲线", "OBI gauge and history"), group: "Sidebar" },
    { key: "timeSales", label: t("逐笔成交明细", "Time & sales"), hint: t("实时逐笔打印、大单与爆仓交织流", "Executed prints"), group: "Sidebar" },
  ];

  const GROUP_LABEL: Record<"Chart" | "Studies" | "Sidebar", string> = {
    Chart: t("主图叠加", "Chart"),
    Studies: t("下方量化副图", "Studies"),
    Sidebar: t("右侧盘口栏", "Sidebar"),
  };

  const isForex = marketType === "forex";
  const isStock = isStockSymbol(symbol);
  const market: MarketChoice = isStock ? "us-perp" : marketType;
  const METAL_PREFIX = "metal:";

  const coinOption = (asset: (typeof ALL_ASSETS)[number], kind: "perpetual" | "spot"): PickerOption<string> => {
    const value = `${asset.base}USDT`;
    const venues = venuesWithData(value, kind).length;
    return {
      value,
      label: asset.kind === "metal" ? `${asset.base}/USDT` : value,
      sub: asset.name,
      keywords: `${asset.base} ${asset.name} ${asset.base}USD${asset.kind === "metal" ? ` ${asset.base}SD` : ""}`,
      icon: <AssetLogo symbol={value} size={22} />,
      group: asset.kind === "metal" ? t("贵金属永续", "Metals") : t("加密货币", "Crypto"),
      trailing: t(`${venues} 家所`, `${venues} venue${venues === 1 ? "" : "s"}`),
    };
  };

  const stockOptions = (): PickerOption<string>[] =>
    STOCK_GROUP_ORDER.flatMap((kind) =>
      STOCK_LISTINGS.filter((stock) => stock.kind === kind).map((stock) => {
        const value = stockSymbol(stock.ticker);
        const venues = Object.keys(stock.venues).length;
        return {
          value,
          label: stock.ticker,
          sub: stock.name || (kind === "pre-ipo" ? t("Pre-IPO 永续", "Pre-IPO perpetual") : t("美股永续", "US perpetual")),
          keywords: `${stock.ticker} ${stock.name} ${stock.ticker}USDT ${STOCK_GROUP_LABEL[kind]} ${STOCK_GROUP_TEXT["zh-CN"][kind]}`,
          icon: <AssetLogo symbol={value} size={22} />,
          group: STOCK_GROUP_TEXT[locale][kind],
          trailing: t(`${venues} 家所`, `${venues} venue${venues === 1 ? "" : "s"}`),
        };
      })
    );

  const instrumentOptions: PickerOption<string>[] = isStock
    ? stockOptions()
    : isForex
      ? [
          ...FOREX_SYMBOLS.map((pair) => ({
            value: pair,
            label: pair,
            sub: FOREX_GROUPS[pair] === "Majors" ? t("直盘主流", "Major") : t("交叉 / 异域盘", "Cross / exotic"),
            icon: <AssetLogo symbol={pair} size={22} />,
            group: FOREX_GROUPS[pair] === "Majors" ? t("外汇直盘", "FX majors") : t("外汇交叉盘", "FX crosses & exotics"),
          })),
          ...METALS.map((metal) => ({
            value: `${METAL_PREFIX}${metal.base}USDT`,
            label: `${metal.base}/USD`,
            sub: `${metal.name} · ${t("永续真实订单流", "perpetual order flow")}`,
            keywords: `${metal.base} ${metal.name} ${metal.base}USD ${metal.base}USDT ${metal.base}SD`,
            icon: <AssetLogo symbol={`${metal.base}USDT`} size={22} />,
            group: t("贵金属", "Metals"),
            trailing: t(`${metal.perp.length} 家所`, `${metal.perp.length} venues`),
          })),
        ]
      : ALL_ASSETS.filter((asset) => venuesWithData(`${asset.base}USDT`, marketType).length > 0).map((asset) =>
          coinOption(asset, marketType === "spot" ? "spot" : "perpetual")
        );

  const venueOptions = marketType === "perpetual" || marketType === "spot" ? VENUES[marketType] : [];
  const aggregateValue: VenueSelection = marketType === "perpetual" ? "all-perps" : "all-spot";
  const aggregateFor = (sym: string) =>
    venueOptions.filter((v) => venueSupports(v.value, sym, marketType)).map((v) => v.value);

  const chooseSymbol = (next: string) => {
    if (next.startsWith(METAL_PREFIX)) {
      const metal = next.slice(METAL_PREFIX.length);
      setMarketType("perpetual");
      setSymbol(metal);
      setVenue("all-perps");
      setSelectedVenues([...venuesWithData(metal, "perpetual")]);
      return;
    }
    setSymbol(next);
    if (isForex) return;
    if (venue === aggregateValue) setSelectedVenues(aggregateFor(next));
    else if (!venueSupports(venue as Venue, next, marketType)) {
      const fallback = venueOptions.find((v) => venueSupports(v.value, next, marketType));
      if (fallback) setVenue(fallback.value);
    }
  };

  const venueLabel = (v: Venue) => [...VENUES.perpetual, ...VENUES.spot].find((o) => o.value === v)?.label ?? v;
  const singleVenue = !isForex && venue !== "all-perps" && venue !== "all-spot" ? (venue as Venue) : null;
  const marketBlocked = (target: "perpetual" | "spot"): string | undefined => {
    const coin = isStock ? CRYPTO_DEFAULT : symbol;
    if (!singleVenue || market === target) return undefined;
    const kind = target === "spot" ? t("现货", "spot") : t("永续", "perpetual");
    const counterpart = venueForMarket(singleVenue, target);
    if (!counterpart) return t(`${venueLabel(singleVenue)} 暂无${kind}市场`, `${venueLabel(singleVenue)} has no ${kind} market`);
    if (!venueSupports(counterpart, coin, target)) return t(`${venueLabel(singleVenue)} 未上线 ${coin.replace(/USDT$/, "")} ${kind}`, `${venueLabel(singleVenue)} has no ${coin.replace(/USDT$/, "")} ${kind} market`);
    return undefined;
  };
  const perpBlocked = marketBlocked("perpetual");
  const spotBlocked = marketBlocked("spot");

  const otherMarketOnly =
    isStock
      ? []
      : marketType === "spot"
        ? VENUES.perpetual.filter((v) => !venueForMarket(v.value, "spot"))
        : marketType === "perpetual"
          ? VENUES.spot.filter((v) => !venueForMarket(v.value, "perpetual"))
          : [];

  const venuePickerOptions: PickerOption<VenueSelection>[] = [
    {
      value: aggregateValue,
      label: isStock ? t("全网美股永续聚合", "All US perps") : marketType === "perpetual" ? t("全网永续聚合", "All perps") : t("全网现货聚合", "All spot"),
      sub: t(`多所聚合 · ${aggregateFor(symbol).length} 家交易所`, `Aggregated · ${aggregateFor(symbol).length} venues`),
      icon: <VenueLogo venue={aggregateValue} size={20} />,
    },
    ...venueOptions.map((v) => ({
      value: v.value as VenueSelection,
      label: isStock && v.value === "hyperliquid" ? "Hyperliquid (xyz)" : v.label,
      sub: venueSupports(v.value, symbol, marketType)
        ? isStock
          ? t("美股永续合约", "US stock perpetual")
          : marketType === "perpetual"
            ? t("永续合约", "Perpetual")
            : t("现货市场", "Spot")
        : t(`未上线 ${displaySymbol(symbol)}`, `No ${displaySymbol(symbol)} market`),
      disabled: !venueSupports(v.value, symbol, marketType),
      icon: <VenueLogo venue={v.value} size={20} />,
    })),
    ...otherMarketOnly.map((v) => ({
      value: v.value as VenueSelection,
      label: v.label,
      sub: marketType === "spot" ? t("仅支持永续", "Perpetuals only") : t("仅支持现货", "Spot only"),
      disabled: true,
      icon: <VenueLogo venue={v.value} size={20} />,
    })),
  ];

  const chooseVenue = (next: VenueSelection) => {
    setVenue(next);
    if (next === aggregateValue) {
      setSelectedVenues(aggregateFor(symbol));
    }
  };

  return (
    <header className="topbar" ref={topbarRef}>
      <Link className="brand" href="/" aria-label="orderflow home">
        <Wordmark size={28} />
      </Link>

      <fieldset className="topbar-market" disabled={replaying} title={replaying ? t("请先退出回放再切换市场", "Exit the replay to change the market") : undefined}>
        <div className="topbar-group">
          <Segmented<MarketChoice>
            value={market}
            onChange={(next) => {
              if (next === market) return;
              if (next === "us-perp") {
                setMarketType("perpetual");
                setSymbol(DEFAULT_STOCK_SYMBOL);
                setVenue("all-perps");
                setSelectedVenues([...stockVenues(DEFAULT_STOCK_SYMBOL)]);
                return;
              }
              setMarketType(next);
              if (next === "forex") setSymbol("EUR/USD");
              else if (isForex || isStock || venuesWithData(symbol, next).length === 0) {
                setSymbol(CRYPTO_DEFAULT);
                const aggregate = next === "perpetual" ? "all-perps" : "all-spot";
                if (venue === "all-perps" || venue === "all-spot") setSelectedVenues(venuesForSelection(aggregate, next, CRYPTO_DEFAULT));
                else if (isStock && next === "perpetual" && !venueSupports(venue as Venue, CRYPTO_DEFAULT, next)) {
                  setVenue(aggregate);
                  setSelectedVenues(venuesForSelection(aggregate, next, CRYPTO_DEFAULT));
                }
              }
            }}
            options={[
              { value: "perpetual", label: t("永续", "Perp"), title: perpBlocked ?? t("加密货币永续合约", "Crypto perpetual futures"), disabled: !!perpBlocked },
              { value: "spot", label: t("现货", "Spot"), title: spotBlocked ?? t("加密货币现货", "Crypto spot"), disabled: !!spotBlocked },
              { value: "forex", label: t("外汇", "FX"), title: t("OANDA 外汇货币对与贵金属", "Foreign exchange") },
              { value: "us-perp", label: t("美股永续", "US Perp"), title: t("95 支美股、ETF 与 Pre-IPO 全天候永续合约", "US stock and ETF perpetuals, traded around the clock") },
            ]}
            ariaLabel={t("市场类别", "Market")}
          />
        </div>

        <div className="topbar-group">
          <Picker
            searchable
            className="instrument-picker"
            value={symbol}
            options={instrumentOptions}
            onChange={chooseSymbol}
            ariaLabel={t("交易标的", "Instrument")}
            width={300}
          />
          {!isForex && (
            <Picker
              value={venue}
              options={venuePickerOptions}
              onChange={chooseVenue}
              ariaLabel={t("交易所", "Venue")}
              width={260}
            />
          )}
        </div>

        <div className="topbar-group">
          <Segmented accent value={timeframe} onChange={setTimeframe} options={TIMEFRAMES} ariaLabel={t("K 线周期", "Candle interval")} />
        </div>
      </fieldset>

      <div className="topbar-spacer" />

      <div className="topbar-group">
        <Segmented
          value={view}
          onChange={setView}
          ariaLabel={t("主视图", "View")}
          options={[
            { value: "terminal", label: <span className="view-switch-label"><Icon.Footprint /><span className="hide-compact">{t("主终端", "Terminal")}</span></span>, title: t("足迹图、订单簿、逐笔与量化副图", "Footprint, book, tape and studies") },
            { value: "klines", label: <span className="view-switch-label"><Icon.History /><span className="hide-compact">{t("历史 K 线", "K-Lines")}</span></span>, title: t("历史 K 线图、多周期缩放、本地 KVP .bin 离线缓存与 CSV 导出", "Historical K-Line chart with local KVP .bin cache and multi-timeframe analysis") },
            { value: "surfaces", label: <span className="view-switch-label"><Icon.Box /><span className="hide-compact">{t("3D 曲面", "3D Surfaces")}</span></span>, title: t("3D 流动性、强平、资金费率与持仓曲面", "Liquidity, liquidation, funding and OI surfaces in 3D") },
          ]}
        />
      </div>

      <div className="topbar-group topbar-tools">
        <button
          type="button"
          className={`ui-button ${aiDrawerOpen ? "is-primary" : ""}`}
          onClick={() => setAiDrawerOpen(!aiDrawerOpen)}
          data-hint={t("AI 实时订单流盘口研判与大模型配置", "AI Order Flow Analysis & LLM Settings")}
        >
          <Icon.Sparkles />
          <span className="hide-compact">{t("AI 诊断", "AI")}</span>
        </button>
        <button
          type="button"
          className="ui-button"
          onClick={() => setControlCenterTab("localdata")}
          data-hint={t("下载历史 K 线 (.bin) 与逐笔 (.vtk) 到本地 / 挂载 KVP 数据目录", "Download Historical K-Lines & Ticks Locally / KVP Storage")}
        >
          <Icon.Database />
          <span className="hide-compact">{t("本地数据", "Local Data")}</span>
        </button>
        <button
          type="button"
          className="ui-button"
          onClick={() => setControlCenterTab("datasources")}
          data-hint={t("12 大数据源网关并发测速 / Finnhub Key / 自动更新", "Data Sources Probe & Auto Updater")}
        >
          <Icon.Server />
          <span className="hide-compact">{t("控制中心", "Center")}</span>
        </button>
        <AlertsMenu />
        <RecordingsMenu />
        <ExportMenu />
      </div>

      <div className="topbar-group">
        {layoutMode === "classic" && view === "terminal" && <Segmented value={toolProfile} onChange={setToolProfile} options={PROFILES} ariaLabel={t("工作区预设", "Workspace")} />}
        <LayoutMenu />
        <Menu hint={t("面板开关", "Panels")} label={<><Icon.Layout /><span className="hide-compact">{t("面板", "Panels")}</span></>}>
          {(["Chart", "Studies", "Sidebar"] as const).map((group) => (
            <MenuSection key={group} title={GROUP_LABEL[group]}>
              {PANEL_ITEMS.filter((item) => item.group === group).map((item) => (
                <MenuCheckbox
                  key={item.key}
                  checked={layoutMode === "grid" && isGridPanelId(item.key) ? gridLayout.some((g) => g.i === item.key) : panels[item.key]}
                  onChange={(checked) => {
                    if (layoutMode === "grid" && isGridPanelId(item.key)) {
                      if (checked) addGridPanel(item.key);
                      else removeGridPanel(item.key);
                    } else setPanelVisible(item.key, checked);
                  }}
                  label={item.label}
                  hint={item.hint}
                />
              ))}
            </MenuSection>
          ))}
        </Menu>
        <Select className="theme-select" value={theme} onChange={(e) => setTheme(e.target.value as Theme)} aria-label={t("界面主题", "Theme")}>
          {THEME_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {THEME_LABELS[locale][option.value]}
            </option>
          ))}
        </Select>
        <button
          type="button"
          className="ui-button"
          onClick={toggleLocale}
          data-hint={t("切换中 / 英文界面", "Switch Chinese / English")}
          aria-label={t("切换语言", "Toggle language")}
        >
          <Icon.Globe />
          <span>{locale === "zh-CN" ? "中" : "EN"}</span>
        </button>
      </div>

      <a
        className="ui-button contribute-button is-primary"
        href={REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t("访问 GitHub 仓库", "GitHub Repository")}
        data-hint={t("GitHub 仓库", "GitHub Repository")}
      >
        <GitHubIcon size={15} />
        <span className="contribute-label">GitHub</span>
      </a>
      <span className="topbar-break" aria-hidden />
    </header>
  );
}
