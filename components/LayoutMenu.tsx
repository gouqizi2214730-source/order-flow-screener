"use client";

import { useState } from "react";
import { useLayoutStore, MAX_SAVED_LAYOUTS } from "@/lib/store/layoutStore";
import { GRID_PRESETS } from "@/lib/layout/gridPanels";
import { Icon } from "@/components/ui/Icons";
import { Menu, MenuSection, Segmented } from "@/components/ui/Primitives";
import { useLocale } from "@/hooks/useLocale";
import { GRID_PRESET_TEXT } from "@/lib/i18n";

export default function LayoutMenu() {
  const { locale, t } = useLocale();
  const mode = useLayoutStore((s) => s.mode);
  const editing = useLayoutStore((s) => s.editing);
  const saved = useLayoutStore((s) => s.saved);
  const activeId = useLayoutStore((s) => s.activeId);
  const dirty = useLayoutStore((s) => s.dirty);
  const setMode = useLayoutStore((s) => s.setMode);
  const setEditing = useLayoutStore((s) => s.setEditing);
  const applyPreset = useLayoutStore((s) => s.applyPreset);
  const saveAs = useLayoutStore((s) => s.saveAs);
  const saveActive = useLayoutStore((s) => s.saveActive);
  const load = useLayoutStore((s) => s.load);
  const remove = useLayoutStore((s) => s.remove);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const active = saved.find((s) => s.id === activeId);
  const isGrid = mode === "grid";

  const submit = () => {
    if (!name.trim()) return setError(t("请先输入布局名称", "Give the layout a name"));
    const exists = saved.some((s) => s.name.toLowerCase() === name.trim().toLowerCase());
    if (!exists && saved.length >= MAX_SAVED_LAYOUTS) {
      return setError(t(`最多保存 ${MAX_SAVED_LAYOUTS} 套布局，请先删除旧布局`, `Up to ${MAX_SAVED_LAYOUTS} layouts; delete one first`));
    }
    saveAs(name);
    setName("");
    setError(null);
  };

  return (
    <Menu
      hint={t("工作区布局", "Layout")}
      label={
        <>
          <Icon.Grid />
          <span className="hide-compact">{isGrid ? (active ? active.name : t("自由网格", "Grid")) : t("布局", "Layout")}</span>
          {isGrid && dirty && <span className="layout-dirty" aria-label={t("有未保存修改", "Unsaved changes")} />}
        </>
      }
    >
      <div className="layout-menu">
        <div className="layout-menu-row">
          <Segmented
            size="xs"
            value={mode}
            onChange={setMode}
            options={[
              { value: "classic", label: t("经典分栏", "Classic"), title: t("固定结构终端布局", "Fixed terminal layout") },
              { value: "grid", label: t("自由网格", "Grid"), title: t("拖拽缩放自定义面板排布", "Your own arrangement of panels") },
            ]}
            ariaLabel={t("布局模式", "Layout mode")}
          />
          {isGrid && (
            <button type="button" className={`ui-button chip ${editing ? "is-active" : ""}`} onClick={() => setEditing(!editing)}>
              {editing ? t("完成编辑", "Done editing") : t("编辑布局", "Edit layout")}
            </button>
          )}
        </div>

        {isGrid && (
          <>
            <MenuSection title={t("从内置预设开始", "Start from a preset")}>
              <div className="layout-presets">
                {GRID_PRESETS.map((preset) => {
                  const pt = GRID_PRESET_TEXT[locale][preset.id] ?? { name: preset.name, description: preset.description };
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className="layout-preset"
                      onClick={() => applyPreset(preset.id)}
                      title={`${pt.description}`}
                    >
                      <PresetThumb layout={preset.layout} />
                      <span>{pt.name}</span>
                    </button>
                  );
                })}
              </div>
            </MenuSection>

            <MenuSection title={`${t("已保存布局", "Saved layouts")} · ${saved.length}/${MAX_SAVED_LAYOUTS}`}>
              {saved.length === 0 && (
                <div className="layout-empty">
                  {t("将当前拖拽好的面板网格保存为方案，方便一键切换。", "Save the current grid to switch back to it later.")}
                </div>
              )}
              {saved.map((entry) => (
                <div key={entry.id} className={`layout-saved ${entry.id === activeId ? "is-active" : ""}`}>
                  <button type="button" className="layout-saved-load" onClick={() => load(entry.id)}>
                    <PresetThumb layout={entry.layout} />
                    <span className="layout-saved-name">{entry.name}</span>
                    {entry.id === activeId && <small>{dirty ? t("已修改", "edited") : t("使用中", "in use")}</small>}
                  </button>
                  <button
                    type="button"
                    className="layout-saved-delete"
                    aria-label={`${t("删除", "Delete")} ${entry.name}`}
                    title={t("删除", "Delete")}
                    onClick={() => remove(entry.id)}
                  >
                    <Icon.Close />
                  </button>
                </div>
              ))}
              {active && dirty && (
                <button type="button" className="ui-button chip is-primary layout-update" onClick={saveActive}>
                  {t(`保存修改至“${active.name}”`, `Save changes to “${active.name}”`)}
                </button>
              )}
            </MenuSection>

            <form
              className="layout-save"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <input
                value={name}
                maxLength={32}
                placeholder={t("输入新布局名称", "Name this layout")}
                aria-label={t("布局名称", "Layout name")}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(null);
                }}
              />
              <button type="submit" className="ui-button chip">
                {t("另存为", "Save as")}
              </button>
            </form>
            {error && <div className="layout-error">{error}</div>}
            <div className="layout-footnote">
              {t("布局自动缓存在本地，重启终端后保持不变。", "Layouts are stored locally. Your current grid is kept automatically.")}
            </div>
          </>
        )}
      </div>
    </Menu>
  );
}

function PresetThumb({ layout }: { layout: readonly { i: string; x: number; y: number; w: number; h: number }[] }) {
  const rows = Math.max(24, ...layout.map((item) => item.y + item.h));
  return (
    <svg className="layout-thumb" viewBox={`0 0 12 ${rows}`} preserveAspectRatio="none" aria-hidden>
      {layout.map((item) => (
        <rect
          key={item.i}
          x={item.x + 0.25}
          y={item.y + 0.4}
          width={item.w - 0.5}
          height={item.h - 0.8}
          rx={0.6}
          className={item.i === "footprint" ? "is-main" : ""}
        />
      ))}
    </svg>
  );
}
