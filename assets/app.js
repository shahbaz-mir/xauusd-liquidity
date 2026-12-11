/* XAU Liquidity: pages, chart and rendering. */
(function () {
'use strict';
const { MAPS, MAP, SESS } = LQ, $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const money = x => x == null || !isFinite(x) ? '—' : x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pc = x => isFinite(x) ? Math.round(x * 100) + '%' : '—';
const num = x => Math.round(x).toLocaleString('en-US'), sg = x => (x > 0 ? '+' : x < 0 ? '−' : '') + num(Math.abs(x));
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const famColor = f => css('--f-' + f);
const mapColor = id => famColor(MAP[id].fam);
const sw = id => `<span class="sw" style="background:var(--f-${MAP[id].fam})"></span>`;
const tag = (id, text) => `<span class="tag">${sw(id)}${esc(text)}</span>`;
const stTag = s => `<span class="st ${s}">${s === 'live' ? 'Untaken' : s === 'swept' ? 'Swept' : 'Taken'}</span>`;
const fLoc = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });
const tzName = (Intl.DateTimeFormat().resolvedOptions().timeZone || 'local').replace(/_/g, ' ');
let R = null, Z = null, page = null, lastPx = null;

/* ---------- chart with clean, non-overlapping labels ---------- */
const nyTime = t => { const p = LQ.ny(t); return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) / 1000; };
class LChart {
  constructor(box, opt) {
    this.box = box; this.opt = Object.assign({ tf: '15m', maps: new Set(MAPS.map(m => m.id)), taken: false, zones: null }, opt);
    box.innerHTML = '<div class="lc"></div><div class="ov"></div>';
    this.el = box.firstChild; this.ov = box.lastChild; this.lines = []; this.items = [];
    this.chart = LightweightCharts.createChart(this.el, { autoSize: true, layout: { background: { color: 'transparent' }, textColor: css('--ink2'), fontFamily: 'Inter, system-ui, sans-serif', fontSize: 11 },
      grid: { vertLines: { color: css('--grid') }, horzLines: { color: css('--grid') } }, rightPriceScale: { borderColor: css('--line'), scaleMargins: { top: .08, bottom: .08 } },
      timeScale: { borderColor: css('--line'), timeVisible: true, secondsVisible: false, rightOffset: 48 }, crosshair: { mode: 0 }, handleScale: { axisPressedMouseMove: true } });
    this.cs = this.chart.addCandlestickSeries({ upColor: css('--up'), downColor: css('--dn'), borderVisible: false, wickUpColor: css('--up'), wickDownColor: css('--dn'), priceLineColor: css('--ink3') });
    this.setTf(this.opt.tf);
    const loop = () => { if (!this.box.isConnected) return; this.layout(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
  setTf(tf) {
    if (tf === '1m' && !(LQ.S.m1 && LQ.S.m1.bars.length)) tf = '5m';
    this.opt.tf = tf; const S = LQ.S[{ '1m': 'm1', '5m': 'm5', '15m': 'm15', '1h': 'h1' }[tf]], n = { '1m': 1000, '5m': 576, '15m': 672, '1h': 720 }[tf];
    this.cs.setData(S.bars.slice(-n).map(b => ({ time: nyTime(b.t), open: b.o, high: b.h, low: b.l, close: b.c })));
    this.lastT = S.bars.at(-1).t; this.ver = LQ.offVer(); this.sig = '';
  }
  live() { // move the forming candle; redraw history if the spot calibration changed
    if (this.ver !== LQ.offVer()) return this.setTf(this.opt.tf);
    const S = LQ.S[{ '1m': 'm1', '5m': 'm5', '15m': 'm15', '1h': 'h1' }[this.opt.tf]], B = S.bars;
    for (const b of B.slice(-2)) { if (b.t < this.lastT) continue; try { this.cs.update({ time: nyTime(b.t), open: b.o, high: b.h, low: b.l, close: b.c }); this.lastT = b.t; } catch (e) { return this.setTf(this.opt.tf); } }
  }
  destroy() { try { this.chart.remove(); } catch (e) { } }
  levels(R) {
    this.lines.forEach(l => this.cs.removePriceLine(l)); this.lines = [];
    const o = this.opt, lim = 3.2 * R.a, items = [];
    if (o.zones) { // confluence mode
      o.zones.forEach(z => { if (Math.abs(z.p - R.c) > lim) return; items.push({ p: z.p, lo: z.lo === z.hi ? null : z.lo, hi: z.lo === z.hi ? null : z.hi, w: z.weight, col: css('--accent'), txt: [...new Set(z.items.slice().sort((a, b) => b.w - a.w).map(l => l.short))].slice(0, 3).join(' · '), sub: z.score > 1 ? `${z.score} maps` : '', fam: null, solid: z.score >= 3 }); });
    } else {
      R.levels.forEach(l => { if (!o.maps.has(l.map) || (!l.live && !o.taken) || Math.abs(l.p - R.c) > (l.map === 'ob' ? 2 * lim : lim)) return; items.push({ p: l.p, lo: l.lo, hi: l.hi, w: l.w, col: mapColor(l.map), txt: l.short, fam: MAP[l.map].fam, dim: !l.live, ob: l.map === 'ob', solid: l.w >= 1.5 }); });
    }
    { const tk = items.filter(it => it.dim).sort((x, y) => Math.abs(x.p - R.c) - Math.abs(y.p - R.c)); tk.slice(8).forEach(it => items.splice(items.indexOf(it), 1)); } // only the 8 nearest taken levels
    if (!o.zones || o.showCalls) { for (const v of LQ.verdictsNow(R).slice(0, 2)) { if (v.res) continue; items.push({ p: v.target, w: 3, col: v.call === 'rev' ? css('--f-structure') : css('--f-positioning'), txt: `${v.call === 'rev' ? 'Reversal' : 'Continuation'} target`, solid: false }); } }
    // OB+: liquidity sitting inside an untouched order block is merged into the block's label
    const OBs = R.levels.filter(l => l.map === 'ob' && l.live && l.lo != null), pad = .03 * R.a, inOB = p => OBs.find(b => p >= b.lo - pad && p <= b.hi + pad);
    if (o.zones) items.forEach(it => { if (it.lo == null ? inOB(it.p) : OBs.some(b => b.lo <= it.hi + pad && b.hi >= it.lo - pad)) { it.txt = 'OB+ · ' + it.txt; it.obp = true; } });
    else for (const ob of items.filter(it => it.ob)) {
      const inside = items.filter(it => it !== ob && !it.merged && !it.ob && it.p >= ob.lo - pad && it.p <= ob.hi + pad && it.txt && !/target$/.test(it.txt));
      if (!inside.length) continue; inside.forEach(it => it.merged = true); const names = [...new Set(inside.map(it => it.txt))];
      ob.txt = `OB+ · ${ob.txt} · ${names.slice(0, 3).join(' · ')}${names.length > 3 ? ` +${names.length - 3}` : ''}`; ob.obp = true; ob.w += inside.reduce((t, x) => t + x.w, 0); ob.solid = true;
    }
    // one label for levels within 0.06 ATR of each other
    items.sort((x, y) => x.p - y.p); const groups = [];
    for (const it of items.filter(x => !x.merged)) { const g = groups.at(-1); if (g && it.p - g.p0 <= .06 * R.a && !it.lo && !g.lo && !!it.dim === !!g.list[0].dim) { g.list.push(it); g.p = (g.p * (g.list.length - 1) + it.p) / g.list.length; } else groups.push({ p0: it.p, p: it.p, lo: it.lo, hi: it.hi, list: [it] }); }
    groups.forEach(g => { g.w = g.list.reduce((t, x) => t + x.w, 0); g.obp = g.list.some(x => x.obp); g.dim = g.list.every(x => x.dim); g.col = g.dim ? css('--ink3') : g.list.slice().sort((x, y) => y.w - x.w)[0].col; if (g.dim) g.w *= .3; });
    try { const tf = { '1m': 60e3, '5m': LQ.M5, '15m': LQ.M15, '1h': LQ.H }[this.opt.tf]; this.cs.setMarkers(LQ.verdictsNow(R).slice(0, 3).map(v => ({ time: nyTime(Math.floor(v.l.tt / tf) * tf), position: v.side > 0 ? 'aboveBar' : 'belowBar', color: v.call === 'rev' ? css('--f-structure') : css('--f-positioning'), shape: v.call === 'rev' ? (v.side > 0 ? 'arrowDown' : 'arrowUp') : (v.side > 0 ? 'arrowUp' : 'arrowDown'), text: `${v.call === 'rev' ? 'Rev' : 'Cont'}${v.fr ? ' ' + pc(v.fr.p) : ''}` })).sort((p, q) => p.time - q.time)); } catch (e) { console.error(e); }
    for (const it of items) this.lines.push(it.dim ? this.cs.createPriceLine({ price: it.p, color: css('--ink3') + '66', lineWidth: 1, lineStyle: 1, axisLabelVisible: false, title: '' }) : this.cs.createPriceLine({ price: it.p, color: it.col + (it.solid ? 'ff' : 'cc'), lineWidth: it.w >= 2 || it.solid ? 2 : 1, lineStyle: it.solid ? 0 : 2, axisLabelVisible: false, title: '' }));
    this.groups = groups; this.sig = '';
  }
  layout() {
    if (!this.groups) return;
    const h = this.el.clientHeight, ts = this.chart.timeScale(), pw = this.el.clientWidth - this.chart.priceScale('right').width(), th = h - ts.height();
    const y0 = this.cs.priceToCoordinate(this.groups[0] ? this.groups[0].p : 0), sig = [h, pw, y0, this.groups.length, this.cs.priceToCoordinate(R ? R.c : 0)].join();
    if (sig === this.sig) return; this.sig = sig;
    Object.assign(this.ov.style, { width: pw + 'px', height: th + 'px' });
    let html = '';
    const vis = this.groups.map(g => ({ g, y: this.cs.priceToCoordinate(g.p) })).filter(x => x.y != null && x.y > 6 && x.y < th - 6);
    // zones
    for (const { g } of vis) if (g.lo != null) { const a = this.cs.priceToCoordinate(g.hi), b = this.cs.priceToCoordinate(g.lo); if (a == null || b == null) continue; html += `<div class="zone" style="top:${Math.min(a, b)}px;height:${Math.max(2, Math.abs(b - a))}px;width:${pw}px;background:${g.col}${g.dim ? '10' : '26'};border-color:${g.col}${g.dim ? '33' : '88'}"></div>`; }
    // labels: place the strongest first, each as close to its own line as it fits; a label never moves far
    // from its line or crosses the current price, and labels that cannot fit near their line are left off
    const GAP = 19, MAXS = GAP * 1.6, yc = this.cs.priceToCoordinate(R.c), cap = Math.max(4, Math.floor((th - 10) / GAP));
    const cand = vis.filter(x => !x.g.dim).sort((a, b) => b.g.w - a.g.w).concat(vis.filter(x => x.g.dim).sort((a, b) => Math.abs(a.g.p - R.c) - Math.abs(b.g.p - R.c)).slice(0, 4));
    const L = [];
    for (const x of cand) {
      if (L.length >= cap) break;
      const side = yc == null || Math.abs(x.y - yc) < GAP / 2 ? 0 : Math.sign(x.y - yc);
      const ok = y => y >= 9 && y <= th - 9 && L.every(o => Math.abs(o.ly - y) >= GAP && (o.y - x.y) * (o.ly - y) >= 0) && (!side || (side < 0 ? y <= yc - GAP / 2 : y >= yc + GAP / 2));
      const tries = [x.y].concat(...L.map(o => [o.ly - GAP, o.ly + GAP]), [Math.max(9, Math.min(th - 9, x.y))]).filter(y => Math.abs(y - x.y) <= MAXS && ok(y)).sort((a, b) => Math.abs(a - x.y) - Math.abs(b - x.y));
      if (tries.length) { x.ly = tries[0]; L.push(x); }
    }
    for (const x of L) {
      const g = x.g, names = [...new Set(g.list.map(i => i.txt))], txt = g.obp && names.length === 1 ? names[0] : names.length > 3 ? names.slice(0, 3).join(' · ') + ` +${names.length - 3}` : names.join(' · ');
      const sub = g.list[0].sub ? `<span class="pp">${esc(g.list[0].sub)}</span>` : '';
      if (Math.abs(x.ly - x.y) > 2) html += `<div class="lead" style="top:${x.y}px;right:0;width:9px;background:${g.col}"></div><div class="lead" style="top:${Math.min(x.y, x.ly)}px;right:4px;width:1px;height:${Math.abs(x.ly - x.y)}px;background:${g.col}"></div>`;
      html += `<div class="lab${g.dim ? ' dim' : ' hot'}${g.obp ? ' obp' : ''}" style="top:${x.ly}px;right:8px${g.dim ? '' : `;border-left:3px solid ${g.col}`}"><span class="sw" style="background:${g.col}"></span>${esc(txt)}${sub}<span class="pp">${money(g.p)}</span></div>`;
    }
    this.ov.innerHTML = html;
  }
  fit() { this.chart.timeScale().scrollToRealTime(); }
}

/* ---------- shared bits ---------- */
// setup hints (repository secrets) are only for the site owner: open the site with ?setup to see them
const OWNER = /[?&]setup\b/.test(location.search);
// options and retail come from data/flows.json; when that feed has no data, show n/a instead of 0
function noData(id) { const f = LQ.flows(); return id === 'options' ? !(f && f.options && f.options.strikes) : id === 'retail' ? !(f && f.retail && f.retail.longPct != null) : false; }
function sidebar() {
  const cnt = id => !R ? '' : noData(id) ? '—' : R.levels.filter(l => l.map === id && l.live && l.datr <= (id === 'ob' ? 6 : 3)).length;
  const on = h => location.hash === h || (h === '#/' && (location.hash === '' || location.hash === '#')) ? ' class="on"' : '';
  const fams = [['structure', 'Structure'], ['imbalance', 'Imbalance'], ['volume', 'Volume & flow'], ['reference', 'Reference levels'], ['positioning', 'Positioning']];
  $('side').innerHTML = `<div class="grp"><h4>Dashboard</h4><a href="#/"${on('#/')}>Overview</a><a href="#/chart"${on('#/chart')}>Liquidity chart</a><a href="#/sweeps"${on('#/sweeps')}>After the sweep</a><a href="#/confluence"${on('#/confluence')}>Confluence zones<span class="cnt">${Z ? Z.filter(z => z.score >= 2).length : ''}</span></a></div>` +
    fams.map(([f, n]) => `<div class="grp"><h4>${n}</h4>${MAPS.filter(m => m.fam === f).map(m => `<a href="#/map/${m.id}"${on('#/map/' + m.id)}>${sw(m.id)}${esc(m.name)}<span class="cnt" title="untaken levels within 3 ATR of price">${cnt(m.id)}</span></a>`).join('')}${f === 'positioning' ? `<a href="#/positioning"${on('#/positioning')}><span class="sw" style="background:var(--ink3)"></span>COT, options & retail</a>` : ''}</div>`).join('') +
    `<div class="grp"><h4>Market</h4><a href="#/footprint"${on('#/footprint')}>Footprint chart</a><a href="#/hours"${on('#/hours')}>Liquidity by hour</a><a href="#/about"${on('#/about')}>How it works</a></div>`;
  document.querySelectorAll('#tabs a').forEach(a => { const h = a.getAttribute('href'); a.classList.toggle('on', location.hash === h || (h === '#/' && !location.hash.slice(2)) || (h === '#/maps' && location.hash.startsWith('#/map/')) || (h === '#/positioning' && location.hash === '#/cot')); });
}
function header() {
  if (!R) return; const dop = R.levels.find(l => l.kind === 'Daily open (6 PM)'), ch = dop ? R.c - dop.p : 0;
  $('px').textContent = money(R.c); $('px').title = LQ.src() === 'xau' ? 'XAU/USD spot index' : 'Estimated from PAXG, because the XAU/USD index feed is not reachable from this browser'; $('chg').textContent = dop ? `${ch >= 0 ? '+' : '−'}${money(Math.abs(ch))} (${(ch / dop.p * 100).toFixed(2)}%)` : ''; $('chg').className = 'chg num ' + (ch >= 0 ? 'up' : 'dn');
  const p = LQ.ny(Date.now()); $('sess').textContent = `${SESS[R.sess]} · ${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')} New York`;
  document.title = `${money(R.c)} · XAU Liquidity`;
}
const ptitle = (h, p, right = '') => `<div class="ptitle"><div><h1>${h}</h1>${p ? `<p>${p}</p>` : ''}</div>${right ? `<div style="margin-left:auto">${right}</div>` : ''}</div>`;
const seg = (id, opts, cur) => `<div class="seg" id="${id}">${opts.map(([v, t]) => `<button data-v="${v}"${v === cur ? ' class="on"' : ''}>${t}</button>`).join('')}</div>`;
function onSeg(id, f) { $(id).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; $(id).querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); f(b.dataset.v); }); }
function chipsFor(z, max = 5) { const seen = new Set(), out = []; z.items.slice().sort((a, b) => b.w - a.w).forEach(l => { const k = l.map + l.short; if (seen.has(k)) return; seen.add(k); out.push(tag(l.map, l.short)); }); return out.slice(0, max).join('') + (out.length > max ? `<span class="tag">+${out.length - max}</span>` : ''); }
function ladderHTML(n = 7) {
  const zs = Z.filter(z => z.datr <= 3), up = zs.filter(z => z.pos > 0).sort((a, b) => a.p - b.p).slice(0, n).reverse(), dn = zs.filter(z => z.pos < 0).sort((a, b) => b.p - a.p).slice(0, n);
  const OBs = R.levels.filter(l => l.map === 'ob' && l.live && l.lo != null), pad = .03 * R.a, obPlus = z => z.items.some(i => i.map !== 'ob') && OBs.some(b => z.lo <= b.hi + pad && z.hi >= b.lo - pad);
  const row = (z, cls) => `<div class="row ${cls}"><div class="p">${money(z.p)}</div><div class="tags">${obPlus(z) ? '<span class="tag" style="border-color:var(--f-structure);color:var(--f-structure);font-weight:800" title="liquidity inside an untouched order block">OB+</span>' : ''}${chipsFor(z)}</div><div class="d">${z.pos > 0 ? '+' : '−'}$${money(Math.abs(z.p - R.c))} · ${z.datr.toFixed(2)} ATR</div><div class="pr">${pc(z.ch1)}<div class="bar"><i style="width:${Math.round((z.ch1 || 0) * 100)}%"></i></div></div></div>`;
  return `<div class="ladder"><div class="head"><span>Price</span><span>Liquidity at this price</span><span>Distance</span><span>Hit in 1h</span></div>${up.map(z => row(z, 'above')).join('') || '<div class="empty">No untaken liquidity above within 3 ATR</div>'}<div class="now"><span class="num">${money(R.c)}</span><span>Current price</span><span style="font-weight:500;font-size:12px">1h ATR $${money(R.a)}</span></div>${dn.map(z => row(z, 'below')).join('') || '<div class="empty">No untaken liquidity below within 3 ATR</div>'}</div>`;
}
function draws() { // the likeliest strong pool on each side
  const pick = sd => Z.filter(z => z.pos === sd && (z.score >= 2 || z.weight >= 2)).sort((a, b) => (b.ch1 * Math.sqrt(b.weight)) - (a.ch1 * Math.sqrt(a.weight)))[0];
  return { up: pick(1), dn: pick(-1) };
}
function levelTable(list, opts = {}) {
  if (!list.length) return '<div class="empty">No levels right now.</div>';
  return `<table class="t"><thead><tr><th>Level</th>${opts.map ? '<th>Map</th>' : ''}<th class="r">Price</th><th>Status</th><th class="r">Distance</th><th class="r">Hit in 1h</th><th class="r">Hit in 4h</th></tr></thead><tbody>` +
    list.map(l => `<tr class="${l.live ? '' : 'dim'}"><td>${l.lo != null ? `${esc(l.kind)} <span class="faint">${money(l.lo)}–${money(l.hi)}</span>` : esc(l.kind)}</td>${opts.map ? `<td>${tag(l.map, MAP[l.map].short)}</td>` : ''}<td class="r num"><b>${money(l.p)}</b></td><td>${l.ref ? '<span class="faint">reference</span>' : stTag(l.status)}</td><td class="r num ${l.pos > 0 ? 'up' : 'dn'}">${l.pos > 0 ? '▲' : '▼'} $${money(l.dist)} <span class="faint">${l.datr.toFixed(2)} ATR</span></td><td class="r num">${l.live ? pc(l.ch1) : '—'}</td><td class="r num">${l.live ? pc(l.ch4) : '—'}</td></tr>`).join('') + '</tbody></table>';
}
function fmtAgo(t) { const m = Math.round((Date.now() - t) / 60e3); return m < 60 ? m + ' min ago' : m < 48 * 60 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago'; }

/* ---------- pages ---------- */
const P = {}; window.LQUI = { P, seg, onSeg, ptitle, money, $, basis: () => basis, R: () => R, page: () => page };
P.overview = {
  mount(m) {
    m.innerHTML = ptitle('Gold liquidity overview', 'Where the stops and resting orders sit around XAU/USD right now, from every liquidity map combined. Levels that several maps agree on are merged into one row.') +
      '<div class="kpis" id="kp"></div><div class="grid2"><div><div class="card"><div class="hd"><h3>Liquidity ladder</h3><span class="sub">untaken levels, nearest first</span></div><div class="bd flush" id="lad"></div></div></div><div><div class="card"><div class="hd"><h3>Draw on liquidity</h3><span class="sub">strongest pool each side</span></div><div class="bd" id="dol"></div></div><div class="card"><div class="hd"><h3>Live call after a sweep</h3><span class="sub">reversal or continuation</span><span class="right"><a href="#/sweeps">Accuracy →</a></span></div><div class="bd" id="aft"></div></div><div class="card"><div class="hd"><h3>Maps at a glance</h3><span class="right"><a href="#/maps">All maps →</a></span></div><div class="bd flush" id="mg"></div></div></div></div>' +
      `<div class="card"><div class="hd"><h3>Key liquidity on the chart</h3><span class="sub">session pools, equal highs/lows and 3+ map confluence</span><span class="right">${seg('otf', [['1m', '1m'], ['5m', '5m'], ['15m', '15m'], ['1h', '1h']], '15m')}<a href="#/chart" style="margin-left:6px">Full chart →</a></span></div><div class="chartbox sm" id="oc"></div></div>`;
    this.ch = new LChart($('oc'), { tf: '15m', maps: new Set(['pools', 'swings', 'gaps', 'options', 'retail']) });
    onSeg('otf', v => { this.ch.setTf(v); this.ch.levels(R); });
  },
  update() {
    const d = draws(), used = R.today && R.adr ? (R.today.h - R.today.l) / R.adr : NaN, rt = R.rt, cot = LQ.cot(), cl = cot && cot.at(-1);
    const nb = Z.filter(z => z.pos > 0).sort((a, b) => a.p - b.p)[0], ns = Z.filter(z => z.pos < 0).sort((a, b) => b.p - a.p)[0];
    $('kp').innerHTML = [
      ['XAU/USD', money(R.c), `1h ATR $${R.a.toFixed(1)} · ADR $${R.adr.toFixed(0)}`],
      ['Session', SESS[R.sess], `${fLoc.format(new Date())} your time`],
      ['Day range used', pc(used), `$${money(R.today ? R.today.h - R.today.l : NaN)} of $${money(R.adr)} ADR`, used],
      ['Nearest buy-side', nb ? money(nb.p) : '—', nb ? `+$${money(nb.p - R.c)} · ${pc(nb.ch1)} in 1h` : '', null, 'up'],
      ['Nearest sell-side', ns ? money(ns.p) : '—', ns ? `−$${money(R.c - ns.p)} · ${pc(ns.ch1)} in 1h` : '', null, 'dn'],
      rt ? ['Retail long', pc(rt.longPct / 100), `Myfxbook · ${pc(rt.shortPct / 100)} short`, rt.longPct / 100] : cl ? ['Funds net (COT)', sg(cl.net), `${pc(cl.pct)} percentile · week ${cl.d}`, cl.pct] : ['Positioning', '—', 'loading'],
    ].map(([l, v, s, m, c]) => `<div class="kpi"><div class="l">${l}</div><div class="v num ${c || ''}">${v}</div><div class="s">${s}</div>${m != null && isFinite(m) ? `<div class="meter"><i style="width:${Math.min(100, Math.round(m * 100))}%"></i></div>` : ''}</div>`).join('');
    $('lad').innerHTML = ladderHTML(7);
    const dl = (z, sd) => z ? `<div style="display:flex;align-items:center;gap:14px;padding:10px 0;border-bottom:1px solid var(--line2)"><div style="font-size:22px" class="${sd > 0 ? 'up' : 'dn'}">${sd > 0 ? '▲' : '▼'}</div><div style="flex:1;min-width:0"><div style="font-weight:700;font-size:16px" class="num">${money(z.p)} <span class="faint" style="font-size:12px;font-weight:500">${sd > 0 ? 'buy-side' : 'sell-side'} · ${z.score} map${z.score > 1 ? 's' : ''}</span></div><div style="margin-top:4px">${chipsFor(z, 6)}</div></div><div style="text-align:right"><div style="font-weight:700;font-size:18px" class="num">${pc(z.ch1)}</div><div class="faint" style="font-size:11.5px">next hour · ${pc(z.ch4)} in 4h</div></div></div>` : `<div class="empty">No strong pool ${sd > 0 ? 'above' : 'below'} within 3 ATR.</div>`;
    const more = d.up && d.dn ? (d.up.ch1 > d.dn.ch1 + .05 ? 'The pool above is more likely to be reached first.' : d.dn.ch1 > d.up.ch1 + .05 ? 'The pool below is more likely to be reached first.' : 'Both sides are about equally likely in the next hour.') : '';
    $('dol').innerHTML = dl(d.up, 1) + dl(d.dn, -1) + `<p class="note" style="margin:10px 0 0">${more} Chances come from how far price travelled in the next 1 and 4 hours on every ${SESS[R.sess]} hour of the past year, at this distance in ATR.</p>`;
    $('aft').innerHTML = verdictCardHTML(LQ.verdictsNow(R));
    $('mg').innerHTML = `<table class="t"><thead><tr><th>Map</th><th class="r">Nearest above</th><th class="r">Nearest below</th><th class="r" title="all untaken levels, at any distance">Untaken</th></tr></thead><tbody>${MAPS.map(m => { const L = R.levels.filter(l => l.map === m.id && l.live), a = L.filter(l => l.pos > 0).sort((x, y) => x.p - y.p)[0], b = L.filter(l => l.pos < 0).sort((x, y) => y.p - x.p)[0];
      return `<tr><td><a href="#/map/${m.id}" style="color:var(--ink);display:inline-flex;align-items:center;gap:8px">${sw(m.id)}${esc(m.name)}</a></td><td class="r num">${a ? `${money(a.p)} <span class="faint">${esc(a.short)}</span>` : '<span class="faint">—</span>'}</td><td class="r num">${b ? `${money(b.p)} <span class="faint">${esc(b.short)}</span>` : '<span class="faint">—</span>'}</td><td class="r num">${noData(m.id) ? '<span class="faint">n/a</span>' : L.length || '<span class="faint">0</span>'}</td></tr>`; }).join('')}</tbody></table>`;
    const top = [1, -1].flatMap(sd => Z.filter(z => z.pos === sd && z.datr <= 2.5 && (z.score >= 3 || z.items.some(l => (l.map === 'pools' && !l.ref) || l.eq))).sort((x, y) => y.weight - x.weight).slice(0, 5));
    this.ch.opt.zones = top.map(z => ({ ...z, lo: z.p, hi: z.p })); this.ch.levels(R);
    this.ch.live();
  },
};
P.chart = {
  mount(m) {
    let st = JSON.parse(localStorage.getItem('lq-maps') || 'null') || ['pools', 'swings', 'ob', 'fvg', 'gaps', 'vp']; if (!localStorage.getItem('lq-ob')) { if (!st.includes('ob')) st = st.concat('ob'); localStorage.setItem('lq-ob', '1'); }
    this.maps = new Set(st); this.taken = false;
    m.innerHTML = ptitle('Liquidity chart', 'Switch maps on and off. Labels never overlap: nearby levels share one label, and when space runs out only the strongest are named.') +
      `<div class="card"><div class="hd"><h3>XAU/USD</h3><span class="sub" id="csub"></span><span class="right">${seg('ctf', [['1m', '1m'], ['5m', '5m'], ['15m', '15m'], ['1h', '1h']], '15m')}<div class="seg"><button id="tk">Show taken</button></div><div class="seg"><button id="allm">All</button><button id="nonem">None</button></div></span></div>` +
      `<div class="chipsel" id="cm">${MAPS.map(x => `<label class="${this.maps.has(x.id) ? 'on' : ''}" data-id="${x.id}">${sw(x.id)}${esc(x.name)}</label>`).join('')}</div><div class="chartbox" id="cc"></div>` +
      `<div class="legend"><span><span class="sw" style="background:var(--f-structure)"></span>Structure</span><span><span class="sw" style="background:var(--f-imbalance)"></span>Imbalance</span><span><span class="sw" style="background:var(--f-volume)"></span>Volume & flow</span><span><span class="sw" style="background:var(--f-reference)"></span>Reference</span><span><span class="sw" style="background:var(--f-positioning)"></span>Positioning</span><span>Solid line = stronger level, dashed = minor, shaded = zone</span></div></div>` +
      '<div class="card"><div class="hd"><h3>Levels shown</h3><span class="sub">within 3 ATR of price</span></div><div class="bd flush" id="ct"></div></div>';
    this.ch = new LChart($('cc'), { tf: '15m', maps: this.maps, taken: this.taken });
    const save = () => { localStorage.setItem('lq-maps', JSON.stringify([...this.maps])); this.update(); };
    $('cm').addEventListener('click', e => { const l = e.target.closest('label'); if (!l) return; e.preventDefault(); const id = l.dataset.id; this.maps.has(id) ? this.maps.delete(id) : this.maps.add(id); l.classList.toggle('on', this.maps.has(id)); save(); });
    $('allm').onclick = () => { MAPS.forEach(x => this.maps.add(x.id)); $('cm').querySelectorAll('label').forEach(l => l.classList.add('on')); save(); };
    $('nonem').onclick = () => { this.maps.clear(); $('cm').querySelectorAll('label').forEach(l => l.classList.remove('on')); save(); };
    $('tk').onclick = () => { this.taken = !this.taken; $('tk').classList.toggle('on', this.taken); this.ch.opt.taken = this.taken; this.update(); };
    onSeg('ctf', v => { this.ch.setTf(v); this.ch.levels(R); });
  },
  update() {
    this.ch.opt.maps = this.maps; this.ch.levels(R); this.ch.live();
    const L = R.levels.filter(l => this.maps.has(l.map) && (l.live || this.taken) && l.datr <= 3).sort((a, b) => b.p - a.p);
    $('csub').textContent = `${L.filter(l => l.live).length} untaken levels from ${this.maps.size} map${this.maps.size === 1 ? '' : 's'} · times in New York`;
    $('ct').innerHTML = levelTable(L, { map: true });
  },
};
P.confluence = {
  mount(m) {
    this.band = .15;
    m.innerHTML = ptitle('Confluence zones', 'Every untaken level from all 14 maps, grouped where they sit close together. The more different maps agree on a price, the more orders are likely resting there.') +
      `<div class="card"><div class="hd"><h3>Zones on the chart</h3><span class="sub">2 or more maps agreeing</span><span class="right">${seg('zb', [['.1', 'Tight'], ['.15', 'Normal'], ['.25', 'Wide']], '.15')}${seg('ztf', [['1m', '1m'], ['5m', '5m'], ['15m', '15m'], ['1h', '1h']], '15m')}</span></div><div class="chartbox" id="zc"></div></div>` +
      '<div class="card"><div class="hd"><h3>Strategy test: order block + confluence zone</h3><span class="sub" id="obsub"></span></div><div class="bd note" id="obn"></div><div class="bd flush" id="obt"></div></div>' +
      '<div class="card"><div class="hd"><h3>Backtest: zone break + 1m structure shift</h3><span class="sub" id="zbsub"></span></div><div class="bd note" id="zbn"></div><div class="bd flush" id="zbt"></div></div>' +
      '<div class="card"><div class="hd"><h3>All zones</h3><span class="sub" id="zsub"></span></div><div class="bd flush" id="zt"></div></div>';
    this.ch = new LChart($('zc'), { tf: '15m', zones: [] });
    onSeg('zb', v => { this.band = +v; this.update(); }); onSeg('ztf', v => { this.ch.setTf(v); this.update(); });
  },
  update() {
    const zs = LQ.confluence(R, this.band).filter(z => z.score >= 2);
    this.ch.opt.zones = zs; this.ch.levels(R); this.ch.live();
    zoneBacktestHTML(); obStrategyHTML();
    $('zsub').textContent = `${zs.length} zones within 3 ATR · band ${this.band} ATR ($${money(this.band * R.a)})`;
    $('zt').innerHTML = zs.length ? `<table class="t"><thead><tr><th>Side</th><th class="r">Price</th><th class="r">Range</th><th>Maps agreeing</th><th class="r">Score</th><th class="r">Distance</th><th class="r">Hit in 1h</th><th class="r">Hit in 4h</th></tr></thead><tbody>${zs.sort((a, b) => b.p - a.p).map(z => `<tr><td class="${z.pos > 0 ? 'up' : 'dn'}"><b>${z.pos > 0 ? '▲ Buy-side' : '▼ Sell-side'}</b></td><td class="r num"><b>${money(z.p)}</b></td><td class="r num faint">${money(z.lo)}–${money(z.hi)}</td><td style="white-space:normal">${chipsFor(z, 8)}</td><td class="r num"><b>${z.score}</b> <span class="faint">/ ${z.items.length} levels</span></td><td class="r num">$${money(Math.abs(z.p - R.c))} <span class="faint">${z.datr.toFixed(2)} ATR</span></td><td class="r num">${pc(z.ch1)}</td><td class="r num">${pc(z.ch4)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No zones where two maps agree right now.</div>';
  },
};
P.maps = {
  mount(m) { m.innerHTML = ptitle('All liquidity maps', '14 ways traders map gold liquidity. Open one to see it alone on the chart with every level and its odds.') + '<div class="card"><div class="bd flush"><div class="mapcards" id="mc"></div></div></div>'; },
  update() {
    $('mc').innerHTML = MAPS.map(m => { const L = R.levels.filter(l => l.map === m.id && l.live), a = L.filter(l => l.pos > 0).sort((x, y) => x.p - y.p)[0], b = L.filter(l => l.pos < 0).sort((x, y) => y.p - x.p)[0];
      return `<a class="mapcard" href="#/map/${m.id}"><div class="n">${sw(m.id)}${esc(m.name)}</div><div class="note" style="margin-top:6px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden">${esc(m.desc)}</div><div class="x"><span class="up">▲ ${a ? money(a.p) : '—'}</span><span class="dn">▼ ${b ? money(b.p) : '—'}</span><span>${L.length} untaken</span></div></a>`; }).join('');
  },
};
P.map = {
  mount(m, id) {
    const M = MAP[id]; if (!M) { location.hash = '#/maps'; return; } this.id = id; this.taken = false;
    const side = ['vp', 'delta', 'liq', 'options', 'retail'].includes(id);
    m.innerHTML = ptitle(`${sw(id).replace('class="sw"', 'class="sw" style="width:14px;height:14px;display:inline-block;margin-right:10px;vertical-align:2px;background:var(--f-' + M.fam + ')"')}${esc(M.name)}`, esc(M.desc)) + '<div class="kpis" id="mk" style="grid-template-columns:repeat(4,minmax(0,1fr))"></div>' +
      `<div class="card"><div class="hd"><h3>${esc(M.name)} on the chart</h3><span class="right">${seg('mtf', [['1m', '1m'], ['5m', '5m'], ['15m', '15m'], ['1h', '1h']], id === 'fvg' || id === 'gaps' || id === 'pivots' ? '1h' : '15m')}<div class="seg"><button id="mtk"${this.taken ? ' class="on"' : ''}>Show taken</button></div></span></div><div class="${side ? 'two' : ''}"><div class="chartbox" id="mcc"></div>${side ? '<div class="aside" id="mside"></div>' : ''}</div></div>` +
      '<div class="card"><div class="hd"><h3>Every level</h3><span class="sub" id="msub"></span></div><div class="bd flush" id="mt"></div></div>';
    this.ch = new LChart($('mcc'), { tf: id === 'fvg' || id === 'gaps' || id === 'pivots' ? '1h' : '15m', maps: new Set([id]), taken: this.taken });
    onSeg('mtf', v => { this.ch.setTf(v); this.ch.levels(R); });
    $('mtk').onclick = () => { this.taken = !this.taken; $('mtk').classList.toggle('on', this.taken); this.ch.opt.taken = this.taken; this.update(); };
  },
  update() {
    const id = this.id, L = R.levels.filter(l => l.map === id), live = L.filter(l => l.live), a = live.filter(l => l.pos > 0).sort((x, y) => x.p - y.p)[0], b = live.filter(l => l.pos < 0).sort((x, y) => y.p - x.p)[0];
    const swept = L.filter(l => l.status === 'swept' && l.tt && Date.now() - l.tt < 24 * 36e5).length;
    $('mk').innerHTML = [['Untaken levels', live.length, `${L.length - live.length} already taken`], ['Nearest above', a ? money(a.p) : '—', a ? `${esc(a.kind)} · ${pc(a.ch1)} in 1h` : '', 'up'], ['Nearest below', b ? money(b.p) : '—', b ? `${esc(b.kind)} · ${pc(b.ch1)} in 1h` : '', 'dn'], ['Swept last 24h', swept, 'traded through and closed back']]
      .map(([l, v, s, c]) => `<div class="kpi"><div class="l">${l}</div><div class="v num ${c || ''}">${v}</div><div class="s">${s}</div></div>`).join('');
    this.ch.levels(R); this.ch.live();
    const list = L.filter(l => this.taken || l.live).sort((x, y) => y.p - x.p);
    $('msub').textContent = `${list.length} level${list.length === 1 ? '' : 's'}${this.taken ? ', including taken and swept' : ', untaken only'}`;
    $('mt').innerHTML = levelTable(list) + mapExtra(id);
    if ($('mside')) $('mside').innerHTML = mapSide(id);
  },
};
function profileHTML(rows, val, color, fmt, title, mark) {
  if (!rows || !rows.length) return '<div class="empty">No data</div>';
  const near = rows.filter(r => Math.abs(r.p - R.c) <= 3 * R.a).sort((a, b) => b.p - a.p), mx = Math.max(...near.map(r => Math.abs(val(r))), 1e-9), step = Math.max(1, Math.ceil(near.length / 34)), out = [];
  let pxi = 0, bd = Infinity; for (let i = 0; i < near.length; i += step) { const d = Math.abs(near[i].p - R.c); if (d < bd) { bd = d; pxi = i; } }
  for (let i = 0; i < near.length; i += step) { const g = near.slice(i, i + step), v = g.reduce((t, r) => t + val(r), 0) / g.length, p = g[0].p, isPx = i === pxi; out.push(`<div class="pr" title="${money(p)}: ${fmt(v)}"><span class="num ${isPx ? '' : 'faint'}" style="${isPx ? 'font-weight:700;color:var(--ink)' : ''}">${money(p)}</span><div class="b" style="width:${Math.max(2, Math.abs(v) / mx * 100)}%;background:${typeof color === 'function' ? color(v, p) : color}${mark && mark(p) ? '' : '99'}"></div></div>`); }
  return `<div class="prof"><div class="note" style="margin-bottom:8px;font-weight:600;color:var(--ink)">${title}</div>${out.join('')}</div>`;
}
function mapSide(id) {
  if (id === 'vp') { const v = R.vp.t || R.vp.y; return v ? profileHTML(v.rows, r => r.v, css('--f-volume'), x => num(x) + ' oz', `Today's volume profile · POC ${money(v.poc)}`, p => p >= v.val && p <= v.vah) : '<div class="empty">No data</div>'; }
  if (id === 'delta') return R.dprof ? profileHTML(R.dprof.rows, r => r.d, v => v >= 0 ? css('--up') : css('--dn'), x => sg(x) + ' oz', 'Net delta by price (since yesterday 6 PM)', () => true) : '<div class="empty">No data</div>';
  if (id === 'liq') return profileHTML(R.liq.rows, r => r.tot, (v, p) => p > R.c ? css('--f-positioning') : css('--f-positioning'), x => num(x) + ' oz', 'Estimated liquidation volume by price', p => R.liq.peaks.some(z => Math.abs(z.p - p) < R.liq.step));
  if (id === 'options') { const o = LQ.flows() && LQ.flows().options; return o && o.strikes ? profileHTML(o.strikes.map(s => ({ p: s.x, coi: s.coi, poi: s.poi })), r => r.coi + r.poi, (v, p) => p >= R.c ? css('--up') : css('--dn'), x => num(x) + ' contracts', 'Open interest by strike (XAU terms)', () => true) : optMissing(); }
  if (id === 'retail') return retailCard(true);
  return '';
}
function optMissing() { const st = LQ.flows() && LQ.flows().status && LQ.flows().status.options; return `<div class="empty">Options data is not available right now.${st && OWNER ? `<br><span class="faint">${esc(st.msg)}</span>` : ''}${OWNER ? `<br><br><span class="note">CBOE blocks GitHub's servers. Add a free Tradier developer token as the <b>TRADIER_TOKEN</b> repository secret to turn this on.</span>` : ''}</div>`; }
function retailCard(compact) {
  const f = LQ.flows(), rt = f && f.retail;
  if (!rt || rt.longPct == null) return `<div class="empty">Retail positioning is not available right now.${OWNER ? `<br><br><span class="note">Add <b>MYFXBOOK_EMAIL</b> and <b>MYFXBOOK_PASSWORD</b> as repository secrets (a free Myfxbook account) and the hourly job pulls the XAUUSD community outlook.</span>` : ''}</div>`;
  return `<div style="padding:14px 16px"><div class="lsbar"><div style="width:${rt.longPct}%;background:var(--up)">${Math.round(rt.longPct)}% long</div><div style="width:${rt.shortPct}%;background:var(--dn)">${Math.round(rt.shortPct)}% short</div></div>
    <table class="t" style="margin-top:12px"><tbody><tr><td>Average long entry</td><td class="r num"><b>${money(rt.avgLong)}</b> <span class="faint">${R.c > rt.avgLong ? 'in profit' : 'under water'}</span></td></tr><tr><td>Average short entry</td><td class="r num"><b>${money(rt.avgShort)}</b> <span class="faint">${R.c < rt.avgShort ? 'in profit' : 'under water'}</span></td></tr>${compact ? '' : `<tr><td>Long / short volume (lots)</td><td class="r num">${num(rt.longVol)} / ${num(rt.shortVol)}</td></tr>`}<tr><td>Updated</td><td class="r">${fmtAgo(Date.parse(rt.asof))}</td></tr></tbody></table>
    <p class="note">Crowd read: ${rt.longPct >= 60 ? 'retail is heavily long, so the stops below their average long entry are the obvious liquidity.' : rt.shortPct >= 60 ? 'retail is heavily short, so the stops above their average short entry are the obvious liquidity.' : 'retail is fairly balanced.'}</p></div>`;
}
function mapExtra(id) {
  if (id === 'adr' && R.adr) { const u = R.today ? (R.today.h - R.today.l) / R.adr : NaN; return `<div class="callout" style="margin:14px 16px">Today's range so far is <b>$${money(R.today.h - R.today.l)}</b>, ${pc(u)} of the 14-day ADR ($${money(R.adr)}). Average weekly range $${money(R.awr)}.</div>`; }
  if (id === 'liq') return '<div class="callout" style="margin:14px 16px">Model: each 15m candle of the last 3 days is split into 50x (30%), 100x (45%) and 200x (25%) leveraged longs and shorts opened at its average price, weighted by its volume. Liquidations that price already reached are removed. Spot gold has no public liquidation feed, so treat this as an estimate.</div>';
  return '';
}
P.positioning = {
  mount(m) {
    m.innerHTML = ptitle('Positioning', 'Who is long and short gold: COMEX futures (CFTC), the options market (GLD), retail traders (Myfxbook) and live order flow.') +
      '<div class="grid2"><div><div class="card"><div class="hd"><h3>Retail sentiment (Myfxbook)</h3></div><div id="prt"></div></div><div class="card"><div class="hd"><h3>Order flow</h3><span class="sub" id="ofsrc">taker buy vs sell</span></div><div class="bd flush" id="pof"></div></div></div><div><div class="card"><div class="hd"><h3>Options levels (GLD)</h3><span class="sub" id="posub"></span></div><div id="pop"></div></div></div></div>' +
      '<div class="card"><div class="hd"><h3>COMEX gold: managed money net position</h3><span class="sub" id="pcs"></span></div><div class="bd" id="pcot"></div><div class="bd flush" id="pcott"></div></div>';
  },
  update() {
    $('prt').innerHTML = retailCard(false);
    const t = Date.now(), k = LQ.ny(t), rows = [['Since 6 PM New York', LQ.D], ['Last 4 hours', 4 * LQ.H], ['Last hour', LQ.H], ['Last 15 minutes', LQ.M15]].map(([n, span]) => {
      let a = t - span; if (span === LQ.D) { const h = k.h >= 18 ? k.h - 18 : k.h + 6; a = t - h * LQ.H - k.mi * 60e3; }
      const x = LQ.deltaOf(a, t); return x ? `<tr><td>${n}</td><td class="r num"><b class="${x.d > 0 ? 'up' : 'dn'}">${x.d > 0 ? 'Buyers' : 'Sellers'} ${sg(x.d)} oz</b></td><td style="width:38%"><div class="meter" style="margin:0"><i style="width:${Math.round(x.buy * 100)}%;background:${x.buy >= .5 ? 'var(--up)' : 'var(--dn)'}"></i></div><span class="faint" style="font-size:11.5px">${pc(x.buy)} of volume was buying</span></td></tr>` : `<tr><td>${n}</td><td colspan="2" class="faint">—</td></tr>`; }).join('');
    $('pof').innerHTML = `<table class="t"><tbody>${rows}</tbody></table>`;
    const o = LQ.flows() && LQ.flows().options;
    $('posub').textContent = o && o.asof ? `${fmtAgo(Date.parse(o.asof))} · expiry ${o.expiry}` : '';
    $('pop').innerHTML = o && o.callWall ? `<table class="t"><tbody>${[['Call wall', o.callWall, `${num(o.callOI)} calls at GLD ${o.callWallGLD}`, 'up'], ['Put wall', o.putWall, `${num(o.putOI)} puts at GLD ${o.putWallGLD}`, 'dn'], ['Max pain', o.maxPain, 'nearest expiry'], ['Gamma flip', o.flip, `net dealer gamma ${o.netGammaM}M`], ['Put/call open interest', null, (o.totPutOI / o.totCallOI).toFixed(2)]].map(([n, p, s, c]) => `<tr><td>${n}</td><td class="r num"><b class="${c || ''}">${p != null ? money(p) : s}</b></td><td class="faint">${p != null ? s : ''}</td></tr>`).join('')}</tbody></table>` : optMissing();
    const C = LQ.cot();
    if (!C) { $('pcot').innerHTML = '<div class="empty">COT data is loading or not available.</div>'; $('pcott').innerHTML = ''; return; }
    const last = C.at(-1); $('pcs').textContent = `CFTC disaggregated, week of ${last.d}, ${C.length} weeks`;
    $('pcot').innerHTML = cotChart(C);
    $('pcott').innerHTML = `<table class="t"><thead><tr><th>Week</th><th class="r">Funds long</th><th class="r">Funds short</th><th class="r">Net</th><th class="r">Week change</th><th class="r">3-year percentile</th><th class="r">Open interest</th><th class="r">Swap dealers</th><th class="r">Producers</th></tr></thead><tbody>${C.slice(-8).reverse().map(r => `<tr><td>${r.d}</td><td class="r num">${num(r.mmL)}</td><td class="r num">${num(r.mmS)}</td><td class="r num"><b>${sg(r.net)}</b></td><td class="r num ${r.ch > 0 ? 'up' : r.ch < 0 ? 'dn' : ''}">${r.ch == null ? '—' : sg(r.ch)}</td><td class="r num">${pc(r.pct)}</td><td class="r num">${num(r.oi)}</td><td class="r num">${sg(r.swap)}</td><td class="r num">${sg(r.prod)}</td></tr>`).join('')}</tbody></table>`;
  },
};
function cotChart(C) {
  const W = 1000, Hh = 220, pl = 54, pr = 12, pt = 12, pb = 26, xs = i => pl + i / (C.length - 1) * (W - pl - pr), mn = Math.min(0, ...C.map(r => r.net)), mx = Math.max(...C.map(r => r.net)), ys = v => pt + (mx - v) / (mx - mn || 1) * (Hh - pt - pb);
  const path = C.map((r, i) => `${i ? 'L' : 'M'}${xs(i).toFixed(1)},${ys(r.net).toFixed(1)}`).join(''), ticks = 4, tk = [...Array(ticks + 1)].map((_, i) => mn + (mx - mn) * i / ticks);
  const yrs = C.map((r, i) => [r.d.slice(0, 4), i]).filter((x, i, a) => i && x[0] !== a[i - 1][0]);
  window.__cot = { C, xs, ys, W };
  return `<svg viewBox="0 0 ${W} ${Hh}" width="100%" style="display:block" id="cotsvg">${tk.map(v => `<line x1="${pl}" x2="${W - pr}" y1="${ys(v)}" y2="${ys(v)}" stroke="var(--grid)"/><text x="${pl - 8}" y="${ys(v) + 4}" text-anchor="end">${Math.round(v / 1000)}k</text>`).join('')}${yrs.map(([y, i]) => `<text x="${xs(i)}" y="${Hh - 6}" text-anchor="middle">${y}</text>`).join('')}<path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2"/><circle cx="${xs(C.length - 1)}" cy="${ys(C.at(-1).net)}" r="4" fill="var(--accent)" stroke="var(--card)" stroke-width="2"/><line id="cotx" y1="${pt}" y2="${Hh - pb}" stroke="var(--ink3)" stroke-dasharray="3 3" style="display:none"/><rect x="${pl}" y="${pt}" width="${W - pl - pr}" height="${Hh - pt - pb}" fill="transparent" id="cothit"/></svg>`;
}
P.hours = {
  mount(m) {
    m.innerHTML = ptitle('Liquidity by hour', 'How much gold trades in each hour of the day, averaged over the past year, so you know when liquidity is thick and when moves come fast on thin books. Hours are New York time; your local time is shown alongside.') +
      '<div class="card"><div class="hd"><h3>Average volume per hour (oz)</h3><span class="sub">ounces of gold traded on the Binance XAUUSDT perpetual, past 12 months</span></div><div class="bd" id="hv"></div></div><div class="card"><div class="hd"><h3>Average range per hour ($)</h3></div><div class="bd" id="hr"></div></div><div class="card"><div class="hd"><h3>Table</h3></div><div class="bd flush" id="ht"></div></div>';
  },
  update() {
    const st = LQ.stats(); if (!st) return; const hs = st.hours, cur = LQ.ny(Date.now()).h;
    const sessCol = h => h >= 18 || h < 2 ? 'var(--f-imbalance)' : h < 7 ? 'var(--f-structure)' : h < 12 ? 'var(--f-volume)' : h < 17 ? 'var(--f-reference)' : 'var(--line)';
    const bars = (val, fmt) => { const W = 1000, Hh = 210, pl = 50, pb = 34, pt = 10, bw = (W - pl - 10) / 24, mx = Math.max(...hs.map(val)) || 1;
      return `<svg viewBox="0 0 ${W} ${Hh}" width="100%" style="display:block">${[0, .5, 1].map(f => `<line x1="${pl}" x2="${W - 10}" y1="${pt + (1 - f) * (Hh - pt - pb)}" y2="${pt + (1 - f) * (Hh - pt - pb)}" stroke="var(--grid)"/><text x="${pl - 8}" y="${pt + (1 - f) * (Hh - pt - pb) + 4}" text-anchor="end">${fmt(mx * f)}</text>`).join('')}${hs.map((x, i) => { const hh = val(x) / mx * (Hh - pt - pb); return `<rect x="${pl + i * bw + 3}" y="${Hh - pb - hh}" width="${bw - 6}" height="${Math.max(1, hh)}" rx="4" fill="${sessCol(i)}" opacity="${i === cur ? 1 : .55}" data-tip="${String(i).padStart(2, '0')}:00 New York · ${fmt(val(x))}"/><text x="${pl + i * bw + bw / 2}" y="${Hh - pb + 15}" text-anchor="middle" style="${i === cur ? 'font-weight:700;fill:var(--ink)' : ''}">${i}</text>`; }).join('')}<text x="${pl}" y="${Hh - 3}">Hour (New York) · bright bar = now</text></svg>`; };
    $('hv').innerHTML = bars(x => x.vol, v => num(v)) + '<div class="legend" style="padding:8px 0 0;border:0"><span><span class="sw" style="background:var(--f-imbalance)"></span>Asia 6 PM–2 AM</span><span><span class="sw" style="background:var(--f-structure)"></span>London 2–7 AM</span><span><span class="sw" style="background:var(--f-volume)"></span>New York AM 7 AM–12 PM</span><span><span class="sw" style="background:var(--f-reference)"></span>New York PM 12–5 PM</span><span><span class="sw" style="background:var(--line)"></span>Maintenance hour</span></div>';
    $('hr').innerHTML = bars(x => x.range, v => '$' + v.toFixed(1));
    const mxv = Math.max(...hs.map(x => x.vol)), now = Date.now(), offH = h => { const d = new Date(now); const p = LQ.ny(now); const diff = h - p.h; return fLoc.format(new Date(now + diff * 36e5 - p.mi * 6e4)); };
    $('ht').innerHTML = `<table class="t"><thead><tr><th>New York</th><th>Your time (${esc(tzName)})</th><th>Session</th><th class="r">Avg volume (oz)</th><th style="width:30%">Liquidity</th><th class="r">Avg range</th></tr></thead><tbody>${hs.map(x => `<tr class="${x.h === cur ? 'price' : ''}"><td>${String(x.h).padStart(2, '0')}:00</td><td>${offH(x.h)}</td><td>${x.h === 17 ? 'Maintenance' : SESS[LQ.sessOf(Date.UTC(2026, 0, 6, (x.h + 5) % 24))]}</td><td class="r num">${num(x.vol)}</td><td><div class="meter" style="margin:0"><i style="width:${Math.round(x.vol / mxv * 100)}%"></i></div></td><td class="r num">$${x.range.toFixed(2)}</td></tr>`).join('')}</tbody></table>`;
  },
};
P.about = {
  mount(m) {
    m.innerHTML = ptitle('How it works', 'What each map is, where the data comes from and how the odds are measured.') +
      `<div class="card"><div class="hd"><h3>The 14 maps</h3></div><div class="bd flush"><table class="t"><tbody>${MAPS.map(x => `<tr><td style="white-space:nowrap;vertical-align:top"><a href="#/map/${x.id}" style="color:var(--ink);display:inline-flex;gap:8px;align-items:center;font-weight:600">${sw(x.id)}${esc(x.name)}</a></td><td class="note">${esc(x.desc)}</td></tr>`).join('')}</tbody></table></div></div>` +
      `<div class="card"><div class="hd"><h3>Data and odds</h3></div><div class="bd note"><p><b>Prices.</b> Candles are the Binance XAUUSDT index price, a composite of spot gold quotes, so they follow XAU/USD spot (1h for a year, 15m for about 10 days, 5m for about 3 days). Volume and buy/sell delta come from the XAUUSDT perpetual. The live price updates every second. Spot quotes differ by a dollar or two between brokers, so expect small differences against your broker's chart. If that feed is blocked on your network, the site falls back to PAXG/USDT shifted to spot.</p><p><b>"Hit in 1h / 4h".</b> For every hour of the past year, the site measured how far price travelled above and below the hour's close during the next 1 and 4 hours, in units of the 1h ATR, separately for Asia, London, New York AM and New York PM. A level's chance is the share of past hours in the current session where price travelled at least that far. It is a base rate by distance, the same for every map, so compare it with how many maps agree on the level.</p><p><b>Positioning.</b> A GitHub Action runs every hour on weekdays (<code>scripts/flows.cjs</code>) and saves CFTC Commitments of Traders for COMEX gold, the GLD option chain (CBOE, or Tradier with a <code>TRADIER_TOKEN</code> secret) and the Myfxbook community outlook (with <code>MYFXBOOK_EMAIL</code> / <code>MYFXBOOK_PASSWORD</code> secrets) to <code>data/flows.json</code>.</p><p><b>Confluence.</b> Untaken levels from every map within 0.15 ATR of each other are merged. The score is how many different maps put a level there.</p><p>Statistics and indicator levels only. Not financial advice.</p></div></div>`;
  },
  update() {},
};

/* ---------- after the sweep ---------- */
const fNYt = t => { const p = LQ.ny(t); return `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`; };
function oddsBar(c) {
  const w = x => Math.max(0, Math.round(x * 100));
  return `<div style="display:flex;height:22px;border-radius:6px;overflow:hidden;white-space:nowrap;font-size:11.5px;font-weight:700;color:#fff;margin-top:6px">
    <div style="width:${w(c.rev)}%;background:var(--f-structure);display:grid;place-items:center" data-tip="Reversal: 1 ATR back the other side first">${w(c.rev) >= 14 ? `Rev ${w(c.rev)}%` : ''}</div>
    <div style="width:${w(c.cont)}%;background:var(--f-positioning);display:grid;place-items:center" data-tip="Continuation: 1 ATR beyond first">${w(c.cont) >= 14 ? `Cont ${w(c.cont)}%` : ''}</div>
    <div style="width:${w(c.none)}%;background:var(--line);color:var(--ink2);display:grid;place-items:center" data-tip="Neither within 4 hours">${w(c.none) >= 10 ? `${w(c.none)}%` : ''}</div></div>`;
}
function verdict(c, x) {
  if (c.rev >= c.cont + .1) return `More often <b>reversed</b>: price went 1 ATR back ${x.side > 0 ? 'below' : 'above'} the level (to about <b>${money(x.revTarget)}</b>) before going 1 ATR ${x.side > 0 ? 'higher' : 'lower'}.`;
  if (c.cont >= c.rev + .1) return `More often <b>continued</b>: price went 1 ATR ${x.side > 0 ? 'higher' : 'lower'} (to about <b>${money(x.contTarget)}</b>) before reversing 1 ATR.`;
  return 'No clear edge: reversal and continuation happened about equally often.';
}
function sweepCardHTML(list) {
  const S = LQ.sweeps(); if (!S) return '<div class="empty">Backtest not ready.</div>';
  const sw = S.cell(e => e.swept), br = S.cell(e => !e.swept);
  const intro = `<p class="note" style="margin:0 0 4px">Past year (${S.n.toLocaleString('en-US')} takes): when a level was <b>swept</b> (the 1h candle closed back inside) price reversed 1 ATR first <b>${pc(sw.rev)}</b> of the time; when it <b>broke</b> (closed beyond) it continued <b>${pc(br.cont)}</b>.</p>`;
  if (!list.length) return `<div class="empty" style="padding:14px 0">No key level has been taken in the last 4 hours.</div>${intro}`;
  return list.map(x => {
    const l = x.l, up = x.side > 0, ago = Math.round((R.T - l.tt) / 60e3);
    const head = `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><b class="${up ? 'up' : 'dn'}">${up ? '▲' : '▼'} ${esc(l.kind.replace(/ \(also.*\)/, ''))}</b><span class="num"><b>${money(l.p)}</b></span><span class="faint">taken ${fNYt(l.tt)} New York · ${ago < 60 ? ago + ' min' : Math.round(ago / 6) / 10 + ' h'} ago</span>` +
      (x.closed ? `<span class="st ${x.swept ? 'swept' : 'live'}">${x.swept ? `Swept: 1h closed back ${up ? 'below' : 'above'}` : `Broke: 1h closed ${up ? 'above' : 'below'}`}</span>` : `<span class="st taken">1h candle closes ${fNYt(x.alt.closeAt)}</span>`) + '</div>';
    let body;
    if (x.closed) body = oddsBar(x.st) + `<div class="note" style="margin-top:6px">${verdict(x.st, x)} <span class="faint">n=${x.st.n}${x.st.local ? `, ${SESS[x.sess]} only` : ', all sessions'}</span></div>`;
    else body = `<div class="note" style="margin-top:6px">If the 1h candle closes back ${up ? 'below' : 'above'} ${money(l.p)} (sweep):</div>${oddsBar(x.alt.swept)}<div class="note" style="margin-top:8px">If it closes ${up ? 'above' : 'below'} (break):</div>${oddsBar(x.alt.broke)}<div class="faint" style="font-size:11.5px;margin-top:4px">n=${x.alt.swept.n} / ${x.alt.broke.n}</div>`;
    const now = x.done ? `<b>${x.done === 'rev' ? 'Already reversed 1 ATR' : 'Already continued 1 ATR'}</b> since the take.` : `Now ${Math.abs(x.back).toFixed(2)} ATR ${x.back > 0 ? 'back inside' : 'beyond'} the level. Reversal mark ${money(x.revTarget)} · continuation mark ${money(x.contTarget)}.`;
    return `<div style="padding:10px 0;border-bottom:1px solid var(--line2)">${head}${body}<div class="note" style="margin-top:6px">${now}</div></div>`;
  }).join('') + `<div style="margin-top:8px">${intro}</div>`;
}
P.sweeps = {
  mount(m) {
    m.innerHTML = ptitle('After the sweep', 'What gold did next every time a liquidity level was taken over the past year: did it reverse or keep going? Measured on 1h candles of the XAU/USD spot index.') +
      '<div class="card"><div class="hd"><h3>Live call</h3><span class="sub">decided at the close of the 15m candle that took the level</span></div><div class="bd" id="swl"></div></div>' +
      '<div class="card"><div class="hd"><h3>Accuracy of the live call</h3><span class="sub" id="vds"></span></div><div class="bd flush" id="vdt"></div></div>' +
      '<div class="card"><div class="hd"><h3>Do confirmation signals help?</h3><span class="sub">score = signals agreeing minus signals against (9 signals)</span></div><div class="bd flush" id="cft"></div><div class="bd flush" id="cfs"></div><div class="bd note" id="cfn"></div></div>' +
      '<div class="callout">Below: the same takes judged on 1h candles (the call waits for the 1h close). Slower, but a useful cross-check.</div>' +
      '<div class="legend" style="border:0;padding:0 0 12px"><span><span class="sw" style="background:var(--f-structure)"></span>Rev = reversal (1 ATR back the other side first)</span><span><span class="sw" style="background:var(--f-positioning)"></span>Cont = continuation (1 ATR beyond first)</span><span><span class="sw" style="background:var(--line)"></span>Neither in 4 hours</span></div><div class="card"><div class="hd"><h3>By level type</h3><span class="sub" id="sws"></span></div><div class="bd flush" id="swt"></div></div>' +
      '<div class="card"><div class="hd"><h3>By session</h3></div><div class="bd flush" id="sws2"></div></div>' +
      '<div class="card"><div class="hd"><h3>How it is measured</h3></div><div class="bd note">A take is the first 1h candle that trades through the level. <b>Swept</b> means that candle closed back inside the level (a stop run); <b>Broke</b> means it closed beyond. From that close, the next 4 hours are checked: <b>Reversal</b> if price reached 1 ATR (the 1h ATR at the time) on the other side of the level first, <b>Continuation</b> if it reached 1 ATR beyond the level first, <b>Neither</b> if it did neither in 4 hours. "Typical move" is the median furthest move in that direction within the 4 hours, in ATR. Levels: previous day and week highs/lows, the Asian range (8 PM to midnight New York) and 1h swing highs/lows (first take within 5 days). These are past frequencies, not a promise; small samples (n under about 50) are noisy.</div></div>';
  },
  update() {
    $('swl').innerHTML = verdictCardHTML(LQ.verdictsNow(R)); const V = LQ.verdicts();
    if (V) { $('vds').textContent = `${V.n.toLocaleString('en-US')} takes since ${new Date(V.from).toISOString().slice(0, 10)}`;
      const vr = (n, c) => `<tr><td>${n}</td><td class="r num">${c.n}</td><td class="r num"><b>${pc(c.right)}</b></td><td class="r num">${pc(c.wrong)}</td><td class="r num">${pc(c.flat)}</td><td class="r num"><b>${pc(c.decided)}</b></td></tr>`;
      $('vdt').innerHTML = `<table class="t"><thead><tr><th>Level · call</th><th class="r">Takes</th><th class="r">Right</th><th class="r">Wrong</th><th class="r">No 1 ATR move</th><th class="r">Right when it moved</th></tr></thead><tbody>${LQ.SWG.flatMap((g, i) => [vr(`${esc(g)} · closed inside → <b>Reversal</b>`, V.cell(e => e.g === i && e.call === 'rev')), vr(`${esc(g)} · closed beyond → <b>Continuation</b>`, V.cell(e => e.g === i && e.call === 'cont'))]).join('')}${SESS.flatMap((s, i) => [vr(`${s} · <b>Reversal</b> calls`, V.cell(e => e.sess === i && e.call === 'rev')), vr(`${s} · <b>Continuation</b> calls`, V.cell(e => e.sess === i && e.call === 'cont'))]).join('')}${vr('<b>All calls</b>', V.all)}</tbody></table>`; }
    if (V && V.byScore) {
      const vr2 = (n, c) => `<tr><td>${n}</td><td class="r num">${c.n}</td><td class="r num"><b>${pc(c.right)}</b></td><td class="r num">${pc(c.wrong)}</td><td class="r num">${pc(c.flat)}</td><td class="r num">${pc(c.decided)}</td></tr>`;
      $('cft').innerHTML = `<table class="t"><thead><tr><th>Confirmation score</th><th class="r">Calls</th><th class="r">Right</th><th class="r">Wrong</th><th class="r">No move</th><th class="r">Right when it moved</th></tr></thead><tbody>${V.byScore.map(x => vr2(x.n, x.c)).join('')}${vr2('<b>All calls</b>', V.all)}</tbody></table>`;
      $('cfs').innerHTML = `<table class="t"><thead><tr><th>Signal</th><th class="r">Right when it agrees</th><th class="r">n</th><th class="r">Right when it is against</th><th class="r">n</th><th class="r">Difference</th></tr></thead><tbody>${V.bySig.map(x => { const d = x.agree.right - x.against.right; return `<tr><td>${esc(x.n)}</td><td class="r num"><b>${pc(x.agree.right)}</b></td><td class="r num faint">${x.agree.n}</td><td class="r num">${pc(x.against.right)}</td><td class="r num faint">${x.against.n}</td><td class="r num ${Math.abs(d) >= .05 ? (d > 0 ? 'up' : 'dn') : 'faint'}">${d > 0 ? '+' : ''}${Math.round(d * 100)} pts</td></tr>`; }).join('')}</tbody></table>`;
      const lo = V.byScore[0].c, hi = V.byScore.at(-1).c, d = hi.right - lo.right;
      $('cfn').innerHTML = Math.abs(d) < .05 ? `<b>Honest read:</b> calls with strong agreement (+5 or more) were right ${pc(hi.right)} of the time and calls with the signals against them (−3 or less) ${pc(lo.right)}, almost the same. On the past year these signals do not add a reliable edge to the sweep call; the middle groups bounce around without a pattern. They are shown for context only, so do not take a call just because many signals agree.` : `<b>Read:</b> strong agreement (+5 or more) was right ${pc(hi.right)} vs ${pc(lo.right)} when the signals were against the call, a ${Math.round(Math.abs(d) * 100)} point ${d > 0 ? 'improvement' : 'drop'}. Groups under about 100 calls are noisy.`;
    }
    if (!V) $('vdt').innerHTML = '<div class="empty">Loading a year of 15m candles…</div>';
    const S = LQ.sweeps(); if (!S) return;
    $('sws').textContent = `${S.n.toLocaleString('en-US')} takes since ${new Date(S.from).toISOString().slice(0, 10)}`;
    const row = (name, c, cls) => `<tr><td>${name}</td><td class="r num">${c.n}</td><td style="width:34%">${c.n ? oddsBar(c).replace('margin-top:6px', 'margin:0') : '—'}</td><td class="r num">${pc(c.rev)}</td><td class="r num">${pc(c.cont)}</td><td class="r num">${pc(c.none)}</td><td class="r num">${isFinite(c.mRev) ? c.mRev.toFixed(2) : '—'} / ${isFinite(c.mCont) ? c.mCont.toFixed(2) : '—'}</td></tr>`;
    const th = '<thead><tr><th>Level</th><th class="r">Takes</th><th>Outcome</th><th class="r">Reversal</th><th class="r">Continuation</th><th class="r">Neither</th><th class="r">Typical move back / beyond (ATR)</th></tr></thead>';
    $('swt').innerHTML = `<table class="t">${th}<tbody>${LQ.SWG.flatMap((g, i) => [row(`${esc(g)} · <b>swept</b>`, S.cell(e => e.g === i && e.swept)), row(`${esc(g)} · <b>broke</b>`, S.cell(e => e.g === i && !e.swept))]).join('')}${row('<b>All swept</b>', S.cell(e => e.swept))}${row('<b>All broke</b>', S.cell(e => !e.swept))}</tbody></table>`;
    $('sws2').innerHTML = `<table class="t">${th.replace('Level', 'Session')}<tbody>${SESS.flatMap((s, i) => [row(`${s} · <b>swept</b>`, S.cell(e => e.sess === i && e.swept)), row(`${s} · <b>broke</b>`, S.cell(e => e.sess === i && !e.swept))]).join('')}</tbody></table>`;
  },
};

/* ---------- live verdict card ---------- */
function verdictCardHTML(list) {
  const V = LQ.verdicts();
  const acc = V ? (() => { const a = V.all; return `<p class="note" style="margin:8px 0 0">How often this call was right over the past year (${V.n.toLocaleString('en-US')} takes, judged on 15m candles over 4 hours): <b>right ${pc(a.right)}</b>, wrong ${pc(a.wrong)}, no 1 ATR move ${pc(a.flat)}. When price did move 1 ATR, the call was right <b>${pc(a.decided)}</b>. Measured fairly from the entry price (1 ATR either way, 50% = coin flip) it won <b>${pc(V.fair(() => true).p)}</b>, so treat the call as context, not an edge.</p>`; })() : '<p class="note" style="margin:8px 0 0">Loading a year of 15m candles to measure accuracy…</p>';
  if (!list.length) return `<div class="empty" style="padding:14px 0">No key level taken in the last 4 hours, so no call right now. The call appears as soon as one is taken.</div>${acc}`;
  return list.map(x => {
    const l = x.l, up = x.side > 0, rev = x.call === 'rev', col = rev ? 'var(--f-structure)' : 'var(--f-positioning)', p = x.fr ? x.fr.p : NaN, ago = Math.round((R.T - l.tt) / 60e3);
    const dir = rev ? (up ? 'down' : 'up') : (up ? 'up' : 'down');
    const status = x.res ? (x.res === x.call ? '<span class="st live">Target hit ✓</span>' : '<span class="st swept">Invalidated ✗</span>') : x.closed ? '<span class="st taken">Running</span>' : `<span class="st taken">Provisional until ${fNYt(x.closeAt)}</span>`;
    const prog = (() => { const d = (rev ? (up ? l.p - R.c : R.c - l.p) : (up ? R.c - l.p : l.p - R.c)) / x.a; return x.res ? '' : `Progress: ${d >= 0 ? d.toFixed(2) + ' of 1 ATR toward the target' : Math.abs(d).toFixed(2) + ' ATR against the call'}.`; })();
    return `<div style="padding:12px 0;border-bottom:1px solid var(--line2)">
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
        <div style="background:${col};color:#fff;border-radius:8px;padding:6px 12px;font-weight:800;letter-spacing:.3px">${rev ? 'REVERSAL' : 'CONTINUATION'} ${dir === 'up' ? '▲' : '▼'} ${isFinite(p) ? pc(p) : ''}</div>
        <div style="min-width:0"><div><b>${esc(l.kind.replace(/ \(also.*\)/, ''))}</b> <span class="num">${money(l.p)}</span> <span class="faint">taken ${fNYt(l.tt)} New York · ${ago < 60 ? ago + ' min' : (ago / 60).toFixed(1) + ' h'} ago</span></div>
        <div class="note">${x.closed ? `15m candle closed ${rev ? 'back inside' : 'beyond'} the level` : `15m candle still open; price is ${rev ? 'back inside' : 'beyond'} the level right now`}</div></div>
        <div style="margin-left:auto">${status}</div></div>
      <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:10px">
        <div class="kpi" style="padding:8px 10px"><div class="l">Target (1 ATR)</div><div class="v num" style="font-size:16px">${money(x.target)}</div></div>
        <div class="kpi" style="padding:8px 10px"><div class="l">Invalidation</div><div class="v num" style="font-size:16px">${money(x.inval)}</div></div>
        <div class="kpi" style="padding:8px 10px"><div class="l">Fair past record</div><div class="v num" style="font-size:16px">${x.fr && isFinite(x.fr.p) ? `${pc(x.fr.p)} won` : '…'}</div><div class="s">${x.fr ? `1 ATR from entry, 50% = coin flip · n=${x.fr.w + x.fr.l}` : 'loading'}${x.st ? ` · from level ${pc(x.st.right)}` : ''}</div></div>
      </div>${x.ag ? `<div style="margin-top:10px"><div class="note"><b>Confirmation signals:</b> ${x.ag.filter(v => v > 0).length} agree · ${x.ag.filter(v => v < 0).length} against · ${x.ag.filter(v => v === 0).length} neutral${x.bk ? ` · past calls with this score (${x.sc > 0 ? '+' : ''}${x.sc}) were right <b>${pc(x.bk.c.right)}</b> (n=${x.bk.c.n})` : ''}</div><div style="margin-top:5px">${LQ.SIGN.map((n, k) => `<span class="tag" title="${esc(n)}" style="${x.ag[k] > 0 ? 'border-color:var(--up);color:var(--up)' : x.ag[k] < 0 ? 'border-color:var(--dn);color:var(--dn)' : 'color:var(--ink3)'}">${x.ag[k] > 0 ? '✓' : x.ag[k] < 0 ? '✗' : '·'} ${esc(n.replace(' (EMA 20/50)', '').replace(' since 6 PM', ''))}</span>`).join('')}</div></div>` : ''}<div class="note" style="margin-top:6px">${prog}</div></div>`;
  }).join('') + acc;
}


function zoneBacktestHTML() {
  const Z = LQ.zoneMss(), Z15 = LQ.zones(); if (!Z) { $('zbt').innerHTML = '<div class="empty">Loading 30 days of 1m candles…</div>'; $('zbn').innerHTML = ''; return; }
  const q = o => isFinite(o.p) ? `<b>${pc(o.p)}</b> <span class="faint">(${o.w + o.l})</span>` : '—';
  $('zbsub').textContent = `${Z.n} signals from ${Z.takes} zone takes · last ${Z.days} trading days`;
  $('zbt').innerHTML = `<table class="t"><thead><tr><th>Zone taken, then 1m shift</th><th class="r">All</th><th class="r">Older 60%</th><th class="r">Newer 40%</th><th class="r">0.5 ATR target</th></tr></thead><tbody>${Z.rows.map(r => `<tr><td>${esc(LQ.ZB[r.b])} · shift ${r.c === 'rev' ? 'away from the zone (<b>reversal</b>)' : 'through the zone (<b>continuation</b>)'}</td><td class="r num">${q(r.all)}</td><td class="r num">${q(r.tr)}</td><td class="r num">${q(r.te)}</td><td class="r num">${q(r.h)}</td></tr>`).join('')}<tr><td><b>All signals</b></td><td class="r num">${q(Z.all.all)}</td><td class="r num">${q(Z.all.tr)}</td><td class="r num">${q(Z.all.te)}</td><td class="r num">${q(Z.all.h)}</td></tr>${Z15 ? `<tr><td class="faint">For comparison: 15m close rule, no shift (1 year)</td><td class="r num faint">${pc(Z15.all.all.p)} (${Z15.all.all.w + Z15.all.all.l})</td><td class="r num faint">${pc(Z15.all.tr.p)}</td><td class="r num faint">${pc(Z15.all.te.p)}</td><td class="r num faint">${pc(Z15.all.h.p)}</td></tr>` : ''}</tbody></table>`;
  const held = Z.rows.filter(r => r.tr.p >= .55 && r.te.p >= .55 && r.te.w + r.te.l >= 20);
  $('zbn').innerHTML = `<b>How it is measured:</b> zones are rebuilt for each past day from the maps known at the 6 PM open (${LQ.ZFAM.join(', ').toLowerCase()}). When a 1m candle trades through a zone, the signal waits up to 60 minutes for a 1m <b>market structure shift</b>: a 1m close below the last 1m swing low (SELL) or above the last 1m swing high (BUY); a swing in the direction of the take must have formed after the take. Entry = that 1m close. Win = 1 ATR the signal's way before 1 ATR against, within 4 hours. 50% = coin flip. 1m history covers only the last ${Z.days} trading days, so samples are small.<br><br><b>Honest read:</b> all signals won <b>${pc(Z.all.all.p)}</b>${held.length ? `; ${held.map(r => `${LQ.ZB[r.b]} / ${r.c === 'rev' ? 'reversal' : 'continuation'}`).join(', ')} held 55%+ on both halves, but on few trades. A mild lean at best.` : `${Z.all.all.w + Z.all.all.l < 100 ? ` on only ${Z.all.all.w + Z.all.all.l} decided trades. That is too few to call it an edge: a coin flip lands 60%+ on 30 tosses fairly often. It needs a few more months of signals before the number means much.` : ', and no group held 55%+ on both halves with 20+ trades.'}`}`;
}
function zoneCardHTML(list) {
  const Z = LQ.zoneMss();
  if (!list.length) return `<div class="empty" style="padding:14px 0">No confluence zone taken in the last 4 hours, so no signal right now.</div>`;
  return list.map(x => {
    if (x.wait) return `<div style="padding:12px 0;border-bottom:1px solid var(--line2);display:flex;gap:12px;align-items:center;flex-wrap:wrap"><div style="border:1px dashed var(--ink3);color:var(--ink2);border-radius:8px;padding:6px 14px;font-weight:700">WAITING</div><div><b>${esc(x.names.slice(0, 4).join(' · '))}</b> <span class="num">${money(x.z.p)}</span> <span class="faint">${x.z.score} maps · taken ${fNYt(x.tt)} New York</span><div class="note">Zone taken. Waiting for a 1m market structure shift until ${fNYt(x.until)}; no shift = no signal.</div></div></div>`;
    const buy = x.dir > 0, col = buy ? 'var(--up)' : 'var(--dn)', ago = Math.round((R.T - x.mt) / 60e3), p = x.st ? x.st.all.p : NaN;
    const status = x.res === 'win' ? '<span class="st live">Target hit ✓</span>' : x.res === 'loss' ? '<span class="st swept">Stopped ✗</span>' : x.closed ? '<span class="st taken">Running</span>' : '<span class="st taken">1m candle still open</span>';
    return `<div style="padding:12px 0;border-bottom:1px solid var(--line2)">
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
        <div style="background:${col};color:#fff;border-radius:8px;padding:6px 14px;font-weight:800;letter-spacing:.5px">${buy ? '▲ BUY' : '▼ SELL'}</div>
        <div style="min-width:0"><div><b>${esc(x.names.slice(0, 4).join(' · '))}</b> <span class="num">${money(x.z.p)}</span> <span class="faint">${x.z.score} maps · ${x.side > 0 ? 'zone above' : 'zone below'} · taken ${fNYt(x.tt)}, shift ${fNYt(x.mt)} New York (${ago < 60 ? ago + ' min' : (ago / 60).toFixed(1) + ' h'} ago)</span></div>
        <div class="note">1m candle closed ${buy ? 'above the last 1m swing high' : 'below the last 1m swing low'} (${money(x.mssLvl)}) after the zone was taken: ${x.call === 'rev' ? 'a reversal from the zone' : 'a continuation through the zone'}.</div></div>
        <div style="margin-left:auto">${status}</div></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;margin-top:10px">
        <div class="kpi" style="padding:8px 10px"><div class="l">Entry (1m shift close)</div><div class="v num" style="font-size:16px">${money(x.entry)}</div></div>
        <div class="kpi" style="padding:8px 10px"><div class="l">Target (1 ATR)</div><div class="v num" style="font-size:16px">${money(x.target)}</div></div>
        <div class="kpi" style="padding:8px 10px"><div class="l">Stop (1 ATR)</div><div class="v num" style="font-size:16px">${money(x.stop)}</div></div>
        <div class="kpi" style="padding:8px 10px"><div class="l">Past record</div><div class="v num" style="font-size:16px">${isFinite(p) ? pc(p) + ' won' : '…'}</div><div class="s">${x.st ? `${LQ.ZB[x.st.b]} · ${x.call === 'rev' ? 'reversal' : 'continuation'} · n=${x.st.all.w + x.st.all.l} · 50% = coin flip` : 'loading 1m history'}</div></div>
      </div></div>`;
  }).join('') + (Z ? `<p class="note" style="margin:8px 0 0">Over the last ${Z.days} trading days, zone break + 1m shift signals won <b>${pc(Z.all.all.p)}</b> (${Z.all.all.w + Z.all.all.l} decided trades, 1 ATR target vs 1 ATR stop from the entry). A small sample: treat it as context, not a sure entry.</p>` : '');
}
function obStrategyHTML() {
  const O = LQ.obs(); if (!O) { $('obt').innerHTML = '<div class="empty">Loading a year of 15m candles…</div>'; return; }
  const q = (c, k) => isFinite(c[k].p) ? `${pc(c[k].p)} <span class="faint">(${c[k].w + c[k].l})</span>` : '—', ev = x => isFinite(x) ? `<span class="${x > .1 ? 'up' : x < -.05 ? 'dn' : ''}">${x > 0 ? '+' : ''}${x.toFixed(2)}R</span>` : '—';
  $('obsub').textContent = `${O.n.toLocaleString('en-US')} order block retests since ${new Date(O.from).toISOString().slice(0, 10)}`;
  $('obt').innerHTML = `<table class="t"><thead><tr><th>Setup</th><th>TF</th><th class="r">Trades</th><th class="r">Win at 1R</th><th class="r">Win at 2R</th><th class="r">Avg per trade at 2R: older 60%</th><th class="r">Newer 40%</th></tr></thead><tbody>${O.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${r.tf}</td><td class="r num">${r.all.n}</td><td class="r num">${q(r.all, 'r1')}</td><td class="r num">${q(r.all, 'r2')}</td><td class="r num">${ev(r.tr.ev2)}</td><td class="r num"><b>${ev(r.te.ev2)}</b></td></tr>`).join('')}</tbody></table>`;
  const held = O.rows.filter(r => r.tr.ev2 > .1 && r.te.ev2 > .1 && r.te.r2.w + r.te.r2.l >= 30);
  $('obn').innerHTML = `<b>Rules tested:</b> an order block is the last opposite candle before a break of the latest swing that left a fair value gap (15m and 1h). Entry: a limit order at the block\'s edge on the first retest (within 2 days on 15m, 2 days on 1h); no trade if price closes through the block first. Stop: just beyond the block. Targets: 1R and 2R (R = entry to stop), within 24 hours. Filters: the block overlaps a confluence zone (2+ maps), and/or the leg into the block swept liquidity (took the prior 20-candle low or high). At 2R a 33% win rate breaks even; "Avg per trade" is the average result in R.<br><br><b>Honest read:</b> ${held.length ? `${held.map(r => `${r.name} (${r.tf})`).join(', ')} stayed positive on both halves with 30+ trades. That is a mild edge at best; trade it small.` : 'no setup stayed positive on both halves with enough trades. The combined strategy (OB in a zone that swept liquidity) looked great on the older data and lost on the newer data. So there is no live signal for it; the order blocks are marked on the chart as levels, the same as the other maps.'}`;
}
/* ---------- full screen for every chart card (Esc to exit) ---------- */
function toggleFS(c) {
  if (document.fullscreenElement) return document.exitFullscreen();
  if (c.classList.contains('fs')) { c.classList.remove('fs'); return fsLabel(); }
  if (c.requestFullscreen) c.requestFullscreen().catch(() => { c.classList.add('fs'); fsLabel(); }); else { c.classList.add('fs'); fsLabel(); }
}
function fsText() { document.querySelectorAll('.fsbtn').forEach(b => { const c = b.closest('.card'), on = document.fullscreenElement === c || c.classList.contains('fs'), t = on ? '✕ Exit full screen' : '⤢ Full screen'; if (b.textContent !== t) b.textContent = t; }); }
function fsLabel() { fsText(); window.dispatchEvent(new Event('resize')); }
function addExpand() {
  document.querySelectorAll('#main .card').forEach(c => { if (c.dataset.fx || !c.querySelector('.chartbox, #hmc, [id^="xc-"]')) return; const hd = c.querySelector(':scope > .hd'); if (!hd) return; c.dataset.fx = 1;
    let r = hd.querySelector(':scope > .right'); if (!r) { r = document.createElement('span'); r.className = 'right'; hd.appendChild(r); }
    const b = document.createElement('button'); b.className = 'btn fsbtn'; b.type = 'button'; b.title = 'Open this chart full screen (Esc to exit)'; b.onclick = () => toggleFS(c); r.appendChild(b); });
  fsText();
}
document.addEventListener('fullscreenchange', fsLabel);
document.addEventListener('keydown', e => { if (e.key === 'Escape') document.querySelectorAll('.card.fs').forEach(c => { c.classList.remove('fs'); fsLabel(); }); });
{ let q = 0; new MutationObserver(() => { if (!q) q = requestAnimationFrame(() => { q = 0; addExpand(); }); }).observe(document.getElementById('main'), { childList: true, subtree: true }); }

/* ---------- routing and loop ---------- */
function route() {
  if (!R) return; const h = location.hash.replace(/^#\/?/, ''), [name, arg] = h.split('/');
  const key = name === 'map' ? 'map' : name === 'cot' ? 'positioning' : P[name] ? name : 'overview';
  const m = $('main'); if (page && page.ch) { page.ch.destroy(); page.ch = null; } page = P[key]; page.mount(m, arg); if (page === P[key] && $('main').innerHTML) { try { page.update(); } catch (e) { console.error(e); } }
  sidebar(); window.scrollTo(0, 0);
}
function recompute() { R = LQ.compute(); Z = LQ.confluence(R); }
function update() { recompute(); header(); sidebar(); try { page && page.update(); } catch (e) { console.error(e); } }

let ws = null, lastPaint = 0, wsTries = 0, lastMsg = 0, mid = null, midAt = 0, basis = null, feedName = 'connecting';
const WSX = ['wss://fstream.binance.com/ws/xauusdt@bookTicker', 'wss://fstream.binance.com/stream?streams=xauusdt@bookTicker'], WSP = ['wss://data-stream.binance.vision/ws/paxgusdt@aggTrade', 'wss://stream.binance.com:9443/ws/paxgusdt@aggTrade', 'wss://stream.binance.com:443/ws/paxgusdt@aggTrade'];
const WSH = () => LQ.src() === 'xau' ? WSX : WSP;
function onPrice(p) {
  LQ.tick(p); lastMsg = Date.now(); tickN++; const now = Date.now();
  if (now - lastPaint > 100) { lastPaint = now; const c = LQ.S.m5.bars.at(-1).c; $('px').textContent = money(c); if (lastPx != null) $('px').style.color = c > lastPx ? '#5fe39a' : c < lastPx ? '#ff8a8a' : ''; lastPx = c; if (page && page.ch) page.ch.live(); }
}
// when the trade stream is down or quiet, poll the last price every 3 seconds so the chart keeps moving
setInterval(async () => { if (!R || Date.now() - lastMsg < 8000) return; try { const x = LQ.src() === 'xau'; const r = await fetch(x ? 'https://fapi.binance.com/fapi/v1/premiumIndex?symbol=XAUUSDT' : 'https://data-api.binance.vision/api/v3/ticker/price?symbol=PAXGUSDT', { cache: 'no-store' }); const j = await r.json(), px = +(x ? j.indexPrice : j.price); if (px > 0) { onPrice(px); } } catch (e) { } }, 3000);
async function measureBasis() {
  if (LQ.src() !== 'xau') return;
  try {
    const pi = await fetch('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=XAUUSDT', { cache: 'no-store' }).then(r => r.json()), ix = +pi.indexPrice;
    if (!(ix > 0)) return;
    // basis = the perpetual's live mid (from the stream) minus the spot index; falls back to mark minus index
    const ref = mid != null && Date.now() - midAt < 3000 ? mid : +pi.markPrice, x = ref - ix;
    if (isFinite(x) && Math.abs(x) < 50) basis = basis == null ? x : basis * .6 + x * .4;
    if (mid == null || Date.now() - lastMsg > 5000) onPrice(ix);
  } catch (e) { }
}
setInterval(measureBasis, 2000);
// tick counter for the badge, so it is visible whether real-time ticks arrive
let tickN = 0;
setInterval(() => { const n = tickN; tickN = 0; const el = $('live'); if (!el) return; const fast = n >= 3, col = fast ? '#5fe39a' : n ? '#f5c542' : '#f06464';
  el.innerHTML = `<span class="dot" style="background:${col}"></span>${fast ? 'Live' : n ? 'Slow' : 'No ticks'} · ${n}/s${LQ.src() === 'xau' ? '' : ' · PAXG'}`; el.title = `${n} price updates in the last second · feed: ${feedName}`; }, 1000);

function openWS() {
  try { ws = new WebSocket(WSH()[wsTries % WSH().length]); } catch (e) { wsTries++; return setTimeout(openWS, 3000); }
  ws.onmessage = ev => { const m = JSON.parse(ev.data), j = m.data || m; let p;
    // XAU: the perpetual's best bid/ask (every change, many times a second) minus its basis to the spot index,
    // so the candle moves on every quote but stays on the spot price. The basis is re-measured every 2 seconds.
    if (j.e === 'bookTicker') { mid = (+j.b + +j.a) / 2; midAt = Date.now(); if (basis == null) return; p = mid - basis; }
    else p = +j.p; if (!isFinite(p)) return; onPrice(p); };
  ws.onopen = () => { wsTries = 0; feedName = ws.url.replace(/^wss:\/\/([^/]+).*?(\w+@\w+).*$/, '$1 $2'); };
  ws.onclose = () => { wsTries++; setTimeout(openWS, Math.min(20e3, 2e3 * Math.ceil(wsTries / WSH().length))); };
  ws.onerror = () => { try { ws.close(); } catch (e) { } };
}
$('theme').onclick = () => { const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = t; localStorage.setItem('lq-theme', t); themeLabel(); route(); };
const themeLabel = () => { $('theme').textContent = document.documentElement.dataset.theme === 'dark' ? 'Light mode' : 'Dark mode'; }; themeLabel();
document.addEventListener('mousemove', e => {
  const t = e.target.closest && e.target.closest('[data-tip]'), tip = $('tip');
  if (t) { tip.textContent = t.dataset.tip; tip.style.display = 'block'; tip.style.left = e.clientX + 12 + 'px'; tip.style.top = e.clientY + 12 + 'px'; return; }
  if (e.target.id === 'cothit' && window.__cot) { const { C, xs } = window.__cot, svg = e.target.ownerSVGElement, pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; const x = pt.matrixTransform(svg.getScreenCTM().inverse()).x;
    let i = 0, bd = Infinity; C.forEach((_, j) => { const d = Math.abs(xs(j) - x); if (d < bd) { bd = d; i = j; } }); const r = C[i], l = svg.querySelector('#cotx'); l.setAttribute('x1', xs(i)); l.setAttribute('x2', xs(i)); l.style.display = '';
    tip.innerHTML = `${r.d} · net <b>${sg(r.net)}</b> · ${pc(r.pct)} pct`; tip.style.display = 'block'; tip.style.left = e.clientX + 12 + 'px'; tip.style.top = e.clientY + 12 + 'px'; return; }
  tip.style.display = 'none';
});
window.addEventListener('hashchange', route);
function calText() { const o = LQ.userOff(), m = calMode(); $('calnow').innerHTML = (LQ.src() !== 'xau' ? 'Not available in fallback mode.' : (o ? `Adjusted by <b>${o > 0 ? '+' : '−'}$${money(Math.abs(o))}</b> (${Math.round(Math.abs(o) * 10)} pips) from the Binance spot index.` : 'Showing the raw spot index.') + (m === 'manual' ? ' Manual adjustment; Reset to go back to auto.' : m === 'auto' && autoStat ? ' ' + autoStat : '')); $('calbtn').textContent = m === 'manual' ? `Broker ${o >= 0 ? '+' : '−'}${Math.abs(o).toFixed(2)}` : o ? 'Spot: auto' : 'Match broker'; }
$('calbtn').onclick = () => { const p = $('calpop'); p.hidden = !p.hidden; if (!p.hidden && R) { $('calin').value = R.c.toFixed(2); $('calin').focus(); $('calin').select(); } calText(); };
$('calclose').onclick = () => { $('calpop').hidden = true; };
const applyCal = (o, auto) => { if (!auto) localStorage.setItem('lq-calmode', o ? 'manual' : 'auto'); if (!LQ.setUserOff(o)) return; update(); if (page && page.ch) page.ch.live(); calText(); };
$('calsave').onclick = () => { const v = +$('calin').value; if (!(v > 0) || !R) return; const base = LQ.S.m5.bars.at(-1).c - LQ.userOff(), o = +(v - base).toFixed(2); if (Math.abs(o) > 50) { $('calnow').textContent = 'That is more than $50 away from spot. Check the number.'; return; } applyCal(o); };
$('calin').addEventListener('keydown', e => { if (e.key === 'Enter') $('calsave').click(); });
$('calreset').onclick = () => { oaStop(); applyCal(0); setTimeout(autoTick, 300); };
// Auto-match to a bank/FX-dealer spot quote (Swissquote public quotes, close to OANDA) unless the user set a manual
// adjustment or connected OANDA. Calibration mode is kept in the browser: auto (default), manual, oanda.
const calMode = () => localStorage.getItem('lq-calmode') || 'auto';
let autoStat = '';
async function autoTick() {
  if (calMode() !== 'auto' || (typeof OA !== 'undefined' && OA) || !R || LQ.src() !== 'xau') return;
  try {
    const j = await (await fetch('https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD', { cache: 'no-store' })).json();
    const mids = []; for (const q of j || []) for (const s of q.spreadProfilePrices || []) if (+s.bid > 0 && +s.ask > 0) mids.push((+s.bid + +s.ask) / 2);
    if (!mids.length) throw new Error('no quote'); mids.sort((a, b) => a - b); const mid = mids[mids.length >> 1];
    const base = LQ.S.m5.bars.at(-1).c - LQ.userOff(), o = +(mid - base).toFixed(2);
    if (Math.abs(o) <= 20 && Math.abs(o - LQ.userOff()) >= .3) applyCal(o, true);
    autoStat = `Auto-matched to dealer spot (Swissquote ${money(mid)}), usually within a few cents of OANDA.`; calText();
  } catch (e) { autoStat = 'Auto-match source not reachable from this browser; use Match below.'; calText(); }
}
setInterval(autoTick, 10000);
// diagnostics: click the Live badge to see which feeds work in this browser
$('live').style.cursor = 'pointer';
$('live').onclick = async () => {
  const box = $('calpop'); box.hidden = false;
  const t = async (n, u) => { const t0 = performance.now(); try { const r = await fetch(u, { cache: 'no-store' }); return `${n}: ${r.ok ? 'OK' : 'HTTP ' + r.status} (${Math.round(performance.now() - t0)} ms)`; } catch (e) { return `${n}: BLOCKED`; } };
  const wsT = u => new Promise(res => { let n = 0; try { const w = new WebSocket(u); w.onmessage = () => n++; setTimeout(() => { try { w.close(); } catch (e) { } res(n); }, 3000); w.onerror = () => res(-1); } catch (e) { res(-1); } });
  $('calnow').innerHTML = 'Checking feeds…';
  const [a, b, c, d, w1, w2] = await Promise.all([t('Binance spot index', 'https://fapi.binance.com/fapi/v1/premiumIndex?symbol=XAUUSDT'), t('Binance candles', 'https://data-api.binance.vision/api/v3/ping'), t('Swissquote (auto-match)', 'https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD'), t('Site data', 'data/flows.json'),
    wsT('wss://fstream.binance.com/ws/xauusdt@bookTicker'), wsT('wss://data-stream.binance.vision/ws/paxgusdt@aggTrade')]);
  const ws = (n, x) => `${n}: ${x < 0 ? 'BLOCKED' : x + ' msgs in 3 s'}`;
  $('calnow').innerHTML = `<b>Feed check</b> (screenshot this if prices look wrong)<br>Source: ${LQ.src() === 'xau' ? 'XAU spot index' : 'PAXG fallback'} · basis ${basis == null ? 'not measured' : basis.toFixed(2)} · adjustment ${LQ.userOff().toFixed(2)} (${calMode()})<br>${[a, b, c, d, ws('Live ticks (XAU)', w1), ws('Live ticks (PAXG)', w2)].join('<br>')}<br>${esc(autoStat)}`;
};
// OANDA auto-match: every 5 s compare OANDA's XAU_USD mid with the spot index and keep the offset in step
let OA = null; try { OA = JSON.parse(localStorage.getItem('lq-oanda') || 'null'); } catch (e) { }
const oaHost = env => env === 'live' ? 'https://api-fxtrade.oanda.com' : 'https://api-fxpractice.oanda.com';
async function oaTick() {
  if (!OA || !R || LQ.src() !== 'xau') return; const H = { headers: { Authorization: 'Bearer ' + OA.tok } }, host = oaHost(OA.env);
  try {
    if (!OA.acct) { const j = await (await fetch(host + '/v3/accounts', H)).json(); if (!j.accounts || !j.accounts.length) throw new Error(j.errorMessage || 'no account for this token'); OA.acct = j.accounts[0].id; localStorage.setItem('lq-oanda', JSON.stringify(OA)); }
    const r = await fetch(`${host}/v3/accounts/${OA.acct}/pricing?instruments=XAU_USD`, H), j = await r.json(); if (!r.ok) throw new Error(j.errorMessage || 'HTTP ' + r.status);
    const q = j.prices && j.prices[0]; if (!q) throw new Error('no XAU_USD price'); const mid = (+q.bids[0].price + +q.asks[0].price) / 2, base = LQ.S.m5.bars.at(-1).c - LQ.userOff(), o = +(mid - base).toFixed(2);
    if (Math.abs(o) <= 50 && Math.abs(o - LQ.userOff()) >= .1) applyCal(o, true);
    $('oastat').innerHTML = `<span class="up">On</span> · OANDA ${money(mid)} · adjustment ${o >= 0 ? '+' : '−'}$${money(Math.abs(o))}`;
  } catch (e) { $('oastat').innerHTML = `<span class="dn">Could not reach OANDA:</span> ${esc(e.message || e)}. ${/fetch/i.test(String(e.message)) ? 'OANDA may block requests from websites; use the manual Match above instead.' : ''}`; }
}
function oaStop() { OA = null; localStorage.setItem('lq-oanda', 'null'); $('oastat').textContent = 'Off'; }
$('oasave').onclick = () => { const tok = $('oatok').value.trim(); if (!tok) return; OA = { tok, env: $('oaenv').value }; localStorage.setItem('lq-oanda', JSON.stringify(OA)); $('oatok').value = ''; $('oastat').textContent = 'Connecting…'; oaTick(); };
$('oaoff').onclick = oaStop;
if (OA) $('oastat').textContent = 'On'; setInterval(oaTick, 5000);


LQ.boot(f => { const b = $('lbar'); if (b) b.style.width = Math.round(f * 100) + '%'; }).then(() => {
  recompute(); header(); route(); openWS(); calText(); LQ.loadF15(() => { update(); LQ.loadM1Hist(() => update()); }); setTimeout(autoTick, 1500); window.HM && HM.start();
  setInterval(update, 5000);
  // coming back to the tab (or waking the laptop): pull the missed candles at once so every level is rebuilt on fresh data
  document.addEventListener('visibilitychange', () => { if (!document.hidden) LQ.refresh().then(update).catch(() => { }); });
  setInterval(() => LQ.refresh().catch(() => { $('live').innerHTML = '<span class="dot" style="background:#f06464"></span>Reconnecting'; }), 30e3);
  setInterval(() => LQ.spot(), 60e3);
  setInterval(() => LQ.loadFlows(), 15 * 60e3);
}).catch(e => { $('main').innerHTML = `<div class="load"><div><b>Could not load gold prices.</b><br><span class="note">${esc(e.message || e)}. The Binance market-data feed may be blocked on this network; try another network or a VPN.</span></div></div>`; });
})();
