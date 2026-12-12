# Graveyard Index

**A Solana long-tail screener and DEX strategy backtester that keeps the dead pools in.**

Built during the Superteam × CoinGecko "Long Tail" hackathon (Trading & Financial
Markets track), starting 12 December 2026. It is a new project, not a reskin of an
existing one.

**Demo:** https://graveyard-index.vercel.app — deployed on Vercel 12 December 2026
(static `public/` + serverless `api/` functions sharing the exact handler in
`server.mjs`). **Live mode is on and verified** (12 December 2026): the host key is
set server-side, `/api/status` reports live available, and the public demo loaded 60
real Solana pools via CoinGecko with 10 positions and CoinGecko attribution visible.
The holding period has not finished, so live gross returns are honestly 0 until exit.
The clearly-labelled synthetic sample remains available for running without a key.

Most long-tail backtests are fiction for one boring reason: the universe is built
from pools that still exist today. Everything that rugged, drained, or simply
stopped trading has already been deleted, so the strategy only ever "bought"
survivors. Graveyard Index does the opposite:

- the universe is a **point-in-time snapshot** — what was alive at formation;
- a pool whose candles stop is **dead**, stays in the denominator, and is marked
  at an explicit recovery assumption (default 0%), never forward-filled;
- **fees and slippage sit next to every result**, including constant-product
  price impact, because a $1,000 ticket in a $12,000 pool is not a $1,000 ticket;
- every run also computes the **survivors-only twin** — the same trades with the
  graveyard deleted — so the size of the survivorship lie is a number on screen,
  in percentage points, not a footnote.

No profits are claimed. The point is that the numbers are right and the risk is visible.

The UI has two views of the same computed run: a default **Simplified view** for
beginners (plain-language KPI cards, one green/red/grey tile per pick, and a
"what this means" explainer) and a **Detailed view** with the full dashboard,
chart, positions table, and screener. Screen and backtest controls live in a
**Filters & rules** panel (hover to peek on desktop, click/tap to keep it open).
Both views keep the same honesty labels: synthetic sample data is marked as not
market data, and an unfinished live hold is marked as not a final strategy result.

## Screenshots

Synthetic sample mode (labelled in-app as not market data); live mode shows real
CoinGecko pool names with the same layout.

![Simplified view](https://graveyard-index.vercel.app/screenshots/simplified.png)
![Detailed view](https://graveyard-index.vercel.app/screenshots/detailed.png)
![Mobile view](https://graveyard-index.vercel.app/screenshots/mobile.png)

## Run it (30 seconds, no key, no dependencies)

Requires Node ≥ 20. There is nothing to install.

```bash
node server.mjs          # http://localhost:4173  — synthetic sample mode
npm test                 # 8 unit tests for the backtest engine
```

### Live mode

```bash
cp .env.example .env     # fill in your own key; never commit it
COINGECKO_API_KEY=... COINGECKO_PLAN=pro node server.mjs
```

The key is read server-side only and is never sent to the browser.
`COINGECKO_PLAN=demo` switches to the demo host/header.

## How CoinGecko API is used

CoinGecko data is the product, not decoration. Data by CoinGecko.

| Endpoint | What it drives |
| --- | --- |
| `GET /onchain/pools/megafilter` (`networks=solana`, reserve / 24h volume / pool-age filters, Analyst+) | The live long-tail screener and the point-in-time snapshot universe |
| `GET /onchain/networks/solana/pools` | Screener fallback when the key has no megafilter access |
| `GET /onchain/networks/solana/pools/{address}/ohlcv/day` | Pool history for the backtest. Crucially, CoinGecko keeps history for pools that have since died — candles simply stop, and that silence is the death signal |

Attribution ("Data by CoinGecko") is shown in the UI whenever live data is on screen.

## How Solana is used

- The universe is Solana DEX pools only (Raydium, Orca, Meteora, Pump.fun, …),
  screened on reserve, volume, and pool age.
- **Read-only mainnet verification:** any live pool can be checked against a Solana
  RPC (`getAccountInfo`) to confirm the pool account still exists, who owns it, and
  at which slot — with a Solana Explorer link. A pool CoinGecko remembers but the
  chain has forgotten is exactly the kind of corpse this tool is about.
- Paper trading only: no wallet connection, no signing, no funds, ever.

## Methodology

1. **Snapshot.** Capture the screener universe at formation time `T0` (saved with its
   timestamp). This is the only honest way to know what was alive then.
2. **Screen (formation-time fields only).** Reserve between a floor and a long-tail
   ceiling, minimum 24h volume, minimum pool age.
3. **Select (no lookahead).** Top N by trailing momentum ending at `T0`, equal weight.
   `closeAt()` refuses to read a candle after the time it is asked about, and a unit
   test proves a pool that only moons after formation cannot be selected.
4. **Hold and mark daily.** Once candles stop for `deadAfterDays` (default 3), the
   position collapses to the recovery assumption instead of freezing at its last print.
5. **Costs, both sides.** DEX fee (bps) + base slippage (bps) + constant-product price
   impact `x / (reserve/2 + x)` for the actual ticket size. Exit uses end-of-period
   reserve when known. A dead pool has no exit, and the table says "no exit".
6. **Report both numbers.** Honest return, survivors-only return, the gap in
   percentage points, deaths, max drawdown, median position, hit rate, average
   round-trip cost, full return distribution, and every assumption in the open.

## Honest limitations

- **A snapshot taken today cannot honestly backtest last month**, and the app says so
  instead of pretending: live runs whose holding period has not finished are labelled
  partial/in-progress. The intended workflow is capture now, judge later. A historical
  cohort mode (pools created in a past window via megafilter age filters) is the first
  thing to validate next — it is not shipped untested.
- Sample mode is **synthetic** (seeded generator in `src/sample.mjs`), labelled on
  every surface. It proves the engine works and nothing about markets.
- Daily candles, one formation date per run, equal weights, no rebalancing, no MEV /
  priority-fee / failed-transaction modelling, recovery is a single configurable
  assumption. Price impact assumes a constant-product pool; concentrated-liquidity
  pools will differ.
- The Solana RPC verify call timed out from the development host (15 s, 12 Dec 2026),
  so that one read-only check is still unverified live. The code path is a plain
  `getAccountInfo` POST and the Explorer link works regardless.

## Live validation (12 December 2026)

Run against the real hackathon Analyst key through a vault-backed connector helper
(the key was never read, printed, or written to a file; the Node app itself reads
`COINGECKO_API_KEY` from its host environment at deploy time). Data by CoinGecko.

- `GET /ping` → 200. Megafilter with the app's exact default filters → 200, 60 Solana
  pools over 3 pages, all 60 passing the screener gates, reserves $38k–$1.93M.
  Response shape matched `normalizePool` with no changes needed.
- Daily OHLCV for the first 40 pools → 40/40, 4–120 candles each, shape as documented.
  A separate zero-volume pool returned 404 on OHLCV, which the engine keeps as an
  empty history rather than dropping.
- Dated snapshot captured 2026-12-12T06:41Z (the raw API dump is not committed
  to this repo). 39 of 40 pools were eligible; the top-10 momentum selection is
  **partial/in-progress** because the 30-day hold ends 2027-01-11. Marked as of
  capture, gross return is 0% by construction and the honest number is −3.01%,
  which is purely the modelled round-trip cost (average 3.04%). That is a cost
  measurement, not a strategy result, and it is labelled that way in the file.
- This run found a real bug: an in-progress hold was marked at its future exit date,
  which made every pool look dead. Fixed by clamping to now, with a regression test.

## Architecture

```
server.mjs          zero-dependency Node HTTP server + JSON API
src/backtest.mjs    pure engine: screen, select, costs, death, metrics
src/coingecko.mjs   server-side CoinGecko client (key never leaves the server)
src/sample.mjs      seeded synthetic universe, labelled synthetic
public/             dashboard (no build step, no CDN)
api/                Vercel serverless functions delegating to server.mjs
vercel.json         framework: null (Other), outputDirectory: public
test/               node --test unit tests
```

Not financial advice.
