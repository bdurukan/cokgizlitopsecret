// SPDX-License-Identifier: Apache-2.0
/**
 * A filing's sections found in its text by their item headings. A heading appears first in the table of
 * contents and again where the section starts; the occurrence that runs longest before the next item's
 * heading is the section. A short section that points elsewhere ("incorporated by reference") is said so.
 */

import type { FilingSectionName } from "../capabilities.js";

type Rule = { start: RegExp; next: RegExp };

/** Any item heading: a section runs to the next one, so a table of contents line stays short. */
const ANY = /^[ \t]*item[ \t\u00a0]*\d{1,2}[a-d]?(?![0-9a-z])/gim;

const item = (code: string) => new RegExp(`^[ \\t]*item[ \\t\\u00a0]*${code}(?![0-9a-z])`, "gim");

const TEN_K: Record<FilingSectionName, Rule> = {
  business: { start: item("1\\.?"), next: ANY },
  risk_factors: { start: item("1a"), next: ANY },
  mdna: { start: item("7\\.?"), next: ANY },
  market_risk: { start: item("7a"), next: ANY },
  financial_statements: { start: item("8\\.?"), next: ANY },
};
const TEN_Q: Record<FilingSectionName, Rule> = {
  business: { start: /^$x/g, next: /^$x/g },
  financial_statements: { start: item("1\\.?"), next: ANY },
  mdna: { start: item("2\\.?"), next: ANY },
  market_risk: { start: item("3\\.?"), next: ANY },
  risk_factors: { start: item("1a"), next: ANY },
};
const TWENTY_F: Record<FilingSectionName, Rule> = {
  business: { start: item("4\\.?"), next: ANY },
  risk_factors: { start: /^[ \t]*(?:[a-z0-9.]+[ \t]*)?risk factors[ \t]*$/gim, next: ANY },
  mdna: { start: item("5\\.?"), next: ANY },
  market_risk: { start: item("11\\.?"), next: ANY },
  financial_statements: { start: item("18\\.?"), next: ANY },
};

/** The sections a form can have, in the order filings lists them. */
export function sectionsOf(form: string): FilingSectionName[] {
  const base = form.toUpperCase().replace(/\/A$/, "");
  if (base === "10-K" || base === "10-KT" || base === "20-F" || base === "40-F")
    return ["business", "risk_factors", "mdna", "market_risk", "financial_statements"];
  if (base === "10-Q") return ["financial_statements", "mdna", "market_risk", "risk_factors"];
  return [];
}

/** The section's text, or why there is none. */
export function sectionText(
  form: string,
  text: string,
  section: FilingSectionName,
): { state: "available" | "by_reference" | "not_found"; content: string | null } {
  const base = form.toUpperCase().replace(/\/A$/, "");
  const rules = base === "10-Q" ? TEN_Q : base === "20-F" || base === "40-F" ? TWENTY_F : TEN_K;
  const rule = rules[section];
  let best: { from: number; to: number } | undefined;
  for (const start of text.matchAll(new RegExp(rule.start.source, rule.start.flags))) {
    const from = start.index ?? 0;
    const after = new RegExp(rule.next.source, rule.next.flags);
    after.lastIndex = from + start[0].length;
    const end = after.exec(text);
    const to = end ? end.index : Math.min(text.length, from + 400_000);
    if (!best || to - from > best.to - best.from) best = { from, to };
  }
  if (!best) return { state: "not_found", content: null };
  const content = text.slice(best.from, best.to).trim();
  if (
    content.length < 1_200 &&
    /incorporated\s+(herein\s+)?by\s+reference|see\s+(the\s+)?(information|section)/i.test(content)
  ) {
    return { state: "by_reference", content };
  }
  return { state: "available", content };
}
