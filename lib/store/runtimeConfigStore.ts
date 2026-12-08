// ============================================================
// RUNTIME CONFIG STORE
// Hydrates dynamic runtime settings (e.g., Finnhub API key saved
// in the Control Center) from /api/datasources/runtime so prebuilt
// desktop & web bundles never require a rebuild after editing keys.
// ============================================================

import { create } from "zustand";

interface RuntimeConfigState {
  finnhubApiKey: string;
  desktopMode: boolean;
  appVersion: string;
  loaded: boolean;
  setFinnhubApiKey: (key: string) => void;
  hydrate: () => Promise<void>;
}

export const useRuntimeConfigStore = create<RuntimeConfigState>((set) => ({
  finnhubApiKey: process.env.NEXT_PUBLIC_FINNHUB_API_KEY ?? "",
  desktopMode: false,
  appVersion: "v2.8.0",
  loaded: false,
  setFinnhubApiKey: (finnhubApiKey) => set({ finnhubApiKey: finnhubApiKey.trim() }),
  hydrate: async () => {
    if (typeof window === "undefined") return;
    try {
      const resp = await fetch("/api/datasources/runtime", { cache: "no-store" });
      if (!resp.ok) {
        set({ loaded: true });
        return;
      }
      const data = (await resp.json()) as {
        finnhubApiKey?: string;
        desktopMode?: boolean;
        appVersion?: string;
      };
      set((prev) => ({
        finnhubApiKey: (data.finnhubApiKey ?? prev.finnhubApiKey).trim(),
        desktopMode: Boolean(data.desktopMode) || Boolean((window as unknown as { orderflowDesktop?: unknown }).orderflowDesktop),
        appVersion: data.appVersion || prev.appVersion,
        loaded: true,
      }));
    } catch {
      set({ loaded: true });
    }
  },
}));

/** Synchronous accessor used by FinnhubForexAdapter outside React components. */
export function getEffectiveFinnhubApiKey(): string {
  const fromStore = useRuntimeConfigStore.getState().finnhubApiKey.trim();
  if (fromStore) return fromStore;
  return (process.env.NEXT_PUBLIC_FINNHUB_API_KEY ?? "").trim();
}
