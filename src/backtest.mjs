// Core backtest engine — pure functions, no I/O, fully unit-tested.
//
// The one rule this file exists to enforce: a pool that dies during the
// holding period stays in the denominator. It is never dropped, never
// forward-filled at its last happy price, and never quietly replaced.
// The "survivors only" variant is computed *in addition*, purely so the
// size of the survivorship lie is visible next to the honest number.

export const DEFAULTS = {
  topN: 10,
  holdDays: 30,
  lookbackDays: 7,          // trailing momentum window, ends at formation
  minReserveUsd: 10_000,    // screener gates, evaluated at formation time
  minVolume24hUsd: 5_000,
  minAgeHours: 24,
  maxReserveUsd: 2_000_000, // "long tail" ceiling
  notionalUsd: 10_000,      // total paper portfolio
  feeBpsPerSide: 25,        // DEX swap fee assumption, each side
  baseSlippageBps: 30,      // spread / latency floor, each side
  deadRecoveryPct: 0,       // what a dead pool position is worth at exit
  deadAfterDays: 3,         // no candle for this long before exit => dead
};

const DAY = 86_400_000;
export const dayKey = (t) => new Date(t).toISOString().slice(0, 10);

/** Constant-product price impact for a USD trade against a pool reserve.
 *  Quote side is ~reserve/2, so impact = x / (reserve/2 + x).
 *  This is why a $1k ticket in a $12k pool is not a $1k ticket. */
export function priceImpact(tradeUsd, reserveUsd) {
  if (!(reserveUsd > 0)) return 1;
  const quote = reserveUsd / 2;
  return Math.min(0.95, tradeUsd / (quote + tradeUsd));
}

export function sideCost({ tradeUsd, reserveUsd, feeBpsPerSide, baseSlippageBps }) {
  const fee = feeBpsPerSide / 10_000;
  const slip = baseSlippageBps / 10_000 + priceImpact(tradeUsd, reserveUsd);
  return { fee, slippage: slip, total: 1 - (1 - fee) * (1 - slip) };
}

/** Close on or before t (never after — no lookahead). null if none. */
export function closeAt(candles, t) {
  let best = null;
  for (const c of candles) if (c.t <= t && (!best || c.t > best.t)) best = c;
  return best;
}

export function isDeadAt(pool, t, deadAfterDays) {
  const last = pool.candles.length ? Math.max(...pool.candles.map(c => c.t)) : null;
  if (last === null) return true;
  return t - last > deadAfterDays * DAY;
}

/** Screener gates. Evaluated with formation-time fields only. */
export function passesScreen(pool, p) {
  return pool.reserveUsd >= p.minReserveUsd
    && pool.reserveUsd <= p.maxReserveUsd
    && pool.volume24hUsd >= p.minVolume24hUsd
    && pool.ageHours >= p.minAgeHours;
}

export function screenPools(pools, params = {}) {
  const p = { ...DEFAULTS, ...params };
  return pools.map(pool => ({ ...pool, passes: passesScreen(pool, p) }));
}

function momentum(pool, formationT, lookbackDays) {
  const now = closeAt(pool.candles, formationT);
  const then = closeAt(pool.candles, formationT - lookbackDays * DAY);
  if (!now || !then || !(then.c > 0)) return null;
  return now.c / then.c - 1;
}

function positionResult(pool, p, formationT, exitT, tradeUsd) {
  const entry = closeAt(pool.candles, formationT);
  const dead = isDeadAt(pool, exitT, p.deadAfterDays);
  const last = closeAt(pool.candles, exitT);
  const buy = sideCost({ tradeUsd, reserveUsd: pool.reserveUsd, ...p });
  // Exit liquidity: use end reserve when known, else formation reserve.
  // A dead pool has no exit at all — recovery assumption replaces price.
  const sell = dead ? { fee: 0, slippage: 0, total: 0 }
    : sideCost({ tradeUsd, reserveUsd: pool.reserveUsdEnd ?? pool.reserveUsd, ...p });
  const grossMultiple = dead
    ? p.deadRecoveryPct / 100
    : (last && entry && entry.c > 0 ? last.c / entry.c : 0);
  const netMultiple = grossMultiple * (1 - buy.total) * (1 - sell.total);
  return {
    address: pool.address, name: pool.name, dex: pool.dex,
    reserveUsd: pool.reserveUsd, volume24hUsd: pool.volume24hUsd,
    ageHours: pool.ageHours, momentum: momentum(pool, formationT, p.lookbackDays),
    dead, lastCandle: last ? dayKey(last.t) : null,
    entryPrice: entry?.c ?? null, exitPrice: dead ? null : (last?.c ?? null),
    grossReturn: grossMultiple - 1, netReturn: netMultiple - 1,
    buyCostPct: buy.total * 100, sellCostPct: sell.total * 100,
    feeBpsPerSide: p.feeBpsPerSide,
    slippageBuyPct: buy.slippage * 100, slippageSellPct: sell.slippage * 100,
    tradeUsd,
  };
}

function equityCurve(pools, p, formationT, exitT, tradeUsd) {
  const points = [];
  for (let t = formationT; t <= exitT; t += DAY) {
    let value = 0;
    for (const pool of pools) {
      const entry = closeAt(pool.candles, formationT);
      if (!entry || !(entry.c > 0)) continue;
      const buy = sideCost({ tradeUsd, reserveUsd: pool.reserveUsd, ...p });
      // Once candles stop for deadAfterDays the mark collapses to the
      // recovery assumption instead of freezing at the last print.
      const mult = isDeadAt(pool, t, p.deadAfterDays)
        ? p.deadRecoveryPct / 100
        : (closeAt(pool.candles, t)?.c ?? entry.c) / entry.c;
      value += (mult * (1 - buy.total)) / pools.length;
    }
    points.push({ date: dayKey(t), value: Number(value.toFixed(6)) });
  }
  return points;
}

export function maxDrawdown(curve) {
  let peak = -Infinity, worst = 0;
  for (const { value } of curve) {
    peak = Math.max(peak, value);
    if (peak > 0) worst = Math.min(worst, value / peak - 1);
  }
  return worst;
}

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function summarize(positions, curve) {
  const nets = positions.map(x => x.netReturn);
  const buckets = [
    ['≤ -90% (dead/near-dead)', r => r <= -0.9],
    ['-90% to -50%', r => r > -0.9 && r <= -0.5],
    ['-50% to 0%', r => r > -0.5 && r <= 0],
    ['0% to +100%', r => r > 0 && r <= 1],
    ['> +100%', r => r > 1],
  ].map(([label, f]) => ({ label, count: nets.filter(f).length }));
  return {
    positions: positions.length,
    dead: positions.filter(x => x.dead).length,
    totalReturn: nets.length ? nets.reduce((a, b) => a + b, 0) / nets.length : null,
    grossReturn: positions.length
      ? positions.reduce((a, x) => a + x.grossReturn, 0) / positions.length : null,
    medianReturn: median(nets),
    hitRate: nets.length ? nets.filter(r => r > 0).length / nets.length : null,
    worst: nets.length ? Math.min(...nets) : null,
    best: nets.length ? Math.max(...nets) : null,
    maxDrawdown: curve ? maxDrawdown(curve) : null,
    avgRoundTripCostPct: positions.length
      ? positions.reduce((a, x) => a + x.buyCostPct + x.sellCostPct, 0) / positions.length : null,
    distribution: buckets,
  };
}

/**
 * Run one formation -> hold -> exit backtest.
 * universe: pools as known AT formationT (a snapshot), each with candles
 * that may extend past it. Selection uses only formation-time information:
 * screener fields + trailing momentum ending at formationT.
 */
export function runBacktest(universe, formationT, params = {}, nowT = Date.now()) {
  const p = { ...DEFAULTS, ...params };
  const plannedExitT = formationT + p.holdDays * DAY;
  // An in-progress hold is marked as of now, never at a future exit date:
  // otherwise every pool looks "dead" simply because tomorrow's candles
  // do not exist yet. (Found validating live CoinGecko data, 2026-12-12.)
  const exitT = Math.min(plannedExitT, Math.max(formationT, nowT));
  const eligible = universe
    .filter(pool => passesScreen(pool, p))
    .map(pool => ({ pool, m: momentum(pool, formationT, p.lookbackDays) }))
    .filter(x => x.m !== null)
    .sort((a, b) => b.m - a.m);
  const selected = eligible.slice(0, p.topN).map(x => x.pool);
  const tradeUsd = selected.length ? p.notionalUsd / selected.length : 0;
  const positions = selected.map(pool => positionResult(pool, p, formationT, exitT, tradeUsd));
  const curve = selected.length ? equityCurve(selected, p, formationT, exitT, tradeUsd) : [];

  // The biased twin: drop everything that died, re-weight what is left.
  // This is what most long-tail "backtests" silently publish.
  const survivorPools = selected.filter(pool => !isDeadAt(pool, exitT, p.deadAfterDays));
  const survivorPositions = positions.filter(x => !x.dead);
  const survivorCurve = survivorPools.length
    ? equityCurve(survivorPools, p, formationT, exitT, tradeUsd) : [];

  const honest = summarize(positions, curve);
  const biased = summarize(survivorPositions, survivorCurve);
  return {
    formation: dayKey(formationT), exit: dayKey(exitT),
    plannedExit: dayKey(plannedExitT), partial: exitT < plannedExitT,
    universeSize: universe.length, eligibleSize: eligible.length,
    universeDeadByExit: universe.filter(pool => isDeadAt(pool, exitT, p.deadAfterDays)).length,
    assumptions: { ...p },
    honest, biased,
    survivorshipGapPctPoints: (honest.totalReturn !== null && biased.totalReturn !== null)
      ? (biased.totalReturn - honest.totalReturn) * 100 : null,
    positions, curve, survivorCurve,
  };
}
