import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  isAllowedOrigin,
  loadConfig,
  maskSecret,
  saveConfig,
} from "@/lib/server/configStore";
import {
  buildDeterministicReport,
  listProviders,
  updateProviderConfig,
} from "@/lib/server/llmService";
import {
  DATA_SOURCE_GATEWAYS,
  getDataSourcesStatus,
  updateDataSourcesConfig,
} from "@/lib/server/dataSourceService";
import {
  compareSemver,
  parseSemver,
  validateInstallerUrl,
} from "@/lib/server/updaterService";
import {
  buildMicrostructureSnapshot,
  formatSnapshotForPrompt,
} from "@/lib/engine/snapshotBuilder";
import { createTerminalStore } from "@/lib/store/terminalStore";
import {
  getEffectiveFinnhubApiKey,
  useRuntimeConfigStore,
} from "@/lib/store/runtimeConfigStore";

describe("Refactored server & runtime architecture", () => {
  let tmpDir: string;
  const origDataDir = process.env.ORDERFLOW_DATA_DIR;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "orderflow-test-"));
    process.env.ORDERFLOW_DATA_DIR = tmpDir;
  });

  afterEach(() => {
    if (origDataDir === undefined) delete process.env.ORDERFLOW_DATA_DIR;
    else process.env.ORDERFLOW_DATA_DIR = origDataDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    useRuntimeConfigStore.setState({ finnhubApiKey: "" });
  });

  it("persists configs atomically and never leaks plaintext API keys in sanitized responses", () => {
    updateProviderConfig({
      providerId: "deepseek",
      apiKey: "sk-super-secret-987654",
      defaultModel: "deepseek-reasoner",
      setActive: true,
    });

    const listed = listProviders();
    expect(listed.activeProviderId).toBe("deepseek");
    expect(listed.activeModel).toBe("deepseek-reasoner");

    const ds = listed.providers.find((p) => p.id === "deepseek");
    expect(ds).toBeDefined();
    expect(ds?.hasApiKey).toBe(true);
    expect(ds?.apiKeyMask).toBe("sk-••••7654");
    expect(JSON.stringify(listed)).not.toContain("sk-super-secret-987654");

    // Reload from disk to verify persistence.
    const raw = loadConfig();
    expect(raw.llm.providers.deepseek.apiKey).toBe("sk-super-secret-987654");
    expect(maskSecret("short")).toBe("••••••");
  });

  it("blocks cross-site browser origins while allowing localhost and same-origin requests", () => {
    const req = (origin?: string) =>
      new Request("http://127.0.0.1:8787/api/llm/providers", {
        headers: origin ? { origin } : undefined,
      });

    expect(isAllowedOrigin(req())).toBe(true);
    expect(isAllowedOrigin(req("http://127.0.0.1:8787"))).toBe(true);
    expect(isAllowedOrigin(req("http://localhost:3000"))).toBe(true);
    expect(isAllowedOrigin(req("https://evil.example.com"))).toBe(false);
    expect(isAllowedOrigin(req("http://192.168.1.9:8080"))).toBe(false);
  });

  it("exposes all 12 v2.8.0 market data gateways and masks Finnhub keys", () => {
    expect(DATA_SOURCE_GATEWAYS).toHaveLength(12);
    const updated = updateDataSourcesConfig({
      finnhubApiKey: "fh_live_token_12345",
      proxyUrl: "http://127.0.0.1:7890",
    });
    expect(updated.hasFinnhubKey).toBe(true);
    expect(updated.finnhubKeyMask).toBe("fh_••••2345");
    expect(updated.proxyUrl).toBe("http://127.0.0.1:7890");
    expect(JSON.stringify(getDataSourcesStatus())).not.toContain("fh_live_token_12345");

    // Verify saveConfig roundtrip
    const cfg = loadConfig();
    saveConfig(cfg);
    expect(loadConfig().dataSources.finnhubApiKey).toBe("fh_live_token_12345");
  });

  it("compares semver accurately and restricts updater download URLs to GitHub HTTPS", () => {
    expect(parseSemver("v2.8.12")).toEqual([2, 8, 12]);
    expect(compareSemver("v2.8.10", "v2.8.2")).toBe(1);
    expect(compareSemver("v2.8.0", "2.8.0")).toBe(0);
    expect(compareSemver("v2.3.23", "v2.8.0")).toBe(-1);

    expect(
      validateInstallerUrl(
        "https://github.com/gouqizi2214730-source/order-flow-screener/releases/download/v2.8.1/OrderFlowScreener-Setup-win64.exe"
      )
    ).toBeTruthy();
    expect(validateInstallerUrl("http://github.com/file.exe")).toBeNull();
    expect(validateInstallerUrl("https://evil.example.com/OrderFlowScreener-Setup-win64.exe")).toBeNull();
  });

  it("extracts a real microstructure snapshot from TerminalStore and builds a real-data fallback report", () => {
    const store = createTerminalStore();
    store.setState({
      symbol: "BTCUSDT",
      venue: "all-perps",
      selectedVenues: ["binance-futures", "bybit-futures"],
      marketType: "perpetual",
      timeframe: "5m",
      tickSize: 10,
      ticker: {
        venue: "binance-futures",
        symbol: "BTCUSDT",
        price: 95100,
        open: 94500,
        high: 95200,
        low: 94300,
        change: 600,
        changePct: 0.63,
        volume: 120,
        timestamp: 1732180000000,
      },
      session: {
        startTime: 1732170000000,
        open: 94500,
        high: 95200,
        low: 94300,
        last: 95100,
        volume: 450,
        buyVolume: 270,
        sellVolume: 180,
        notional: 42_795_000,
        maxTrade: 12,
        vwap: 94850,
        vwapStd: 100,
        sumPQ: 42_682_500,
        sumP2Q: 4_048_435_125_000,
        trades: 320,
        lastTradeLagMs: 42,
      },
      volumeProfile: {
        poc: 94800,
        vah: 95020,
        val: 94610,
        totalVolume: 450,
        buyVolume: 270,
        sellVolume: 180,
        delta: 90,
        levels: [],
      },
      currentOBI: 0.34,
      obiHistory: [{ timestamp: 1732180000000, value: 0.34, bidVolume: 80, askVolume: 40 }],
    });

    const snap = buildMicrostructureSnapshot(store.getState(), 3, 3, 1732180000000);
    expect(snap.lastPrice).toBe(95100);
    expect(snap.poc).toBe(94800);
    expect(snap.vwapSigma).toBeCloseTo(2.5, 2);
    expect(snap.buySharePct).toBeCloseTo(60, 1);

    const prompt = formatSnapshotForPrompt(snap);
    expect(prompt).toContain("BTCUSDT");
    expect(prompt).toContain("95100");

    const report = buildDeterministicReport(snap, "关注哪些价位？", "ollama/qwen2.5:14b", "ECONNREFUSED");
    expect(report).toContain("突破 70% 价值区上沿 (VAH)");
    expect(report).toContain("净主动买盘主导");
    expect(report).toContain("买盘挂单明显厚于卖盘");
  });

  it("resolves dynamic Finnhub key from runtimeConfigStore at runtime", () => {
    expect(getEffectiveFinnhubApiKey()).toBe("");
    useRuntimeConfigStore.getState().setFinnhubApiKey("dyn_key_abc");
    expect(getEffectiveFinnhubApiKey()).toBe("dyn_key_abc");
  });
});
