// SPDX-License-Identifier: Apache-2.0
/**
 * SEC EDGAR as a provider: financial statements from XBRL company facts (each value with the filing it
 * comes from), the filing list and its sections' text, insider transactions from Form 4 filings, and
 * sector screens from XBRL frames. A US-listed company only; everything is read from EDGAR's public files.
 */

import { addDays, errorText } from "../../contracts/index.js";
import type {
  CrossSectionRow,
  DataProvider,
  FilingSectionName,
  Instrument,
  Statement,
  Succession,
} from "../capabilities.js";
import { DataError } from "../errors.js";
import { htmlText } from "../http.js";
import { archiveUrl, type Fact, type Filing, SEC, SecClient, usTicker } from "./client.js";
import { type LineSpec, lineByName, STATEMENT_LINES } from "./concepts.js";
import { sectionsOf, sectionText } from "./sections.js";
import { SECTOR_SIC } from "./sectors.js";

const QUARTER = { min: 75, max: 105 };
const YEAR = { min: 340, max: 380 };
const ANNUAL_FORMS = /^(10-K|10-KT|20-F|40-F)(\/A)?$/;
const PERIODIC_FORMS = /^(10-K|10-KT|10-Q|20-F|40-F)(\/A)?$/;

export function secProvider(client: SecClient = new SecClient()) {
  const instrumentOf = (name: string, ticker: string): Instrument => ({
    key: ticker,
    name,
    currency: "USD",
    venue: null,
  });
  const successionOf = (cik: number): Succession => ({
    registrants: [{ cik: String(cik), complete: true, complete_reason: null }],
    stopsAt: [],
  });

  return {
    name: SEC,
    capabilities: {
      statements: {
        statement: async (symbol, { statement, periodType, limit, after }, call) => {
          const signal = call?.signal;
          const company = await client.company(symbol, signal);
          const [facts, listed] = await Promise.all([
            client.companyFacts(company.cik, signal),
            client.filings(company.cik, signal, (sofar) => sofar.length > 400),
          ]);
          const reports = new Map<string, Filing>();
          for (const filing of listed.filings) {
            if (PERIODIC_FORMS.test(filing.form)) reports.set(filing.accession, filing);
          }
          // The periods: the report dates of the company's periodic reports, newest first.
          const ends = [
            ...new Set(
              [...reports.values()]
                .filter(
                  (filing) =>
                    filing.report_date && (periodType === "quarterly" || ANNUAL_FORMS.test(filing.form)),
                )
                .map((filing) => filing.report_date as string),
            ),
          ].sort((a, b) => b.localeCompare(a));
          const older = after ? ends.filter((end) => end < after) : ends;
          const ordered = [...ends].sort();
          const periods = older.slice(0, limit).map((end) => ({
            period_end: end,
            lines: STATEMENT_LINES[statement].map((spec) =>
              lineValue(spec, facts.facts, end, periodType, ordered, reports, String(company.cik)),
            ),
          }));
          // A line the company does not report for a period is left out; a period with none is left out.
          const kept = periods
            .map((period) => ({ ...period, lines: period.lines.filter((line) => line.value !== null) }))
            .filter((period) => period.lines.length > 0);
          const last = periods.at(-1)?.period_end;
          const result: Statement = {
            instrument: instrumentOf(facts.entityName, company.ticker),
            periods: kept,
            succession: successionOf(company.cik),
            next_cursor: last && older.length > limit ? last : null,
          };
          return result;
        },
      },
      filings: {
        list: async (symbol, { limit, forms, after }, call) => {
          const signal = call?.signal;
          const company = await client.company(symbol, signal);
          const wanted = forms?.map((form) => form.toUpperCase());
          const matches = (filing: Filing) => !wanted || wanted.includes(filing.form.toUpperCase());
          const start = after ? Number(after) : 0;
          if (!Number.isInteger(start) || start < 0) {
            throw new DataError("invalid", "SEC EDGAR: that cursor is not one filings gave", { source: SEC });
          }
          const read = await client.filings(
            company.cik,
            signal,
            (sofar) => sofar.filter(matches).length > start + limit,
          );
          const all = read.filings.filter(matches);
          const page = all.slice(start, start + limit);
          return {
            instrument: instrumentOf(read.submissions.name, company.ticker),
            succession: successionOf(company.cik),
            data: page.map((filing) => ({
              form: filing.form,
              accession: filing.accession,
              cik: String(company.cik),
              predecessor: false,
              filed: filing.filed,
              accepted_at: filing.accepted_at,
              report_date: filing.report_date,
              url: archiveUrl(company.cik, filing.accession, filing.document || undefined),
              sections: sectionsOf(filing.form).map((section) => ({ section, state: "available" })),
            })),
            next_cursor: all.length > start + limit ? String(start + limit) : null,
          };
        },
        section: async ({ symbol, accession, section }, _query, call) => {
          const signal = call?.signal;
          const company = await client.company(symbol, signal);
          const read = await client.filings(company.cik, signal, (sofar) =>
            sofar.some((filing) => filing.accession === accession),
          );
          const filing = read.filings.find((one) => one.accession === accession);
          if (!filing) {
            throw new DataError("no_data", `SEC EDGAR has no filing ${accession} by ${company.ticker}`, {
              source: SEC,
            });
          }
          if (!sectionsOf(filing.form).includes(section as FilingSectionName)) {
            throw new DataError(
              "invalid",
              `SEC EDGAR: a ${filing.form} has no ${section} section to read; 10-K, 10-Q, 20-F and 40-F do`,
              { source: SEC },
            );
          }
          const html = await client.text(archiveUrl(company.cik, accession, filing.document), signal);
          const found = sectionText(filing.form, htmlText(html), section);
          return {
            form: filing.form,
            accession,
            accepted_at: filing.accepted_at,
            section,
            state: found.state,
            field_states: found.content
              ? null
              : {
                  content: {
                    reason: "the section's heading was not found in the filing's text",
                    retry: "never",
                  },
                },
            content: found.content,
            chars: found.content?.length ?? null,
            next_cursor: null,
          };
        },
      },
      ownership: {
        transactions: async (symbol, { limit, start, end, codes, after }, call) => {
          const signal = call?.signal;
          const company = await client.company(symbol, signal);
          const from = start ?? "0000-00-00";
          const read = await client.filings(company.cik, signal, (sofar) => {
            const last = sofar.at(-1);
            return !last || last.filed < from || sofar.length > 3000;
          });
          const form4 = read.filings.filter(
            (filing) =>
              /^4(\/A)?$/.test(filing.form) &&
              filing.filed >= from &&
              // A trade is reported within two business days; one filed long after `end` is not about it.
              (!end || filing.filed <= addDays(end, 45)),
          );
          const first = after ? Number(after) : 0;
          if (!Number.isInteger(first) || first < 0) {
            throw new DataError("invalid", "SEC EDGAR: that cursor is not one ownership gave", {
              source: SEC,
            });
          }
          const filings: Record<
            string,
            { form: string; accepted_at: string; owners: ReturnType<typeof parseForm4>["owners"] }
          > = {};
          const data: ReturnType<typeof parseForm4>["rows"] = [];
          let index = first;
          // At most 40 filings are read per call; the cursor goes on from the next one.
          for (; index < form4.length && index < first + 40 && data.length < limit; index++) {
            const filing = form4[index] as Filing;
            let xml: string;
            try {
              xml = await client.text(
                archiveUrl(company.cik, filing.accession, filing.document.replace(/^xsl[^/]*\//, "")),
                signal,
              );
            } catch (error) {
              if (signal?.aborted) throw error;
              continue;
            }
            const parsed = parseForm4(xml, filing.accession);
            const rows = parsed.rows.filter(
              (row) =>
                (!codes?.length || (row.code && codes.includes(row.code))) &&
                (!start || !row.transaction_date || row.transaction_date >= start) &&
                (!end || !row.transaction_date || row.transaction_date <= end),
            );
            if (!rows.length) continue;
            filings[filing.accession] = {
              form: filing.form,
              accepted_at: filing.accepted_at,
              owners: parsed.owners,
            };
            data.push(...rows);
          }
          const oldest = read.filings.at(-1)?.filed ?? null;
          return {
            instrument: instrumentOf(read.submissions.name, company.ticker),
            filings,
            coverage: {
              from: oldest,
              through: read.filings[0]?.filed ?? null,
              complete: true,
              requested_before_window: Boolean(start && oldest && start < oldest),
              not_yet_served: 0,
              complete_after: null,
            },
            data,
            next_cursor: index < form4.length ? String(index) : null,
          };
        },
      },
      crossSections: {
        financials: async ({ sector, line, fiscalYear, knownAt, maxPages }, call) => {
          const signal = call?.signal;
          const spec = lineByName(line);
          if (!spec) {
            throw new DataError(
              "invalid",
              `SEC EDGAR: "${line}" is not a line this screen knows; use a line as statements names it, such as Revenue`,
              { source: SEC },
            );
          }
          const sics = SECTOR_SIC[sector];
          const period = spec.kind === "instant" ? `CY${fiscalYear}Q4I` : `CY${fiscalYear}`;
          // Each company's value from the first concept it reports.
          const byCik = new Map<number, { row: CrossSectionRow; cik: number }>();
          for (const concept of spec.concepts) {
            let frame: Awaited<ReturnType<SecClient["frame"]>>;
            try {
              frame = await client.frame("us-gaap", concept, spec.unit, period, signal);
            } catch (error) {
              if (error instanceof DataError && error.kind === "no_data") continue;
              throw error;
            }
            for (const row of frame) {
              if (byCik.has(row.cik)) continue;
              byCik.set(row.cik, {
                cik: row.cik,
                row: {
                  ciks: [String(row.cik)],
                  name: row.entityName,
                  symbols: [],
                  value: row.val,
                  unit: spec.unit,
                  unit_group: `${spec.unit === "shares" ? "shares" : "money"}/${spec.unit.startsWith("USD") ? "USD" : ""}/${spec.unit.includes("/") ? "shares" : ""}`,
                  period_start: row.start ?? null,
                  period_end: row.end,
                  derivation: "filed",
                  missing_because: null,
                  form: null,
                  accession: row.accn,
                },
              });
            }
          }
          // The sector of each, largest first, from each company's SIC code, as far as the limit allows.
          const candidates = [...byCik.values()].sort(
            (a, b) => Math.abs(b.row.value ?? 0) - Math.abs(a.row.value ?? 0),
          );
          const budget = maxPages * 25;
          const rows: CrossSectionRow[] = [];
          let looked = 0;
          let because: string | null = null;
          for (const candidate of candidates) {
            if (looked >= budget * 3) {
              because = `only the ${looked} largest filers by this line were checked for their sector`;
              break;
            }
            looked++;
            let sic: number;
            let tickers: string[];
            try {
              const submissions = await client.submissions(candidate.cik, signal);
              sic = Number(submissions.sic ?? 0);
              tickers = submissions.tickers ?? [];
            } catch (error) {
              if (signal?.aborted) throw error;
              because = `the source stopped answering after ${looked} companies (${errorText(error)})`;
              break;
            }
            if (!tickers.length || !sics.some(([low, high]) => sic >= low && sic <= high)) continue;
            rows.push({ ...candidate.row, symbols: tickers });
            if (rows.length >= budget) {
              because = `the sector has more than ${budget} companies with this line`;
              break;
            }
          }
          return {
            rows,
            pages: Math.max(1, Math.ceil(rows.length / 25)),
            complete: because === null,
            incomplete_because: because,
            known_at: knownAt ?? null,
          };
        },
      },
    },
  } satisfies DataProvider;
}

/** One line's value for the period ending `end`, from the facts of the first concept the company reports. */
function lineValue(
  spec: LineSpec,
  facts: Record<string, Record<string, { units: Record<string, Fact[]> }>>,
  end: string,
  periodType: "quarterly" | "annual",
  ends: readonly string[],
  reports: ReadonlyMap<string, Filing>,
  cik: string,
): Statement["periods"][number]["lines"][number] {
  const gaap = facts["us-gaap"] ?? {};
  for (const concept of spec.concepts) {
    const all = gaap[concept]?.units[spec.unit];
    if (!all?.length) continue;
    const found = pick(all, spec, end, periodType, ends);
    if (!found) continue;
    const sources = found.facts.map((fact) => {
      const filing = reports.get(fact.accn);
      return {
        accession: fact.accn,
        form: fact.form,
        accepted_at: filing?.accepted_at ?? fact.filed,
        cik,
        predecessor: false,
      };
    });
    return {
      line: spec.line,
      value: found.value,
      unit: spec.unit,
      period_start: found.start,
      field_states: found.derived ? { value: { reason: found.derived, retry: null } } : null,
      sources,
    };
  }
  return {
    line: spec.line,
    value: null,
    unit: spec.unit,
    period_start: null,
    field_states: { value: { reason: "not reported for this period", retry: "never" } },
    sources: [],
  };
}

const days = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / 86_400_000;

/** The latest filed fact among those that match; a restated value replaces the first. */
function latest(facts: readonly Fact[]): Fact | undefined {
  return [...facts].sort((a, b) => b.filed.localeCompare(a.filed) || b.accn.localeCompare(a.accn))[0];
}

function pick(
  all: readonly Fact[],
  spec: LineSpec,
  end: string,
  periodType: "quarterly" | "annual",
  ends: readonly string[],
): { value: number; start: string | null; facts: Fact[]; derived?: string } | undefined {
  const periodic = all.filter((fact) => PERIODIC_FORMS.test(fact.form));
  if (spec.kind === "instant") {
    const fact = latest(periodic.filter((one) => !one.start && one.end === end));
    return fact ? { value: fact.val, start: null, facts: [fact] } : undefined;
  }
  const ending = periodic.filter((one) => one.start && one.end === end);
  const span = periodType === "annual" ? YEAR : QUARTER;
  const direct = latest(ending.filter((one) => inSpan(one, span)));
  if (direct) return { value: direct.val, start: direct.start ?? null, facts: [direct] };
  if (periodType === "annual" || spec.unit !== "USD") return undefined;
  // A quarter filed only as part of a longer span (a year to date, or the year in a 10-K): that span less
  // the span to the period before, from the same start.
  const index = ends.indexOf(end);
  const previous = index > 0 ? ends[index - 1] : undefined;
  if (!previous) return undefined;
  for (const cumulative of [...ending].sort(
    (a, b) => days(a.start as string, a.end) - days(b.start as string, b.end),
  )) {
    const length = days(cumulative.start as string, cumulative.end);
    if (length <= QUARTER.max || length > YEAR.max) continue;
    const before = latest(periodic.filter((one) => one.start === cumulative.start && one.end === previous));
    if (!before) continue;
    const latestCumulative = latest(ending.filter((one) => one.start === cumulative.start)) as Fact;
    return {
      value: latestCumulative.val - before.val,
      start: addDays(previous, 1),
      facts: [latestCumulative, before],
      derived: `derived: the ${Math.round(length / 30.4)}-month total less the ${Math.round(days(cumulative.start as string, previous) / 30.4)} months before`,
    };
  }
  return undefined;
}

function inSpan(fact: Fact, span: { min: number; max: number }): boolean {
  const length = days(fact.start as string, fact.end);
  return length >= span.min && length <= span.max;
}

type Owner = {
  name: string | null;
  officer_title: string | null;
  is_director: boolean | null;
  is_ten_percent_owner: boolean | null;
};
type Row = {
  accession: string;
  transaction_date: string | null;
  code: string | null;
  shares: number | null;
  security_title: string | null;
  derivative: boolean;
  conversion_or_exercise_price: number | null;
  underlying_shares: number | null;
  underlying_title: string | null;
  price: number | null;
  acquired_disposed: string | null;
  owned_following: number | null;
};

/** A Form 4's reporting owners and its transactions, read from its XML. */
export function parseForm4(xml: string, accession: string): { owners: Owner[]; rows: Row[] } {
  const owners = blocks(xml, "reportingOwner").map((owner) => {
    const officer = flag(tag(owner, "isOfficer"));
    return {
      name: tag(owner, "rptOwnerName"),
      officer_title: officer ? (tag(owner, "officerTitle") ?? "officer") : null,
      is_director: flag(tag(owner, "isDirector")),
      is_ten_percent_owner: flag(tag(owner, "isTenPercentOwner")),
    };
  });
  const row = (block: string, derivative: boolean): Row => ({
    accession,
    transaction_date: value(block, "transactionDate")?.slice(0, 10) ?? null,
    code: tag(block, "transactionCode"),
    shares: number(value(block, "transactionShares")),
    security_title: value(block, "securityTitle"),
    derivative,
    conversion_or_exercise_price: derivative ? number(value(block, "conversionOrExercisePrice")) : null,
    underlying_shares: derivative ? number(value(block, "underlyingSecurityShares")) : null,
    underlying_title: derivative ? value(block, "underlyingSecurityTitle") : null,
    price: number(value(block, "transactionPricePerShare")),
    acquired_disposed: value(block, "transactionAcquiredDisposedCode"),
    owned_following: number(value(block, "sharesOwnedFollowingTransaction")),
  });
  return {
    owners,
    rows: [
      ...blocks(xml, "nonDerivativeTransaction").map((block) => row(block, false)),
      ...blocks(xml, "derivativeTransaction").map((block) => row(block, true)),
    ],
  };
}

function blocks(xml: string, name: string): string[] {
  return [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "g"))].map(
    (match) => match[1] as string,
  );
}
function tag(xml: string, name: string): string | null {
  const match = new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(xml);
  return match?.[1] ? match[1] : null;
}
/** A field written as <name><value>...</value></name>. */
function value(xml: string, name: string): string | null {
  const match = new RegExp(`<${name}>\\s*<value>\\s*([^<]*?)\\s*</value>`).exec(xml);
  return match?.[1] ? match[1] : null;
}
function number(text: string | null): number | null {
  if (text === null) return null;
  const n = Number(text.replaceAll(",", ""));
  return Number.isFinite(n) ? n : null;
}
function flag(text: string | null): boolean | null {
  if (text === null) return null;
  return text === "1" || text.toLowerCase() === "true";
}

export { usTicker };
