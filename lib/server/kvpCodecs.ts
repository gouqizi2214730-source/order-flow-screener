// ============================================================
// KVP-COMPATIBLE BINARY CODECS & ARCHIVE PARSERS
// - Exact bit-compatible reader/writer for KVP .bin kline cache
//   (105 bytes/record: int64 OpenTimeMs + 6x C# 128-bit decimal + bool HasBuyVolume)
// - Exact bit-compatible reader/writer for KVP .vtk tick files
//   (VTK1 header + varint/zigzag/keyframe delta encoding)
// - Pure Node.js ZIP/GZIP extractors for data.binance.vision & public.bybit.com
// ============================================================

import zlib from "node:zlib";

export interface HistoricalKline {
  openTimeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  buyVolume: number;
  hasBuyVolume: boolean;
}

export interface KvpTick {
  id: number;
  timeMs: number;
  price: number;
  volume: number;
  side: "buy" | "sell" | "none";
}

const KLINE_RECORD_BYTES = 105;
const VTK_MAGIC = Buffer.from("VTK1", "ascii");
const MAX_DECIMAL_SCALE = 8;

const B0 = BigInt(0);
const B1 = BigInt(1);
const B7 = BigInt(7);
const B32 = BigInt(32);
const B63 = BigInt(63);
const B64 = BigInt(64);
const B_0X7F = BigInt(0x7f);
const B_0X80 = BigInt(0x80);
const B_MASK32 = BigInt(0xffffffff);

// ------------------------------------------------------------
// C# 128-bit System.Decimal binary codec (16 bytes LE)
// Layout: [lo:u32, mid:u32, hi:u32, flags:u32]
// flags bit 31 = sign, bits 16..23 = scale (0..28)
// ------------------------------------------------------------
export function readCSharpDecimal(buf: Buffer, offset: number): number {
  const lo = BigInt(buf.readUInt32LE(offset));
  const mid = BigInt(buf.readUInt32LE(offset + 4));
  const hi = BigInt(buf.readUInt32LE(offset + 8));
  const flags = buf.readUInt32LE(offset + 12);
  const scale = (flags >>> 16) & 0xff;
  const negative = (flags & 0x80000000) !== 0;
  const unscaled = (hi << B64) | (mid << B32) | lo;
  if (unscaled === B0) return 0;
  const value = Number(unscaled) / 10 ** scale;
  return negative ? -value : value;
}

export function writeCSharpDecimal(buf: Buffer, offset: number, value: number): void {
  if (!Number.isFinite(value) || value === 0) {
    buf.writeUInt32LE(0, offset);
    buf.writeUInt32LE(0, offset + 4);
    buf.writeUInt32LE(0, offset + 8);
    buf.writeUInt32LE(0, offset + 12);
    return;
  }

  const negative = value < 0;
  const abs = Math.abs(value);
  // Format with fixed up to 8 decimals and trim trailing zeros so precision & scale stay clean.
  let str = abs.toFixed(MAX_DECIMAL_SCALE);
  let scale = MAX_DECIMAL_SCALE;
  const dot = str.indexOf(".");
  if (dot >= 0) {
    let end = str.length;
    while (end > dot + 1 && str[end - 1] === "0") {
      end--;
      scale--;
    }
    if (end === dot + 1) {
      end = dot;
      scale = 0;
    }
    str = str.slice(0, end).replace(".", "");
  }

  const unscaled = BigInt(str || "0");
  const lo = Number(unscaled & B_MASK32);
  const mid = Number((unscaled >> B32) & B_MASK32);
  const hi = Number((unscaled >> B64) & B_MASK32);
  const flags = ((scale & 0xff) << 16) | (negative ? 0x80000000 : 0);

  buf.writeUInt32LE(lo >>> 0, offset);
  buf.writeUInt32LE(mid >>> 0, offset + 4);
  buf.writeUInt32LE(hi >>> 0, offset + 8);
  buf.writeUInt32LE(flags >>> 0, offset + 12);
}

// ------------------------------------------------------------
// KVP .bin Kline cache codec
// Header: int32 count (LE)
// Body:   count * 105 bytes
// ------------------------------------------------------------
export function encodeKvpKlinesBin(klines: HistoricalKline[]): Buffer {
  const buf = Buffer.allocUnsafe(4 + klines.length * KLINE_RECORD_BYTES);
  buf.writeInt32LE(klines.length, 0);
  let off = 4;
  for (let i = 0; i < klines.length; i++) {
    const k = klines[i];
    buf.writeBigInt64LE(BigInt(Math.trunc(k.openTimeMs)), off);
    writeCSharpDecimal(buf, off + 8, k.open);
    writeCSharpDecimal(buf, off + 24, k.high);
    writeCSharpDecimal(buf, off + 40, k.low);
    writeCSharpDecimal(buf, off + 56, k.close);
    writeCSharpDecimal(buf, off + 72, k.volume);
    writeCSharpDecimal(buf, off + 88, k.buyVolume);
    buf[off + 104] = k.hasBuyVolume ? 1 : 0;
    off += KLINE_RECORD_BYTES;
  }
  return buf;
}

export function decodeKvpKlinesBin(buf: Buffer): HistoricalKline[] {
  if (buf.length < 4) return [];
  const count = buf.readInt32LE(0);
  if (count <= 0) return [];
  const maxRecords = Math.floor((buf.length - 4) / KLINE_RECORD_BYTES);
  const n = Math.min(count, maxRecords);
  const out: HistoricalKline[] = new Array(n);
  let off = 4;
  for (let i = 0; i < n; i++) {
    const openTimeMs = Number(buf.readBigInt64LE(off));
    const open = readCSharpDecimal(buf, off + 8);
    const high = readCSharpDecimal(buf, off + 24);
    const low = readCSharpDecimal(buf, off + 40);
    const close = readCSharpDecimal(buf, off + 56);
    const volume = readCSharpDecimal(buf, off + 72);
    const buyVolume = readCSharpDecimal(buf, off + 88);
    const hasBuyVolume = buf[off + 104] !== 0;
    out[i] = { openTimeMs, open, high, low, close, volume, buyVolume, hasBuyVolume };
    off += KLINE_RECORD_BYTES;
  }
  return out;
}

/** KVP's shape-based buy-volume estimate when an exchange (e.g. Bybit/OKX) omits taker buy volume. */
export function estimateBuyVolume(k: Pick<HistoricalKline, "high" | "low" | "close" | "volume">): number {
  const range = k.high - k.low;
  if (!(range > 0) || !(k.volume > 0)) return k.volume / 2;
  const frac = Math.min(1, Math.max(0, (k.close - k.low) / range));
  return k.volume * frac;
}

/** Merge saved + fresh klines: fresh entries overwrite overlapping openTimeMs, sorted ascending. */
export function mergeKlines(saved: HistoricalKline[], fresh: HistoricalKline[]): HistoricalKline[] {
  if (!saved.length) return [...fresh].sort((a, b) => a.openTimeMs - b.openTimeMs);
  if (!fresh.length) return [...saved].sort((a, b) => a.openTimeMs - b.openTimeMs);
  const map = new Map<number, HistoricalKline>();
  for (const k of saved) map.set(k.openTimeMs, k);
  for (const k of fresh) map.set(k.openTimeMs, k);
  return [...map.values()].sort((a, b) => a.openTimeMs - b.openTimeMs);
}

/** Aggregate base klines (1m/5m/15m) into any higher minute interval (matching KVP KlineBridge.LoadAsync). */
export function resampleKlines(raw: HistoricalKline[], targetMinutes: number): HistoricalKline[] {
  if (!raw.length || targetMinutes <= 0) return [];
  const stepMs = targetMinutes * 60_000;
  const sorted = [...raw].sort((a, b) => a.openTimeMs - b.openTimeMs);
  const res: HistoricalKline[] = [];
  let cur: HistoricalKline | null = null;
  let curStart = -1;

  for (const k of sorted) {
    const start = Math.floor(k.openTimeMs / stepMs) * stepMs;
    if (cur && start === curStart) {
      cur.high = Math.max(cur.high, k.high);
      cur.low = Math.min(cur.low, k.low);
      cur.close = k.close;
      cur.volume += k.volume;
      cur.buyVolume += k.buyVolume;
      cur.hasBuyVolume = cur.hasBuyVolume && k.hasBuyVolume;
    } else {
      if (cur) res.push(cur);
      cur = {
        openTimeMs: start,
        open: k.open,
        high: k.high,
        low: k.low,
        close: k.close,
        volume: k.volume,
        buyVolume: k.buyVolume,
        hasBuyVolume: k.hasBuyVolume,
      };
      curStart = start;
    }
  }
  if (cur) res.push(cur);
  return res;
}

// ------------------------------------------------------------
// KVP .vtk Tick file codec (VTK1)
// TradeSide enum in KVP: None = 0, Buy = 1, Sell = 2
// Record: flags byte ((side & 0x3) | (key ? 0x4 : 0) | ((scale & 0x1F) << 3))
//         keyframe: varint(id), varint(ms), varint(zigzag(priceTicks)), varint(mantissa)
//         delta:    varint(zigzag(dId)), varint(dMs), varint(zigzag(dPrice)), varint(mantissa)
// ------------------------------------------------------------
function zigZag(v: bigint): bigint {
  return (v << B1) ^ (v >> B63);
}

function unZigZag(v: bigint): bigint {
  return (v >> B1) ^ -(v & B1);
}

function writeVarint(out: number[], value: bigint): void {
  let v = BigInt.asUintN(64, value);
  while (v >= B_0X80) {
    out.push(Number((v & B_0X7F) | B_0X80));
    v >>= B7;
  }
  out.push(Number(v));
}

function splitVolumeDecimal(volume: number): { mantissa: bigint; scale: number } {
  const abs = Math.abs(Number.isFinite(volume) ? volume : 0);
  if (abs === 0) return { mantissa: B0, scale: 0 };
  let str = abs.toFixed(8);
  let scale = 8;
  const dot = str.indexOf(".");
  if (dot >= 0) {
    let end = str.length;
    while (end > dot + 1 && str[end - 1] === "0") {
      end--;
      scale--;
    }
    if (end === dot + 1) {
      end = dot;
      scale = 0;
    }
    str = str.slice(0, end).replace(".", "");
  }
  return { mantissa: BigInt(str || "0"), scale: Math.min(scale, 31) };
}

export function encodeKvpVtk(ticks: KvpTick[], tickSize: number): Buffer {
  const safeTick = tickSize > 0 && Number.isFinite(tickSize) ? tickSize : 0.01;
  const tickStr = Buffer.from(String(safeTick), "utf8");
  const chunks: Buffer[] = [VTK_MAGIC, Buffer.from([tickStr.length]), tickStr];

  const sorted = [...ticks].sort((a, b) => a.timeMs - b.timeMs || a.id - b.id);
  const bytes: number[] = [];
  let hasPrev = false;
  let prevId = B0;
  let prevMs = B0;
  let prevPrice = B0;
  let sinceKey = 0;

  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    const id = BigInt(Math.max(0, Math.trunc(t.id)));
    const ms = BigInt(Math.max(0, Math.trunc(t.timeMs)));
    const priceTicks = BigInt(Math.round(t.price / safeTick));
    const { mantissa, scale } = splitVolumeDecimal(t.volume);
    const sideBits = t.side === "buy" ? 1 : t.side === "sell" ? 2 : 0;
    const isKey = !hasPrev || ms < prevMs || sinceKey >= 4096 || id < prevId;
    const flags = (sideBits & 0x3) | (isKey ? 0x4 : 0) | ((scale & 0x1f) << 3);
    bytes.push(flags);

    if (isKey) {
      writeVarint(bytes, id);
      writeVarint(bytes, ms);
      writeVarint(bytes, zigZag(priceTicks));
      sinceKey = 0;
    } else {
      writeVarint(bytes, zigZag(id - prevId));
      writeVarint(bytes, ms - prevMs);
      writeVarint(bytes, zigZag(priceTicks - prevPrice));
      sinceKey++;
    }
    writeVarint(bytes, mantissa);

    hasPrev = true;
    prevId = id;
    prevMs = ms;
    prevPrice = priceTicks;

    if (bytes.length >= 65536) {
      chunks.push(Buffer.from(bytes));
      bytes.length = 0;
    }
  }

  if (bytes.length) chunks.push(Buffer.from(bytes));
  return Buffer.concat(chunks);
}

export function readKvpVtkHeader(buf: Buffer): { tickSize: number; headerEnd: number } | null {
  if (buf.length < 6) return null;
  if (!buf.subarray(0, 4).equals(VTK_MAGIC)) return null;
  const tsLen = buf[4];
  if (tsLen <= 0 || 5 + tsLen > buf.length) return null;
  const tickSize = Number(buf.subarray(5, 5 + tsLen).toString("utf8"));
  if (!Number.isFinite(tickSize) || tickSize <= 0) return null;
  return { tickSize, headerEnd: 5 + tsLen };
}

export function decodeKvpVtk(
  buf: Buffer,
  options?: { maxTicks?: number; fromMs?: number; toMs?: number }
): { tickSize: number; ticks: KvpTick[]; truncated: boolean } {
  const header = readKvpVtkHeader(buf);
  if (!header) return { tickSize: 0.01, ticks: [], truncated: false };

  const { tickSize, headerEnd } = header;
  const maxTicks = options?.maxTicks ?? Number.POSITIVE_INFINITY;
  const fromMs = options?.fromMs ?? Number.NEGATIVE_INFINITY;
  const toMs = options?.toMs ?? Number.POSITIVE_INFINITY;

  const ticks: KvpTick[] = [];
  let pos = headerEnd;
  let prevId = B0;
  let prevMs = B0;
  let prevPrice = B0;
  let truncated = false;

  const readVarint = (): bigint | null => {
    let result = B0;
    let shift = B0;
    while (pos < buf.length) {
      const b = BigInt(buf[pos++]);
      result |= (b & B_0X7F) << shift;
      if ((b & B_0X80) === B0) return result;
      shift += B7;
      if (shift > B63) return null;
    }
    return null;
  };

  while (pos < buf.length) {
    const flags = buf[pos++];
    const sideBits = flags & 0x3;
    const isKey = (flags & 0x4) !== 0;
    const scale = (flags >> 3) & 0x1f;

    let id: bigint;
    let ms: bigint;
    let priceTicks: bigint;

    if (isKey) {
      const rId = readVarint();
      const rMs = readVarint();
      const rPr = readVarint();
      if (rId === null || rMs === null || rPr === null) break;
      id = rId;
      ms = rMs;
      priceTicks = unZigZag(rPr);
    } else {
      const dId = readVarint();
      const dMs = readVarint();
      const dPr = readVarint();
      if (dId === null || dMs === null || dPr === null) break;
      id = prevId + unZigZag(dId);
      ms = prevMs + dMs;
      priceTicks = prevPrice + unZigZag(dPr);
    }

    const mant = readVarint();
    if (mant === null) break;

    prevId = id;
    prevMs = ms;
    prevPrice = priceTicks;

    if (sideBits === 3 || scale > 28 || priceTicks <= B0) continue;
    const timeMs = Number(ms);
    if (timeMs < fromMs || timeMs >= toMs) continue;

    if (ticks.length >= maxTicks) {
      truncated = true;
      break;
    }

    const side: KvpTick["side"] = sideBits === 1 ? "buy" : sideBits === 2 ? "sell" : "none";
    const rawPrice = Number(priceTicks) * tickSize;
    const price = Number(rawPrice.toPrecision(12));
    const volume = Number(mant) / 10 ** scale;
    ticks.push({ id: Number(id), timeMs, price, volume, side });
  }

  return { tickSize, ticks, truncated };
}

// ------------------------------------------------------------
// Pure-Node ZIP single-CSV extractor (reads End of Central Directory)
// Works cleanly on all data.binance.vision .zip archives (stored or deflate)
// ------------------------------------------------------------
export function extractFirstCsvFromZip(zipBuf: Buffer): string {
  // Locate End of Central Directory signature 0x06054b50 from the tail
  const minEocd = Math.max(0, zipBuf.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= minEocd; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid ZIP archive: EOCD signature not found");
  }

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  let ptr = cdOffset;

  for (let i = 0; i < totalEntries && ptr + 46 <= zipBuf.length; i++) {
    if (zipBuf.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = zipBuf.readUInt16LE(ptr + 10);
    const compressedSize = zipBuf.readUInt32LE(ptr + 20);
    const nameLen = zipBuf.readUInt16LE(ptr + 28);
    const extraLen = zipBuf.readUInt16LE(ptr + 30);
    const commentLen = zipBuf.readUInt16LE(ptr + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(ptr + 42);
    const name = zipBuf.subarray(ptr + 46, ptr + 46 + nameLen).toString("utf8");
    ptr += 46 + nameLen + extraLen + commentLen;

    if (!name.toLowerCase().endsWith(".csv")) continue;

    if (localHeaderOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error("Corrupted ZIP local file header");
    }
    const localNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > zipBuf.length) {
      throw new Error("Truncated ZIP entry payload");
    }
    const payload = zipBuf.subarray(dataStart, dataEnd);
    if (method === 0) return payload.toString("utf8");
    if (method === 8) return zlib.inflateRawSync(payload).toString("utf8");
    throw new Error(`Unsupported ZIP compression method: ${method}`);
  }

  throw new Error("No CSV entry found inside ZIP archive");
}

export function extractGzipText(gzBuf: Buffer): string {
  return zlib.gunzipSync(gzBuf).toString("utf8");
}

// ------------------------------------------------------------
// Exchange CSV parsers (matching KVP KlineHistory & PublicArchives)
// ------------------------------------------------------------
export function parseBinanceKlineCsv(csv: string): HistoricalKline[] {
  const lines = csv.split(/\r?\n/);
  const out: HistoricalKline[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.charCodeAt(0) < 48 || line.charCodeAt(0) > 57) continue;
    const f = line.split(",");
    if (f.length < 10) continue;
    let t = Number(f[0]);
    if (!Number.isFinite(t)) continue;
    if (t > 100_000_000_000_000) t = Math.floor(t / 1000); // Binance Spot 2025+ microsecond timestamps
    const open = Number(f[1]);
    const high = Number(f[2]);
    const low = Number(f[3]);
    const close = Number(f[4]);
    const volume = Number(f[5]);
    const buyVolume = Number(f[9]);
    if (!Number.isFinite(open) || !Number.isFinite(close)) continue;
    out.push({
      openTimeMs: t,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
      buyVolume: Number.isFinite(buyVolume) ? buyVolume : 0,
      hasBuyVolume: true,
    });
  }
  return out;
}

export function parseBinanceAggTradesCsv(csv: string): KvpTick[] {
  const lines = csv.split(/\r?\n/);
  const out: KvpTick[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.charCodeAt(0) < 48 || line.charCodeAt(0) > 57) continue;
    const f = line.split(",");
    if (f.length < 7) continue;
    const id = Number(f[0]);
    const price = Number(f[1]);
    const qty = Number(f[2]);
    let ts = Number(f[5]);
    if (!Number.isFinite(id) || !Number.isFinite(price) || !Number.isFinite(qty) || !Number.isFinite(ts)) continue;
    if (ts > 100_000_000_000_000) ts = Math.floor(ts / 1000);
    const buyerIsMaker = f[6].trim().toLowerCase() === "true";
    out.push({
      id,
      timeMs: ts,
      price,
      volume: qty,
      side: buyerIsMaker ? "sell" : "buy",
    });
  }
  return out;
}

export function parseBybitTradingCsv(csv: string): KvpTick[] {
  const lines = csv.split(/\r?\n/);
  const out: KvpTick[] = [];
  let lastMs = 0;
  let seq = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.charCodeAt(0) < 48 || line.charCodeAt(0) > 57) continue;
    const f = line.split(",");
    if (f.length < 5) continue;
    const secs = Number(f[0]);
    const sideStr = f[2].trim();
    const size = Number(f[3]);
    const price = Number(f[4]);
    if (!Number.isFinite(secs) || !Number.isFinite(size) || !Number.isFinite(price)) continue;
    const ms = Math.round(secs * 1000);
    seq = ms === lastMs ? seq + 1 : 0;
    lastMs = ms;
    out.push({
      id: ms * 1000 + seq,
      timeMs: ms,
      price,
      volume: size,
      side: sideStr === "Buy" ? "buy" : "sell",
    });
  }
  // Some Bybit daily files come newest-first.
  out.sort((a, b) => a.id - b.id);
  return out;
}

export function formatKlinesAsCsv(klines: HistoricalKline[]): string {
  const header = "open_time_ms,datetime_utc,open,high,low,close,volume,buy_volume,sell_volume,delta,has_real_buy_volume";
  const rows = klines.map((k) => {
    const buy = k.hasBuyVolume ? k.buyVolume : estimateBuyVolume(k);
    const sell = Math.max(0, k.volume - buy);
    const delta = buy - sell;
    return [
      k.openTimeMs,
      new Date(k.openTimeMs).toISOString(),
      k.open,
      k.high,
      k.low,
      k.close,
      k.volume,
      Number(buy.toFixed(6)),
      Number(sell.toFixed(6)),
      Number(delta.toFixed(6)),
      k.hasBuyVolume ? "true" : "false",
    ].join(",");
  });
  return [header, ...rows].join("\n") + "\n";
}
