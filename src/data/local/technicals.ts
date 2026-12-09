// SPDX-License-Identifier: Apache-2.0
/**
 * The technicals capability computed here from daily bars, with the definitions the technicals tool
 * states: RSI 14 (Wilder), MACD 12/26/9, SMA 50 and 200, EMA 10 and 50, Bollinger 20/2 (population
 * deviation), ATR 14 and 5 (Wilder), the KDJ stochastic (9, 3, 3), CCI 14, ADX 14 (Wilder), the z-score
 * of the close against 75 sessions, the one-session change, MFI 14, VWMA 20 and PVO 12/26.
 */

import type { DailyBar, DailyBars, TechnicalsAnswer } from "../capabilities.js";

/** Sessions the longest indicator needs before its first value (SMA 200), with room for smoothing. */
export const TECHNICALS_SESSIONS = 260;

type Series = (number | null)[];

const last = (values: Series): number | null => values.at(-1) ?? null;

function sma(values: readonly number[], n: number): Series {
  const out: Series = values.map(() => null);
  let total = 0;
  values.forEach((value, i) => {
    total += value;
    if (i >= n) total -= values[i - n] as number;
    if (i >= n - 1) out[i] = total / n;
  });
  return out;
}

/** Seeded with the simple mean of the first n values, then smoothed by alpha. */
function smooth(values: readonly number[], n: number, alpha: number): Series {
  const out: Series = values.map(() => null);
  if (values.length < n) return out;
  let level = values.slice(0, n).reduce((a, b) => a + b, 0) / n;
  out[n - 1] = level;
  for (let i = n; i < values.length; i++) {
    level = ((values[i] as number) - level) * alpha + level;
    out[i] = level;
  }
  return out;
}
const ema = (values: readonly number[], n: number) => smooth(values, n, 2 / (n + 1));
const wilder = (values: readonly number[], n: number) => smooth(values, n, 1 / n);

function rsi(closes: readonly number[], n = 14): number | null {
  if (closes.length <= n) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const change = (closes[i] as number) - (closes[i - 1] as number);
    if (change > 0) gain += change;
    else loss -= change;
  }
  gain /= n;
  loss /= n;
  for (let i = n + 1; i < closes.length; i++) {
    const change = (closes[i] as number) - (closes[i - 1] as number);
    gain = (gain * (n - 1) + Math.max(change, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-change, 0)) / n;
  }
  return gain + loss === 0 ? 50 : (100 * gain) / (gain + loss);
}

function trueRanges(highs: readonly number[], lows: readonly number[], closes: readonly number[]): number[] {
  return closes.map((_, i) =>
    i === 0
      ? (highs[0] as number) - (lows[0] as number)
      : Math.max(
          (highs[i] as number) - (lows[i] as number),
          Math.abs((highs[i] as number) - (closes[i - 1] as number)),
          Math.abs((lows[i] as number) - (closes[i - 1] as number)),
        ),
  );
}

function adx(
  highs: readonly number[],
  lows: readonly number[],
  closes: readonly number[],
  n = 14,
): number | null {
  if (closes.length < 2 * n + 1) return null;
  const plus: number[] = [];
  const minus: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const up = (highs[i] as number) - (highs[i - 1] as number);
    const down = (lows[i - 1] as number) - (lows[i] as number);
    plus.push(up > down && up > 0 ? up : 0);
    minus.push(down > up && down > 0 ? down : 0);
  }
  const tr = trueRanges(highs, lows, closes).slice(1);
  const trS = wilder(tr, n);
  const plusS = wilder(plus, n);
  const minusS = wilder(minus, n);
  const dx: number[] = [];
  for (let i = n - 1; i < tr.length; i++) {
    const range = trS[i] as number;
    const p = range ? (100 * (plusS[i] as number)) / range : 0;
    const m = range ? (100 * (minusS[i] as number)) / range : 0;
    dx.push(p + m === 0 ? 0 : (100 * Math.abs(p - m)) / (p + m));
  }
  return last(wilder(dx, n));
}

function deviation(values: readonly number[]): { mean: number; sd: number } {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
  return { mean, sd };
}

/** The indicators at the latest bar; bars without a close, high or low are left out of the computation. */
export function technicalsOf(answer: DailyBars): TechnicalsAnswer {
  const usable = answer.bars.filter(
    (bar): bar is DailyBar & { close: number } => typeof bar.close === "number" && Number.isFinite(bar.close),
  );
  const missing = answer.bars
    .filter((bar) => !(typeof bar.close === "number" && Number.isFinite(bar.close)))
    .map((bar) => ({ date: bar.date, reason: "no close" }));
  const closes = usable.map((bar) => bar.close);
  const highs = usable.map((bar) => (typeof bar.high === "number" ? bar.high : bar.close));
  const lows = usable.map((bar) => (typeof bar.low === "number" ? bar.low : bar.close));
  const volumes = usable.map((bar) => (typeof bar.volume === "number" ? bar.volume : 0));
  const volumeAvailable = usable.slice(-30).some((bar) => typeof bar.volume === "number" && bar.volume > 0);
  const latest = usable.at(-1);
  const close = latest?.close ?? null;

  const slowLine = ema(closes, 26);
  const macdLine = ema(closes, 12).map((fast, i) => {
    const slow = slowLine[i];
    return fast === null || slow === null || slow === undefined ? null : fast - slow;
  });
  const macdValues = macdLine.filter((v): v is number => v !== null);
  const signal = last(ema(macdValues, 9));
  const macd = last(macdLine);

  const bb = closes.length >= 20 ? deviation(closes.slice(-20)) : undefined;
  const tr = trueRanges(highs, lows, closes);

  // KDJ: RSV over 9 sessions, K and D each smoothed by a third, from 50.
  let k = 50;
  let d = 50;
  let kdj = false;
  for (let i = 8; i < closes.length; i++) {
    const high = Math.max(...highs.slice(i - 8, i + 1));
    const low = Math.min(...lows.slice(i - 8, i + 1));
    const rsv = high === low ? 50 : (((closes[i] as number) - low) / (high - low)) * 100;
    k = (2 / 3) * k + rsv / 3;
    d = (2 / 3) * d + k / 3;
    kdj = true;
  }

  const typical = closes.map((c, i) => ((highs[i] as number) + (lows[i] as number) + c) / 3);
  const cci = (() => {
    if (typical.length < 14) return null;
    const window = typical.slice(-14);
    const mean = window.reduce((a, b) => a + b, 0) / 14;
    const meanDev = window.reduce((a, b) => a + Math.abs(b - mean), 0) / 14;
    return meanDev === 0 ? 0 : ((typical.at(-1) as number) - mean) / (0.015 * meanDev);
  })();

  const mfi = (() => {
    if (!volumeAvailable || typical.length < 15) return null;
    let up = 0;
    let down = 0;
    for (let i = typical.length - 14; i < typical.length; i++) {
      const flow = (typical[i] as number) * (volumes[i] as number);
      if ((typical[i] as number) > (typical[i - 1] as number)) up += flow;
      else if ((typical[i] as number) < (typical[i - 1] as number)) down += flow;
    }
    return up + down === 0 ? 50 : (100 * up) / (up + down);
  })();
  const vwma = (() => {
    if (!volumeAvailable || closes.length < 20) return null;
    const c = closes.slice(-20);
    const v = volumes.slice(-20);
    const total = v.reduce((a, b) => a + b, 0);
    return total ? c.reduce((a, price, i) => a + price * (v[i] as number), 0) / total : null;
  })();
  const pvo = (() => {
    if (!volumeAvailable) return null;
    const fast = last(ema(volumes, 12));
    const slow = last(ema(volumes, 26));
    return fast === null || slow === null || slow === 0 ? null : ((fast - slow) / slow) * 100;
  })();

  const sma50 = last(sma(closes, 50));
  const sma200 = last(sma(closes, 200));
  const side = (a: number | null, b: number | null) =>
    a === null || b === null ? null : a >= b ? "above" : "below";
  const z = closes.length >= 75 ? deviation(closes.slice(-75)) : undefined;
  const previous = closes.at(-2);

  const enough = closes.length >= 200;
  return {
    ...(answer.instrument ? { instrument: answer.instrument } : {}),
    through: latest?.date ?? null,
    last_value: latest ? { value: close, date: latest.date } : null,
    window: {
      bars: usable.length,
      missing,
      settled_through: [...usable].reverse().find((bar) => bar.revision === "final")?.date ?? null,
    },
    price_basis: answer.price_basis,
    volume_available: volumeAvailable,
    history_rows: usable.length,
    rows_needed: 200,
    ...(enough
      ? {}
      : {
          field_states: {
            sma_200: { reason: "not enough history for a 200-session average", retry: "never" },
          },
        }),
    rsi: rsi(closes),
    macd,
    macd_signal: signal,
    macd_histogram: macd !== null && signal !== null ? macd - signal : null,
    sma_50: sma50,
    sma_200: sma200,
    ema_10: last(ema(closes, 10)),
    ema_50: last(ema(closes, 50)),
    bb_upper: bb ? bb.mean + 2 * bb.sd : null,
    bb_middle: bb ? bb.mean : null,
    bb_lower: bb ? bb.mean - 2 * bb.sd : null,
    atr: last(wilder(tr.slice(1), 14)),
    atr_5: last(wilder(tr.slice(1), 5)),
    stochastic_k: kdj ? k : null,
    stochastic_d: kdj ? d : null,
    cci,
    adx: adx(highs, lows, closes),
    z_score_75: z?.sd ? ((close as number) - z.mean) / z.sd : null,
    roc: previous ? (((close as number) - previous) / previous) * 100 : null,
    mfi,
    vwma,
    pvo,
    price_vs_sma50: side(close, sma50),
    price_vs_sma200: side(close, sma200),
    sma50_vs_sma200: side(sma50, sma200),
  };
}
