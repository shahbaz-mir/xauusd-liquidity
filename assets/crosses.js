/* Gold in four currencies: XAUUSD, XAUEUR, XAUGBP, XAUJPY.
   Crosses are built from the XAU/USD spot index (15m) and FX rates: EUR/USD from Binance (EURUSDT), GBP/USD and USD/JPY from
   Kraken's public candles (EUR falls back to Kraken too). Cross high/low use the FX mid of the same 15 minutes: close enough
   for liquidity levels, not tick-exact. The point is SMT divergence: which pair takes a level and which fails to. */
(() => {
const { P, ptitle, money, $ } = window.LQUI;
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const M15 = 15 * 6e4, H = 36e5, DAY = 864e5;
const PAIRS = [
  { id: 'XAUUSD', ccy: 'USD', dp: 2, fx: null },
  { id: 'XAUEUR', ccy: 'EUR', dp: 2, fx: { op: 'div', binance: 'EURUSDT', kraken: 'EURUSD' } },
  { id: 'XAUGBP', ccy: 'GBP', dp: 2, fx: { op: 'div', kraken: 'GBPUSD' } },
  { id: 'XAUJPY', ccy: 'JPY', dp: 0, fx: { op: 'mul', kraken: 'USDJPY' } },
];
const FX = {}; let fxAt = 0, fxBusy = false;
async function binance15(sym) { const r = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=15m&limit=1000`); if (!r.ok) throw 0; return (await r.json()).map(a => ({ t: +a[0], o: +a[1], h: +a[2], l: +a[3], c: +a[4] })); }
async function kraken15(pair) { const r = await fetch(`https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=15`); if (!r.ok) throw 0; const j = await r.json(); if (j.error && j.error.length) throw 0; const k = Object.keys(j.result).find(x => x !== 'last'); return j.result[k].map(a => ({ t: a[0] * 1000, o: +a[1], h: +a[2], l: +a[3], c: +a[4] })); }
async function loadFX(force) {
  if (fxBusy || (!force && Date.now() - fxAt < 60e3)) return; fxBusy = true;
  await Promise.all(PAIRS.filter(p => p.fx).map(async p => { const f = p.fx; let b = null, src = '';
    if (f.binance) try { b = await binance15(f.binance); src = 'Binance ' + f.binance; } catch (e) { }
    if (!b) try { b = await kraken15(f.kraken); src = 'Kraken ' + f.kraken; } catch (e) { }
    if (b && b.length) FX[p.id] = { bars: b, src, map: new Map(b.map(x => [x.t, x])) }; else if (!FX[p.id]) FX[p.id] = { err: true }; }));
  fxAt = Date.now(); fxBusy = false;
}
// cross candles from the XAU/USD 15m candles and the FX candles of the same time (last FX close carried over gaps)
function crossBars(p) {
  const X = LQ.S.m15.bars; if (!p.fx) return X; const F = FX[p.id]; if (!F || !F.bars) return null; const out = []; let last = null;
  const f0 = F.bars[0].t; for (const x of X) { if (x.t < f0) continue; const f = F.map.get(x.t) || last; if (!f) continue; if (F.map.get(x.t)) last = F.map.get(x.t);
    const m = (f.o + f.c) / 2, cv = v => p.fx.op === 'div' ? v / m : v * m, fo = p.fx.op === 'div' ? x.o / f.o : x.o * f.o, fc = p.fx.op === 'div' ? x.c / f.c : x.c * f.c;
    out.push({ t: x.t, o: fo, c: fc, h: Math.max(cv(x.h), fo, fc), l: Math.min(cv(x.l), fo, fc) }); }
  // the live candle: latest XAU price over the latest FX close
  return out;
}
/* ---------- New York time helpers ---------- */
function zoned(y, m, d, h) { const g = Date.UTC(y, m - 1, d, h), f = t => { const p = LQ.ny(t); return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Math.floor(t / 6e4) * 6e4; }; return g - f(g - f(g)); }
function tradeDayOf(T) { const p = LQ.ny(T); let d = Date.UTC(p.y, p.m - 1, p.d); if (p.h >= 18) d += DAY; while ([0, 6].includes(new Date(d).getUTCDay())) d += DAY; return d; }
const atNY = (d, h) => { const q = new Date(d); return zoned(q.getUTCFullYear(), q.getUTCMonth() + 1, q.getUTCDate(), h); };
const prevTD = d => { do d -= DAY; while ([0, 6].includes(new Date(d).getUTCDay())); return d; };
function aggB(B, a, b) { if (!B.length || B[0].t > a) return null; let h = -Infinity, l = Infinity, n = 0, th = 0, tl = 0; for (const x of B) { if (x.t < a || x.t >= b) continue; if (x.h > h) { h = x.h; th = x.t; } if (x.l < l) { l = x.l; tl = x.t; } n++; } return n ? { h, l, th, tl } : null; }
function atrOf(B) { const n = Math.min(B.length - 1, 96); if (n < 10) return NaN; let s = 0; for (let i = B.length - n; i < B.length; i++) s += Math.max(B[i].h - B[i].l, Math.abs(B[i].h - B[i - 1].c), Math.abs(B[i].l - B[i - 1].c)); return s / n * 2; } // ~1h ATR from 15m
// first time after t0 that price traded through p
function takeOf(B, p, side, t0) { for (const x of B) { if (x.t < t0) continue; if (side > 0 ? x.h > p : x.l < p) return { t: x.t, swept: side > 0 ? x.c < p : x.c > p }; } return null; }

const KINDS = [['PWH', 'Previous week high', 1], ['PWL', 'Previous week low', -1], ['PDH', 'Previous day high', 1], ['PDL', 'Previous day low', -1], ['AsH', 'Asian high', 1], ['AsL', 'Asian low', -1], ['LdH', 'London high', 1], ['LdL', 'London low', -1], ['SH', 'Last 1h swing high', 1], ['SL', 'Last 1h swing low', -1], ['EQH', '1h equal highs', 1], ['EQL', '1h equal lows', -1]];
function levelsOf(B, T) {
  if (!B || B.length < 200) return null; const k = tradeDayOf(T), pk = prevTD(k), so = atNY(k - DAY, 18), a = atrOf(B), L = {};
  const wd = new Date(k).getUTCDay(), wk0 = k - ((wd + 6) % 7) * DAY, pw = aggB(B, atNY(wk0 - 8 * DAY, 18), atNY(wk0 - 3 * DAY, 17));
  const pd = aggB(B, atNY(pk - DAY, 18), atNY(pk, 17)), as = T > atNY(k, 0) ? aggB(B, atNY(k - DAY, 20), atNY(k, 0)) : null, ld = T > atNY(k, 5) ? aggB(B, atNY(k, 2), atNY(k, 5)) : null;
  const set = (id, p, t0, tf) => { if (p == null || !isFinite(p)) return; const side = KINDS.find(x => x[0] === id)[2], tk = takeOf(B, p, side, t0); L[id] = { p, side, tk, from: t0, tf }; };
  if (pw) { set('PWH', pw.h, atNY(wk0 - DAY, 18)); set('PWL', pw.l, atNY(wk0 - DAY, 18)); }
  if (pd) { set('PDH', pd.h, so); set('PDL', pd.l, so); } if (as) { set('AsH', as.h, atNY(k, 0)); set('AsL', as.l, atNY(k, 0)); } if (ld) { set('LdH', ld.h, atNY(k, 5)); set('LdL', ld.l, atNY(k, 5)); }
  // 1h swings from 15m candles grouped by hour (last 3 days), untaken before today's session
  const G = []; for (const x of B) { const t = Math.floor(x.t / H) * H, g = G.at(-1); if (g && g.t === t) { g.h = Math.max(g.h, x.h); g.l = Math.min(g.l, x.l); g.c = x.c; } else G.push({ t, o: x.o, h: x.h, l: x.l, c: x.c }); }
  const sw = []; for (let j = Math.max(2, G.length - 72); j < G.length - 2; j++) { const g = G[j]; if (g.h > G[j - 1].h && g.h > G[j - 2].h && g.h >= G[j + 1].h && g.h >= G[j + 2].h) sw.push({ side: 1, p: g.h, t: g.t }); if (g.l < G[j - 1].l && g.l < G[j - 2].l && g.l <= G[j + 1].l && g.l <= G[j + 2].l) sw.push({ side: -1, p: g.l, t: g.t }); }
  const alive = sw.filter(s => { const tk = takeOf(B, s.p, s.side, s.t + 3 * H); return !tk || tk.t >= so; });
  const lh = alive.filter(s => s.side > 0).at(-1), ll = alive.filter(s => s.side < 0).at(-1); if (lh) set('SH', lh.p, lh.t + 3 * H); if (ll) set('SL', ll.p, ll.t + 3 * H);
  for (const side of [1, -1]) { const s = alive.filter(x => x.side === side); let best = null; for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) if (Math.abs(s[i].p - s[j].p) <= .1 * a) { const p = side > 0 ? Math.max(s[i].p, s[j].p) : Math.min(s[i].p, s[j].p); if (!best || s[j].t > best.t) best = { p, t: s[j].t }; }
    if (best) set(side > 0 ? 'EQH' : 'EQL', best.p, best.t + 3 * H); }
  return { L, a, c: B.at(-1).c, so };
}
function compute() {
  const T = Date.now(), live = LQ.S.m5.bars.at(-1).c, xc = LQ.S.m15.bars.at(-1).c;
  return PAIRS.map(p => { const B = crossBars(p); if (!B) return { p, err: FX[p.id] && FX[p.id].err, B: null };
    const F = FX[p.id], fl = F && F.bars ? F.bars.at(-1).c : 1, px = !p.fx ? live : p.fx.op === 'div' ? live / fl : live * fl;
    if (B.length) { const b = B.at(-1); b.c = px; b.h = Math.max(b.h, px); b.l = Math.min(b.l, px); }
    return { p, B, lv: levelsOf(B, T), px, src: F ? F.src : 'XAU/USD spot index' }; });
}

/* ---------- page ---------- */
const fT = t => { const d = new Date(t), today = Date.now() - t < 12 * H && d.getDate() === new Date().getDate(); return (today ? '' : d.toLocaleDateString([], { weekday: 'short' }) + ' ') + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
const fmt = (p, x) => x == null || !isFinite(x) ? '—' : x.toLocaleString('en-US', { minimumFractionDigits: p.dp, maximumFractionDigits: p.dp });
P.crosses = {
  mount(m) {
    m.innerHTML = ptitle('Gold in four currencies', 'The same liquidity on XAUUSD, XAUEUR, XAUGBP and XAUJPY. When one pair takes a high or low and another fails to, that is an SMT divergence: the pair that fails is showing relative strength or weakness.') +
      '<div class="card"><div class="hd"><h3>SMT divergence right now</h3><span class="sub">today\'s levels, which pair took them first</span></div><div class="bd" id="xsmt"></div></div>' +
      '<div class="card"><div class="hd"><h3>Liquidity taken or not, by pair</h3><span class="sub" id="xsub"></span></div><div class="bd flush" id="xt"></div></div>' +
      '<div class="grid2" id="xch"></div>' +
      '<div class="card"><div class="hd"><h3>How to read it</h3></div><div class="bd note"><b>Bearish SMT:</b> one pair sweeps a high (say XAUUSD takes the previous day high) while another fails to make a new high. The rally is not confirmed across currencies, so the sweep is more likely a stop run that reverses. <b>Bullish SMT</b> is the mirror at a low. When all four take a level, the move is broad (often the dollar, or real gold demand). When only XAUUSD moves, it is usually the dollar, not gold.<br><br><b>Data:</b> XAUUSD is the XAU/USD spot index used across the site. The other three are built from it with EUR/USD (Binance EURUSDT), GBP/USD and USD/JPY (Kraken public candles), on 15-minute candles. Cross highs and lows use the FX mid of the same 15 minutes, so they can be off by a few cents from a broker\'s chart.</div></div>';
    this.charts = null; loadFX(true).then(() => this.update());
    clearInterval(this.iv); this.iv = setInterval(() => { if (!document.getElementById('xt')) { clearInterval(this.iv); this.destroy(); return; } loadFX().then(() => this.update()); }, 15e3);
  },
  destroy() { if (this.charts) this.charts.forEach(c => c && c.chart.remove()); this.charts = null; },
  update() {
    if (!$('xt')) return; const D = compute(), ok = D.filter(d => d.lv);
    $('xsub').textContent = `15m candles · ${D.map(d => `${d.p.id}: ${d.lv ? d.src : d.err ? 'not reachable' : 'loading'}`).join(' · ')}`;
    // table
    const rows = KINDS.filter(([id]) => ok.some(d => d.lv.L[id]));
    $('xt').innerHTML = ok.length ? `<table class="t"><thead><tr><th>Level</th>${D.map(d => `<th class="r">${d.p.id}<div class="faint" style="font-weight:600">${d.lv ? fmt(d.p, d.px) : d.err ? 'no data' : '…'}</div></th>`).join('')}</tr></thead><tbody>${rows.map(([id, name]) => {
      const cells = D.map(d => d.lv && d.lv.L[id]), tk = cells.filter(c => c && c.tk), first = tk.length ? Math.min(...tk.map(c => c.tk.t)) : null, div = tk.length && tk.length < cells.filter(Boolean).length;
      return `<tr${div ? ' style="background:var(--card2)"' : ''}><td><b>${name}</b>${div ? ' <span class="tag" style="border-color:var(--f-positioning);color:var(--f-positioning)">SMT</span>' : ''}</td>${D.map((d, i) => { const c = cells[i]; if (!c) return '<td class="r faint">—</td>';
        const away = Math.abs(c.p - d.lv.c) / d.lv.a; return `<td class="r"><span class="num">${fmt(d.p, c.p)}</span><div style="font-size:12px">${c.tk ? `<span class="${c.tk.swept ? 'dn' : 'up'}" style="font-weight:700">${c.tk.swept ? 'Swept' : 'Broken'} ${fT(c.tk.t)}</span>${c.tk.t === first && tk.length > 1 ? ' <span class="faint">· first</span>' : ''}` : `<span class="faint">Not taken · ${away.toFixed(2)} ATR</span>`}</div></td>`; }).join('')}</tr>`; }).join('')}</tbody></table>` : '<div class="empty">Loading FX rates…</div>';
    // SMT summary
    const msgs = []; for (const [id, name, side] of KINDS) { const has = ok.filter(d => d.lv.L[id]), took = has.filter(d => d.lv.L[id].tk), not = has.filter(d => !d.lv.L[id].tk);
      if (took.length && not.length && has.length >= 3) { const f = took.slice().sort((a, b) => a.lv.L[id].tk.t - b.lv.L[id].tk.t)[0];
        msgs.push({ t: f.lv.L[id].tk.t, html: `<div style="display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-bottom:1px solid var(--line2)"><span class="st ${side > 0 ? 'swept' : 'live'}" style="white-space:nowrap">${side > 0 ? 'Bearish SMT' : 'Bullish SMT'}</span><div><b>${name}</b>: taken by ${took.map(d => `<b>${d.p.id}</b> (${fT(d.lv.L[id].tk.t)})`).join(', ')}, <b>not</b> by ${not.map(d => d.p.id).join(', ')}. <span class="faint">${side > 0 ? `${not.map(d => d.p.id).join(', ')} failed to make the high: the sweep is not confirmed, so a reversal down is more likely.` : `${not.map(d => d.p.id).join(', ')} held above the low: the drop is not confirmed, so a reversal up is more likely.`}</span></div></div>` }); }
      else if (took.length === has.length && has.length >= 3) { const f = took.slice().sort((a, b) => a.lv.L[id].tk.t - b.lv.L[id].tk.t)[0]; msgs.push({ t: f.lv.L[id].tk.t, html: `<div style="display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-bottom:1px solid var(--line2)"><span class="st taken" style="white-space:nowrap">All took it</span><div><b>${name}</b> taken by all ${has.length}; first <b>${f.p.id}</b> at ${fT(f.lv.L[id].tk.t)}. <span class="faint">Broad move, confirmed across currencies.</span></div></div>` }); } }
    $('xsmt').innerHTML = ok.length < 3 ? '<div class="empty">Waiting for at least three pairs to load.</div>' : msgs.length ? msgs.sort((a, b) => b.t - a.t).map(x => x.html).join('') : '<div class="empty" style="padding:8px 0">No divergence: no level has been taken by some pairs and missed by others yet.</div>';
    this.draw(D);
  },
  draw(D) {
    const host = $('xch'); if (!host || !window.LightweightCharts) return; const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    if (!this.charts) { host.innerHTML = PAIRS.map(p => `<div class="card"><div class="hd"><h3>${p.id}</h3><span class="sub" id="xs-${p.id}"></span></div><div class="bd flush"><div id="xc-${p.id}" style="height:300px"></div></div></div>`).join('');
      this.charts = PAIRS.map(p => { const el = $('xc-' + p.id), chart = LightweightCharts.createChart(el, { autoSize: true, layout: { background: { color: 'transparent' }, textColor: css('--ink2'), fontSize: 11 }, grid: { vertLines: { visible: false }, horzLines: { color: css('--line2') } }, rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, timeVisible: true } });
        const cs = chart.addCandlestickSeries({ upColor: css('--up'), downColor: css('--dn'), wickUpColor: css('--up'), wickDownColor: css('--dn'), borderVisible: false, priceFormat: { type: 'price', precision: p.dp, minMove: p.dp ? .01 : 1 } }); return { chart, cs, lines: [], n: 0 }; }); }
    const nyT = t => { const p = LQ.ny(t); return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) / 1000; };
    D.forEach((d, i) => { const C = this.charts[i]; if (!C || !d.B || !d.lv) return; const bars = d.B.slice(-160).map(b => ({ time: nyT(b.t), open: b.o, high: b.h, low: b.l, close: b.c }));
      C.cs.setData(bars); C.lines.forEach(l => C.cs.removePriceLine(l)); C.lines = [];
      for (const [id] of KINDS) { const l = d.lv.L[id]; if (!l || Math.abs(l.p - d.lv.c) > 4 * d.lv.a) continue; C.lines.push(C.cs.createPriceLine({ price: l.p, color: l.tk ? css('--ink3') : l.side > 0 ? css('--dn') : css('--up'), lineWidth: 1, lineStyle: l.tk ? 3 : 2, axisLabelVisible: true, title: id + (l.tk ? ' ✓' : '') })); }
      if (!C.n) { C.chart.timeScale().fitContent(); C.n = 1; }
      $('xs-' + d.p.id).textContent = `${fmt(d.p, d.px)} · ${Object.values(d.lv.L).filter(l => l.tk && l.tk.t >= d.lv.so).length} of ${Object.keys(d.lv.L).length} levels taken today`; });
  },
};
})();
