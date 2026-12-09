// SPDX-License-Identifier: Apache-2.0
/**
 * The ECB's euro foreign exchange reference rates as a provider of a currency pair's daily reference
 * rates: published once a day around 16:00 CET, read from the ECB's public data API without a key. A pair
 * without the euro is crossed through it (USD per GBP is USD per EUR over GBP per EUR).
 */

import type { DataProvider, ReferenceRates } from "../capabilities.js";
import { DataError } from "../errors.js";
import { type Fetch, getText } from "../http.js";
import { parseInstrument } from "../instrument-key.js";

export const ECB = "ECB";

export function ecbProvider(options: { fetch?: Fetch } = {}) {
  /** Units of `currency` per euro, by date, in the window. */
  const perEuro = async (currency: string, from: string, to: string, signal?: AbortSignal) => {
    if (currency === "EUR") return undefined;
    const url = `https://data-api.ecb.europa.eu/service/data/EXR/D.${currency}.EUR.SP00.A?startPeriod=${from}&endPeriod=${to}&format=csvdata`;
    let csv: string;
    try {
      csv = await getText(url, { source: ECB, signal, ...(options.fetch ? { fetch: options.fetch } : {}) });
    } catch (error) {
      if (error instanceof DataError && error.kind === "no_data") {
        throw new DataError("unsupported", `The ECB publishes no reference rate for ${currency}`, {
          source: ECB,
        });
      }
      throw error;
    }
    const [header, ...lines] = csv.trim().split(/\r?\n/);
    const columns = (header ?? "").split(",");
    const at = columns.indexOf("TIME_PERIOD");
    const value = columns.indexOf("OBS_VALUE");
    const rates = new Map<string, number>();
    for (const line of lines) {
      const cells = line.split(",");
      const rate = Number(cells[value]);
      const date = cells[at];
      if (date && Number.isFinite(rate) && rate > 0) rates.set(date, rate);
    }
    return rates;
  };
  return {
    name: ECB,
    capabilities: {
      priceHistory: {
        referenceRates: async (key, { from, to }, call): Promise<ReferenceRates> => {
          const { kind, id } = parseInstrument(key);
          if (kind !== "fx") {
            throw new DataError(
              "invalid",
              `${key} is not a currency pair; reference rates are for currency pairs`,
              {
                source: ECB,
              },
            );
          }
          const base = id.slice(0, 3);
          const quote = id.slice(3, 6);
          const [baseRates, quoteRates] = await Promise.all([
            perEuro(base, from, to, call?.signal),
            perEuro(quote, from, to, call?.signal),
          ]);
          const dates = [...new Set([...(baseRates?.keys() ?? []), ...(quoteRates?.keys() ?? [])])].sort();
          const rates = dates.map((date) => {
            const b = baseRates ? baseRates.get(date) : 1;
            const q = quoteRates ? quoteRates.get(date) : 1;
            return { date, value: b && q ? q / b : null };
          });
          return {
            instrument: { key: `fx:${id}`, name: `${base}/${quote}`, currency: quote },
            basis: `ECB euro reference rates in ${quote} per ${base}${base !== "EUR" && quote !== "EUR" ? ", crossed through the euro" : ""}`,
            rates,
            complete: true,
            earlier_end: null,
          };
        },
      },
    },
  } satisfies DataProvider;
}
