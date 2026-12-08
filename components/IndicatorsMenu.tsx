"use client";

import { DEFAULT_INDICATORS, useUIStore, type IndicatorSettings } from "@/lib/store/uiStore";
import { Icon } from "@/components/ui/Icons";
import { Menu, MenuCheckbox, MenuSection, Segmented } from "@/components/ui/Primitives";
import { useLocale } from "@/hooks/useLocale";

const SWATCHES = [null, "#a68bff", "#4f8cff", "#2fd897", "#ff9f43", "#ff5c74", "#f2f3f5"] as const;

function Swatches({
  value,
  onChange,
  label,
  fallback,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  label: string;
  fallback: string;
}) {
  const { t } = useLocale();
  return (
    <div className="menu-row">
      <span>{label}</span>
      <div className="swatches" role="radiogroup" aria-label={label}>
        {SWATCHES.map((color) => (
          <button
            key={color ?? "theme"}
            type="button"
            role="radio"
            aria-checked={value === color}
            aria-label={color ?? t("主题默认", "Theme default")}
            title={color ?? t("主题默认", "Theme default")}
            className={`swatch ${value === color ? "is-active" : ""} ${color === null ? "is-theme" : ""}`}
            style={{ background: color ?? fallback }}
            onClick={() => onChange(color)}
          />
        ))}
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="menu-row">
      <span>{label}</span>
      {children}
    </div>
  );
}

export default function IndicatorsMenu() {
  const { t } = useLocale();
  const ind = useUIStore((s) => s.indicators);
  const set = useUIStore((s) => s.setIndicator);
  const reset = useUIStore((s) => s.resetIndicators);
  const toggle = (key: keyof IndicatorSettings, label: string, hint?: string) => (
    <MenuCheckbox checked={Boolean(ind[key])} onChange={(v) => set(key, v as never)} label={label} hint={hint} />
  );
  const changed = (Object.keys(DEFAULT_INDICATORS) as (keyof IndicatorSettings)[]).filter(
    (key) => ind[key] !== DEFAULT_INDICATORS[key]
  ).length;

  return (
    <Menu
      buttonClassName="chip"
      label={
        <>
          <Icon.Sliders />
          {t("指标设置", "Indicators")}
          {changed > 0 && <span className="chip-count">{changed}</span>}
        </>
      }
    >
      <div className="indicators-menu">
        <MenuSection title="VWAP">
          {toggle("vwap", t("当日 VWAP", "Session VWAP"), t("成交量加权平均价格轨迹", "Volume-weighted average price"))}
          {toggle("vwapBands", t("标准差通道", "Deviation bands"), t("VWAP ±1σ 与 ±2σ 偏离带", "±1σ and ±2σ around VWAP"))}
          <Swatches label={t("线条颜色", "Colour")} value={ind.vwapColor} onChange={(v) => set("vwapColor", v)} fallback="var(--vwap)" />
        </MenuSection>

        <MenuSection title={t("会话结构", "Session")}>
          {toggle("sessionPoc", t("当日控制点 POC", "Point of control"), t("当前会话成交量最密集的价位", "Highest-volume price of the session"))}
          {toggle("valueArea", t("价值区 (VAH / VAL)", "Value area"), t("价值区上下沿参考线与阴影区", "VAH / VAL lines and shading"))}
          <Row label={t("价值区覆盖比例", "Value area size")}>
            <Segmented
              size="xs"
              value={ind.valueAreaPct}
              onChange={(v) => set("valueAreaPct", v)}
              options={[{ value: 0.6, label: "60%" }, { value: 0.7, label: "70%" }, { value: 0.8, label: "80%" }]}
              ariaLabel={t("价值区比例", "Value area size")}
            />
          </Row>
          {toggle("sessionHighLow", t("当日最高 / 最低价线", "Session high / low"))}
          <Swatches label={t("POC 颜色", "POC colour")} value={ind.pocColor} onChange={(v) => set("pocColor", v)} fallback="var(--poc)" />
        </MenuSection>

        <MenuSection title={t("足迹图", "Footprint")}>
          {toggle("imbalances", t("单价位失衡高亮", "Imbalance highlights"), t("买/卖一方显著占优时加粗高亮", "Bold bid/ask when one side dominates"))}
          <Row label={t("失衡倍数阈值", "Imbalance ratio")}>
            <Segmented
              size="xs"
              value={ind.imbalanceRatio}
              onChange={(v) => set("imbalanceRatio", v)}
              options={[{ value: 2, label: "2×" }, { value: 2.5, label: "2.5×" }, { value: 3, label: "3×" }, { value: 4, label: "4×" }]}
              ariaLabel={t("失衡倍数", "Imbalance ratio")}
            />
          </Row>
          {toggle("stackedImbalances", t("连续堆叠失衡区", "Stacked imbalances"), t("连续多档同方向失衡水平标记", "Consecutive imbalanced levels"))}
          <Row label={t("最少连续档位", "Min stacked levels")}>
            <Segmented
              size="xs"
              value={ind.stackedLevels}
              onChange={(v) => set("stackedLevels", v)}
              options={[2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }))}
              ariaLabel={t("最少堆叠档位", "Minimum stacked levels")}
            />
          </Row>
          {toggle("candlePoc", t("单 K 线 POC 金框", "Candle POC"), t("勾勒每根 K 线成交最大档位", "Outline each candle's busiest level"))}
          {toggle("ohlcStrip", t("K 线 OHLC 侧柱", "Candle OHLC strip"))}
          {toggle("summaryRows", t("底部统计摘要行", "Summary rows"), t("展示每根 K 线的成交量、Delta、CVD 与笔数", "Volume, delta, CVD and trades per candle"))}
          {toggle("lastPrice", t("最新成交价水平线", "Last price line"))}
        </MenuSection>

        <MenuSection title={t("大单与爆仓气泡", "Bubbles")}>
          {toggle("bigTrades", t("大单气泡", "Big prints"), t("按名义金额大小绘制大额主动成交", "Large executed trades, sized by notional"))}
          <Row label={t("大单最小倍数", "Minimum size")}>
            <Segmented
              size="xs"
              value={ind.bigTradeRatio}
              onChange={(v) => set("bigTradeRatio", v)}
              options={[5, 10, 20, 50].map((n) => ({ value: n, label: `${n}×` }))}
              ariaLabel={t("大单相对均笔最小倍数", "Minimum big print size versus the average print")}
            />
          </Row>
          {toggle("liquidations", t("强平爆仓圆环", "Liquidations"), t("永续合约强平单圆环标注（按名义金额缩放）", "Forced closes, ringed, sized by notional (perps)"))}
          {toggle("venueBadges", t("交易所徽章", "Venue logos"), t("多所聚合时在气泡上显示来源交易所图标", "Show which exchange each bubble came from (multi-venue)"))}
        </MenuSection>

        <MenuSection title={t("微观结构探测", "Microstructure")}>
          {toggle("absorption", t("被动限价吸收 (ABS)", "Absorption"), t("巨量主动吃单但价格未被穿透的关键位", "Heavy aggressive volume at a price that held"))}
          {toggle("icebergs", t("机构冰山单 (Iceberg)", "Icebergs"), t("成交超显示挂单后持续自动补单的价位", "A level that kept refilling after trading through its size"))}
        </MenuSection>

        <MenuSection title={t("历史交易日参考位", "Prior sessions")}>
          {toggle("priorDay", t("前日关键位 (pPOC/VAH/VAL)", "Previous day levels"), t("昨日 UTC 交易日控制点、价值区与 VWAP", "Yesterday's POC, VAH, VAL and VWAP (UTC day)"))}
          {toggle("nakedPocs", t("近 7 日未回补裸 POC (nPOC)", "Naked POCs"), t("历史尚未被价格回测触及的 POC 磁吸位", "Earlier days' POCs that price has not traded back to"))}
        </MenuSection>

        <div className="menu-footer">
          <button type="button" className="ui-button chip" onClick={reset} disabled={!changed}>
            {t("恢复默认设置", "Reset to defaults")}
          </button>
        </div>
      </div>
    </Menu>
  );
}
