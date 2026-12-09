// SPDX-License-Identifier: Apache-2.0
/**
 * Plain HTTP for the local sources (SEC EDGAR, FRED, the ECB, Yahoo pages): every request ends within
 * its time, its body is bounded, and a failure becomes a DataError of the kind the router reacts to.
 * Nothing here needs an account or a key.
 */

import { ANSWER_BYTES, REQUEST_MS } from "../contracts/limits.js";
import { DataError } from "./errors.js";

export type Fetch = typeof globalThis.fetch;

type Get = {
  source: string;
  headers?: Record<string, string>;
  signal?: AbortSignal | undefined;
  timeoutMs?: number;
  fetch?: Fetch;
};

/** The body of a GET as text; 404 is no data, 429 a rate limit, anything else not OK the source failing. */
export async function getText(url: string, options: Get): Promise<string> {
  const { source } = options;
  const deadline = AbortSignal.timeout(options.timeoutMs ?? REQUEST_MS.local);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, {
      headers: { "Accept-Encoding": "gzip, deflate", ...options.headers },
      signal,
    });
  } catch (error) {
    const cancelled = options.signal?.aborted;
    throw new DataError(
      "unavailable",
      `${source} could not be reached (${cancelled ? "the request was cancelled" : String((error as Error)?.message ?? error)})`,
      { source },
    );
  }
  if (response.status === 404) {
    throw new DataError("no_data", `${source} has nothing at ${new URL(url).pathname}`, {
      source,
      status: 404,
    });
  }
  if (response.status === 429) {
    throw new DataError("rate_limited", `${source} is limiting requests`, { source, status: 429 });
  }
  if (response.status === 401 || response.status === 403) {
    throw new DataError("rejected", `${source} refused the request (HTTP ${response.status})`, {
      source,
      status: response.status,
    });
  }
  if (!response.ok) {
    throw new DataError("unavailable", `${source} answered HTTP ${response.status}`, {
      source,
      status: response.status,
    });
  }
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > ANSWER_BYTES) {
    throw new DataError("unavailable", `${source}'s answer is too large to read`, { source });
  }
  const text = await response.text();
  if (text.length > ANSWER_BYTES * 2) {
    throw new DataError("unavailable", `${source}'s answer is too large to read`, { source });
  }
  return text;
}

/** The body of a GET as JSON. */
export async function getJson<T>(url: string, options: Get): Promise<T> {
  const text = await getText(url, options);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new DataError("unavailable", `${options.source} answered in a form that could not be read`, {
      source: options.source,
    });
  }
}

/** A small in-memory cache of answers by key, each kept for `ms`; a failed answer is not kept. */
export class Cache<T> {
  private readonly entries = new Map<string, { at: number; value: Promise<T> }>();
  constructor(
    private readonly ms: number,
    private readonly max = 200,
  ) {}

  get(key: string, load: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const hit = this.entries.get(key);
    if (hit && now - hit.at < this.ms) return hit.value;
    const value = load();
    this.entries.set(key, { at: now, value });
    value.catch(() => this.entries.delete(key));
    if (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    return value;
  }
}

/** HTML as plain text: scripts, styles and hidden XBRL headers dropped, blocks on their own lines, entities read. */
export function htmlText(html: string): string {
  return decodeEntities(
    html
      .replace(/<ix:header[\s\S]*?<\/ix:header>/gi, " ")
      .replace(/<(script|style|head|noscript)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h[1-6]|table|section|article|blockquote)>/gi, "\n")
      .replace(/<\/t[dh]>/gi, " \t")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  bull: "•",
  middot: "·",
  reg: "®",
  trade: "™",
  copy: "©",
  sect: "§",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n =
        code[1] === "x" || code[1] === "X" ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    }
    return NAMED[code.toLowerCase()] ?? whole;
  });
}
