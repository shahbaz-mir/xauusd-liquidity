/* Footprint chart: how much was bought and sold with market orders at every price inside each candle, from real trades.
   Source: Binance XAUUSDT perpetual aggregated trades. Each aggTrade is one taker order filled at one price; m = true means
   the buyer was the resting order, so a seller hit the bid. Prices are moved onto the spot price the same way as the rest of
   the site (perpetual minus basis, plus the broker adjustment). This is not COMEX: COMEX gold futures order flow is paid data
   and spot gold has no central tape, so these are the real orders of one large gold venue. */
(() => {
const { P, seg, onSeg, ptitle, money, $ } = window.LQUI, ub = () => window.LQUI.basis();
const API = 'https://fapi.binance.com/fapi/v1/aggTrades?symbol=XAUUSDT&limit=1000', // Binance moved futures trade streams to the /market route; the old /ws address is kept as a fallback
WSS = ['wss://fstream.binance.com/market/ws/xauusdt@aggTrade', 'wss://fstream.binance.com/market/stream?streams=xauusdt@aggTrade', 'wss://fstream.binance.com/ws/xauusdt@aggTrade'];
const TF = { '1': 60e3, '5': 300e3, '15': 900e3, '30': 1800e3 }, STEPS = [.1, .2, .5, 1, 2, 5, 10], KEEP = 24 * 3600e3;
const FP = { tr: [], bars: new Map(), keys: [], tf: 300e3, off: 0, raw: false, lastId: 0, firstId: 0, filling: true, buf: [], state: 'idle', note: '',
  started: false, lastEv: 0, lastTr: 0, src: '', backTo: 0, loadingMore: false, thr: Infinity, thrAuto: true, S: 1, wsMiss: 0, wsi: 0 };
window.FP = FP;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const curOff = () => { const b = ub(); return LQ.src() === 'xau' && typeof b === 'number' && isFinite(b) ? -b + LQ.userOff() : 0; };
const fmt = v => v >= 9999.5 ? Math.round(v / 1000) + 'k' : v >= 999.5 ? (v / 1000).toFixed(1) + 'k' : v >= 9.95 ? String(Math.round(v)) : v > 0 ? v.toFixed(1) : '0';
const fLocT = t => new Date(t).toLocaleTimeString('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); // New York time, like the rest of the site
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');

/* ---------- bars: each candle keeps buy and sell volume per 10 cents of displayed price ---------- */
function newBar(t) { return { t, o: NaN, h: -Infinity, l: Infinity, c: NaN, buy: 0, sell: 0, n: 0, cells: new Map(), d: 0, dmin: 0, dmax: 0 }; }
function addBar(x, i) { // i = the trade's index in FP.tr, so each candle knows its own trades
  const st = Math.floor(x.t / FP.tf) * FP.tf; let b = FP.bars.get(st);
  if (!b) { b = newBar(st); b.i0 = i; FP.bars.set(st, b); if (!FP.keys.length || st > FP.keys.at(-1)) FP.keys.push(st); else { FP.keys.push(st); FP.keys.sort((a, c) => a - c); } }
  const p = x.p + FP.off, k = Math.floor(p * 10 + 1e-6), c = b.cells.get(k) || [0, 0];
  if (x.s > 0) { c[0] += x.q; b.buy += x.q; b.d += x.q; } else { c[1] += x.q; b.sell += x.q; b.d -= x.q; }
  b.cells.set(k, c); if (b.d > b.dmax) b.dmax = b.d; if (b.d < b.dmin) b.dmin = b.d;
  if (!b.n) b.o = p; b.c = p; if (i < b.i0) b.i0 = i; b.i1 = Math.max(b.i1 ?? i, i); if (p > b.h) b.h = p; if (p < b.l) b.l = p; b.n++;
}
function rebuild() { FP.bars = new Map(); FP.keys = []; FP.tr.forEach(addBar); autoThr(); FP.dirty = true; }
function autoThr() { // a big trade = one of the largest 0.5% of orders in the loaded history
  if (!FP.thrAuto) return; const n = FP.tr.length; if (n < 200) { FP.thr = Infinity; return; }
  const s = []; for (let i = Math.max(0, n - 60000); i < n; i++) s.push(FP.tr[i].q); s.sort((a, b) => a - b); FP.thr = Math.max(s[Math.floor(s.length * .995)], 1);
}

/* ---------- trades: newest page first, then the live stream, then older pages in the background ---------- */
const conv = t => ({ t: +t.T, p: +t.p, q: +t.q, s: t.m ? -1 : 1, id: +t.a });
function add(t) { // t: a raw aggTrade with a higher id than anything kept
  const x = conv(t); if (!(x.p > 0 && x.q > 0)) return; FP.tr.push(x); FP.lastId = x.id; if (!FP.firstId) FP.firstId = x.id; addBar(x, FP.tr.length - 1); FP.lastTr = Date.now(); FP.dirty = true; FP.cnt = (FP.cnt || 0) + 1;
  if (t.E) FP.lag = Date.now() - +t.E; // how long the trade took to reach this browser
}
async function get(q) {
  const r = await fetch(API + q, { cache: 'no-store' }); if (r.status === 429 || r.status === 418) { FP.note = 'Binance asked to slow down; history paused.'; throw new Error('rate'); }
  if (!r.ok) throw new Error('http ' + r.status); return r.json();
}
function onTrade(t) {
  FP.lastEv = Date.now(); const id = +t.a; if (!id) return;
  if (FP.filling) { FP.buf.push(t); return; }
  if (id <= FP.lastId) return;
  if (FP.lastId && id > FP.lastId + 1) { FP.buf = [t]; fill(); return; } // missed some: fetch the gap first
  add(t);
}
async function fill() { // fetch everything after lastId, then replay what the stream sent meanwhile
  FP.filling = true;
  try { for (let i = 0; i < 20; i++) { const a = await get('&fromId=' + (FP.lastId + 1)); for (const t of a) if (+t.a > FP.lastId) add(t); if (a.length < 1000) break; await sleep(200); } } catch (e) { }
  const q = FP.buf.sort((a, b) => a.a - b.a); FP.buf = []; FP.filling = false; for (const t of q) if (+t.a > FP.lastId) add(t);
}
async function older(hours, maxPages, pace = 250) { // page backwards from the oldest trade kept
  if (FP.loadingMore || !FP.firstId) return; FP.loadingMore = true; const stop = (FP.tr.length ? FP.tr[0].t : Date.now()) - hours * 3600e3; let got = [], pages = 0;
  try {
    while (pages < maxPages && FP.firstId > 1) {
      const from = Math.max(1, FP.firstId - 1000), a = await get('&fromId=' + from), xs = a.map(conv).filter(x => x.id < FP.firstId && x.p > 0 && x.q > 0);
      if (!xs.length) break; got = xs.concat(got); FP.firstId = xs[0].id; pages++;
      if (pages % (pace > 250 ? 20 : 5) === 0 || xs[0].t <= stop) { FP.tr = got.concat(FP.tr); got = []; rebuild(); }
      if (xs[0].t <= stop) break; await sleep(pace);
    }
  } catch (e) { }
  if (got.length) { FP.tr = got.concat(FP.tr); rebuild(); }
  FP.backTo = FP.tr.length ? FP.tr[0].t : 0; FP.loadingMore = false;
}
function sock() {
  try { FP.ws && (FP.ws.onclose = null, FP.ws.close()); } catch (e) { }
  const url = WSS[(FP.wsi || 0) % WSS.length]; let ws; try { ws = FP.ws = new WebSocket(url); } catch (e) { FP.wsi = (FP.wsi || 0) + 1; setTimeout(sock, 3000); return; }
  ws.onmessage = ev => { const m = JSON.parse(ev.data), j = m.data || m; if (j.e === 'aggTrade') { FP.src = 'stream'; FP.wsMiss = 0; ws._got = true; FP.wsUrl = url; onTrade(j); } };
  ws.onopen = () => { FP.tries = 0; };
  ws.onclose = () => { FP.tries = (FP.tries || 0) + 1; if (!ws._got) FP.wsi = (FP.wsi || 0) + 1; setTimeout(sock, Math.min(20e3, 1e3 * Math.ceil(FP.tries / WSS.length))); };
  ws.onerror = () => { try { ws.close(); } catch (e) { } };
}
async function poll() { // the stream is quiet or blocked: fetch new trades, and switch stream address if this one sends nothing
  if (FP.filling || !FP.lastId || Date.now() - FP.lastEv < 3000) return;
  try { const a = await get('&fromId=' + (FP.lastId + 1)); FP.lastEv = Date.now(); FP.src = 'REST'; let n = 0; for (const t of a) if (+t.a > FP.lastId) { add(t); n++; }
    if (n && FP.ws && FP.ws.readyState === 1 && ++FP.wsMiss >= 2) { FP.wsMiss = 0; FP.wsi = (FP.wsi || 0) + 1; sock(); } } catch (e) { }
}
function trim() { const cut = Date.now() - KEEP; if (FP.tr.length && FP.tr[0].t < cut) { const i = FP.tr.findIndex(x => x.t >= cut); FP.tr = FP.tr.slice(i < 0 ? FP.tr.length : i); FP.firstId = FP.tr.length ? FP.tr[0].id : FP.firstId; rebuild(); } }
FP.start = async () => {
  if (FP.started) return; FP.started = true; FP.state = 'loading'; FP.filling = true; FP.buf = []; FP.lastId = 0; sock();
  for (let i = 0; i < 16 && LQ.src() === 'xau' && !(typeof ub() === 'number' && isFinite(ub())); i++) await sleep(500); // wait for the spot basis
  FP.off = curOff(); FP.raw = !(LQ.src() === 'xau' && typeof ub() === 'number' && isFinite(ub()));
  let a = null; for (let i = 0; i < 3 && !a; i++) { try { a = await get(''); } catch (e) { await sleep(1500); } }
  if (!a) { FP.state = 'blocked'; FP.filling = false; FP.buf = []; setTimeout(() => { FP.started = false; FP.start(); }, 60e3); return; }
  FP.tr = []; FP.firstId = 0; for (const t of a) add(t); FP.filling = false; FP.state = 'live';
  const q = FP.buf.sort((x, y) => x.a - y.a); FP.buf = []; if (q.length && +q[0].a > FP.lastId + 1) { FP.buf = q; fill(); } else for (const t of q) if (+t.a > FP.lastId) add(t);
  autoThr(); setInterval(poll, 1500); setInterval(trim, 600e3); setInterval(autoThr, 30e3);
  await older(4, 60); await older(20, 300, 900); // then back to 24 hours, slowly, so the order-flow reads have history (Binance allows about 120 of these calls a minute)
};

/* ---------- per-candle rows at the chosen row size, with imbalances and the point of control ---------- */
function rowsOf(b, S) {
  const m = Math.round(S * 10), R = new Map();
  for (const [k, [bu, se]] of b.cells) { const r = Math.floor(k / m), c = R.get(r) || [0, 0]; c[0] += bu; c[1] += se; R.set(r, c); }
  let poc = null, pv = -1, mx = 0; for (const [r, c] of R) { const v = c[0] + c[1]; if (v > pv) { pv = v; poc = r; } if (v > mx) mx = v; }
  const minV = Math.max(.5, mx * .04), imb = new Map(); // diagonal: buying at a row against selling one row lower, 3 to 1 or more
  for (const [r, c] of R) { const lo = R.get(r - 1), hi = R.get(r + 1); let f = 0;
    if (c[0] >= minV && c[0] >= 3 * Math.max(lo ? lo[1] : 0, .1)) f |= 1;
    if (c[1] >= minV && c[1] >= 3 * Math.max(hi ? hi[0] : 0, .1)) f |= 2; if (f) imb.set(r, f); }
  return { R, poc, mx, imb };
}
// closed candles never change, so their rows are kept until the candle gets a new trade or the row size changes
function rowsC(b, S) { const c = b._rc; if (c && c.S === S && c.n === b.n) return c.v; const v = rowsOf(b, S); b._rc = { S, n: b.n, v }; return v; }
function bigsC(b) { const c = b._bg; if (c && c.thr === FP.thr && c.n === b.n) return c.v; const v = []; if (isFinite(FP.thr)) for (let i = b.i0; i <= b.i1; i++) { const x = FP.tr[i]; if (x && x.q >= FP.thr) v.push(x); } b._bg = { thr: FP.thr, n: b.n, v }; return v; }
function stacks(S) { // 3 or more imbalanced rows in a row: aggressive buyers or sellers stepped in there
  const out = [], keys = FP.keys;
  keys.forEach((t, bi) => { const b = FP.bars.get(t), { imb } = rowsC(b, S), rs = [...imb.keys()].sort((a, c) => a - c);
    for (const side of [1, 2]) { let run = []; const flush = () => { if (run.length >= 3) out.push({ t, bi, side: side === 1 ? 1 : -1, lo: run[0] * S, hi: (run.at(-1) + 1) * S, n: run.length }); run = []; };
      for (const r of rs) { if (!(imb.get(r) & side)) { flush(); continue; } if (run.length && r !== run.at(-1) + 1) flush(); run.push(r); } flush(); } });
  for (const z of out) { z.tested = null; for (let j = z.bi + 1; j < keys.length; j++) { const b = FP.bars.get(keys[j]); if (z.side > 0 ? b.l <= z.hi - S * .5 : b.h >= z.lo + S * .5) { z.tested = b.t; break; } } }
  return out;
}

/* ---------- drawing ---------- */
const st = { tf: '5', step: 'auto', pan: 0, big: true, zones: true, colW: 96 };
function pickStep(range, h) { const maxRows = Math.max(8, Math.floor(h / 15)); for (const s of STEPS) if (range / s <= maxRows) return s; return STEPS.at(-1); }
function draw(cv) {
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight; if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#0a0f1e'; g.fillRect(0, 0, W, H);
  g.font = '13px Inter,system-ui'; g.fillStyle = '#9aa7bb';
  if (!FP.keys.length) { g.fillText(FP.state === 'blocked' ? 'Binance XAUUSDT trades are not reaching this browser right now.' : 'Loading Binance gold trades…', 20, 30); FP.view = null; return; }
  const axisW = 64, profW = Math.min(130, W * .14), botH = 58, CW = W - axisW - profW, CH = H - botH, colW = st.colW, nVis = Math.max(1, Math.floor(CW / colW));
  st.pan = Math.max(0, Math.min(st.pan, FP.keys.length - 1)); const end = FP.keys.length - st.pan, start = Math.max(0, end - nVis), vis = FP.keys.slice(start, end).map(t => FP.bars.get(t));
  let hi = -Infinity, lo = Infinity; for (const b of vis) { if (b.h > hi) hi = b.h; if (b.l < lo) lo = b.l; }
  const range = Math.max(hi - lo, .5), S = st.step === 'auto' ? pickStep(range, CH - 20) : +st.step; FP.S = S;
  const r0 = Math.floor(lo / S), r1 = Math.floor(hi / S), nR = r1 - r0 + 1, rowH = Math.min(24, (CH - 20) / nR), top = (CH - nR * rowH) / 2;
  const yR = r => top + (r1 - r) * rowH, yP = p => top + (r1 + 1 - p / S) * rowH, text = rowH >= 11;
  const rows = vis.map(b => rowsC(b, S)); let maxV = 0; for (const x of rows) if (x.mx > maxV) maxV = x.mx;
  const x0 = CW - vis.length * colW; // newest candle on the right edge
  // untested stacked imbalance zones, from the candle that made them to the right edge
  if (st.zones) for (const z of FP.zones || []) { if (z.tested || z.hi < lo - S || z.lo > hi + S) continue; const ci = vis.findIndex(b => b.t === z.t); const zx = ci < 0 ? (z.t < vis[0].t ? 0 : CW) : x0 + ci * colW;
    g.fillStyle = z.side > 0 ? 'rgba(46,229,157,.10)' : 'rgba(255,95,109,.10)'; g.fillRect(zx, yP(z.hi), CW - zx, yP(z.lo) - yP(z.hi)); }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  vis.forEach((b, ci) => {
    const X = x0 + ci * colW, { R, poc, imb } = rows[ci];
    for (const [r, [bu, se]] of R) {
      const v = bu + se, Y = yR(r), a = .10 + .62 * Math.sqrt(v / (maxV || 1)), up = bu >= se;
      g.fillStyle = up ? `rgba(46,229,157,${a.toFixed(3)})` : `rgba(255,95,109,${a.toFixed(3)})`; g.fillRect(X + 12, Y + .5, colW - 16, Math.max(1, rowH - 1));
      if (r === poc) { g.strokeStyle = '#ffd23f'; g.lineWidth = 1.5; g.strokeRect(X + 12.5, Y + 1, colW - 17, Math.max(1, rowH - 2)); }
      if (text) { const f = imb.get(r) || 0, cx = X + 12 + (colW - 16) / 2, fs = Math.min(12, rowH - 2);
        g.font = `${f & 2 ? 'bold ' : ''}${fs}px Inter,system-ui`; g.fillStyle = f & 2 ? '#ff8f99' : '#e8eef7'; g.textAlign = 'right'; g.fillText(fmt(se), cx - 5, Y + rowH / 2);
        g.font = `${f & 1 ? 'bold ' : ''}${fs}px Inter,system-ui`; g.fillStyle = f & 1 ? '#6dfbbf' : '#e8eef7'; g.textAlign = 'left'; g.fillText(fmt(bu), cx + 5, Y + rowH / 2);
        g.fillStyle = 'rgba(255,255,255,.35)'; g.textAlign = 'center'; g.fillText('×', cx, Y + rowH / 2); }
    }
    // the candle itself, thin, on the left of its column
    const upC = b.c >= b.o, col = upC ? '#2ee59d' : '#ff5f6d'; g.fillStyle = col; g.fillRect(X + 6, yP(b.h), 1.5, Math.max(1, yP(b.l) - yP(b.h)));
    const yo = yP(b.o), yc = yP(b.c); g.fillRect(X + 3.5, Math.min(yo, yc), 6, Math.max(1.5, Math.abs(yc - yo)));
    // big orders: circles at their price
    if (st.big) for (const x of bigsC(b)) {
      const rr = Math.min(16, 4 + 5 * Math.sqrt(x.q / FP.thr - .9)); g.beginPath(); g.arc(X + colW - 12, yP(x.p + FP.off), rr, 0, 7); g.fillStyle = x.s > 0 ? 'rgba(46,229,157,.35)' : 'rgba(255,95,109,.35)'; g.fill(); g.strokeStyle = x.s > 0 ? '#2ee59d' : '#ff5f6d'; g.lineWidth = 1.2; g.stroke(); }
    // bottom rows: delta, volume, time
    g.font = '11px Inter,system-ui'; g.textAlign = 'center'; const cx = X + colW / 2;
    g.fillStyle = b.d >= 0 ? '#2ee59d' : '#ff5f6d'; g.fillText((b.d >= 0 ? '+' : '−') + fmt(Math.abs(b.d)), cx, CH + 10);
    g.fillStyle = '#c7d1df'; g.fillText(fmt(b.buy + b.sell), cx, CH + 27); g.fillStyle = '#7d8aa0'; g.fillText(fLocT(b.t), cx, CH + 45);
    g.strokeStyle = 'rgba(255,255,255,.05)'; g.lineWidth = 1; g.beginPath(); g.moveTo(X + colW + .5, 0); g.lineTo(X + colW + .5, H); g.stroke();
  });
  g.textAlign = 'left'; g.font = '10.5px Inter,system-ui'; g.fillStyle = '#7d8aa0'; g.fillText('Delta', 4, CH + 10); g.fillText('Volume', 4, CH + 27);
  g.strokeStyle = 'rgba(255,255,255,.12)'; g.beginPath(); g.moveTo(0, CH + .5); g.lineTo(CW + profW, CH + .5); g.stroke();
  // volume profile of the visible candles (sell left of the split, buy right)
  const PX = CW, prof = new Map(); let pm = 0; for (const x of rows) for (const [r, c] of x.R) { const o = prof.get(r) || [0, 0]; o[0] += c[0]; o[1] += c[1]; prof.set(r, o); }
  for (const c of prof.values()) if (c[0] + c[1] > pm) pm = c[0] + c[1];
  g.fillStyle = '#0f1628'; g.fillRect(PX, 0, profW, CH);
  for (const [r, [bu, se]] of prof) { const Y = yR(r), w = (profW - 8) * (bu + se) / (pm || 1), ws = w * se / ((bu + se) || 1); g.fillStyle = 'rgba(255,95,109,.8)'; g.fillRect(PX + 4, Y + .5, ws, Math.max(1, rowH - 1)); g.fillStyle = 'rgba(46,229,157,.8)'; g.fillRect(PX + 4 + ws, Y + .5, w - ws, Math.max(1, rowH - 1)); }
  // price axis
  g.fillStyle = '#9aa7bb'; g.font = '11px Inter,system-ui'; g.textBaseline = 'middle'; const every = Math.max(1, Math.ceil(16 / rowH));
  for (let r = r0; r <= r1 + 1; r++) { if ((r - r0) % every) continue; const Y = yR(r - 1) ; if (Y < 0 || Y > CH) continue; g.fillText((r * S).toFixed(S < 1 ? 1 : 0), CW + profW + 6, Y); }
  // last trade price
  const last = FP.tr.at(-1); if (last && st.pan === 0) { const lp = last.p + FP.off, Y = yP(lp); g.setLineDash([4, 4]); g.strokeStyle = 'rgba(255,255,255,.5)'; g.beginPath(); g.moveTo(0, Y); g.lineTo(CW + profW, Y); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#ffffff'; g.fillRect(CW + profW, Y - 8, axisW, 16); g.fillStyle = '#0a0f1e'; g.font = 'bold 11px Inter,system-ui'; g.fillText(lp.toFixed(2), CW + profW + 4, Y); }
  FP.view = { vis, rows, x0, colW, yR, r0, r1, rowH, S, CW, CH, top };
}

/* ---------- page ---------- */
P.footprint = {
  mount(m) {
    FP.start();
    m.innerHTML = ptitle('Footprint chart', 'Every candle split by price: how much was sold with market orders (left number, hitting the bid) and bought (right number, lifting the offer) at each price. Big orders, imbalances and stacked imbalances show where aggressive traders filled.') +
      `<div class="callout"><b>Real trades from Binance, not COMEX.</b> These are the actual market orders on the Binance XAUUSDT perpetual (a gold contract that tracks XAU/USD), moved onto the spot price like the rest of the site. COMEX gold futures order flow is paid data and spot gold has no central tape, so this shows one large gold venue, not every dealer's orders. Sizes are in ounces. <span id="fpraw"></span></div>` +
      `<div id="fpblock"></div>` +
      `<div class="card"><div class="hd"><h3>XAU/USD footprint</h3><span class="sub" id="fps"></span><span class="right">${seg('fptf', [['1', '1m'], ['5', '5m'], ['15', '15m'], ['30', '30m']], st.tf)}${seg('fpst', [['auto', 'Auto rows'], ['0.5', '$0.5'], ['1', '$1'], ['2', '$2'], ['5', '$5']], st.step)}<div class="seg"><button id="fpbig" class="${st.big ? 'on' : ''}">Big orders</button><button id="fpzn" class="${st.zones ? 'on' : ''}">Zones</button><button id="fplast">Latest</button></div></span></div>
        <div class="bd flush" style="position:relative"><canvas id="fpc" style="display:block;width:100%;height:620px;cursor:grab;touch-action:pan-y"></canvas><div id="fptip" class="tip"></div></div>
        <div class="legend" style="padding:10px 16px;border-top:1px solid var(--line2)"><span>Each cell: <b>sold × bought</b> (oz)</span><span><span class="sw" style="background:#2ee59d"></span>More buying</span><span><span class="sw" style="background:#ff5f6d"></span>More selling</span><span><span class="sw" style="background:transparent;border:1.5px solid #ffd23f"></span>Point of control (most volume)</span><span><b style="color:#0fbf7a">Bold green</b> / <b style="color:#e04a58">bold red</b> = 3:1 imbalance</span><span>○ big order</span><span>Shaded band = untested stacked imbalance</span><span class="faint">Drag or scroll to see older candles</span></div></div>` +
      (window.FPR ? window.FPR.html() : '') +
      `<div class="grid2"><div class="card"><div class="hd"><h3>Big orders</h3><span class="sub" id="fpbs"></span><span class="right">${seg('fpthr', [['auto', 'Auto'], ['5', '5 oz'], ['10', '10 oz'], ['25', '25 oz'], ['50', '50 oz']], FP.thrAuto ? 'auto' : String(FP.thr))}</span></div><div class="bd flush" id="fpbig2"></div></div>
        <div class="card"><div class="hd"><h3>Stacked imbalance zones</h3><span class="sub">3+ imbalanced rows in a row</span></div><div class="bd flush" id="fpz"></div></div></div>` +
      `<div class="card"><div class="hd"><h3>How to read it</h3></div><div class="bd note"><p><b>Delta</b> under each candle is bought minus sold. A candle that closes up with negative delta means sellers kept hitting the bid but price still rose: passive buyers absorbed them. <b>Imbalance</b>: buying at one price at least 3 times the selling one row lower (or the other way round); bold numbers mark them. <b>Stacked imbalance</b>: three or more of those on top of each other, where aggressive buyers or sellers pushed through. Untested zones are shaded until price trades back into them; they often act as support or resistance on the retest. <b>Point of control</b> (yellow box) is the price with the most volume in that candle. <b>Big orders</b> are single market orders far larger than usual.</p><p>Use it with the liquidity maps: a stacked imbalance or a big order right at a swept session high or an equal-lows pool tells you who stepped in there. History starts about 4 hours back when you open the page, fills in to 24 hours over the next few minutes and keeps 24 hours in this tab.</p></div></div>`;
    onSeg('fptf', v => { st.tf = v; FP.tf = TF[v]; st.pan = 0; rebuild(); });
    onSeg('fpst', v => { st.step = v; });
    onSeg('fpthr', v => { if (v === 'auto') { FP.thrAuto = true; autoThr(); } else { FP.thrAuto = false; FP.thr = +v; } P.footprint.panel(); });
    $('fpbig').onclick = () => { st.big = !st.big; $('fpbig').classList.toggle('on', st.big); };
    $('fpzn').onclick = () => { st.zones = !st.zones; $('fpzn').classList.toggle('on', st.zones); };
    $('fplast').onclick = () => { st.pan = 0; };
    const cv = $('fpc'); let drag = null;
    cv.onpointerdown = e => { drag = { x: e.clientX, pan: st.pan }; cv.style.cursor = 'grabbing'; try { cv.setPointerCapture(e.pointerId); } catch (x) { } };
    cv.onpointerup = cv.onpointercancel = () => { drag = null; cv.style.cursor = 'grab'; };
    cv.onwheel = e => { if (Math.abs(e.deltaX) < 2 && Math.abs(e.deltaY) < 2) return; e.preventDefault(); st.pan = Math.max(0, st.pan + Math.sign(e.deltaY || e.deltaX)); };
    cv.onpointermove = e => {
      if (drag) { st.pan = Math.max(0, Math.round(drag.pan + (e.clientX - drag.x) / st.colW)); return; }
      const V = FP.view, tip = $('fptip'); if (!V) return; const r = cv.getBoundingClientRect(), X = e.clientX - r.left, Y = e.clientY - r.top, ci = Math.floor((X - V.x0) / V.colW);
      if (ci < 0 || ci >= V.vis.length || X > V.CW || Y > V.CH) { tip.style.display = 'none'; return; }
      const b = V.vis[ci], row = V.r1 - Math.floor((Y - V.top) / V.rowH), c = V.rows[ci].R.get(row) || [0, 0];
      tip.style.display = 'block'; tip.style.position = 'absolute'; tip.style.left = Math.min(X + 14, r.width - 230) + 'px'; tip.style.top = (Y + 12) + 'px';
      tip.innerHTML = `<b>${fLocT(b.t)}</b> · $${money(row * V.S)}–${money((row + 1) * V.S)}<br>Bought ${c[0].toFixed(2)} oz · sold ${c[1].toFixed(2)} oz · delta ${(c[0] - c[1] >= 0 ? '+' : '−')}${Math.abs(c[0] - c[1]).toFixed(2)}<br><span class="faint">Candle: ${fmt(b.buy + b.sell)} oz, delta ${(b.d >= 0 ? '+' : '−')}${fmt(Math.abs(b.d))}, ${b.n.toLocaleString('en-US')} orders</span>`;
    };
    cv.onpointerleave = () => { $('fptip').style.display = 'none'; };
    // redraw on the next screen frame after every new trade (up to the screen's refresh rate, usually 60 times a second)
    cancelAnimationFrame(FP.raf); let sig = '';
    const frame = () => { if (!document.getElementById('fpc')) return; const s = [st.tf, st.step, st.pan, st.big, st.zones, FP.thr, cv.clientWidth, cv.clientHeight].join();
      if (FP.dirty || s !== sig) { FP.dirty = false; sig = s; draw(cv); FP.frames = (FP.frames || 0) + 1; } FP.raf = requestAnimationFrame(frame); };
    FP.dirty = true; FP.raf = requestAnimationFrame(frame);
    clearInterval(FP.slow); FP.slow = setInterval(() => { if (!document.getElementById('fpc')) { clearInterval(FP.slow); return; } P.footprint.panel(); }, 1000);
    P.footprint.panel();
  },
  update() { },
  panel() {
    const o = curOff(); if (FP.state === 'live' && !FP.raw && Math.abs(o - FP.off) >= .05) { FP.off = o; rebuild(); } // broker adjustment or basis moved
    if (FP.state === 'live' && FP.raw && LQ.src() === 'xau' && typeof ub() === 'number') { FP.raw = false; FP.off = o; rebuild(); }
    $('fpraw').textContent = FP.raw && FP.state === 'live' ? 'The spot adjustment is not available in this browser, so prices here are the perpetual\'s own (a few dollars from spot).' : '';
    $('fpblock').innerHTML = FP.state === 'blocked' ? '<div class="callout" style="border-left-color:var(--dn)"><b>No trades yet.</b> Binance XAUUSDT trades are not reaching this browser. Binance blocks its futures data in some countries (for example the United States) and some networks block it too. This page tries again every minute.</div>' : '';
    const age = FP.lastEv ? (Date.now() - FP.lastEv) / 1000 : Infinity;
    $('fps').textContent = FP.state === 'loading' ? 'loading trades…' : FP.state === 'blocked' ? 'not reachable' : `${FP.tr.length.toLocaleString('en-US')} orders since ${FP.tr.length ? fLocT(FP.tr[0].t) : '—'}${FP.loadingMore ? ' (loading older…)' : ''} · ${age < 8 ? 'live' : 'quiet ' + Math.round(age) + 's'}${FP.src === 'REST' ? ' (stream not reaching this browser, refreshed every 1.5 s)' : ` · ${FP.rate || 0} trades/s · redrawn on every trade`}${FP.src !== 'REST' && FP.lag != null && FP.lag >= 0 && FP.lag < 5000 ? ` · ${FP.lag} ms behind Binance` : ''} · rows $${FP.S}`;
    FP.rate = FP.cnt || 0; FP.cnt = 0;
    if (window.FPR) try { window.FPR.panel(); } catch (e) { console.error(e); }
    // big orders, newest first
    const thr = FP.thr, big = []; if (isFinite(thr)) for (let i = FP.tr.length - 1; i >= 0 && big.length < 14; i--) if (FP.tr[i].q >= thr) big.push(FP.tr[i]);
    $('fpbs').textContent = isFinite(thr) ? `single orders of ${thr.toFixed(thr < 10 ? 1 : 0)} oz or more` : '';
    $('fpbig2').innerHTML = big.length ? `<table class="t"><thead><tr><th>Time</th><th>Side</th><th class="r">Price</th><th class="r">Size</th><th class="r">Value</th></tr></thead><tbody>${big.map(x => `<tr><td class="faint">${new Date(x.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td><td>${x.s > 0 ? '<span class="up">Market buy</span>' : '<span class="dn">Market sell</span>'}</td><td class="r num"><b>${money(x.p + FP.off)}</b></td><td class="r num">${x.q.toFixed(x.q < 10 ? 2 : 1)} oz</td><td class="r num">$${Math.round(x.q * x.p).toLocaleString('en-US')}</td></tr>`).join('')}</tbody></table>` : `<div class="empty">${FP.tr.length ? 'No order that big in the loaded history.' : 'No trades yet.'}</div>`;
    // stacked imbalance zones
    FP.zones = FP.keys.length ? stacks(FP.S) : []; const zs = FP.zones.slice().sort((a, b) => (!a.tested - !b.tested) * -1 || b.t - a.t).slice(0, 10), last = FP.tr.at(-1), lp = last ? last.p + FP.off : NaN;
    $('fpz').innerHTML = zs.length ? `<table class="t"><thead><tr><th>Zone</th><th>Side</th><th>Made</th><th>Status</th><th class="r">Distance</th></tr></thead><tbody>${zs.map(z => `<tr class="${z.tested ? 'dim' : ''}"><td class="num"><b>${money(z.lo)}–${money(z.hi)}</b></td><td>${z.side > 0 ? '<span class="up">Buyers</span>' : '<span class="dn">Sellers</span>'} <span class="faint">${z.n} rows</span></td><td class="faint">${fLocT(z.t)}</td><td>${z.tested ? 'Retested ' + fLocT(z.tested) : '<b>Untested</b>'}</td><td class="r num">${isFinite(lp) ? (((z.lo + z.hi) / 2 - lp >= 0) ? '+' : '−') + '$' + money(Math.abs((z.lo + z.hi) / 2 - lp)) : '—'}</td></tr>`).join('')}</tbody></table>` : `<div class="empty">${FP.tr.length ? 'None at this row size yet.' : 'No trades yet.'}</div>`;
  },
};
})();
