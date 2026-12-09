// SPDX-License-Identifier: Apache-2.0
/**
 * The calls of yahoo-finance2 the Yahoo provider uses. Quotes and charts are read through the library's
 * own validation; the rest (quoteSummary, search, screener) unvalidated, since Yahoo changes their shapes
 * often, and read field by field with the helpers below.
 */

import YahooFinance from "yahoo-finance2";
import { REQUEST_MS } from "../../contracts/limits.js";
import { DataError } from "../errors.js";
import { YAHOO } from "./symbols.js";

type Options = { fetchOptions?: RequestInit; validateResult?: boolean };

export type YahooQuote = {
  symbol: string;
  quoteType?: string;
  exchange?: string;
  fullExchangeName?: string;
  longName?: string;
  shortName?: string;
  currency?: string;
  marketState?: string;
  regularMarketPrice?: number;
  regularMarketChange?: number;
  regularMarketChangePercent?: number;
  regularMarketTime?: Date;
  regularMarketPreviousClose?: number;
  regularMarketOpen?: number;
  regularMarketDayHigh?: number;
  regularMarketDayLow?: number;
  regularMarketVolume?: number;
  fiftyTwoWeekLow?: number;
  fiftyTwoWeekHigh?: number;
  fiftyDayAverage?: number;
  twoHundredDayAverage?: number;
  marketCap?: number;
  exchangeTimezoneName?: string;
};
export type YahooChart = {
  meta: {
    symbol: string;
    currency?: string | null;
    exchangeName?: string;
    fullExchangeName?: string;
    instrumentType?: string;
    longName?: string;
    shortName?: string;
    exchangeTimezoneName?: string;
    firstTradeDate?: Date | null;
    currentTradingPeriod?: { regular?: { start?: Date; end?: Date } };
  };
  quotes: {
    date: Date;
    open?: number | null;
    high?: number | null;
    low?: number | null;
    close?: number | null;
    volume?: number | null;
    adjclose?: number | null;
  }[];
  events?: {
    dividends?: { amount: number; date: Date }[];
    splits?: { date: Date; numerator: number; denominator: number; splitRatio?: string }[];
  };
};

/** What the provider asks of Yahoo. */
export type YahooClient = {
  quote(symbol: string, options?: unknown, module?: Options): Promise<YahooQuote>;
  quote(symbols: string[], options?: unknown, module?: Options): Promise<YahooQuote[]>;
  chart(
    symbol: string,
    options: {
      period1: string | Date;
      period2?: string | Date;
      interval: "1d" | "15m" | "60m" | "1mo";
      events?: string;
    },
    module?: Options,
  ): Promise<YahooChart>;
  quoteSummary(
    symbol: string,
    options: { modules: string[] },
    module: Options & { validateResult: false },
  ): Promise<unknown>;
  search(
    query: string,
    options: { quotesCount?: number; newsCount?: number; enableFuzzyQuery?: boolean },
    module: Options & { validateResult: false },
  ): Promise<unknown>;
  screener(
    options: { scrIds: string; count?: number },
    query: undefined,
    module: Options & { validateResult: false },
  ): Promise<unknown>;
};

export function defaultClient(fetchImpl: typeof globalThis.fetch = fetch): YahooClient {
  const silent = { info() {}, warn() {}, error() {}, debug() {}, dir() {} };
  return new YahooFinance({
    suppressNotices: ["yahooSurvey", "ripHistorical"],
    logger: silent,
    fetch: answeredOrThrown(fetchImpl),
  } as never) as unknown as YahooClient;
}

/**
 * Every request to Yahoo ends within its time (the answer's body included), and Yahoo's API answers
 * that are not OK become errors carrying their status before the library reads them; the library
 * would otherwise print the request to the terminal.
 */
export function answeredOrThrown(
  fetchImpl: typeof globalThis.fetch,
  timeoutMs: number = REQUEST_MS.yahoo,
): typeof globalThis.fetch {
  return (async (input, init) => {
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
    const response = await fetchImpl(input, { ...init, signal });
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!response.ok && /^query\d\.finance\.yahoo\.com$/.test(url.hostname)) {
      throw Object.assign(new Error(`HTTP ${response.status}`), { code: response.status });
    }
    return response;
  }) as typeof globalThis.fetch;
}

/** A yahoo-finance2 failure as a DataError: unknown symbols are no data; anything else is the source's. */
export async function called<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (cause) {
    if (cause instanceof DataError) throw cause;
    const error = cause as { name?: string; message?: string; code?: number | string };
    const text = String(error?.message ?? cause);
    const status = typeof error?.code === "number" ? error.code : undefined;
    // The HTTP status decides when there is one; the text only when there is not.
    if (status === 429 || (status === undefined && /too many requests/i.test(text))) {
      throw new DataError("rate_limited", "Yahoo is limiting requests", { source: YAHOO });
    }
    if (
      status === 404 ||
      (status === undefined && /no data found|delisted|invalid symbol|not found|quote not found/i.test(text))
    ) {
      throw new DataError("no_data", `Yahoo: ${text}`, { source: YAHOO });
    }
    const what = error?.name === "AbortError" ? "the request was cancelled" : text;
    throw new DataError("unavailable", `Yahoo could not be read (${what})`, { source: YAHOO });
  }
}

/** Reading Yahoo's unvalidated answers: a number may come raw, as {raw, fmt}, or as text. */
export function num(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value && typeof value === "object" && "raw" in value) return num((value as { raw: unknown }).raw);
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))
    return Number(value);
  return null;
}
export function str(value: unknown): string | null {
  if (typeof value === "string") return value || null;
  if (value && typeof value === "object" && "fmt" in value) return str((value as { fmt: unknown }).fmt);
  return null;
}
/** A date as YYYY-MM-DD: from a Date, epoch seconds, {raw}, or ISO text. */
export function day(value: unknown): string | null {
  const instant = when(value);
  return instant ? instant.toISOString().slice(0, 10) : null;
}
export function when(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number") return new Date(value < 1e11 ? value * 1000 : value);
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (value && typeof value === "object" && "raw" in value) return when((value as { raw: unknown }).raw);
  return null;
}
export function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}
export function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
