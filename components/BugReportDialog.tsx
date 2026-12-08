"use client";

import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/Primitives";
import { SITE } from "@/lib/site";
import { useLocale } from "@/hooks/useLocale";

const DISMISSED_KEY = "oft-bug-report-dialog-dismissed";
const ISSUE_URL = `${SITE.repo}/issues/new`;

const listeners = new Set<() => void>();
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === "true";
  } catch {
    return true;
  }
}

export default function BugReportDialog() {
  const { t } = useLocale();
  const dismissed = useSyncExternalStore(subscribe, readDismissed, () => true);

  const dismiss = () => {
    try {
      window.localStorage.setItem(DISMISSED_KEY, "true");
    } catch {
      /* ignore */
    }
    listeners.forEach((listener) => listener());
  };

  if (dismissed) return null;

  return (
    <div
      className="bug-dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <section className="bug-dialog" role="dialog" aria-modal="true" aria-labelledby="bug-dialog-title">
        <div className="bug-dialog-icon">!</div>
        <div className="bug-dialog-copy">
          <div className="ui-eyebrow">{t("欢迎使用 Order Flow 量化终端 v2.8", "Welcome to Order Flow Terminal v2.8")}</div>
          <h2 id="bug-dialog-title">{t("反馈问题与改进建议", "Want to report a bug?")}</h2>
          <p>
            {t(
              "本终端直连 10 家主流交易所实时 WebSocket，支持加密货币、美股永续、外汇与 AI 盘口研判。若遇到数据异常欢迎提交 Issue。",
              "Tell us what went wrong so we can make the market data experience better."
            )}
          </p>
          <div className="bug-dialog-actions">
            <a className="ui-button is-active" href={ISSUE_URL} target="_blank" rel="noreferrer" onClick={dismiss}>
              {t("前往 GitHub 反馈", "Raise an issue")}
            </a>
          </div>
          <Button className="bug-dialog-later" onClick={dismiss}>
            {t("知道了，不再提示", "Maybe later")}
          </Button>
        </div>
      </section>
    </div>
  );
}
