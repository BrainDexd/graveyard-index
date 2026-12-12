// CoinGecko API client — server-side only. The key never reaches the browser.
// Endpoints verified against docs.coingecko.com on 2026-12-12:
//   GET /onchain/pools/megafilter                     (Analyst+, screener)
//   GET /onchain/networks/solana/pools                (fallback screener)
//   GET /onchain/networks/solana/pools/{a}/ohlcv/day  (pool history)
// Pro keys: https://pro-api.coingecko.com/api/v3 + x-cg-pro-api-key
// Demo keys: https://api.coingecko.com/api/v3    + x-cg-demo-api-key

const PLAN = (process.env.COINGECKO_PLAN || 'pro').toLowerCase();
const BASE = PLAN === 'demo'
  ? 'https://api.coingecko.com/api/v3'
  : 'https://pro-api.coingecko.com/api/v3';
const HEADER = PLAN === 'demo' ? 'x-cg-demo-api-key' : 'x-cg-pro-api-key';

export const hasKey = () => Boolean(process.env.COINGECKO_API_KEY);

async function cg(path, params = {}) {
  if (!hasKey()) throw Object.assign(new Error('COINGECKO_API_KEY is not set'), { status: 503 });
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { [HEADER]: process.env.COINGECKO_API_KEY, accept: 'application/json' } });
  if (!res.ok) throw Object.assign(new Error(`CoinGecko ${res.status} on ${path}`), { status: res.status });
  return res.json();
}

const num = (v) => (v === null || v === undefined ? null : Number(v));

export function normalizePool(row, included = []) {
  const a = row.attributes || {};
  const rel = (k) => row.relationships?.[k]?.data?.id;
  const inc = (id) => included.find(x => x.id === id)?.attributes || {};
  const created = a.pool_created_at ? Date.parse(a.pool_created_at) : null;
  return {
    address: a.address,
    name: a.name,
    dex: inc(rel('dex')).name || (rel('dex') || '').replace(/^solana_/, '') || 'unknown',
    baseToken: inc(rel('base_token')).address || null,
    reserveUsd: num(a.reserve_in_usd) ?? 0,
    volume24hUsd: num(a.volume_usd?.h24) ?? 0,
    fdvUsd: num(a.fdv_usd),
    priceUsd: num(a.base_token_price_usd),
    priceChange24hPct: num(a.price_change_percentage?.h24),
    poolCreatedAt: a.pool_created_at || null,
    ageHours: created ? Math.max(0, (Date.now() - created) / 3_600_000) : 0,
    candles: [],
  };
}

/** Live Solana long-tail screener. Megafilter on Analyst+, top-pools fallback. */
export async function livePools({ minReserveUsd, maxReserveUsd, minVolume24hUsd, minAgeHours, pages = 3 }) {
  const pools = [];
  let source = 'megafilter';
  try {
    for (let page = 1; page <= pages; page++) {
      const j = await cg('/onchain/pools/megafilter', {
        networks: 'solana', include: 'base_token,quote_token,dex', page,
        sort: 'h24_volume_usd_desc',
        reserve_in_usd_min: minReserveUsd, reserve_in_usd_max: maxReserveUsd,
        h24_volume_usd_min: minVolume24hUsd, pool_created_hour_min: minAgeHours,
      });
      pools.push(...(j.data || []).map(r => normalizePool(r, j.included)));
      if ((j.data || []).length < 20) break;
    }
  } catch (e) {
    if (e.status !== 401 && e.status !== 403) throw e;
    source = 'top-pools (megafilter needs Analyst+)';
    for (let page = 1; page <= pages; page++) {
      const j = await cg('/onchain/networks/solana/pools', { include: 'base_token,quote_token,dex', page });
      pools.push(...(j.data || []).map(r => normalizePool(r, j.included)));
    }
  }
  return { pools, source };
}

/** Daily OHLCV for one pool. Dead pools keep their history on CoinGecko —
 *  candles simply stop, which is exactly the signal the engine reads. */
export async function poolCandles(address, limit = 120) {
  const j = await cg(`/onchain/networks/solana/pools/${encodeURIComponent(address)}/ohlcv/day`,
    { aggregate: 1, limit, currency: 'usd' });
  const list = j.data?.attributes?.ohlcv_list || [];
  return list.map(([t, o, h, l, c, v]) => ({ t: t * 1000, o, h, l, c, v }))
    .sort((a, b) => a.t - b.t);
}
