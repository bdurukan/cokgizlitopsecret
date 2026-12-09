// SPDX-License-Identifier: Apache-2.0
/**
 * Yahoo as a provider, read without a key: quotes and daily and intraday bars of securities, futures,
 * currency pairs, crypto and price series; company profiles, analysts' estimates and the calendar; news;
 * instrument search; splits and dividends; the largest institutional holders; technical indicators
 * computed here from its daily bars; and the market views.
 *
 * Listings: a bare ticker is a US listing (share classes spelled the Yahoo way, BRK.B as BRK-B);
 * MIC:SYMBOL maps through a table, and the listing Yahoo resolves must be on that venue, or Yahoo is said
 * not to cover it. Daily prices are adjusted for splits and dividends by Yahoo's adjusted close; a bar
 * without one is left out, never shown unadjusted. An unfinished session is never a daily bar, and a
 * session is final once a later one has a bar.
 */

import { addDays, errorText } from "../../contracts/index.js";
import type {
  Call,
  Capability,
  DailyBar,
  DailyBars,
  DataProvider,
  Instrument,
  InstrumentMatch,
  NEWS_TOPICS,
  Quote,
} from "../capabilities.js";
import { DataError } from "../errors.js";
import { type FredClient, searchCatalog } from "../fred/provider.js";
import { htmlText } from "../http.js";
import { parseInstrument } from "../instrument-key.js";
import { TECHNICALS_SESSIONS, technicalsOf } from "../local/technicals.js";
import {
  arr,
  called,
  day,
  defaultClient,
  num,
  obj,
  str,
  when,
  type YahooChart,
  type YahooClient,
  type YahooQuote,
} from "./client.js";
import { marketView } from "./markets.js";
import { keyOf, YAHOO, yahooSymbol } from "./symbols.js";

export type { YahooClient };

type Article = {
  id: string;
  title: string | null;
  publisher: string | null;
  url: string | null;
  published_at: string | null;
  time_kind: string | null;
  related: string[];
};

export function yahooProvider(
  options: {
    client?: YahooClient;
    fetch?: typeof globalThis.fetch;
    now?: () => Date;
    fred?: FredClient;
  } = {},
) {
  const client = options.client ?? defaultClient(options.fetch);
  const now = options.now ?? (() => new Date());
  const fetchOptions = (call?: Call) => ({ fetchOptions: call?.signal ? { signal: call.signal } : {} });
  /** Articles seen, by id, so that one can be read by its id. */
  const seen = new Map<string, Article>();

  const chartOf = async (key: string, window: { from: string; to: string }, signal?: AbortSignal) => {
    const listing = yahooSymbol(key);
    // A week past `to` shows whether its last session is final (a later one exists).
    const answer = await called(() =>
      client.chart(
        listing.yahoo,
        { period1: window.from, period2: addDays(window.to, 8), interval: "1d" },
        { fetchOptions: signal ? { signal } : {} },
      ),
    );
    if (listing.venues && !listing.venues.includes(answer.meta.exchangeName ?? ""))
      throw elsewhere(key, answer.meta.fullExchangeName);
    return { answer, listing };
  };
  const daily = async (key: string, window: { from: string; to: string }, signal?: AbortSignal) => {
    const { answer, listing } = await chartOf(key, window, signal);
    return bars(
      answer,
      window,
      now(),
      listing.kind === "security" || listing.kind === "series" ? "adjusted" : "raw",
    );
  };
  const single = async (key: string, call?: Call): Promise<Quote> => {
    const listing = yahooSymbol(key);
    const answer = await called(() => client.quote(listing.yahoo, {}, fetchOptions(call)));
    // An empty answer is how Yahoo says it has no such listing.
    if (!answer) throw new DataError("no_data", `Yahoo has no quote for ${key}`, { source: YAHOO });
    if (listing.venues && !listing.venues.includes(answer.exchange ?? ""))
      throw elsewhere(key, answer.fullExchangeName);
    return quote(answer, key);
  };
  const security = (symbol: string) => {
    const listing = yahooSymbol(symbol);
    if (listing.kind !== "security") {
      throw new DataError("invalid", `Yahoo: ${symbol} is not a listed security`, { source: YAHOO });
    }
    return listing;
  };
  const summary = async (symbol: string, modules: string[], call?: Call) => {
    const listing = security(symbol);
    const raw = await called(() =>
      client.quoteSummary(listing.yahoo, { modules }, { validateResult: false, ...fetchOptions(call) }),
    );
    const answer = obj(raw);
    if (!Object.keys(answer).length)
      throw new DataError("no_data", `Yahoo has no profile for ${symbol}`, { source: YAHOO });
    return answer;
  };

  return {
    name: YAHOO,
    capabilities: {
      quotes: {
        quote: single,
        // One by one: a listing that has no quote is said, and the rest stand.
        many: async (keys, call?) => {
          const answers = await Promise.allSettled(keys.map((key) => single(key, call)));
          const first = answers[0];
          if (first?.status === "rejected" && answers.every((answer) => answer.status === "rejected")) {
            throw first.reason;
          }
          return {
            quotes: answers.flatMap((answer, i) =>
              answer.status === "fulfilled" ? [{ instrument: keys[i] as string, quote: answer.value }] : [],
            ),
            errors: answers.flatMap((answer, i) =>
              answer.status === "rejected"
                ? [
                    {
                      instrument: keys[i] as string,
                      message: errorText(answer.reason),
                      ...(answer.reason instanceof DataError ? { kind: answer.reason.kind } : {}),
                    },
                  ]
                : [],
            ),
          };
        },
      },
      priceHistory: {
        daily: (key, window, call?) => daily(key, window, call?.signal),
        // Both listings from Yahoo, or neither.
        dailyPair: async ([first, second], window, call?) => [
          await daily(first, window, call?.signal),
          await daily(second, window, call?.signal),
        ],
        intraday: async (key, { interval, start, end, limit }, call) => {
          const listing = yahooSymbol(key);
          const answer = await called(() =>
            client.chart(
              listing.yahoo,
              {
                period1: start,
                ...(end ? { period2: new Date(Date.parse(end) + 1000) } : {}),
                interval: interval === "1h" ? "60m" : "15m",
              },
              fetchOptions(call),
            ),
          );
          if (listing.venues && !listing.venues.includes(answer.meta.exchangeName ?? ""))
            throw elsewhere(key, answer.meta.fullExchangeName);
          const zone = answer.meta.exchangeTimezoneName;
          const all = answer.quotes.filter((row) => Number.isFinite(row.close));
          const shown = all.slice(-limit);
          const sessionEnd = answer.meta.currentTradingPeriod?.regular?.end;
          const open = sessionEnd ? now() < sessionEnd : false;
          const before = all.length > shown.length ? all[all.length - shown.length - 1] : undefined;
          return {
            instrument: instrumentOf(answer.meta, key),
            price_basis: "as traded",
            missing_sessions: 0,
            incomplete_because: null,
            history_from: null,
            bars: shown.map((row, i) => ({
              start: row.date.toISOString(),
              date: localDate(row.date, zone),
              open: row.open ?? null,
              high: row.high ?? null,
              low: row.low ?? null,
              close: row.close ?? null,
              volume: row.volume ?? null,
              revision: open && i === shown.length - 1 ? ("provisional" as const) : ("final" as const),
            })),
            earlier_end: before ? before.date.toISOString() : null,
          };
        },
      },
      technicals: {
        latest: async (key, call) => {
          const today = now().toISOString().slice(0, 10);
          // Enough calendar days for the sessions the longest indicator needs.
          const answer = await daily(
            key,
            { from: addDays(today, -Math.ceil(TECHNICALS_SESSIONS * 1.6)), to: today },
            call?.signal,
          );
          if (!answer.bars.length)
            throw new DataError("no_data", `Yahoo has no daily bars for ${key}`, { source: YAHOO });
          return technicalsOf(answer);
        },
      },
      profiles: {
        profile: async (symbol, call) => {
          const answer = await summary(
            symbol,
            [
              "assetProfile",
              "summaryDetail",
              "defaultKeyStatistics",
              "financialData",
              "price",
              "fundProfile",
            ],
            call,
          );
          const profile = obj(answer.assetProfile);
          const detail = obj(answer.summaryDetail);
          const stats = obj(answer.defaultKeyStatistics);
          const financial = obj(answer.financialData);
          const price = obj(answer.price);
          const marketCap = num(price.marketCap) ?? num(detail.marketCap);
          return {
            instrument: {
              key: symbol,
              name: str(price.longName) ?? str(price.shortName) ?? symbol,
              currency: str(price.currency),
              venue: str(price.exchangeName),
              classification: { instrument_type: str(price.quoteType)?.toLowerCase() ?? null },
            },
            sector: str(profile.sector),
            industry_group: null,
            industry: str(profile.industry),
            sub_industry: null,
            country: str(profile.country),
            financial_currency: str(financial.financialCurrency),
            market_cap: marketCap,
            market_cap_basis:
              marketCap === null ? null : "price times shares outstanding, as Yahoo reports it",
            market_cap_price_date: day(price.regularMarketTime),
            enterprise_value: num(stats.enterpriseValue),
            pe_ratio: num(detail.trailingPE),
            forward_pe: num(detail.forwardPE) ?? num(stats.forwardPE),
            peg_ratio: num(stats.pegRatio),
            price_to_book: num(stats.priceToBook),
            price_to_sales: num(detail.priceToSalesTrailing12Months),
            profit_margin: num(financial.profitMargins) ?? num(stats.profitMargins),
            operating_margin: num(financial.operatingMargins),
            return_on_assets: num(financial.returnOnAssets),
            return_on_equity: num(financial.returnOnEquity),
            revenue_growth: num(financial.revenueGrowth),
            earnings_growth: num(financial.earningsGrowth),
            total_cash: num(financial.totalCash),
            total_debt: num(financial.totalDebt),
            debt_to_equity: num(financial.debtToEquity),
            current_ratio: num(financial.currentRatio),
            quick_ratio: num(financial.quickRatio),
            dividend_rate: num(detail.dividendRate),
            dividend_yield: num(detail.dividendYield),
            payout_ratio: num(detail.payoutRatio),
            beta: num(detail.beta) ?? num(stats.beta),
            shares_outstanding: num(stats.sharesOutstanding),
            float_shares: num(stats.floatShares),
            employees: num(profile.fullTimeEmployees),
            website: str(profile.website),
            description: str(profile.longBusinessSummary) ?? str(obj(answer.fundProfile).legalType),
            shares_short: num(stats.sharesShort),
            days_to_cover: num(stats.shortRatio),
            short_interest_of_float: num(stats.shortPercentOfFloat),
            institutional_ownership: num(stats.heldPercentInstitutions),
            insider_ownership: num(stats.heldPercentInsiders),
            fund_yield: num(detail.yield),
            nav_price: num(detail.navPrice),
            five_year_avg_return: num(stats.fiveYearAverageReturn),
            beta_3y: num(stats.beta3Year),
            dataset_status: { refreshed_at: when(price.regularMarketTime)?.toISOString() ?? null },
          };
        },
        analyst: async (symbol, call) => {
          const answer = await summary(
            symbol,
            ["financialData", "recommendationTrend", "earningsTrend", "upgradeDowngradeHistory"],
            call,
          );
          const financial = obj(answer.financialData);
          const trend = arr(obj(answer.recommendationTrend).trend).map(obj);
          const current = trend.find((row) => str(row.period) === "0m") ?? trend[0] ?? {};
          const estimates = arr(obj(answer.earningsTrend).trend).map(obj);
          const changes = arr(obj(answer.upgradeDowngradeHistory).history).map(obj).slice(0, 8);
          return {
            recommendation: str(financial.recommendationKey),
            recommendation_mean: num(financial.recommendationMean),
            analysts: num(financial.numberOfAnalystOpinions),
            current_price: num(financial.currentPrice),
            target_mean_price: num(financial.targetMeanPrice),
            target_median_price: num(financial.targetMedianPrice),
            target_low_price: num(financial.targetLowPrice),
            target_high_price: num(financial.targetHighPrice),
            ratings: {
              strong_buy: num(current.strongBuy),
              buy: num(current.buy),
              hold: num(current.hold),
              sell: num(current.sell),
              strong_sell: num(current.strongSell),
            },
            eps_estimates: estimates.map((row) => {
              const eps = obj(row.earningsEstimate);
              const revenue = obj(row.revenueEstimate);
              return {
                period: str(row.period),
                period_end: day(row.endDate),
                eps_average: num(eps.avg),
                eps_low: num(eps.low),
                eps_high: num(eps.high),
                eps_year_ago: num(eps.yearAgoEps),
                eps_analysts: num(eps.numberOfAnalysts),
                revenue_average: num(revenue.avg),
                revenue_low: num(revenue.low),
                revenue_high: num(revenue.high),
                revenue_growth: num(revenue.growth),
              };
            }),
            recent_rating_changes: changes.map((row) => ({
              date: day(row.epochGradeDate),
              firm: str(row.firm),
              action: str(row.action),
              from: str(row.fromGrade),
              to: str(row.toGrade),
            })),
          };
        },
        calendar: async (symbol, call) => {
          const answer = await summary(symbol, ["calendarEvents", "summaryDetail"], call);
          const events = obj(answer.calendarEvents);
          const earnings = obj(events.earnings);
          const dates = arr(earnings.earningsDate)
            .map(day)
            .filter((date): date is string => Boolean(date));
          const detail = obj(answer.summaryDetail);
          return {
            earnings: dates.length
              ? {
                  earnings_date: dates[0],
                  ...(dates.length > 1 ? { earnings_date_range_end: dates.at(-1) } : {}),
                  estimated: earnings.isEarningsDateEstimate === true,
                  eps_estimate: num(earnings.earningsAverage),
                  eps_low: num(earnings.earningsLow),
                  eps_high: num(earnings.earningsHigh),
                  revenue_estimate: num(earnings.revenueAverage),
                  revenue_low: num(earnings.revenueLow),
                  revenue_high: num(earnings.revenueHigh),
                }
              : "no next date announced yet",
            dividend: {
              ex_date: day(events.exDividendDate) ?? day(detail.exDividendDate),
              pay_date: day(events.dividendDate),
              rate: num(detail.dividendRate),
              yield: num(detail.dividendYield),
            },
          };
        },
      },
      ownership: {
        holders: async (symbol, { limit, quarter, after }, call) => {
          const answer = await summary(symbol, ["institutionOwnership", "price"], call);
          const price = obj(answer.price);
          const list = arr(obj(answer.institutionOwnership).ownershipList).map(obj);
          const reported = list
            .map((row) => day(row.reportDate))
            .filter((date): date is string => Boolean(date));
          const latest = reported.sort().at(-1) ?? null;
          if (quarter && latest && quarter !== latest && quarterEnd(quarter) !== quarterEnd(latest)) {
            throw new DataError(
              "invalid",
              `Yahoo serves the latest reported holdings only (as of ${latest}); leave out the quarter`,
              { source: YAHOO },
            );
          }
          const start = after ? Number(after) : 0;
          const rows = list
            .sort((a, b) => (num(b.value) ?? 0) - (num(a.value) ?? 0))
            .slice(start, start + limit);
          return {
            instrument: {
              key: symbol,
              name: str(price.longName) ?? str(price.shortName) ?? symbol,
              currency: str(price.currency),
            },
            quarter: latest ? quarterEnd(latest) : null,
            // Yahoo lists the largest holders only: more managers report than these.
            complete: false,
            quarters: latest ? [quarterEnd(latest)] : [],
            caveats: [
              "Yahoo lists only the largest institutional holders, each as of its latest 13F report date; smaller holders are not shown",
            ],
            holders: rows.map((row) => ({
              manager: str(row.organization) ?? "manager not named",
              filed: null,
              form: "13F",
              value: num(row.value),
              value_unit: "dollars",
              shares: num(row.position),
              shares_type: "SH",
              put_call: null,
              discretion: null,
              accession: `report as of ${day(row.reportDate) ?? "?"}: ${((num(row.pctHeld) ?? 0) * 100).toFixed(2)}% of shares outstanding, ${((num(row.pctChange) ?? 0) * 100).toFixed(2)}% change in position`,
            })),
            next_cursor: list.length > start + limit ? String(start + limit) : null,
          };
        },
      },
      corporateActions: {
        list: async (symbol, call) => {
          const listing = security(symbol);
          const answer = await called(() =>
            client.chart(
              listing.yahoo,
              { period1: "1970-01-02", interval: "1mo", events: "div|split" },
              fetchOptions(call),
            ),
          );
          const zone = answer.meta.exchangeTimezoneName;
          const splits = (answer.events?.splits ?? []).map((split) => ({
            ex_date: localDate(split.date, zone),
            action_type: "split",
            value: split.denominator ? split.numerator / split.denominator : null,
            unit: "ratio",
            cash_basis: null,
            revised: false,
          }));
          const dividends = (answer.events?.dividends ?? []).map((dividend) => ({
            ex_date: localDate(dividend.date, zone),
            action_type: "dividend",
            value: dividend.amount,
            unit: minorOf(answer.meta.currency)?.currency ?? answer.meta.currency ?? null,
            cash_basis: "split_adjusted",
            revised: false,
          }));
          const actions = [...splits, ...dividends].sort((a, b) => b.ex_date.localeCompare(a.ex_date));
          const through = answer.quotes.at(-1)?.date;
          return {
            instrument: instrumentOf(answer.meta, symbol),
            actions,
            through: through ? localDate(through, zone) : null,
            stale: null,
          };
        },
      },
      news: {
        articles: async (
          { symbol, query, since, until, limit, after, topic, eventType, sentiment, impact },
          call,
        ) => {
          if (sentiment || impact) {
            throw new DataError(
              "invalid",
              "Yahoo's news carries no tone or impact rating; ask again without the sentiment and impact filters",
              { source: YAHOO },
            );
          }
          const start = after ? Number(after) : 0;
          const subject = symbol ? yahooSymbol(symbol).yahoo : (query ?? "stock market");
          const raw = await called(() =>
            client.search(
              subject,
              {
                quotesCount: 0,
                newsCount: Math.min(50, (start + limit) * (topic || eventType || since || until ? 3 : 1) + 5),
              },
              { validateResult: false, ...fetchOptions(call) },
            ),
          );
          const words = [
            ...(topic ? (TOPIC_WORDS[topic] ?? [topic.replaceAll("_", " ")]) : []),
            ...(eventType ? (EVENT_WORDS[eventType] ?? []) : []),
          ];
          const all = arr(obj(raw).news)
            .map(obj)
            .map((item): Article => {
              const published = when(item.providerPublishTime);
              return {
                id: str(item.uuid) ?? str(item.link) ?? "",
                title: str(item.title),
                publisher: str(item.publisher),
                url: str(item.link),
                published_at: published?.toISOString() ?? null,
                time_kind: published ? "published" : null,
                related: arr(item.relatedTickers).map(String),
              };
            })
            .filter((article) => article.id)
            .filter((article) => !since || !article.published_at || article.published_at >= since)
            .filter(
              (article) => !until || !article.published_at || article.published_at.slice(0, 10) <= until,
            )
            .filter(
              (article) =>
                !words.length || words.some((word) => (article.title ?? "").toLowerCase().includes(word)),
            )
            .sort((a, b) => (b.published_at ?? "").localeCompare(a.published_at ?? ""));
          for (const article of all) seen.set(article.id, article);
          const page = all.slice(start, start + limit);
          return {
            articles: page.map((article) => ({
              id: article.id,
              title: article.title,
              publisher: article.publisher,
              url: article.url,
              published_at: article.published_at,
              time_kind: article.time_kind,
              annotations: { summary: null, sentiment: null, impact: null },
            })),
            next_cursor: all.length > start + limit ? String(start + limit) : null,
          };
        },
        article: async (id, call) => {
          const article = seen.get(id);
          if (!article) {
            throw new DataError(
              "no_data",
              "Yahoo: that article is not among those listed in this session; list news first and read one by its id",
              { source: YAHOO },
            );
          }
          let text = "";
          if (article.url) {
            try {
              const html = await fetchPage(article.url, options.fetch, call?.signal);
              text = articleBody(html);
            } catch (error) {
              if (call?.signal?.aborted) throw error;
            }
          }
          const lowered = `${article.title ?? ""} ${text}`.toLowerCase();
          return {
            id: article.id,
            title: article.title,
            publisher: article.publisher,
            url: article.url,
            published_at: article.published_at,
            available_at: article.published_at,
            time_kind: article.time_kind,
            word_count: text ? text.split(/\s+/).length : null,
            annotations: {
              summary: text ? text.slice(0, 2_500) : "the article's text could not be read; its link has it",
              sentiment: null,
              impact: null,
            },
            topics: Object.entries(TOPIC_WORDS)
              .filter(([, words]) => words.some((word) => lowered.includes(word)))
              .map(([name]) => name),
            instruments: article.related,
            events: [],
            figures: [],
            quotations: [],
          };
        },
      },
      instruments: {
        search: async (query, kind, call) => {
          const raw = await called(() =>
            client.search(
              query,
              { quotesCount: 12, newsCount: 0, enableFuzzyQuery: true },
              { validateResult: false, ...fetchOptions(call) },
            ),
          );
          const found: InstrumentMatch[] = [];
          for (const item of arr(obj(raw).quotes).map(obj)) {
            const symbol = str(item.symbol);
            if (!symbol) continue;
            const key = keyOf(symbol, str(item.quoteType) ?? undefined, str(item.exchange) ?? undefined);
            if (!key) continue;
            const type = (str(item.quoteType) ?? "").toLowerCase();
            found.push({
              key,
              name: str(item.longname) ?? str(item.shortname) ?? symbol,
              type: TYPE[type] ?? type,
              listing_state: "listed",
              serves: servesOf(key),
            });
          }
          // Macro series, from FRED's catalog.
          for (const entry of searchCatalog(query).slice(0, 4)) {
            found.push({
              key: `series:fred.${entry.code.toLowerCase()}`,
              name: entry.name,
              type: "economic",
              listing_state: null,
              serves: ["macroSeries"],
            });
          }
          const kept = kind ? found.filter((match) => kindOf(match) === kind) : found;
          return kept.slice(0, 10);
        },
      },
      markets: {
        view: async (view, call) => marketView(client, options.fred, view, now(), call),
      },
    },
  } satisfies DataProvider;
}

const TYPE: Record<string, string> = {
  equity: "stock",
  etf: "etf",
  mutualfund: "fund",
  index: "index",
  future: "future",
  currency: "spot",
  cryptocurrency: "crypto",
};

function kindOf(match: InstrumentMatch): string {
  if (match.type === "economic") return "series";
  return parseInstrument(match.key).kind;
}

/** The capabilities this setup serves for a key of each kind. */
function servesOf(key: string): Capability[] {
  const { kind, id } = parseInstrument(key);
  if (kind === "security") {
    const us = !id.includes(":") || /^(XNAS|XNYS|ARCX|BATS|XASE):/.test(id);
    return [
      "quotes",
      "priceHistory",
      "technicals",
      "profiles",
      "corporateActions",
      "news",
      ...(us ? (["statements", "filings", "ownership"] as const) : []),
    ];
  }
  return ["quotes", "priceHistory", "technicals"];
}

/** The end of the calendar quarter a date is in. */
function quarterEnd(date: string): string {
  const year = Number(date.slice(0, 4));
  const quarter = Math.floor((Number(date.slice(5, 7)) - 1) / 3);
  return ["03-31", "06-30", "09-30", "12-31"].map((end) => `${year}-${end}`)[quarter] as string;
}

const TOPIC_WORDS: Partial<Record<(typeof NEWS_TOPICS)[number], string[]>> = {
  earnings: ["earnings", "eps", "quarterly results", "profit"],
  revenue: ["revenue", "sales"],
  guidance: ["guidance", "outlook", "forecast"],
  ipo: ["ipo", "initial public offering", "listing debut"],
  merger: ["merger", "merge"],
  acquisition: ["acquisition", "acquire", "buyout", "takeover"],
  regulation: ["regulat", "sec ", "antitrust", "ftc"],
  lawsuit: ["lawsuit", "sues", "sued", "court", "litigation"],
  product_launch: ["launch", "unveil", "new product"],
  partnership: ["partnership", "partner", "deal with", "collaborat"],
  supply_chain: ["supply chain", "supplier", "shortage"],
  layoffs: ["layoff", "job cuts", "cut jobs", "workforce"],
  executive: ["ceo", "cfo", "executive", "steps down", "appoint"],
  dividend: ["dividend"],
  buyback: ["buyback", "repurchase"],
  bankruptcy: ["bankrupt", "chapter 11", "insolven"],
  macro: ["economy", "economic", "macro"],
  fed: ["fed ", "federal reserve", "powell", "fomc"],
  inflation: ["inflation", "cpi", "pce", "prices"],
  rates: ["rate", "yield", "treasur"],
  employment: ["jobs", "payroll", "unemployment", "labor"],
  gdp: ["gdp", "growth", "recession"],
  trade: ["trade", "export", "import"],
  tariffs: ["tariff"],
  sanctions: ["sanction"],
  geopolitics: ["war", "geopolit", "conflict", "election"],
  technology: ["tech"],
  ai: [" ai ", "artificial intelligence", "ai-", "genai", "llm"],
  semiconductor: ["chip", "semiconductor"],
  energy: ["energy", "power", "utilit"],
  oil: ["oil", "crude", "opec"],
  commodities: ["commodit", "gold", "copper", "metal"],
  real_estate: ["real estate", "housing", "home", "reit"],
  healthcare: ["health", "hospital", "medical"],
  pharma: ["drug", "pharma", "fda", "biotech"],
  banking: ["bank", "lender"],
  fintech: ["fintech", "payments"],
  crypto: ["crypto", "bitcoin", "ethereum", "blockchain"],
  defi: ["defi", "decentralized finance"],
  mining: ["mining", "miner"],
  stablecoin: ["stablecoin", "usdt", "usdc", "tether"],
};
const EVENT_WORDS: Record<string, string[]> = {
  earnings: ["earnings", "results", "eps"],
  guidance: ["guidance", "outlook", "forecast"],
  analyst_rating: ["upgrade", "downgrade", "price target", "rating", "analyst"],
  m_and_a: ["merger", "acquisition", "acquire", "buyout", "deal"],
  partnership: ["partner", "collaborat"],
  product: ["launch", "unveil", "product"],
  legal_regulatory: ["lawsuit", "regulat", "court", "probe", "investigation"],
  macro: ["fed", "inflation", "economy", "rates", "jobs"],
  insider_activity: ["insider", "sells shares", "buys shares", "stake"],
  capital_return: ["dividend", "buyback", "repurchase"],
  price_move: ["surge", "soar", "jump", "plunge", "tumble", "fall", "rally", "slump"],
  other: [],
};

async function fetchPage(
  url: string,
  fetchImpl: typeof globalThis.fetch | undefined,
  signal?: AbortSignal,
): Promise<string> {
  const deadline = AbortSignal.timeout(15_000);
  const response = await (fetchImpl ?? fetch)(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36",
    },
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.text()).slice(0, 3_000_000);
}

/** An article page's paragraphs, as text. */
function articleBody(html: string): string {
  const paragraphs = [...html.matchAll(/<p[\s>][\s\S]*?<\/p>/gi)]
    .map((match) => htmlText(match[0]))
    .filter((text) => text.length > 60 && !/cookie|subscribe|sign in|advertis/i.test(text));
  return paragraphs.join("\n\n");
}

function elsewhere(symbol: string, venue: string | undefined): DataError {
  return new DataError("unsupported", `Yahoo's ${symbol} is a listing on ${venue ?? "another venue"}`, {
    source: YAHOO,
  });
}

/** Currencies Yahoo quotes in a minor unit, and the major unit with its scale. */
const MINOR: Record<string, { currency: string; scale: number }> = {
  GBp: { currency: "GBP", scale: 0.01 },
  GBX: { currency: "GBP", scale: 0.01 },
  ZAc: { currency: "ZAR", scale: 0.01 },
  ILA: { currency: "ILS", scale: 0.01 },
};
function minorOf(currency: string | null | undefined) {
  return currency ? MINOR[currency] : undefined;
}

function instrumentOf(
  raw: {
    symbol: string;
    longName?: string | undefined;
    shortName?: string | undefined;
    fullExchangeName?: string | undefined;
    currency?: string | null | undefined;
    quoteType?: string | undefined;
    instrumentType?: string | undefined;
  },
  key?: string,
): Instrument {
  const minor = minorOf(raw.currency);
  const type = (raw.quoteType ?? raw.instrumentType ?? "").toLowerCase();
  return {
    key: key ?? raw.symbol,
    name: raw.longName ?? raw.shortName ?? raw.symbol,
    venue: raw.fullExchangeName ?? null,
    currency: minor?.currency ?? raw.currency ?? null,
    ...(minor ? { price_scale: minor.scale } : {}),
    ...(type ? { classification: { instrument_type: TYPE[type] ?? type } } : {}),
  };
}

function quote(raw: YahooQuote, key: string): Quote {
  const date = raw.regularMarketTime ? localDate(raw.regularMarketTime, raw.exchangeTimezoneName) : null;
  return {
    instrument: instrumentOf(raw, key),
    quote_kind: raw.marketState === "REGULAR" ? "last" : "last_close",
    price: raw.regularMarketPrice ?? null,
    price_basis: "as traded",
    price_time: raw.regularMarketTime?.toISOString() ?? null,
    session_date: date,
    market_state: raw.marketState?.toLowerCase() ?? null,
    previous_close: raw.regularMarketPreviousClose ?? null,
    change: raw.regularMarketChange ?? null,
    change_percent: raw.regularMarketChangePercent ?? null,
    day: {
      open: raw.regularMarketOpen ?? null,
      high: raw.regularMarketDayHigh ?? null,
      low: raw.regularMarketDayLow ?? null,
      volume: raw.regularMarketVolume ?? null,
    },
    range_52w: { low: raw.fiftyTwoWeekLow ?? null, high: raw.fiftyTwoWeekHigh ?? null },
    market_cap: raw.marketCap ?? null,
  };
}

function bars(
  answer: YahooChart,
  { from, to }: { from: string; to: string },
  now: Date,
  basis: "adjusted" | "raw",
): DailyBars {
  const zone = answer.meta.exchangeTimezoneName;
  const sessionEnd = answer.meta.currentTradingPeriod?.regular?.end;
  const today = localDate(now, zone);
  const all = answer.quotes
    .map((row) => ({ row, date: localDate(row.date, zone) }))
    // The session under way is not a daily bar yet.
    .filter(({ date }) => !(date === today && (!sessionEnd || now < sessionEnd)));
  const latest = all.at(-1)?.date;
  let left = 0;
  const shown: DailyBar[] = [];
  for (const { row, date } of all) {
    if (date < from || date > to) continue;
    const { close } = row;
    // Futures, pairs and crypto have no adjusted close: their closes are as traded.
    const adjclose =
      basis === "adjusted"
        ? (row.adjclose ?? (answer.meta.instrumentType === "INDEX" ? close : null))
        : close;
    if (!Number.isFinite(close) || !Number.isFinite(adjclose) || close === 0) {
      left++;
      continue;
    }
    const factor = (adjclose as number) / (close as number);
    const scaled = (value: number | null | undefined) =>
      typeof value === "number" && Number.isFinite(value) ? value * factor : null;
    shown.push({
      date,
      open: scaled(row.open),
      high: scaled(row.high),
      low: scaled(row.low),
      close: adjclose as number,
      volume: row.volume ?? null,
      // Yahoo does not say when a bar is final; one with a later completed session after it is taken as final.
      revision: latest !== undefined && date < latest ? "final" : "provisional",
    });
  }
  const first = answer.meta.firstTradeDate ? localDate(answer.meta.firstTradeDate, zone) : undefined;
  return {
    instrument: instrumentOf(answer.meta),
    price_basis: basis === "adjusted" ? "split_dividend_adjusted" : "as traded",
    bars: shown,
    coverage: {
      from: shown[0]?.date ?? null,
      through: shown.at(-1)?.date ?? null,
      // Yahoo does not say whether every session is accounted for.
      complete: null,
      missing_sessions: left,
      history_from: first ?? null,
    },
    earlier_end: first !== undefined && first < from ? addDays(from, -1) : null,
  };
}

/** The date of `instant` at the exchange (UTC when the zone is unknown). */
export function localDate(instant: Date, zone: string | undefined): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone ?? "UTC" }).format(instant);
}
