// SYNTHETIC sample universe — generated from a fixed seed, NOT market data.
// It exists only so the UI and engine can be demonstrated and tested without
// an API key. Every surface that shows it is labelled "synthetic sample".
// Real results require live mode (CoinGecko API) and a real snapshot.

const DAY = 86_400_000;
export const SAMPLE_FORMATION = Date.UTC(2026, 10, 1); // 2026-11-01

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

export function sampleUniverse() {
  const rand = rng(20261212);
  const dexes = ['raydium', 'orca', 'meteora', 'pump-fun'];
  const pools = [];
  for (let i = 0; i < 64; i++) {
    const reserveUsd = Math.round(4_000 * Math.exp(rand() * 5.2)); // ~4k..720k
    const volume24hUsd = Math.round(reserveUsd * (0.05 + rand() * 1.8));
    const ageHours = Math.round(6 + rand() * 2_000);
    const vol = 0.04 + rand() * 0.22;                 // daily vol
    const driftPre = (rand() - 0.38) * 0.09;          // momentum before formation
    // Thinner, wilder pools die more often — the whole point of the tool.
    const deathP = Math.min(0.75, 0.08 + vol * 1.6 + (reserveUsd < 40_000 ? 0.22 : 0));
    const dies = rand() < deathP;
    const deathDay = dies ? 2 + Math.floor(rand() * 34) : null;
    const driftPost = (rand() - 0.56) * 0.05;         // long tail drifts down
    let price = 0.0001 + rand() * 2;
    const candles = [];
    for (let d = -14; d <= 45; d++) {
      if (deathDay !== null && d > deathDay) break;   // candles simply stop
      const drift = d <= 0 ? driftPre : driftPost - (dies && d > deathDay - 4 ? 0.18 : 0);
      price = Math.max(price * Math.exp(drift + (rand() - 0.5) * 2 * vol), 1e-9);
      candles.push({ t: SAMPLE_FORMATION + d * DAY, c: Number(price.toPrecision(8)) });
    }
    pools.push({
      address: `SAMPLE${String(i + 1).padStart(3, '0')}`,
      name: `SAMPLE-${String(i + 1).padStart(2, '0')} / SOL`,
      dex: dexes[i % dexes.length],
      reserveUsd, volume24hUsd, ageHours,
      reserveUsdEnd: dies ? 0 : Math.round(reserveUsd * (0.4 + rand() * 1.4)),
      candles, synthetic: true,
    });
  }
  return pools;
}
