/* Gold liquidity engine: data loading and every liquidity map, in XAU/USD spot terms.
   Candles: Binance PAXG/USDT (public, no key), shifted onto XAU/USD spot with gold-api.com.
   Positioning: data/flows.json (CFTC COT, GLD options, Myfxbook retail), refreshed hourly by GitHub Actions. */
(function () {
'use strict';
const H = 3600e3, M15 = 900e3, M5 = 300e3, D = 864e5;
const HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com', 'https://api1.binance.com'];
let host = 0;

/* ---------- New York time ---------- */
const fNY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const offC = new Map();
function ny(ms) { const o = {}; for (const p of fNY.formatToParts(ms)) o[p.type] = p.value; return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour, mi: +o.minute }; }
function off(ms) { const k = Math.floor(ms / H); if (offC.has(k)) return offC.get(k); const p = ny(ms); const v = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Math.floor(ms / 60000) * 60000; offC.set(k, v); return v; }
const keyOf = ms => { const p = ny(ms); return Date.UTC(p.y, p.m - 1, p.d); };
const addD = (k, n) => k + n * D, wd = k => new Date(k).getUTCDay();
function at(k, h) { const t0 = k + h * H; const t = t0 - off(t0); return t0 - off(t); } // NY wall-clock hour h on day k -> UTC ms
function prevTD(k) { do { k = addD(k, -1); } while (wd(k) === 0 || wd(k) === 6); return k; }
// trading day = 6 PM New York the evening before until 5 PM
function tradeDay(T) { const p = ny(T); let k = keyOf(T); if (p.h >= 18) k = addD(k, 1); while (wd(k) === 0 || wd(k) === 6) k = addD(k, 1); return k; }
const SESS = ['Asia', 'London', 'New York AM', 'New York PM'];
const sessOf = T => { const h = ny(T).h; return h >= 18 || h < 2 ? 0 : h < 7 ? 1 : h < 12 ? 2 : 3; };

/* ---------- data ---------- */
async function kl(sym, int, limit, end) {
  let err;
  for (let n = 0; n < HOSTS.length; n++) {
    const h = HOSTS[(host + n) % HOSTS.length];
    try {
      const r = await fetch(`${h}/api/v3/klines?symbol=${sym}&interval=${int}&limit=${limit}` + (end ? `&endTime=${end}` : ''));
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(); host = (host + n) % HOSTS.length;
      return j.map(a => ({ t: +a[0], o: +a[1], h: +a[2], l: +a[3], c: +a[4], v: +a[5], tb: +a[9] }));
    } catch (e) { err = e; }
  }
  throw err;
}
// Real XAU/USD: the Binance XAUUSDT index price (a composite of spot gold quotes) for the candles, with the
// XAUUSDT perpetual's traded and taker-buy volume for volume profile, VWAP and delta. Falls back to PAXG + spot offset.
let SRC = 'xau';
const FAPI = 'https://fapi.binance.com/fapi/v1/';
async function fj(u) { const r = await fetch(FAPI + u); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
async function xk(int, limit, end) {
  const q = `interval=${int}&limit=${limit}` + (end ? `&endTime=${end}` : '');
  const [ix, pp] = await Promise.all([fj('indexPriceKlines?pair=XAUUSDT&' + q), fj('klines?symbol=XAUUSDT&' + q).catch(() => [])]);
  const vol = new Map(pp.map(a => [+a[0], a]));
  return ix.map(a => { const v = vol.get(+a[0]); return { t: +a[0], o: +a[1], h: +a[2], l: +a[3], c: +a[4], v: v ? +v[5] : 0, tb: v ? +v[9] : 0 }; });
}
const getK = (int, limit, end) => SRC === 'xau' ? xk(int, limit, end) : kl('PAXGUSDT', int, limit, end);
async function hist(int, batches, cb) {
  let out = [], end;
  for (let i = 0; i < batches; i++) { const b = await getK(int, 1000, end); if (!b.length) break; out = b.concat(out.filter(x => x.t > b[b.length - 1].t)); end = b[0].t - 1; cb && cb(); if (b.length < 1000) break; }
  return out;
}
// the exchange candle replaces the tick-built one, but a high or low the live ticks already printed is kept:
// otherwise a level tapped by a tick would flip back to untaken on the next refresh and its zone would blink
function merge(a, b) { if (!a || !a.length) return b; const m = new Map(a.map((x, i) => [x.t, i])); const r = a.slice(); for (const x of b) { if (m.has(x.t)) { const o = r[m.get(x.t)]; r[m.get(x.t)] = o.lv ? { ...x, h: Math.max(x.h, o.h), l: Math.min(x.l, o.l), lv: 0, kh: 1 } : o.kh ? { ...x, h: Math.max(x.h, o.h), l: Math.min(x.l, o.l), kh: 1 } : x; } else r.push(x); } return r.sort((p, q) => p.t - q.t); }

/* ---------- series helpers ---------- */
function series(bars, tf) {
  const atr = []; let tr = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i], t = i ? Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c)) : b.h - b.l;
    tr = i < 14 ? (tr * i + t) / (i + 1) : (tr * 13 + t) / 14; atr.push(tr);
  }
  return { bars, tf, atr };
}
function firstAt(S, t) { const B = S.bars; let lo = 0, hi = B.length; while (lo < hi) { const m = (lo + hi) >> 1; B[m].t < t ? lo = m + 1 : hi = m; } return lo < B.length ? lo : -1; }
function lastClosed(S, T) { const b = S.bars; let lo = 0, hi = b.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (b[m].t + S.tf <= T) { r = m; lo = m + 1; } else hi = m - 1; } return r; }
// aggregate bars that start in [a, b) (open bars included, so live levels move with price)
function agg(S, a, b) {
  const B = S.bars; let i = firstAt(S, a); if (i < 0) return null;
  let o = null, c = null, h = -Infinity, l = Infinity, v = 0, tb = 0, pv = 0, pv2 = 0, n = 0;
  for (; i < B.length && B[i].t < b; i++) { const x = B[i], tp = (x.h + x.l + x.c) / 3; if (o === null) o = x.o; c = x.c; h = Math.max(h, x.h); l = Math.min(l, x.l); v += x.v; tb += x.tb; pv += tp * x.v; pv2 += tp * tp * x.v; n++; }
  return n ? { o, c, h, l, v, tb, pv, pv2, n } : null;
}
// first time after t0 that price traded through p (side +1 above, -1 below)
function takenAfter(S, p, side, t0) { const B = S.bars; for (let i = Math.max(0, firstAt(S, t0)); i >= 0 && i < B.length; i++) { if (B[i].t < t0) continue; if (side > 0 ? B[i].h > p : B[i].l < p) return { t: B[i].t, swept: side > 0 ? B[i].c < p : B[i].c > p }; } return null; }

/* ---------- state ---------- */
const raw = {}, S = {}; let spotOff = 0, spotOk = false, flows = null, flowsSrc = '', offVer = 0;
const shift = bars => bars.map(b => ({ ...b, o: b.o + spotOff, h: b.h + spotOff, l: b.l + spotOff, c: b.c + spotOff }));
function rebuild() { S.h1 = series(shift(raw.h1), H); S.m15 = series(shift(raw.m15), M15); S.m5 = series(shift(raw.m5), M5); S.m1 = series(shift(raw.m1 || []), 60e3); if (raw.f15) F15 = series(shift(raw.f15), M15); }
async function spot() { // only for the PAXG fallback: shift PAXG onto spot with a fresh spot quote
  if (SRC === 'xau') { spotOk = true; return; } // in XAU mode spotOff is only the user's broker calibration
  const src = [async () => +(await (await fetch(FAPI + 'premiumIndex?symbol=XAUUSDT')).json()).indexPrice,
    async () => { const j = await (await fetch('https://api.gold-api.com/price/XAU')).json(); if (Date.now() - Date.parse(j.updatedAt) > 5 * 60e3) throw new Error('stale'); return +j.price; }];
  const last = raw.m5 && raw.m5.length ? raw.m5.at(-1).c : raw.h1.at(-1).c;
  for (const f of src) { try { const px = await f(), o = px - last; if (px > 0 && isFinite(o) && Math.abs(o) < last * .02) { if (Math.abs(o - spotOff) >= .5 || !spotOk) { spotOff = o; offVer++; rebuild(); } spotOk = true; return; } } catch (e) { } }
}
async function loadFlows() {
  const urls = ['data/flows.json', 'https://raw.githubusercontent.com/shahbaz-mir/xauusd-ny-session/main/log/flows.json'];
  let best = null;
  for (const u of urls) { try { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) continue; const j = await r.json(); if (!best || Date.parse(j.updated) > Date.parse(best.j.updated)) best = { j, u }; } catch (e) { } }
  if (best) { flows = best.j; flowsSrc = best.u; }
  return flows;
}
const userOff = () => { try { return +localStorage.getItem('lq-cal') || 0; } catch (e) { return 0; } };
function setUserOff(o) { if (SRC !== 'xau') return false; try { o ? localStorage.setItem('lq-cal', String(o)) : localStorage.removeItem('lq-cal'); } catch (e) { } spotOff = o || 0; offVer++; rebuild(); stats(); return true; }
async function boot(progress) {
  try { await xk('5m', 2); SRC = 'xau'; spotOff = userOff(); } catch (e) { SRC = 'paxg'; }
  let done = 0; const tot = 11, tick = () => progress && progress(Math.min(1, ++done / tot));
  const one = async int => { const x = await getK(int, 1000); tick(); return x; };
  const [h1, m15, m5, m1] = await Promise.all([hist('1h', 9, tick), one('15m'), one('5m'), getK('1m', 1000).catch(() => [])]);
  raw.h1 = h1; raw.m15 = m15; raw.m5 = m5; raw.m1 = m1;
  await Promise.all([spot(), loadFlows()]);
  rebuild(); stats(); try { sweepStats(); } catch (err) { console.error(err); }
}
async function refresh() {
  // fetch enough candles to cover any gap (a sleeping laptop or a throttled background tab), not just the last 3
  const need = (k, tf) => { const a = raw[k] || []; let i = a.length - 1; while (i >= 0 && a[i].lv) i--; const last = i >= 0 ? a[i].t : 0; return Math.max(3, Math.min(1000, Math.ceil((Date.now() - last) / tf) + 3)); };
  const [h1, m15, m5, m1] = await Promise.all([getK('1h', need('h1', H)), getK('15m', need('m15', M15)), getK('5m', need('m5', M5)), getK('1m', need('m1', 60e3))]);
  raw.h1 = merge(raw.h1, h1); raw.m15 = merge(raw.m15, m15); raw.m5 = merge(raw.m5, m5); raw.m1 = merge(raw.m1, m1); rebuild();
}
function tick(px) { // live price (XAU index, or PAXG in fallback mode): update the forming 5m/15m/1h candles
  const p = px, now = Date.now(); let fresh = false; // same units as the raw candles
  for (const [k, tf] of [['m1', 60e3], ['m5', M5], ['m15', M15], ['h1', H]]) {
    const a = raw[k]; if (!a || !a.length) continue; const t = Math.floor(now / tf) * tf; let b = a.at(-1);
    if (b.t < t) { b = { t, o: b.c, h: b.c, l: b.c, c: b.c, v: 0, tb: 0, lv: 1 }; a.push(b); fresh = true; } // lv = built from live ticks, replaced by the exchange candle on refresh
    if (b.t === t) { b.c = p; b.h = Math.max(b.h, p); b.l = Math.min(b.l, p); b.kh = 1; } // kh: keep the tick high/low when the exchange candle replaces it
    const s = S[k]; if (!s) continue;
    if (fresh || s.bars.length !== a.length) { fresh = true; continue; }
    const x = s.bars.at(-1); x.c = b.c + spotOff; x.h = b.h + spotOff; x.l = b.l + spotOff;
  }
  if (fresh) rebuild();
}
/* ---------- probability of a touch: measured on every hour of the past year ---------- */
// excursion of the next 1 and 4 hours beyond the hour's close, in 1h ATR, by session
let ST = null;
function stats() {
  const G = S.h1, B = G.bars, ex = SESS.map(() => ({ u1: [], d1: [], u4: [], d4: [] }));
  for (let i = 30; i < B.length - 4; i++) {
    const c = B[i].c, a = G.atr[i]; if (!(a > 0)) continue; const e = ex[sessOf(B[i].t + H)];
    e.u1.push((B[i + 1].h - c) / a); e.d1.push((c - B[i + 1].l) / a);
    let h = -Infinity, l = Infinity; for (let q = 1; q <= 4; q++) { h = Math.max(h, B[i + q].h); l = Math.min(l, B[i + q].l); }
    e.u4.push((h - c) / a); e.d4.push((c - l) / a);
  }
  ex.forEach(e => Object.values(e).forEach(a => a.sort((x, y) => x - y)));
  // liquidity by hour of the New York day (the Myfxbook-style liquidity view)
  const hr = [...Array(24)].map(() => ({ v: 0, r: 0, n: 0 })), from = Date.now() - 365 * D;
  for (const b of B) { if (b.t < from) continue; const h = ny(b.t).h, x = hr[h]; x.v += b.v; x.r += b.h - b.l; x.n++; }
  ST = { ex, hours: hr.map((x, h) => ({ h, vol: x.n ? x.v / x.n : 0, range: x.n ? x.r / x.n : 0, n: x.n })), n: ex.reduce((t, e) => t + e.u1.length, 0) };
}
const geFrac = (a, x) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; a[m] < x ? lo = m + 1 : hi = m; } return a.length ? (a.length - lo) / a.length : NaN; };
function chance(dATR, side, hours = 1, T = Date.now()) { if (!ST) return NaN; const e = ST.ex[sessOf(T)]; return geFrac(side > 0 ? e[hours === 1 ? 'u1' : 'u4'] : e[hours === 1 ? 'd1' : 'd4'], dATR); }

/* ---------- swings, equal highs/lows, FVGs ---------- */
function swingsOf(Sr, from, L = 2) {
  const B = Sr.bars, out = [], j1 = B.length - 2; let j0 = Math.max(firstAt(Sr, from), L); if (j0 < 0) return out;
  for (let j = j0; j <= j1 - L + 1 && j + L < B.length; j++) {
    let hi = true, lo = true;
    for (let q = 1; q <= L; q++) { if (!(B[j].h > B[j - q].h && B[j].h >= B[j + q].h)) hi = false; if (!(B[j].l < B[j - q].l && B[j].l <= B[j + q].l)) lo = false; }
    if (hi) out.push({ side: 1, p: B[j].h, t: B[j].t, j }); if (lo) out.push({ side: -1, p: B[j].l, t: B[j].t, j });
  }
  for (const s of out) { const tk = takenAfter(Sr, s.p, s.side, B[s.j + 1].t); if (tk) { s.taken = tk.t; s.swept = tk.swept; } }
  return out;
}
function eqOf(sw, tol) {
  const out = [];
  [1, -1].forEach(sd => { const a = sw.filter(s => s.side === sd && !s.taken).sort((x, y) => x.p - y.p); for (let i = 1; i < a.length; i++) if (a[i].p - a[i - 1].p <= tol) { out.push({ side: sd, p: sd > 0 ? Math.max(a[i].p, a[i - 1].p) : Math.min(a[i].p, a[i - 1].p), t: Math.max(a[i].t, a[i - 1].t), n: 2 }); i++; } });
  return out;
}
function fvgOf(Sr, from) {
  const B = Sr.bars, out = []; let j0 = firstAt(Sr, from); if (j0 < 0) return out;
  for (let i = Math.max(j0, 2); i < B.length - 1; i++) {
    let g = null; if (B[i - 2].h < B[i].l) g = { d: 1, lo: B[i - 2].h, hi: B[i].l }; else if (B[i - 2].l > B[i].h) g = { d: -1, lo: B[i].h, hi: B[i - 2].l };
    if (!g) continue; g.ce = (g.lo + g.hi) / 2; g.t = B[i - 1].t; let f = false, part = false;
    for (let q = i + 1; q < B.length; q++) { if (B[q].l <= g.ce && B[q].h >= g.ce) { f = true; break; } if (g.d > 0 ? B[q].l < g.hi : B[q].h > g.lo) part = true; }
    if (!f) { g.part = part; out.push(g); }
  }
  return out;
}
function gapAt(G, tc, to) { // close of the bar ending at tc vs the open at to; midpoint (CE) untouched = magnet
  const i = lastClosed(G, tc), j = firstAt(G, to); if (i < 0 || j < 0) return null;
  const c = G.bars[i].c, o = G.bars[j].o, hi = Math.max(c, o), lo = Math.min(c, o), ce = (hi + lo) / 2;
  const r = agg(G, G.bars[j].t, Infinity), touched = r ? r.h >= ce && r.l <= ce : false; return { hi, lo, ce, touched, t: G.bars[j].t };
}
// volume profile from candles: POC, VAH, VAL (70%) and the histogram
function vprof(Sr, a0, a1, step = 1) {
  const j0 = firstAt(Sr, a0); if (j0 < 0) return null; const m = new Map(); let any = false;
  for (let j = j0; j < Sr.bars.length && Sr.bars[j].t < a1; j++) {
    const b = Sr.bars[j], lo = Math.floor(b.l / step), hi = Math.ceil(b.h / step), n = Math.max(hi - lo, 1), dv = (2 * b.tb - b.v) / n;
    for (let x = lo; x <= Math.max(lo, hi - 1); x++) { const c = m.get(x) || { v: 0, d: 0 }; c.v += b.v / n; c.d += dv; m.set(x, c); any = true; }
  }
  if (!any) return null; const ks = [...m.keys()].sort((x, y) => x - y); let tot = 0, pi = 0;
  ks.forEach((x, i) => { tot += m.get(x).v; if (m.get(x).v > m.get(ks[pi]).v) pi = i; });
  let lo = pi, hi = pi, acc = m.get(ks[pi]).v;
  while (acc < tot * .7 && (lo > 0 || hi < ks.length - 1)) { const dl = lo > 0 ? m.get(ks[lo - 1]).v : -1, dh = hi < ks.length - 1 ? m.get(ks[hi + 1]).v : -1; if (dh >= dl) { hi++; acc += dh; } else { lo--; acc += dl; } }
  return { poc: (ks[pi] + .5) * step, vah: (ks[hi] + 1) * step, val: ks[lo] * step, rows: ks.map(x => ({ p: (x + .5) * step, v: m.get(x).v, d: m.get(x).d })), step };
}

/* ---------- the maps ---------- */
const MAPS = [
  { id: 'pools', name: 'Session pools (ICT)', short: 'ICT', fam: 'structure', desc: 'Previous day, week and month highs and lows, the Asian and London ranges, the New York AM range and the day\'s opens. Stops of traders who are long or short gather just beyond these extremes, so price is often drawn to them first (buy-side liquidity above, sell-side below).' },
  { id: 'swings', name: 'Swing & equal highs/lows', short: 'Swing', fam: 'structure', desc: 'Untaken swing highs and lows on 1h, 15m and 5m, plus equal highs and equal lows (two swings at almost the same price). Equal highs/lows are "clean" liquidity: obvious stop clusters that often get run. A swept level is one price traded through and closed back inside.' },
  { id: 'fvg', name: 'Fair value gaps (FVG)', short: 'FVG', fam: 'imbalance', desc: 'Three-candle imbalances on 1h and 15m whose midpoint (consequent encroachment, CE) has not been traded yet. Price tends to return to rebalance them. Shown as zones; the line is the CE.' },
  { id: 'ob', name: 'Order blocks', short: 'OB', fam: 'structure', desc: 'The last opposite candle before a break of structure that left a fair value gap, on 1h (10 days) and 15m (3 days), not yet retested. Bullish OBs sit below price as demand, bearish OBs above as supply. Shown as zones; the line is the midpoint.' },
  { id: 'gaps', name: 'Opening gaps (NDOG / NWOG)', short: 'Gap', fam: 'imbalance', desc: 'New Day Opening Gap: the 5 PM close to the 6 PM open each evening. New Week Opening Gap: Friday close to Sunday open, last 5 weeks. The midpoint of an untouched gap acts as a magnet.' },
  { id: 'vp', name: 'Volume profile', short: 'VP', fam: 'volume', desc: 'Where the most volume traded: point of control (POC) and the value area high/low (70% of volume) for yesterday, today and this week. Low-volume areas get crossed fast; the POC and value edges attract and hold price.' },
  { id: 'vwap', name: 'VWAP & bands', short: 'VWAP', fam: 'volume', desc: 'Volume-weighted average price of the session (from 6 PM New York) with 1 and 2 standard deviation bands, and the weekly and monthly VWAP. Institutions benchmark fills to VWAP, so price keeps coming back to it.' },
  { id: 'pivots', name: 'Pivot points', short: 'Pivot', fam: 'reference', desc: 'Daily classic, Fibonacci and Camarilla pivots from yesterday\'s high, low and close, plus the weekly classic pivot. Widely watched, so orders cluster on them.' },
  { id: 'round', name: 'Round numbers', short: '$', fam: 'reference', desc: 'Big figures ($100), half figures ($50) and quarters ($25) near price. Retail stops, take-profits and option strikes cluster on round prices.' },
  { id: 'adr', name: 'ADR / ATR range', short: 'ADR', fam: 'reference', desc: 'Average daily range (14 days) projected from today\'s low and high, and the average weekly range from this week\'s extremes. When price has already travelled a full ADR, the far side of the range is usually where the day ends.' },
  { id: 'liq', name: 'Liquidation clusters (est.)', short: 'Liq', fam: 'positioning', desc: 'An estimate in the style of crypto liquidation heatmaps: every 15m candle of the last 3 days is treated as leveraged positions opened at its average price (50x, 100x, 200x), and their liquidation prices are added up by volume. Clusters price has not reached yet are where forced closing would add fuel. A model, not real broker data.' },
  { id: 'fp', name: 'Footprint (order flow)', short: 'Footprint', fam: 'volume', desc: 'From real Binance XAUUSDT trades (the Footprint page): untested stacked imbalance zones, where buyers or sellers hit 3+ prices in a row at 3:1 or more, and prices where a liquidity sweep was confirmed by the footprint (absorption, delta flip, exhaustion or stacked imbalance) and still holds. Loads while the Footprint or Confluence page is open.' },
  { id: 'delta', name: 'Order flow (delta)', short: 'Delta', fam: 'volume', desc: 'Taker buy minus taker sell volume (PAXG on Binance) spread across each candle\'s range, for today\'s and yesterday\'s session. Prices with the heaviest net buying or selling are where aggressive traders are positioned and defend.' },
  { id: 'options', name: 'Options levels (GLD)', short: 'Opt', fam: 'positioning', desc: 'From the GLD option chain converted to XAU/USD: call wall and put wall (largest open interest), max pain for the nearest expiry, and the gamma flip where dealer hedging changes from damping to amplifying moves.' },
  { id: 'retail', name: 'Retail positioning', short: 'Retail', fam: 'positioning', desc: 'Myfxbook community outlook for XAUUSD: the share of retail traders long and short and their average entry prices. Average entry prices are where retail breaks even or gets stopped, a classic liquidity target. Retail crowding is usually read contrarian.' },
];
const MAP = Object.fromEntries(MAPS.map(m => [m.id, m]));

const TAKEN = new Map();
function compute(T = Date.now()) {
  const G = S.h1, F = S.m15, V = S.m5; if (!G || !G.bars.length) return null;
  const c = V.bars.at(-1).c, a = G.atr[G.bars.length - 2] || G.atr.at(-1), a15 = F.atr[F.bars.length - 2], a5 = V.atr[V.bars.length - 2];
  const k = tradeDay(T), pk = prevTD(k), so = at(addD(k, -1), 18), L = [];
  const fine = (t0) => t0 >= V.bars[0].t ? V : t0 >= F.bars[0].t ? F : G;
  const add = (map, o) => { if (o.p == null || !isFinite(o.p)) return; if (o.status == null) { if (o.t0 != null && o.side) { const tk = takenAfter(fine(o.t0), o.p, o.side, o.t0); o.status = tk ? (tk.swept ? 'swept' : 'taken') : 'live'; o.tt = tk && tk.t; } else o.status = 'live'; } L.push({ map, ...o }); };

  // ICT session pools
  const pd = agg(G, at(addD(pk, -1), 18), at(pk, 17)), dw = wd(k);
  const wk0 = addD(k, -((dw + 6) % 7)), pwk = addD(wk0, -7); // Monday of this week and the last one
  const pw = agg(G, at(addD(pwk, -1), 18), at(addD(pwk, 4), 17));
  const pkp = ny(T), mStart = Date.UTC(pkp.y, pkp.m - 1, 1), pmStart = Date.UTC(pkp.m === 1 ? pkp.y - 1 : pkp.y, pkp.m === 1 ? 11 : pkp.m - 2, 1);
  const pm = agg(G, at(pmStart, 0), at(mStart, 0));
  const asia = agg(G, at(addD(k, -1), 20), Math.min(T, at(k, 0))), lon = T > at(k, 2) ? agg(G, at(k, 2), Math.min(T, at(k, 5))) : null, nyam = T > at(k, 7) ? agg(G, at(k, 7), Math.min(T, at(k, 10))) : null;
  if (pd) { add('pools', { kind: 'Previous day high', short: 'PDH', p: pd.h, side: 1, t0: so, w: 2 }); add('pools', { kind: 'Previous day low', short: 'PDL', p: pd.l, side: -1, t0: so, w: 2 }); }
  if (pw) { add('pools', { kind: 'Previous week high', short: 'PWH', p: pw.h, side: 1, t0: at(addD(wk0, -1), 18), w: 2 }); add('pools', { kind: 'Previous week low', short: 'PWL', p: pw.l, side: -1, t0: at(addD(wk0, -1), 18), w: 2 }); }
  if (pm) { add('pools', { kind: 'Previous month high', short: 'PMH', p: pm.h, side: 1, t0: at(mStart, 0), w: 2 }); add('pools', { kind: 'Previous month low', short: 'PML', p: pm.l, side: -1, t0: at(mStart, 0), w: 2 }); }
  if (asia && T > at(k, 0)) { add('pools', { kind: 'Asian high (8 PM–12 AM)', short: 'Asia H', p: asia.h, side: 1, t0: at(k, 0), w: 1.5 }); add('pools', { kind: 'Asian low (8 PM–12 AM)', short: 'Asia L', p: asia.l, side: -1, t0: at(k, 0), w: 1.5 }); }
  if (lon && T > at(k, 5)) { add('pools', { kind: 'London high (2–5 AM)', short: 'Ldn H', p: lon.h, side: 1, t0: at(k, 5), w: 1.5 }); add('pools', { kind: 'London low (2–5 AM)', short: 'Ldn L', p: lon.l, side: -1, t0: at(k, 5), w: 1.5 }); }
  if (nyam && T > at(k, 10)) { add('pools', { kind: 'New York AM high (7–10 AM)', short: 'NYAM H', p: nyam.h, side: 1, t0: at(k, 10), w: 1.5 }); add('pools', { kind: 'New York AM low (7–10 AM)', short: 'NYAM L', p: nyam.l, side: -1, t0: at(k, 10), w: 1.5 }); }
  const mo = G.bars[firstAt(G, at(k, 0))], dop = G.bars[firstAt(G, so)], wop = G.bars[firstAt(G, at(addD(wk0, -1), 18))];
  if (mo && mo.t <= T) add('pools', { kind: 'Midnight open', short: 'MO', p: mo.o, ref: 1, w: 1 });
  if (dop) add('pools', { kind: 'Daily open (6 PM)', short: 'DO', p: dop.o, ref: 1, w: 1 });
  if (wop) add('pools', { kind: 'Weekly open', short: 'WO', p: wop.o, ref: 1, w: 1 });

  // swings and equal highs/lows
  const sw1 = swingsOf(G, T - 5 * D), sw15 = swingsOf(F, T - 3 * D), sw5 = swingsOf(V, T - D);
  { const seen = new Map(); // the same swing on several timeframes becomes one level named after the highest one
    for (const [tf, sw, w] of [['1h', sw1, 1.5], ['15m', sw15, 1], ['5m', sw5, .5]]) sw.forEach(s => {
      const key = s.side + ':' + s.p.toFixed(2), o = seen.get(key); if (o) { o.also.push(tf); o.kind = `${o.tf} swing ${s.side > 0 ? 'high' : 'low'} (also ${o.also.join(', ')})`; o.w += .3; return; }
      const l = { kind: `${tf} swing ${s.side > 0 ? 'high' : 'low'}`, short: `${tf} ${s.side > 0 ? 'SH' : 'SL'}`, p: s.p, side: s.side, tf, t: s.t, status: s.taken ? (s.swept ? 'swept' : 'taken') : 'live', tt: s.taken, w, also: [] };
      seen.set(key, l); });
    seen.forEach(l => add('swings', l)); }
  eqOf(sw1, .12 * a).forEach(e => add('swings', { kind: `1h equal ${e.side > 0 ? 'highs' : 'lows'}`, short: `1h ${e.side > 0 ? 'EQH' : 'EQL'}`, p: e.p, side: e.side, tf: '1h', t: e.t, status: 'live', eq: 1, w: 2.5 }));
  eqOf(sw15, .15 * a15).forEach(e => add('swings', { kind: `15m equal ${e.side > 0 ? 'highs' : 'lows'}`, short: `15m ${e.side > 0 ? 'EQH' : 'EQL'}`, p: e.p, side: e.side, tf: '15m', t: e.t, status: 'live', eq: 1, w: 2 }));
  eqOf(sw5, .15 * a5).forEach(e => add('swings', { kind: `5m equal ${e.side > 0 ? 'highs' : 'lows'}`, short: `5m ${e.side > 0 ? 'EQH' : 'EQL'}`, p: e.p, side: e.side, tf: '5m', t: e.t, status: 'live', eq: 1, w: 1 }));

  // FVGs
  for (const [tf, Sr, from] of [['1h', G, T - 10 * D], ['15m', F, T - 3 * D]]) fvgOf(Sr, from).forEach(g => add('fvg', { kind: `${tf} ${g.d > 0 ? 'bullish' : 'bearish'} FVG`, short: `${tf} ${g.d > 0 ? 'Bull' : 'Bear'} FVG`, p: g.ce, lo: g.lo, hi: g.hi, tf, t: g.t, status: 'live', part: g.part, w: tf === '1h' ? 1.5 : 1, dir: g.d }));

  // order blocks: valid until a candle closes through the far edge; first touch marks them "tested"
  { const obL = [];
    for (const [tf, Sr, from] of [['1h', G, T - 20 * D], ['15m', F, T - 5 * D]]) for (const o of obsOf(Sr, from)) {
      let tested = false, dead = false; for (let q = o.k + 1; q < Sr.bars.length; q++) { const b = Sr.bars[q]; if (o.d > 0 ? b.c < o.lo : b.c > o.hi) { dead = true; break; } if (o.d > 0 ? b.l <= o.hi : b.h >= o.lo) tested = true; }
      const mid = (o.lo + o.hi) / 2; if (dead || o.hi - o.lo > 1.2 * a || Math.abs(mid - c) > 6 * a) continue;
      obL.push({ o, tf, Sr, tested, mid }); }
    // per timeframe and side: the 3 nearest
    const keep = new Set(); for (const tf of ['1h', '15m']) for (const d of [1, -1]) obL.filter(x => x.tf === tf && x.o.d === d).sort((x, y) => Math.abs(x.mid - c) - Math.abs(y.mid - c)).slice(0, 3).forEach(x => keep.add(x));
    for (const { o, tf, tested, mid } of keep) {
      add('ob', { kind: `${tf} ${o.d > 0 ? 'bullish' : 'bearish'} order block${o.sweep ? ' (swept liquidity)' : ''}${tested ? ', tested once and still holding' : ', fresh (not touched yet)'}`, short: `${tf} ${o.d > 0 ? 'Bull' : 'Bear'} OB${tested ? ' (tested)' : ''}`, p: mid, lo: o.lo, hi: o.hi, tf, t: o.t, status: 'live', tested, w: (tf === '1h' ? 1.5 : 1) * (tested ? .7 : 1), dir: o.d }); }
  }

  // opening gaps
  { const nd = []; let f = k; for (let n = 0; n < 8 && nd.length < 5; n++) { if (wd(f) !== 1) { const g = gapAt(G, at(addD(f, -1), 17), at(addD(f, -1), 18)); if (g && g.hi - g.lo > .02 * a && g.t <= T) nd.push(g); } f = prevTD(f); }
    nd.forEach((g, i) => add('gaps', { kind: i === 0 && g.t >= so ? 'NDOG today' : 'NDOG ' + fmtDay(g.t), short: 'NDOG', p: g.ce, lo: g.lo, hi: g.hi, t: g.t, status: g.touched ? 'taken' : 'live', w: 1.5 }));
    const nw = []; let ff = k; for (let n = 0; n < 45 && nw.length < 5; n++) { ff = addD(ff, -1); if (wd(ff) === 5 && at(addD(ff, 2), 18) < T) { const g = gapAt(G, at(ff, 17), at(addD(ff, 2), 18)); if (g && g.hi - g.lo > .02 * a) nw.push(g); } }
    nw.forEach(g => add('gaps', { kind: 'NWOG ' + fmtDay(g.t), short: 'NWOG', p: g.ce, lo: g.lo, hi: g.hi, t: g.t, status: g.touched ? 'taken' : 'live', w: 2 })); }

  // volume profile
  const vpY = vprof(F, at(addD(pk, -1), 18), at(pk, 17)), vpT = vprof(F, so, T + M15), vpW = vprof(F.bars[0].t <= at(addD(wk0, -1), 18) ? F : G, at(addD(wk0, -1), 18), T + H);
  for (const [n, v] of [['Yesterday', vpY], ['Today', vpT], ['This week', vpW]]) if (v) {
    const s = n === 'Yesterday' ? 'Y' : n === 'Today' ? 'T' : 'W';
    add('vp', { kind: `${n} POC`, short: `${s} POC`, p: v.poc, ref: 1, w: 1.5 }); add('vp', { kind: `${n} VAH`, short: `${s} VAH`, p: v.vah, ref: 1, w: 1 }); add('vp', { kind: `${n} VAL`, short: `${s} VAL`, p: v.val, ref: 1, w: 1 });
  }

  // VWAP
  const vw = (a0) => { const x = agg(G, a0, Infinity); if (!x || !(x.v > 0)) return null; const m = x.pv / x.v; return { m, sd: Math.sqrt(Math.max(x.pv2 / x.v - m * m, 0)) }; };
  const vs = (() => { const x = agg(F, so, Infinity); if (!x || !(x.v > 0)) return null; const m = x.pv / x.v; return { m, sd: Math.sqrt(Math.max(x.pv2 / x.v - m * m, 0)) }; })();
  if (vs) { add('vwap', { kind: 'Session VWAP', short: 'VWAP', p: vs.m, ref: 1, w: 1.5 }); if (vs.sd > 0) [1, 2].forEach(n => { add('vwap', { kind: `VWAP +${n}σ band`, short: `VWAP+${n}σ`, p: vs.m + n * vs.sd, ref: 1, w: .7 }); add('vwap', { kind: `VWAP −${n}σ band`, short: `VWAP−${n}σ`, p: vs.m - n * vs.sd, ref: 1, w: .7 }); }); }
  const vwW = vw(at(addD(wk0, -1), 18)), vwM = vw(at(mStart, 0));
  if (vwW) add('vwap', { kind: 'Weekly VWAP', short: 'wVWAP', p: vwW.m, ref: 1, w: 1.2 });
  if (vwM) add('vwap', { kind: 'Monthly VWAP', short: 'mVWAP', p: vwM.m, ref: 1, w: 1.2 });

  // pivots
  if (pd) {
    const P = (pd.h + pd.l + pd.c) / 3, R = pd.h - pd.l;
    [['Daily pivot P', 'P', P, 1.2], ['Daily R1', 'R1', 2 * P - pd.l, 1], ['Daily S1', 'S1', 2 * P - pd.h, 1], ['Daily R2', 'R2', P + R, .8], ['Daily S2', 'S2', P - R, .8], ['Daily R3', 'R3', pd.h + 2 * (P - pd.l), .6], ['Daily S3', 'S3', pd.l - 2 * (pd.h - P), .6],
     ['Fibonacci R .382', 'Fib R1', P + .382 * R, .6], ['Fibonacci S .382', 'Fib S1', P - .382 * R, .6], ['Fibonacci R .618', 'Fib R2', P + .618 * R, .6], ['Fibonacci S .618', 'Fib S2', P - .618 * R, .6],
     ['Camarilla H3', 'Cam H3', pd.c + R * 1.1 / 4, .8], ['Camarilla L3', 'Cam L3', pd.c - R * 1.1 / 4, .8], ['Camarilla H4', 'Cam H4', pd.c + R * 1.1 / 2, .8], ['Camarilla L4', 'Cam L4', pd.c - R * 1.1 / 2, .8]]
      .forEach(([kind, short, p, w]) => add('pivots', { kind, short, p, ref: 1, w }));
  }
  if (pw) { const P = (pw.h + pw.l + pw.c) / 3; [['Weekly pivot P', 'wP', P], ['Weekly R1', 'wR1', 2 * P - pw.l], ['Weekly S1', 'wS1', 2 * P - pw.h]].forEach(([kind, short, p]) => add('pivots', { kind, short, p, ref: 1, w: 1 })); }

  // round numbers
  for (let x = Math.floor((c - 3 * a) / 25) * 25; x <= c + 3 * a; x += 25) { if (Math.abs(x - c) > 3 * a) continue; const big = x % 100 === 0, half = x % 50 === 0; add('round', { kind: big ? `Big figure $${x}` : half ? `Half figure $${x}` : `Quarter $${x}`, short: '$' + x, p: x, ref: 1, w: big ? 1.5 : half ? 1 : .5 }); }

  // ADR / AWR
  let ar = 0, an = 0, d2 = pk; for (let j = 0; j < 14; j++) { const x = agg(G, at(addD(d2, -1), 18), at(d2, 17)); if (x) { ar += x.h - x.l; an++; } d2 = prevTD(d2); }
  const today = agg(F, so, Infinity), adr = an ? ar / an : null; let awr = null;
  { let s = 0, n = 0, w = wk0; for (let j = 0; j < 8; j++) { w = addD(w, -7); const x = agg(G, at(addD(w, -1), 18), at(addD(w, 4), 17)); if (x) { s += x.h - x.l; n++; } } awr = n ? s / n : null; }
  const week = agg(G, at(addD(wk0, -1), 18), Infinity);
  if (adr && today) { add('adr', { kind: 'ADR high (today low + ADR)', short: 'ADR H', p: today.l + adr, ref: 1, w: 1.2 }); add('adr', { kind: 'ADR low (today high − ADR)', short: 'ADR L', p: today.h - adr, ref: 1, w: 1.2 }); add('adr', { kind: 'Half ADR above open', short: '½ADR H', p: (dop ? dop.o : today.o) + adr / 2, ref: 1, w: .6 }); add('adr', { kind: 'Half ADR below open', short: '½ADR L', p: (dop ? dop.o : today.o) - adr / 2, ref: 1, w: .6 }); }
  if (awr && week) { add('adr', { kind: 'AWR high (week low + AWR)', short: 'AWR H', p: week.l + awr, ref: 1, w: 1 }); add('adr', { kind: 'AWR low (week high − AWR)', short: 'AWR L', p: week.h - awr, ref: 1, w: 1 }); }

  // liquidation clusters (estimate)
  const liq = liqMap(F, T - 3 * D, c, a);
  liq.peaks.forEach(z => add('liq', { kind: `${z.side > 0 ? 'Short' : 'Long'} liquidations ~${z.lev}`, short: `${z.side > 0 ? 'Short' : 'Long'} liq`, p: z.p, side: z.side, ref: 1, w: 1 + z.rel, rel: z.rel }));

  // order-flow delta nodes
  const dprof = vprof(F, at(addD(pk, -1), 18), T + M15, Math.max(1, Math.round(a / 6)));
  if (dprof) { const r = dprof.rows.slice().sort((x, y) => y.d - x.d), top = r.slice(0, 2).filter(x => x.d > 0), bot = r.slice(-2).filter(x => x.d < 0);
    top.forEach(x => add('delta', { kind: 'Heavy net buying', short: 'Buy node', p: x.p, ref: 1, w: 1, d: x.d })); bot.forEach(x => add('delta', { kind: 'Heavy net selling', short: 'Sell node', p: x.p, ref: 1, w: 1, d: x.d })); }

  // options and retail (from flows.json)
  const op = flows && flows.options && flows.options.callWall && Date.now() - Date.parse(flows.options.asof) < 4 * D ? flows.options : null;
  if (op) { [['Call wall', 'Call wall', op.callWall, 1.5], ['Put wall', 'Put wall', op.putWall, 1.5], ['Max pain', 'Max pain', op.maxPain, 1.2], ['Gamma flip', 'Γ flip', op.flip, 1.2]].forEach(([kind, short, p, w]) => p && add('options', { kind, short, p: p + (SRC === 'xau' ? spotOff : 0), ref: 1, w })); }
  const rt = flows && flows.retail && flows.retail.longPct != null ? flows.retail : null;
  if (rt) { if (rt.avgLong) add('retail', { kind: 'Retail average long entry', short: 'Retail L avg', p: rt.avgLong, ref: 1, w: 1.2 }); if (rt.avgShort) add('retail', { kind: 'Retail average short entry', short: 'Retail S avg', p: rt.avgShort, ref: 1, w: 1.2 }); }

  // side vs price, distance, chance of a touch
  // footprint levels, when the footprint's trades are loaded
  if (Date.now() - T < 6e4 && window.FPL && window.FPL.levels) try { for (const o of window.FPL.levels()) add('fp', o); } catch (e) { console.error(e); }
  // once a level is taken it stays taken (a later candle revision or calibration change must not revive it)
  if (Date.now() - T < 6e4) for (const l of L) { if (l.t0 == null || !l.side) continue; const key = l.map + '|' + l.kind + '|' + l.t0 + '|' + l.side; const was = TAKEN.get(key);
    if (l.status !== 'live') { if (!was) TAKEN.set(key, { status: l.status, tt: l.tt, p: l.p }); } else if (was && Math.abs(was.p - l.p) < .05 * a) { l.status = was.status; l.tt = was.tt; } }
  if (TAKEN.size > 5000) TAKEN.clear();
  L.forEach(l => { l.pos = l.p > c ? 1 : -1; l.dist = Math.abs(l.p - c); l.datr = l.dist / a; l.live = l.status === 'live'; l.ch1 = l.live ? chance(l.datr, l.pos, 1, T) : NaN; l.ch4 = l.live ? chance(l.datr, l.pos, 4, T) : NaN; });
  return { T, k, c, a, adr, awr, today, week, levels: L, vp: { y: vpY, t: vpT, w: vpW }, dprof, liq, sess: sessOf(T), vwapS: vs, op, rt };
}
function fmtDay(t) { const p = ny(t); return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][p.m - 1] + ' ' + p.d; }

function liqMap(F, from, c, a) {
  const LEV = [[50, .3], [100, .45], [200, .25]], step = Math.max(.5, Math.round(a / 8 * 2) / 2), m = new Map();
  const j0 = firstAt(F, from); if (j0 < 0) return { rows: [], peaks: [], step };
  const B = F.bars, hiAfter = [], loAfter = [];
  let h = -Infinity, l = Infinity; for (let j = B.length - 1; j >= j0; j--) { hiAfter[j] = h; loAfter[j] = l; h = Math.max(h, B[j].h); l = Math.min(l, B[j].l); }
  for (let j = j0; j < B.length; j++) {
    const b = B[j], tp = (b.h + b.l + b.c) / 3;
    for (const [L, w] of LEV) {
      const pl = tp * (1 - 1 / L), ps = tp * (1 + 1 / L), v = b.v * w;
      if (loAfter[j] > pl) { const x = Math.round(pl / step); const r = m.get(x) || { l: 0, s: 0, lev: {} }; r.l += v; r.lev[L] = (r.lev[L] || 0) + v; m.set(x, r); }
      if (hiAfter[j] < ps) { const x = Math.round(ps / step); const r = m.get(x) || { l: 0, s: 0, lev: {} }; r.s += v; r.lev[L] = (r.lev[L] || 0) + v; m.set(x, r); }
    }
  }
  const rows = [...m.entries()].map(([x, r]) => ({ p: x * step, long: r.l, short: r.s, tot: r.l + r.s, lev: Object.entries(r.lev).sort((p, q) => q[1] - p[1])[0][0] + 'x' })).filter(r => Math.abs(r.p - c) <= 4 * a).sort((x, y) => x.p - y.p);
  const mx = Math.max(...rows.map(r => r.tot), 0), peaks = [];
  for (const sd of [1, -1]) {
    const side = rows.filter(r => sd > 0 ? r.p > c : r.p < c).sort((x, y) => y.tot - x.tot), pick = [];
    for (const r of side) { if (pick.length >= 3) break; if (pick.some(q => Math.abs(q.p - r.p) < 3 * step)) continue; pick.push(r); }
    pick.forEach(r => peaks.push({ p: r.p, side: sd, lev: r.lev, rel: mx ? r.tot / mx : 0 }));
  }
  return { rows, peaks, step, max: mx };
}

/* ---------- after the sweep: what price did next, every time a liquidity level was taken in the past year ---------- */
// Event: the first 1h candle that trades through a level. "Swept" = that candle closed back inside the level,
// "Broke" = it closed beyond. Outcome over the next 4 hours, measured from the level in 1h ATR at the time:
// reversal = price got 1 ATR back on the other side of the level first; continuation = price got 1 ATR beyond it first;
// neither = no 1 ATR move either way within 4 hours.
const SWG = ['Previous day high/low', 'Previous week high/low', 'Asian high/low', '1h swing high/low'];
let SW = null;
function sweepGroup(l) { const k = l.kind || ''; return /^Previous day/.test(k) ? 0 : /^Previous week/.test(k) ? 1 : /^Asian/.test(k) ? 2 : l.map === 'swings' && l.tf === '1h' ? 3 : -1; }
function sweepOutcome(G, p, side, j, a, hz = 4) {
  const B = G.bars; let mfeRev = 0, mfeCont = 0;
  for (let q = j + 1; q <= j + hz && q < B.length - 1; q++) {
    const b = B[q], cont = side > 0 ? b.h >= p + a : b.l <= p - a, rev = side > 0 ? b.l <= p - a : b.h >= p + a;
    mfeRev = Math.max(mfeRev, (side > 0 ? p - b.l : b.h - p) / a); mfeCont = Math.max(mfeCont, (side > 0 ? b.h - p : p - b.l) / a);
    if (cont && rev) return { o: (side > 0 ? b.c < p : b.c > p) ? 'rev' : 'cont', mfeRev, mfeCont };
    if (rev) return { o: 'rev', mfeRev, mfeCont }; if (cont) return { o: 'cont', mfeRev, mfeCont };
  }
  return j + hz < B.length - 1 ? { o: 'none', mfeRev, mfeCont } : null; // null = still running
}
function sweepStats() {
  const G = S.h1, B = G.bars, ev = [];
  const firstTake = (p, side, t0, t1) => { const B = G.bars; for (let i = Math.max(0, firstAt(G, t0)); i >= 0 && i < B.length - 1 && B[i].t < t1; i++) if (side > 0 ? B[i].h > p : B[i].l < p) return i; return -1; };
  const push = (g, p, side, j) => { if (j < 20) return; const a = G.atr[j - 1]; if (!(a > 0)) return; const r = sweepOutcome(G, p, side, j, a); if (!r) return; ev.push({ g, side, swept: side > 0 ? B[j].c < p : B[j].c > p, sess: sessOf(B[j].t), t: B[j].t, ...r }); };
  const k0 = tradeDay(B[30 * 24].t), k1 = tradeDay(Date.now());
  for (let k = k0; k <= k1; k = addD(k, 1)) {
    if (wd(k) === 0 || wd(k) === 6) continue; const pk = prevTD(k), so = at(addD(k, -1), 18), eod = at(k, 17);
    const pd = agg(G, at(addD(pk, -1), 18), at(pk, 17)); if (pd) { push(0, pd.h, 1, firstTake(pd.h, 1, so, eod)); push(0, pd.l, -1, firstTake(pd.l, -1, so, eod)); }
    const as = agg(G, at(addD(k, -1), 20), at(k, 0)); if (as) { push(2, as.h, 1, firstTake(as.h, 1, at(k, 0), eod)); push(2, as.l, -1, firstTake(as.l, -1, at(k, 0), eod)); }
    if (wd(k) === 1) { const pw = agg(G, at(addD(k, -8), 18), at(addD(k, -3), 17)); if (pw) { const we = at(addD(k, 4), 17); push(1, pw.h, 1, firstTake(pw.h, 1, so, we)); push(1, pw.l, -1, firstTake(pw.l, -1, so, we)); } }
  }
  // 1h swings: the first take within 5 days of the swing
  const L = 2; for (let j = L + 30 * 24; j < B.length - L - 1; j++) for (const side of [1, -1]) {
    let ok = true; for (let q = 1; q <= L; q++) { if (side > 0 ? !(B[j].h > B[j - q].h && B[j].h >= B[j + q].h) : !(B[j].l < B[j - q].l && B[j].l <= B[j + q].l)) { ok = false; break; } }
    if (!ok) continue; const p = side > 0 ? B[j].h : B[j].l, i = firstTake(p, side, B[j + L].t + H, B[j].t + 5 * D); if (i > 0) push(3, p, side, i);
  }
  const cell = f => { const x = ev.filter(f), n = x.length, c = o => x.filter(e => e.o === o).length; const md = a => { const s = a.slice().sort((p, q) => p - q); return s.length ? s[s.length >> 1] : NaN; };
    return { n, rev: n ? c('rev') / n : NaN, cont: n ? c('cont') / n : NaN, none: n ? c('none') / n : NaN, mRev: md(x.map(e => e.mfeRev)), mCont: md(x.map(e => e.mfeCont)) }; };
  SW = { n: ev.length, from: ev.length ? Math.min(...ev.map(e => e.t)) : null, cell, all: cell(() => true), ev };
  return SW;
}
// the live read: levels taken in the last 4 hours and what the past says about them
function sweepsNow(R) {
  if (!SW) return []; const G = S.h1, now = R.T, out = [];
  for (const l of R.levels) {
    const g = sweepGroup(l); if (g < 0 || !l.tt || now - l.tt > 4 * H || l.status === 'live') continue;
    const side = l.side, j0 = firstAt(G, Math.floor(l.tt / H) * H), j = j0 < 1 ? G.bars.length - 1 : j0, B = G.bars[j], closed = B.t + H <= now;
    // like the backtest, sweep vs break is decided by the close of the 1h candle that took the level
    const swept = closed ? (side > 0 ? B.c < l.p : B.c > l.p) : null, sess = sessOf(l.tt), a = G.atr[j - 1] || R.a;
    const pick = sw => { const st = SW.cell(e => e.g === g && e.swept === sw && e.sess === sess); return st.n >= 25 ? { ...st, local: true } : { ...SW.cell(e => e.g === g && e.swept === sw), local: false }; };
    const use = closed ? pick(swept) : null, alt = closed ? null : { swept: pick(true), broke: pick(false), closeAt: B.t + H };
    const after = agg(S.m5, l.tt, Infinity), back = (side > 0 ? l.p - R.c : R.c - l.p) / a;
    const done = after ? (side > 0 ? (after.l <= l.p - a ? 'rev' : after.h >= l.p + a ? 'cont' : null) : (after.h >= l.p + a ? 'rev' : after.l <= l.p - a ? 'cont' : null)) : null;
    out.push({ l, g, side, swept, closed, sess, a, st: use, alt, back, done, revTarget: l.p - side * a, contTarget: l.p + side * a });
  }
  const seen = new Set(); return out.sort((x, y) => y.l.tt - x.l.tt).filter(x => { const k = x.g + ':' + x.l.p.toFixed(1); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 4);
}

/* ---------- confirmation signals for the live call ---------- */
// Each signal points up (+1), down (-1) or neither (0) at the close of the 15m candle that made the call.
// A signal "agrees" when it points the same way as the call's expected move (reversal of a high = down, etc.).
const SIGN = ['15m trend (EMA 20/50)', '15m RSI 14', '15m MACD', '1h trend (EMA 20/50)', '1h RSI 14', '1h MACD', '4h trend (EMA 20/50)', 'Price vs session VWAP', 'Order flow since 6 PM'];
function indOf(bars) {
  const c = bars.map(b => b.c), ema = (n) => { const k = 2 / (n + 1), o = []; let e = c[0]; for (let i = 0; i < c.length; i++) { e = i ? c[i] * k + e * (1 - k) : c[i]; o.push(e); } return o; };
  const e20 = ema(20), e50 = ema(50), e12 = ema(12), e26 = ema(26), mac = c.map((_, i) => e12[i] - e26[i]);
  const k9 = 2 / 10, hist = []; let s = mac[0]; for (let i = 0; i < mac.length; i++) { s = i ? mac[i] * k9 + s * (1 - k9) : mac[i]; hist.push(mac[i] - s); }
  const rsi = []; let ag = 0, al = 0; for (let i = 0; i < c.length; i++) { const d = i ? c[i] - c[i - 1] : 0, g = Math.max(d, 0), l = Math.max(-d, 0); if (i < 14) { ag += g / 14; al += l / 14; } else { ag = (ag * 13 + g) / 14; al = (al * 13 + l) / 14; } rsi.push(i < 14 ? 50 : al === 0 ? 100 : 100 - 100 / (1 + ag / al)); }
  return { e20, e50, rsi, hist };
}
function to4h(bars) { const m = new Map(); for (const x of bars) { const k = Math.floor(x.t / (4 * H)) * 4 * H, y = m.get(k); if (!y) m.set(k, { ...x, t: k }); else { y.h = Math.max(y.h, x.h); y.l = Math.min(y.l, x.l); y.c = x.c; } } return [...m.values()]; }
let IND = null; // cached indicators for the 1h and 4h series
function indCache() {
  const G = S.h1; if (IND && IND.G === G.bars.length && IND.last === G.bars.at(-1).c) return IND;
  const h4b = to4h(G.bars), h4 = { bars: h4b, tf: 4 * H };
  IND = { G: G.bars.length, last: G.bars.at(-1).c, g: indOf(G.bars), h4, h4i: indOf(h4b) }; return IND;
}
// signals at time tc (the close of a 15m candle) given that candle's index i in 15m series Fs with indicators Fi
function signalsAt(Fs, Fi, i, tc) {
  const G = S.h1, I = indCache(), gj = lastClosed(G, tc), hj = lastClosed(I.h4, tc); if (gj < 50 || i < 50) return null;
  const tr = (e, j) => e.e20[j] > e.e50[j] ? 1 : e.e20[j] < e.e50[j] ? -1 : 0, rs = (e, j) => e.rsi[j] > 52 ? 1 : e.rsi[j] < 48 ? -1 : 0, md = (e, j) => e.hist[j] > 0 ? 1 : e.hist[j] < 0 ? -1 : 0;
  const c = Fs.bars[i].c, so = at(addD(tradeDay(tc - 1), -1), 18), sess = agg(G, so, Math.floor(tc / H) * H); // closed hours only
  const vw = sess && sess.v > 0 ? (c > sess.pv / sess.v ? 1 : -1) : 0, of = sess && sess.v > 0 ? Math.sign(2 * sess.tb - sess.v) : 0;
  return [tr(Fi, i), rs(Fi, i), md(Fi, i), tr(I.g, gj), rs(I.g, gj), md(I.g, gj), hj >= 50 ? tr(I.h4i, hj) : 0, vw, of];
}

/* ---------- features of a take, known at the close of the 15m candle that took the level ---------- */
const FEAT = ['Sweep depth (ATR beyond level)', 'Close distance from level (ATR, + = inside)', 'Rejection wick share', 'Take candle range (ATR)', 'Take candle body with the call (ATR)', 'ADR used so far today', 'Momentum into the level, 4h (ATR)', 'Hour (New York)', 'Day of week', 'Level age (hours)', 'Volume of last hour vs 24h average', 'Confirmation signals score'];
const ADRC = new Map();
function adrAt(k) {
  if (ADRC.has(k)) return ADRC.get(k); const G = S.h1; let s = 0, n = 0, d = k;
  for (let j = 0; j < 14; j++) { d = prevTD(d); const x = agg(G, at(addD(d, -1), 18), at(d, 17)); if (x) { s += x.h - x.l; n++; } }
  const v = n ? s / n : NaN; ADRC.set(k, v); return v;
}
function featAt(Fs, i, p, side, swept, a, t0, ag) {
  const B = Fs.bars, b = B[i], G = S.h1, tc = b.t + M15, dir = swept ? -side : side, rng = Math.max(b.h - b.l, 1e-9);
  const k = tradeDay(tc - 1), so = at(addD(k, -1), 18), day = agg(Fs, so, tc), adr = adrAt(k);
  const wick = side > 0 ? (b.h - Math.max(b.o, b.c)) / rng : (Math.min(b.o, b.c) - b.l) / rng;
  const gj = lastClosed(G, tc); let vr = NaN; if (gj > 24) { let s = 0; for (let q = gj - 24; q < gj; q++) s += G.bars[q].v; vr = s > 0 ? G.bars[gj].v / (s / 24) : NaN; }
  const p0 = B[Math.max(0, i - 16)].c, pn = LQ_ny(tc);
  return [side > 0 ? (b.h - p) / a : (p - b.l) / a, (side > 0 ? p - b.c : b.c - p) / a, wick, (b.h - b.l) / a, (b.c - b.o) / a * dir, day && adr > 0 ? (day.h - day.l) / adr : NaN,
    (b.c - p0) / a * side, pn.h + pn.mi / 60, new Date(k).getUTCDay(), t0 ? (tc - t0) / H : NaN, vr, ag ? ag.reduce((t, x) => t + x, 0) : NaN];
}
const LQ_ny = t => ny(t);

// fair 1:1 test from the entry (the close that made the call): +x ATR in the call's direction before -x ATR against; same bar = loss
function entryOutcome(Fs, i, dir, a, x, hz = 16) {
  const B = Fs.bars, e = B[i].c, tp = e + dir * x * a, sl = e - dir * x * a;
  for (let q = i + 1; q <= i + hz && q < B.length - 1; q++) { const b = B[q], hitS = dir > 0 ? b.l <= sl : b.h >= sl, hitT = dir > 0 ? b.h >= tp : b.l <= tp; if (hitS) return 'loss'; if (hitT) return 'win'; }
  return i + hz < B.length - 1 ? 'none' : null;
}
/* ---------- confluence zone breaks: what price did after a zone where several maps agree was traded through ---------- */
// Backtest zones are rebuilt for every past day from the maps that can be known at the 6 PM open (day and week pools,
// opens, 1h swings, yesterday's volume profile, weekly and monthly VWAP, pivots, ADR bounds, round numbers).
const ZFAM = ['Session pools', 'Swings', 'Volume profile', 'VWAP', 'Pivots', 'ADR range', 'Round numbers'];
function histZones(k) {
  const G = S.h1, pk = prevTD(k), so = at(addD(k, -1), 18), L = [], add = (f, p) => { if (isFinite(p)) L.push({ f, p }); };
  const pd = agg(G, at(addD(pk, -1), 18), at(pk, 17)); if (!pd) return null;
  const dw = wd(k), wk0 = addD(k, -((dw + 6) % 7)), pwk = addD(wk0, -7), pw = agg(G, at(addD(pwk, -1), 18), at(addD(pwk, 4), 17));
  add(0, pd.h); add(0, pd.l); if (pw) { add(0, pw.h); add(0, pw.l); }
  const dop = G.bars[firstAt(G, so)], wop = G.bars[firstAt(G, at(addD(wk0, -1), 18))]; if (!dop) return null; add(0, dop.o); if (wop && wop.t <= so) add(0, wop.o);
  for (const s of swingsOf(G, so - 5 * D)) if (s.t + 3 * H <= so && !(s.taken && s.taken < so)) add(1, s.p);
  const vp = vprof(G, at(addD(pk, -1), 18), at(pk, 17)); if (vp) { add(2, vp.poc); add(2, vp.vah); add(2, vp.val); }
  const vw = a0 => { const x = agg(G, a0, so); return x && x.v > 0 ? x.pv / x.v : NaN; }, pn = ny(so + H);
  if (so > at(addD(wk0, -1), 18) + 6 * H) add(3, vw(at(addD(wk0, -1), 18))); add(3, vw(at(Date.UTC(pn.y, pn.m - 1, 1), 0)));
  const P = (pd.h + pd.l + pd.c) / 3, R = pd.h - pd.l; [P, 2 * P - pd.l, 2 * P - pd.h, P + R, P - R].forEach(p => add(4, p));
  if (pw) { const Q = (pw.h + pw.l + pw.c) / 3; [Q, 2 * Q - pw.l, 2 * Q - pw.h].forEach(p => add(4, p)); }
  let ar = 0, an = 0, d2 = pk; for (let j = 0; j < 14; j++) { const x = agg(G, at(addD(d2, -1), 18), at(d2, 17)); if (x) { ar += x.h - x.l; an++; } d2 = prevTD(d2); }
  if (an) { add(5, dop.o + ar / an); add(5, dop.o - ar / an); }
  const gj = lastClosed(G, so), a = G.atr[gj]; if (!(a > 0)) return null;
  for (let x = Math.floor((dop.o - 3 * a) / 50) * 50; x <= dop.o + 3 * a; x += 50) add(6, x);
  return { so, open: dop.o, a, zones: clusterZ(L.filter(l => Math.abs(l.p - dop.o) <= 3 * a), .15 * a) };
}
function clusterZ(L, band) {
  const s = L.slice().sort((x, y) => x.p - y.p), zs = [];
  for (const l of s) { const z = zs.at(-1); if (z && l.p - z.lo <= band) { z.items.push(l); z.hi = l.p; } else zs.push({ lo: l.p, hi: l.p, items: [l] }); }
  zs.forEach(z => { z.p = z.items.reduce((t, x) => t + x.p, 0) / z.items.length; z.fams = [...new Set(z.items.map(x => x.f))]; z.score = z.fams.length; });
  return zs.filter(z => z.score >= 2);
}
const zBucket = s => s >= 4 ? 2 : s === 3 ? 1 : 0, ZB = ['2 maps agree', '3 maps agree', '4 or more maps agree'];
let ZS = null;
function zoneStats() {
  if (!F15) return null; const G = S.h1, B = F15.bars, ev = [];
  const k0 = tradeDay(Math.max(B[0].t + 8 * D, G.bars[30 * 24].t)), k1 = tradeDay(Date.now());
  for (let k = k0; k <= k1; k = addD(k, 1)) {
    if (wd(k) === 0 || wd(k) === 6) continue; const Z = histZones(k); if (!Z) continue; const eod = at(k, 17), i0 = firstAt(F15, Z.so); if (i0 < 0) continue;
    for (const z of Z.zones) {
      if (Math.abs(z.p - Z.open) < .2 * Z.a) continue; const side = z.p > Z.open ? 1 : -1; let i = -1;
      for (let q = i0; q < B.length - 1 && B[q].t < eod; q++) if (side > 0 ? B[q].h > z.p : B[q].l < z.p) { i = q; break; }
      if (i < 17) continue; const a = G.atr[lastClosed(G, B[i].t)]; if (!(a > 0)) continue;
      const swept = side > 0 ? B[i].c < z.p : B[i].c > z.p, dir = swept ? -side : side, w = entryOutcome(F15, i, dir, a, 1), x = entryOutcome(F15, i, -dir, a, 1);
      const w5 = entryOutcome(F15, i, dir, a, .5), x5 = entryOutcome(F15, i, -dir, a, .5); if (w == null || x == null) continue;
      ev.push({ t: B[i].t, side, score: z.score, b: zBucket(z.score), call: swept ? 'rev' : 'cont', dir, w, x, w5, x5, fams: z.fams });
    }
  }
  ev.sort((a, b) => a.t - b.t); const cutT = ev.length ? ev[Math.floor(ev.length * .6)].t : 0;
  const fair = (f, k = '') => { const y = ev.filter(f), W = y.filter(e => e['w' + k] === 'win').length, L = y.filter(e => e['x' + k] === 'win').length; return { n: y.length, w: W, l: L, p: W + L ? W / (W + L) : NaN }; };
  const both = f => ({ all: fair(f), tr: fair(e => e.t < cutT && f(e)), te: fair(e => e.t >= cutT && f(e)), h: fair(f, '5') });
  const rows = []; for (const c of ['rev', 'cont']) for (let b = 0; b < 3; b++) rows.push({ c, b, ...both(e => e.call === c && e.b === b) });
  // following the opposite of the call (fading it) is the mirror: its win share is 1 - p
  ZS = { n: ev.length, from: ev.length ? ev[0].t : null, cutT, ev, fair, rows, all: both(() => true), rev: both(e => e.call === 'rev'), cont: both(e => e.call === 'cont') };
  return ZS;
}
// live: zones from every map on the site (any status) except the ones that drift with price during the day
const DRIFT = /^(Today |Session VWAP|VWAP [+−-])/;
function zonesNow(R) {
  const M = S.m1, G = S.h1, now = R.T, a = R.a; if (!M || M.bars.length < 200) return [];
  const L = R.levels.filter(l => !DRIFT.test(l.kind) && Math.abs(l.p - R.c) <= 3 * a && !(l.map === 'swings' && l.tf !== '1h') && !(l.t > now - 4 * H)).map(l => ({ f: l.map, p: l.p, l }));
  const B = M.bars, zs = clusterZ(L, .15 * a), i0 = Math.max(130, firstAt(M, now - 4 * H)); if (i0 < 0 || i0 >= B.length) return []; const o = B[i0].o, out = [];
  for (const z of zs) {
    if (Math.abs(z.p - o) < .2 * a) continue; const side = z.p > o ? 1 : -1; let i = -1;
    for (let q = i0; q < B.length; q++) if (side > 0 ? B[q].h > z.p : B[q].l < z.p) { i = q; break; }
    if (i < 0) continue; const m = mssAfter(B, i, side), names = [...new Set(z.items.map(x => x.l.short || x.l.kind))], bk = zBucket(z.score);
    if (!m) { if (B.length - 1 - i <= 60) out.push({ z, side, wait: true, tt: B[i].t, until: B[i].t + 61 * 60e3, names }); continue; }
    const call = m.dir === -side ? 'rev' : 'cont', mb = B[m.j], closed = mb.t + 60e3 <= now, aa = G.atr[lastClosed(G, mb.t)] || a, entry = mb.c, tp = entry + m.dir * aa, sl = entry - m.dir * aa;
    const st = ZM ? ZM.rows.find(r => r.c === call && r.b === bk) : null;
    let res = null; for (let q = m.j + 1; q < B.length && q <= m.j + 240; q++) { const b = B[q], hs = m.dir > 0 ? b.l <= sl : b.h >= sl, ht = m.dir > 0 ? b.h >= tp : b.l <= tp; if (hs) { res = 'loss'; break; } if (ht) { res = 'win'; break; } }
    out.push({ z, side, call, dir: m.dir, signal: m.dir > 0 ? 'BUY' : 'SELL', closed, tt: B[i].t, mt: mb.t, mssLvl: m.lvl, entry, target: tp, stop: sl, a: aa, st, res, names });
  }
  const seen = new Map(); for (const x of out.sort((p, q) => q.z.score - p.z.score)) { const k = x.wait ? 'w' + x.z.p : x.mt + ':' + x.dir; if (!seen.has(k)) seen.set(k, x); } // one signal per 1m shift: the zone with most maps
  return [...seen.values()].sort((x, y) => (y.mt || y.tt) - (x.mt || x.tt)).slice(0, 3);
}

/* ---------- zone break + 1-minute market structure shift (MSS) ---------- */
// After a zone is traded through on 1m candles, wait up to 60 minutes for a 1m close through the latest 1m swing:
// against the take it may be any swing, with the take it must be a swing formed after the take. Signal = that close's direction.
function mssAfter(B, i, side, maxBars = 60) {
  const L = 2, isH = j => j >= L && j + L < B.length && B[j].h > B[j - 1].h && B[j].h > B[j - 2].h && B[j].h >= B[j + 1].h && B[j].h >= B[j + 2].h,
    isL = j => j >= L && j + L < B.length && B[j].l < B[j - 1].l && B[j].l < B[j - 2].l && B[j].l <= B[j + 1].l && B[j].l <= B[j + 2].l;
  let sh = null, sl = null; for (let j = i - 2; j >= Math.max(L, i - 120); j--) { if (sh == null && isH(j)) sh = { p: B[j].h, j }; if (sl == null && isL(j)) sl = { p: B[j].l, j }; if (sh && sl) break; }
  for (let q = i + 1; q <= i + maxBars && q < B.length; q++) {
    const c = q - 2; if (c > i - 2) { if (isH(c)) sh = { p: B[c].h, j: c }; if (isL(c)) sl = { p: B[c].l, j: c }; }
    const dnOk = sl && (side > 0 || sl.j > i), upOk = sh && (side < 0 || sh.j > i);
    if (dnOk && B[q].c < sl.p) return { j: q, dir: -1, lvl: sl.p }; if (upOk && B[q].c > sh.p) return { j: q, dir: 1, lvl: sh.p };
  }
  return null;
}
let M1H = null, m1Loading = false, ZM = null;
async function loadM1Hist(onDone, days = 30) {
  if (m1Loading || M1H) return; m1Loading = true;
  try {
    const ixk = async end => SRC === 'xau' ? (await fj(`indexPriceKlines?pair=XAUUSDT&interval=1m&limit=1000` + (end ? `&endTime=${end}` : ''))).map(a => ({ t: +a[0], o: +a[1], h: +a[2], l: +a[3], c: +a[4], v: 0, tb: 0 })) : kl('PAXGUSDT', '1m', 1000, end);
    let out = [], end; const from = Date.now() - days * D;
    for (let i = 0; i < days * 1.5 + 2; i++) { const b = await ixk(end); if (!b.length) break; out = b.concat(out.filter(x => x.t > b.at(-1).t)); end = b[0].t - 1; if (b[0].t < from || b.length < 1000) break; }
    M1H = series(shift(out), 60e3); zoneMssStats(); onDone && onDone();
  } catch (e) { console.error('1m history', e); } finally { m1Loading = false; }
}
function zoneMssStats() {
  if (!M1H) return null; const G = S.h1, B = M1H.bars, ev = []; let takes = 0, days = 0;
  const k0 = tradeDay(B[0].t + 6 * H), k1 = tradeDay(Date.now());
  for (let k = k0; k <= k1; k = addD(k, 1)) {
    if (wd(k) === 0 || wd(k) === 6) continue; const Z = histZones(k); if (!Z) continue; const eod = at(k, 17), i0 = firstAt(M1H, Z.so); if (i0 < 0 || B[i0].t > Z.so + H) continue; days++;
    for (const z of Z.zones) {
      if (Math.abs(z.p - Z.open) < .2 * Z.a) continue; const side = z.p > Z.open ? 1 : -1; let i = -1;
      for (let q = i0; q < B.length - 1 && B[q].t < eod; q++) if (side > 0 ? B[q].h > z.p : B[q].l < z.p) { i = q; break; }
      if (i < 130) continue; takes++; const m = mssAfter(B, i, side); if (!m) continue; const a = G.atr[lastClosed(G, B[m.j].t)]; if (!(a > 0)) continue;
      const w = entryOutcome(M1H, m.j, m.dir, a, 1, 240), x = entryOutcome(M1H, m.j, -m.dir, a, 1, 240), w5 = entryOutcome(M1H, m.j, m.dir, a, .5, 240), x5 = entryOutcome(M1H, m.j, -m.dir, a, .5, 240);
      if (w == null || x == null) continue;
      ev.push({ t: B[m.j].t, side, score: z.score, b: zBucket(z.score), call: m.dir === -side ? 'rev' : 'cont', dir: m.dir, w, x, w5, x5, wait: m.j - i });
    }
  }
  { const m = new Map(); for (const e of ev) { const k = e.t + ':' + e.dir, o = m.get(k); if (!o || e.score > o.score) m.set(k, e); } ev.length = 0; ev.push(...m.values()); } // one trade per 1m shift
  ev.sort((a, b) => a.t - b.t); const cutT = ev.length ? ev[Math.floor(ev.length * .6)].t : 0;
  const fair = (f, k = '') => { const y = ev.filter(f), W = y.filter(e => e['w' + k] === 'win').length, L = y.filter(e => e['x' + k] === 'win').length; return { n: y.length, w: W, l: L, p: W + L ? W / (W + L) : NaN }; };
  const both = f => ({ all: fair(f), tr: fair(e => e.t < cutT && f(e)), te: fair(e => e.t >= cutT && f(e)), h: fair(f, '5') });
  const rows = []; for (const c of ['rev', 'cont']) for (let b = 0; b < 3; b++) rows.push({ c, b, ...both(e => e.call === c && e.b === b) });
  ZM = { n: ev.length, takes, days, from: B[0].t, cutT, ev, rows, all: both(() => true), rev: both(e => e.call === 'rev'), cont: both(e => e.call === 'cont') };
  return ZM;
}

/* ---------- order blocks: the last opposite candle before a break of structure that left a fair value gap ---------- */
function obsOf(Sr, from, L = 2) {
  const B = Sr.bars, out = [], j0 = Math.max(L + 1, firstAt(Sr, from)); if (j0 < 0) return out; let sh = null, sl = null;
  const isH = j => B[j].h > B[j - 1].h && B[j].h > B[j - 2].h && B[j].h >= B[j + 1].h && B[j].h >= B[j + 2].h, isL = j => B[j].l < B[j - 1].l && B[j].l < B[j - 2].l && B[j].l <= B[j + 1].l && B[j].l <= B[j + 2].l;
  for (let k = Math.max(j0, 30); k < B.length; k++) {
    const c = k - L; if (c >= 2) { if (isH(c)) sh = { p: B[c].h, j: c }; if (isL(c)) sl = { p: B[c].l, j: c }; }
    for (const d of [1, -1]) {
      const s = d > 0 ? sh : sl; if (!s || (d > 0 ? !(B[k].c > s.p) : !(B[k].c < s.p))) continue;
      if (d > 0) sh = null; else sl = null; // one break per swing
      let x = s.j; for (let q = s.j; q <= k; q++) if (d > 0 ? B[q].l < B[x].l : B[q].h > B[x].h) x = q; // the extreme of the leg before the break
      let j = -1; for (let q = x; q >= Math.max(1, x - 5); q--) if (d > 0 ? B[q].c < B[q].o : B[q].c > B[q].o) { j = q; break; } if (j < 0) continue;
      let fvg = false; for (let q = j + 2; q <= k; q++) if (d > 0 ? B[q].l > B[q - 2].h : B[q].h < B[q - 2].l) { fvg = true; break; } if (!fvg) continue;
      let lo = B[j].l, hi = B[j].h; if (d > 0) lo = Math.min(lo, B[x].l); else hi = Math.max(hi, B[x].h);
      let ext = Infinity, exh = -Infinity; for (let q = Math.max(0, x - 20); q < x; q++) { ext = Math.min(ext, B[q].l); exh = Math.max(exh, B[q].h); }
      out.push({ d, lo, hi, j, x, k, t: B[j].t, tc: B[k].t + Sr.tf, sweep: d > 0 ? B[x].l < ext : B[x].h > exh });
    }
  }
  return out;
}
// R-multiple outcome from a limit entry inside bar k: stop checked on the fill bar too
function rOutcome(B, k, entry, dir, R, m, hz) {
  const tp = entry + dir * m * R, sl = entry - dir * R; if (dir > 0 ? B[k].l <= sl : B[k].h >= sl) return 'loss';
  for (let q = k + 1; q <= k + hz && q < B.length - 1; q++) { const b = B[q]; if (dir > 0 ? b.l <= sl : b.h >= sl) return 'loss'; if (dir > 0 ? b.h >= tp : b.l <= tp) return 'win'; }
  return k + hz < B.length - 1 ? 'none' : null;
}
let OBS = null;
function obStats() {
  if (!F15) return null; const G = S.h1, out = [], zc = new Map(), zones = k => { if (!zc.has(k)) zc.set(k, histZones(k) || { zones: [] }); return zc.get(k).zones; };
  for (const [tf, Sr] of [['15m', F15], ['1h', G]]) {
    const B = Sr.bars, from = Math.max(F15.bars[0].t + 8 * D, G.bars[30 * 24].t), wait = tf === '15m' ? 192 : 48, hz = tf === '15m' ? 96 : 24;
    for (const o of obsOf(Sr, from)) {
      let e = -1; for (let q = o.k + 1; q < Math.min(B.length - 1, o.k + wait); q++) { if (o.d > 0 ? B[q].c < o.lo : B[q].c > o.hi) break; if (o.d > 0 ? B[q].l <= o.hi : B[q].h >= o.lo) { e = q; break; } }
      if (e < 0) continue; const a = G.atr[lastClosed(G, B[e].t)]; if (!(a > 0)) continue;
      const entry = o.d > 0 ? Math.min(o.hi, B[e].o) : Math.max(o.lo, B[e].o), stop = o.d > 0 ? o.lo - .05 * a : o.hi + .05 * a, R = Math.abs(entry - stop); if (!(R > .05 * a) || R > 2 * a) continue;
      const r1 = rOutcome(B, e, entry, o.d, R, 1, hz), r2 = rOutcome(B, e, entry, o.d, R, 2, hz), r3 = rOutcome(B, e, entry, o.d, R, 3, hz); if (r1 == null || r2 == null || r3 == null) continue;
      const zs = zones(tradeDay(B[e].t)), inZ = zs.some(z => z.p >= o.lo - .1 * a && z.p <= o.hi + .1 * a);
      out.push({ tf, t: B[e].t, d: o.d, sweep: o.sweep, zone: inZ, r1, r2, r3, size: (o.hi - o.lo) / a });
    }
  }
  out.sort((a, b) => a.t - b.t); const cutT = out.length ? out[Math.floor(out.length * .6)].t : 0;
  const cell = f => { const y = out.filter(f), w = k => y.filter(e => e[k] === 'win').length, l = k => y.filter(e => e[k] === 'loss').length, s = k => { const W = w(k), Lx = l(k); return { w: W, l: Lx, p: W + Lx ? W / (W + Lx) : NaN }; };
    const a = s('r1'), b = s('r2'), c = s('r3'); return { n: y.length, r1: a, r2: b, r3: c, ev2: b.w + b.l ? (2 * b.w - b.l) / (b.w + b.l) : NaN, ev3: c.w + c.l ? (3 * c.w - c.l) / (c.w + c.l) : NaN }; };
  const both = f => ({ all: cell(f), tr: cell(e => e.t < cutT && f(e)), te: cell(e => e.t >= cutT && f(e)) });
  const V = [['Every order block (BOS + FVG)', e => true], ['OB inside a confluence zone', e => e.zone], ['OB that swept liquidity first', e => e.sweep], ['OB in a zone and swept liquidity (the combined strategy)', e => e.zone && e.sweep]];
  OBS = { n: out.length, cutT, from: out.length ? out[0].t : null, ev: out, rows: V.flatMap(([name, f]) => ['15m', '1h'].map(tf => ({ name, tf, ...both(e => e.tf === tf && f(e)) }))) };
  return OBS;
}

/* ---------- live verdict: reversal or continuation, decided at the close of the 15m candle that took the level ---------- */
// Fixed rule, no fitting: 15m candle closed back inside the level -> REVERSAL, closed beyond -> CONTINUATION.
// Its probability and accuracy come from every take of the past year, judged on 15m candles over the next 4 hours
// (target: 1 ATR of the 1h chart, measured from the level).
let VD = null, F15 = null, f15Loading = false;
async function loadF15(onDone) {
  if (f15Loading || F15) return; f15Loading = true;
  try {
    const ixk = async end => SRC === 'xau' ? (await fj(`indexPriceKlines?pair=XAUUSDT&interval=15m&limit=1000` + (end ? `&endTime=${end}` : ''))).map(a => ({ t: +a[0], o: +a[1], h: +a[2], l: +a[3], c: +a[4], v: 0, tb: 0 })) : kl('PAXGUSDT', '15m', 1000, end);
    let out = [], end; const from = Date.now() - 366 * D;
    for (let i = 0; i < 40; i++) { const b = await ixk(end); if (!b.length) break; out = b.concat(out.filter(x => x.t > b.at(-1).t)); end = b[0].t - 1; if (b[0].t < from || b.length < 1000) break; }
    raw.f15 = out; F15 = series(shift(out), M15); verdictStats(); try { zoneStats(); } catch (e) { console.error('zone stats', e); } try { obStats(); } catch (e) { console.error('ob stats', e); } onDone && onDone();
  } catch (e) { console.error('15m history', e); } finally { f15Loading = false; }
}
function verdictStats() {
  if (!F15) return null; const G = S.h1, B = F15.bars, ev = [], Fi = indOf(B);
  const firstTake = (p, side, t0, t1) => { for (let i = Math.max(0, firstAt(F15, t0)); i >= 0 && i < B.length - 1 && B[i].t < t1; i++) if (side > 0 ? B[i].h > p : B[i].l < p) return i; return -1; };
  const push = (g, p, side, i, t0) => { if (i < 17) return; const hj = lastClosed(G, B[i].t); const a = G.atr[hj]; if (!(a > 0)) return; const r = sweepOutcome(F15, p, side, i, a, 16); if (!r) return;
    const swept = side > 0 ? B[i].c < p : B[i].c > p, dir = swept ? -side : side, sg = signalsAt(F15, Fi, i, B[i].t + M15), ag = sg ? sg.map(s => s * dir) : null;
    // second-candle variant: wait for the next 15m close; it must agree, outcome measured from then
    const b2 = B[i + 1], c2 = b2 ? (side > 0 ? b2.c < p : b2.c > p) === swept : false, r2 = b2 ? sweepOutcome(F15, p, side, i + 1, a, 16) : null;
    ev.push({ g, side, swept, call: swept ? 'rev' : 'cont', sess: sessOf(B[i].t), t: B[i].t, ag, f: featAt(F15, i, p, side, swept, a, t0, ag), c2, o2: r2 && r2.o, e5: entryOutcome(F15, i, dir, a, .5), e10: entryOutcome(F15, i, dir, a, 1), x10: entryOutcome(F15, i, -dir, a, 1), x5: entryOutcome(F15, i, -dir, a, .5), e5b: b2 ? entryOutcome(F15, i + 1, dir, a, .5) : null, e10b: b2 ? entryOutcome(F15, i + 1, dir, a, 1) : null, x10b: b2 ? entryOutcome(F15, i + 1, -dir, a, 1) : null, ...r }); };
  const k0 = tradeDay(Math.max(B[0].t + 8 * D, G.bars[30 * 24].t)), k1 = tradeDay(Date.now());
  for (let k = k0; k <= k1; k = addD(k, 1)) {
    if (wd(k) === 0 || wd(k) === 6) continue; const pk = prevTD(k), so = at(addD(k, -1), 18), eod = at(k, 17);
    const pd = agg(G, at(addD(pk, -1), 18), at(pk, 17)); if (pd) { push(0, pd.h, 1, firstTake(pd.h, 1, so, eod), at(pk, 17)); push(0, pd.l, -1, firstTake(pd.l, -1, so, eod), at(pk, 17)); }
    const as = agg(G, at(addD(k, -1), 20), at(k, 0)); if (as) { push(2, as.h, 1, firstTake(as.h, 1, at(k, 0), eod), at(k, 0)); push(2, as.l, -1, firstTake(as.l, -1, at(k, 0), eod), at(k, 0)); }
    if (wd(k) === 1) { const pw = agg(G, at(addD(k, -8), 18), at(addD(k, -3), 17)); if (pw) { const we = at(addD(k, 4), 17); push(1, pw.h, 1, firstTake(pw.h, 1, so, we), at(addD(k, -3), 17)); push(1, pw.l, -1, firstTake(pw.l, -1, so, we), at(addD(k, -3), 17)); } }
  }
  const GB = G.bars, L = 2; for (let j = Math.max(L, firstAt(G, B[0].t + D)); j > 0 && j < GB.length - L - 1; j++) for (const side of [1, -1]) {
    let ok = true; for (let q = 1; q <= L; q++) { if (side > 0 ? !(GB[j].h > GB[j - q].h && GB[j].h >= GB[j + q].h) : !(GB[j].l < GB[j - q].l && GB[j].l <= GB[j + q].l)) { ok = false; break; } }
    if (!ok) continue; const p = side > 0 ? GB[j].h : GB[j].l; push(3, p, side, firstTake(p, side, GB[j + L].t + H, GB[j].t + 5 * D), GB[j].t + H);
  }
  // accuracy of the call: right = outcome matches the call, wrong = the opposite happened, flat = neither in 4 hours
  const cell = f => { const x = ev.filter(f), n = x.length, r = x.filter(e => e.o === e.call).length, w = x.filter(e => e.o !== e.call && e.o !== 'none').length;
    return { n, right: n ? r / n : NaN, wrong: n ? w / n : NaN, flat: n ? (n - r - w) / n : NaN, decided: r + w ? r / (r + w) : NaN }; };
  const score = e => e.ag ? e.ag.reduce((t, x) => t + x, 0) : null;
  const BK = [['−3 or less (signals against)', s => s <= -3], ['−2 to 0', s => s >= -2 && s <= 0], ['+1 to +2', s => s >= 1 && s <= 2], ['+3 to +4', s => s >= 3 && s <= 4], ['+5 or more (strong agreement)', s => s >= 5]];
  const byScore = BK.map(([n, f]) => ({ n, f, c: cell(e => e.ag && f(score(e))) }));
  const bySig = SIGN.map((n, k) => ({ n, agree: cell(e => e.ag && e.ag[k] > 0), against: cell(e => e.ag && e.ag[k] < 0) }));
  // fair test from the entry: of the takes where one side hit 1 ATR (0.5 ATR for k='5') first, how often was it the call's side
  const fair = (f, k = '10', b = false) => { const x = ev.filter(f), w = x.filter(e => e[(b ? 'e' + k + 'b' : 'e' + k)] === 'win').length, l = x.filter(e => e['x' + k + (b ? 'b' : '')] === 'win').length; return { n: x.length, w, l, p: w + l ? w / (w + l) : NaN }; };
  // filter lab: every feature, every quintile range, picked on the first 60% of the year, checked on the last 40%
  const srt = ev.slice().sort((a, b) => a.t - b.t), cutT = srt.length ? srt[Math.floor(srt.length * .6)].t : 0, isTr = e => e.t < cutT, isTe = e => e.t >= cutT, lab = [];
  for (const c of ['rev', 'cont', null]) for (let k = 0; k < FEAT.length; k++) {
    const xs = ev.filter(e => isTr(e) && (!c || e.call === c)).map(e => e.f[k]).filter(isFinite).sort((a, b) => a - b); if (xs.length < 100) continue;
    const qs = [0, .2, .4, .6, .8, 1].map(q => xs[Math.floor(q * (xs.length - 1))]);
    for (let i = 0; i < 5; i++) for (let j = i; j < 5; j++) { if (!i && j === 4) continue; const lo = qs[i], hi = qs[j + 1], f = e => (!c || e.call === c) && isFinite(e.f[k]) && e.f[k] >= lo && e.f[k] <= hi;
      const tr = fair(e => isTr(e) && f(e)); if (tr.w + tr.l < 50) continue; lab.push({ c, k, lo, hi, tr, te: fair(e => isTe(e) && f(e)) }); }
  }
  lab.sort((a, b) => b.tr.p - a.tr.p);
  const labSum = { cutT, top: lab.slice(0, 10), n: lab.length, hold: lab.filter(x => x.tr.p >= .6 && x.te.p >= .6 && x.te.w + x.te.l >= 30).length, wins60: lab.filter(x => x.tr.p >= .6).length,
    base: { tr: fair(isTr), te: fair(isTe) }, base5: { tr: fair(isTr, '5'), te: fair(isTe, '5') }, c2: { tr: fair(e => isTr(e) && e.c2, '10', true), te: fair(e => isTe(e) && e.c2, '10', true) } };
  VD = { n: ev.length, from: ev.length ? Math.min(...ev.map(e => e.t)) : null, cell, fair, lab: labSum, ev, all: cell(() => true), byScore, bySig, score };
  return VD;
}
// what happened after a take, in time order on 1m candles: which of "1 ATR back the other side" (rev) or "1 ATR beyond" (cont)
// came first, counted from the minute after the 1m candle that took the level (5m candles if 1m does not reach back that far)
function callResult(l, side, a) {
  const M = S.m1 && S.m1.bars.length && S.m1.bars[0].t <= l.tt ? S.m1 : S.m5, B = M.bars; let j = Math.max(0, firstAt(M, Math.floor(l.tt / M.tf) * M.tf)); if (j < 0) return null;
  while (j < B.length && !(side > 0 ? B[j].h > l.p : B[j].l < l.p)) j++;
  for (let q = j + 1; q < B.length; q++) { const b = B[q], rev = side > 0 ? b.l <= l.p - a : b.h >= l.p + a, cont = side > 0 ? b.h >= l.p + a : b.l <= l.p - a;
    if (rev && cont) return (side > 0 ? b.c < l.p : b.c > l.p) ? 'rev' : 'cont'; if (rev) return 'rev'; if (cont) return 'cont'; }
  return null;
}
function verdictsNow(R) {
  const G = S.h1, F = S.m15, now = R.T, out = []; let Fi = null;
  for (const l of R.levels) {
    const g = sweepGroup(l); if (g < 0 || !l.tt || now - l.tt > 4 * H || l.status === 'live') continue;
    const side = l.side, i = firstAt(F, Math.floor(l.tt / M15) * M15); if (i < 0) continue; const b = F.bars[i], closed = b.t + M15 <= now;
    const inside = closed ? (side > 0 ? b.c < l.p : b.c > l.p) : (side > 0 ? R.c < l.p : R.c > l.p), call = inside ? 'rev' : 'cont';
    const sess = sessOf(l.tt), a = G.atr[lastClosed(G, l.tt)] || R.a;
    let st = null; if (VD) { const c = VD.cell(e => e.g === g && e.call === call && e.sess === sess); st = c.n >= 30 ? { ...c, local: true } : { ...VD.cell(e => e.g === g && e.call === call), local: false }; } const fr = VD ? VD.fair(e => e.g === g && e.call === call) : null;
    const res = callResult(l, side, a);
    Fi = Fi || indOf(F.bars); const si = closed ? i : Math.max(0, lastClosed(F, now)), sg = signalsAt(F, Fi, si, closed ? b.t + M15 : now), dir = call === 'rev' ? -side : side;
    const ag = sg ? sg.map(s => s * dir) : null, sc = ag ? ag.reduce((t, x) => t + x, 0) : null, bk = VD && sc != null ? VD.byScore.find(x => x.f(sc)) : null;
    out.push({ l, g, side, call, fr, closed, closeAt: b.t + M15, sess, a, st, res, ag, sc, bk, target: call === 'rev' ? l.p - side * a : l.p + side * a, inval: call === 'rev' ? l.p + side * a : l.p - side * a });
  }
  const seen = new Set(); return out.sort((x, y) => y.l.tt - x.l.tt).filter(x => { const k = x.g + ':' + x.l.p.toFixed(1); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 4);
}

/* ---------- anchored VWAPs: volume-weighted average price from key moments (1h bars, perpetual volume) ---------- */
function avwap(t0) { const x = agg(S.h1, t0, Infinity); return x && x.v > 0 ? { p: x.pv / x.v, sd: Math.sqrt(Math.max(x.pv2 / x.v - (x.pv / x.v) ** 2, 0)), v: x.v } : null; }
function anchors(T = Date.now()) {
  const G = S.h1, B = G.bars, k = tradeDay(T), pk = prevTD(k), dw = wd(k), wk0 = addD(k, -((dw + 6) % 7)), p = ny(T), out = [];
  const ext = (a, b, hi) => { let j = -1; for (let i = Math.max(0, firstAt(G, a)); i >= 0 && i < B.length && B[i].t < b; i++) if (j < 0 || (hi ? B[i].h > B[j].h : B[i].l < B[j].l)) j = i; return j; };
  const add = (name, why, t) => { if (t != null && t < T && !out.some(o => o.t === t)) { const v = avwap(t); if (v) out.push({ name, why, t, ...v }); } };
  add('Session open (6 PM)', 'today\'s trading day', at(addD(k, -1), 18));
  add('Week open', 'Sunday 6 PM', at(addD(wk0, -1), 18));
  add('Month open', 'first hour of the month', at(Date.UTC(p.y, p.m - 1, 1), 0));
  const ph = ext(at(addD(pk, -1), 18), at(pk, 17), true), pl = ext(at(addD(pk, -1), 18), at(pk, 17), false);
  if (ph >= 0) add('Previous day high', 'from the hour of the high', B[ph].t); if (pl >= 0) add('Previous day low', 'from the hour of the low', B[pl].t);
  const sh = ext(T - 10 * D, T, true), sl = ext(T - 10 * D, T, false);
  if (sh >= 0) add('10-day high', 'from the hour of the high', B[sh].t); if (sl >= 0) add('10-day low', 'from the hour of the low', B[sl].t);
  let big = -1; for (let i = Math.max(1, firstAt(G, T - 5 * D)); i >= 0 && i < B.length; i++) if (big < 0 || B[i].v > B[big].v) big = i;
  if (big >= 0) add('Biggest volume hour (5 days)', 'often an institutional entry', B[big].t);
  return out;
}
// the last NY trading day of the month (and of the quarter) for T
function monthEnd(T = Date.now()) {
  const p = ny(T); let d = Date.UTC(p.m === 12 ? p.y + 1 : p.y, p.m === 12 ? 0 : p.m, 1); d = addD(d, -1); while (wd(d) === 0 || wd(d) === 6) d = addD(d, -1);
  let n = 0, k = tradeDay(T); for (let x = k; x < d; x = addD(x, 1)) if (wd(x) !== 0 && wd(x) !== 6) n++;
  return { day: d, left: n, quarter: p.m % 3 === 0, year: p.m === 12 };
}

/* ---------- confluence: levels several maps agree on ---------- */
function confluence(R, band = .15) {
  const src = R.levels.filter(l => l.live && l.datr <= 3).sort((x, y) => x.p - y.p), zs = [];
  for (const l of src) { const z = zs.at(-1); if (z && l.p - z.lo <= band * R.a) { z.items.push(l); z.hi = l.p; } else zs.push({ lo: l.p, hi: l.p, items: [l] }); }
  zs.forEach(z => { z.p = z.items.reduce((t, s) => t + s.p * s.w, 0) / z.items.reduce((t, s) => t + s.w, 0); z.maps = [...new Set(z.items.map(s => s.map))]; z.score = z.maps.length; z.weight = z.items.reduce((t, s) => t + s.w, 0); z.pos = z.p > R.c ? 1 : -1; z.datr = Math.abs(z.p - R.c) / R.a; z.ch1 = chance(z.datr, z.pos, 1, R.T); z.ch4 = chance(z.datr, z.pos, 4, R.T); });
  return zs;
}

/* ---------- COT ---------- */
function cot() {
  const R = flows && flows.cot && flows.cot.rows; if (!R || !R.length) return null;
  return R.map((r, i) => { const net = r.mmL - r.mmS, w = R.slice(Math.max(0, i - 155), i + 1).map(x => x.mmL - x.mmS); return { ...r, net, ch: i ? net - (R[i - 1].mmL - R[i - 1].mmS) : null, pct: w.filter(x => x <= net).length / w.length }; });
}

window.LQ = { H, M15, M5, D, S, MAPS, MAP, SESS, boot, refresh, tick, spot, loadFlows, compute, confluence, chance, cot, ny, sessOf, stats: () => ST, flows: () => flows, flowsSrc: () => flowsSrc, spotOk: () => spotOk, offVer: () => offVer, FEAT, SIGN, loadF15, verdicts: () => VD, verdictsNow, zones: () => ZS, zonesNow, zoneMss: () => ZM, obs: () => OBS, obsOf, avwap, anchors, monthEnd, loadM1Hist, m1h: () => M1H, ZB, ZFAM, sweepStats, sweeps: () => SW, sweepsNow, SWG, src: () => SRC, setUserOff, userOff: () => SRC === 'xau' ? spotOff : 0, deltaOf: (a, b) => { const x = agg(S.m5, a, b); return x && x.v > 0 ? { d: 2 * x.tb - x.v, v: x.v, buy: x.tb / x.v } : null; } };
})();
