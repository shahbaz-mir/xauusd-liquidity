/* Hourly AMD (ICT Power of 3) inside every 1h candle, on its 60 one-minute candles.
   Accumulation = the first 10 minutes of the hour (their high and low).
   Manipulation = between minute 10 and 30, price runs one side of that range (the Judas swing) and a 1m candle closes back inside.
   Distribution = the read: the next draw on liquidity is the other side. Ran the high → sellside (target the range low);
   ran the low → buyside (target the range high). Invalid past the manipulation extreme.
   No read when both sides go in one candle, price runs a full range away, or nothing is swept by minute 30. */
(() => {
const { P, ptitle, money, $ } = window.LQUI;
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const M1 = 6e4, H = 36e5, ACC = 10, MEND = 30;
const hm = t => { const p = LQ.ny(t); return String(p.h).padStart(2, '0') + ':' + String(p.mi).padStart(2, '0'); };
const nyTime = t => { const p = LQ.ny(t); return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) / 1000; };
// One-year test on PAXG 1m candles (10 Dec 2025 to 10 Dec 2026), same rules. Older = first 60% of reads, newer = last 40%.
// "chance" = how often a random walk reaches the target before the stop from the same distances: stop / (stop + target).
const YEAR = { from: '10 Dec 2025', split: '14 Jul 2026', to: '10 Dec 2026', hours: 8759, reads: 4949, rows: [
  ['Draw reached: the other edge of the range is hit before the manipulation extreme', ['33.6%', '29.3%', 2882], ['34.2%', '29.5%', 1929]],
  ['Draw reached: the previous hour\'s high/low on that side is hit first', ['18.7%', '16.7%', 2208], ['18.2%', '16.7%', 1469]],
  ['1:1 bracket from the entry (stop at the manipulation extreme)', ['51.5%', '50%', 2951], ['52.3%', '50%', 1969]],
  ['Hour closes beyond the entry in the predicted direction', ['50.6%', '50%', 2969], ['50.3%', '50%', 1980]]] };

function race(rest, d, tg, sl) { for (const b of rest) { const s = d > 0 ? b.l <= sl : b.h >= sl, w = d > 0 ? b.h >= tg : b.l <= tg; if (s) return { win: false, t: b.t }; if (w) return { win: true, t: b.t }; } return null; }
// read one hour. bars = its 1m candles (the forming one last if live); next = the next hour's candles, for judging
function readHour(t, bars, now, next) {
  const r = { t }; const closed = b => b.t + M1 <= now;
  if (bars.length) { const a = bars.slice(0, ACC); r.ah = Math.max(...a.map(b => b.h)); r.al = Math.min(...a.map(b => b.l)); }
  if (bars.length < ACC || !closed(bars[ACC - 1])) { r.phase = 'acc'; return r; }
  const rng = r.ah - r.al; r.phase = 'wait'; let side = 0, ext = null;
  for (let i = ACC; i < Math.min(MEND, bars.length); i++) {
    const b = bars[i];
    if (!side) { if (b.h > r.ah && b.l < r.al) { r.phase = 'none'; r.why = 'both sides of the range taken in one candle'; return r; } if (b.h > r.ah) { side = 1; ext = b.h; } else if (b.l < r.al) { side = -1; ext = b.l; } if (side) { r.mt = b.t; r.side = side; } }
    if (side) { ext = side > 0 ? Math.max(ext, b.h) : Math.min(ext, b.l); r.ext = ext; r.phase = 'manip'; if (!closed(b)) return r;
      if (side > 0 ? b.c < r.ah : b.c > r.al) { r.phase = 'dist'; r.d = -side; r.e = b.c; r.et = b.t + M1; r.tg = side > 0 ? r.al : r.ah; break; }
      if (side > 0 ? b.c > r.ah + rng : b.c < r.al - rng) { r.phase = 'none'; r.why = `ran a full range ${side > 0 ? 'up' : 'down'}: a real move, not a fake-out`; return r; } }
  }
  if (r.phase !== 'dist') { if (bars.length >= MEND && closed(bars[MEND - 1])) { r.phase = 'none'; r.why = side ? 'swept but no 1m close back inside by minute 30' : 'no sweep by minute 30'; } return r; }
  const rest = bars.filter(b => b.t >= r.et && closed(b)).concat((next || []).filter(closed)), S = Math.abs(r.e - r.ext), T = Math.abs(r.tg - r.e);
  r.ch = T > 0 && (r.d > 0 ? r.tg > r.e : r.tg < r.e) ? S / (S + T) : null; // already past the target at entry: not scored
  r.res = r.ch != null ? race(rest, r.d, r.tg, r.ext) : null;
  const hzOver = (next && next.length >= 60 && closed(next[59])) || false;
  if (r.res || hzOver) r.phase = 'done';
  if (bars.length === 60 && closed(bars[59])) { r.close = bars[59].c; r.cw = r.d > 0 ? r.close > r.e : r.close < r.e; }
  return r;
}
function m1bars() { const m = new Map(), H1 = LQ.m1h && LQ.m1h(); if (H1) for (const b of H1.bars) m.set(b.t, b); if (LQ.S.m1) for (const b of LQ.S.m1.bars) m.set(b.t, b); return [...m.values()].sort((a, b) => a.t - b.t); }
function hours() {
  const B = m1bars(), now = Date.now(), m = new Map();
  for (const b of B) { const k = Math.floor(b.t / H) * H; if (!m.has(k)) m.set(k, []); m.get(k).push(b); }
  const out = []; for (const k of [...m.keys()].sort((a, b) => a - b)) { const v = m.get(k); if (v[0].t !== k || (v.length < 55 && k + H < now)) continue; out.push(readHour(k, v, now, m.get(k + H))); }
  return { L: out, n: B.length };
}
// the next untaken liquidity beyond the range edge on the predicted side, from the liquidity maps
function beyond(r) { const R = LQUI.R(); if (!R || !r.d) return null; const L = R.levels.filter(l => l.live && l.map !== 'ob' && (r.d > 0 ? l.p > r.tg : l.p < r.tg)).sort((a, b) => r.d > 0 ? a.p - b.p : b.p - a.p); return L[0] || null; }
const dol = d => d > 0 ? '<span class="up" style="font-weight:700">Buyside ▲</span>' : '<span class="dn" style="font-weight:700">Sellside ▼</span>';
function phaseHTML(r) {
  if (r.phase === 'acc') return `<b>Accumulation</b>: the first 10 one-minute candles are building the range${r.ah ? ` (${money(r.al)} to ${money(r.ah)} so far)` : ''}. The read starts at ${hm(r.t + ACC * M1)} New York.`;
  if (r.phase === 'wait') return `<b>Waiting for manipulation</b>: range ${money(r.al)} to ${money(r.ah)}. Watching for a run above ${money(r.ah)} (buyside grab) or below ${money(r.al)} (sellside grab) until ${hm(r.t + MEND * M1)}.`;
  if (r.phase === 'manip') return `<b>Manipulation in progress</b>: price ran ${r.side > 0 ? 'the buyside above the range high' : 'the sellside below the range low'} (extreme ${money(r.ext)}). A 1m close back ${r.side > 0 ? `below ${money(r.ah)}` : `above ${money(r.al)}`} makes the next draw <b>${r.side > 0 ? 'sellside' : 'buyside'}</b>.`;
  if (r.phase === 'none') return `<b>No read this hour</b>: ${esc(r.why || '')}.`;
  const nx = beyond(r);
  return `<b>Distribution</b>: price ran the ${r.d > 0 ? 'sellside' : 'buyside'} (to ${money(r.ext)}) and closed back inside at ${hm(r.et)}, so the next draw on liquidity is ${dol(r.d)}. First target ${money(r.tg)} (other edge of the range)${nx ? `, then ${esc(nx.short)} at ${money(nx.p)}` : ''}. Invalid ${r.d > 0 ? 'below' : 'above'} ${money(r.ext)}.${r.res ? (r.res.win ? ` <span class="up">Target reached at ${hm(r.res.t)}.</span>` : ` <span class="dn">Invalidated at ${hm(r.res.t)}.</span>`) : ''}`;
}
function resTxt(r) {
  if (r.d && r.res) return r.res.win ? `<span class="up" style="font-weight:700">Reached</span> <span class="faint">${hm(r.res.t)}</span>` : `<span class="dn" style="font-weight:700">Invalidated</span> <span class="faint">${hm(r.res.t)}</span>`;
  if (r.d && r.ch == null) return '<span class="faint">already past target</span>';
  if (r.d && r.phase === 'done') return '<span class="faint">neither in 2 hours</span>';
  if (r.d) return '<span class="faint">running</span>'; if (r.phase === 'none') return '<span class="faint">no read</span>'; return '<span class="faint">—</span>';
}

P.amd = {
  mount(m) {
    m.innerHTML = ptitle('Hourly AMD: next draw on liquidity', 'ICT\'s accumulation, manipulation and distribution inside every 1h candle, read on its 60 one-minute candles. The first 10 minutes set a range, a fake-out grabs one side, and the next draw on liquidity is the other side: buyside or sellside.') +
      '<div class="card" style="border-color:var(--f-positioning)"><div class="bd note"><b>A read, not a trade signal.</b> On one year of 1m data the predicted draw was reached about 34% of the time, against about 29% you would expect by chance from the same distances. That small edge held on older and on newer data, but it is only 4 to 5 points, and the 1:1 bracket was 52%, so it is not enough to trade on its own.</div></div>' +
      '<div class="card"><div class="hd"><h3>This hour</h3><span class="sub" id="asub"></span></div><div class="bd" id="anow"></div></div>' +
      '<div class="card"><div class="hd"><h3>XAU/USD 1m with the hourly ranges</h3><span class="sub">grey lines = accumulation range · arrows = predicted draw (green reached, red invalidated)</span></div><div class="bd flush"><div id="ach" style="height:440px;position:relative"></div></div></div>' +
      '<div class="card"><div class="hd"><h3>Honest test</h3><span class="sub">outcome measured from the entry, never from the hour open</span></div><div class="bd flush" id="atest"></div></div>' +
      '<div class="card"><div class="hd"><h3>Every hour, most recent first</h3><span class="sub" id="hsub"></span></div><div class="bd flush" id="ahist"></div></div>' +
      `<div class="card"><div class="hd"><h3>The rules</h3></div><div class="bd note"><b>Accumulation:</b> high and low of the first 10 one-minute candles of the hour.<br><b>Manipulation:</b> between minute 10 and 30, price trades beyond one side of that range (grabbing buyside above or sellside below), then a 1m candle closes back inside.<br><b>Distribution / next draw:</b> the other side. Grabbed buyside → next draw is <b>sellside</b>, first target the range low. Grabbed sellside → next draw is <b>buyside</b>, first target the range high. After that the page names the next untaken liquidity level on the same side from the liquidity maps. Invalid if price goes back past the manipulation extreme.<br><b>No read</b> when both sides are taken in one candle, when price runs a full range away (a real move, not a fake-out), or when nothing is swept by minute 30.<br><b>Judged</b> over the rest of the hour and the next hour: reached means the target traded before the invalidation level.</div></div>`;
    this.chart = null; LQ.loadM1Hist(() => this.update && $('anow') && this.update());
  },
  destroy() { if (this.chart) try { this.chart.remove(); } catch (e) { } this.chart = null; },
  update() {
    if (!$('anow')) return this.destroy(); const { L, n } = hours(); if (!L.length) { $('anow').innerHTML = '<div class="empty">Loading 1m candles…</div>'; return; }
    const cur = L.at(-1), mins = Math.floor((Date.now() - cur.t) / 6e4), nx = beyond(cur);
    $('asub').textContent = `${hm(cur.t)} New York candle · minute ${Math.min(59, mins)} of 60`;
    const st = { acc: 'Accumulation', wait: 'Waiting', manip: 'Manipulation', dist: 'Distribution', done: 'Distribution', none: 'No read' }[cur.phase];
    $('anow').innerHTML = `<div class="kpis" style="margin-bottom:10px">${[['Phase', st, ''], ['Range (first 10m)', cur.ah ? `$${money(cur.ah - cur.al)} wide` : '—', cur.ah ? `${money(cur.al)} – ${money(cur.ah)}` : ''], ['Next draw on liquidity', cur.d ? dol(cur.d) : cur.phase === 'manip' ? `<span class="faint">forming</span>` : '—', cur.d ? `from ${money(cur.e)}` : ''], ['Target / invalid', cur.d ? `${money(cur.tg)} / ${money(cur.ext)}` : '—', cur.d && nx ? `then ${esc(nx.short)} ${money(nx.p)}` : '']].map(([l, v, s]) => `<div class="kpi"><div class="l">${l}</div><div class="v num" style="font-size:16px;white-space:nowrap">${v}</div><div class="s">${s}</div></div>`).join('')}</div><div>${phaseHTML(cur)}</div>`;
    // test table
    const sc = L.filter(r => r.d && r.res), w = sc.filter(r => r.res.win).length, chs = sc.length ? sc.reduce((s, r) => s + r.ch, 0) / sc.length : 0, cl = L.filter(r => r.d && r.cw != null), cw = cl.filter(r => r.cw).length;
    const pc = (a, b) => b ? (100 * a / b).toFixed(1) + '%' : '—', cell = x => `<td class="r num"><b>${x[0]}</b> <span class="faint">vs ${x[1]} chance · ${x[2]}</span></td>`;
    const live = [`<td class="r num"><b>${pc(w, sc.length)}</b> <span class="faint">vs ${sc.length ? (100 * chs).toFixed(1) + '%' : '—'} chance · ${sc.length}</span></td>`, '<td class="r num faint">—</td>', '<td class="r num faint">—</td>', `<td class="r num"><b>${pc(cw, cl.length)}</b> <span class="faint">vs 50% · ${cl.length}</span></td>`];
    $('atest').innerHTML = `<table class="t"><thead><tr><th>Measure</th><th class="r">Older year data<div class="faint" style="font-weight:600">${YEAR.from} – ${YEAR.split}</div></th><th class="r">Newer year data<div class="faint" style="font-weight:600">${YEAR.split} – ${YEAR.to}</div></th><th class="r">Loaded in this page<div class="faint" style="font-weight:600">last ${Math.round(n / 1440)} days of 1m</div></th></tr></thead><tbody>${YEAR.rows.map((x, i) => `<tr><td>${x[0]}</td>${cell(x[1])}${cell(x[2])}${live[i]}</tr>`).join('')}</tbody></table>
      <div class="note" style="padding:10px 16px">A read appeared in ${YEAR.reads} of ${YEAR.hours} hours (a bit over half). "Chance" is what a random walk would score from the same distances (stop distance ÷ stop + target distance), so a far target has a low chance on its own. The first row beats chance by about 4 to 5 points on both halves of the year; the previous-hour target and the hour close are no better than chance. Other range lengths were tried (15, 20 and 30 minutes, and requiring the fake-out to take the previous hour's high or low): 10 minutes was the best, the others gave 1 to 4 points over chance. The year test uses PAXG candles; the live page uses the XAU/USD index.</div>`;
    $('hsub').textContent = `${sc.length} judged reads in the loaded candles · times in New York`;
    $('ahist').innerHTML = `<table class="t"><thead><tr><th>Hour</th><th class="r">Range (first 10m)</th><th>Manipulation</th><th>Next draw</th><th class="r">Target / invalid</th><th>Result</th></tr></thead><tbody>${L.slice().reverse().slice(0, 72).map(r => `<tr class="${r.phase === 'none' ? 'dim' : ''}"><td class="num">${(() => { const p = LQ.ny(r.t); return `${p.m}/${p.d} ${hm(r.t)}`; })()}</td><td class="r num">${r.ah ? `${money(r.al)} – ${money(r.ah)}` : '—'}</td><td>${r.side ? `grabbed ${r.side > 0 ? 'buyside' : 'sellside'} → ${money(r.ext)}` : r.phase === 'none' ? esc(r.why || '') : '—'}</td><td>${r.d ? `${dol(r.d)} <span class="faint">${hm(r.et)} from ${money(r.e)}</span>` : '—'}</td><td class="r num">${r.d ? `${money(r.tg)} / ${money(r.ext)}` : '—'}</td><td>${resTxt(r)}</td></tr>`).join('')}</tbody></table>`;
    this.draw(L);
  },
  draw(L) {
    const el = $('ach'); if (!el || !window.LightweightCharts) return;
    if (!this.chart) {
      this.chart = LightweightCharts.createChart(el, { autoSize: true, layout: { background: { color: 'transparent' }, textColor: css('--ink2'), fontSize: 11 }, grid: { vertLines: { visible: false }, horzLines: { color: css('--line2') } }, rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, timeVisible: true } });
      this.cs = this.chart.addCandlestickSeries({ upColor: css('--up'), downColor: css('--dn'), wickUpColor: css('--up'), wickDownColor: css('--dn'), borderVisible: false });
      this.pool = []; this.fit = true;
    }
    const B = m1bars().slice(-720); if (!B.length) return; const t0 = B[0].t, tN = B.at(-1).t;
    this.cs.setData(B.map(b => ({ time: nyTime(b.t), open: b.o, high: b.h, low: b.l, close: b.c })));
    // one short line pair per hour (a line series would join the hours together)
    this.pool = this.pool || []; const ln = { color: css('--ink3'), lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }; let u = 0;
    for (const r of L) { if (r.t < t0 || !r.ah) continue; const end = Math.min(r.t + 59 * M1, tN), pts = v => { const a = []; for (let t = r.t; t <= end; t += M1) a.push({ time: nyTime(t), value: v }); return a; };
      if (!this.pool[u]) this.pool[u] = [this.chart.addLineSeries(ln), this.chart.addLineSeries(ln)]; this.pool[u][0].setData(pts(r.ah)); this.pool[u][1].setData(pts(r.al)); u++; }
    for (; u < this.pool.length; u++) { this.pool[u][0].setData([]); this.pool[u][1].setData([]); }
    this.cs.setMarkers(L.filter(r => r.d && r.t >= t0).map(r => ({ time: nyTime(r.et - M1), position: r.d > 0 ? 'belowBar' : 'aboveBar', color: r.res ? (r.res.win ? css('--up') : css('--dn')) : css('--accent'), shape: r.d > 0 ? 'arrowUp' : 'arrowDown', text: r.d > 0 ? 'BSL' : 'SSL' })));
    (this.pl || []).forEach(p => this.cs.removePriceLine(p)); this.pl = []; const cur = L.at(-1);
    if (cur.d && !cur.res) { this.pl.push(this.cs.createPriceLine({ price: cur.tg, color: css('--accent'), lineWidth: 2, lineStyle: 2, title: `${cur.d > 0 ? 'Buyside' : 'Sellside'} draw` })); this.pl.push(this.cs.createPriceLine({ price: cur.ext, color: css('--dn'), lineWidth: 1, lineStyle: 2, title: 'invalid' })); const nx = beyond(cur); if (nx) this.pl.push(this.cs.createPriceLine({ price: nx.p, color: css('--accent'), lineWidth: 1, lineStyle: 1, title: nx.short })); }
    if (this.fit) { this.chart.timeScale().setVisibleLogicalRange({ from: B.length - 180, to: B.length + 5 }); this.fit = false; }
  }
};
})();
