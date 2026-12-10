// Free positioning and options data for gold, fetched server-side and saved to log/flows.json for the site.
//  - COMEX gold positioning: CFTC Commitments of Traders (disaggregated, futures only), weekly, public Socrata API.
//  - Gold options: CBOE delayed (15 min) GLD option chain, public JSON. Open interest and gamma per strike are
//    turned into call wall, put wall, max pain and a gamma flip, then converted to XAU/USD with the GLD/XAU ratio.
//    If CBOE refuses (it blocks some servers), a free Tradier developer token in the TRADIER_TOKEN secret is used instead.
//  - Retail positioning: Myfxbook community outlook, only if MYFXBOOK_EMAIL and MYFXBOOK_PASSWORD secrets are set
//    (Myfxbook's API needs an account; it is skipped otherwise).
// Each source is independent: one failing leaves the others and keeps the last good copy.
const fs = require('fs'), path = require('path');
const OUT = path.join(__dirname, '..', 'data', 'flows.json');
const UA = { 'user-agent': 'gold-liquidity-site/1.0 (+github actions; daily public data)', accept: 'application/json' };
let prev = {};
try { prev = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (_) {}
const out = { updated: new Date().toISOString(), cot: prev.cot || null, options: prev.options || null, optHist: prev.optHist || [], retail: prev.retail || null, status: {} };
const getJSON = async (url, opt = {}) => {
  const r = await fetch(url, { headers: UA, ...opt });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const t = await r.text();
  try { return JSON.parse(t); } catch (_) { throw new Error('not JSON (' + t.slice(0, 60).replace(/\s+/g, ' ') + ')'); }
};

async function cot() {
  const q = new URLSearchParams({
    $limit: '170', $order: 'report_date_as_yyyy_mm_dd DESC', cftc_contract_market_code: '088691',
    $select: 'report_date_as_yyyy_mm_dd,open_interest_all,m_money_positions_long_all,m_money_positions_short_all,swap_positions_long_all,swap__positions_short_all,prod_merc_positions_long,prod_merc_positions_short,nonrept_positions_long_all,nonrept_positions_short_all',
  });
  const j = await getJSON('https://publicreporting.cftc.gov/resource/72hh-3qpy.json?' + q);
  if (!Array.isArray(j) || !j.length) throw new Error('empty');
  const rows = j.map(r => ({
    d: r.report_date_as_yyyy_mm_dd.slice(0, 10), oi: +r.open_interest_all,
    mmL: +r.m_money_positions_long_all, mmS: +r.m_money_positions_short_all,
    swap: r.swap_positions_long_all - r.swap__positions_short_all,
    prod: r.prod_merc_positions_long - r.prod_merc_positions_short,
    small: r.nonrept_positions_long_all - r.nonrept_positions_short_all,
  })).sort((a, b) => a.d < b.d ? -1 : 1);
  out.cot = { src: 'CFTC Commitments of Traders, COMEX gold (088691), disaggregated futures only', rows };
  return `COT ${rows.length} weeks, latest ${rows.at(-1).d}`;
}

// CBOE public delayed chain (no key). Returns GLD price and rows {exp, cp, k, oi, g, iv}.
async function cboeChain(today) {
  const j = await getJSON('https://cdn.cboe.com/api/global/delayed_quotes/options/GLD.json');
  const d = j.data || {}, S = +(d.current_price || d.close), list = d.options || [], rows = [];
  if (!(S > 0) || !list.length) throw new Error('no chain');
  for (const o of list) {
    const m = /^([A-Z]+)(\d{6})([CP])(\d{8})$/.exec(o.option || '');
    if (!m) continue;
    const exp = `20${m[2].slice(0, 2)}-${m[2].slice(2, 4)}-${m[2].slice(4, 6)}`;
    if (exp >= today) rows.push({ exp, cp: m[3], k: +m[4] / 1000, oi: +o.open_interest || 0, g: +o.gamma || 0, iv: +o.iv || 0 });
  }
  return { S, rows, src: 'CBOE delayed GLD option chain (15 min delay)' };
}
// Tradier API (free developer account, token in the TRADIER_TOKEN secret): used when CBOE refuses the download.
async function tradierChain(today) {
  const tok = process.env.TRADIER_TOKEN;
  if (!tok) throw new Error('no TRADIER_TOKEN secret');
  const base = process.env.TRADIER_BASE || 'https://sandbox.tradier.com/v1', h = { headers: { ...UA, authorization: 'Bearer ' + tok } };
  const q = await getJSON(base + '/markets/quotes?symbols=GLD', h), qq = q.quotes && q.quotes.quote, S = +(qq && (qq.last || qq.close || qq.prevclose));
  if (!(S > 0)) throw new Error('no GLD quote');
  const ex = await getJSON(base + '/markets/options/expirations?symbol=GLD', h);
  const lim = new Date(Date.parse(today) + 31 * 864e5).toISOString().slice(0, 10);
  const exps = [].concat((ex.expirations && ex.expirations.date) || []).filter(d => d >= today && d <= lim);
  const rows = [];
  for (const e of exps) {
    const c = await getJSON(`${base}/markets/options/chains?symbol=GLD&expiration=${e}&greeks=true`, h);
    for (const o of [].concat((c.options && c.options.option) || [])) {
      const g = o.greeks || {};
      rows.push({ exp: o.expiration_date || e, cp: o.option_type === 'call' ? 'C' : 'P', k: +o.strike, oi: +o.open_interest || 0, g: +g.gamma || 0, iv: +(g.mid_iv || g.smv_vol) || 0 });
    }
  }
  if (!rows.length) throw new Error('empty chain');
  return { S, rows, src: 'Tradier GLD option chain' };
}

async function options() {
  const today = new Date().toISOString().slice(0, 10);
  let ch, why = [];
  for (const f of [cboeChain, tradierChain]) { try { ch = await f(today); break; } catch (e) { why.push(`${f === cboeChain ? 'CBOE' : 'Tradier'}: ${e.message || e}`); } }
  if (!ch) throw new Error(why.join('; '));
  const { S, rows } = ch, list = rows;
  const sp = await getJSON('https://api.gold-api.com/price/XAU');
  const xau = +sp.price;
  if (!(xau > 0)) throw new Error('no XAU spot');
  // GLD only trades 9:30-16:00 New York, so measure the GLD-to-gold ratio then and reuse it at other hours
  const et = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', weekday: 'short', hourCycle: 'h23' }).formatToParts(new Date());
  const pt = n => (et.find(x => x.type === n) || {}).value, mins = +pt('hour') * 60 + +pt('minute');
  const open = !['Sat', 'Sun'].includes(pt('weekday')) && mins >= 575 && mins <= 955;
  const ratio = open || !(prev.options && prev.options.ratio) ? xau / S : prev.options.ratio;
  const exps = [...new Set(rows.map(r => r.exp))].sort();
  if (!exps.length) throw new Error('no live expiries');
  const lim = new Date(Date.parse(today) + 31 * 864e5).toISOString().slice(0, 10);
  const near = rows.filter(r => r.exp <= lim);
  // per strike, expiries in the next ~month
  const by = new Map();
  for (const r of near) {
    const s = by.get(r.k) || { k: r.k, coi: 0, poi: 0, gex: 0 };
    if (r.cp === 'C') s.coi += r.oi; else s.poi += r.oi;
    // dealer gamma exposure in $ per 1% move, usual convention: dealers long calls, short puts
    s.gex += (r.cp === 'C' ? 1 : -1) * r.g * r.oi * 100 * S * S * 0.01;
    by.set(r.k, s);
  }
  const ks = [...by.values()].sort((a, b) => a.k - b.k).filter(s => Math.abs(s.k - S) <= S * 0.12);
  if (!ks.length) throw new Error('no strikes near price');
  const callWall = ks.reduce((a, b) => b.coi > a.coi ? b : a), putWall = ks.reduce((a, b) => b.poi > a.poi ? b : a);
  // max pain for the nearest expiry: strike where option holders lose the most
  const e0 = exps[0], ch0 = rows.filter(r => r.exp === e0), strikes = [...new Set(ch0.map(r => r.k))].sort((a, b) => a - b);
  let mp = null, best = Infinity;
  for (const x of strikes) {
    let pay = 0;
    for (const r of ch0) pay += r.oi * (r.cp === 'C' ? Math.max(x - r.k, 0) : Math.max(r.k - x, 0));
    if (pay < best) { best = pay; mp = x; }
  }
  // gamma flip: the price where dealers' total gamma changes sign, re-pricing every contract's gamma
  // (Black-Scholes, its own implied volatility) at hypothetical GLD prices around the current one
  const now = Date.now(), pdf = z => Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
  const live = near.filter(r => r.oi > 0 && r.iv > 0);
  const gexAt = x => live.reduce((t, r) => {
    const T = Math.max((Date.parse(r.exp + 'T21:00:00Z') - now) / (365 * 864e5), 1 / 365);
    const d1 = (Math.log(x / r.k) + 0.5 * r.iv * r.iv * T) / (r.iv * Math.sqrt(T));
    return t + (r.cp === 'C' ? 1 : -1) * r.oi * 100 * pdf(d1) / (x * r.iv * Math.sqrt(T)) * x * x * 0.01;
  }, 0);
  let flip = null, fd = Infinity, pg = null;
  for (let x = S * 0.9; x <= S * 1.1; x += S * 0.0025) {
    const gx = gexAt(x);
    if (pg && Math.sign(pg[1]) !== Math.sign(gx) && gx !== 0) { const z = pg[0] + (x - pg[0]) * Math.abs(pg[1]) / (Math.abs(pg[1]) + Math.abs(gx)); if (Math.abs(z - S) < fd) { fd = Math.abs(z - S); flip = +z.toFixed(2); } }
    pg = [x, gx];
  }
  const totG = ks.reduce((t, s) => t + s.gex, 0);
  const X = k => k == null ? null : +(k * ratio).toFixed(2);
  const asof = new Date(Date.now() - 15 * 60e3).toISOString(); // CBOE delays quotes 15 minutes
  const lv = {
    asof, gld: S, xau, ratio: +ratio.toFixed(4), expiry: e0, window: `${exps[0]} to ${near.at(-1) ? near.map(r => r.exp).sort().at(-1) : e0}`,
    callWall: X(callWall.k), callWallGLD: callWall.k, callOI: callWall.coi,
    putWall: X(putWall.k), putWallGLD: putWall.k, putOI: putWall.poi,
    maxPain: X(mp), maxPainGLD: mp, flip: X(flip), flipGLD: flip, netGammaM: +(totG / 1e6).toFixed(1),
    totCallOI: ks.reduce((t, s) => t + s.coi, 0), totPutOI: ks.reduce((t, s) => t + s.poi, 0),
    strikes: ks.map(s => ({ k: s.k, x: X(s.k), coi: s.coi, poi: s.poi, gm: +(s.gex / 1e6).toFixed(2) })),
  };
  out.options = { src: ch.src + ', converted to XAU/USD by the GLD/XAU ratio', ...lv };
  // one snapshot per day, so a backtest becomes possible once enough days are logged
  const snap = { d: today, asof, callWall: lv.callWall, putWall: lv.putWall, maxPain: lv.maxPain, flip: lv.flip, netGammaM: lv.netGammaM, ratio: lv.ratio };
  out.optHist = out.optHist.filter(s => s.d !== today).concat(snap).slice(-400);
  return `options ${list.length} contracts, GLD ${S}, XAU ${xau}, call wall ${lv.callWall}, put wall ${lv.putWall}, max pain ${lv.maxPain}, flip ${lv.flip}`;
}

async function retail() {
  const email = process.env.MYFXBOOK_EMAIL, pw = process.env.MYFXBOOK_PASSWORD;
  if (!email || !pw) { out.retail = { status: 'not connected' }; return 'retail skipped (no Myfxbook secrets)'; }
  const lg = await getJSON('https://www.myfxbook.com/api/login.json?' + new URLSearchParams({ email, password: pw }));
  if (lg.error || !lg.session) throw new Error('login failed: ' + (lg.message || ''));
  const s = decodeURIComponent(lg.session);
  try {
    const co = await getJSON('https://www.myfxbook.com/api/get-community-outlook.json?' + new URLSearchParams({ session: s }));
    const x = (co.symbols || []).find(y => y.name === 'XAUUSD');
    if (!x) throw new Error('XAUUSD not in outlook');
    out.retail = { src: 'Myfxbook community outlook', asof: new Date().toISOString(), longPct: +x.longPercentage, shortPct: +x.shortPercentage, avgLong: +x.avgLongPrice, avgShort: +x.avgShortPrice, longVol: +x.longVolume, shortVol: +x.shortVolume };
    return `retail XAUUSD long ${x.longPercentage}%`;
  } finally {
    try { await fetch('https://www.myfxbook.com/api/logout.json?' + new URLSearchParams({ session: s }), { headers: UA }); } catch (_) {}
  }
}

(async () => {
  for (const [n, f] of [['cot', cot], ['options', options], ['retail', retail]]) {
    try { const m = await f(); out.status[n] = { ok: true, at: out.updated, msg: m }; console.log(m); }
    catch (e) { out.status[n] = { ok: false, at: out.updated, msg: String(e.message || e) }; console.log(n, 'failed:', e.message || e); }
  }
  fs.writeFileSync(OUT, JSON.stringify(out));
})();
