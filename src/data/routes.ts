// SPDX-License-Identifier: Apache-2.0
/**
 * The one place that says which providers serve each capability, in order. Every provider here runs on
 * this computer against public sources and needs no account: Yahoo (prices, profiles, news, markets),
 * SEC EDGAR (statements, filings, insider trades, sector screens), FRED (macro series), the ECB
 * (reference rates) and Polymarket (prediction-market odds). Technical indicators are computed here.
 * A provider that does not implement the method asked is skipped.
 */
import type { Capability } from "./capabilities.js";

export type ProviderName = "yahoo" | "sec" | "fred" | "ecb" | "polymarket";

export const ROUTES: { readonly [Name in Capability]: readonly ProviderName[] } = {
  quotes: ["yahoo"],
  priceHistory: ["yahoo", "ecb"],
  statements: ["sec"],
  filings: ["sec"],
  news: ["yahoo"],
  profiles: ["yahoo"],
  ownership: ["sec", "yahoo"],
  corporateActions: ["yahoo"],
  technicals: ["yahoo"],
  macroSeries: ["fred"],
  instruments: ["yahoo"],
  crossSections: ["sec"],
  markets: ["yahoo"],
  predictionMarkets: ["polymarket"],
};
