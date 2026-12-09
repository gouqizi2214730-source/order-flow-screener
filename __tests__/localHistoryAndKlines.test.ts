import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import {
  decodeKvpKlinesBin,
  decodeKvpVtk,
  encodeKvpKlinesBin,
  encodeKvpVtk,
  estimateBuyVolume,
  extractFirstCsvFromZip,
  formatKlinesAsCsv,
  mergeKlines,
  parseBinanceAggTradesCsv,
  parseBinanceKlineCsv,
  parseBybitTradingCsv,
  resampleKlines,
  type HistoricalKline,
  type KvpTick,
} from "@/lib/server/kvpCodecs";
import {
  assertPathInside,
  deleteLocalFiles,
  loadHistoricalKlines,
  loadLocalTickDayFootprint,
  sanitizeSegment,
  scanLocalDatasets,
} from "@/lib/server/localHistoryService";
import {
  computeAnchoredVWAP,
  computeBollinger,
  computeEMA,
  computeHeikinAshi,
  klinesToSyntheticFootprintCandles,
  mergeHistoricalAndLiveCandles,
  stitchLiveBarToKlines,
} from "@/lib/engine/historicalKlines";
import type { FootprintCandle } from "@/lib/types/market";

/** Minimal valid ZIP builder (single deflated entry) for testing extractFirstCsvFromZip. */
function makeDeflateZip(fileName: string, content: string): Buffer {
  const nameBuf = Buffer.from(fileName, "utf8");
  const raw = Buffer.from(content, "utf8");
  const compressed = zlib.deflateRawSync(raw);

  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0, 6);
  localHeader.writeUInt16LE(8, 8); // deflate
  localHeader.writeUInt32LE(compressed.length, 18);
  localHeader.writeUInt32LE(raw.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(localHeader, 30);

  const cdOffset = localHeader.length + compressed.length;
  const cdEntry = Buffer.alloc(46 + nameBuf.length);
  cdEntry.writeUInt32LE(0x02014b50, 0);
  cdEntry.writeUInt16LE(20, 4);
  cdEntry.writeUInt16LE(20, 6);
  cdEntry.writeUInt16LE(8, 10); // deflate
  cdEntry.writeUInt32LE(compressed.length, 20);
  cdEntry.writeUInt32LE(raw.length, 24);
  cdEntry.writeUInt16LE(nameBuf.length, 28);
  cdEntry.writeUInt32LE(0, 42); // local header offset
  nameBuf.copy(cdEntry, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdEntry.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([localHeader, compressed, cdEntry, eocd]);
}

describe("KVP binary codecs (.bin & .vtk) and archive parsers", () => {
  test("KVP .bin kline binary format matches exact 105-byte record layout and roundtrips", () => {
    const sample: HistoricalKline[] = [
      {
        openTimeMs: Date.UTC(2025, 5, 1, 0, 0, 0),
        open: 104544.6,
        high: 104599.6,
        low: 104400,
        close: 104427.5,
        volume: 985.063,
        buyVolume: 432.304,
        hasBuyVolume: true,
      },
      {
        openTimeMs: Date.UTC(2025, 5, 1, 0, 15, 0),
        open: 104427.5,
        high: 104610.25,
        low: 104380.1,
        close: 104590.0,
        volume: 1200.5,
        buyVolume: 0,
        hasBuyVolume: false,
      },
    ];

    const buf = encodeKvpKlinesBin(sample);
    expect(buf.length).toBe(4 + sample.length * 105);
    expect(buf.readInt32LE(0)).toBe(2);

    const decoded = decodeKvpKlinesBin(buf);
    expect(decoded).toHaveLength(2);
    expect(decoded[0].openTimeMs).toBe(sample[0].openTimeMs);
    expect(decoded[0].open).toBeCloseTo(104544.6, 6);
    expect(decoded[0].volume).toBeCloseTo(985.063, 6);
    expect(decoded[0].buyVolume).toBeCloseTo(432.304, 6);
    expect(decoded[0].hasBuyVolume).toBe(true);
    expect(decoded[1].hasBuyVolume).toBe(false);
    expect(decoded[1].high).toBeCloseTo(104610.25, 6);
  });

  test("KVP .vtk tick binary format roundtrips VTK1 header, sides, zigzag deltas and keyframes", () => {
    const baseMs = Date.UTC(2026, 9, 24, 0, 0, 0);
    const ticks: KvpTick[] = [];
    for (let i = 0; i < 4150; i++) {
      ticks.push({
        id: 3494830000 + i * 2,
        timeMs: baseMs + i * 15,
        price: 81159.5 + ((i % 7) - 3) * 0.1,
        volume: Number((0.005 * ((i % 10) + 1)).toFixed(4)),
        side: i % 3 === 0 ? "buy" : i % 3 === 1 ? "sell" : "none",
      });
    }

    const encoded = encodeKvpVtk(ticks, 0.1);
    expect(encoded.subarray(0, 4).toString("ascii")).toBe("VTK1");

    const decoded = decodeKvpVtk(encoded);
    expect(decoded.tickSize).toBeCloseTo(0.1, 8);
    expect(decoded.ticks).toHaveLength(4150);
    expect(decoded.ticks[0].side).toBe("buy");
    expect(decoded.ticks[1].side).toBe("sell");
    expect(decoded.ticks[2].side).toBe("none");
    expect(decoded.ticks[4149].id).toBe(ticks[4149].id);
    expect(decoded.ticks[4149].price).toBeCloseTo(ticks[4149].price, 5);
    expect(decoded.ticks[4149].volume).toBeCloseTo(ticks[4149].volume, 5);
  });

  test("extractFirstCsvFromZip + Binance/Bybit CSV parsers handle ms and 2025+ µs timestamps", () => {
    const csv = [
      "open_time,open,high,low,close,volume,close_time,quote_vol,count,taker_buy_vol,taker_buy_quote_vol,ignore",
      "1748736000000,104500,104600,104400,104550,120.5,1748736299999,0,50,70.25,0,0",
      "1748736300000000,104550,104700,104520,104680,200.0,1748736599999000,0,80,140.0,0,0",
    ].join("\n");

    const zip = makeDeflateZip("BTCUSDT-5m-2025-06.csv", csv);
    const extracted = extractFirstCsvFromZip(zip);
    const klines = parseBinanceKlineCsv(extracted);
    expect(klines).toHaveLength(2);
    expect(klines[0].openTimeMs).toBe(1748736000000);
    expect(klines[1].openTimeMs).toBe(1748736300000); // µs normalized to ms
    expect(klines[1].buyVolume).toBe(140);

    const aggCsv = [
      "agg_trade_id,price,quantity,first_trade_id,last_trade_id,transact_time,is_buyer_maker",
      "1001,95000.5,0.25,1,1,1748736000100,false",
      "1002,95000.0,0.40,2,2,1748736000200,true",
    ].join("\n");
    const aggTicks = parseBinanceAggTradesCsv(aggCsv);
    expect(aggTicks).toHaveLength(2);
    expect(aggTicks[0].side).toBe("buy");
    expect(aggTicks[1].side).toBe("sell");

    const bybitCsv = [
      "timestamp,symbol,side,size,price",
      "1748736002.500,BTCUSDT,Sell,0.5,95010",
      "1748736001.200,BTCUSDT,Buy,0.3,95005",
    ].join("\n");
    const bybitTicks = parseBybitTradingCsv(bybitCsv);
    expect(bybitTicks[0].timeMs).toBeLessThan(bybitTicks[1].timeMs); // sorted ascending
    expect(bybitTicks[0].side).toBe("buy");
    expect(bybitTicks[1].side).toBe("sell");

    const exported = formatKlinesAsCsv(klines);
    expect(exported).toContain("open_time_ms,datetime_utc");
    expect(exported).toContain("104680");
  });

  test("resampleKlines aggregates 5m bars into 15m and 1h accurately", () => {
    const t0 = Date.UTC(2025, 5, 1, 0, 0, 0);
    const bars5m: HistoricalKline[] = [
      { openTimeMs: t0, open: 100, high: 105, low: 98, close: 103, volume: 10, buyVolume: 6, hasBuyVolume: true },
      { openTimeMs: t0 + 300_000, open: 103, high: 112, low: 101, close: 110, volume: 20, buyVolume: 14, hasBuyVolume: true },
      { openTimeMs: t0 + 600_000, open: 110, high: 111, low: 104, close: 106, volume: 15, buyVolume: 5, hasBuyVolume: true },
    ];
    const bars15m = resampleKlines(bars5m, 15);
    expect(bars15m).toHaveLength(1);
    expect(bars15m[0]).toMatchObject({
      openTimeMs: t0,
      open: 100,
      high: 112,
      low: 98,
      close: 106,
      volume: 45,
      buyVolume: 25,
      hasBuyVolume: true,
    });

    const merged = mergeKlines([bars5m[0]], [{ ...bars5m[0], close: 104 }, bars5m[1]]);
    expect(merged).toHaveLength(2);
    expect(merged[0].close).toBe(104);
    expect(estimateBuyVolume({ high: 110, low: 100, close: 108, volume: 100 })).toBeCloseTo(80, 6);
  });
});

describe("Historical K-Line engine & Footprint backfill stitching", () => {
  test("converts K-lines to synthetic FootprintCandles and merges seamlessly with live candles", () => {
    const t0 = Date.UTC(2025, 5, 1, 0, 0, 0);
    const klines: HistoricalKline[] = [
      { openTimeMs: t0, open: 100, high: 104, low: 99, close: 103, volume: 50, buyVolume: 35, hasBuyVolume: true },
      { openTimeMs: t0 + 300_000, open: 103, high: 106, low: 102, close: 105, volume: 40, buyVolume: 15, hasBuyVolume: true },
      { openTimeMs: t0 + 600_000, open: 105, high: 107, low: 104, close: 106, volume: 30, buyVolume: 20, hasBuyVolume: true },
    ];

    const synthetic = klinesToSyntheticFootprintCandles(klines, "5m", 1, "binance-futures");
    expect(synthetic).toHaveLength(3);
    expect(synthetic[0].isSynthetic).toBe(true);
    expect(synthetic[0].levels.size).toBe(0); // never fabricates footprint levels
    expect(synthetic[0].delta).toBeCloseTo(20, 6); // 35 - 15
    expect(synthetic[1].cumulativeDelta).toBeCloseTo(10, 6); // +20 + (15 - 25)

    const liveCandle: FootprintCandle = {
      openTime: t0 + 600_000,
      closeTime: t0 + 900_000 - 1,
      open: 105,
      high: 108,
      low: 104,
      close: 107,
      volume: 60,
      delta: 12,
      cumulativeDelta: 12,
      levels: new Map(),
      sortedPrices: [104, 108],
      tradeCount: 25,
      maxVolumeAtLevel: 15,
      complete: false,
      venueVolumes: { "binance-futures": 60 },
    };

    const merged = mergeHistoricalAndLiveCandles(synthetic, [], liveCandle);
    expect(merged).toHaveLength(3);
    expect(merged[0].isSynthetic).toBe(true);
    expect(merged[1].isSynthetic).toBe(true);
    expect(merged[2].isSynthetic).toBeUndefined(); // live bar replaced overlapping synthetic bar
    expect(merged[2].cumulativeDelta).toBeCloseTo(22, 6); // 10 (hist) + 12 (live)

    const stitched = stitchLiveBarToKlines(klines.slice(0, 2), "5m", [], liveCandle, 109);
    expect(stitched).toHaveLength(3);
    expect(stitched[2].close).toBe(107); // liveCandle close (past timestamp > 2 steps ago so livePrice won't overwrite)
  });

  test("computes EMA, Bollinger, VWAP, and Heikin Ashi overlays cleanly", () => {
    const t0 = Date.UTC(2025, 5, 1, 0, 0, 0);
    const bars: HistoricalKline[] = Array.from({ length: 30 }, (_, i) => ({
      openTimeMs: t0 + i * 300_000,
      open: 100 + i,
      high: 102 + i,
      low: 99 + i,
      close: 101 + i,
      volume: 10 + i,
      buyVolume: 6 + i * 0.5,
      hasBuyVolume: true,
    }));

    const ema = computeEMA(bars, 10);
    expect(ema[8]).toBeNull();
    expect(ema[9]).not.toBeNull();
    expect(ema[29]!).toBeGreaterThan(ema[9]!);

    const boll = computeBollinger(bars, 20, 2);
    expect(boll[18].mid).toBeNull();
    expect(boll[29].upper!).toBeGreaterThan(boll[29].mid!);
    expect(boll[29].lower!).toBeLessThan(boll[29].mid!);

    const vwap = computeAnchoredVWAP(bars);
    expect(vwap).toHaveLength(30);
    expect(vwap[29]).toBeGreaterThan(100);

    const ha = computeHeikinAshi(bars);
    expect(ha).toHaveLength(30);
    expect(ha[0].close).toBeCloseTo((100 + 102 + 99 + 101) / 4, 6);
  });
});

describe("Local storage service security & disk operations", () => {
  const prevDataDir = process.env.ORDERFLOW_DATA_DIR;
  let tmpRoot = "";

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ofs-kvp-test-"));
    process.env.ORDERFLOW_DATA_DIR = tmpRoot;
  });

  afterEach(() => {
    if (prevDataDir === undefined) delete process.env.ORDERFLOW_DATA_DIR;
    else process.env.ORDERFLOW_DATA_DIR = prevDataDir;
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("rejects path traversal segments and escaped paths", () => {
    expect(() => sanitizeSegment("../etc", "symbol")).toThrow();
    expect(() => sanitizeSegment("BTC/USDT", "symbol")).toThrow();
    expect(() => sanitizeSegment("..", "feedId")).toThrow();
    expect(sanitizeSegment("BTCUSDT", "symbol")).toBe("BTCUSDT");
    expect(() => assertPathInside(tmpRoot, path.join(tmpRoot, "..", "outside.bin"))).toThrow();
  });

  test("scans, reads offline cache, aggregates local .vtk footprint, and deletes cleanly", async () => {
    const klineDir = path.join(tmpRoot, "data", "Klines", "binance-futures", "BTCUSDT");
    const tickDir = path.join(tmpRoot, "data", "Ticks", "binance-futures", "BTCUSDT");
    fs.mkdirSync(klineDir, { recursive: true });
    fs.mkdirSync(tickDir, { recursive: true });

    const monthStart = Date.UTC(2025, 4, 1, 0, 0, 0);
    const bars: HistoricalKline[] = Array.from({ length: 12 }, (_, i) => ({
      openTimeMs: monthStart + i * 300_000,
      open: 95000 + i * 10,
      high: 95015 + i * 10,
      low: 94995 + i * 10,
      close: 95010 + i * 10,
      volume: 100 + i,
      buyVolume: 60 + i,
      hasBuyVolume: true,
    }));
    fs.writeFileSync(path.join(klineDir, "2025-05.5m.bin"), encodeKvpKlinesBin(bars));

    const dayMs = Date.UTC(2025, 4, 2, 0, 0, 0);
    const ticks: KvpTick[] = [
      { id: 1, timeMs: dayMs + 1000, price: 95100, volume: 1.5, side: "buy" },
      { id: 2, timeMs: dayMs + 2000, price: 95110, volume: 0.4, side: "sell" },
      { id: 3, timeMs: dayMs + 3000, price: 95110, volume: 2.0, side: "buy" },
      { id: 4, timeMs: dayMs + 305_000, price: 95120, volume: 1.0, side: "buy" },
    ];
    fs.writeFileSync(path.join(tickDir, "2025-05-02.vtk"), encodeKvpVtk(ticks, 0.1));

    // 1. Scan inventory
    const inv = scanLocalDatasets();
    expect(inv.datasets).toHaveLength(2);
    expect(inv.klineBytes).toBe(4 + 12 * 105);
    expect(inv.tickBytes).toBeGreaterThan(10);

    // 2. Offline cache-only load + 15m resample from 5m .bin
    const loaded = await loadHistoricalKlines({
      feedId: "binance-futures",
      symbol: "BTCUSDT",
      interval: "15m",
      fromMs: monthStart,
      toMs: monthStart + 12 * 300_000,
      cacheOnly: true,
    });
    expect(loaded.source).toBe("local-cache");
    expect(loaded.klines).toHaveLength(4); // 12 x 5m => 4 x 15m
    expect(loaded.klines[0].open).toBeCloseTo(95000, 6);

    // 3. Load local .vtk tick day directly into Footprint candles
    const fp = loadLocalTickDayFootprint({
      feedId: "binance-futures",
      symbol: "BTCUSDT",
      dayStr: "2025-05-02",
      timeframe: "5m",
      tickSize: 10,
    });
    expect(fp.totalTrades).toBe(4);
    expect(fp.candles).toHaveLength(2);
    expect(fp.candles[0].isSynthetic).toBe(false);
    expect(fp.candles[0].levels.length).toBeGreaterThanOrEqual(2);

    // 4. Delete local files cleanly
    const del = deleteLocalFiles({
      kind: "klines",
      feedId: "binance-futures",
      symbol: "BTCUSDT",
      fileNames: ["2025-05.5m.bin"],
    });
    expect(del.deletedCount).toBe(1);
    expect(scanLocalDatasets().datasets.filter((d) => d.kind === "klines")).toHaveLength(0);
  });
});
