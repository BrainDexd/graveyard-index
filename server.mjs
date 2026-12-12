// Zero-dependency Node server. `node server.mjs` and it runs — sample mode
// needs no key at all; live mode reads COINGECKO_API_KEY from the environment
// (server-side only, never sent to the browser).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULTS, runBacktest, screenPools } from './src/backtest.mjs';
import { SAMPLE_FORMATION, sampleUniverse } from './src/sample.mjs';
import { hasKey, livePools, poolCandles } from './src/coingecko.mjs';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT || 4173);
const RPC = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

const paramsFrom = (src) => {
  const p = {};
  for (const k of Object.keys(DEFAULTS)) {
    const v = src[k];
    if (v !== undefined && v !== '' && Number.isFinite(Number(v))) p[k] = Number(v);
  }
  return { ...DEFAULTS, ...p };
};
const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const bodyOf = (req) => {
  // Vercel's Node helpers may have parsed the JSON body already; locally it is a stream.
  if (req.body !== undefined && req.body !== null)
    return Promise.resolve(typeof req.body === 'string' ? (req.body ? JSON.parse(req.body) : {}) : req.body);
  return new Promise((resolve) => {
    let s = ''; req.on('data', c => { s += c; }); req.on('end', () => resolve(s ? JSON.parse(s) : {}));
  });
};
const strip = ({ candles, ...rest }) => ({ ...rest, candleCount: candles.length, lastCandle: candles.at(-1)?.t ?? null });

export async function handleApi(req, res, url) {
  if (url.pathname === '/api/status') {
    return json(res, 200, { liveAvailable: hasKey(), defaults: DEFAULTS,
      note: hasKey() ? 'CoinGecko key present (server-side).' : 'No COINGECKO_API_KEY — synthetic sample only.' });
  }
  if (url.pathname === '/api/pools') {
    const p = paramsFrom(Object.fromEntries(url.searchParams));
    if (url.searchParams.get('mode') === 'live') {
      const { pools, source } = await livePools(p);
      return json(res, 200, { mode: 'live', source, attribution: 'Data by CoinGecko',
        capturedAt: new Date().toISOString(), pools: screenPools(pools, p).map(strip) });
    }
    return json(res, 200, { mode: 'sample', source: 'synthetic sample (seeded, not market data)',
      capturedAt: new Date(SAMPLE_FORMATION).toISOString(),
      pools: screenPools(sampleUniverse(), p).map(strip) });
  }
  if (url.pathname === '/api/backtest' && req.method === 'POST') {
    const b = await bodyOf(req);
    const p = paramsFrom(b.params || {});
    if (b.mode === 'live') {
      // A live backtest runs on a snapshot the user captured earlier.
      // We fetch each pool's full CoinGecko history — including pools that
      // have since died — and refuse to pretend a snapshot taken today can
      // honestly backtest last month.
      const snapshot = (b.snapshot || []).slice(0, 40);
      if (!snapshot.length) return json(res, 400, { error: 'Capture a live snapshot first.' });
      const formationT = Date.parse(b.capturedAt);
      if (!Number.isFinite(formationT)) return json(res, 400, { error: 'Snapshot has no capturedAt.' });
      const universe = [];
      for (const pool of snapshot) {
        try { universe.push({ ...pool, candles: await poolCandles(pool.address) }); }
        catch { universe.push({ ...pool, candles: [] }); } // unreachable pool stays in, marked dead
      }
      const result = runBacktest(universe, formationT, p);
      return json(res, 200, { mode: 'live', attribution: 'Data by CoinGecko',
        warning: Date.now() < formationT + p.holdDays * 86_400_000
          ? 'Holding period has not finished yet — this is a partial, in-progress result.' : null,
        ...result });
    }
    return json(res, 200, { mode: 'sample',
      warning: 'Synthetic sample data — demonstrates the engine, proves nothing about markets.',
      ...runBacktest(sampleUniverse(), SAMPLE_FORMATION, p) });
  }
  if (url.pathname.startsWith('/api/verify/')) {
    // Read-only Solana check: does this pool account exist on mainnet, who owns it?
    const address = decodeURIComponent(url.pathname.slice('/api/verify/'.length));
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return json(res, 400, { error: 'Not a Solana address.' });
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [address, { encoding: 'base64' }] }) });
    const j = await r.json();
    const v = j.result?.value;
    return json(res, 200, { address, exists: Boolean(v), owner: v?.owner ?? null,
      lamports: v?.lamports ?? null, slot: j.result?.context?.slot ?? null,
      explorer: `https://explorer.solana.com/address/${address}` });
  }
  return json(res, 404, { error: 'not found' });
}

/** Shared entry point for the Vercel serverless functions in api/ — same code
 *  path as the local server, so the deployed demo cannot drift from `node server.mjs`. */
export async function apiHandler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  try { return await handleApi(req, res, url); }
  catch (e) { return json(res, e.status || 500, { error: e.message }); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    const rel = normalize(url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
    if (rel.startsWith('..')) { res.writeHead(403); return res.end(); }
    const file = await readFile(join(ROOT, 'public', rel));
    res.writeHead(200, { 'content-type': TYPES[extname(rel)] || 'application/octet-stream' });
    res.end(file);
  } catch (e) {
    if (url.pathname.startsWith('/api/')) return json(res, e.status || 500, { error: e.message });
    res.writeHead(404); res.end('not found');
  }
}).listen(PORT, () => console.log(`Graveyard Index → http://localhost:${PORT}  (live key: ${hasKey() ? 'yes' : 'no, sample mode'})`));
