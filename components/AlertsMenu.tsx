"use client";

import React, { useEffect, useState } from "react";
import { useAlertStore } from "@/lib/store/alertStore";
import { notificationState, requestNotifications, unlockAudio, type NotificationState } from "@/lib/alerts/delivery";
import type { AlertRuleId } from "@/lib/engine/alerts";
import { AlertCard } from "@/components/AlertCard";
import { Icon } from "@/components/ui/Icons";
import { Menu, MenuCheckbox, MenuSection, Segmented } from "@/components/ui/Primitives";
import { useSessionStore } from "@/lib/session/SessionContext";
import { useLocale } from "@/hooks/useLocale";
import { ALERT_RULE_TEXT } from "@/lib/i18n";

const RULE_ORDER: { id: AlertRuleId; perpOnly?: boolean }[] = [
  { id: "vwapCross" },
  { id: "valueAreaCross" },
  { id: "volumeZ" },
  { id: "stackedImbalance" },
  { id: "blockPrint" },
  { id: "cvdDivergence" },
  { id: "liquidation", perpOnly: true },
  { id: "absorption" },
  { id: "iceberg" },
];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="menu-row menu-row-indent">
      <span>{label}</span>
      {children}
    </div>
  );
}

export default function AlertsMenu() {
  const { t } = useLocale();
  const unread = useAlertStore((s) => s.unread);
  const enabled = useAlertStore((s) => Object.values(s.settings.rules).filter(Boolean).length);
  return (
    <Menu
      hint={unread > 0 ? `${t("预警", "Alerts")} · ${unread} ${t("条未读", "new")}` : t("智能预警", "Alerts")}
      buttonClassName={enabled ? "has-alerts" : ""}
      label={
        <>
          {enabled ? <Icon.BellRing /> : <Icon.Bell />}
          <span className="hide-compact">{t("预警", "Alerts")}</span>
          {unread > 0 && <span className="chip-count">{unread > 99 ? "99+" : unread}</span>}
        </>
      }
    >
      <AlertsMenuBody />
    </Menu>
  );
}

function AlertsMenuBody() {
  const { locale, t } = useLocale();
  const settings = useAlertStore((s) => s.settings);
  const log = useAlertStore((s) => s.log);
  const setRule = useAlertStore((s) => s.setRule);
  const setSetting = useAlertStore((s) => s.setSetting);
  const markRead = useAlertStore((s) => s.markRead);
  const clear = useAlertStore((s) => s.clear);
  const marketType = useSessionStore((s) => s.marketType);
  const [permission, setPermission] = useState<NotificationState>("default");

  useEffect(() => {
    markRead();
    const id = setTimeout(() => setPermission(notificationState()), 0);
    return () => clearTimeout(id);
  }, [markRead, log.length]);

  const toggleRule = (id: AlertRuleId, on: boolean) => {
    setRule(id, on);
    if (on && settings.sound) unlockAudio();
  };

  return (
    <div className="alerts-menu">
      <MenuSection title={t("9 大微观结构预警规则", "Rules")}>
        {RULE_ORDER.filter((r) => !r.perpOnly || marketType === "perpetual").map((rule) => {
          const text = ALERT_RULE_TEXT[locale][rule.id];
          return (
            <React.Fragment key={rule.id}>
              <MenuCheckbox
                checked={settings.rules[rule.id]}
                onChange={(v) => toggleRule(rule.id, v)}
                label={text.label}
                hint={text.hint}
              />
              {rule.id === "volumeZ" && settings.rules.volumeZ && (
                <Row label={t("触发阈值", "Threshold")}>
                  <Segmented
                    size="xs"
                    value={settings.volumeZThreshold}
                    onChange={(v) => setSetting("volumeZThreshold", v)}
                    options={[2, 3, 4].map((n) => ({ value: n, label: `${n}σ` }))}
                    ariaLabel={t("成交量 Z 阈值", "Volume z threshold")}
                  />
                </Row>
              )}
              {rule.id === "blockPrint" && settings.rules.blockPrint && (
                <Row label={t("相对均笔倍数", "Size vs average")}>
                  <Segmented
                    size="xs"
                    value={settings.blockPrintRatio}
                    onChange={(v) => setSetting("blockPrintRatio", v)}
                    options={[10, 20, 50, 100].map((n) => ({ value: n, label: `${n}×` }))}
                    ariaLabel={t("机构大单倍数", "Block print size")}
                  />
                </Row>
              )}
              {rule.id === "liquidation" && settings.rules.liquidation && (
                <Row label={t("最小强平金额", "Minimum")}>
                  <Segmented
                    size="xs"
                    value={settings.liquidationNotional}
                    onChange={(v) => setSetting("liquidationNotional", v)}
                    options={[
                      { value: 100_000, label: "$100K" },
                      { value: 250_000, label: "$250K" },
                      { value: 1_000_000, label: "$1M" },
                    ]}
                    ariaLabel={t("最小爆仓金额", "Minimum liquidation notional")}
                  />
                </Row>
              )}
            </React.Fragment>
          );
        })}
        <Row label={t("重复触发冷却", "Repeat cooldown")}>
          <Segmented
            size="xs"
            value={settings.cooldownSec}
            onChange={(v) => setSetting("cooldownSec", v)}
            options={[10, 30, 60, 300].map((n) => ({ value: n, label: n < 60 ? `${n}s` : `${n / 60}m` }))}
            ariaLabel={t("预警冷却间隔", "Cooldown between repeats of the same alert")}
          />
        </Row>
      </MenuSection>

      <MenuSection title={t("通知方式", "Delivery")}>
        <MenuCheckbox
          checked={settings.sound}
          onChange={(v) => {
            setSetting("sound", v);
            if (v) unlockAudio();
          }}
          label={t("声音提示", "Sound")}
          hint={t("买方信号音调上扬，卖方信号音调下沉", "Short chime; pitch rises for buy-side alerts")}
        />
        <MenuCheckbox
          checked={settings.notifications && permission === "granted"}
          onChange={async (v) => {
            if (!v) return setSetting("notifications", false);
            const state = await requestNotifications();
            setPermission(state);
            setSetting("notifications", state === "granted");
          }}
          label={t("系统桌面通知", "Browser notifications")}
          hint={
            permission === "denied"
              ? t("已被拒绝，请在浏览器或系统通知设置中允许", "Blocked — allow notifications for this site in the browser")
              : permission === "unsupported"
                ? t("当前运行环境不支持系统通知", "Not supported in this browser")
                : t("窗口最小化或切后台时推送提醒并保持实时流运行", "When the terminal isn't focused; keeps the feed running in a hidden tab")
          }
        />
      </MenuSection>

      <MenuSection title={t("近期触发记录", "Recent")}>
        {log.length === 0 ? (
          <div className="menu-empty">{t("暂无触发记录，开启上方规则即可实时监听。", "No alerts yet.")}</div>
        ) : (
          <div className="alert-log">
            {log.slice(0, 12).map((a) => (
              <AlertCard key={a.id} alert={a} variant="log" />
            ))}
          </div>
        )}
      </MenuSection>
      {log.length > 0 && (
        <div className="menu-footer">
          <button type="button" className="ui-button chip" onClick={clear}>
            {t("清空记录", "Clear log")}
          </button>
        </div>
      )}
    </div>
  );
}
