// SPDX-License-Identifier: Apache-2.0
/**
 * The market views, built here from Yahoo's quotes and screeners and FRED's rates: each view is a set of
 * instruments quoted together, or of rates read at their latest observation.
 */

import { addDays } from "../../contracts/index.js";
import type { Call, MarketView, MarketViewName } from "../capabilities.js";
import { DataError } from "../errors.js";
import { FRED, FredClient } from "../fred/provider.js";
import { arr, called, num, obj, str, type YahooClient, type YahooQuote } from "./client.js";
import { YAHOO } from "./symbols.js";

type Listed = readonly (readonly [string, string])[];

const INDICES: Listed = [
  ["^GSPC", "S&P 500"],
  ["^IXIC", "Nasdaq Composite"],
  ["^NDX", "Nasdaq-100"],
  ["^DJI", "Dow Jones Industrial Average"],
  ["^RUT", "Russell 2000"],
  ["^NYA", "NYSE Composite"],
  ["^SOX", "PHLX Semiconductor"],
];
const SECTORS: Listed = [
  ["XLK", "Information technology"],
  ["XLC", "Communication services"],
  ["XLY", "Consumer discretionary"],
  ["XLP", "Consumer staples"],
  ["XLE", "Energy"],
  ["XLF", "Financials"],
  ["XLV", "Health care"],
  ["XLI", "Industrials"],
  ["XLB", "Materials"],
  ["XLRE", "Real estate"],
  ["XLU", "Utilities"],
];
const QUOTED: Partial<Record<MarketViewName, Listed>> = {
  indices: INDICES,
  sectors: SECTORS,
  energy: [
    ["CL=F", "WTI crude oil"],
    ["BZ=F", "Brent crude oil"],
    ["NG=F", "Natural gas"],
    ["RB=F", "RBOB gasoline"],
    ["HO=F", "Heating oil"],
  ],
  metals: [
    ["GC=F", "Gold"],
    ["SI=F", "Silver"],
    ["HG=F", "Copper"],
    ["PL=F", "Platinum"],
    ["PA=F", "Palladium"],
  ],
  agriculture: [
    ["ZC=F", "Corn"],
    ["ZW=F", "Wheat"],
    ["ZS=F", "Soybeans"],
    ["KC=F", "Coffee"],
    ["SB=F", "Sugar No. 11"],
    ["CC=F", "Cocoa"],
    ["CT=F", "Cotton"],
  ],
  livestock: [
    ["LE=F", "Live cattle"],
    ["GF=F", "Feeder cattle"],
    ["HE=F", "Lean hogs"],
  ],
  fx: [
    ["DX-Y.NYB", "US Dollar Index"],
    ["EURUSD=X", "EUR/USD"],
    ["USDJPY=X", "USD/JPY"],
    ["GBPUSD=X", "GBP/USD"],
    ["USDCHF=X", "USD/CHF"],
    ["AUDUSD=X", "AUD/USD"],
    ["USDCAD=X", "USD/CAD"],
    ["NZDUSD=X", "NZD/USD"],
    ["USDCNY=X", "USD/CNY"],
    ["USDTRY=X", "USD/TRY"],
    ["USDMXN=X", "USD/MXN"],
  ],
  crypto: [
    ["BTC-USD", "Bitcoin"],
    ["ETH-USD", "Ethereum"],
    ["SOL-USD", "Solana"],
    ["XRP-USD", "XRP"],
    ["BNB-USD", "BNB"],
    ["DOGE-USD", "Dogecoin"],
    ["ADA-USD", "Cardano"],
    ["AVAX-USD", "Avalanche"],
    ["LINK-USD", "Chainlink"],
    ["DOT-USD", "Polkadot"],
  ],
  cross_asset: [
    ["^GSPC", "S&P 500"],
    ["^TNX", "10-year Treasury yield"],
    ["^VIX", "VIX"],
    ["DX-Y.NYB", "US Dollar Index"],
    ["GC=F", "Gold"],
    ["CL=F", "WTI crude oil"],
    ["HG=F", "Copper"],
    ["BTC-USD", "Bitcoin"],
    ["TLT", "20+ year Treasury bond ETF"],
    ["HYG", "High yield corporate bond ETF"],
  ],
  commodity_benchmarks: [
    ["^BCOM", "Bloomberg Commodity Index"],
    ["DBC", "Invesco DB Commodity Index ETF"],
    ["GSG", "iShares S&P GSCI Commodity ETF"],
    ["^OVX", "CBOE crude oil volatility"],
    ["^GVZ", "CBOE gold volatility"],
  ],
};
/** Quoted symbols whose price is a percent: their change is in percentage points. */
const PERCENT = new Set(["^TNX", "^IRX", "^FVX", "^TYX"]);

/** FRED series for the rate views: code and label. */
const RATES: Partial<Record<MarketViewName, Listed>> = {
  central_banks: [
    ["DFEDTARU", "Fed funds target range, upper"],
    ["DFEDTARL", "Fed funds target range, lower"],
    ["ECBDFR", "ECB deposit facility rate"],
    ["IUDSOIA", "Bank of England SONIA"],
    ["IRSTCI01JPM156N", "Japan call money rate"],
    ["IRSTCI01CAM156N", "Canada overnight rate"],
  ],
  credit_spreads: [
    ["BAMLC0A0CM", "US investment grade OAS"],
    ["BAMLH0A0HYM2", "US high yield OAS"],
    ["BAMLH0A1HYBB", "US BB OAS"],
    ["BAMLH0A2HYB", "US B OAS"],
    ["BAMLH0A3HYC", "US CCC and lower OAS"],
    ["BAA10Y", "Moody's Baa less 10-year Treasury"],
    ["AAA10Y", "Moody's Aaa less 10-year Treasury"],
  ],
  tips_breakevens: [
    ["T5YIE", "5-year breakeven inflation"],
    ["T10YIE", "10-year breakeven inflation"],
    ["T5YIFR", "5-year, 5-year forward inflation expectation"],
    ["DFII5", "5-year TIPS yield"],
    ["DFII10", "10-year TIPS yield"],
  ],
  rate_indicators: [
    ["DFF", "Effective fed funds rate"],
    ["SOFR", "SOFR"],
    ["DFEDTARU", "Fed funds target, upper"],
    ["DGS3MO", "3-month Treasury bill"],
    ["T10Y2Y", "10-year less 2-year spread"],
    ["T10Y3M", "10-year less 3-month spread"],
  ],
  macro: [
    ["CPIAUCSL", "CPI, all items (index)"],
    ["CPILFESL", "Core CPI (index)"],
    ["PCEPILFE", "Core PCE price index"],
    ["UNRATE", "Unemployment rate"],
    ["PAYEMS", "Nonfarm payrolls (thousands)"],
    ["ICSA", "Initial jobless claims"],
    ["A191RL1Q225SBEA", "Real GDP growth, annualized"],
    ["INDPRO", "Industrial production"],
    ["RSAFS", "Retail sales"],
    ["UMCSENT", "Michigan consumer sentiment"],
    ["FEDFUNDS", "Fed funds rate"],
    ["DGS10", "10-year Treasury yield"],
  ],
};
const CURVE: Listed = [
  ["DGS1MO", "1M"],
  ["DGS3MO", "3M"],
  ["DGS6MO", "6M"],
  ["DGS1", "1Y"],
  ["DGS2", "2Y"],
  ["DGS3", "3Y"],
  ["DGS5", "5Y"],
  ["DGS7", "7Y"],
  ["DGS10", "10Y"],
  ["DGS20", "20Y"],
  ["DGS30", "30Y"],
];

export async function marketView(
  client: YahooClient,
  fred: FredClient | undefined,
  view: MarketViewName,
  now: Date,
  call?: Call,
): Promise<MarketView> {
  const rates = fred ?? new FredClient();
  const listed = QUOTED[view];
  if (listed) return quoted(client, listed, view === "sectors", call);
  if (view === "equity_summary") {
    const [indices, sectors] = await Promise.all([
      quoted(client, INDICES, false, call),
      quoted(client, SECTORS, true, call),
    ]);
    const up = sectors.rows.filter((row) => (num(obj(row.change).percent) ?? 0) > 0).length;
    return {
      ...indices,
      rows: [...indices.rows, ...sectors.rows],
      summary: {
        sectors_up: up,
        sectors_down: sectors.rows.length - up,
        breadth_basis: "the 11 SPDR sector ETFs",
      },
      missing: [...indices.missing, ...sectors.missing],
    };
  }
  if (view === "gainers" || view === "losers" || view === "most_active") {
    const scr = { gainers: "day_gainers", losers: "day_losers", most_active: "most_actives" }[view];
    const raw = await called(() =>
      client.screener({ scrIds: scr, count: 25 }, undefined, {
        validateResult: false,
        fetchOptions: call?.signal ? { signal: call.signal } : {},
      }),
    );
    const quotes = arr(obj(raw).quotes).map(obj);
    const rows = quotes.map((q) => ({
      instrument: str(q.symbol) ?? "?",
      name: str(q.longName) ?? str(q.shortName),
      price: num(q.regularMarketPrice),
      change: { absolute: num(q.regularMarketChange), percent: num(q.regularMarketChangePercent) },
      volume: num(q.regularMarketVolume),
      market_cap: num(q.marketCap),
    }));
    const times = quotes.map((q) => num(q.regularMarketTime)).filter((t): t is number => t !== null);
    return {
      rows,
      summary: { screen: `Yahoo's ${scr.replaceAll("_", " ")} screen of US stocks` },
      missing: [],
      coverage: null,
      through: times.length
        ? new Date(Math.max(...times) * (Math.max(...times) < 1e11 ? 1000 : 1)).toISOString().slice(0, 10)
        : null,
      more: num(obj(raw).total) !== null && (num(obj(raw).total) as number) > rows.length,
    };
  }
  if (view === "volatility") {
    const names = ["^VIX", "^VIX9D", "^VIX3M", "^VIX6M", "^VIX1Y", "^VVIX"];
    const quotes = await quotesOf(client, names, call);
    const at = (symbol: string) => {
      const q = quotes.get(symbol);
      return q ? { price: q.regularMarketPrice ?? null, change: q.regularMarketChange ?? null } : null;
    };
    const spot = at("^VIX")?.price ?? null;
    const threeMonth = at("^VIX3M")?.price ?? null;
    return {
      rows: [],
      summary: {
        spot: at("^VIX"),
        vix_9d: at("^VIX9D"),
        vix_3m: at("^VIX3M"),
        vix_6m: at("^VIX6M"),
        vix_1y: at("^VIX1Y"),
        vvix: at("^VVIX"),
        structure:
          spot === null || threeMonth === null
            ? null
            : spot < threeMonth
              ? "contango (spot below 3-month: calm)"
              : "backwardation (spot above 3-month: stress)",
      },
      missing: names.filter((name) => !quotes.has(name)).map((key) => ({ key, reason: "no quote" })),
      coverage: null,
      through: dateOf([...quotes.values()]),
      more: false,
    };
  }
  if (view === "yield_curve") {
    const points = await latestRates(rates, CURVE, call);
    return {
      rows: points.rows.map((row) => ({
        maturity: row.label,
        series: row.code,
        unit: { kind: "percent" },
        latest: { value: row.value, date: row.date },
        previous: { value: row.previous, date: row.previousDate },
      })),
      summary: (() => {
        const ten = points.rows.find((row) => row.label === "10Y")?.value;
        const two = points.rows.find((row) => row.label === "2Y")?.value;
        const three = points.rows.find((row) => row.label === "3M")?.value;
        return {
          "10y_less_2y":
            ten !== undefined && two !== undefined && ten !== null && two !== null ? round(ten - two) : null,
          "10y_less_3m":
            ten !== undefined && three !== undefined && ten !== null && three !== null
              ? round(ten - three)
              : null,
          basis: "US Treasury constant-maturity yields (FRED)",
        };
      })(),
      missing: points.missing,
      coverage: null,
      through: points.through,
      more: false,
    };
  }
  if (view === "sector_rotation") {
    const today = now.toISOString().slice(0, 10);
    const rows = await Promise.all(
      SECTORS.map(async ([symbol, name]) => {
        try {
          const chart = await called(() =>
            client.chart(
              symbol,
              { period1: addDays(today, -100), interval: "1d" },
              {
                fetchOptions: call?.signal ? { signal: call.signal } : {},
              },
            ),
          );
          const closes = chart.quotes
            .map((row) => row.adjclose ?? row.close)
            .filter((c): c is number => typeof c === "number" && Number.isFinite(c));
          const back = (n: number) => {
            const last = closes.at(-1);
            const then = closes.at(-1 - n);
            return last !== undefined && then ? round(((last - then) / then) * 100) : null;
          };
          return { instrument: symbol, name, return_1w: back(5), return_1m: back(21), return_3m: back(63) };
        } catch (error) {
          if (call?.signal?.aborted) throw error;
          return { instrument: symbol, name, return_1w: null, return_1m: null, return_3m: null };
        }
      }),
    );
    rows.sort((a, b) => (b.return_1m ?? -Infinity) - (a.return_1m ?? -Infinity));
    return {
      rows,
      summary: {
        leaders_1m: rows.slice(0, 3).map((row) => row.name),
        laggards_1m: rows.slice(-3).map((row) => row.name),
        basis: "total returns of the SPDR sector ETFs, in percent",
      },
      missing: [],
      coverage: null,
      through: today,
      more: false,
    };
  }
  const series = RATES[view];
  if (series) {
    const read = await latestRates(rates, series, call);
    const extra =
      view === "rate_indicators"
        ? await quotesOf(client, ["^MOVE"], call).catch(() => new Map<string, YahooQuote>())
        : new Map<string, YahooQuote>();
    const move = extra.get("^MOVE");
    return {
      rows: [
        ...read.rows.map((row) => ({
          instrument: row.label,
          series: row.code,
          price: row.value,
          date: row.date,
          change: {
            absolute: row.value !== null && row.previous !== null ? round(row.value - row.previous) : null,
            percent: null,
            ...(view === "macro" ? {} : { absolute_unit: { kind: "percentage_points" } }),
          },
          previous: { value: row.previous, date: row.previousDate },
        })),
        ...(move
          ? [
              {
                instrument: "ICE BofAML MOVE index",
                series: "^MOVE",
                price: move.regularMarketPrice ?? null,
                change: {
                  absolute: move.regularMarketChange ?? null,
                  percent: move.regularMarketChangePercent ?? null,
                },
              },
            ]
          : []),
      ],
      summary: {
        basis: `latest observations from ${FRED}${move ? " and Yahoo" : ""}, against the observation before`,
      },
      missing: read.missing,
      coverage: null,
      through: read.through,
      more: false,
    };
  }
  throw new DataError("invalid", `No market view named ${view}`, { source: YAHOO });
}

async function quotesOf(
  client: YahooClient,
  symbols: readonly string[],
  call?: Call,
): Promise<Map<string, YahooQuote>> {
  const answer = await called(() =>
    client.quote([...symbols], {}, { fetchOptions: call?.signal ? { signal: call.signal } : {} }),
  );
  return new Map((Array.isArray(answer) ? answer : [answer]).filter(Boolean).map((q) => [q.symbol, q]));
}

async function quoted(
  client: YahooClient,
  listed: Listed,
  ranked: boolean,
  call?: Call,
): Promise<MarketView> {
  const quotes = await quotesOf(
    client,
    listed.map(([symbol]) => symbol),
    call,
  );
  const rows = listed.flatMap(([symbol, name]) => {
    const q = quotes.get(symbol);
    if (!q) return [];
    return [
      {
        instrument: symbol,
        name,
        price: q.regularMarketPrice ?? null,
        currency: q.currency ?? null,
        change: {
          absolute: q.regularMarketChange ?? null,
          percent: q.regularMarketChangePercent ?? null,
          ...(PERCENT.has(symbol) ? { absolute_unit: { kind: "percentage_points" } } : {}),
        },
        range_52w: { low: q.fiftyTwoWeekLow ?? null, high: q.fiftyTwoWeekHigh ?? null },
        market_state: q.marketState?.toLowerCase() ?? null,
        time: q.regularMarketTime?.toISOString() ?? null,
      },
    ];
  });
  if (ranked) rows.sort((a, b) => (b.change.percent ?? -Infinity) - (a.change.percent ?? -Infinity));
  return {
    rows,
    summary: {},
    missing: listed.filter(([symbol]) => !quotes.has(symbol)).map(([key]) => ({ key, reason: "no quote" })),
    coverage: {
      requested: listed.length,
      measured: rows.length,
      byReason:
        rows.length < listed.length ? [{ reason: "no quote", count: listed.length - rows.length }] : [],
    },
    through: dateOf([...quotes.values()]),
    more: false,
  };
}

async function latestRates(fred: FredClient, series: Listed, call?: Call) {
  const read = await Promise.all(
    series.map(async ([code, label]) => {
      try {
        const points = (await fred.observations(code, call?.signal)).filter((point) => point.value !== null);
        const last = points.at(-1);
        const before = points.at(-2);
        return last
          ? {
              code,
              label,
              value: last.value,
              date: last.date,
              previous: before?.value ?? null,
              previousDate: before?.date ?? null,
            }
          : { code, label, missing: "no observations" };
      } catch (error) {
        if (call?.signal?.aborted) throw error;
        return { code, label, missing: error instanceof Error ? error.message : String(error) };
      }
    }),
  );
  const rows = read.flatMap((row) => ("missing" in row ? [] : [row]));
  if (!rows.length) {
    throw new DataError("unavailable", `${FRED} could not be read for this view`, { source: FRED });
  }
  return {
    rows,
    missing: read.flatMap((row) => ("missing" in row ? [{ key: row.code, reason: row.missing }] : [])),
    through:
      rows
        .map((row) => row.date)
        .sort()
        .at(-1) ?? null,
  };
}

function dateOf(quotes: readonly YahooQuote[]): string | null {
  const times = quotes
    .map((q) => q.regularMarketTime?.getTime())
    .filter((t): t is number => typeof t === "number");
  return times.length ? new Date(Math.max(...times)).toISOString().slice(0, 10) : null;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
