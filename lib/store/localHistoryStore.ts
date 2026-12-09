"use client";

import { create } from "zustand";
import type { FootprintCandle, Timeframe } from "@/lib/types/market";
import type { HistoricalInterval } from "@/lib/engine/historicalKlines";

export interface LocalTickFootprintView {
  feedId: string;
  symbol: string;
  day: string;
  timeframe: Timeframe;
  tickSize: number;
  totalTrades: number;
  source: "local-vtk" | "external-kvp-vtk";
  candles: FootprintCandle[];
}

export interface KlineViewTarget {
  feedId: string;
  symbol: string;
  interval?: HistoricalInterval;
  fromMs?: number;
  toMs?: number;
  cacheOnly?: boolean;
  nonce: number;
}

interface LocalHistoryStore {
  /** Active local .vtk day loaded directly into the Footprint chart (null = live + backfill mode). */
  localTickView: LocalTickFootprintView | null;
  /** Optional navigation request from Local Data Manager -> Historical K-Line Chart. */
  klineTarget: KlineViewTarget | null;
  /** Incremented whenever local cache changes (download/delete) so charts re-read fresh local data. */
  cacheVersion: number;
  setLocalTickView: (view: LocalTickFootprintView | null) => void;
  openKlineTarget: (target: Omit<KlineViewTarget, "nonce">) => void;
  clearKlineTarget: () => void;
  bumpCacheVersion: () => void;
}

export const useLocalHistoryStore = create<LocalHistoryStore>()((set) => ({
  localTickView: null,
  klineTarget: null,
  cacheVersion: 0,
  setLocalTickView: (localTickView) => set({ localTickView }),
  openKlineTarget: (target) => set({ klineTarget: { ...target, nonce: Date.now() } }),
  clearKlineTarget: () => set({ klineTarget: null }),
  bumpCacheVersion: () => set((s) => ({ cacheVersion: s.cacheVersion + 1 })),
}));
