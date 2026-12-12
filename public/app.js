const $ = (id) => document.getElementById(id);
const FIELDS = ['minReserveUsd','maxReserveUsd','minVolume24hUsd','minAgeHours','topN','lookbackDays',
  'holdDays','notionalUsd','feeBpsPerSide','baseSlippageBps','deadRecoveryPct'];
const pct = (r) => r === null || r === undefined ? '—' : `${r >= 0 ? '+' : ''}${(r * 100).toFixed(1)}%`;
const usd = (n) => n === null || n === undefined ? '—' : '$' + Math.round(n).toLocaleString('en-US');
const cls = (r) => r >= 0 ? 'pos' : 'neg';
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const params = () => Object.fromEntries(FIELDS.map(f => [f, Number($(f).value)]));
let lastPools = [], lastCapturedAt = null;

function banner(mode, text) {
  $('banner').className = 'banner' + (mode === 'live' ? ' live' : '');
  $('banner').textContent = text;
}

function drawChart(honest, biased) {
  const c = $('chart'), x = c.getContext('2d');
  x.clearRect(0, 0, c.width, c.height);
  const all = [...honest, ...biased].map(p => p.value).concat(1);
  const lo = Math.min(...all) * 0.95, hi = Math.max(...all) * 1.05, pad = 34;
  const X = (i, n) => pad + i * (c.width - pad * 2) / Math.max(1, n - 1);
  const Y = (v) => c.height - pad - (v - lo) / (hi - lo || 1) * (c.height - pad * 2);
  x.strokeStyle = '#232d3d'; x.setLineDash([4, 4]);
  x.beginPath(); x.moveTo(pad, Y(1)); x.lineTo(c.width - pad, Y(1)); x.stroke();
  x.fillStyle = '#8fa1b8'; x.font = '12px system-ui'; x.fillText('1.00×', 2, Y(1) + 4);
  const line = (pts, color, dash) => {
    if (!pts.length) return;
    x.strokeStyle = color; x.lineWidth = 2.4; x.setLineDash(dash); x.beginPath();
    pts.forEach((p, i) => i ? x.lineTo(X(i, pts.length), Y(p.value)) : x.moveTo(X(i, pts.length), Y(p.value)));
    x.stroke(); x.setLineDash([]);
  };
  line(biased, '#ff6b6b', [7, 5]); line(honest, '#9d8cff', []);
  if (honest.length) {
    x.fillStyle = '#8fa1b8';
    x.fillText(honest[0].date, pad, c.height - 8);
    x.fillText(honest.at(-1).date, c.width - pad - 72, c.height - 8);
  }
}

async function verify(address, el) {
  el.textContent = 'checking…';
  const j = await (await fetch('/api/verify/' + encodeURIComponent(address))).json();
  el.innerHTML = j.error ? j.error
    : `${j.exists ? 'on-chain ✓' : 'account gone'} · <a href="${j.explorer}" target="_blank" rel="noopener">explorer</a>`;
}

// Filters & rules start hidden in Simplified (clean first read) and pinned
// open in Detailed on larger screens (judges/auditors want the knobs); on
// small screens Detailed also starts closed so the tall panel does not push
// the results far down. On hover-capable
// pointers, hovering the burger peeks at the panel: it stays while the
// pointer is over the button or the panel, or while focus is inside it,
// and closes after a short grace delay otherwise. Clicking the burger pins
// it open (click again to close), which is also the whole interaction for
// touch and keyboard. Each view remembers its own pinned choice.
const smallMQ = matchMedia('(max-width: 860px)');
const panelPinned = { simplified: false, detailed: !smallMQ.matches };
const hoverMQ = matchMedia('(hover: hover) and (pointer: fine)');
const pointerOver = new Set();
let currentView = 'simplified';
let hoverOpen = false, hoverSuppressed = false, focusInPanel = false, closeTimer = null;

const panelIsOpen = () => panelPinned[currentView] || hoverOpen || focusInPanel;

function renderPanel() {
  const open = panelIsOpen();
  $('filtersPanel').hidden = !open;
  $('layout').classList.toggle('panel-closed', !open);
  $('panelToggle').setAttribute('aria-expanded', String(open));
  $('panelToggle').setAttribute('aria-label', `${open ? 'Hide' : 'Show'} filters and rules`);
  $('panelToggle').title = hoverMQ.matches
    ? (panelPinned[currentView] ? 'Click to close' : 'Hover to peek, click to keep open')
    : '';
}

function cancelPanelClose() { clearTimeout(closeTimer); closeTimer = null; }

function schedulePanelClose() {
  cancelPanelClose();
  if (panelPinned[currentView] || pointerOver.size || focusInPanel) return;
  // Grace delay covers the gap between the button and the panel below it.
  closeTimer = setTimeout(() => { hoverOpen = false; renderPanel(); }, 400);
}

for (const [id, name] of [['panelToggle', 'button'], ['filtersPanel', 'panel']]) {
  $(id).addEventListener('pointerenter', (e) => {
    if (!hoverMQ.matches || e.pointerType === 'touch') return;
    pointerOver.add(name);
    cancelPanelClose();
    if (!hoverSuppressed) { hoverOpen = true; renderPanel(); }
  });
  $(id).addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'touch') return;
    pointerOver.delete(name);
    if (!pointerOver.size) hoverSuppressed = false;
    schedulePanelClose();
  });
}
$('filtersPanel').addEventListener('focusin', () => { focusInPanel = true; cancelPanelClose(); });
$('filtersPanel').addEventListener('focusout', (e) => {
  if ($('filtersPanel').contains(e.relatedTarget)) return;
  focusInPanel = false;
  schedulePanelClose();
});
hoverMQ.addEventListener('change', () => {
  if (hoverMQ.matches) return;
  hoverOpen = false; hoverSuppressed = false; pointerOver.clear(); renderPanel();
});

function setView(view) {
  const simple = view !== 'detailed';
  currentView = simple ? 'simplified' : 'detailed';
  cancelPanelClose();
  hoverOpen = false; hoverSuppressed = false; pointerOver.clear();
  focusInPanel = $('filtersPanel').contains(document.activeElement);
  $('simplifiedView').hidden = !simple;
  $('detailedView').hidden = simple;
  $('viewSimple').setAttribute('aria-pressed', String(simple));
  $('viewDetailed').setAttribute('aria-pressed', String(!simple));
  renderPanel();
}

function renderSimplified(r, mode) {
  const h = r.honest, b = r.biased;
  const notes = [];
  if (mode !== 'live') {
    notes.push('Practice data only: these pools and prices are synthetic, not market data, so this shows how the test works — not how a real strategy performed.');
  }
  if (r.partial) {
    notes.push(`Still in progress: the planned hold ends ${r.plannedExit}, so this is not a final strategy result.`);
    if (h.grossReturn === 0) {
      notes.push('Prices have not moved in this snapshot yet (0% before costs), so a negative net number here is modelled trading costs only.');
    }
  }
  $('simpleNote').innerHTML = notes.length
    ? `<p class="simple-note"><b>Read this first:</b> ${notes.map(esc).join(' ')}</p>` : '';

  $('simpleKpis').innerHTML = [
    [r.universeSize, 'Pools checked', `${r.eligibleSize} passed the basic filters`],
    [`${h.dead} of ${h.positions}`, 'Picks stopped trading', 'They stay in the score'],
    [`<span class="${cls(h.totalReturn)}">${pct(h.totalReturn)}</span>`, 'Honest result', 'After costs, dead pools included'],
    [`<span class="${cls(b.totalReturn)}">${pct(b.totalReturn)}</span>`, 'If dead pools were deleted', 'The flattering survivors-only version'],
    [`${h.avgRoundTripCostPct?.toFixed(2) ?? '—'}%`, 'Average trading cost', 'Modelled fees + slippage'],
  ].map(([value, label, gloss]) =>
    `<div class="simple-kpi"><small>${esc(label)}</small><b>${value}</b><small>${esc(gloss)}</small></div>`).join('');

  const gap = r.survivorshipGapPctPoints;
  $('simpleExplainer').innerHTML = `<b>What this means:</b> The test paper-bought ${h.positions} pools, and ${h.dead} stopped trading during the period shown. Counting them gives ${esc(pct(h.totalReturn))}; deleting them would show ${esc(pct(b.totalReturn))}${gap === null ? '' : `, a ${gap.toFixed(1)} percentage-point difference`}. That gap is why a backtest can look good simply by forgetting its losers.`;

  $('simpleTiles').innerHTML = r.positions.length ? r.positions.map((x) => {
    const tone = x.dead || x.netReturn < -0.001 ? 'bad' : x.netReturn > 0.001 ? 'good' : 'flat';
    const costs = x.dead
      ? `${x.buyCostPct.toFixed(2)}% to buy · no exit`
      : `${(x.buyCostPct + x.sellCostPct).toFixed(2)}% total`;
    return `<article class="tile ${tone}">
      <div class="pool">${esc(x.name)}</div>
      <div class="where">${esc(x.dex)}</div>
      <div class="big">${esc(pct(x.netReturn))}</div>
      <div class="status">${x.dead ? 'Stopped trading — counted, not deleted' : 'Still trading at the end shown'}</div>
      <dl>
        <div><dt>Before costs</dt><dd>${esc(pct(x.grossReturn))}</dd></div>
        <div><dt>Trading costs</dt><dd>${esc(costs)}</dd></div>
        <div><dt>Paper money in</dt><dd>${esc(usd(x.tradeUsd))}</dd></div>
        ${x.dead && x.lastCandle ? `<div><dt>Last trade data</dt><dd>${esc(x.lastCandle)}</dd></div>` : ''}
      </dl>
    </article>`;
  }).join('') : '<p class="mut">No pools passed the filters, so there is nothing to score.</p>';
}

async function run() {
  const mode = $('mode').value, p = params();
  banner(mode, 'Loading…');
  try {
    const q = new URLSearchParams({ mode, ...p });
    const uni = await (await fetch('/api/pools?' + q)).json();
    if (uni.error) throw new Error(uni.error);
    lastPools = uni.pools; lastCapturedAt = uni.capturedAt;
    const saved = JSON.parse(localStorage.getItem('graveyard-snapshot') || 'null');
    const body = mode === 'live'
      ? { mode, params: p, snapshot: saved?.pools || uni.pools, capturedAt: saved?.capturedAt || uni.capturedAt }
      : { mode, params: p };
    const r = await (await fetch('/api/backtest', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
    if (r.error) throw new Error(r.error);
    banner(mode, mode === 'live'
      ? `Live Solana pools · Data by CoinGecko · snapshot ${body.capturedAt}${r.warning ? ' · ' + r.warning : ''}`
      : 'SYNTHETIC SAMPLE — seeded fake pools, not market data. Add a CoinGecko key for live mode. ' + (r.warning || ''));
    $('foot').textContent = (mode === 'live' ? 'Data by CoinGecko. ' : 'Live data by CoinGecko. ')
      + 'Paper trading only. No wallet, no signing, no funds. Not financial advice.';

    const h = r.honest, b = r.biased;
    renderSimplified(r, mode);
    $('kpis').innerHTML = [
      ['Honest return (dead kept in)', `<b class="${cls(h.totalReturn)}">${pct(h.totalReturn)}</b>`],
      ['Survivors-only return', `<b class="${cls(b.totalReturn)}">${pct(b.totalReturn)}</b>`],
      ['Survivorship lie', `<b class="neg">${r.survivorshipGapPctPoints?.toFixed(1) ?? '—'} pp</b>`],
      ['Died during hold', `<b>${h.dead} / ${h.positions}</b>`],
      ['Max drawdown', `<b class="neg">${pct(h.maxDrawdown)}</b>`],
      ['Median position', `<b class="${cls(h.medianReturn)}">${pct(h.medianReturn)}</b>`],
      ['Hit rate', `<b>${h.hitRate === null ? '—' : (h.hitRate * 100).toFixed(0) + '%'}</b>`],
      ['Avg round-trip cost', `<b>${h.avgRoundTripCostPct?.toFixed(2) ?? '—'}%</b>`],
    ].map(([k, v]) => `<div class="kpi">${v}<small>${k}</small></div>`).join('');
    drawChart(r.curve, r.survivorCurve);
    const a = r.assumptions;
    $('assump').innerHTML = `<b>Assumptions, in the open:</b> formation ${r.formation} → exit ${r.exit} ·
      universe ${r.universeSize} pools (${r.universeDeadByExit} dead by exit, all kept) · ${r.eligibleSize} passed the screen ·
      top ${a.topN} by ${a.lookbackDays}d momentum, equal weight, ${usd(a.notionalUsd)} paper ·
      fee ${a.feeBpsPerSide} bps/side · slippage ${a.baseSlippageBps} bps + constant-product price impact
      x/(reserve/2+x) per side · no candle for ${a.deadAfterDays}d = dead, recovery ${a.deadRecoveryPct}% ·
      selection uses formation-time data only.`;
    const max = Math.max(1, ...h.distribution.map(d => d.count));
    $('dist').innerHTML = h.distribution.map(d =>
      `<div class="bar"><span>${d.label}</span><i style="width:${d.count / max * 100}%;${d.label.startsWith('0%')||d.label.startsWith('>') ? '' : 'background:var(--bad)'}"></i>${d.count}</div>`).join('');
    $('pos').innerHTML = `<tr><th>Pool</th><th>Status</th><th>Reserve</th><th>Momentum</th><th>Gross</th>
      <th>Buy cost</th><th>Sell cost</th><th>Net</th><th>Solana</th></tr>` + r.positions.map((x, i) => `<tr>
      <td>${x.name}<br><small class="mut">${x.dex} · ${String(x.address).slice(0, 10)}…</small></td>
      <td class="${x.dead ? 'dead' : 'alive'}">${x.dead ? 'DEAD ' + (x.lastCandle || '') : 'alive'}</td>
      <td>${usd(x.reserveUsd)}</td><td>${pct(x.momentum)}</td><td>${pct(x.grossReturn)}</td>
      <td>${x.buyCostPct.toFixed(2)}%</td><td>${x.dead ? 'no exit' : x.sellCostPct.toFixed(2) + '%'}</td>
      <td class="${cls(x.netReturn)}"><b>${pct(x.netReturn)}</b></td>
      <td>${mode === 'live' ? `<a href="#" data-verify="${x.address}">verify</a>` : '<span class="mut">sample</span>'}</td></tr>`).join('');
    $('uniInfo').textContent = `— ${uni.pools.length} pools, ${uni.pools.filter(x => x.passes).length} pass · ${uni.source}`;
    $('pools').innerHTML = `<tr><th>Pool</th><th>DEX</th><th>Reserve</th><th>24h vol</th><th>Age</th><th>Screen</th></tr>`
      + uni.pools.map(x => `<tr><td>${x.name}</td><td>${x.dex}</td><td>${usd(x.reserveUsd)}</td>
        <td>${usd(x.volume24hUsd)}</td><td>${Math.round(x.ageHours)}h</td>
        <td class="${x.passes ? 'alive' : 'mut'}">${x.passes ? 'pass' : 'cut'}</td></tr>`).join('');
    document.querySelectorAll('[data-verify]').forEach(el =>
      el.onclick = (e) => { e.preventDefault(); verify(el.dataset.verify, el.parentElement); });
  } catch (e) { banner('sample', 'Error: ' + e.message); }
}

$('run').onclick = run;
$('runTop').onclick = run;
$('panelToggle').onclick = () => {
  cancelPanelClose();
  if (panelPinned[currentView]) {
    panelPinned[currentView] = false;
    hoverOpen = false;
    // The pointer is still on the button; don't let hover reopen it until
    // the pointer has left both the button and the panel.
    hoverSuppressed = pointerOver.size > 0;
  } else {
    panelPinned[currentView] = true;
    hoverSuppressed = false;
  }
  renderPanel();
};
$('viewSimple').onclick = () => setView('simplified');
$('viewDetailed').onclick = () => setView('detailed');
setView(new URLSearchParams(location.search).get('view') === 'detailed' ? 'detailed' : 'simplified');
$('snap').onclick = async () => {
  // Point-in-time universe: capture today's screener, backtest it later.
  // This is the only honest way to know what was alive at formation.
  const q = new URLSearchParams({ mode: 'live', ...params() });
  const j = await (await fetch('/api/pools?' + q)).json();
  if (j.error) { $('snapInfo').textContent = j.error; return; }
  localStorage.setItem('graveyard-snapshot', JSON.stringify({ pools: j.pools, capturedAt: j.capturedAt }));
  $('snapInfo').textContent = `Snapshot saved: ${j.pools.length} pools at ${j.capturedAt}. Come back after the hold period — the dead ones will still be here.`;
};
const saved = JSON.parse(localStorage.getItem('graveyard-snapshot') || 'null');
if (saved) $('snapInfo').textContent = `Saved snapshot: ${saved.pools.length} pools, ${saved.capturedAt}`;
run();
