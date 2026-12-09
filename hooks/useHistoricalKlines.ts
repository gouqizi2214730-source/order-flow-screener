"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSessionStore } from "@/lib/session/SessionContext";
import { useUIStore } from "@/lib/store/uiStore";
import { useLocalHistoryStore } from "@/lib/store/localHistoryStore";
import {
  HISTORICAL_INTERVAL_MS,
  klinesToSyntheticFootprintCandles,
  type HistoricalInterval,
  type HistoricalKlineBar,
} from "@/lib/engine/historicalKlines";
import type { FootprintCandle, Venue } from "@/lib/types/market";

export type HistorySourceTag = "local-cache" | "external-kvp" | "remote-cached" | "mixed" | "empty";

export interface HistoricalKlinesApiResponse {
  feedId: string;
  symbol: string;
  interval: HistoricalInterval;
  baseMinutes: number;
  fromMs: number;
  toMs: number;
  klines: HistoricalKlineBar[];
  source: HistorySourceTag;
  cachedMonths: number;
  fetchedMonths: number;
  warnings: string[];
  error?: string;
}

const DEFAULT_BACKFILL_BARS = 120;

export interface FootprintBackfillState {
  syntheticCandles: FootprintCandle[];
  status: "idle" | "loading" | "ready" | "error";
  source: HistorySourceTag;
  loadingEarlier: boolean;
  error?: string;
  loadEarlier: () => void;
}

/**
 * Automatically backfills historical K-lines (local KVP .bin cache first, exchange API fallback)
 * to the left of live WebSocket footprint candles.
 */
export function useFootprintHistoricalBackfill(): FootprintBackfillState {
  const symbol = useSessionStore((s) => s.symbol);
  const venue = useSessionStore((s) => s.venue);
  const marketType = useSessionStore((s) => s.marketType);
  const timeframe = useSessionStore((s) => s.timeframe);
  const tickSize = useSessionStore((s) => s.tickSize);
  const replaying = useSessionStore((s) => s.replay !== null);
  const enabled = useUIStore((s) => s.footprintBackfill);
  const cacheVersion = useLocalHistoryStore((s) => s.cacheVersion);

  const [barsCount, setBarsCount] = useState(DEFAULT_BACKFILL_BARS);
  const [state, setState] = useState<{
    key: string;
    bars: HistoricalKlineBar[];
    status: "idle" | "loading" | "ready" | "error";
    source: HistorySourceTag;
    loadingEarlier: boolean;
    error?: string;
  }>({
    key: "",
    bars: [],
    status: "idle",
    source: "empty",
    loadingEarlier: false,
  });

  const marketKey = `${venue}:${marketType}:${symbol}:${timeframe}`;
  const prevMarketKeyRef = useRef(marketKey);

  // Reset lookback bars when instrument or timeframe changes
  useEffect(() => {
    if (prevMarketKeyRef.current !== marketKey) {
      prevMarketKeyRef.current = marketKey;
      const id = setTimeout(() => setBarsCount(DEFAULT_BACKFILL_BARS), 0);
      return () => clearTimeout(id);
    }
  }, [marketKey]);

  const queryKey = `${marketKey}:${barsCount}:${cacheVersion}`;

  useEffect(() => {
    if (!enabled || replaying || marketType === "forex") return;
    const controller = new AbortController();
    const stepMs = HISTORICAL_INTERVAL_MS[timeframe];
    const now = Date.now();
    const fromMs = now - barsCount * stepMs;

    const timer = setTimeout(() => {
      setState((prev) => ({
        ...prev,
        key: queryKey,
        status: prev.key.startsWith(marketKey) && prev.bars.length ? "ready" : "loading",
        loadingEarlier: prev.key.startsWith(marketKey) && prev.bars.length > 0,
        error: undefined,
      }));

      const qs = new URLSearchParams({
        symbol,
        venue,
        marketType,
        interval: timeframe,
        from: String(fromMs),
        to: String(now),
      });

      fetch(`/api/history/klines?${qs.toString()}`, {
        signal: controller.signal,
        cache: "no-store",
      })
        .then(async (r) => {
          const json = (await r.json()) as HistoricalKlinesApiResponse;
          if (!r.ok) throw new Error(json.error || `HTTP ${r.status}`);
          return json;
        })
        .then((data) => {
          if (controller.signal.aborted) return;
          setState({
            key: queryKey,
            bars: data.klines ?? [],
            status: "ready",
            source: data.source ?? "empty",
            loadingEarlier: false,
          });
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          setState((prev) => ({
            ...prev,
            key: queryKey,
            status: prev.bars.length ? "ready" : "error",
            loadingEarlier: false,
            error: err instanceof Error ? err.message : String(err),
          }));
        });
    }, 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, replaying, marketType, symbol, venue, timeframe, barsCount, queryKey, marketKey]);

  const loadEarlier = useCallback(() => {
    setBarsCount((n) => Math.min(2000, n + 200));
  }, []);

  const primaryVenue: Venue =
    venue === "all-perps"
      ? "binance-futures"
      : venue === "all-spot"
        ? "binance-spot"
        : (venue as Venue);

  const syntheticCandles = useMemo(() => {
    if (!enabled || replaying || marketType === "forex") return [];
    if (!state.key.startsWith(marketKey) || !state.bars.length) return [];
    return klinesToSyntheticFootprintCandles(state.bars, timeframe, tickSize, primaryVenue);
  }, [enabled, replaying, marketType, state.key, state.bars, marketKey, timeframe, tickSize, primaryVenue]);

  return {
    syntheticCandles,
    status: !enabled || replaying || marketType === "forex" ? "idle" : state.status,
    source: state.source,
    loadingEarlier: state.loadingEarlier,
    error: state.error,
    loadEarlier,
  };
}
