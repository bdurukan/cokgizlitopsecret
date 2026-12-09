// SPDX-License-Identifier: Apache-2.0
/**
 * FRED (the St. Louis Fed's economic data) as a provider of macro series. Observations are read from
 * FRED's public CSV, which needs no key. Series are found in a catalog of the common ones by name or
 * code; any FRED code can be read as `fred.<code>`. With `FRED_API_KEY` set, FRED's own search is asked too.
 */

import type { DataProvider, SeriesMeta, SeriesObservation } from "../capabilities.js";
import { DataError } from "../errors.js";
import { Cache, type Fetch, getJson, getText } from "../http.js";
import { FRED_CATALOG, type FredEntry } from "./catalog.js";

export const FRED = "FRED";
const HOUR = 3_600_000;

export type FredPoint = { date: string; value: number | null };

export class FredClient {
  private readonly csvCache = new Cache<FredPoint[]>(HOUR, 60);
  constructor(private readonly options: { apiKey?: string | undefined; fetch?: Fetch } = {}) {}

  get hasKey(): boolean {
    return Boolean(this.options.apiKey);
  }

  /** Every observation of a series, oldest first. */
  async observations(code: string, signal?: AbortSignal): Promise<FredPoint[]> {
    const id = code.toUpperCase();
    return this.csvCache.get(id, async () => {
      const csv = await getText(
        `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(id)}`,
        {
          source: FRED,
          signal,
          ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
        },
      );
      const lines = csv.trim().split(/\r?\n/);
      if (!lines[0] || !/date/i.test(lines[0])) {
        throw new DataError("no_data", `FRED has no series ${id}`, { source: FRED });
      }
      return lines.slice(1).flatMap((line) => {
        const [date, raw] = line.split(",");
        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
        const value = raw === undefined || raw === "." || raw === "" ? null : Number(raw);
        return [{ date, value: value !== null && Number.isFinite(value) ? value : null }];
      });
    });
  }

  /** FRED's own search, with a key. */
  async search(query: string, signal?: AbortSignal): Promise<FredEntry[]> {
    if (!this.options.apiKey) return [];
    const url = new URL("https://api.stlouisfed.org/fred/series/search");
    url.searchParams.set("search_text", query);
    url.searchParams.set("api_key", this.options.apiKey);
    url.searchParams.set("file_type", "json");
    url.searchParams.set("limit", "8");
    url.searchParams.set("order_by", "popularity");
    url.searchParams.set("sort_order", "desc");
    const answer = await getJson<{
      seriess?: {
        id: string;
        title: string;
        frequency_short?: string;
        units?: string;
        units_short?: string;
        seasonal_adjustment_short?: string;
      }[];
    }>(url.toString(), {
      source: FRED,
      signal,
      ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
    });
    return (answer.seriess ?? []).map((series) => ({
      code: series.id,
      name: series.title,
      unit: series.units ?? "",
      kind: /percent/i.test(series.units ?? "")
        ? "percent"
        : /index/i.test(series.units ?? "")
          ? "index"
          : "level",
      frequency: FREQUENCIES[series.frequency_short ?? ""] ?? "unknown",
      adjustment:
        series.seasonal_adjustment_short === "SA"
          ? "seasonally adjusted"
          : series.seasonal_adjustment_short === "NSA"
            ? "not seasonally adjusted"
            : "",
      aliases: [],
    }));
  }
}

const FREQUENCIES: Record<string, FredEntry["frequency"]> = {
  D: "daily",
  W: "weekly",
  BW: "weekly",
  M: "monthly",
  Q: "quarterly",
  SA: "annual",
  A: "annual",
};

export function fredProvider(client: FredClient = new FredClient()) {
  return {
    name: FRED,
    capabilities: {
      macroSeries: {
        search: async (query, call) => {
          const found = searchCatalog(query);
          const code = /^[A-Za-z0-9_]{2,25}$/.test(query.trim()) ? query.trim().toUpperCase() : undefined;
          const extra =
            found.length < 5 && client.hasKey ? await client.search(query, call?.signal).catch(() => []) : [];
          const all = [...found, ...extra.filter((one) => !found.some((f) => f.code === one.code))];
          // A code not in the catalog is offered as it is: FRED is asked for it when it is read.
          if (code && !all.some((entry) => entry.code === code) && !found.length) {
            all.push({
              code,
              name: `FRED series ${code}`,
              unit: "",
              kind: "level",
              frequency: "unknown",
              adjustment: "",
              aliases: [code.toLowerCase()],
            });
          }
          return all.slice(0, 5).map(metaOf);
        },
        observations: async (key, { limit, end }, call) => {
          const code = codeOf(key);
          const entry = FRED_CATALOG.find((one) => one.code === code);
          const points = await client.observations(code, call?.signal);
          const frequency =
            entry?.frequency && entry.frequency !== "unknown" ? entry.frequency : inferred(points);
          const upTo = end ? points.filter((point) => point.date <= end) : points;
          const shown = upTo.slice(Math.max(0, upTo.length - limit));
          const earlier = upTo.length > shown.length ? shown[0]?.date : undefined;
          const meta = metaOf(
            entry ?? {
              code,
              name: `FRED series ${code}`,
              unit: "",
              kind: "level",
              frequency,
              adjustment: "",
              aliases: [],
            },
          );
          return {
            series: { ...meta, frequency },
            coverage: {
              missing: shown
                .filter((point) => point.value === null)
                .map((point) => ({
                  period: { label: labelOf(point.date, frequency) },
                  reason: "no value published",
                })),
              continue_end: earlier ? dayBefore(earlier) : null,
              complete_reason: null,
            },
            observations: shown.map(
              (point): SeriesObservation => ({
                value: point.value,
                status: point.value === null ? "missing" : "published",
                known_from: null,
                evidence: null,
                period: {
                  kind: KIND[frequency] ?? "day",
                  start: point.date,
                  label: labelOf(point.date, frequency),
                },
              }),
            ),
          };
        },
      },
    },
  } satisfies DataProvider;
}

const KIND: Record<string, string> = {
  daily: "day",
  weekly: "week",
  monthly: "month",
  quarterly: "quarter",
  annual: "year",
};

/** The FRED code a key names: `fred.unrate`, `series:fred.unrate` or `UNRATE`. */
function codeOf(key: string): string {
  const bare = key.replace(/^series:/i, "");
  const code = bare.toLowerCase().startsWith("fred.") ? bare.slice(5) : bare;
  if (!/^[A-Za-z0-9_]{1,30}$/.test(code)) {
    throw new DataError(
      "invalid",
      `FRED: ${key} is not a FRED series key (fred.<code>, such as fred.unrate)`,
      {
        source: FRED,
      },
    );
  }
  return code.toUpperCase();
}

function metaOf(entry: FredEntry): SeriesMeta & { aliases: string[] } {
  return {
    key: `fred.${entry.code.toLowerCase()}`,
    name: entry.name,
    shape: "observations",
    frequency: entry.frequency,
    seasonal_adjustment: entry.adjustment || null,
    unit: { kind: entry.kind },
    as_published: {
      unit: entry.unit || null,
      frequency: entry.frequency,
      seasonal_adjustment: entry.adjustment || null,
    },
    aliases: [entry.code.toLowerCase(), ...entry.aliases],
  };
}

/** Catalog entries a query names: an alias or the code exactly, else every word in the name or an alias. */
export function searchCatalog(query: string): FredEntry[] {
  const wanted = query.trim().toLowerCase();
  const exact = FRED_CATALOG.filter(
    (entry) =>
      entry.code.toLowerCase() === wanted ||
      entry.name.toLowerCase() === wanted ||
      entry.aliases.includes(wanted),
  );
  if (exact.length) return exact;
  const words = wanted.split(/[^a-z0-9]+/).filter((word) => word.length > 1);
  if (!words.length) return [];
  const scored = FRED_CATALOG.map((entry) => {
    const text = `${entry.name} ${entry.aliases.join(" ")} ${entry.code}`.toLowerCase();
    return { entry, score: words.filter((word) => text.includes(word)).length };
  })
    .filter((one) => one.score === words.length || (words.length > 2 && one.score >= words.length - 1))
    .sort((a, b) => b.score - a.score);
  return scored.map((one) => one.entry);
}

function inferred(points: readonly FredPoint[]): FredEntry["frequency"] {
  const last = points.slice(-6);
  if (last.length < 2) return "unknown";
  const gaps = last
    .slice(1)
    .map((point, i) => (Date.parse(point.date) - Date.parse((last[i] as FredPoint).date)) / 86_400_000);
  const gap = gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] as number;
  if (gap <= 4) return "daily";
  if (gap <= 8) return "weekly";
  if (gap <= 32) return "monthly";
  if (gap <= 95) return "quarterly";
  return "annual";
}

function labelOf(date: string, frequency: string): string {
  if (frequency === "monthly") return date.slice(0, 7);
  if (frequency === "quarterly")
    return `${date.slice(0, 4)} Q${Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1}`;
  if (frequency === "annual") return date.slice(0, 4);
  return date;
}

function dayBefore(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}
