// SPDX-License-Identifier: Apache-2.0
/**
 * Instrument keys as Yahoo spells them, and back: a security by its ticker or MIC:code, a future by its
 * root ("future:XNYM:CL" is CL=F), a currency pair ("fx:EURUSD" is EURUSD=X), a crypto pair
 * ("crypto:BTC-USDT" is BTC-USD; stablecoin quotes are read in dollars) and a price series by its key
 * ("series:us.equity_index.sp500" is ^GSPC).
 */

import { DataError } from "../errors.js";
import { parseInstrument } from "../instrument-key.js";

export const YAHOO = "Yahoo";

/** The venues of US listings, as Yahoo names them. */
export const US = ["NMS", "NGM", "NCM", "NAS", "NYQ", "PCX", "BTS", "ASE", "PNK", "OQX", "OQB", "OEM", "CXI"];

/** MIC -> how Yahoo spells a symbol there, its suffix, and the venues it reports for it. */
export const VENUES: Record<
  string,
  { spell: (symbol: string) => string; suffix: string; venues: readonly string[] }
> = {
  XNAS: { spell: us, suffix: "", venues: ["NMS", "NGM", "NCM", "NAS"] },
  XNYS: { spell: us, suffix: "", venues: ["NYQ"] },
  ARCX: { spell: us, suffix: "", venues: ["PCX"] },
  BATS: { spell: us, suffix: "", venues: ["BTS"] },
  XASE: { spell: us, suffix: "", venues: ["ASE"] },
  // Hong Kong codes are four digits, with their leading zeros.
  XHKG: { spell: (s) => `${/^\d+$/.test(s) ? s.padStart(4, "0") : s}.HK`, suffix: ".HK", venues: ["HKG"] },
  XLON: { spell: (s) => `${s.replaceAll(".", "-")}.L`, suffix: ".L", venues: ["LSE"] },
  XTKS: { spell: (s) => `${s}.T`, suffix: ".T", venues: ["JPX"] },
  XTSE: { spell: (s) => `${s.replaceAll(".", "-")}.TO`, suffix: ".TO", venues: ["TOR"] },
  XNSE: { spell: (s) => `${s}.NS`, suffix: ".NS", venues: ["NSI"] },
  XBOM: { spell: (s) => `${s}.BO`, suffix: ".BO", venues: ["BSE"] },
  XETR: { spell: (s) => `${s}.DE`, suffix: ".DE", venues: ["GER"] },
  XPAR: { spell: (s) => `${s}.PA`, suffix: ".PA", venues: ["PAR"] },
  XASX: { spell: (s) => `${s}.AX`, suffix: ".AX", venues: ["ASX"] },
  XIST: { spell: (s) => `${s}.IS`, suffix: ".IS", venues: ["IST"] },
  XAMS: { spell: (s) => `${s}.AS`, suffix: ".AS", venues: ["AMS"] },
  XMIL: { spell: (s) => `${s}.MI`, suffix: ".MI", venues: ["MIL"] },
  XMAD: { spell: (s) => `${s}.MC`, suffix: ".MC", venues: ["MCE"] },
  XSWX: { spell: (s) => `${s}.SW`, suffix: ".SW", venues: ["EBS"] },
  XKRX: { spell: (s) => `${s}.KS`, suffix: ".KS", venues: ["KSC"] },
  XSHG: { spell: (s) => `${s}.SS`, suffix: ".SS", venues: ["SHH"] },
  XSHE: { spell: (s) => `${s}.SZ`, suffix: ".SZ", venues: ["SHZ"] },
  XSTO: { spell: (s) => `${s.replaceAll(".", "-")}.ST`, suffix: ".ST", venues: ["STO"] },
  BVMF: { spell: (s) => `${s}.SA`, suffix: ".SA", venues: ["SAO"] },
  XTAI: { spell: (s) => `${s}.TW`, suffix: ".TW", venues: ["TAI"] },
};

function us(symbol: string): string {
  return symbol.replaceAll(".", "-");
}

/** Price series (indices, yields, the dollar) by their keys, as Yahoo spells them. */
export const SERIES: Record<string, { yahoo: string; name: string }> = {
  "us.equity_index.sp500": { yahoo: "^GSPC", name: "S&P 500" },
  "us.equity_index.nasdaq_composite": { yahoo: "^IXIC", name: "Nasdaq Composite" },
  "us.equity_index.nasdaq100": { yahoo: "^NDX", name: "Nasdaq-100" },
  "us.equity_index.dow_jones": { yahoo: "^DJI", name: "Dow Jones Industrial Average" },
  "us.equity_index.russell2000": { yahoo: "^RUT", name: "Russell 2000" },
  "us.equity_index.russell1000": { yahoo: "^RUI", name: "Russell 1000" },
  "us.equity_index.sp400": { yahoo: "^MID", name: "S&P MidCap 400" },
  "us.equity_index.sp600": { yahoo: "^SP600", name: "S&P SmallCap 600" },
  "us.equity_index.nyse_composite": { yahoo: "^NYA", name: "NYSE Composite" },
  "us.equity_index.wilshire5000": { yahoo: "^W5000", name: "Wilshire 5000" },
  "us.equity_index.sox": { yahoo: "^SOX", name: "PHLX Semiconductor" },
  "us.volatility.vix": { yahoo: "^VIX", name: "CBOE Volatility Index (VIX)" },
  "us.volatility.vix9d": { yahoo: "^VIX9D", name: "CBOE 9-day Volatility Index" },
  "us.volatility.vix3m": { yahoo: "^VIX3M", name: "CBOE 3-month Volatility Index" },
  "us.volatility.vix6m": { yahoo: "^VIX6M", name: "CBOE 6-month Volatility Index" },
  "us.volatility.vix1y": { yahoo: "^VIX1Y", name: "CBOE 1-year Volatility Index" },
  "us.volatility.vvix": { yahoo: "^VVIX", name: "CBOE VIX of VIX" },
  "us.volatility.move": { yahoo: "^MOVE", name: "ICE BofAML MOVE Index" },
  "us.volatility.ovx": { yahoo: "^OVX", name: "CBOE Crude Oil Volatility" },
  "us.volatility.gvz": { yahoo: "^GVZ", name: "CBOE Gold Volatility" },
  "us.treasury.yield_13w": { yahoo: "^IRX", name: "13-week Treasury bill yield" },
  "us.treasury.yield_5y": { yahoo: "^FVX", name: "5-year Treasury yield" },
  "us.treasury.yield_10y": { yahoo: "^TNX", name: "10-year Treasury yield" },
  "us.treasury.yield_30y": { yahoo: "^TYX", name: "30-year Treasury yield" },
  "us.dollar.dxy": { yahoo: "DX-Y.NYB", name: "US Dollar Index" },
  "eu.equity_index.stoxx50": { yahoo: "^STOXX50E", name: "Euro Stoxx 50" },
  "de.equity_index.dax": { yahoo: "^GDAXI", name: "DAX" },
  "fr.equity_index.cac40": { yahoo: "^FCHI", name: "CAC 40" },
  "uk.equity_index.ftse100": { yahoo: "^FTSE", name: "FTSE 100" },
  "jp.equity_index.nikkei225": { yahoo: "^N225", name: "Nikkei 225" },
  "hk.equity_index.hang_seng": { yahoo: "^HSI", name: "Hang Seng" },
  "cn.equity_index.shanghai": { yahoo: "000001.SS", name: "SSE Composite" },
  "in.equity_index.nifty50": { yahoo: "^NSEI", name: "Nifty 50" },
  "kr.equity_index.kospi": { yahoo: "^KS11", name: "KOSPI" },
  "au.equity_index.asx200": { yahoo: "^AXJO", name: "S&P/ASX 200" },
  "ca.equity_index.tsx": { yahoo: "^GSPTSE", name: "S&P/TSX Composite" },
  "br.equity_index.bovespa": { yahoo: "^BVSP", name: "Bovespa" },
  "tr.equity_index.bist100": { yahoo: "XU100.IS", name: "BIST 100" },
  "commodity_index.bloomberg": { yahoo: "^BCOM", name: "Bloomberg Commodity Index" },
};

/** Futures roots by the exchange Yahoo lists them on, so a key can carry its venue. */
export const FUTURES: Record<string, { mic: string; name: string }> = {
  ES: { mic: "XCME", name: "E-mini S&P 500" },
  NQ: { mic: "XCME", name: "E-mini Nasdaq-100" },
  YM: { mic: "XCBT", name: "E-mini Dow" },
  RTY: { mic: "XCME", name: "E-mini Russell 2000" },
  CL: { mic: "XNYM", name: "WTI crude oil" },
  BZ: { mic: "XNYM", name: "Brent crude oil" },
  NG: { mic: "XNYM", name: "Natural gas" },
  RB: { mic: "XNYM", name: "RBOB gasoline" },
  HO: { mic: "XNYM", name: "Heating oil" },
  GC: { mic: "XCEC", name: "Gold" },
  SI: { mic: "XCEC", name: "Silver" },
  HG: { mic: "XCEC", name: "Copper" },
  PL: { mic: "XNYM", name: "Platinum" },
  PA: { mic: "XNYM", name: "Palladium" },
  ZC: { mic: "XCBT", name: "Corn" },
  ZW: { mic: "XCBT", name: "Chicago wheat" },
  KE: { mic: "XCBT", name: "KC HRW wheat" },
  ZS: { mic: "XCBT", name: "Soybeans" },
  ZM: { mic: "XCBT", name: "Soybean meal" },
  ZL: { mic: "XCBT", name: "Soybean oil" },
  ZO: { mic: "XCBT", name: "Oats" },
  ZR: { mic: "XCBT", name: "Rough rice" },
  KC: { mic: "IFUS", name: "Coffee" },
  SB: { mic: "IFUS", name: "Sugar No. 11" },
  CC: { mic: "IFUS", name: "Cocoa" },
  CT: { mic: "IFUS", name: "Cotton" },
  OJ: { mic: "IFUS", name: "Orange juice" },
  LE: { mic: "XCME", name: "Live cattle" },
  GF: { mic: "XCME", name: "Feeder cattle" },
  HE: { mic: "XCME", name: "Lean hogs" },
  ZT: { mic: "XCBT", name: "2-year Treasury note" },
  ZF: { mic: "XCBT", name: "5-year Treasury note" },
  ZN: { mic: "XCBT", name: "10-year Treasury note" },
  ZB: { mic: "XCBT", name: "Treasury bond" },
  "6E": { mic: "XCME", name: "Euro FX" },
  "6J": { mic: "XCME", name: "Japanese yen" },
  "6B": { mic: "XCME", name: "British pound" },
  BTC: { mic: "XCME", name: "Bitcoin" },
};

export type YahooSymbol = {
  yahoo: string;
  kind: "security" | "future" | "fx" | "crypto" | "series";
  /** The venues the listing may be on (securities only; any venue for the rest). */
  venues?: readonly string[];
  /** A name for it, when this table knows one. */
  name?: string;
};

/** How Yahoo spells an instrument key. */
export function yahooSymbol(key: string): YahooSymbol {
  const { kind, id } = parseInstrument(key);
  if (kind === "security") {
    const [mic, code] = id.includes(":") ? (id.split(":", 2) as [string, string]) : [undefined, id];
    if (!mic) return { yahoo: us(code), kind, venues: US };
    const venue = VENUES[mic.toUpperCase()];
    if (!venue) throw new DataError("unsupported", `Yahoo has no symbol for ${id}`, { source: YAHOO });
    return { yahoo: venue.spell(code), kind, venues: venue.venues };
  }
  if (kind === "future") {
    const root = id.includes(":") ? (id.split(":").at(-1) as string) : id;
    return { yahoo: `${root}=F`, kind, ...(FUTURES[root] ? { name: FUTURES[root].name } : {}) };
  }
  if (kind === "fx") return { yahoo: `${id}=X`, kind };
  if (kind === "crypto") {
    const [base, quote] = id.split("-") as [string, string];
    const dollar = ["USDT", "USDC", "USD", "FDUSD", "BUSD"].includes(quote);
    return { yahoo: `${base}-${dollar ? "USD" : quote}`, kind };
  }
  const series = SERIES[id];
  if (!series) {
    throw new DataError(
      "unsupported",
      `Yahoo has no price series ${id}; find_instrument names the series there are`,
      { source: YAHOO },
    );
  }
  return { yahoo: series.yahoo, kind, name: series.name };
}

/** The instrument key of a symbol Yahoo names, by the kind it says it is; undefined when there is none. */
export function keyOf(
  symbol: string,
  quoteType: string | undefined,
  exchange: string | undefined,
): string | undefined {
  const type = (quoteType ?? "").toUpperCase();
  if (type === "FUTURE") {
    const root = symbol.replace(/=F$/, "");
    const mic = FUTURES[root]?.mic;
    return mic ? `future:${mic}:${root}` : `future:${root}`;
  }
  if (type === "CURRENCY") return /^[A-Z]{6}=X$/.test(symbol) ? `fx:${symbol.slice(0, 6)}` : undefined;
  if (type === "CRYPTOCURRENCY") return /^[A-Z0-9]+-[A-Z]+$/.test(symbol) ? `crypto:${symbol}` : undefined;
  if (type === "INDEX") {
    const found = Object.entries(SERIES).find(([, series]) => series.yahoo === symbol);
    return found ? `series:${found[0]}` : undefined;
  }
  if (US.includes(exchange ?? "") && !symbol.includes(".")) return symbol.replaceAll("-", ".");
  for (const [mic, venue] of Object.entries(VENUES)) {
    if (venue.suffix && symbol.endsWith(venue.suffix)) {
      return `${mic}:${symbol.slice(0, -venue.suffix.length).replaceAll("-", ".")}`;
    }
  }
  return undefined;
}
