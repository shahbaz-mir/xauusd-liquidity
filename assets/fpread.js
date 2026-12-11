/* Order-flow read: a buy / sell / neutral read on 1m, 5m and 15m from the footprint's trades, with the reasons, and a running
   record of how price moved after every read. Built only from Binance XAUUSDT perpetual trades (see footprint.js).
   A statistic, not a trade signal and not financial advice.

   Rules, checked at the close of every candle (each worth +1 for buyers or -1 for sellers):
   1. Delta: bought minus sold is at least 12% of the candle's volume.
      Absorption replaces it: volume 1.3x the last 20 candles' average, delta 12% or more one way, but the candle closes in the
      other 40% of its range and on the other side of its open (aggressive orders were soaked up by resting orders).
   2. Cumulative delta divergence: over the last 10 candles, a new high while cumulative delta is lower than in the first five
      (sellers), or a new low while it is higher (buyers).
   3. Stacked imbalance: an untested zone of 3+ imbalanced rows from the last 12 candles within 2 average ranges of the close,
      buyers below or sellers above.
   4. Big orders: market orders at or above the footprint's big-order size, net one way, in the candle.
   Score 2 or more = buy, -2 or less = sell, anything else = neutral.
   Result: where price closed 3 candles later (3, 15 or 45 minutes), compared with how often price moved that way after any candle. */
(() => {
const { money } = window.LQUI, $ = id => document.getElementById(id);
const TFS = [['1', 60e3, .2], ['5', 300e3, .5], ['15', 900e3, 1]], H = 3, LOOK = 20, KEY = 'lq-fpread', KEEPD = { '1': 7, '5': 30, '15': 60 };
const KL = 'https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&limit=1500&interval=';
const F = () => window.FP;
const R = { tf: {}, long: {}, longAt: 0, longBusy: false, saved: null };
window.FPR = R; R._t = { candles: (tf, S) => candles(tf, S), readAt: (C, j, f) => readAt(C, j, f), stacksOf: b => stacksOf(b) };
const pct = x => Math.round(x * 100) + '%', sgn = x => (x >= 0 ? '+' : '−') + '$' + money(Math.abs(x)), fT = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const NAME = { delta: 'Delta', abs: 'Absorption', div: 'Cumulative delta divergence', stack: 'Stacked imbalance zone', big: 'Big orders' };

/* ---------- candles from the trades kept by the footprint (perpetual prices; moves are the same on spot) ---------- */
function candles(tf, S) {
  const tr = window.FP ? window.FP.tr : [], out = []; if (!tr.length) return out;
  const first = Math.ceil(tr[0].t / tf) * tf, thr = F().thr; let b = null; // the first candle is partial: skip it
  for (const x of tr) { if (x.t < first) continue; const st = Math.floor(x.t / tf) * tf;
    if (!b || b.t !== st) { b = { t: st, o: x.p, h: x.p, l: x.p, c: x.p, buy: 0, sell: 0, cells: new Map(), big: 0, S }; out.push(b); }
    if (x.p > b.h) b.h = x.p; if (x.p < b.l) b.l = x.p; b.c = x.p;
    const r = Math.floor(x.p / S + 1e-9), c = b.cells.get(r) || [0, 0];
    if (x.s > 0) { b.buy += x.q; c[0] += x.q; } else { b.sell += x.q; c[1] += x.q; } b.cells.set(r, c);
    if (x.q >= thr) b.big += x.s * x.q; }
  for (const b of out) { b.v = b.buy + b.sell; b.d = b.buy - b.sell; }
  return out;
}
function stacksOf(b) { // 3+ rows in a row where buying beat the selling one row lower 3:1 (or selling beat the buying one row higher)
  let mx = 0; for (const c of b.cells.values()) mx = Math.max(mx, c[0] + c[1]);
  const minV = Math.max(.5, mx * .04), out = [], rs = [...b.cells.keys()].sort((a, c) => a - c);
  for (const side of [1, -1]) { let run = []; const flush = () => { if (run.length >= 3) out.push({ side, lo: run[0] * b.S, hi: (run.at(-1) + 1) * b.S, n: run.length }); run = []; };
    for (const r of rs) { const c = b.cells.get(r), lo = b.cells.get(r - 1), hi = b.cells.get(r + 1);
      const f = side > 0 ? c[0] >= minV && c[0] >= 3 * Math.max(lo ? lo[1] : 0, .1) : c[1] >= minV && c[1] >= 3 * Math.max(hi ? hi[0] : 0, .1);
      if (!f) { flush(); continue; } if (run.length && r !== run.at(-1) + 1) flush(); run.push(r); }
    flush(); }
  return out;
}

/* ---------- the read at the close of candle j, using only candles up to j ---------- */
function readAt(C, j, full) {
  if (j < LOOK) return null; const b = C[j]; let avgV = 0, atr = 0; for (let k = j - LOOK; k < j; k++) avgV += C[k].v / LOOK; for (let k = j - 14; k < j; k++) atr += (C[k].h - C[k].l) / 14;
  if (!(b.v > 0) || !(avgV > 0)) return null;
  const parts = [], dr = b.d / b.v, rng = b.h - b.l, pos = rng > 0 ? (b.c - b.l) / rng : .5;
  if (b.v >= 1.3 * avgV && dr <= -.12 && pos >= .6 && b.c >= b.o) parts.push(['abs', 1, `Sellers hit ${pct(-dr)} harder, yet the candle closed near its high: buyers absorbed them`]);
  else if (b.v >= 1.3 * avgV && dr >= .12 && pos <= .4 && b.c <= b.o) parts.push(['abs', -1, `Buyers lifted ${pct(dr)} harder, yet the candle closed near its low: sellers absorbed them`]);
  else if (dr >= .12) parts.push(['delta', 1, `Market buys beat market sells by ${pct(dr)} of volume`]);
  else if (dr <= -.12) parts.push(['delta', -1, `Market sells beat market buys by ${pct(-dr)} of volume`]);
  let cv = 0; const cvd = []; for (let k = j - 9; k <= j; k++) { cv += C[k].d; cvd.push(cv); }
  let hA = -Infinity, hB = -Infinity, lA = Infinity, lB = Infinity; for (let k = j - 9; k <= j; k++) { const x = C[k]; if (k <= j - 5) { hA = Math.max(hA, x.h); lA = Math.min(lA, x.l); } else { hB = Math.max(hB, x.h); lB = Math.min(lB, x.l); } }
  const cA = Math.max(...cvd.slice(0, 5)), cB = Math.max(...cvd.slice(5)), cAl = Math.min(...cvd.slice(0, 5)), cBl = Math.min(...cvd.slice(5));
  if (hB > hA && cB < cA) parts.push(['div', -1, 'New high in the last 5 candles without new buying (cumulative delta lower)']);
  else if (lB < lA && cBl > cAl) parts.push(['div', 1, 'New low in the last 5 candles without new selling (cumulative delta higher)']);
  if (full) {
    let nb = 0, ns = 0, zb = null, zs = null;
    for (let k = Math.max(0, j - 11); k <= j; k++) for (const z of C[k].st || (C[k].st = stacksOf(C[k]))) {
      const mid = (z.lo + z.hi) / 2; let tested = false; for (let m = k + 1; m <= j && !tested; m++) tested = z.side > 0 ? C[m].l <= mid : C[m].h >= mid;
      if (tested) continue;
      if (z.side > 0 && z.hi <= b.c && b.c - z.hi <= 2 * atr) { nb++; zb = z; } else if (z.side < 0 && z.lo >= b.c && z.lo - b.c <= 2 * atr) { ns++; zs = z; } }
    if (nb > ns) parts.push(['stack', 1, `Untested buyer zone $${money(b.c - zb.hi)} below (${zb.n} imbalanced rows)`]);
    else if (ns > nb) parts.push(['stack', -1, `Untested seller zone $${money(zs.lo - b.c)} above (${zs.n} imbalanced rows)`]);
    if (isFinite(F().thr) && Math.abs(b.big) >= F().thr) parts.push(['big', Math.sign(b.big), `Big market ${b.big > 0 ? 'buys' : 'sells'} net ${Math.abs(b.big).toFixed(1)} oz`]);
  }
  const sc = parts.reduce((s, p) => s + p[1], 0);
  return { t: b.t, c: b.c, sc, s: sc >= 2 ? 1 : sc <= -2 ? -1 : 0, parts };
}
// where price closed 3 candles later (by time; the last candle at or before that time if one is missing)
function moveAfter(C, j, tf, upTo) {
  const tt = C[j].t + H * tf; if (tt + tf > upTo) return null;
  let k = j; while (k + 1 < C.length && C[k + 1].t <= tt) k++; return k > j ? C[k].c - C[j].c : null;
}

/* ---------- saved record in this browser ---------- */
function load() { if (R.saved) return R.saved; try { R.saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { } if (!R.saved || R.saved.v !== 1) R.saved = { v: 1, r: { '1': {}, '5': {}, '15': {} } }; return R.saved; }
function save() { try { localStorage.setItem(KEY, JSON.stringify(R.saved)); } catch (e) { } }
// one entry per candle: [side, score, move in cents or null, rule codes]
const CODE = { delta: 'd', abs: 'a', div: 'v', stack: 's', big: 'b' }, UNCODE = { d: 'delta', a: 'abs', v: 'div', s: 'stack', b: 'big' };

/* ---------- recompute when a candle closes ---------- */
function compute(name, tf, S, now) {
  const T = R.tf[name] || (R.tf[name] = {}), key = [F().tr.length ? F().tr[0].id : 0, Math.floor((now - 1500) / tf), F().thr].join();
  if (T.key === key) return T; T.key = key;
  const C = candles(tf, S).filter(b => b.t + tf <= now - 1500); // closed candles only
  const reads = []; for (let j = LOOK; j < C.length; j++) { const r = readAt(C, j, true); if (!r) continue; r.m = moveAfter(C, j, tf, now - 1500); reads.push(r); }
  T.reads = reads; T.last = reads.at(-1) || null; T.next = C.length ? C.at(-1).t + 2 * tf : 0; T.n = C.length;
  const sv = load().r[name], cut = now - KEEPD[name] * 864e5;
  for (const r of reads) sv[Math.round(r.t / 60e3)] = [r.s, r.sc, r.m == null ? null : Math.round(r.m * 100), r.parts.map(p => CODE[p[0]] + (p[1] > 0 ? '+' : '-')).join('')];
  for (const k in sv) if (+k * 60e3 < cut) delete sv[k];
  save(); T.stats = stats(sv); T.since = Math.min(...Object.keys(sv).map(Number)) * 60e3;
  return T;
}
function stats(sv) {
  const o = { all: 0, up: 0, dn: 0, b: [0, 0, 0], s: [0, 0, 0], parts: {}, pend: 0, log: [] };
  for (const k of Object.keys(sv).map(Number).sort((a, b) => a - b)) { const [s, sc, m, codes] = sv[k];
    if (s) o.log.push({ t: k * 60e3, s, sc, m: m == null ? null : m / 100, codes });
    if (m == null) { if (s) o.pend++; continue; } o.all++; if (m > 0) o.up++; if (m < 0) o.dn++;
    if (s > 0) { o.b[0]++; if (m > 0) o.b[1]++; o.b[2] += m / 100; } if (s < 0) { o.s[0]++; if (m < 0) o.s[1]++; o.s[2] -= m / 100; }
    for (let i = 0; i < codes.length; i += 2) { const id = UNCODE[codes[i]], d = codes[i + 1] === '+' ? 1 : -1, p = o.parts[id] || (o.parts[id] = [0, 0, 0, 0]); p[0]++; if (m * d > 0) p[1]++; p[2] += d * m / 100; if (d > 0) p[3]++; } }
  o.log = o.log.slice(-12).reverse(); return o;
}

/* ---------- long check of the candle-only rules (delta, absorption, divergence) on Binance's own candles ---------- */
async function longCheck() {
  if (R.longBusy || Date.now() - R.longAt < 3600e3) return; R.longBusy = true;
  try { for (const [name, tf] of TFS) { let C = [], end = Date.now();
      for (let pg = 0; pg < 6; pg++) { const r = await fetch(KL + name + 'm&endTime=' + end, { cache: 'no-store' }); if (!r.ok) throw new Error('http ' + r.status);
        const a = await r.json(); if (!a.length) break; const xs = a.map(k => { const v = +k[5], tb = +k[9]; return { t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v, d: 2 * tb - v }; }).filter(x => x.t + tf <= Date.now());
        C = xs.filter(x => !C.length || x.t < C[0].t).concat(C); end = +a[0][0] - 1; if (a.length < 1500) break; await new Promise(f => setTimeout(f, 400)); }
      const o = { all: 0, up: 0, dn: 0, parts: {}, from: C.length ? C[0].t : 0, n: C.length };
      for (let j = LOOK; j < C.length; j++) { const r = readAt(C, j, false); if (!r) continue; const m = moveAfter(C, j, tf, Date.now()); if (m == null) continue;
        o.all++; if (m > 0) o.up++; if (m < 0) o.dn++; for (const [id, d] of r.parts) { const p = o.parts[id] || (o.parts[id] = [0, 0, 0, 0]); p[0]++; if (m * d > 0) p[1]++; p[2] += d * m; if (d > 0) p[3]++; } }
      R.long[name] = o; }
    R.longAt = Date.now(); } catch (e) { R.longErr = String(e.message || e); R.longAt = Date.now() - 3300e3; } // try again in 5 minutes
  R.longBusy = false;
}

/* ---------- the card ---------- */
const side = (s, big) => s > 0 ? `<b class="up"${big ? ' style="font-size:22px"' : ''}>Buy</b>` : s < 0 ? `<b class="dn"${big ? ' style="font-size:22px"' : ''}>Sell</b>` : `<b class="faint"${big ? ' style="font-size:22px"' : ''}>Neutral</b>`;
const hr = (h, n) => n ? pct(h / n) : '—';
// chance for a rule = how often price moved its way after any candle, weighted by how often it pointed up and down
const chanceOf = (p, o) => o.all ? (p[3] * o.up + (p[0] - p[3]) * o.dn) / o.all / p[0] : 0;
R.html = () => `<div class="card" id="fpread"><div class="hd"><h3>What the order flow says</h3><span class="sub">a read at every candle close, and how price moved after it</span></div>
  <div class="bd"><div class="callout" style="margin:0 0 12px"><b>A read, not a trade signal. Not financial advice.</b> It comes only from Binance XAUUSDT trades, with fixed rules, and every read is scored 3 candles later against how often price moved that way after any candle. A read with fewer than about 200 scored cases behind it can be luck either way. No trades are placed anywhere.</div>
  <div class="grid3" id="fprnow" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px"></div></div>
  <div class="bd flush" id="fprrec"></div><div class="bd flush" id="fprlog"></div><div class="bd flush" id="fprlong"></div>
  <div class="bd note" style="border-top:1px solid var(--line2)"><p><b>Rules</b> (each +1 for buyers or −1 for sellers): <b>delta</b>, market buys minus sells at least 12% of the candle's volume; <b>absorption</b> instead of delta when volume is 1.3× the last 20 candles' average, delta is 12% or more one way, but the candle closes in the other 40% of its range; <b>cumulative delta divergence</b>, a new high (or low) in the last 5 candles while cumulative delta over 10 candles does not follow; <b>stacked imbalance zone</b>, an untested zone of 3+ imbalanced rows from the last 12 candles within 2 average ranges, buyers below or sellers above; <b>big orders</b>, net market orders at or above the big-order size in the candle. Score 2 or more is a buy read, −2 or less a sell read. Rows are $0.2 on 1m, $0.5 on 5m and $1 on 15m.</p>
  <p><b>Record.</b> Reads are rebuilt from the trades this page loads (up to 24 hours) and saved in this browser, 7 days for 1m, 30 for 5m and 60 for 15m, so the record grows each time you open the page. It is not shared between devices. "Chance" is how often price closed higher (or lower) 3 candles after any candle in the same record, so a hit rate only means something if it beats chance by several points on a few hundred reads. The average move is before your broker's spread.</p></div></div>`;
R.panel = () => {
  if (!$('fprnow') || !window.FP || window.FP.state !== 'live') { if ($('fprnow')) $('fprnow').innerHTML = `<div class="empty" style="grid-column:1/-1">${window.FP && window.FP.state === 'blocked' ? 'No trades reach this browser, so there is no read.' : 'Waiting for trades…'}</div>`; return; }
  const now = Date.now(); longCheck();
  const T = TFS.map(([n, tf, S]) => [n, tf, compute(n, tf, S, now)]);
  $('fprnow').innerHTML = T.map(([n, tf, x]) => { const r = x.last, st = x.stats;
    return `<div class="kpi"><div class="l">${n}m read ${r ? `· candle closed ${fT(r.t + tf)}` : ''}</div><div class="v">${r ? side(r.s, 1) : '<span class="faint">—</span>'} ${r ? `<span class="faint num" style="font-size:13px">score ${r.sc > 0 ? '+' : ''}${r.sc}</span>` : ''}</div>
      <div class="s">${r ? (r.parts.length ? r.parts.map(p => `<div>${p[1] > 0 ? '<span class="up">▲</span>' : '<span class="dn">▼</span>'} ${p[2]}</div>`).join('') : '<div>No rule fired on this candle.</div>') : `Needs ${LOOK + 1} closed ${n}m candles of loaded trades (${x.n || 0} so far).`}
      ${r ? `<div class="faint" style="margin-top:4px">At ${money(r.c + F().off)} · next read ${fT(x.next)} · scored ${fT(r.t + (H + 1) * tf)}</div>` : ''}
      ${st && (st.b[0] + st.s[0]) ? `<div class="faint">Record: ${st.b[0] + st.s[0]} scored reads${st.b[0] + st.s[0] < 200 ? ', too few to trust yet' : ''}</div>` : ''}</div></div>`; }).join('');
  $('fprrec').innerHTML = `<table class="t"><thead><tr><th>Read</th><th class="r">Buy reads: price higher 3 candles later</th><th class="r">Sell reads: price lower</th><th class="r">Average move after a read</th><th>Record since</th></tr></thead><tbody>${T.map(([n, tf, x]) => { const s = x.stats; if (!s) return ''; const ups = s.all ? s.up / s.all : 0, dns = s.all ? s.dn / s.all : 0, nr = s.b[0] + s.s[0];
    return `<tr><td><b>${n}m</b> <span class="faint">scored after ${H * +n} min</span></td><td class="r num"><b>${hr(s.b[1], s.b[0])}</b> <span class="faint">vs ${s.all ? pct(ups) : '—'} chance · ${s.b[0]}</span></td><td class="r num"><b>${hr(s.s[1], s.s[0])}</b> <span class="faint">vs ${s.all ? pct(dns) : '—'} chance · ${s.s[0]}</span></td><td class="r num">${nr ? sgn((s.b[2] + s.s[2]) / nr) : '—'} <span class="faint">in the read's direction</span></td><td class="faint">${isFinite(x.since) ? new Date(x.since).toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' ' + fT(x.since) : '—'}${s.pend ? ` · ${s.pend} waiting` : ''}</td></tr>`; }).join('')}</tbody></table>`;
  const log = T.flatMap(([n, tf, x]) => (x.stats ? x.stats.log : []).map(l => ({ ...l, n }))).sort((a, b) => b.t - a.t).slice(0, 12);
  $('fprlog').innerHTML = log.length ? `<table class="t"><thead><tr><th>Candle</th><th>Read</th><th>Rules</th><th class="r">3 candles later</th></tr></thead><tbody>${log.map(l => `<tr><td class="faint">${l.n}m · ${new Date(l.t).toLocaleDateString([], { day: 'numeric', month: 'short' })} ${fT(l.t)}</td><td>${side(l.s)} <span class="faint">${l.sc > 0 ? '+' : ''}${l.sc}</span></td><td class="faint">${l.codes.match(/../g).map(c => (c[1] === '+' ? '▲ ' : '▼ ') + NAME[UNCODE[c[0]]]).join(', ')}</td><td class="r num">${l.m == null ? '<span class="faint">waiting</span>' : `${sgn(l.m)} ${l.m * l.s > 0 ? '<span class="up">✓</span>' : '<span class="dn">✗</span>'}`}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No buy or sell read yet.</div>';
  const RL = ['delta', 'abs', 'div', 'stack', 'big'];
  const recRules = `<div class="note" style="padding:10px 16px 0"><b>Each rule in the record</b>: how often price moved the rule's way 3 candles later, whatever the total score.</div><table class="t"><thead><tr><th>Rule</th>${T.map(([n]) => `<th class="r">${n}m</th>`).join('')}</tr></thead><tbody>${RL.map(id => `<tr><td>${NAME[id]}</td>${T.map(([n, tf, x]) => { const o = x.stats, p = o && o.parts[id]; return `<td class="r num">${p ? `<b>${pct(p[1] / p[0])}</b> <span class="faint">vs ${pct(chanceOf(p, o))} chance · ${p[0]}</span>` : '—'}</td>`; }).join('')}</tr>`).join('')}</tbody></table>`;
  const L = TFS.map(([n]) => [n, R.long[n]]).filter(x => x[1]);
  $('fprlong').innerHTML = recRules + (L.length ? `<div class="note" style="padding:10px 16px 0"><b>Longer check of the candle rules</b> on Binance's own XAUUSDT candles (delta from its taker-buy volume): how often price moved the rule's way 3 candles later. Stacked zones and big orders need single trades, so they are only in the record above.</div><table class="t"><thead><tr><th>Rule</th>${L.map(([n, o]) => `<th class="r">${n}m <span class="faint">since ${new Date(o.from).toLocaleDateString([], { day: 'numeric', month: 'short' })}</span></th>`).join('')}</tr></thead><tbody>${['delta', 'abs', 'div'].map(id => `<tr><td>${NAME[id]}</td>${L.map(([n, o]) => { const p = o.parts[id]; return `<td class="r num">${p ? `<b>${pct(p[1] / p[0])}</b> <span class="faint">vs ${pct(chanceOf(p, o))} chance · ${p[0]} · ${sgn(p[2] / p[0])}</span>` : '—'}</td>`; }).join('')}</tr>`).join('')}</tbody></table>` : `<div class="note" style="padding:10px 16px">${R.longErr ? 'The longer check could not load Binance candles; trying again shortly.' : 'Loading the longer check…'}</div>`);
};
})();
