/* Institutional tab: the tools banks and funds use to trade gold, rebuilt from free data where possible.
   Order book, trades and icebergs come from the Binance XAUUSDT perpetual (see heatmap.js); everything else from the site's maps. */
(() => {
const { P, ptitle, money, $ } = window.LQUI;
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';'), pc = x => isFinite(x) ? Math.round(x * 100) + '%' : '—';
const DAY = 864e5;
// UTC ms of a wall-clock time in a time zone
function zoned(tz, y, m, d, h, mi) {
  const g = Date.UTC(y, m - 1, d, h, mi), f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const o = t => { const p = {}; for (const x of f.formatToParts(t)) p[x.type] = x.value; return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(t / 6e4) * 6e4; };
  let t = g - o(g); return g - o(t);
}
const fLoc = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const fNY = t => new Date(t).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
const dur = ms => { const m = Math.round(Math.abs(ms) / 6e4); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min'; };

// the windows where institutional orders bunch up, for the current trading day (6 PM to 5 PM New York)
function windows(now) {
  const p = LQ.ny(now); let d = Date.UTC(p.y, p.m - 1, p.d); if (p.h >= 18) d += DAY; while ([0, 6].includes(new Date(d).getUTCDay())) d += DAY;
  const ymd = x => { const q = new Date(x); return [q.getUTCFullYear(), q.getUTCMonth() + 1, q.getUTCDate()]; }, [y, m, dd] = ymd(d), [py, pm, pd] = ymd(d - DAY);
  return [
    ['Asia open', 'Tokyo, Singapore, Shanghai start', zoned('America/New_York', py, pm, pd, 18, 0), 60, 'Thin. Shanghai Gold Exchange flows from 9 PM New York.'],
    ['London open', 'Spot desks of London banks start', zoned('Europe/London', y, m, dd, 8, 0), 60, 'Liquidity jumps; Asian highs and lows often get run.'],
    ['LBMA gold price (AM fix)', '10:30 London auction', zoned('Europe/London', y, m, dd, 10, 30), 20, 'Benchmark auction: central banks, ETFs and miners fill here.'],
    ['COMEX open', '8:20 AM New York, gold futures pit hours', zoned('America/New_York', y, m, dd, 8, 20), 60, 'US data at 8:30 lands here. The busiest hour of the day.'],
    ['LBMA gold price (PM fix)', '3:00 PM London auction', zoned('Europe/London', y, m, dd, 15, 0), 20, 'The main daily benchmark. ETF creations and fund rebalances price off it.'],
    ['COMEX close (settlement)', '1:30 PM New York', zoned('America/New_York', y, m, dd, 13, 30), 30, 'Futures settle on this window; algos defend the settle price.'],
    ['New York close', '5:00 PM New York, daily roll', zoned('America/New_York', y, m, dd, 17, 0), 60, 'Spreads widen, liquidity is thinnest of the day.'],
  ].map(([name, sub, t, len, note]) => ({ name, sub, t, len, note }));
}

/* ---------- whale tape and icebergs, from the order book recorder ---------- */
function tape(now) {
  const H = window.HM; if (!H || !H.trades.length) return null; const tr = H.trades.filter(t => t.t > now - 15 * 6e4); if (tr.length < 20) return null;
  const qs = tr.map(t => t.q).sort((a, b) => a - b), med = qs[qs.length >> 1], p99 = qs[Math.floor(qs.length * .99)], th = p99;
  const big = tr.filter(t => t.q >= th), buy = big.filter(t => t.s > 0).reduce((s, t) => s + t.q, 0), sell = big.filter(t => t.s < 0).reduce((s, t) => s + t.q, 0);
  const all = tr.reduce((s, t) => s + t.q, 0), off = H.cols.length ? H.cols.at(-1).off : 0;
  return { th, big: big.slice(-14).reverse(), buy, sell, share: all ? (buy + sell) / all : NaN, off, n: tr.length };
}
// a price where far more traded than was ever shown resting there, and price held: a hidden (iceberg) order refilling
function icebergs(now) {
  const H = window.HM; if (!H || !H.cols.length) return []; const t0 = now - 5 * 6e4, last = H.cols.at(-1), mid = (last.bb + last.ba) / 2, step = H.step;
  const traded = new Map(); for (const t of H.trades) if (t.t > t0) { const k = Math.round(t.p / step), o = traded.get(k) || { q: 0, s: 0, n: 0 }; o.q += t.q; o.s += t.s * t.q; o.n++; traded.set(k, o); }
  const shown = new Map(); for (const c of H.cols) { if (c.t < t0) continue; for (const [k] of traded) { const i = k - c.lo; if (i >= 0 && i < c.v.length) shown.set(k, Math.max(shown.get(k) || 0, c.v[i])); } }
  const qs = [...traded.values()].map(o => o.q).sort((a, b) => a - b), med = qs[qs.length >> 1] || 0, out = [];
  for (const [k, o] of traded) { const sh = shown.get(k) || 0, p = k * step; if (o.n < 5 || o.q < med * 4 || o.q < sh * 3 || Math.abs(p - mid) > 3) continue;
    out.push({ p: p + last.off, q: o.q, shown: sh, ratio: sh > 0 ? o.q / sh : Infinity, side: o.s < 0 ? 'Hidden buyer' : 'Hidden seller', held: o.s < 0 ? mid >= p - step : mid <= p + step }); }
  return out.sort((a, b) => b.q - a.q).slice(0, 6);
}

/* ---------- page ---------- */
P.institutional = {
  mount(m) {
    window.HM && HM.start && HM.start();
    m.innerHTML = ptitle('Institutional toolkit', 'What banks, funds and big desks watch to trade gold, rebuilt from free data: benchmark windows, big prints, hidden orders, anchored VWAPs, stop clusters and positioning.') +
      '<div class="kpis" id="ik"></div>' +
      '<div class="grid2"><div class="card"><div class="hd"><h3>Institutional clock</h3><span class="sub">today\'s windows where big orders bunch up</span></div><div class="bd flush" id="iclock"></div></div>' +
      '<div class="card"><div class="hd"><h3>Anchored VWAPs</h3><span class="sub">average price paid since key moments</span></div><div class="bd flush" id="iav"></div><div class="bd note">Funds benchmark fills against VWAP. Price above an anchored VWAP means everyone who bought since that moment is in profit (support); below means they are trapped (resistance). Built from 1h candles and Binance perpetual volume.</div></div></div>' +
      '<div class="grid2"><div class="card"><div class="hd"><h3>Whale tape</h3><span class="sub" id="iwsub">biggest trades, last 15 minutes</span></div><div class="bd flush" id="iw"></div></div>' +
      '<div class="card"><div class="hd"><h3>Icebergs and absorption</h3><span class="sub">hidden orders, last 5 minutes</span></div><div class="bd flush" id="iice"></div><div class="bd note">An iceberg shows only a small slice of a big order and refills as it fills. Flagged when 3x more traded at a price than was ever shown resting there, within $3 of price. <a href="#/heatmap">Order book heatmap →</a></div></div></div>' +
      '<div class="grid2"><div class="card"><div class="hd"><h3>Where the stops are</h3><span class="sub">liquidity institutions target</span></div><div class="bd flush" id="istop"></div></div>' +
      '<div class="card"><div class="hd"><h3>Who is positioned how</h3><span class="right"><a href="#/positioning">Positioning →</a></span></div><div class="bd flush" id="ipos"></div></div></div>' +
      '<div class="card"><div class="hd"><h3>What is real and what is a proxy</h3></div><div class="bd note">' +
      `<b>Real data:</b> LBMA and COMEX window times, CFTC COT positioning (weekly), ${LQ.flows() && LQ.flows().retail && LQ.flows().retail.longPct != null ? 'Myfxbook retail positioning, ' : ''}the XAU spot index.<br>` +
      '<b>Proxy:</b> order book, whale tape and icebergs come from the Binance XAUUSDT perpetual, not COMEX or the London OTC market, so sizes are a fraction of real institutional size. Volume for VWAPs is the same perpetual\'s volume. Stop clusters and liquidation levels are estimates from structure.<br>' +
      `<b>Not available free:</b> the COMEX GC depth of book (paid CME feed), bank client flow and dealer inventories, LBMA auction order imbalances, central bank orders, and live options gamma for gold${LQ.flows() && LQ.flows().options && LQ.flows().options.strikes ? '' : ' (GLD options are not connected right now)'}.</div></div>`;
    clearInterval(this.iv); this.iv = setInterval(() => { if (!document.getElementById('iw')) { clearInterval(this.iv); return; } this.fast(); }, 1000);
  },
  update() { this.slow(); this.fast(); },
  slow() {
    const R = window.LQUI.R ? window.LQUI.R() : null; if (!R) return; const c = R.c, a = R.a, now = Date.now(), st = LQ.stats(), hrs = st ? st.hours : null, avgV = hrs ? hrs.reduce((s, x) => s + x.vol, 0) / 24 : 0;
    // clock
    const W = windows(now), nx = W.find(w => w.t > now), live = W.find(w => now >= w.t && now < w.t + w.len * 6e4);
    $('iclock').innerHTML = `<table class="t"><thead><tr><th>Window</th><th>New York</th><th>Your time</th><th class="r">Typical volume</th><th>Status</th></tr></thead><tbody>${W.map(w => { const h = hrs ? hrs[LQ.ny(w.t).h] : null, rel = h && avgV ? h.vol / avgV : NaN, isL = w === live, done = now >= w.t + w.len * 6e4;
      return `<tr${isL ? ' style="background:var(--upbg)"' : ''}><td><b>${esc(w.name)}</b><div class="faint" style="font-size:12px">${esc(w.note)}</div></td><td class="num">${fNY(w.t)}</td><td class="num">${fLoc(w.t)}</td><td class="r num">${isFinite(rel) ? rel.toFixed(1) + 'x avg' : '—'}</td><td>${isL ? '<span class="st live">Live now</span>' : done ? '<span class="faint">Done</span>' : w === nx ? `<span class="st taken">In ${dur(w.t - now)}</span>` : `<span class="faint">In ${dur(w.t - now)}</span>`}</td></tr>`; }).join('')}</tbody></table>`;
    // anchored VWAPs
    const A = LQ.anchors(now);
    $('iav').innerHTML = A.length ? `<table class="t"><thead><tr><th>Anchored from</th><th class="r">VWAP</th><th class="r">Distance</th><th>Price is</th></tr></thead><tbody>${A.map(x => { const d = c - x.p; return `<tr><td><b>${esc(x.name)}</b><div class="faint" style="font-size:12px">${new Date(x.t).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · ${esc(x.why)}</div></td><td class="r num"><b>${money(x.p)}</b></td><td class="r num">${d >= 0 ? '+' : '−'}$${money(Math.abs(d))} <span class="faint">(${(Math.abs(d) / a).toFixed(2)} ATR)</span></td><td>${d >= 0 ? '<span class="up">Above (buyers in profit)</span>' : '<span class="dn">Below (buyers trapped)</span>'}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">Loading…</div>';
    // stops: nearest pools, equal highs/lows, liquidation clusters
    const L = R.levels.filter(l => (l.map === 'pools' || l.map === 'swings' || l.map === 'liq') && l.side && l.status !== 'swept' && l.status !== 'taken' && Math.abs(l.p - c) <= 3 * a);
    const up = L.filter(l => l.p > c).sort((x, y) => x.p - y.p).slice(0, 4), dn = L.filter(l => l.p < c).sort((x, y) => y.p - x.p).slice(0, 4);
    const row = l => `<tr><td>${esc(l.kind)}</td><td class="r num"><b>${money(l.p)}</b></td><td class="r num">${(Math.abs(l.p - c) / a).toFixed(2)} ATR</td></tr>`;
    $('istop').innerHTML = `<table class="t"><thead><tr><th>Buy stops above (shorts' stops, breakout buys)</th><th class="r">Price</th><th class="r">Away</th></tr></thead><tbody>${up.map(row).join('') || '<tr><td colspan="3" class="faint">none within 3 ATR</td></tr>'}</tbody></table><table class="t"><thead><tr><th>Sell stops below (longs' stops, breakdown sells)</th><th class="r">Price</th><th class="r">Away</th></tr></thead><tbody>${dn.map(row).join('') || '<tr><td colspan="3" class="faint">none within 3 ATR</td></tr>'}</tbody></table>`;
    // positioning
    const C = LQ.cot(), f = LQ.flows(), r = f && f.retail, cl = C && C.at(-1), vp = R.levels.find(l => l.short === 'W POC');
    const prow = (k, v, n) => `<tr><td>${k}</td><td class="r num"><b>${v}</b></td><td class="faint" style="font-size:12.5px">${n}</td></tr>`;
    $('ipos').innerHTML = `<table class="t"><tbody>${cl ? prow('COMEX managed money (funds), net', `${cl.net > 0 ? '+' : ''}${Math.round(cl.net).toLocaleString('en-US')}`, `${pc(cl.pct)} of its 3-year range${cl.ch != null ? ` · ${cl.ch > 0 ? '+' : ''}${Math.round(cl.ch).toLocaleString('en-US')} last week` : ''}. Above 80% = crowded long.`) : ''}${r && r.longPct != null ? prow('Retail traders long', pc(r.longPct / 100), 'Institutions often fade a crowded retail side.') : ''}${vp ? prow('Week POC (most traded price)', money(vp.p), 'Fair value for the week; price returns here often.') : ''}${(() => { const me = LQ.monthEnd(now); return prow('Month-end rebalancing', me.left === 0 ? 'Today' : me.left + ' trading days', me.left <= 1 ? `Month-end${me.quarter ? ' and quarter-end' : ''} fund rebalancing flows hit around the PM fix and the NY close.` : 'Funds rebalance on the last trading day of the month, usually around the London PM fix.'); })()}</tbody></table>`;
    this.kpis(W, nx, live, A, c);
  },
  kpis(W, nx, live, A, c) {
    const now = Date.now(), me = LQ.monthEnd(now), T = tape(now), wk = A.find(x => x.name === 'Week open');
    const k = (l, v, s, col) => `<div class="kpi"><div class="l">${l}</div><div class="v"${col ? ` style="color:${col}"` : ''}>${v}</div><div class="s">${s}</div></div>`;
    $('ik').innerHTML = k(live ? 'Window live now' : 'Next window', esc((live || nx || W[0]).name.replace(' (settlement)', '')), live ? 'big orders active' : nx ? `in ${dur(nx.t - now)} · ${fLoc(nx.t)} your time` : 'tomorrow') +
      k('Month-end', me.left === 0 ? 'Today' : me.left + ' days', me.quarter ? 'quarter-end rebalancing' : 'fund rebalancing day', me.left <= 1 ? 'var(--f-positioning)' : '') +
      k('Whale flow (15 min)', T && T.buy + T.sell > 0 ? `${T.buy >= T.sell ? 'Buyers' : 'Sellers'} ${Math.round(Math.max(T.buy, T.sell) / Math.max(T.buy + T.sell, 1e-9) * 100)}%` : '—', T ? `${T.buy.toFixed(0)} oz bought · ${T.sell.toFixed(0)} oz sold in big prints` : 'waiting for trades', T ? (T.buy >= T.sell ? 'var(--up)' : 'var(--dn)') : '') +
      k('Week VWAP', wk ? money(wk.p) : '—', wk ? `price ${c >= wk.p ? 'above, buyers in control' : 'below, sellers in control'}` : '', wk ? (c >= wk.p ? 'var(--up)' : 'var(--dn)') : '');
  },
  fast() {
    const now = Date.now(), T = tape(now);
    $('iwsub').textContent = T ? `prints of ${T.th.toFixed(1)} oz or more (top 1%), last 15 minutes` : 'biggest trades, last 15 minutes';
    $('iw').innerHTML = T ? (T.big.length ? `<table class="t"><thead><tr><th>Time</th><th>Side</th><th class="r">Size (oz)</th><th class="r">Price</th></tr></thead><tbody>${T.big.map(t => `<tr><td class="faint">${new Date(t.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td><td>${t.s > 0 ? '<span class="up">Buy (lifted offer)</span>' : '<span class="dn">Sell (hit bid)</span>'}</td><td class="r num"><b>${t.q.toFixed(1)}</b></td><td class="r num">${money(t.p - (window.LQUI.basis() || 0) + LQ.userOff())}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No big prints in the last 15 minutes.</div>') : `<div class="empty">${LQ.src() === 'xau' ? 'Collecting trades… the tape fills in after a minute.' : 'Needs the Binance XAUUSDT feed, which this browser cannot reach.'}</div>`;
    const I = icebergs(now), ab = (window.HM ? HM.events : []).filter(e => e.kind === 'absorbed' && e.t > now - 15 * 6e4).slice(0, 4), off = window.HM && HM.cols.length ? HM.cols.at(-1).off : 0;
    $('iice').innerHTML = I.length || ab.length ? `<table class="t"><thead><tr><th>Price</th><th>What</th><th class="r">Traded</th><th class="r">Max shown</th></tr></thead><tbody>${I.map(x => `<tr><td class="num"><b>${money(x.p)}</b></td><td>${x.side === 'Hidden buyer' ? '<span class="up">Hidden buyer (iceberg bid)</span>' : '<span class="dn">Hidden seller (iceberg offer)</span>'}${x.held ? '' : ' <span class="faint">· broke</span>'}</td><td class="r num">${x.q.toFixed(1)}</td><td class="r num">${x.shown.toFixed(1)}</td></tr>`).join('')}${ab.map(e => `<tr><td class="num">${money(e.p + off)}</td><td>${e.side > 0 ? 'Sell' : 'Buy'} wall absorbed <span class="faint">${new Date(e.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></td><td class="r num">${e.traded.toFixed(1)}</td><td class="r num">${e.size.toFixed(1)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No hidden orders spotted in the last 5 minutes.</div>';
    if (Math.floor(now / 1000) % 10 === 0) this.slow();
  },
};
})();
