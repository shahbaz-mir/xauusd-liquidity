/* AMD (ICT Power of 3) read on 1m candles, in two versions you can switch between:
   - 1H PO3 + 4H bias (default, the version that held up best in testing): accumulation = first 15 minutes of the hour,
     manipulation = between minute 15 and 45 price runs one side and a 1m candle closes back inside,
     distribution = the next draw is the other side, taken only when it agrees with the previous 4H candle's direction.
   - 15m PO3: the same idea inside every 15m candle (first 3 minutes, manipulation until minute 12), no bias filter.
   Invalid past the manipulation extreme. No read when both sides go in one candle, price runs a full range away,
   nothing is swept in time, or (1H) the read is against the 4H bias.
   Below it: ICT OTE (optimal trade entry), a 62–79% retracement of a 15m displacement leg that broke structure, in the kill zones. */
(() => {
const { P, ptitle, money, $, seg, onSeg } = window.LQUI;
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const M1 = 6e4, H4 = 4 * 36e5;
const MODELS = {
  h1: { P: 60, ACC: 15, MEND: 45, bias: true, name: '1H PO3 + 4H bias', unit: 'hour', cdl: '1H candle' },
  m15: { P: 15, ACC: 3, MEND: 12, bias: false, name: '15m PO3', unit: '15m candle', cdl: '15m candle' }
};
let MK = localStorage.getItem('amdModel') === 'm15' ? 'm15' : 'h1';
const M = () => MODELS[MK];
const hm = t => { const p = LQ.ny(t); return String(p.h).padStart(2, '0') + ':' + String(p.mi).padStart(2, '0'); };
const nyTime = t => { const p = LQ.ny(t); return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) / 1000; };
const md = t => { const p = LQ.ny(t); return `${p.m}/${p.d} ${hm(t)}`; };
// Test on PAXG/USDT 1m candles, 19 May 2025 to 11 Dec 2026 (older PAXG data traded in whole dollars, too coarse for 1m).
// Older = first 60% of the candles, newer = last 40%. "chance" = stop / (stop + target): what a random walk scores from the same distances.
// Net = per read, after a $0.30 spread.
const YEAR = { from: '19 May 2025', split: '27 Apr 2026', to: '11 Dec 2026', rows: {
  h1: [
    ['Draw reached: the other edge of the range is hit before the manipulation extreme', ['32.0%', '27.6%', 1971], ['29.7%', '26.1%', 1458]],
    ['1:1 bracket from the entry (stop at the manipulation extreme)', ['52.4%', '50%', 1976], ['50.4%', '50%', 1463]],
    ['Net per read after a $0.30 spread (target = other edge)', ['+$0.04', '', 1971], ['$0.00', '', 1458]]],
  m15: [
    ['Draw reached: the other edge of the range is hit before the manipulation extreme', ['44.6%', '42.6%', 11304], ['44.7%', '42.1%', 8113]],
    ['1:1 bracket from the entry (stop at the manipulation extreme)', ['50.5%', '50%', 11879], ['50.9%', '50%', 8488]],
    ['Net per read after a $0.30 spread (target = other edge)', ['−$0.18', '', 11304], ['−$0.20', '', 8113]]] } };
// Every variant tried, same data, same split. win vs chance on older / newer data, and net $ per trade after spread on newer data.
const TRIED = [
  ['15m PO3, close back inside (old version)', '44.6 vs 42.6', '44.7 vs 42.1', '−0.20'],
  ['15m PO3 + midnight-open bias (buy below, sell above)', '45.1 vs 42.2', '43.5 vs 41.5', '−0.25'],
  ['15m PO3 + previous-day bias', '45.2 vs 43.0', '44.8 vs 42.1', '−0.18'],
  ['15m PO3 + CISD confirmation (close through the sweep leg\'s open)', '53.8 vs 53.7', '51.6 vs 49.6', '−0.25'],
  ['15m candle range theory (sweep of the previous 15m high/low)', '30.2 vs 27.8', '28.8 vs 26.9', '−0.06'],
  ['1H PO3, no bias', '31.5 vs 27.7', '29.4 vs 25.8', '−0.03'],
  ['<b>1H PO3 + 4H bias</b> (used here)', '<b>32.0 vs 27.6</b>', '<b>29.7 vs 26.1</b>', '<b>0.00</b>'],
  ['1H PO3 + CISD confirmation', '47.6 vs 45.3', '43.8 vs 41.4', '−0.18'],
  ['Session AMD: Asia range, London (2–5 am) sweep, target the other Asia side', '22.6 vs 18.9', '8.4 vs 12.8', '−2.14']];

function race(rest, d, tg, sl) { for (const b of rest) { const s = d > 0 ? b.l <= sl : b.h >= sl, w = d > 0 ? b.h >= tg : b.l <= tg; if (s) return { win: false, t: b.t }; if (w) return { win: true, t: b.t }; } return null; }
// direction of the previous 4H candle (UTC-aligned), from the 1m candles: +1 up, -1 down, 0 unknown
function bias4h(byT, t) { const k = Math.floor(t / H4) * H4 - H4; let o = null, c = null; for (let x = k; x < k + H4; x += M1) { const b = byT.get(x); if (!b) continue; if (o == null) o = b.o; c = b.c; } return o == null ? 0 : Math.sign(c - o); }
// read one candle. bars = its 1m candles (the forming one last if live); next = the next candle's 1m candles, for judging
function readCandle(t, bars, now, next, byT) {
  const { ACC, MEND, P: NB, bias } = M(); const r = { t }; const closed = b => b.t + M1 <= now;
  if (bias) r.b4 = bias4h(byT, t);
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
  if (r.phase !== 'dist') { if (bars.length >= MEND && closed(bars[MEND - 1])) { r.phase = 'none'; r.why = side ? `swept but no 1m close back inside by minute ${MEND}` : `no sweep by minute ${MEND}`; } return r; }
  if (bias && r.b4 !== r.d) { r.phase = 'none'; r.vs = r.d; r.why = r.b4 ? `the fake-out pointed ${r.d > 0 ? 'up' : 'down'}, against the 4H bias (previous 4H candle closed ${r.b4 > 0 ? 'up' : 'down'})` : 'no 4H bias (previous 4H candle missing or flat)'; delete r.d; return r; }
  const rest = bars.filter(b => b.t >= r.et && closed(b)).concat((next || []).filter(closed)), S = Math.abs(r.e - r.ext), T = Math.abs(r.tg - r.e);
  r.ch = T > 0 && (r.d > 0 ? r.tg > r.e : r.tg < r.e) ? S / (S + T) : null; // already past the target at entry: not scored
  r.res = r.ch != null ? race(rest, r.d, r.tg, r.ext) : null;
  const hzOver = (next && next.length >= NB && closed(next[NB - 1])) || false;
  if (r.res || hzOver) r.phase = 'done';
  return r;
}
function m1bars() { const m = new Map(), H1 = LQ.m1h && LQ.m1h(); if (H1) for (const b of H1.bars) m.set(b.t, b); if (LQ.S.m1) for (const b of LQ.S.m1.bars) m.set(b.t, b); return [...m.values()].sort((a, b) => a.t - b.t); }
function candles(B) {
  const { P: NB } = M(), PM = NB * M1, now = Date.now(), m = new Map(), byT = new Map(B.map(b => [b.t, b]));
  for (const b of B) { const k = Math.floor(b.t / PM) * PM; if (!m.has(k)) m.set(k, []); m.get(k).push(b); }
  const out = []; for (const k of [...m.keys()].sort((a, b) => a - b)) { const v = m.get(k); if (v[0].t !== k || (v.length < NB - 1 && k + PM < now)) continue; out.push(readCandle(k, v, now, m.get(k + PM), byT)); }
  return out;
}

/* ---------- OTE: 15m displacement leg that breaks structure, limit entry at the 70.5% retracement ----------
   Swing = 15m pivot (2 candles each side). Break = a 15m close beyond the last swing high (low). Leg = from the lowest low
   (highest high) since that swing to the extreme reached; it must be at least 2× the 15m ATR(14). Only in the kill zones
   (London 02:00–05:00, New York 07:00–11:00 NY time, by the breaking candle). Then on 1m: the leg extreme keeps updating
   until price comes back to 70.5% of the leg (OTE zone 62–79%), which fills the entry. Stop = beyond the leg's origin.
   Target = the −0.27 extension beyond the leg extreme. Setup expires after 12 15m candles without a fill, or if price
   runs through the origin first. Trade is closed after 12 hours if neither side is hit. */
const OK = 2, OFIB = 0.705, OTGT = 0.27, OATR = 2, OWAIT = 12, OHOLD = 48 * 15, TF = 9e5;
function oteScan(B) {
  const now = Date.now(), st = [];
  for (let i = 0; i < B.length; i++) { const k = Math.floor(B[i].t / TF) * TF; if (!st.length || st.at(-1).k !== k) st.push({ k, a: i }); }
  const n0 = st.length; const tf = [];
  for (let j = 0; j < n0; j++) { const a = st[j].a, b = j + 1 < n0 ? st[j + 1].a : B.length; if (st[j].k + TF > now || !(B[b - 1].t + M1 <= now)) break; let h = -Infinity, l = Infinity; for (let i = a; i < b; i++) { h = Math.max(h, B[i].h); l = Math.min(l, B[i].l); } tf.push({ k: st[j].k, a, en: b, h, l, c: B[b - 1].c }); }
  const n = tf.length; for (let j = 0; j < n; j++) { const pc = j ? tf[j - 1].c : tf[j].c; tf[j].tr = Math.max(tf[j].h - tf[j].l, Math.abs(tf[j].h - pc), Math.abs(tf[j].l - pc)); tf[j].atr = j >= 13 ? tf.slice(j - 13, j + 1).reduce((s, x) => s + x.tr, 0) / 14 : NaN; }
  const ph = [], pl = [], usedH = new Set(), usedL = new Set(), out = []; let busy = -1;
  for (let j = 2 * OK; j < n; j++) {
    const p = j - OK, win = tf.slice(p - OK, p + OK + 1);
    if (tf[p].h === Math.max(...win.map(x => x.h))) ph.push([p, tf[p].h]);
    if (tf[p].l === Math.min(...win.map(x => x.l))) pl.push([p, tf[p].l]);
    if (tf[j].en - 1 < busy || isNaN(tf[j].atr)) continue;
    for (const dr of [1, -1]) {
      const piv = dr > 0 ? ph : pl, used = dr > 0 ? usedH : usedL; if (!piv.length) continue;
      const [pi, pp] = piv.at(-1); if (used.has(pi)) continue;
      if (!(dr > 0 ? tf[j].c > pp : tf[j].c < pp)) continue;
      used.add(pi);
      let li = pi; for (let x = pi; x <= j; x++) if (dr > 0 ? tf[x].l < tf[li].l : tf[x].h > tf[li].h) li = x;
      const A = dr > 0 ? tf[li].l : tf[li].h; let Bx = dr > 0 ? -Infinity : Infinity; for (let x = li; x <= j; x++) Bx = dr > 0 ? Math.max(Bx, tf[x].h) : Math.min(Bx, tf[x].l);
      if (Math.abs(Bx - A) < OATR * tf[j].atr) continue;
      const hh = LQ.ny(tf[j].k).h; if (!((hh >= 2 && hh < 5) || (hh >= 7 && hh < 11))) continue;
      const s = { d: dr, t: tf[j].k + TF, A, B: Bx, state: 'watch' };
      const i0 = tf[j].en, i1 = j + OWAIT < n ? tf[j + OWAIT].en : B.length, expired = j + OWAIT < n; let fill = null;
      for (let i = i0; i < i1; i++) { const b = B[i]; if (b.t + M1 > now) break;
        if (dr > 0) { if (b.l <= A) { s.state = 'void'; break; } if (b.h > s.B) { s.B = b.h; continue; } const lv = s.B - OFIB * (s.B - A); if (b.l <= lv) { fill = [i, lv]; break; } }
        else { if (b.h >= A) { s.state = 'void'; break; } if (b.l < s.B) { s.B = b.l; continue; } const lv = s.B - OFIB * (s.B - A); if (b.h >= lv) { fill = [i, lv]; break; } } }
      if (!fill) { if (s.state === 'watch' && expired) s.state = 'expired'; out.push(s); continue; }
      const [fi, e] = fill; s.e = e; s.ft = B[fi].t; s.tg = s.B + OTGT * (s.B - A); s.state = 'open';
      if (dr > 0 ? B[fi].l <= A : B[fi].h >= A) { s.state = 'lost'; s.xt = B[fi].t; busy = fi; }
      else { const rest = B.slice(fi + 1, fi + 1 + OHOLD).filter(b => b.t + M1 <= now), r = race(rest, dr, s.tg, A); if (r) { s.state = r.win ? 'won' : 'lost'; s.xt = r.t; busy = B.findIndex(b => b.t === r.t); } else if (rest.length >= OHOLD) { s.state = 'timeout'; s.x = rest.at(-1).c; busy = fi + OHOLD; } else busy = B.length; }
      out.push(s); break;
    }
  }
  return out;
}
const lv = (s, f) => s.B - f * (s.B - s.A);
const OTE_TEST = [
  ['Entry at 62% (zone top)', ['35.5%', '29.9%', 344, '+0.14R'], ['28.0%', '29.9%', 201, '−0.05R']],
  ['<b>Entry at 70.5% (sweet spot, used here)</b>', ['29.9%', '23.2%', 296, '+0.23R'], ['22.6%', '23.2%', 176, '+0.01R']],
  ['Entry at 79% (zone bottom)', ['24.5%', '16.5%', 256, '+0.41R'], ['16.7%', '16.5%', 151, '+0.04R']],
  ['70.5% entry, target the leg extreme (0) instead of −0.27', ['35.9%', '29.5%', 306, '+0.15R'], ['28.5%', '29.5%', 177, '−0.05R']]];

const dol = d => d > 0 ? '<span class="up" style="font-weight:700">Buyside ▲</span>' : '<span class="dn" style="font-weight:700">Sellside ▼</span>';
const bTxt = b => b > 0 ? '<span class="up">up</span>' : b < 0 ? '<span class="dn">down</span>' : '<span class="faint">unknown</span>';
function phaseHTML(r) {
  const m = M();
  if (r.phase === 'acc') return `<b>Accumulation</b>: the first ${m.ACC} one-minute candles are building the range${r.ah ? ` (${money(r.al)} to ${money(r.ah)} so far)` : ''}. The read starts at ${hm(r.t + m.ACC * M1)} New York.`;
  if (r.phase === 'wait') return `<b>Waiting for manipulation</b>: range ${money(r.al)} to ${money(r.ah)}. Watching for a run above ${money(r.ah)} (buyside grab) or below ${money(r.al)} (sellside grab) until ${hm(r.t + m.MEND * M1)}.${m.bias ? ` 4H bias is ${bTxt(r.b4)}, so only a ${r.b4 > 0 ? 'sellside grab (then buyside draw)' : r.b4 < 0 ? 'buyside grab (then sellside draw)' : 'read in a known bias'} will count.` : ''}`;
  if (r.phase === 'manip') return `<b>Manipulation in progress</b>: price ran ${r.side > 0 ? 'the buyside above the range high' : 'the sellside below the range low'} (extreme ${money(r.ext)}). A 1m close back ${r.side > 0 ? `below ${money(r.ah)}` : `above ${money(r.al)}`} makes the next draw <b>${r.side > 0 ? 'sellside' : 'buyside'}</b>${m.bias && r.b4 !== -r.side ? `, but that is against the 4H bias, so it will not count` : ''}.`;
  if (r.phase === 'none') return `<b>No read this ${m.cdl}</b>: ${esc(r.why || '')}.`;
  const nx = beyond(r);
  return `<b>Distribution</b>: price ran the ${r.d > 0 ? 'sellside' : 'buyside'} (to ${money(r.ext)}) and closed back inside at ${hm(r.et)}${m.bias ? `, in line with the 4H bias` : ''}, so the next draw on liquidity is ${dol(r.d)}. First target ${money(r.tg)} (other edge of the range)${nx ? `, then ${esc(nx.short)} at ${money(nx.p)}` : ''}. Invalid ${r.d > 0 ? 'below' : 'above'} ${money(r.ext)}.${r.res ? (r.res.win ? ` <span class="up">Target reached at ${hm(r.res.t)}.</span>` : ` <span class="dn">Invalidated at ${hm(r.res.t)}.</span>`) : ''}`;
}
function beyond(r) { const R = LQUI.R(); if (!R || !r.d) return null; const L = R.levels.filter(l => l.live && l.map !== 'ob' && (r.d > 0 ? l.p > r.tg : l.p < r.tg)).sort((a, b) => r.d > 0 ? a.p - b.p : b.p - a.p); return L[0] || null; }
function resTxt(r) {
  if (r.d && r.res) return r.res.win ? `<span class="up" style="font-weight:700">Reached</span> <span class="faint">${hm(r.res.t)}</span>` : `<span class="dn" style="font-weight:700">Invalidated</span> <span class="faint">${hm(r.res.t)}</span>`;
  if (r.d && r.ch == null) return '<span class="faint">already past target</span>';
  if (r.d && r.phase === 'done') return `<span class="faint">neither by the end of the next ${M().unit}</span>`;
  if (r.d) return '<span class="faint">running</span>'; if (r.phase === 'none') return '<span class="faint">no read</span>'; return '<span class="faint">—</span>';
}
const oteState = s => ({ watch: '<span class="faint">waiting for 70.5%</span>', void: '<span class="faint">origin taken before fill</span>', expired: '<span class="faint">no fill in 3 hours</span>', open: '<span class="faint">filled, running</span>', won: `<span class="up" style="font-weight:700">Target hit</span> <span class="faint">${s.xt ? hm(s.xt) : ''}</span>`, lost: `<span class="dn" style="font-weight:700">Stopped</span> <span class="faint">${s.xt ? hm(s.xt) : ''}</span>`, timeout: `<span class="faint">closed at 12h, ${money(s.x)}</span>` })[s.state];

P.amd = {
  mount(m) { this.histN = 24;
    m.innerHTML = ptitle('AMD: next draw on liquidity', 'ICT\'s accumulation, manipulation and distribution (Power of 3), read on 1m candles. A range forms, a fake-out grabs one side, and the next draw on liquidity is the other side: buyside or sellside. Below it: the OTE retracement model.', seg('amdm', [['h1', '1H + 4H bias'], ['m15', '15m']], MK)) +
      '<div class="card" style="border-color:var(--f-positioning)"><div class="bd note" id="awarn"></div></div>' +
      '<div class="card"><div class="hd"><h3 id="anowh">This candle</h3><span class="sub" id="asub"></span></div><div class="bd" id="anow"></div></div>' +
      '<div class="card"><div class="hd"><h3>XAU/USD 1m with the AMD ranges</h3><span class="sub">grey lines = accumulation range · arrows = predicted draw (green reached, red invalidated) · gold band = live OTE zone</span></div><div class="bd flush"><div id="ach" style="height:440px;position:relative"></div></div></div>' +
      '<div class="card"><div class="hd"><h3>Honest test</h3><span class="sub">outcome measured from the entry, never from the candle open</span></div><div class="bd flush" id="atest"></div></div>' +
      '<div class="card"><div class="hd"><h3>Every model we tested</h3><span class="sub">win % vs chance % · net $ per trade on newer data after a $0.30 spread</span></div><div class="bd flush" id="atried"></div></div>' +
      '<div class="card"><div class="hd"><h3 id="ahisth">Every candle, most recent first</h3><span class="sub" id="hsub"></span></div><div class="bd flush" id="ahist"></div></div>' +
      '<div class="card"><div class="hd"><h3>The rules</h3></div><div class="bd note" id="arules"></div></div>' +
      '<div class="ptitle" style="margin-top:26px"><div><h1>OTE: 62–79% retracement</h1><p>ICT\'s optimal trade entry. After a 15m displacement leg breaks structure, wait for price to come back into the 62% to 79% retracement of that leg, enter at the 70.5% sweet spot, stop beyond the leg\'s origin, target the −0.27 extension.</p></div></div>' +
      '<div class="card" style="border-color:var(--f-positioning)"><div class="bd note"><b>No proven edge after spread.</b> On older data the 70.5% entry hit its target 29.9% of the time against 23.2% by chance. On newer data it was 22.6% against 23.2%: the edge disappeared. Entering deeper (79%) or shallower (62%) did the same. Shown for study, not as a signal.</div></div>' +
      '<div class="card"><div class="hd"><h3>OTE setup now</h3><span class="sub" id="osub"></span></div><div class="bd" id="onow"></div></div>' +
      '<div class="card"><div class="hd"><h3>OTE honest test</h3><span class="sub">target hit before stop · win % vs chance · net per trade in R after a $0.30 spread</span></div><div class="bd flush" id="otest"></div></div>' +
      '<div class="card"><div class="hd"><h3>OTE setups in the loaded candles</h3><span class="sub" id="ohsub"></span></div><div class="bd flush" id="ohist"></div></div>' +
      `<div class="card"><div class="hd"><h3>OTE rules</h3></div><div class="bd note"><b>Swing points:</b> 15m pivots, 2 candles on each side.<br><b>Displacement:</b> a 15m candle closes beyond the last swing high (bullish) or low (bearish). The leg runs from the lowest low (highest high) since that swing to the extreme, and must be at least 2× the 15m ATR(14). Only when the breaking candle is in a kill zone: London 02:00–05:00 or New York 07:00–11:00, NY time.<br><b>Entry:</b> on 1m, the leg extreme keeps updating until price retraces to 70.5% of the leg (the OTE zone is 62% to 79%). That fills a limit entry.<br><b>Stop:</b> beyond the leg's origin (100%). <b>Target:</b> the −0.27 extension past the leg extreme.<br><b>No trade</b> if price runs through the origin before the fill, or there is no fill within 12 15m candles (3 hours). A filled trade is closed at the market after 12 hours if neither side is hit.</div></div>`;
    onSeg('amdm', v => { MK = v; localStorage.setItem('amdModel', v); this.histN = 24; this.fit = true; this.update(); });
    this.chart = null; LQ.loadM1Hist(() => this.update && $('anow') && this.update());
  },
  destroy() { if (this.chart) try { this.chart.remove(); } catch (e) { } this.chart = null; },
  update() {
    if (!$('anow')) return this.destroy(); const B = m1bars(), L = candles(B), n = B.length, m = M(); if (!L.length) { $('anow').innerHTML = '<div class="empty">Loading 1m candles…</div>'; return; }
    $('awarn').innerHTML = MK === 'h1'
      ? '<b>A read, not a trade signal.</b> This is the version that held up best of everything we tested (list below). On 19 months of 1m data the predicted draw was reached 32.0% (older) and 29.7% (newer) of the time, against 27.6% and 26.1% by chance: about 4 points better, on both halves. After a $0.30 spread it comes out around break-even (+$0.04 and $0.00 per read), because the stop is only about $1.75. It is a direction read; size and stops are on you.'
      : '<b>A read, not a trade signal.</b> The 15m version beats chance by only about 2 points (44.7% vs 42.1% on newer data). The typical stop is about $1.45, so a $0.30 spread turns it into a loss of about $0.20 per read. The 1H + 4H bias version is the better one.';
    const cur = L.at(-1), mins = Math.floor((Date.now() - cur.t) / 6e4), nx = beyond(cur);
    $('anowh').textContent = `This ${m.cdl}`;
    $('asub').textContent = `${hm(cur.t)} New York ${m.cdl} · minute ${Math.min(m.P - 1, mins)} of ${m.P}${m.bias ? ' · 4H bias ' + (cur.b4 > 0 ? 'up' : cur.b4 < 0 ? 'down' : 'unknown') : ''}`;
    const st = { acc: 'Accumulation', wait: 'Waiting', manip: 'Manipulation', dist: 'Distribution', done: 'Distribution', none: 'No read' }[cur.phase];
    $('anow').innerHTML = `<div class="kpis" style="margin-bottom:10px">${[['Phase', st, ''], [`Range (first ${m.ACC}m)`, cur.ah ? `$${money(cur.ah - cur.al)} wide` : '—', cur.ah ? `${money(cur.al)} – ${money(cur.ah)}` : ''], ['Next draw on liquidity', cur.d ? dol(cur.d) : cur.phase === 'manip' ? `<span class="faint">forming</span>` : '—', cur.d ? `from ${money(cur.e)}` : ''], ['Target / invalid', cur.d ? `${money(cur.tg)} / ${money(cur.ext)}` : '—', cur.d && nx ? `then ${esc(nx.short)} ${money(nx.p)}` : '']].map(([l, v, s]) => `<div class="kpi"><div class="l">${l}</div><div class="v num" style="font-size:16px;white-space:nowrap">${v}</div><div class="s">${s}</div></div>`).join('')}</div><div>${phaseHTML(cur)}</div>`;
    // test table
    const sc = L.filter(r => r.d && r.res), w = sc.filter(r => r.res.win).length, chs = sc.length ? sc.reduce((s, r) => s + r.ch, 0) / sc.length : 0;
    const pc = (a, b) => b ? (100 * a / b).toFixed(1) + '%' : '—', cell = x => `<td class="r num"><b>${x[0]}</b> <span class="faint">${x[1] ? `vs ${x[1]} chance · ` : ''}${x[2]}</span></td>`;
    const live = [`<td class="r num"><b>${pc(w, sc.length)}</b> <span class="faint">vs ${sc.length ? (100 * chs).toFixed(1) + '%' : '—'} chance · ${sc.length}</span></td>`, '<td class="r num faint">—</td>', '<td class="r num faint">—</td>'];
    $('atest').innerHTML = `<table class="t"><thead><tr><th>${esc(m.name)}</th><th class="r">Older data<div class="faint" style="font-weight:600">${YEAR.from} – ${YEAR.split}</div></th><th class="r">Newer data<div class="faint" style="font-weight:600">${YEAR.split} – ${YEAR.to}</div></th><th class="r">Loaded in this page<div class="faint" style="font-weight:600">last ${Math.round(n / 1440)} days of 1m</div></th></tr></thead><tbody>${YEAR.rows[MK].map((x, i) => `<tr><td>${x[0]}</td>${cell(x[1])}${cell(x[2])}${live[i]}</tr>`).join('')}</tbody></table>
      <div class="note" style="padding:10px 16px">"Chance" is what a random walk would score from the same distances (stop distance ÷ stop + target distance), so a far target has a low chance on its own and a near target a high one. That is why a higher win rate alone means nothing: the 1:1 bracket wins about 50% but loses money after spread. The test uses PAXG/USDT 1m candles; the live page uses the XAU/USD index.</div>`;
    $('atried').innerHTML = `<table class="t"><thead><tr><th>Model</th><th class="r">Older: win vs chance</th><th class="r">Newer: win vs chance</th><th class="r">Newer: net $/trade</th></tr></thead><tbody>${TRIED.map(x => `<tr><td>${x[0]}</td><td class="r num">${x[1]}</td><td class="r num">${x[2]}</td><td class="r num">${x[3]}</td></tr>`).join('')}</tbody></table>
      <div class="note" style="padding:10px 16px">Each model was picked on the older data and then checked on the newer data, which it had not seen. The CISD versions show a higher win rate only because their targets are closer; their chance is just as high. The session model looked best on older data and then failed on newer data, a sign of a lucky fit. Setting a minimum stop of $1 or $2 (to beat the spread) made every 15m version worse. Requiring the trade to agree with the 4H bias was the only filter that kept its edge on both halves.</div>`;
    $('ahisth').textContent = `Every ${m.cdl}, most recent first`;
    $('hsub').textContent = `${sc.length} judged reads in the loaded candles · times in New York`;
    const N = this.histN || 24, max = MK === 'h1' ? 72 : 96;
    $('ahist').innerHTML = `<table class="t"><thead><tr><th>Candle</th><th class="r">Range (first ${m.ACC}m)</th>${m.bias ? '<th>4H bias</th>' : ''}<th>Manipulation</th><th>Next draw</th><th class="r">Target / invalid</th><th>Result</th></tr></thead><tbody>${L.slice().reverse().slice(0, N).map(r => `<tr class="${r.phase === 'none' ? 'dim' : ''}"><td class="num">${md(r.t)}</td><td class="r num">${r.ah ? `${money(r.al)} – ${money(r.ah)}` : '—'}</td>${m.bias ? `<td>${bTxt(r.b4)}</td>` : ''}<td>${r.side ? `grabbed ${r.side > 0 ? 'buyside' : 'sellside'} → ${money(r.ext)}` : r.phase === 'none' ? esc(r.why || '') : '—'}</td><td>${r.d ? `${dol(r.d)} <span class="faint">${hm(r.et)} from ${money(r.e)}</span>` : r.vs ? '<span class="faint">against 4H bias</span>' : '—'}</td><td class="r num">${r.d ? `${money(r.tg)} / ${money(r.ext)}` : '—'}</td><td>${resTxt(r)}</td></tr>`).join('')}</tbody></table>${L.length > N && N < max ? `<div style="padding:10px 16px"><button class="btn ghost" id="amore">Show the last ${max} candles</button></div>` : ''}`;
    if ($('amore')) $('amore').onclick = () => { this.histN = max; this.update(); };
    $('arules').innerHTML = m.bias
      ? `<b>Accumulation:</b> high and low of the first 15 one-minute candles of the hour.<br><b>Manipulation:</b> between minute 15 and 45, price trades beyond one side of that range (grabbing buyside above or sellside below), then a 1m candle closes back inside.<br><b>4H bias:</b> the direction of the previous 4H candle (00, 04, 08, 12, 16, 20 UTC). The read only counts when the draw agrees with it: a down 4H candle allows only buyside grabs → sellside draws, an up one only sellside grabs → buyside draws.<br><b>Distribution / next draw:</b> the other side of the range. First target the other edge; after that the page names the next untaken liquidity level on that side from the liquidity maps. Invalid if price goes back past the manipulation extreme.<br><b>No read</b> when both sides are taken in one candle, when price runs a full range away (a real move, not a fake-out), when nothing is swept by minute 45, or when the read is against the 4H bias.<br><b>Judged</b> over the rest of the hour and the next hour: reached means the target traded before the invalidation level.`
      : `<b>Accumulation:</b> high and low of the first 3 one-minute candles of the 15m candle.<br><b>Manipulation:</b> between minute 3 and 12, price trades beyond one side of that range, then a 1m candle closes back inside.<br><b>Distribution / next draw:</b> the other side. First target the other edge of the range. Invalid if price goes back past the manipulation extreme.<br><b>No read</b> when both sides are taken in one candle, when price runs a full range away, or when nothing is swept by minute 12.<br><b>Judged</b> over the rest of the candle and the next 15m candle.`;
    this.ote(B);
    this.draw(L, B);
  },
  ote(B) {
    const S = oteScan(B), now = S.filter(s => s.state === 'watch' || s.state === 'open').at(-1); this.oteNow = now;
    const done = S.filter(s => ['won', 'lost', 'timeout'].includes(s.state)), wins = done.filter(s => s.state === 'won').length;
    $('osub').textContent = `${S.length} setups in the last ${Math.round(B.length / 1440)} days of 1m · times in New York`;
    const dir = d => d > 0 ? '<span class="up" style="font-weight:700">Long ▲</span>' : '<span class="dn" style="font-weight:700">Short ▼</span>';
    $('onow').innerHTML = now
      ? `<div class="kpis" style="margin-bottom:10px">${[['Setup', dir(now.d), `leg ${money(now.A)} → ${money(now.B)}`], ['OTE zone (62–79%)', `${money(lv(now, 0.62))} – ${money(lv(now, 0.79))}`, `entry 70.5% ${money(now.e ?? lv(now, OFIB))}`], ['Stop / target', `${money(now.A)} / ${money(now.tg ?? now.B + OTGT * (now.B - now.A))}`, '−0.27 extension'], ['State', now.state === 'open' ? 'Filled' : 'Waiting', now.state === 'open' ? `at ${hm(now.ft)}` : `since ${hm(now.t)}`]].map(([l, v, s]) => `<div class="kpi"><div class="l">${l}</div><div class="v num" style="font-size:16px;white-space:nowrap">${v}</div><div class="s">${s}</div></div>`).join('')}</div><div>${now.state === 'open' ? `Filled at ${money(now.e)}. Stop ${money(now.A)}, target ${money(now.tg)}.` : `A 15m displacement ${now.d > 0 ? 'up' : 'down'} broke structure at ${hm(now.t)}. Waiting for a pullback to ${money(lv(now, OFIB))} (70.5%). The leg extreme, and so the zone, moves if price makes a new ${now.d > 0 ? 'high' : 'low'} first. Void if price ${now.d > 0 ? 'falls below' : 'rises above'} ${money(now.A)}.`}</div>`
      : `<div class="faint">No OTE setup active. The next one needs a 15m close through a swing point, with a leg of at least 2× ATR, inside the London (02:00–05:00) or New York (07:00–11:00) kill zone.</div>`;
    const cell = x => `<td class="r num"><b>${x[0]}</b> <span class="faint">vs ${x[1]} · ${x[2]} · ${x[3]}</span></td>`;
    $('otest').innerHTML = `<table class="t"><thead><tr><th>15m OTE, kill zones, stop beyond origin</th><th class="r">Older data<div class="faint" style="font-weight:600">${YEAR.from} – ${YEAR.split}</div></th><th class="r">Newer data<div class="faint" style="font-weight:600">${YEAR.split} – ${YEAR.to}</div></th></tr></thead><tbody>${OTE_TEST.map(x => `<tr><td>${x[0]}</td>${cell(x[1])}${cell(x[2])}</tr>`).join('')}<tr><td>Loaded in this page (70.5%)</td><td class="r num" colspan="2"><b>${done.length ? (100 * wins / done.length).toFixed(1) + '%' : '—'}</b> <span class="faint">target hit · ${done.length} closed trades</span></td></tr></tbody></table>
      <div class="note" style="padding:10px 16px">Chance for a 70.5% entry with a −0.27 target is 0.295 ÷ (0.295 + 0.975) ≈ 23%, so a win rate near 23% is a coin flip. In dollars the trades made money on both halves, but only because the winners came in the big trending weeks; per unit of risk it was flat on newer data. Without the kill-zone filter, and on 5m legs, every entry level lost after spread. Requiring a liquidity sweep before the leg did not help either.</div>`;
    $('ohsub').textContent = `${done.length} closed · ${wins} hit target`;
    $('ohist').innerHTML = S.length ? `<table class="t"><thead><tr><th>Break</th><th>Side</th><th class="r">Leg</th><th class="r">Entry 70.5%</th><th class="r">Stop / target</th><th>Result</th></tr></thead><tbody>${S.slice().reverse().slice(0, 30).map(s => `<tr class="${['void', 'expired'].includes(s.state) ? 'dim' : ''}"><td class="num">${md(s.t)}</td><td>${dir(s.d)}</td><td class="r num">${money(s.A)} → ${money(s.B)}</td><td class="r num">${s.e != null ? `${money(s.e)} <span class="faint">${hm(s.ft)}</span>` : money(lv(s, OFIB))}</td><td class="r num">${money(s.A)} / ${money(s.tg ?? s.B + OTGT * (s.B - s.A))}</td><td>${oteState(s)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No OTE setups in the loaded candles yet.</div>';
  },
  draw(L, B0) {
    const el = $('ach'); if (!el || !window.LightweightCharts) return; const m = M();
    if (!this.chart) {
      this.chart = LightweightCharts.createChart(el, { autoSize: true, layout: { background: { color: 'transparent' }, textColor: css('--ink2'), fontSize: 11 }, grid: { vertLines: { visible: false }, horzLines: { color: css('--line2') } }, rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, timeVisible: true } });
      this.cs = this.chart.addCandlestickSeries({ upColor: css('--up'), downColor: css('--dn'), wickUpColor: css('--up'), wickDownColor: css('--dn'), borderVisible: false });
      this.pool = []; this.fit = true;
    }
    const B = B0.slice(-480); if (!B.length) return; const t0 = B[0].t, tN = B.at(-1).t;
    this.cs.setData(B.map(b => ({ time: nyTime(b.t), open: b.o, high: b.h, low: b.l, close: b.c })));
    // one short line pair per candle (a line series would join the candles together)
    this.pool = this.pool || []; const ln = { color: css('--ink3'), lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }; let u = 0;
    for (const r of L) { if (r.t < t0 || !r.ah) continue; const end = Math.min(r.t + (m.P - 1) * M1, tN), pts = v => { const a = []; for (let t = r.t; t <= end; t += M1) a.push({ time: nyTime(t), value: v }); return a; };
      if (!this.pool[u]) this.pool[u] = [this.chart.addLineSeries(ln), this.chart.addLineSeries(ln)]; this.pool[u][0].setData(pts(r.ah)); this.pool[u][1].setData(pts(r.al)); u++; }
    for (; u < this.pool.length; u++) { this.pool[u][0].setData([]); this.pool[u][1].setData([]); }
    this.cs.setMarkers(L.filter(r => r.d && r.t >= t0).map(r => ({ time: nyTime(r.et - M1), position: r.d > 0 ? 'belowBar' : 'aboveBar', color: r.res ? (r.res.win ? css('--up') : css('--dn')) : css('--accent'), shape: r.d > 0 ? 'arrowUp' : 'arrowDown', text: r.d > 0 ? 'BSL' : 'SSL' })));
    (this.pl || []).forEach(p => this.cs.removePriceLine(p)); this.pl = []; const cur = L.at(-1);
    if (cur.d && !cur.res) { this.pl.push(this.cs.createPriceLine({ price: cur.tg, color: css('--accent'), lineWidth: 2, lineStyle: 2, title: `${cur.d > 0 ? 'Buyside' : 'Sellside'} draw` })); this.pl.push(this.cs.createPriceLine({ price: cur.ext, color: css('--dn'), lineWidth: 1, lineStyle: 2, title: 'invalid' })); const nx = beyond(cur); if (nx) this.pl.push(this.cs.createPriceLine({ price: nx.p, color: css('--accent'), lineWidth: 1, lineStyle: 1, title: nx.short })); }
    const o = this.oteNow; if (o) { const g = '#d4a017'; this.pl.push(this.cs.createPriceLine({ price: lv(o, 0.62), color: g, lineWidth: 1, lineStyle: 2, title: 'OTE 62%' })); this.pl.push(this.cs.createPriceLine({ price: lv(o, OFIB), color: g, lineWidth: 2, lineStyle: 0, title: 'OTE 70.5%' })); this.pl.push(this.cs.createPriceLine({ price: lv(o, 0.79), color: g, lineWidth: 1, lineStyle: 2, title: 'OTE 79%' })); }
    if (this.fit) { this.chart.timeScale().setVisibleLogicalRange({ from: B.length - (m.P === 60 ? 240 : 120), to: B.length + 5 }); this.fit = false; }
  }
};
})();
