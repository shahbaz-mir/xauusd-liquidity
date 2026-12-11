/* Footprint + liquidity: draws the site's liquidity levels and confluence zones on the footprint chart, and flags footprint
   signals that happen at a level or zone, especially right after a sweep (wick through the level, close back).
   Confirmations checked on the sweep candle, for the reversal direction d (sweep of a high → d = -1, of a low → d = +1):
   - Absorption: the candle's delta pushed into the sweep (12%+ of volume) but the candle closed back on the other side.
   - Delta flip: this candle's delta points d while the previous candle's pointed the other way.
   - Exhaustion: almost nothing traded beyond the level (under 25% of the candle's average volume per row).
   - Stacked imbalance: 3+ imbalanced rows in direction d inside the candle.
   Scored 3 candles later (close to close) and compared with a plain sweep and with chance. Built on footprint.js / fpread.js. */
(() => {
const { P, money } = window.LQUI, $ = id => document.getElementById(id);
const TFS = { 60e3: .2, 300e3: .5, 900e3: 1, 1800e3: 1 }, LOOK = 20, HZ = 3, KEY = 'lq-fpliq';
// levels that move with time: only used on the latest candles (their past value is not known here)
const MOVING = new Set(['vp', 'vwap', 'liq', 'delta', 'options', 'retail', 'adr']);
const NAMES = { abs: 'Absorption', flip: 'Delta flip', exh: 'Exhaustion', stack: 'Stacked imbalance' };
const fNY = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }), fT = t => fNY.format(t);
const fD = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' });
const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '—';
const FL = { sig: [], rec: null, key: '' };
window.FPL = FL;

function levelsNow() { const R = LQUI.R(); if (!R) return { L: [], Z: [] }; return { L: R.levels.filter(l => l.datr <= 4 && !l.ref && l.map !== 'fp'), Z: LQ.confluence(R).filter(z => z.score >= 2) }; }

// signals on closed candles of the footprint's timeframe, prices moved onto spot (+FP.off) like the chart
function scan() {
  const F = window.FP, R = window.FPR; if (!F || F.state !== 'live' || !R || !R._t) return null;
  const tf = F.tf, S = TFS[tf] || .5, now = Date.now(), off = F.off, key = [F.tr.length ? F.tr[0].id : 0, Math.floor((now - 1500) / tf), tf, off.toFixed(2)].join();
  if (FL.key === key) return FL; FL.key = key;
  const C = R._t.candles(tf, S).filter(b => b.t + tf <= now - 1500), { L, Z } = levelsNow(), out = [];
  for (let j = LOOK; j < C.length; j++) {
    const b = C[j], pv = C[j - 1], hi = b.h + off, lo = b.l + off, cl = b.c + off; let avgV = 0; for (let k = j - LOOK; k < j; k++) avgV += C[k].v / LOOK;
    // levels this candle swept: wick through, close back. A level taken earlier than this candle is skipped.
    const hits = []; for (const l of L) { if (MOVING.has(l.map) && b.t + tf < now - 2 * tf) continue; if (l.status !== 'live' && l.tt && l.tt + tf < b.t) continue; if (l.t && l.t > b.t) continue;
      if (hi > l.p && cl < l.p && b.o + off < l.p) hits.push({ l, d: -1 }); else if (lo < l.p && cl > l.p && b.o + off > l.p) hits.push({ l, d: 1 }); }
    if (!hits.length) continue;
    const d = hits.filter(h => h.d > 0).length >= hits.filter(h => h.d < 0).length ? 1 : -1, hs = hits.filter(h => h.d === d), lvl = d > 0 ? Math.min(...hs.map(h => h.l.p)) : Math.max(...hs.map(h => h.l.p));
    const zone = Z.find(z => lvl >= z.lo - .05 * LQUI.R().a && lvl <= z.hi + .05 * LQUI.R().a);
    const conf = [], dr = b.v > 0 ? b.d / b.v : 0;
    if (-d * dr >= .12) conf.push(['abs', `${d < 0 ? 'Buyers' : 'Sellers'} pushed ${Math.round(Math.abs(dr) * 100)}% of volume into the sweep, yet it closed back`]);
    if (Math.sign(b.d) === d && Math.sign(pv.d) === -d) conf.push(['flip', `Delta flipped ${d > 0 ? 'positive' : 'negative'} (${b.d > 0 ? '+' : '−'}${Math.abs(b.d).toFixed(1)} oz after ${pv.d > 0 ? '+' : '−'}${Math.abs(pv.d).toFixed(1)})`]);
    let beyond = 0, nRows = 0, tot = 0; for (const [r, c] of b.cells) { const p = (r + .5) * S + off, v = c[0] + c[1]; tot += v; nRows++; if (d < 0 ? p > lvl : p < lvl) beyond += v; }
    const perRow = nRows ? tot / nRows : 0, rowsBeyond = Math.max(1, Math.ceil(Math.abs((d < 0 ? hi : lo) - lvl) / S));
    if (perRow > 0 && beyond / rowsBeyond < .25 * perRow) conf.push(['exh', `Only ${beyond.toFixed(1)} oz traded beyond the level: no follow-through`]);
    const st = b.st || (b.st = R._t.stacksOf(b)); const sk = st.find(z => z.side === d); if (sk) conf.push(['stack', `${sk.n} stacked ${d > 0 ? 'buy' : 'sell'} imbalances at ${money(sk.lo + off)}–${money(sk.hi + off)}`]);
    // result: close 3 candles later
    const tt = b.t + HZ * tf; let k = j; while (k + 1 < C.length && C[k + 1].t <= tt) k++; const m = k > j && C[k].t + tf <= now ? C[k].c - b.c : null;
    out.push({ t: b.t, tf, d, lvl, names: [...new Set(hs.map(h => h.l.short))].slice(0, 4), zone: zone ? zone.score : 0, conf, vol: b.v / (avgV || 1), m, price: cl });
  }
  // chance: how often price closed higher / lower 3 candles after any candle
  let up = 0, dn = 0, n = 0; for (let j = LOOK; j < C.length; j++) { const tt = C[j].t + HZ * tf; let k = j; while (k + 1 < C.length && C[k + 1].t <= tt) k++; if (k === j || C[k].t + tf > now) continue; n++; if (C[k].c > C[j].c) up++; else if (C[k].c < C[j].c) dn++; }
  FL.sig = out; FL.ch = { up: n ? up / n : .5, dn: n ? dn / n : .5, n }; FL.tf = tf; FL.from = C.length ? C[0].t : 0;
  // keep a record in this browser so it grows past the 24 hours of trades the page loads
  const rec = load(), cut = now - 30 * 864e5, k0 = String(tf / 60e3); rec[k0] = rec[k0] || {};
  for (const s of out) rec[k0][Math.round(s.t / 60e3)] = [s.d, s.conf.map(c => c[0]).join(','), s.zone, s.m == null ? null : Math.round(s.m * 100)];
  for (const k in rec[k0]) if (+k * 60e3 < cut) delete rec[k0][k]; save(); FL.rec = rec[k0];
  return FL;
}
function load() { if (FL.saved) return FL.saved; try { FL.saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { } if (!FL.saved || typeof FL.saved !== 'object') FL.saved = {}; return FL.saved; }
function save() { try { localStorage.setItem(KEY, JSON.stringify(FL.saved)); } catch (e) { } }

/* ---------- footprint as a liquidity map for the confluence zones ---------- */
// untested stacked imbalance zones of the last 4 hours (5m candles, $0.5 rows), and confirmed sweep prices of the last 6 hours
// that price has not closed back through
FL.levels = () => {
  const F = window.FP, R = window.FPR; if (!F || F.state !== 'live' || !R || !R._t || !F.tr.length) return [];
  const now = Date.now(), key = [F.tr.length ? F.tr[0].id : 0, Math.floor(now / 15e3), F.off.toFixed(2)].join(); if (FL.lvKey === key) return FL.lv; FL.lvKey = key;
  const C = R._t.candles(300e3, .5), off = F.off, out = [];
  for (let j = Math.max(0, C.length - 48); j < C.length - 1; j++) { const b = C[j]; for (const z of (b.st || (b.st = R._t.stacksOf(b)))) {
      const mid = (z.lo + z.hi) / 2; let tested = false; for (let k = j + 1; k < C.length && !tested; k++) tested = z.side > 0 ? C[k].l <= mid : C[k].h >= mid;
      if (tested) continue;
      out.push({ kind: `Footprint: ${z.n} stacked ${z.side > 0 ? 'buy' : 'sell'} imbalances at ${fT(b.t)} NY (untested)`, short: `FP ${z.side > 0 ? 'buy' : 'sell'} stack`, p: mid + off, lo: z.lo + off, hi: z.hi + off, t: b.t, status: 'live', w: Math.min(2, .5 + z.n / 4), dir: z.side }); } }
  const sig = (scan(), FL.sig || []).filter(x => x.conf.length && x.t > now - 6 * 3600e3);
  for (const x of sig) { let held = true; for (const b of C) if (b.t > x.t && b.t + 300e3 <= now && (x.d > 0 ? b.c + off < x.lvl : b.c + off > x.lvl)) { held = false; break; } if (!held) continue;
    out.push({ kind: `Footprint: ${x.d > 0 ? 'sellside' : 'buyside'} sweep of ${x.names.join(' · ')} at ${fT(x.t)} NY, confirmed by ${x.conf.map(c => NAMES[c[0]].toLowerCase()).join(', ')}`, short: `FP ${x.conf.map(c => ({ abs: 'absorption', flip: 'delta flip', exh: 'exhaustion', stack: 'stack' })[c[0]]).join('+')}`, p: x.lvl, t: x.t, status: 'live', w: 1 + .5 * x.conf.length, dir: x.d }); }
  FL.lv = out; return out;
};

/* ---------- overlay on the footprint canvas ---------- */
function overlay() {
  const cv = $('fpc'), ov = $('fplov'); if (!cv || !ov) return; const V = window.FP && window.FP.view;
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight; if (ov.width !== Math.round(W * dpr) || ov.height !== Math.round(H * dpr)) { ov.width = Math.round(W * dpr); ov.height = Math.round(H * dpr); }
  const g = ov.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); if (!V || !FL.on) return;
  const yP = p => V.top + (V.r1 + 1 - p / V.S) * V.rowH, yMin = 0, yMax = V.CH, { L, Z } = levelsNow();
  g.font = '11px Inter,system-ui'; g.textBaseline = 'middle'; g.textAlign = 'left';
  for (const z of Z) { const a = yP(z.hi + .5 * V.S * 0), b = yP(z.lo); if (b < yMin || a > yMax) continue; const h = Math.max(3, b - a);
    g.fillStyle = 'rgba(77,148,255,.13)'; g.fillRect(0, a - 1, V.CW, h + 2); g.strokeStyle = 'rgba(77,148,255,.55)'; g.lineWidth = 1; g.strokeRect(.5, a - 1, V.CW - 1, h + 2); }
  const used = [];
  for (const l of L.slice().sort((x, y) => (y.live - x.live) || y.w - x.w)) { const y = yP(l.p); if (y < 6 || y > yMax - 6) continue;
    g.setLineDash(l.live ? [] : [2, 4]); g.strokeStyle = l.live ? 'rgba(255,210,63,.85)' : 'rgba(150,160,175,.45)'; g.lineWidth = l.live ? 1.4 : 1; g.beginPath(); g.moveTo(0, y); g.lineTo(V.CW, y); g.stroke(); g.setLineDash([]);
    if (used.some(u => Math.abs(u - y) < 14)) continue; used.push(y); const txt = l.short + ' ' + money(l.p), w = g.measureText(txt).width + 10;
    g.fillStyle = l.live ? 'rgba(255,210,63,.92)' : 'rgba(60,68,82,.85)'; g.fillRect(4, y - 8, w, 16); g.fillStyle = l.live ? '#0a0f1e' : '#c4ccd8'; g.fillText(txt, 9, y); }
  // signal markers on their candle
  for (const s of FL.sig) { if (s.tf !== window.FP.tf) continue; const ci = V.vis.findIndex(b => b.t === s.t); if (ci < 0) continue; const X = V.x0 + ci * V.colW + V.colW / 2, y = yP(s.lvl);
    const good = s.conf.length > 0, col = s.d > 0 ? '#2ee59d' : '#ff5f6d'; g.fillStyle = col; g.beginPath();
    if (s.d > 0) { const yy = Math.min(yMax - 4, yP(s.lvl) + 14); g.moveTo(X, yy - 8); g.lineTo(X - 7, yy + 4); g.lineTo(X + 7, yy + 4); } else { const yy = Math.max(10, y - 14); g.moveTo(X, yy + 8); g.lineTo(X - 7, yy - 4); g.lineTo(X + 7, yy - 4); }
    g.closePath(); g.globalAlpha = good ? 1 : .45; g.fill(); g.globalAlpha = 1;
    if (good) { g.font = 'bold 10px Inter,system-ui'; g.textAlign = 'center'; g.fillStyle = '#ffffff'; g.fillText(s.conf.map(c => ({ abs: 'ABS', flip: 'FLIP', exh: 'EXH', stack: 'STK' })[c[0]]).join('+'), X, s.d > 0 ? Math.min(yMax - 4, y + 14) + 14 : Math.max(10, y - 14) - 14); g.textAlign = 'left'; g.font = '11px Inter,system-ui'; } }
}

/* ---------- card ---------- */
function card() {
  const el = $('fplbody'); if (!el) return; const F = window.FP;
  if (!F || F.state !== 'live') { el.innerHTML = `<div class="empty">${F && F.state === 'blocked' ? 'No trades reach this browser, so there is nothing to check.' : 'Waiting for trades…'}</div>`; return; }
  const x = scan(); if (!x) return; const tfn = x.tf / 60e3, sig = x.sig.slice().reverse();
  const last = sig[0], ago = last ? (Date.now() - last.t - x.tf) / 60e3 : Infinity;
  const nowHTML = last && ago <= 3 * tfn ? `<div class="callout" style="margin:0 0 12px;border-left-color:${last.d > 0 ? 'var(--up)' : 'var(--dn)'}"><b>${fT(last.t)} NY ${tfn}m candle:</b> swept ${last.d > 0 ? 'sellside below' : 'buyside above'} ${esc(last.names.join(' · '))} at ${money(last.lvl)}${last.zone ? ` (confluence zone, ${last.zone} maps)` : ''} and closed back. ${last.conf.length ? `Footprint confirms a ${last.d > 0 ? 'bounce up' : 'turn down'}: ${last.conf.map(c => c[1]).join('; ')}.` : 'No footprint confirmation: a plain sweep.'}</div>` : `<div class="empty" style="padding:0 0 12px">No sweep of a liquidity level in the last ${3 * tfn} minutes on the ${tfn}m footprint.</div>`;
  // stats from the browser record
  const rec = Object.values(x.rec || {}), sc = rec.filter(r => r[3] != null), row = (nm, f) => { const a = sc.filter(f), w = a.filter(r => r[3] * r[0] > 0).length, ch = a.length ? a.reduce((s, r) => s + (r[0] > 0 ? x.ch.up : x.ch.dn), 0) / a.length : 0;
    return `<tr><td>${nm}</td><td class="r num"><b>${pct(w, a.length)}</b> <span class="faint">vs ${a.length ? Math.round(ch * 100) + '%' : '—'} chance · ${a.length}</span></td><td class="r num">${a.length ? sgnM(a.reduce((s, r) => s + r[0] * r[3] / 100, 0) / a.length) : '—'}</td></tr>`; };
  const stat = `<table class="t"><thead><tr><th>${tfn}m sweeps of a liquidity level</th><th class="r">Turned the expected way ${HZ} candles later</th><th class="r">Average move</th></tr></thead><tbody>
    ${row('Plain sweep, no footprint confirmation', r => !r[1])}${row('Sweep + any footprint confirmation', r => !!r[1])}${row('Sweep + 2 or more confirmations', r => r[1].split(',').filter(Boolean).length >= 2)}
    ${row('Sweep at a confluence zone + confirmation', r => !!r[1] && r[2] >= 2)}${['abs', 'flip', 'exh', 'stack'].map(id => row('&nbsp;&nbsp;with ' + NAMES[id].toLowerCase(), r => r[1].split(',').includes(id))).join('')}</tbody></table>
    <div class="note" style="padding:10px 16px">Record kept in this browser from the trades this page loads (up to 24 hours at a time, kept 30 days), so it starts small: ${sc.length} scored sweeps on ${tfn}m so far. Under about 100 cases a difference of 10 points can be luck. "Chance" is how often price closed that way ${HZ} candles after any ${tfn}m candle. Prices are Binance XAUUSDT perpetual trades moved onto spot; times are New York.</div>`;
  const list = sig.slice(0, 12).map(s => `<tr><td class="faint">${fD.format(s.t)} ${fT(s.t)}</td><td>${s.d > 0 ? '<span class="up">Swept low ▲</span>' : '<span class="dn">Swept high ▼</span>'}</td><td>${esc(s.names.join(' · '))} <span class="faint">${money(s.lvl)}</span>${s.zone ? ` <span class="tag">zone ${s.zone}</span>` : ''}</td><td>${s.conf.length ? s.conf.map(c => `<span class="tag" title="${esc(c[1])}" style="border-color:${s.d > 0 ? 'var(--up)' : 'var(--dn)'}">${NAMES[c[0]]}</span>`).join(' ') : '<span class="faint">none</span>'}</td><td class="r num">${s.m == null ? '<span class="faint">waiting</span>' : `<span class="${s.m * s.d > 0 ? 'up' : 'dn'}">${s.m * s.d > 0 ? 'Right' : 'Wrong'}</span> <span class="faint">${sgnM(s.m)}</span>`}</td></tr>`).join('');
  el.innerHTML = nowHTML + (list ? `<table class="t"><thead><tr><th>Candle (NY)</th><th>Sweep</th><th>Level</th><th>Footprint</th><th class="r">${HZ} candles later</th></tr></thead><tbody>${list}</tbody></table>` : '<div class="empty">No sweeps of a liquidity level in the loaded trades yet.</div>') + stat;
  $('fpls').textContent = `${tfn}m candles (follows the chart's timeframe) · ${x.sig.length} sweeps in the loaded trades`;
}
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';'), sgnM = v => (v >= 0 ? '+' : '−') + '$' + money(Math.abs(v));

/* ---------- Confluence page: start the trades and list footprint signals at the zones ---------- */
const PC = P.confluence;
if (PC) { const m0 = PC.mount.bind(PC), u0 = PC.update.bind(PC);
  PC.mount = (m, ...r) => { m0(m, ...r); if (window.FP && window.FP.start) window.FP.start();
    const zt = $('zt'); const card = zt && zt.closest('.card'); if (card) card.insertAdjacentHTML('beforebegin', `<div class="card"><div class="hd"><h3>Footprint at the zones</h3><span class="sub" id="cfps"></span><span class="right"><a href="#/footprint">Footprint →</a></span></div><div class="bd note" style="padding-bottom:0">The footprint is now one of the maps: untested stacked imbalance zones (<b>FP buy/sell stack</b>) and prices where a sweep was confirmed by the footprint and still holds (<b>FP absorption</b>, <b>delta flip</b>, <b>exhaustion</b>). They count toward a zone's score like any other map. Below: the latest sweeps of a liquidity level and what the footprint said.</div><div class="bd flush" id="cfp"></div></div>`); };
  PC.update = () => { u0(); const el = $('cfp'); if (!el) return; const F = window.FP;
    if (!F || F.state !== 'live') { el.innerHTML = `<div class="empty">${F && F.state === 'blocked' ? 'Binance XAUUSDT trades do not reach this browser, so there is no footprint here.' : 'Loading Binance gold trades for the footprint…'}</div>`; return; }
    const R = LQUI.R(), Zs = LQ.confluence(R).filter(z => z.score >= 2), fz = Zs.filter(z => z.items.some(i => i.map === 'fp')), x = scan() || FL, sig = (x.sig || []).slice().reverse().slice(0, 10);
    $('cfps').textContent = `${fz.length} of ${Zs.length} zones have footprint in them · 5m trades since ${F.tr.length ? fT(F.tr[0].t) : '—'} NY`;
    el.innerHTML = (fz.length ? `<table class="t"><thead><tr><th>Zone</th><th>Footprint in it</th><th class="r">Maps</th><th class="r">Distance</th></tr></thead><tbody>${fz.sort((a, b) => b.p - a.p).map(z => `<tr><td class="num ${z.pos > 0 ? 'up' : 'dn'}"><b>${money(z.p)}</b> <span class="faint">${money(z.lo)}–${money(z.hi)}</span></td><td>${z.items.filter(i => i.map === 'fp').map(i => `<span class="tag" title="${esc(i.kind)}" style="border-color:${i.dir > 0 ? 'var(--up)' : 'var(--dn)'}">${esc(i.short)}</span>`).join(' ')} <span class="faint">${esc([...new Set(z.items.filter(i => i.map !== 'fp').map(i => i.short))].slice(0, 4).join(' · '))}</span></td><td class="r num"><b>${z.score}</b></td><td class="r num">$${money(Math.abs(z.p - R.c))}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No zone has footprint in it right now.</div>') +
      (sig.length ? `<table class="t"><thead><tr><th>5m candle (NY)</th><th>Sweep</th><th>Level</th><th>Footprint</th><th class="r">${HZ} candles later</th></tr></thead><tbody>${sig.map(s => `<tr><td class="faint">${fT(s.t)}</td><td>${s.d > 0 ? '<span class="up">Swept low ▲</span>' : '<span class="dn">Swept high ▼</span>'}</td><td>${esc(s.names.join(' · '))} <span class="faint">${money(s.lvl)}</span>${s.zone ? ` <span class="tag">zone ${s.zone}</span>` : ''}</td><td>${s.conf.length ? s.conf.map(c => `<span class="tag" title="${esc(c[1])}">${NAMES[c[0]]}</span>`).join(' ') : '<span class="faint">none</span>'}</td><td class="r num">${s.m == null ? '<span class="faint">waiting</span>' : `<span class="${s.m * s.d > 0 ? 'up' : 'dn'}">${s.m * s.d > 0 ? 'Right' : 'Wrong'}</span> <span class="faint">${sgnM(s.m)}</span>`}</td></tr>`).join('')}</tbody></table>` : '');
  }; }

/* ---------- hook into the footprint page ---------- */
const base = P.footprint; if (!base) return; const mount0 = base.mount.bind(base), panel0 = base.panel.bind(base);
FL.on = localStorage.getItem('lq-fpliq-on') !== '0';
base.mount = m => {
  mount0(m); const cv = $('fpc'); if (!cv) return;
  const ov = document.createElement('canvas'); ov.id = 'fplov'; ov.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:620px;pointer-events:none'; cv.parentNode.insertBefore(ov, cv.nextSibling);
  const segs = cv.closest('.card').querySelector('.hd .right'); if (segs) { const d = document.createElement('div'); d.className = 'seg'; d.innerHTML = `<button id="fplon" class="${FL.on ? 'on' : ''}" title="Liquidity levels and confluence zones on the footprint">Liquidity</button>`; segs.appendChild(d); $('fplon').onclick = () => { FL.on = !FL.on; localStorage.setItem('lq-fpliq-on', FL.on ? '1' : '0'); $('fplon').classList.toggle('on', FL.on); FL.v = null; }; }
  const html = `<div class="card" id="fplcard"><div class="hd"><h3>Footprint at liquidity</h3><span class="sub" id="fpls"></span></div><div class="bd note" style="padding-bottom:0">When price sweeps a liquidity level (wick through, close back), the footprint of that candle is checked for <b>absorption</b> (aggressive orders into the sweep that went nowhere), a <b>delta flip</b>, <b>exhaustion</b> (almost no volume beyond the level) and <b>stacked imbalances</b> the other way. Yellow lines on the chart are untaken levels, grey dotted lines taken ones, blue bands confluence zones. Arrows mark sweeps; labelled arrows have footprint confirmation.</div><div class="bd" id="fplbody"></div></div>`;
  const after = $('fpread') || cv.closest('.card'); after.insertAdjacentHTML('afterend', html);
  cancelAnimationFrame(FL.raf); const loop = () => { if (!$('fplov')) return; const V = window.FP && window.FP.view; if (V !== FL.v) { FL.v = V; overlay(); } FL.raf = requestAnimationFrame(loop); }; FL.raf = requestAnimationFrame(loop);
  card();
};
base.panel = () => { panel0(); try { const n = FL.sig.length; scan(); if (FL.sig.length !== n) FL.v = null; card(); } catch (e) { console.error(e); } };
})();
