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
  await Promise.all(['USDCAD', 'USDCHF'].map(async k => { try { const b = await kraken15(k); if (b.length) FX[k] = { bars: b, src: 'Kraken ' + k, map: new Map(b.map(x => [x.t, x])) }; } catch (e) { if (!FX[k]) FX[k] = { err: true }; } }));
  fxAt = Date.now(); fxBusy = false;
}
// US dollar index from its six components (ICE weights). USD/SEK has no free feed here, so it is proxied from EUR/USD
// (SEK tracks EUR closely, 4.2% weight): direction and levels are right, the absolute level can be off by a few tenths.
const SEKK = 11.6;
function dxyBars() {
  const E = FX.XAUEUR, J = FX.XAUJPY, G = FX.XAUGBP, C = FX.USDCAD, F = FX.USDCHF; if (![E, J, G, C, F].every(x => x && x.bars)) return null;
  const idx = (eu, jp, gb, ca, ch) => 50.14348112 * eu ** -.576 * jp ** .136 * gb ** -.119 * ca ** .091 * (SEKK / eu) ** .042 * ch ** .036;
  const last = {}, out = [], t0 = Math.max(...[E, J, G, C, F].map(x => x.bars[0].t));
  for (const e of E.bars) { if (e.t < t0) continue; const g = k => { const S = { J, G, C, F }[k], b = S.map.get(e.t); if (b) last[k] = b; return last[k]; }, j = g('J'), gb = g('G'), c = g('C'), f = g('F'); if (!j || !gb || !c || !f) continue;
    const o = idx(e.o, j.o, gb.o, c.o, f.o), cl = idx(e.c, j.c, gb.c, c.c, f.c), hi = idx(e.l, j.h, gb.l, c.h, f.h), lo = idx(e.h, j.l, gb.h, c.l, f.l);
    // the components rarely all peak in the same minute: use the midpoint between the open/close range and the all-extreme value
    out.push({ t: e.t, o, c: cl, h: Math.max(o, cl, (Math.max(o, cl) + hi) / 2), l: Math.min(o, cl, (Math.min(o, cl) + lo) / 2) }); }
  return out.length > 200 ? out : null;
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
const DXYP = { id: 'DXY', ccy: '', dp: 3, dxy: true };
function computeDXY() { const B = dxyBars(); if (!B) return { p: DXYP, B: null, err: ['USDCAD', 'USDCHF', 'XAUGBP', 'XAUJPY'].some(k => FX[k] && FX[k].err) }; return { p: DXYP, B, lv: levelsOf(B, Date.now()), px: B.at(-1).c, src: 'six FX rates' }; }
const ema = (a, n) => { const k = 2 / (n + 1), o = []; let e = a[0]; for (const v of a) { e = v * k + e * (1 - k); o.push(e); } return o; };
// direction: 15m EMA 20 vs 50 and slope, change since the 6 PM open; correlation of 15m returns with XAUUSD over 3 days
function dxyView(X, Dx) {
  if (!Dx.B) return null; const B = Dx.B, c = B.map(b => b.c), e20 = ema(c, 20), e50 = ema(c, 50), n = c.length - 1, so = Dx.lv ? Dx.lv.so : 0, b0 = B.find(b => b.t >= so);
  const up = e20[n] > e50[n] && e20[n] > e20[n - 4], dn = e20[n] < e50[n] && e20[n] < e20[n - 4], ch = b0 ? (c[n] - b0.o) / b0.o : NaN;
  const xm = new Map(X.B.map(b => [b.t, b.c])), r1 = [], r2 = []; for (let i = Math.max(1, B.length - 288); i < B.length; i++) { const a = xm.get(B[i].t), b = xm.get(B[i - 1].t); if (a && b) { r1.push(Math.log(a / b)); r2.push(Math.log(B[i].c / B[i - 1].c)); } }
  const m1 = r1.reduce((s, v) => s + v, 0) / r1.length, m2 = r2.reduce((s, v) => s + v, 0) / r2.length; let sxy = 0, sx = 0, sy = 0; for (let i = 0; i < r1.length; i++) { sxy += (r1[i] - m1) * (r2[i] - m2); sx += (r1[i] - m1) ** 2; sy += (r2[i] - m2) ** 2; }
  return { dir: up ? 1 : dn ? -1 : 0, ch, corr: r1.length > 50 ? sxy / Math.sqrt(sx * sy) : NaN, px: c[n] };
}

/* ---------- page ---------- */
const fNYd = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric' }), fNYt = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const fT = t => { const day = x => fNYd.format(x), today = day(t) === day(Date.now()); return (today ? '' : fNYd.formatToParts(t).find(p => p.type === 'weekday').value + ' ') + fNYt.format(t) + ' NY'; }; // always New York time
const fmt = (p, x) => x == null || !isFinite(x) ? '—' : x.toLocaleString('en-US', { minimumFractionDigits: p.dp, maximumFractionDigits: p.dp });
P.crosses = {
  mount(m) {
    m.innerHTML = ptitle('Gold in four currencies', 'The same liquidity on XAUUSD, XAUEUR, XAUGBP and XAUJPY. When one pair takes a high or low and another fails to, that is an SMT divergence: the pair that fails is showing relative strength or weakness.') +
      '<div class="card"><div class="hd"><h3>US dollar (DXY) direction</h3><span class="sub">gold usually moves the other way</span></div><div class="bd flush" id="xdxy"></div></div>' +
      '<div class="card"><div class="hd"><h3>SMT divergence right now</h3><span class="sub">today\'s levels, which pair took them first</span></div><div class="bd" id="xsmt"></div></div>' +
      '<div class="card"><div class="hd"><h3>Liquidity taken or not, by pair</h3><span class="sub" id="xsub"></span></div><div class="bd flush" id="xt"></div></div>' +
      '<div class="grid2" id="xch"></div>' +
      '<div class="card"><div class="hd"><h3>How to read it</h3></div><div class="bd note"><b>Bearish SMT:</b> one pair sweeps a high (say XAUUSD takes the previous day high) while another fails to make a new high. The rally is not confirmed across currencies, so the sweep is more likely a stop run that reverses. <b>Bullish SMT</b> is the mirror at a low. When all four take a level, the move is broad (often the dollar, or real gold demand). When only XAUUSD moves, it is usually the dollar, not gold.<br><br><b>Data:</b> XAUUSD is the XAU/USD spot index used across the site. The other three are built from it with EUR/USD (Binance EURUSDT), GBP/USD and USD/JPY (Kraken public candles), on 15-minute candles. Cross highs and lows use the FX mid of the same 15 minutes, so they can be off by a few cents from a broker\'s chart. DXY is computed from its six components with the official ICE weights (EUR, JPY, GBP, CAD, SEK, CHF); USD/CAD and USD/CHF come from Kraken, and USD/SEK, which has no free feed here, is approximated from EUR/USD. Its direction and levels are right; the exact number can differ from a broker\'s DXY by a few tenths.</div></div>';
    this.charts = null; loadFX(true).then(() => this.update());
    clearInterval(this.iv); this.iv = setInterval(() => { if (!document.getElementById('xt')) { clearInterval(this.iv); this.destroy(); return; } loadFX().then(() => this.update()); }, 15e3);
    // the table header prices follow the live price every second, so they match the price at the top of the page
    clearInterval(this.iv2); this.iv2 = setInterval(() => { if (!document.getElementById('xt')) { clearInterval(this.iv2); return; } const live = LQ.S.m5.bars.at(-1).c;
      document.querySelectorAll('[data-xp]').forEach(el => { const p = PAIRS.find(q => q.id === el.dataset.xp), F = p && p.fx ? FX[p.id] : null; if (!p || (p.fx && !(F && F.bars))) return; const fl = F ? F.bars.at(-1).c : 1; el.textContent = fmt(p, !p.fx ? live : p.fx.op === 'div' ? live / fl : live * fl); }); }, 1000);
  },
  destroy() { if (this.charts) this.charts.forEach(c => c && c.chart.remove()); this.charts = null; },
  update() {
    if (!$('xt')) return; const G4 = compute(), Dx = computeDXY(), D = G4.concat([Dx]), ok = G4.filter(d => d.lv); this.dxyCard(G4[0], Dx);
    $('xsub').textContent = `15m candles · ${D.map(d => `${d.p.id}: ${d.lv ? d.src : d.err ? 'not reachable' : 'loading'}`).join(' · ')}`;
    // table
    const rows = KINDS.filter(([id]) => ok.some(d => d.lv.L[id]));
    $('xt').innerHTML = ok.length ? `<table class="t"><thead><tr><th>Level</th>${D.map(d => `<th class="r">${d.p.id}${d.p.dxy ? ' <span class="faint" title="moves opposite to gold">(inverse)</span>' : ''}<div class="faint" style="font-weight:600"${d.lv && !d.p.dxy ? ` data-xp="${d.p.id}"` : ''}>${d.lv ? fmt(d.p, d.px) : d.err ? 'no data' : '…'}</div></th>`).join('')}</tr></thead><tbody>${rows.map(([id, name]) => {
      const cells = D.map(d => d.lv && d.lv.L[id]), gc = cells.slice(0, 4), tk = gc.filter(c => c && c.tk), first = tk.length ? Math.min(...tk.map(c => c.tk.t)) : null, div = tk.length && tk.length < gc.filter(Boolean).length;
      return `<tr${div ? ' style="background:var(--card2)"' : ''}><td><b>${name}</b>${div ? ' <span class="tag" style="border-color:var(--f-positioning);color:var(--f-positioning)">SMT</span>' : ''}</td>${D.map((d, i) => { const c = cells[i]; if (!c) return '<td class="r faint">—</td>';
        const away = Math.abs(c.p - d.lv.c) / d.lv.a; return `<td class="r"><span class="num">${fmt(d.p, c.p)}</span><div style="font-size:12px">${c.tk ? `<span class="${c.tk.swept ? 'dn' : 'up'}" style="font-weight:700">${c.tk.swept ? 'Swept' : 'Broken'} ${fT(c.tk.t)}</span>${i < 4 && c.tk.t === first && tk.length > 1 ? ' <span class="faint">· first</span>' : ''}` : `<span class="faint">Not taken · ${away.toFixed(2)} ATR</span>`}</div></td>`; }).join('')}</tr>`; }).join('')}</tbody></table>` : '<div class="empty">Loading FX rates…</div>';
    // SMT summary
    const msgs = []; for (const [id, name, side] of KINDS) { const has = ok.filter(d => d.lv.L[id]), took = has.filter(d => d.lv.L[id].tk), not = has.filter(d => !d.lv.L[id].tk);
      if (took.length && not.length && has.length >= 3) { const f = took.slice().sort((a, b) => a.lv.L[id].tk.t - b.lv.L[id].tk.t)[0];
        msgs.push({ t: f.lv.L[id].tk.t, html: `<div style="display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-bottom:1px solid var(--line2)"><span class="st ${side > 0 ? 'swept' : 'live'}" style="white-space:nowrap">${side > 0 ? 'Bearish SMT' : 'Bullish SMT'}</span><div><b>${name}</b>: taken by ${took.map(d => `<b>${d.p.id}</b> (${fT(d.lv.L[id].tk.t)})`).join(', ')}, <b>not</b> by ${not.map(d => d.p.id).join(', ')}. <span class="faint">${side > 0 ? `${not.map(d => d.p.id).join(', ')} failed to make the high: the sweep is not confirmed, so a reversal down is more likely.` : `${not.map(d => d.p.id).join(', ')} held above the low: the drop is not confirmed, so a reversal up is more likely.`}</span></div></div>` }); }
      else if (took.length === has.length && has.length >= 3) { const f = took.slice().sort((a, b) => a.lv.L[id].tk.t - b.lv.L[id].tk.t)[0]; msgs.push({ t: f.lv.L[id].tk.t, html: `<div style="display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-bottom:1px solid var(--line2)"><span class="st taken" style="white-space:nowrap">All took it</span><div><b>${name}</b> taken by all ${has.length}; first <b>${f.p.id}</b> at ${fT(f.lv.L[id].tk.t)}. <span class="faint">Broad move, confirmed across currencies.</span></div></div>` }); } }
    $('xsmt').innerHTML = ok.length < 3 ? '<div class="empty">Waiting for at least three pairs to load.</div>' : msgs.length ? msgs.sort((a, b) => b.t - a.t).map(x => x.html).join('') : '<div class="empty" style="padding:8px 0">No divergence: no level has been taken by some pairs and missed by others yet.</div>';
    this.draw(D);
  },
  dxyCard(X, Dx) {
    const el = $('xdxy'); if (!el) return; if (!Dx.B || !X.B) { el.innerHTML = `<div class="empty">${Dx.err ? 'DXY needs USD/CAD, USD/CHF, GBP/USD and USD/JPY from Kraken, which this browser cannot reach right now.' : 'Building the dollar index from six FX rates…'}</div>`; return; }
    const v = dxyView(X, Dx), dirTxt = v.dir > 0 ? '<span class="dn">Dollar rising ▲</span>' : v.dir < 0 ? '<span class="up">Dollar falling ▼</span>' : '<span class="faint">Dollar flat</span>';
    const gold = v.dir > 0 ? 'headwind for gold (bearish pressure)' : v.dir < 0 ? 'tailwind for gold (bullish pressure)' : 'no push either way';
    // gold vs dollar SMT: the mirror levels (DXY high vs gold low and the reverse)
    const pairs = [['PDH', 'PDL'], ['PDL', 'PDH'], ['AsH', 'AsL'], ['AsL', 'AsH'], ['LdH', 'LdL'], ['LdL', 'LdH']], nm = id => KINDS.find(k => k[0] === id)[1], msgs = [];
    for (const [dId, gId] of pairs) { const d = Dx.lv && Dx.lv.L[dId], g = X.lv && X.lv.L[gId]; if (!d || !g) continue;
      if (d.tk && d.tk.t >= Dx.lv.so && !g.tk) msgs.push(`<b>DXY took its ${nm(dId).toLowerCase()}</b> (${fT(d.tk.t)}) but <b>XAUUSD did not take its ${nm(gId).toLowerCase()}</b>: ${dId.endsWith('H') ? 'gold held up against a stronger dollar, a <span class="up">bullish</span> sign for gold.' : 'gold could not rally on a weaker dollar, a <span class="dn">bearish</span> sign for gold.'}`);
      if (g.tk && g.tk.t >= X.lv.so && !d.tk) msgs.push(`<b>XAUUSD took its ${nm(gId).toLowerCase()}</b> (${fT(g.tk.t)}) but <b>DXY did not take its ${nm(dId).toLowerCase()}</b>: the gold move is not coming from the dollar, so it is gold-specific ${gId.endsWith('H') ? 'buying' : 'selling'}.`); }
    const row = (k, val, note) => `<tr><td>${k}</td><td class="r num"><b>${val}</b></td><td class="faint" style="font-size:12.5px">${note}</td></tr>`;
    el.innerHTML = `<table class="t"><tbody>${row('DXY (computed)', v.px.toFixed(3), `${isFinite(v.ch) ? (v.ch >= 0 ? '+' : '') + (v.ch * 100).toFixed(2) + '% since 6 PM New York' : ''}`)}${row('Direction (15m EMA 20/50)', dirTxt, gold)}${row('Gold vs dollar correlation (3 days, 15m)', isFinite(v.corr) ? v.corr.toFixed(2) : '—', isFinite(v.corr) ? (v.corr < -.5 ? 'strongly opposite: the dollar is driving gold now' : v.corr < -.2 ? 'mildly opposite: the dollar matters, but not everything' : 'weak link: gold is moving on its own flows') : '')}</tbody></table>
      <div style="padding:10px 16px">${msgs.length ? msgs.map(m => `<div style="padding:6px 0;border-bottom:1px solid var(--line2)"><span class="tag" style="border-color:var(--f-positioning);color:var(--f-positioning)">Gold vs DXY SMT</span> ${m}</div>`).join('') : '<div class="faint">No gold vs dollar divergence on today\'s levels yet.</div>'}</div>`;
  },
  draw(D) {
    const host = $('xch'); if (!host || !window.LightweightCharts) return; const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const CP = PAIRS.concat([DXYP]); if (!this.charts) { host.innerHTML = CP.map(p => `<div class="card"><div class="hd"><h3>${p.id}</h3><span class="sub" id="xs-${p.id}"></span></div><div class="bd flush"><div id="xc-${p.id}" style="height:300px"></div></div></div>`).join('');
      this.charts = CP.map(p => { const el = $('xc-' + p.id), chart = LightweightCharts.createChart(el, { autoSize: true, layout: { background: { color: 'transparent' }, textColor: css('--ink2'), fontSize: 11 }, grid: { vertLines: { visible: false }, horzLines: { color: css('--line2') } }, rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, timeVisible: true } });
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
