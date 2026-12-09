// SPDX-License-Identifier: Apache-2.0
/**
 * SEC EDGAR, read directly and without a key: the ticker list, a company's submissions (its filings),
 * its XBRL company facts, XBRL frames (one concept across every filer), and filing documents. EDGAR asks
 * every client to name itself in its User-Agent and to keep under ten requests a second; both are kept
 * here. `SEC_USER_AGENT` sets the name sent ("Your Name you@example.com").
 */

import { DataError } from "../errors.js";
import { Cache, type Fetch, getJson, getText } from "../http.js";

export const SEC = "SEC EDGAR";

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** One XBRL fact as companyfacts serves it. */
export type Fact = {
  start?: string;
  end: string;
  val: number;
  accn: string;
  fy?: number | null;
  fp?: string | null;
  form: string;
  filed: string;
  frame?: string;
};
export type CompanyFacts = {
  cik: number;
  entityName: string;
  facts: Record<string, Record<string, { label?: string; units: Record<string, Fact[]> }>>;
};
/** A company's filings, as columns. */
type FilingColumns = {
  accessionNumber: string[];
  filingDate: string[];
  reportDate: string[];
  acceptanceDateTime: string[];
  form: string[];
  primaryDocument: string[];
  primaryDocDescription?: string[];
  items?: string[];
};
export type Submissions = {
  cik: string;
  name: string;
  sic?: string;
  sicDescription?: string;
  tickers?: string[];
  exchanges?: string[];
  fiscalYearEnd?: string;
  stateOfIncorporation?: string;
  formerNames?: { name: string; from: string; to: string }[];
  filings: { recent: FilingColumns; files?: { name: string; filingFrom: string; filingTo: string }[] };
};
/** One filing, as a row. */
export type Filing = {
  accession: string;
  filed: string;
  report_date: string | null;
  accepted_at: string;
  form: string;
  document: string;
  description: string | null;
  items: string | null;
};
export type FrameRow = {
  accn: string;
  cik: number;
  entityName: string;
  loc?: string;
  start?: string;
  end: string;
  val: number;
};

export class SecClient {
  private readonly agent: string;
  private readonly fetchImpl: Fetch | undefined;
  private last = 0;
  private readonly tickers = new Cache<Map<string, { cik: number; title: string }>>(DAY, 1);
  private readonly submissionCache = new Cache<Submissions>(HOUR, 50);
  private readonly olderCache = new Cache<FilingColumns>(DAY, 50);
  private readonly factsCache = new Cache<CompanyFacts>(HOUR, 20);
  private readonly frameCache = new Cache<FrameRow[]>(HOUR, 40);
  private readonly documentCache = new Cache<string>(HOUR, 20);

  constructor(options: { userAgent?: string; fetch?: Fetch } = {}) {
    this.agent = options.userAgent?.trim() || "TradingAgents-Local research-tool@localhost.localdomain";
    this.fetchImpl = options.fetch;
  }

  /** Requests are spaced so that no more than about eight go out a second. */
  private async paced(): Promise<void> {
    const now = Date.now();
    const slot = Math.max(now, this.last + 125);
    this.last = slot;
    if (slot > now) await new Promise((resolve) => setTimeout(resolve, slot - now));
  }

  private async json<T>(url: string, signal?: AbortSignal): Promise<T> {
    await this.paced();
    return getJson<T>(url, {
      source: SEC,
      headers: { "User-Agent": this.agent, Accept: "application/json" },
      signal,
      ...(this.fetchImpl ? { fetch: this.fetchImpl } : {}),
    });
  }

  async text(url: string, signal?: AbortSignal): Promise<string> {
    return this.documentCache.get(url, async () => {
      await this.paced();
      return getText(url, {
        source: SEC,
        headers: { "User-Agent": this.agent },
        signal,
        ...(this.fetchImpl ? { fetch: this.fetchImpl } : {}),
      });
    });
  }

  /** The company a US ticker names: its CIK and name. */
  async company(
    symbol: string,
    signal?: AbortSignal,
  ): Promise<{ cik: number; title: string; ticker: string }> {
    const ticker = usTicker(symbol);
    const map = await this.tickers.get("all", async () => {
      const raw = await this.json<Record<string, { cik_str: number; ticker: string; title: string }>>(
        "https://www.sec.gov/files/company_tickers.json",
        signal,
      );
      const byTicker = new Map<string, { cik: number; title: string }>();
      for (const row of Object.values(raw)) {
        const key = row.ticker.toUpperCase();
        if (!byTicker.has(key)) byTicker.set(key, { cik: row.cik_str, title: row.title });
      }
      return byTicker;
    });
    const found =
      map.get(ticker) ?? map.get(ticker.replaceAll(".", "-")) ?? map.get(ticker.replaceAll("-", "."));
    if (!found) {
      throw new DataError("no_data", `SEC EDGAR lists no company with the ticker ${ticker}`, {
        source: SEC,
        code: "unknown_symbol",
      });
    }
    return { ...found, ticker };
  }

  async submissions(cik: number, signal?: AbortSignal): Promise<Submissions> {
    return this.submissionCache.get(String(cik), () =>
      this.json<Submissions>(`https://data.sec.gov/submissions/CIK${pad(cik)}.json`, signal),
    );
  }

  /** A company's filings, newest first: the recent ones, then older pages as far as `enough` asks. */
  async filings(
    cik: number,
    signal?: AbortSignal,
    enough: (sofar: Filing[]) => boolean = () => true,
  ): Promise<{ submissions: Submissions; filings: Filing[]; complete: boolean }> {
    const submissions = await this.submissions(cik, signal);
    const filings = rows(submissions.filings.recent);
    const older = submissions.filings.files ?? [];
    let read = 0;
    while (read < older.length && !enough(filings)) {
      const file = older[read++] as { name: string };
      const columns = await this.olderCache.get(file.name, () =>
        this.json<FilingColumns>(`https://data.sec.gov/submissions/${file.name}`, signal),
      );
      filings.push(...rows(columns));
    }
    return { submissions, filings, complete: read >= older.length };
  }

  async companyFacts(cik: number, signal?: AbortSignal): Promise<CompanyFacts> {
    return this.factsCache.get(String(cik), () =>
      this.json<CompanyFacts>(`https://data.sec.gov/api/xbrl/companyfacts/CIK${pad(cik)}.json`, signal),
    );
  }

  /** One concept's values across every filer for one period ("CY2024", "CY2024Q4I"). */
  async frame(
    taxonomy: string,
    concept: string,
    unit: string,
    period: string,
    signal?: AbortSignal,
  ): Promise<FrameRow[]> {
    const key = `${taxonomy}/${concept}/${unit}/${period}`;
    return this.frameCache.get(key, async () => {
      const answer = await this.json<{ data: FrameRow[] }>(
        `https://data.sec.gov/api/xbrl/frames/${key}.json`,
        signal,
      );
      return answer.data ?? [];
    });
  }
}

/** A filing's folder and its documents' addresses. */
export function archiveUrl(cik: number | string, accession: string, document?: string): string {
  const folder = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replaceAll("-", "")}`;
  return document ? `${folder}/${document}` : `${folder}/${accession}-index.htm`;
}

/** The ticker EDGAR knows a US listing by; a listing on a venue outside the US is not EDGAR's. */
export function usTicker(symbol: string): string {
  const trimmed = symbol
    .trim()
    .toUpperCase()
    .replace(/^SECURITY:/, "");
  const [mic, code] = trimmed.includes(":")
    ? (trimmed.split(":", 2) as [string, string])
    : [undefined, trimmed];
  if (mic && !US_VENUES.has(mic)) {
    throw new DataError("unsupported", `SEC EDGAR covers US-listed companies, not ${trimmed}`, {
      source: SEC,
    });
  }
  return code;
}

const US_VENUES = new Set(["XNAS", "XNYS", "ARCX", "BATS", "XASE", "IEXG", "XCIS", "OTC", "OTCM"]);

function pad(cik: number): string {
  return String(cik).padStart(10, "0");
}

function rows(columns: FilingColumns): Filing[] {
  return columns.accessionNumber.map((accession, i) => ({
    accession,
    filed: columns.filingDate[i] ?? "",
    report_date: columns.reportDate[i] || null,
    accepted_at: columns.acceptanceDateTime[i] || `${columns.filingDate[i]}T00:00:00.000Z`,
    form: columns.form[i] ?? "",
    document: columns.primaryDocument[i] ?? "",
    description: columns.primaryDocDescription?.[i] || null,
    items: columns.items?.[i] || null,
  }));
}
