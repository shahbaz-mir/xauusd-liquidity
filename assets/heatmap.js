/* Order book heatmap: a free, Bookmap-style view of resting liquidity.
   Source: Binance XAUUSDT perpetual order book (diff depth stream synced to a REST snapshot; falls back to the top-20 stream)
   plus its aggregated trades. Prices are moved onto the spot price the same way as the chart: perpetual minus basis, plus the
   broker adjustment. This is a proxy: gold's main order book is COMEX futures (paid), and spot gold has no central book. */
(() => {
const { P, seg, onSeg, ptitle, money, $ } = window.LQUI, ub = () => window.LQUI.basis();
const HM = { step: 0.1, colMs: 250, keepMs: 15 * 60e3, cols: [], trades: [], book: { b: new Map(), a: new Map() }, lid: 0, synced: false, buf: [], mode: 'connecting',
  tq: new Map(), walls: new Map(), events: [], ws: null, tries: 0, lastEv: 0, started: false, bestB: NaN, bestA: NaN };
window.HM = HM;
const conv = p => { const b = ub(); return p - (typeof b === 'number' && isFinite(b) ? b : 0) + LQ.userOff(); }; // perpetual -> displayed spot
const bk = p => Math.round(p / HM.step);

function applyLevels(side, rows) { const m = HM.book[side]; for (const [p, q] of rows) { const k = bk(+p), v = +q; if (v > 0) m.set(+p, v); else m.delete(+p); } }
async function snapshot() {
  try {
    const r = await fetch('https://fapi.binance.com/fapi/v1/depth?symbol=XAUUSDT&limit=1000', { cache: 'no-store' }); if (!r.ok) throw 0; const j = await r.json();
    HM.book.b.clear(); HM.book.a.clear(); applyLevels('b', j.bids); applyLevels('a', j.asks); HM.lid = j.lastUpdateId; HM.synced = true; HM.prevU = null;
    const q = HM.buf; HM.buf = []; for (const e of q) diff(e); HM.mode = 'full';
  } catch (e) { HM.mode = 'top20'; reopen(true); }
}
function diff(e) {
  if (!HM.synced) { HM.buf.push(e); return; }
  if (e.u < HM.lid) return;
  if (HM.prevU != null && e.pu !== HM.prevU) { HM.synced = false; HM.buf = [e]; snapshot(); return; } // gap: resync
  HM.prevU = e.u; applyLevels('b', e.b); applyLevels('a', e.a);
}
function onTrade(t) { // aggTrade: m = buyer is maker -> a sell hit the bid
  const id = +t.a; if (id && id <= (HM.lastA || 0)) return; if (id) HM.lastA = id; HM.lastTr = Date.now();
  const p = +t.p, q = +t.q, s = t.m ? -1 : 1; HM.trades.push({ t: +t.T || Date.now(), p, q, s }); const k = bk(p); HM.tq.set(k, (HM.tq.get(k) || 0) + q);
}
// Binance moved futures streams in 2026: trades live on /market, the order book on /public; the old /ws address is the last resort.
// Each name rotates through its addresses when a socket closes or stays silent without ever sending data. REST covers any gap.
const FS = 'wss://fstream.binance.com';
const urlsOf = name => { const s = name === 'depth' ? (HM.mode === 'top20' ? 'depth20@100ms' : 'depth@100ms') : 'aggTrade', r = name === 'depth' ? 'public' : 'market';
  return [FS + '/' + r + '/ws/xauusdt@' + s, FS + '/' + r + '/stream?streams=xauusdt@' + s, FS + '/ws/xauusdt@' + s]; };
function sock(name, onMsg) {
  const old = HM['ws_' + name]; try { old && (old.onclose = null, old.close()); } catch (e) { } clearTimeout(HM['st_' + name]);
  const L = urlsOf(name), wi = (HM['wi_' + name] || 0) % L.length, ws = HM['ws_' + name] = new WebSocket(L[wi]); let tries = HM['tr_' + name] || 0; ws._got = false; HM['url_' + name] = L[wi];
  ws.onmessage = ev => { HM.lastEv = Date.now(); ws._got = true; const m = JSON.parse(ev.data); onMsg(m.data || m); };
  ws.onopen = () => { HM['tr_' + name] = 0; if (name === 'depth' && HM.mode !== 'top20') { HM.synced = false; HM.buf = []; setTimeout(snapshot, 600); }
    HM['st_' + name] = setTimeout(() => { if (!ws._got) try { ws.close(); } catch (e) { } }, name === 'depth' ? 8000 : 10000); }; // open but silent: try the next address
  ws.onclose = () => { clearTimeout(HM['st_' + name]); if (!ws._got) HM['wi_' + name] = wi + 1; HM['tr_' + name] = ++tries; setTimeout(() => name === 'depth' ? openDepth() : openTrades(), Math.min(20e3, (ws._got ? 2e3 : 1e3) * tries)); };
  ws.onerror = () => { try { ws.close(); } catch (e) { } };
}
const openTrades = () => sock('trades', j => { if (j.e === 'aggTrade') onTrade(j); });
const openDepth = () => sock('depth', j => { if (j.e !== 'depthUpdate') return; HM.lastDp = Date.now();
  if (HM.mode === 'top20') { HM.book.b.clear(); HM.book.a.clear(); applyLevels('b', j.b); applyLevels('a', j.a); } else diff(j); });
function reopen(top20) { if (top20) HM.mode = 'top20'; openDepth(); if (!HM.ws_trades) openTrades(); }
async function restPoll() {
  const now = Date.now();
  if (now - (HM.lastTr || 0) > 6000) try { const r = await fetch('https://fapi.binance.com/fapi/v1/aggTrades?symbol=XAUUSDT&limit=500', { cache: 'no-store' }); if (r.ok) { const a = await r.json(); for (const t of a) onTrade(t); HM.tradeSrc = 'REST'; } } catch (e) { }
  else HM.tradeSrc = 'stream';
  if (now - (HM.lastDp || 0) > 6000) try { const r = await fetch('https://fapi.binance.com/fapi/v1/depth?symbol=XAUUSDT&limit=1000', { cache: 'no-store' }); if (r.ok) { const j = await r.json(); HM.book.b.clear(); HM.book.a.clear(); applyLevels('b', j.bids); applyLevels('a', j.asks); HM.lastEv = now; if (HM.mode !== 'top20') HM.mode = 'rest'; } } catch (e) { }
}

// every 250 ms: freeze the book into one column of the heatmap (buckets within $30 of the mid) and check the big walls
function column() {
  const B = HM.book, now = Date.now(), b0 = ub(); if (!B.b.size || !B.a.size || !(typeof b0 === 'number' && isFinite(b0))) return; // wait for the basis so columns sit on the spot price
  let bb = -Infinity, ba = Infinity; for (const p of B.b.keys()) if (p > bb) bb = p; for (const p of B.a.keys()) if (p < ba) ba = p; if (!(ba > bb)) return;
  HM.bestB = bb; HM.bestA = ba; const mid = (bb + ba) / 2, lo = bk(mid - 30), n = bk(mid + 30) - lo + 1, v = new Float32Array(n), sd = new Int8Array(n);
  for (const [p, q] of B.b) { const i = bk(p) - lo; if (i >= 0 && i < n) { v[i] += q; sd[i] = -1; } }
  for (const [p, q] of B.a) { const i = bk(p) - lo; if (i >= 0 && i < n) { v[i] += q; sd[i] = 1; } }
  const off = conv(0); HM.cols.push({ t: now, lo, v, sd, bb, ba, off });
  while (HM.cols.length && HM.cols[0].t < now - HM.keepMs) HM.cols.shift(); while (HM.trades.length && HM.trades[0].t < now - HM.keepMs) HM.trades.shift();
  walls(HM.cols.at(-1), mid);
}
// a wall = a bucket within $8 of the mid holding 4x the typical bucket size. When it shrinks by 60%+, it was absorbed if trades
// at that price account for half the drop, otherwise pulled.
function walls(c, mid) {
  const near = [], k0 = bk(mid - 8) - c.lo, k1 = bk(mid + 8) - c.lo; for (let i = Math.max(0, k0); i <= Math.min(c.v.length - 1, k1); i++) if (c.v[i] > 0) near.push(c.v[i]);
  if (near.length < 10) return; const s = near.slice().sort((a, b) => a - b), med = s[Math.floor(s.length / 2)], th = Math.max(med * 4, s[Math.floor(s.length * .95)]);
  for (let i = Math.max(0, k0); i <= Math.min(c.v.length - 1, k1); i++) { const k = c.lo + i, q = c.v[i], w = HM.walls.get(k);
    if (q >= th && !w) HM.walls.set(k, { k, max: q, side: c.sd[i], since: c.t, traded0: HM.tq.get(k) || 0 });
    else if (w) { if (q > w.max) w.max = q; if (q < w.max * .4) { let moved = false; for (let j = Math.max(0, i - 6); j <= Math.min(c.v.length - 1, i + 6); j++) if (j !== i && c.v[j] >= w.max * .6) moved = true; if (moved) { HM.walls.delete(k); continue; } /* the wall just shifted a few cents with price */ const traded = (HM.tq.get(k) || 0) - w.traded0, drop = w.max - q, age = c.t - w.since;
        if (age > 2000) HM.events.unshift({ t: c.t, p: k * HM.step, side: w.side, size: w.max, traded, kind: traded >= drop * .5 ? 'absorbed' : 'pulled', age });
        HM.walls.delete(k); } } }
  for (const [k, w] of HM.walls) if (Math.abs(k - bk(mid)) > bk(12)) HM.walls.delete(k);
  HM.events.length = Math.min(HM.events.length, 40);
}
HM.start = () => { if (HM.started || LQ.src() !== 'xau') return; HM.started = true; reopen(); setInterval(column, HM.colMs); setInterval(restPoll, 3000); };

/* ---------- drawing ---------- */
const CMAP = [[0, [12, 18, 40]], [.2, [20, 60, 140]], [.45, [0, 170, 200]], [.7, [250, 220, 60]], [.88, [255, 120, 30]], [1, [255, 255, 255]]];
const cmap = x => { x = Math.max(0, Math.min(1, x)); for (let i = 1; i < CMAP.length; i++) if (x <= CMAP[i][0]) { const [a, ca] = CMAP[i - 1], [b, cb] = CMAP[i], f = (x - a) / (b - a); return ca.map((v, j) => Math.round(v + (cb[j] - v) * f)); } return CMAP.at(-1)[1]; };
function draw(cv, opt) {
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, Hh = cv.clientHeight; if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = Hh * dpr; }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#0a0f1e'; g.fillRect(0, 0, W, Hh);
  const C = HM.cols, last = C.at(-1); if (!last) { g.fillStyle = '#9aa7bb'; g.font = '13px Inter,system-ui'; g.fillText(LQ.src() !== 'xau' ? 'Order book needs the Binance XAUUSDT feed, which this browser cannot reach right now.' : 'Waiting for the order book…', 20, 30); return; }
  const prof = 150, PW = W - prof - 64, now = Date.now(), t0 = now - opt.win, mid = (last.bb + last.ba) / 2 + last.off, half = opt.range, pTop = mid + half, pBot = mid - half;
  const y = p => (pTop - p) / (pTop - pBot) * Hh, x = t => (t - t0) / opt.win * PW;
  // intensity scale: 97th percentile of the visible buckets of the last column, log-ish
  const vis = []; for (let i = 0; i < last.v.length; i++) { const p = (last.lo + i) * HM.step + last.off; if (p >= pBot && p <= pTop && last.v[i] > 0) vis.push(last.v[i]); }
  vis.sort((a, b) => a - b); const ref = vis.length ? vis[Math.floor(vis.length * .97)] : 1, I = q => Math.log1p(q / ref * 6) / Math.log1p(6 * 1.6);
  const rowH = Math.max(1, HM.step / (pTop - pBot) * Hh * opt.agg), agg = opt.agg;
  for (let ci = 0; ci < C.length; ci++) { const c = C[ci]; if (c.t < t0 - HM.colMs) continue; const x0 = x(c.t), x1 = ci + 1 < C.length ? x(C[ci + 1].t) : x(now); if (x1 < 0) continue;
    for (let i = 0; i < c.v.length; i += agg) { let q = 0; for (let j = 0; j < agg && i + j < c.v.length; j++) q += c.v[i + j]; if (q <= 0) continue;
      const p = (c.lo + i) * HM.step + c.off; if (p < pBot - 1 || p > pTop + 1) continue; const [r, gg, b] = cmap(I(q)); g.fillStyle = `rgb(${r},${gg},${b})`; g.fillRect(x0, y(p + HM.step * agg / 2), Math.max(1, x1 - x0 + .5), rowH + .5); } }
  // best bid / ask lines
  g.lineWidth = 1.5; for (const [k, col] of [['bb', '#2ee59d'], ['ba', '#ff5f6d']]) { g.strokeStyle = col; g.beginPath(); let st = false; for (const c of C) { if (c.t < t0) continue; const X = x(c.t), Y = y(c[k] + c.off); st ? g.lineTo(X, Y) : g.moveTo(X, Y); st = true; } g.stroke(); }
  // trade bubbles: trades grouped per column and side, size by volume
  if (opt.bubbles) { const grp = new Map(); for (const t of HM.trades) { if (t.t < t0) continue; const k = Math.floor(t.t / 500) + ':' + t.s; const o = grp.get(k) || { t: t.t, pq: 0, q: 0, s: t.s }; o.pq += t.p * t.q; o.q += t.q; grp.set(k, o); }
    const qs = [...grp.values()].map(o => o.q).sort((a, b) => a - b), qref = qs[Math.floor(qs.length * .9)] || 1, off = last.off;
    for (const o of grp.values()) { const r = Math.min(22, 2 + 9 * Math.sqrt(o.q / qref)); if (r < 3 && o.q < qref * .05) continue; g.beginPath(); g.arc(x(o.t), y(o.pq / o.q + off), r, 0, 7);
      g.fillStyle = o.s > 0 ? 'rgba(46,229,157,.45)' : 'rgba(255,95,109,.45)'; g.strokeStyle = o.s > 0 ? '#2ee59d' : '#ff5f6d'; g.lineWidth = 1; g.fill(); g.stroke(); } }
  // wall events
  for (const e of HM.events) { if (e.t < t0) continue; const X = x(e.t), Y = y(e.p + last.off); g.fillStyle = e.kind === 'absorbed' ? '#ffd23f' : '#c08bff'; g.font = 'bold 11px Inter,system-ui'; g.fillText(e.kind === 'absorbed' ? '◆' : '✕', X - 4, Y + 4); }
  // current book profile on the right
  const px0 = PW + 6; g.fillStyle = '#0f1628'; g.fillRect(PW, 0, prof + 64, Hh); let mx = 0; const rows = [];
  for (let i = 0; i < last.v.length; i += agg) { let q = 0; for (let j = 0; j < agg && i + j < last.v.length; j++) q += last.v[i + j]; const p = (last.lo + i) * HM.step + last.off; if (p < pBot || p > pTop || q <= 0) continue; rows.push([p, q, last.sd[i] || last.sd[Math.min(i + agg - 1, last.v.length - 1)]]); if (q > mx) mx = q; }
  for (const [p, q, s] of rows) { g.fillStyle = s > 0 ? 'rgba(255,95,109,.8)' : 'rgba(46,229,157,.8)'; g.fillRect(px0, y(p + HM.step * agg / 2), q / mx * (prof - 10), Math.max(1, rowH - .5)); }
  // price axis
  g.fillStyle = '#9aa7bb'; g.font = '11px Inter,system-ui'; g.strokeStyle = 'rgba(255,255,255,.06)'; const tick = half > 8 ? 2 : half > 4 ? 1 : .5;
  for (let p = Math.ceil(pBot / tick) * tick; p <= pTop; p += tick) { const Y = y(p); g.beginPath(); g.moveTo(0, Y); g.lineTo(PW, Y); g.stroke(); g.fillText(p.toFixed(tick < 1 ? 1 : 0), PW + prof + 4, Y + 4); }
  const lp = (last.bb + last.ba) / 2 + last.off; g.fillStyle = '#ffffff'; g.fillRect(PW + prof, y(lp) - 8, 64, 16); g.fillStyle = '#0a0f1e'; g.font = 'bold 11px Inter,system-ui'; g.fillText(lp.toFixed(2), PW + prof + 4, y(lp) + 4);
  // time axis
  g.fillStyle = '#7d8aa0'; g.font = '11px Inter,system-ui'; const mstep = opt.win > 6 * 60e3 ? 2 * 60e3 : 60e3; for (let t = Math.ceil(t0 / mstep) * mstep; t < now; t += mstep) g.fillText(fLocT(t), x(t) - 14, Hh - 6);
  HM.view = { y, x, pTop, pBot, PW, t0, opt, rows, last };
}
const fLocT = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/* ---------- page ---------- */
const st = { win: 5 * 60e3, range: 5, bubbles: true, agg: 1 };
P.heatmap = {
  mount(m) {
    HM.start();
    m.innerHTML = ptitle('Order book heatmap', 'Resting buy and sell orders over time, Bookmap style: bright bands are big orders waiting at a price (liquidity walls). Bubbles are trades: green = buyers hit the offer, red = sellers hit the bid.') +
      `<div class="callout"><b>Proxy, not the whole market.</b> This is the Binance XAUUSDT perpetual order book, moved onto the spot price like the chart. Gold's biggest book is COMEX futures (paid data) and spot gold has no central book, so walls here show where crypto-venue gold liquidity sits, not every dealer's orders. History starts when you open the site and lives only in this tab.</div>` +
      `<div class="card"><div class="hd"><h3>XAU/USD order book</h3><span class="sub" id="hms"></span><span class="right">${seg('hmw', [['2', '2 min'], ['5', '5 min'], ['15', '15 min']], '5')}${seg('hmr', [['2', '±$2'], ['5', '±$5'], ['12', '±$12'], ['25', '±$25']], '5')}<div class="seg"><button id="hmb" class="on">Trades</button></div></span></div>
        <div class="bd flush" style="position:relative"><canvas id="hmc" style="display:block;width:100%;height:560px;cursor:crosshair"></canvas><div id="hmtip" class="tip"></div></div>
        <div class="legend" style="padding:10px 16px;border-top:1px solid var(--line2)"><span><span class="sw" style="background:linear-gradient(90deg,#14408c,#00aac8,#fadc3c,#ff781e)"></span>Resting size: dark = thin, bright = wall</span><span><span class="sw" style="background:#2ee59d"></span>Best bid / buy trades</span><span><span class="sw" style="background:#ff5f6d"></span>Best ask / sell trades</span><span style="color:#d6a800">◆ wall absorbed (filled by trades)</span><span style="color:#9b6ce0">✕ wall pulled (cancelled)</span></div></div>` +
      `<div class="grid2"><div class="card"><div class="hd"><h3>Biggest walls now</h3><span class="sub">within $8 of price</span></div><div class="bd flush" id="hmw2"></div></div>
        <div class="card"><div class="hd"><h3>Wall events</h3><span class="sub">big orders that disappeared</span></div><div class="bd flush" id="hme"></div></div></div>` +
      `<div class="card"><div class="hd"><h3>How to read it</h3></div><div class="bd note">A bright band that price keeps touching without breaking is a wall that is <b>absorbing</b>: if it finally gets eaten by trades, price often runs through. A wall that vanishes before price reaches it was <b>pulled</b>: often a fake (spoof) meant to push price away. Walls that move with price are usually market makers, not real interest. Sizes are in ounces on this venue. Use it with the liquidity maps: a wall sitting on a previous day high or an equal-highs pool is more meaningful than one in the middle of nowhere.</div></div>`;
    onSeg('hmw', v => { st.win = +v * 60e3; }); onSeg('hmr', v => { st.range = +v; st.agg = +v >= 25 ? 5 : +v >= 12 ? 2 : 1; });
    $('hmb').onclick = () => { st.bubbles = !st.bubbles; $('hmb').classList.toggle('on', st.bubbles); };
    const cv = $('hmc'); cv.onmousemove = e => { const V = HM.view, tip = $('hmtip'); if (!V) return; const r = cv.getBoundingClientRect(), Y = e.clientY - r.top, p = V.pTop - Y / r.height * (V.pTop - V.pBot);
      const row = V.rows.reduce((b, x) => Math.abs(x[0] - p) < Math.abs(b[0] - p) ? x : b, [Infinity, 0, 0]); tip.style.display = 'block'; tip.style.position = 'absolute'; tip.style.left = (e.clientX - r.left + 14) + 'px'; tip.style.top = (Y + 10) + 'px';
      tip.textContent = `$${p.toFixed(2)} · resting now ${isFinite(row[0]) ? row[1].toFixed(1) + ' oz ' + (row[2] > 0 ? 'ask' : 'bid') : '—'}`; };
    cv.onmouseleave = () => { $('hmtip').style.display = 'none'; };
    clearInterval(HM.raf); HM.raf = setInterval(() => { if (!document.getElementById('hmc')) { clearInterval(HM.raf); return; } draw(cv, st); }, 200);
    clearInterval(HM.slow); HM.slow = setInterval(() => { if (!document.getElementById('hmc')) { clearInterval(HM.slow); return; } P.heatmap.panel(); }, 1000);
  },
  update() { },
  panel() {
    const V = HM.view, age = HM.lastEv ? (Date.now() - HM.lastEv) / 1000 : Infinity;
    $('hms').textContent = HM.mode === 'connecting' || !HM.cols.length ? 'connecting to Binance…' : `${HM.mode === 'full' ? 'full book (1000 levels)' : HM.mode === 'rest' ? 'full book, refreshed every 3 s (stream not reaching this browser)' : 'top 20 levels each side'} · ${age < 3 ? 'live' : 'stalled ' + Math.round(age) + 's'} · ${Math.round(HM.cols.length * HM.colMs / 60e3 * 10) / 10} min recorded`;
    if (V) { const L = V.last, mid = (L.bb + L.ba) / 2, ws = []; for (let i = 0; i < L.v.length; i++) { const p = (L.lo + i) * HM.step; if (Math.abs(p - mid) <= 8 && L.v[i] > 0) ws.push([p + L.off, L.v[i], L.sd[i]]); }
      ws.sort((a, b) => b[1] - a[1]); { const med = ws.map(w => w[1]).sort((a, b) => a - b)[Math.floor(ws.length / 2)] || 0; for (let i = ws.length - 1; i >= 0; i--) if (ws[i][1] < med * 3) ws.splice(i, 1); } const c = V.last.bb + V.last.off;
      $('hmw2').innerHTML = ws.length ? `<table class="t"><thead><tr><th>Price</th><th>Side</th><th class="r">Size (oz)</th><th class="r">Distance</th></tr></thead><tbody>${ws.slice(0, 8).sort((a, b) => b[0] - a[0]).map(w => `<tr><td class="num"><b>${money(w[0])}</b></td><td>${w[2] > 0 ? '<span class="dn">Sell wall</span>' : '<span class="up">Buy wall</span>'}</td><td class="r num">${w[1].toFixed(1)}</td><td class="r num">${(w[0] - c >= 0 ? '+' : '−')}$${Math.abs(w[0] - c).toFixed(2)}</td></tr>`).join('')}</tbody></table>` : (HM.cols.length ? '<div class="empty">No order near price is more than 3x the typical size right now.</div>' : '<div class="empty">No book yet</div>'); }
    const off = V ? V.last.off : 0;
    $('hme').innerHTML = HM.events.length ? `<table class="t"><thead><tr><th>Time</th><th>Price</th><th>What happened</th><th class="r">Size</th><th class="r">Traded there</th></tr></thead><tbody>${HM.events.slice(0, 10).map(e => `<tr><td class="faint">${fLocT(e.t)}</td><td class="num">${money(e.p + off)}</td><td>${e.side > 0 ? 'Sell' : 'Buy'} wall <b>${e.kind === 'absorbed' ? 'absorbed' : 'pulled'}</b> <span class="faint">after ${Math.round(e.age / 1000)}s</span></td><td class="r num">${e.size.toFixed(1)}</td><td class="r num">${e.traded.toFixed(1)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">None yet. Events appear when a big order near price disappears.</div>';
  },
};
})();
