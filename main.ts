// Harbourlight -- hourly SOL/USDC paper bot, deterministic by design.
//
// Seventy-two forward hours reward restraint more than prophecy.
// Before choosing any symbol, this bot asks how the whole tape is
// behaving: the share of symbols trading above their own trend line,
// paired with the middle symbol's twelve-hour move. Those two readings
// pick one of four gross-exposure steps. Inside the chosen budget the
// bot favours up to three symbols whose momentum survives a penalty
// for hourly volatility. Rebalancing happens every eighth bar, small
// drifts are ignored, and a trailing stop guards each open position
// between rebalances. Nothing here reads a clock or the network.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const CHECK_GAP = 8;
const WARM_BARS = 12;
const MAX_NAMES = 3;
const IGNORE_DRIFT = 0.04;
const TRAIL_STOP = 0.07;
const SEED_SHARE = 0.3;
const SLIPPAGE_CAP = 1500;

interface Series {
  history: number[];
  trend: number;
  high: number;
}

const seriesBySymbol = new Map<string, Series>();
let seeded = false;
let queuedBuys: Map<string, number> | null = null;

function seriesFor(symbol: string): Series {
  const found = seriesBySymbol.get(symbol);
  if (found !== undefined) return found;
  const fresh: Series = { history: [], trend: 0, high: 0 };
  seriesBySymbol.set(symbol, fresh);
  return fresh;
}

function changeOver(s: Series, span: number): number | null {
  const n = s.history.length;
  if (n <= span) return null;
  const earlier = s.history[n - 1 - span]!;
  if (earlier <= 0) return null;
  return s.history[n - 1]! / earlier - 1;
}

function volatility(s: Series): number {
  const h = s.history;
  const start = Math.max(1, h.length - 24);
  const moves: number[] = [];
  for (let i = start; i < h.length; i++) {
    if (h[i - 1]! > 0) moves.push(Math.log(h[i]! / h[i - 1]!));
  }
  if (moves.length < 4) return 0.02;
  const avg = moves.reduce((a, b) => a + b, 0) / moves.length;
  const variance = moves.reduce((a, b) => a + (b - avg) ** 2, 0) / moves.length;
  return Math.sqrt(variance);
}

function momentumScore(s: Series): number | null {
  const fast = changeOver(s, 6);
  const slow = changeOver(s, 12);
  if (fast === null || slow === null) return null;
  const day = changeOver(s, 24) ?? slow;
  const blended = 0.45 * fast + 0.35 * slow + 0.2 * day;
  return blended / (1 + 28 * volatility(s));
}

function middleValue(values: number[]): number {
  if (values.length === 0) return 0;
  const ordered = [...values].sort((a, b) => a - b);
  const centre = Math.floor(ordered.length / 2);
  if (ordered.length % 2 === 1) return ordered[centre]!;
  return (ordered[centre - 1]! + ordered[centre]!) / 2;
}

function grossExposure(state: BarsState): number {
  let rising = 0;
  let observed = 0;
  const twelveHour: number[] = [];
  for (const entry of state.hello.symbols) {
    const s = seriesFor(entry.symbol);
    const latest = s.history[s.history.length - 1];
    if (latest === undefined) continue;
    observed++;
    if (latest > s.trend) rising++;
    const move = changeOver(s, 12);
    if (move !== null) twelveHour.push(move);
  }
  if (observed === 0) return 0;
  const breadth = rising / observed;
  const middle = middleValue(twelveHour);
  if (breadth >= 0.57 && middle > -0.01) return 0.9;
  if (breadth >= 0.43 && middle > -0.04) return 0.5;
  if (breadth >= 0.29) return 0.2;
  return 0;
}

function desiredWeights(state: BarsState): Map<string, number> {
  const budget = grossExposure(state);
  const candidates: { symbol: string; strength: number }[] = [];
  for (const entry of state.hello.symbols) {
    const s = seriesFor(entry.symbol);
    const strength = momentumScore(s);
    const latest = s.history[s.history.length - 1];
    if (strength === null || latest === undefined) continue;
    if (strength > 0 && latest > s.trend) {
      candidates.push({ symbol: entry.symbol, strength });
    }
  }
  candidates.sort((a, b) => b.strength - a.strength || (a.symbol < b.symbol ? -1 : 1));
  const chosen = candidates.slice(0, MAX_NAMES);
  const weights = new Map<string, number>();
  if (chosen.length === 0 || budget <= 0) return weights;
  const perNameCap = state.hello.caps.max_weight_bps / 10000 - 0.01;
  let unspent = budget;
  let pool = chosen.map((c) => ({ symbol: c.symbol, pull: Math.max(c.strength, 0) + 0.01 }));
  while (pool.length > 0 && unspent > 0.0001) {
    const pullTotal = pool.reduce((a, p) => a + p.pull, 0);
    let spentNow = 0;
    for (const p of pool) {
      const wished = (unspent * p.pull) / pullTotal;
      const headroom = perNameCap - (weights.get(p.symbol) ?? 0);
      const granted = Math.min(wished, headroom);
      weights.set(p.symbol, (weights.get(p.symbol) ?? 0) + granted);
      spentNow += granted;
    }
    if (spentNow <= 0.0001) break;
    unspent -= spentNow;
    pool = pool.filter((p) => (weights.get(p.symbol) ?? 0) < perNameCap - 0.0001);
  }
  return weights;
}

function heldWeight(state: BarsState, symbol: string): number {
  const position = state.positions.get(symbol);
  if (position === undefined || state.equity === 0n) return 0;
  return Number(state.value(symbol, position.qty)) / Number(state.equity);
}

function buysFor(state: BarsState, weights: Map<string, number>): OrderInput[] {
  const orders: OrderInput[] = [];
  const smallest = BigInt(state.hello.fees.min_notional_quote_units);
  let cashBudget = (state.cash * 995n) / 1000n;
  const ranked = [...weights.entries()].sort((a, b) => b[1] - a[1]);
  for (const [symbol, target] of ranked) {
    const shortfall = target - heldWeight(state, symbol);
    if (shortfall <= IGNORE_DRIFT) continue;
    let spend = BigInt(Math.floor(shortfall * Number(state.equity)));
    const room = state.weightRoom(symbol);
    if (spend > room) spend = room;
    if (spend > cashBudget) spend = cashBudget;
    if (spend < smallest) continue;
    orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: SLIPPAGE_CAP });
    cashBudget -= spend;
  }
  return orders;
}

function sellsFor(state: BarsState, weights: Map<string, number>): OrderInput[] {
  const orders: OrderInput[] = [];
  for (const [symbol, position] of state.positions) {
    const surplus = heldWeight(state, symbol) - (weights.get(symbol) ?? 0);
    if (surplus <= IGNORE_DRIFT) continue;
    const held = heldWeight(state, symbol);
    const share = held > 0 ? Math.min(1, surplus / held) : 1;
    const qty = share >= 0.999 ? position.qty : BigInt(Math.floor(Number(position.qty) * share));
    if (qty <= 0n) continue;
    orders.push({ side: 'sell', symbol, qty, max_slippage_bps: SLIPPAGE_CAP });
  }
  return orders;
}

await runBars({
  onBatch(state, batch) {
    for (const entry of state.hello.symbols) {
      const s = seriesFor(entry.symbol);
      const close = state.close(entry.symbol);
      if (close === null) continue;
      const price = Number(close);
      s.history.push(price);
      s.trend = s.trend === 0 ? price : s.trend + (2 / 13) * (price - s.trend);
      s.high = state.positions.has(entry.symbol) ? Math.max(s.high, price) : 0;
    }
    if (state.warmingUp) return [];

    if (queuedBuys !== null) {
      const weights = queuedBuys;
      queuedBuys = null;
      return buysFor(state, weights);
    }

    if (!seeded) {
      seeded = true;
      const tradable = state.hello.symbols
        .map((entry) => entry.symbol)
        .filter((symbol) => state.close(symbol) !== null);
      if (tradable.length === 0 || state.positions.size > 0) return [];
      const each = BigInt(Math.floor((SEED_SHARE * Number(state.equity)) / tradable.length));
      const smallest = BigInt(state.hello.fees.min_notional_quote_units);
      if (each < smallest) return [];
      return tradable.map((symbol) => ({
        side: 'buy' as const,
        symbol,
        notional_quote_units: each,
        max_slippage_bps: SLIPPAGE_CAP,
      }));
    }

    const elapsed = batch.seq - state.warmupBars;
    const due = elapsed >= WARM_BARS && (elapsed - WARM_BARS) % CHECK_GAP === 0;
    if (!due) {
      const exits: OrderInput[] = [];
      for (const [symbol, position] of state.positions) {
        const s = seriesFor(symbol);
        const latest = s.history[s.history.length - 1];
        if (latest !== undefined && s.high > 0 && latest < s.high * (1 - TRAIL_STOP)) {
          exits.push({ side: 'sell', symbol, qty: position.qty, max_slippage_bps: SLIPPAGE_CAP });
          s.high = 0;
        }
      }
      return exits;
    }

    const weights = desiredWeights(state);
    const sells = sellsFor(state, weights);
    if (sells.length > 0) {
      queuedBuys = weights;
      return sells;
    }
    return buysFor(state, weights);
  },
});
