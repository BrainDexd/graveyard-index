import test from 'node:test';
import assert from 'node:assert/strict';
import { closeAt, isDeadAt, maxDrawdown, priceImpact, runBacktest } from '../src/backtest.mjs';
import { normalizePool } from '../src/coingecko.mjs';
import { SAMPLE_FORMATION, sampleUniverse } from '../src/sample.mjs';

const DAY = 86_400_000, T0 = Date.UTC(2026, 0, 1);
const pool = (name, closes, extra = {}) => ({
  address: name, name, dex: 'raydium', reserveUsd: 100_000, volume24hUsd: 50_000, ageHours: 500,
  candles: closes.map(([d, c]) => ({ t: T0 + d * DAY, c })), ...extra });
const daily = (from, to, f) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, f(from + i)]);
const NO_COST = { feeBpsPerSide: 0, baseSlippageBps: 0, notionalUsd: 0.000001 };

test('dead pools stay in the denominator', () => {
  const winner = pool('W', daily(-7, 30, d => d <= 0 ? 1 + (d + 7) * 0.1 : 1.7 * (1 + d / 30)));
  const corpse = pool('C', daily(-7, 5, d => 1 + (d + 7) * 0.2)); // hotter momentum, then silence
  const r = runBacktest([winner, corpse], T0, { ...NO_COST, topN: 2, holdDays: 30 });
  assert.equal(r.honest.positions, 2);
  assert.equal(r.honest.dead, 1);
  assert.equal(r.positions.find(p => p.name === 'C').netReturn, -1); // 0% recovery
  assert.ok(r.biased.totalReturn > r.honest.totalReturn, 'survivors-only must flatter');
  assert.ok(r.survivorshipGapPctPoints > 40);
});

test('no lookahead: selection cannot see post-formation prices', () => {
  const hot = pool('HOT', daily(-7, 30, d => d <= 0 ? 1 + (d + 7) * 0.3 : 0.1));
  const late = pool('LATE', daily(-7, 30, d => d <= 0 ? 1 : 50)); // moons only after formation
  const r = runBacktest([hot, late], T0, { topN: 1, holdDays: 30 });
  assert.equal(r.positions[0].name, 'HOT');
  assert.equal(closeAt(late.candles, T0).c, 1);
});

test('slippage grows as the pool thins; fees are charged both sides', () => {
  assert.ok(priceImpact(1_000, 12_000) > priceImpact(1_000, 1_200_000) * 20);
  assert.ok(Math.abs(priceImpact(1_000, 12_000) - 1_000 / 7_000) < 1e-9);
  const flat = pool('F', daily(-7, 30, () => 1));
  const r = runBacktest([flat], T0, { topN: 1, notionalUsd: 1_000, feeBpsPerSide: 25, baseSlippageBps: 0 });
  assert.ok(r.positions[0].netReturn < -0.005, 'flat price still loses the round trip');
  assert.ok(r.positions[0].buyCostPct > 0 && r.positions[0].sellCostPct > 0);
});

test('death is silence, not a price', () => {
  const p = pool('D', daily(-7, 10, () => 5));
  assert.equal(isDeadAt(p, T0 + 12 * DAY, 3), false);
  assert.equal(isDeadAt(p, T0 + 30 * DAY, 3), true);
  assert.equal(isDeadAt({ candles: [] }, T0, 3), true);
});

test('screener gates and drawdown', () => {
  const thin = pool('THIN', daily(-7, 30, d => 1 + d), { reserveUsd: 500 });
  const ok = pool('OK', daily(-7, 30, d => 1 + (d + 7) * 0.01));
  const r = runBacktest([thin, ok], T0, { topN: 5 });
  assert.deepEqual(r.positions.map(p => p.name), ['OK']);
  assert.equal(r.universeSize, 2); // cut pools still counted in the universe
  assert.ok(Math.abs(maxDrawdown([{value:1},{value:2},{value:1}]) + 0.5) < 1e-9);
});

test('synthetic sample is deterministic, labelled, and has a graveyard', () => {
  const a = runBacktest(sampleUniverse(), SAMPLE_FORMATION, {});
  const b = runBacktest(sampleUniverse(), SAMPLE_FORMATION, {});
  assert.deepEqual(a.honest, b.honest);
  assert.ok(sampleUniverse().every(p => p.synthetic));
  assert.ok(a.universeDeadByExit > 5, `expected deaths, got ${a.universeDeadByExit}`);
  assert.equal(a.curve.length, 31);
});

test('CoinGecko pool rows normalize (documented response shape)', () => {
  const p = normalizePool({ attributes: { address: 'Abc', name: 'X / SOL', reserve_in_usd: '12345.6',
      volume_usd: { h24: '999' }, pool_created_at: '2026-12-01T00:00:00Z', fdv_usd: null,
      base_token_price_usd: '0.5', price_change_percentage: { h24: '3.2' } },
    relationships: { dex: { data: { id: 'solana_raydium' } }, base_token: { data: { id: 'solana_Mint' } } } },
    [{ id: 'solana_Mint', attributes: { address: 'Mint111' } }]);
  assert.equal(p.reserveUsd, 12345.6); assert.equal(p.volume24hUsd, 999);
  assert.equal(p.dex, 'raydium'); assert.equal(p.baseToken, 'Mint111'); assert.ok(p.ageHours > 0);
});

test('in-progress hold is marked as of now, not a future exit', () => {
  const alive = pool('A', daily(-7, 0, d => 1 + (d + 7) * 0.1));
  const r = runBacktest([alive], T0, { topN: 1, holdDays: 30 }, T0 + 12 * 3_600_000);
  assert.equal(r.partial, true);
  assert.equal(r.honest.dead, 0); // tomorrow's missing candles are not death
  assert.ok(r.plannedExit > r.exit);
});
