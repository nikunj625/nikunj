#!/usr/bin/env node
'use strict';
/*
 * buildtests.js — generates the SwiftEdge page `condortests.html`.
 *
 *   node buildtests.js > /path/to/swiftedge/quantdata/flow/ui/condortests.html
 *
 * The page answers four questions in order, and is regenerated rather than
 * hand-edited so it can never drift from the code it describes:
 *
 *   1. How is a trade actually taken?   One real session, opened up: the
 *      reading, the gate, the four legs, the payoff, and the minute-by-minute
 *      value of the position with its stop drawn on.
 *   2. What has it done live?           The forward paper record.
 *   3. What did the year look like?     Equity curve and session distribution
 *      for each of the six books.
 *   4. Does any of it still reproduce?  verify.js, all claims, every field.
 *
 * Data is INLINED, not fetched: *.json under flow/ui is gitignored in the
 * SwiftEdge repo, so a fetching page would ship broken. Regenerate after any
 * run that changes the record.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const HERE = __dirname;
const sh = (c, a) => execFileSync(c, a, { cwd: HERE, maxBuffer: 1 << 28, encoding: 'utf8' });
const J = s => JSON.parse(s);

/* verify.js exits non-zero when a claim fails, and execFileSync throws on that.
 * A failing run is exactly the run most worth putting on the page, so take the
 * stdout either way and let the page render the reds. */
const shAllowFail = (c, a) => {
  try { return sh(c, a); }
  catch (e) { if (e.stdout) return e.stdout; throw e; }
};

const verify   = J(shAllowFail('node', ['verify.js', '--json']).trim());
const anatomy  = J(sh('node', ['anatomy.js', '--all']));
const journal  = J(fs.readFileSync(HERE + '/data/forward/journal.json', 'utf8'));
const curves   = {};
for (const m of ['nifty', 'sensex']) for (const t of ['safe', 'mild', 'aggressive']) {
  const r = J(sh('node', ['managed.js', '--market=' + m, '--tier=' + t, '--json']));
  curves[m + ':' + t] = { summary: r.summary, skipped: r.skipped,
                          trades: r.trades.map(x => [x.date, x.pnl, x.outcome]) };
}
const DATA = { built: new Date().toISOString(), verify, anatomy, journal, curves };

const HTML = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Condor tests — how a trade is taken, and whether the numbers still hold</title>
<style>
body{margin:0;background:#0b0f17;color:#e5e7eb;font:14px/1.45 system-ui,Segoe UI,sans-serif}
.top{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:8px 14px;border-bottom:1px solid #1f2937;background:#0f172a}
.top h1{font-size:16px;margin:0 8px 0 0}.top a{color:#93c5fd;text-decoration:none;font-size:13px;margin-right:10px}
main{padding:12px 14px;max-width:1180px}.s{color:#9ca3af;font-size:12px}
h2{font-size:15px;margin:26px 0 8px;font-weight:650;border-top:1px solid #1f2937;padding-top:16px}
h2:first-of-type{border-top:0;padding-top:0}
h2 .sub{font-weight:400;color:#6b7280;font-size:12px;margin-left:6px}
h3{font-size:13px;margin:14px 0 6px;color:#cbd5e1;font-weight:650}
p{margin:8px 0}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(176px,1fr));gap:10px}
.card{background:#111827;border:1px solid #1f2937;border-radius:10px;padding:10px 12px}
.card .nm{font-weight:700;letter-spacing:.04em;font-size:11px;color:#cbd5e1}
.card .rule{color:#6b7280;font-size:11px;margin:2px 0 7px}
.card .big{font:700 24px/1.1 system-ui;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.card .u{color:#9ca3af;font-size:11px;margin-top:2px}
.t{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}
.t td,.t th{padding:5px 8px;border-bottom:1px solid #1f2937;text-align:right;white-space:nowrap}
.t td:first-child,.t th:first-child{text-align:left}
.t thead th{color:#9ca3af;font-weight:600;font-size:12px}
.wrap{background:#111827;border:1px solid #1f2937;border-radius:10px;overflow-x:auto}
.g{color:#4ade80}.r{color:#f87171}.m{color:#6b7280}.y{color:#fbbf24}.b{color:#60a5fa}
.tag{display:inline-block;padding:1px 7px;border-radius:99px;font-size:11px;font-weight:600}
.tag.ok{background:#14532d;color:#86efac}.tag.no{background:#3b1d1d;color:#fca5a5}
.tag.sell{background:#3b1d1d;color:#fca5a5}.tag.buy{background:#14532d;color:#86efac}
.tag.rep{background:#1f2937;color:#9ca3af}
.warn{border-left:3px solid #d18a00;padding:7px 0 7px 11px;margin:14px 0;color:#cbd5e1;font-size:13px;background:#12161f}
.chartbox{background:#111827;border:1px solid #1f2937;border-radius:10px;padding:8px 10px 4px;margin-top:8px}
.btns{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:0 0 8px}
.btn{background:#0f172a;border:1px solid #334155;color:#cbd5e1;border-radius:6px;padding:3px 10px;font-size:12px;cursor:pointer}
.btn:hover{border-color:#64748b}.btn.on{background:#1e293b;border-color:#60a5fa;color:#e5e7eb}
.lg{font-size:11px;color:#9ca3af;margin-left:auto}.lg i{display:inline-block;width:9px;height:9px;border-radius:2px;margin:0 3px 0 10px}
svg text{font:11px system-ui;fill:#94a3b8}
.mk{display:grid;grid-template-columns:repeat(auto-fit,minmax(132px,1fr));gap:9px;margin:8px 0}
.mk .b2{background:#0f172a;border:1px solid #1f2937;border-radius:8px;padding:6px 9px}
.mk .b2 .k{color:#9ca3af;font-size:11px}.mk .b2 .v{font:600 15px/1.25 system-ui;font-variant-numeric:tabular-nums}
.two{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media(max-width:900px){.two{grid-template-columns:1fr}}
.steps{counter-reset:st;padding:0;list-style:none;margin:10px 0}
.steps li{counter-increment:st;position:relative;padding:7px 0 7px 32px;border-bottom:1px solid #1f2937;color:#cbd5e1}
.steps li:last-child{border-bottom:0}
.steps li:before{content:counter(st);position:absolute;left:0;top:7px;width:21px;height:21px;border-radius:50%;
  background:#1e293b;color:#93c5fd;font:600 11px/21px system-ui;text-align:center}
.claim{border-bottom:1px solid #1f2937}
.claim summary{cursor:pointer;padding:6px 8px;font-size:13px;display:flex;gap:10px;align-items:center}
.claim summary::-webkit-details-marker{display:none}
.claim summary:hover{background:#0f172a}
.claim .nmx{flex:1;font-variant-numeric:tabular-nums}
details.box{margin-top:14px;background:#111827;border:1px solid #1f2937;border-radius:10px;padding:8px 12px}
details.box>summary{cursor:pointer;font-weight:600}
li.pl{margin:5px 0;color:#cbd5e1}
code{background:#0f172a;border:1px solid #1f2937;border-radius:4px;padding:1px 5px;font:12px ui-monospace,monospace;color:#cbd5e1}
</style><script>document.write('<scr'+'ipt src="/static/se_nav.js?v='+Math.floor(Date.now()/6e5)+'"></scr'+'ipt>')</script></head><body>
<div class=top><h1>🧪 Condor tests — how a trade is taken, and whether the numbers still hold</h1>
<a href="/pulse/ui/condordesk.html">🦅 Condor desk</a><a href="/pulse/ui/condorcheck.html">🔍 Cross-check</a><a href="/pulse/ui/desks.html">📊 All desks</a>
<span class=s>Paper practice · nothing here places orders</span></div>
<main>
<p class=s id=built></p>

<h2>1 · How a trade is actually taken <span class=sub>one real session, opened up</span></h2>
<p>Pick a session. Everything below is what the desk read, what it decided, and what happened — not a
 description of the rule, the rule executing on that day's prices.</p>
<div class=btns id=trpick></div>
<div id=anat></div>

<h2>2 · The live record <span class=sub>forward paper, nothing optimised on it</span></h2>
<p class=s id=fwdhdr></p>
<div class=mk id=fwdmk></div>
<div class=wrap><table class=t id=fwdtab></table></div>

<h2>3 · The replay year <span class=sub>Dec 2025 – Dec 2026, one lot, charges in</span></h2>
<div class=btns id=bkpick></div>
<div class=two>
  <div class=chartbox><div class=s style="margin-bottom:4px">Cumulative net, per lot</div>
    <svg id=eq viewBox="0 0 560 280" preserveAspectRatio="none" style="width:100%;height:280px;display:block"></svg></div>
  <div class=chartbox><div class=s style="margin-bottom:4px">Every session, newest right</div>
    <svg id=dist viewBox="0 0 560 280" preserveAspectRatio="none" style="width:100%;height:280px;display:block"></svg></div>
</div>
<div class=wrap style="margin-top:10px"><table class=t id=bktab></table></div>

<h2>4 · The tests <span class=sub id=vsub></span></h2>
<p>Every published figure is the output of a command, and the data and the code underneath those commands
 both move. <code>verify.js</code> pins them together and fails if one shifts. Click a row for the fields.</p>
<div class=wrap id=claims></div>

<div class=warn><b>What these tests do and do not prove.</b> They prove <i>reproducibility</i>: the same code on
 the same data gives the same answer, every figure, to the rupee. That is worth having — it is how you know a
 number was not typed in by hand or quietly broken by a refactor — but it is <b>not</b> evidence that the rule
 makes money in future. A reproducible backtest of a bad rule reproduces just as perfectly.
 <br><br>The win rates on this page are real and they are high. They are also mostly the arithmetic of selling
 premium: a condor wins the large majority of the time by construction and pays for it in the tail. The honest
 reading is further down, in the controls and the permutation test on the
 <a href="/pulse/ui/condorcheck.html" style="color:#93c5fd">cross-check page</a>: <b>no gate in either market has
 beaten chance on this year's data.</b> The live record is <span id=livecount></span> — far too few to argue with.</div>

<details class=box><summary>ⓘ What is real here and what is modelled</summary><ul>
<li class=pl><b>Real</b>: the strikes and the chain they were read from, the underlying's 1-minute path, the
 expiry settlement level, the lot sizes, and the charges (₹20 brokerage + 0.035% exchange + GST per leg per side,
 STT 0.15% on sells, stamp on buys).</li>
<li class=pl><b>Modelled</b>: the <i>value of the structure between entry and exit</i>. Each leg keeps the implied
 volatility backed out of its own 09:15 price while the underlying walks its true path and time decays. Nothing
 from later in the day is used. Freezing entry IV means the model does not credit the intraday volatility crush
 that usually happens on expiry day, so it understates how fast a short position gains — the conservative
 direction. Median absolute error at 15:30 runs about 10–15% of the credit, which is why every stop and target
 must clear its trigger by an explicit buffer in index points before the fill is believed.</li>
<li class=pl><b>Exact</b>: the payoff curve. At expiry an option is worth its intrinsic value and nothing else,
 so that picture is arithmetic, not a model.</li>
<li class=pl><b>SENSEX is weaker than NIFTY here.</b> BSE publishes no intraday option prices at any price, so
 the SENSEX books are entered at each leg's bhavcopy open and settled at expiry intrinsic. The minute path you
 see for a SENSEX trade is driven by the index's own 1-minute bars, not by traded option prices.</li>
</ul></details>

<script>
const D = ~~DATA~~;
const L = n => (n < 0 ? '-₹' : '₹') + Math.abs(Math.round(n)).toLocaleString('en-IN');
const el = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const SV = 'http://www.w3.org/2000/svg';
function mk(p, n, a, txt) { const e = document.createElementNS(SV, n);
  for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; p.appendChild(e); return e; }
function clear(e) { while (e.firstChild) e.removeChild(e.firstChild); }

el('built').textContent = 'Generated ' + D.built.slice(0, 16).replace('T', ' ') + ' UTC from the live tree. '
  + 'Regenerate with: node buildtests.js';

/* ---------- 1. trade anatomy --------------------------------------------- */
const AN = D.anatomy.filter(a => !a.error);
let cur = 0;
const pickBox = el('trpick');
AN.forEach((a, i) => {
  const b = document.createElement('button');
  b.className = 'btn' + (i === 0 ? ' on' : '');
  b.textContent = a.date + ' · ' + a.market.toUpperCase() + ' · ' + a.tier.toUpperCase();
  b.onclick = () => { cur = i; [...pickBox.children].forEach((c, j) => c.classList.toggle('on', j === i)); drawAnat(); };
  pickBox.appendChild(b);
});

function drawAnat() {
  const a = AN[cur], box = el('anat');
  const gross = Math.round((a.credit - a.exitVal) * a.lot);
  const je = D.journal.entries.find(e => e.date === a.date && e.tier === a.tier && e.market === a.market) || {};
  const netTxt = je.traded ? '<span class="' + (je.pnl >= 0 ? 'g' : 'r') + '">' + L(je.pnl) + '</span>'
                           : '<span class="m">sat out</span>';
  const chgTxt = je.traded ? L(je.charges) : '\u2014';
  const gateRows = a.gate.map(g =>
    '<tr><td>' + esc(g.name) + '</td><td>' + g.read + ' ' + esc(g.unit) + '</td><td>'
    + (g.pass ? '<span class="tag ok">PASS</span>' : '<span class="tag no">BLOCKED</span>') + '</td></tr>').join('');
  const legRows = a.legs.map(l =>
    '<tr><td><span class="tag ' + l.side.toLowerCase() + '">' + l.side + '</span> ' + l.type + ' ' + l.strike
    + '</td><td>' + l.price.toFixed(2) + '</td><td>' + l.iv.toFixed(1) + '%</td><td>'
    + l.atExpiry.toFixed(2) + '</td></tr>').join('');

  const rvTxt = a.read.rv10 == null ? 'the' : a.read.rv10 + '%';
  const gateTxt = a.traded
    ? 'It passed, so the book trades.'
    : 'It did <b>not</b> pass, so the book sits out and the session is recorded as a refusal.';
  const leanTxt = a.read.leaned === 'none'
    ? 'The index had not moved far enough by entry to lean either side.'
    : 'The index had moved ' + a.read.orRet + '% by entry, so the <b>' + a.read.leaned
      + '</b> side \u2014 the one being tested \u2014 was pushed 0.10 delta further out. The other side did not move.';
  const stopTxt = a.stopAt == null
    ? 'No stop on this book.'
    : 'A stop sits at <b>' + a.rule.stop + '\u00d7 the credit = ' + a.stopAt.toFixed(2)
      + ' points</b>, and must be cleared by ' + a.rule.buffer + ' index points before the fill is believed.';
  const tgtTxt = a.targetAt == null
    ? 'There is no profit target: it is held to the close.'
    : 'A profit target sits at ' + a.targetAt.toFixed(2) + ' points, ' + Math.round(a.rule.target * 100)
      + '% of the credit.';
  const settleTxt = (a.settle > a.shortPut && a.settle < a.shortCall)
    ? 'inside the short strikes, so both shorts expired worthless and the whole credit was kept.'
    : 'outside the short strikes, so the tested leg had intrinsic value to pay.';
  box.innerHTML =
   '<div class=mk>'
   + b2('Entry', a.rule.entryMinute) + b2('Credit taken', a.credit.toFixed(2) + ' pts')
   + b2('Max loss if wrong', L(a.maxLoss)) + b2('Breakevens', a.breakevens[0] + ' – ' + a.breakevens[1])
   + b2('Index settled', a.settle.toFixed(0))
   + b2('Outcome', a.outcome + ' ' + a.exitAt) + b2('Gross', L(gross))
   + b2('Charges', chgTxt) + b2('Net booked', netTxt)
   + '</div>'
   + '<div class=two>'
   +   '<div><h3>What it read at ' + a.rule.entryMinute + '</h3><div class=wrap><table class=t>'
   +     '<tbody>'
   +     row('Implied vol on the chain', a.read.entryIV + '%')
   +     row('10-day realised vol', (a.read.rv10 == null ? '—' : a.read.rv10 + '%'))
   +     row('<b>Variance risk premium</b>', '<b>' + a.read.vrp + ' vol pts</b>')
   +     row('5-day momentum', a.read.mom5 + '%')
   +     row('Move since 09:15', a.read.orRet + '%')
   +     row('Side leaned away from', a.read.leaned === 'none' ? 'neither' : a.read.leaned)
   +     '</tbody></table></div>'
   +     '<h3>The gate</h3><div class=wrap><table class=t><thead><tr><th>condition</th><th>read</th><th></th></tr></thead>'
   +     '<tbody>' + (gateRows || '<tr><td colspan=3 class=m>no gate on this book</td></tr>') + '</tbody></table></div>'
   +     (a.traded ? '' : '<div class=warn style="border-left-color:#dc2626"><b>This book sat out.</b> '
   +        'The legs and the chart below are the trade it <i>would</i> have taken, shown so the refusal can be '
   +        'scored rather than taken on trust. Refusing to trade is part of the rule.</div>')
   +   '</div>'
   +   '<div><h3>The four legs, as a broker would list them</h3><div class=wrap><table class=t>'
   +     '<thead><tr><th>leg</th><th>fill</th><th>IV</th><th>at expiry</th></tr></thead><tbody>' + legRows
   +     '<tr><td><b>Net credit per unit</b></td><td><b>' + a.credit.toFixed(2) + '</b></td><td></td><td><b>'
   +     a.exitVal.toFixed(2) + '</b></td></tr></tbody></table></div>'
   +     '<h3>The money</h3><div class=wrap><table class=t><tbody>'
   +     row('Credit − exit value, × ' + a.lot + ' lot', L(gross))
   +     row('Charges (brokerage, exchange, STT, stamp, GST)', '<span class=r>-' + chgTxt + '</span>')
   +     row('<b>Net booked</b>', '<b>' + netTxt + '</b>')
   +     row('Width − credit, × lot (worst case)', '<span class=r>' + L(-a.maxLoss) + '</span>')
   +     row('Short strikes', a.shortPut + ' / ' + a.shortCall)
   +     row('Wings', a.legs.filter(l => l.side === 'BUY').map(l => l.strike).sort().join(' / '))
   +     '</tbody></table></div></div>'
   + '</div>'
   + '<div class=two style="margin-top:10px">'
   +   '<div class=chartbox><div class=s style="margin-bottom:4px">Position value through the session '
   +     '<span class=lg><i style="background:#38bdf8"></i>position<i style="background:#64748b"></i>index'
   +     '<i style="background:#f87171"></i>stop</span></div>'
   +     '<svg id=pathsvg viewBox="0 0 560 300" preserveAspectRatio="none" style="width:100%;height:300px;display:block"></svg></div>'
   +   '<div class=chartbox><div class=s style="margin-bottom:4px">P&amp;L at expiry against where the index lands</div>'
   +     '<svg id=posvg viewBox="0 0 560 300" preserveAspectRatio="none" style="width:100%;height:300px;display:block"></svg></div>'
   + '</div>'
   + '<ol class=steps>'
   +   '<li>At <b>09:15</b> the expiring chain is read and an implied vol is backed out of every strike. That gives '
   +     a.read.entryIV + '% against ' + rvTxt + ' realised — a variance risk premium of <b>' + a.read.vrp
   +     ' vol points</b>. Nothing after 09:15 is used to pick a strike.</li>'
   +   '<li>The gate is applied. ' + gateTxt + '</li>'
   +   '<li>Strikes are chosen by delta, not by distance: sell the ' + a.rule.shortDelta
   +     '-delta call and put, buy the ' + a.rule.wingDelta + '-delta wings. ' + leanTxt + '</li>'
   +   '<li>Filled at <b>' + a.rule.entryMinute + '</b> for <b>' + a.credit.toFixed(2) + ' points</b> of credit. '
   +     'That is the most the trade can make. The most it can lose is the width minus the credit: <b>'
   +     L(a.maxLoss) + '</b>.</li>'
   +   '<li>' + stopTxt + ' ' + tgtTxt + '</li>'
   +   '<li>Outcome: <b>' + a.outcome + '</b> at ' + a.exitAt + '. The index settled at <b>'
   +     a.settle.toFixed(0) + '</b>, ' + settleTxt + ' Gross <b>' + L(gross) + '</b> before charges.</li>'
   + '</ol>';
  drawPath(a); drawPayoff(a);
}
const b2 = (k, v) => '<div class=b2><div class=k>' + esc(k) + '</div><div class=v>' + v + '</div></div>';
const row = (k, v) => '<tr><td>' + k + '</td><td>' + v + '</td></tr>';

function axes(svg, W, H, P) {
  mk(svg, 'line', { x1:P.l, y1:H-P.b, x2:W-P.r, y2:H-P.b, stroke:'#334155', 'stroke-width':1 });
  mk(svg, 'line', { x1:P.l, y1:P.t, x2:P.l, y2:H-P.b, stroke:'#334155', 'stroke-width':1 });
}

function drawPath(a) {
  const svg = el('pathsvg'); clear(svg);
  const W = 560, H = 300, P = { l:46, r:40, t:12, b:22 };
  const end = a.sessionEnd, pts = a.path.slice(0, end + 1);
  const vals = pts.map(p => p[1]).concat(a.stopAt == null ? [] : [a.stopAt]);
  const vmax = Math.max(...vals) * 1.08, vmin = 0;
  const us = pts.map(p => p[2]), umin = Math.min(...us), umax = Math.max(...us);
  const X = i => P.l + (W - P.l - P.r) * i / (pts.length - 1);
  const Y = v => H - P.b - (H - P.t - P.b) * (v - vmin) / (vmax - vmin || 1);
  const YU = u => H - P.b - (H - P.t - P.b) * (u - umin) / ((umax - umin) || 1);
  axes(svg, W, H, P);
  for (let g = 0; g <= 4; g++) { const v = vmin + (vmax - vmin) * g / 4;
    mk(svg, 'line', { x1:P.l, y1:Y(v), x2:W-P.r, y2:Y(v), stroke:'#1f2937', 'stroke-width':1 });
    mk(svg, 'text', { x:P.l-5, y:Y(v)+3, 'text-anchor':'end' }, v.toFixed(0)); }
  mk(svg, 'polyline', { points: pts.map((p,i) => X(i)+','+YU(p[2])).join(' '),
                        fill:'none', stroke:'#64748b', 'stroke-width':1, 'stroke-dasharray':'3 3' });
  if (a.stopAt != null && a.stopAt <= vmax) {
    mk(svg, 'line', { x1:P.l, y1:Y(a.stopAt), x2:W-P.r, y2:Y(a.stopAt), stroke:'#f87171', 'stroke-width':1, 'stroke-dasharray':'5 4' });
    mk(svg, 'text', { x:W-P.r+3, y:Y(a.stopAt)+3, fill:'#f87171' }, 'stop'); }
  if (a.targetAt != null) {
    mk(svg, 'line', { x1:P.l, y1:Y(a.targetAt), x2:W-P.r, y2:Y(a.targetAt), stroke:'#4ade80', 'stroke-width':1, 'stroke-dasharray':'5 4' });
    mk(svg, 'text', { x:W-P.r+3, y:Y(a.targetAt)+3, fill:'#4ade80' }, 'target'); }
  mk(svg, 'polyline', { points: pts.map((p,i) => X(i)+','+Y(p[1])).join(' '),
                        fill:'none', stroke:'#38bdf8', 'stroke-width':1.6 });
  const ei = Math.min(a.entryIdx, pts.length-1), xi = Math.min(a.exitIdx, pts.length-1);
  mk(svg, 'line', { x1:X(ei), y1:P.t, x2:X(ei), y2:H-P.b, stroke:'#e5e7eb', 'stroke-width':1 });
  mk(svg, 'circle', { cx:X(ei), cy:Y(pts[ei][1]), r:3.5, fill:'#e5e7eb' });
  mk(svg, 'text', { x:X(ei)+4, y:P.t+22, fill:'#e5e7eb' }, 'sell ' + a.credit.toFixed(1));
  /* The marker goes at the value the trade was actually CLOSED at, which for an
   * expiry is the settlement intrinsic, not the model's last point. On SENSEX
   * the two differ by a lot — the model has no option prices to converge to —
   * so the gap is drawn rather than hidden. */
  const lastV = pts[xi][1], exitY = Y(Math.min(a.exitVal, vmax));
  if (Math.abs(lastV - a.exitVal) > vmax * 0.04)
    mk(svg, 'line', { x1:X(xi), y1:Y(lastV), x2:X(xi), y2:exitY,
                      stroke:'#4ade80', 'stroke-width':1, 'stroke-dasharray':'2 3' });
  mk(svg, 'circle', { cx:X(xi), cy:exitY, r:3.5, fill:'#4ade80' });
  mk(svg, 'text', { x:Math.min(X(xi)+5, W-P.r-70), y:exitY - 7, fill:'#4ade80' },
     (a.outcome === 'expired' ? 'settled ' : 'bought back ') + a.exitVal.toFixed(1));
  [0, Math.floor(pts.length/2), pts.length-1].forEach(i =>
    mk(svg, 'text', { x:X(i), y:H-7, 'text-anchor': i === 0 ? 'start' : i === pts.length-1 ? 'end' : 'middle' }, pts[i][0]));
  mk(svg, 'text', { x:P.l+2, y:P.t+10, fill:'#64748b' }, 'points per unit');
}

function drawPayoff(a) {
  const svg = el('posvg'); clear(svg);
  const W = 560, H = 300, P = { l:56, r:14, t:12, b:22 };
  const xs = a.payoff.map(p => p[0]), ys = a.payoff.map(p => p[1]);
  const xmin = Math.min(...xs), xmax = Math.max(...xs);
  const ymin = Math.min(...ys) * 1.1, ymax = Math.max(...ys) * 1.35;
  const X = v => P.l + (W - P.l - P.r) * (v - xmin) / (xmax - xmin);
  const Y = v => H - P.b - (H - P.t - P.b) * (v - ymin) / (ymax - ymin);
  axes(svg, W, H, P);
  for (let g = 0; g <= 4; g++) { const v = ymin + (ymax - ymin) * g / 4;
    mk(svg, 'line', { x1:P.l, y1:Y(v), x2:W-P.r, y2:Y(v), stroke:'#1f2937', 'stroke-width':1 });
    mk(svg, 'text', { x:P.l-5, y:Y(v)+3, 'text-anchor':'end' }, (v/1000).toFixed(1) + 'k'); }
  mk(svg, 'line', { x1:P.l, y1:Y(0), x2:W-P.r, y2:Y(0), stroke:'#475569', 'stroke-width':1 });
  const base = Y(Math.max(ymin, Math.min(0, ymax)));
  mk(svg, 'polygon', { points: a.payoff.filter(p => p[1] > 0).map(p => X(p[0])+','+Y(p[1])).join(' ')
                        + ' ' + X(a.breakevens[1])+','+base + ' ' + X(a.breakevens[0])+','+base,
                       fill:'#14532d', opacity:.5 });
  mk(svg, 'polyline', { points: a.payoff.map(p => X(p[0])+','+Y(p[1])).join(' '),
                        fill:'none', stroke:'#4ade80', 'stroke-width':1.8 });
  [[a.shortPut,'#fca5a5','short'],[a.shortCall,'#fca5a5','short']].forEach(([k,c,t]) => {
    mk(svg, 'line', { x1:X(k), y1:P.t, x2:X(k), y2:H-P.b, stroke:c, 'stroke-width':1, 'stroke-dasharray':'4 4' });
    mk(svg, 'text', { x:X(k), y:P.t+10, 'text-anchor':'middle', fill:c }, t + ' ' + k); });
  mk(svg, 'line', { x1:X(a.settle), y1:P.t, x2:X(a.settle), y2:H-P.b, stroke:'#e5e7eb', 'stroke-width':1.4 });
  mk(svg, 'text', { x:X(a.settle), y:H-P.b-6, 'text-anchor':'middle', fill:'#e5e7eb' }, 'settled ' + a.settle.toFixed(0));
  [xmin, (xmin+xmax)/2, xmax].forEach((v,i) =>
    mk(svg, 'text', { x:X(v), y:H-7, 'text-anchor': i===0?'start':i===2?'end':'middle' }, v.toFixed(0)));
}

/* ---------- 2. forward record -------------------------------------------- */
(function () {
  const e = D.journal.entries, traded = e.filter(x => x.traded);
  const net = traded.reduce((s, x) => s + x.pnl, 0);
  const won = traded.filter(x => x.pnl > 0).length;
  el('fwdhdr').textContent = 'Started ' + D.journal.started + '. ' + e.length + ' book-sessions recorded, '
    + traded.length + ' traded, ' + (e.length - traded.length) + ' sat out on a gate.';
  el('livecount').textContent = traded.length + ' trade' + (traded.length === 1 ? '' : 's') + ' old';
  el('fwdmk').innerHTML = b2('Trades', traded.length) + b2('Won', won + ' of ' + traded.length)
    + b2('Win rate', traded.length ? Math.round(100*won/traded.length) + '%' : '—')
    + b2('Net, one lot each', '<span class=' + (net>=0?'g':'r') + '>' + L(net) + '</span>')
    + b2('Sat out', e.length - traded.length);
  el('fwdtab').innerHTML = '<thead><tr><th>date</th><th>market</th><th>book</th><th>strikes</th>'
    + '<th>credit</th><th>outcome</th><th>net</th></tr></thead><tbody>'
    + e.map(x => '<tr><td>' + x.date + '</td><td>' + x.market.toUpperCase() + '</td><td>' + x.tier + '</td>'
      + '<td>' + (x.traded ? x.shortPut + ' / ' + x.shortCall : '<span class=m>—</span>') + '</td>'
      + '<td>' + (x.traded ? x.credit.toFixed(2) : '<span class=m>—</span>') + '</td>'
      + '<td>' + (x.traded ? x.outcome + ' ' + x.exitAt : '<span class=y>sat out — ' + esc(x.reason) + '</span>') + '</td>'
      + '<td>' + (x.traded ? '<span class=' + (x.pnl>=0?'g':'r') + '>' + L(x.pnl) + '</span>' : '') + '</td></tr>').join('')
    + '</tbody></table>';
})();

/* ---------- 3. replay year ------------------------------------------------ */
const BK = Object.keys(D.curves);
let bk = 'nifty:mild';
(function () {
  const box = el('bkpick');
  BK.forEach(k => { const b = document.createElement('button');
    b.className = 'btn' + (k === bk ? ' on' : '');
    b.textContent = k.split(':')[0].toUpperCase() + ' ' + k.split(':')[1];
    b.onclick = () => { bk = k; [...box.children].forEach(c => c.classList.toggle('on',
      c.textContent === k.split(':')[0].toUpperCase() + ' ' + k.split(':')[1])); drawBook(); };
    box.appendChild(b); });
  el('bktab').innerHTML = '<thead><tr><th>book</th><th>traded</th><th>sat out</th><th>win rate</th>'
    + '<th>profit factor</th><th>net / lot</th><th>max drawdown</th><th>worst session</th><th>peak margin</th>'
    + '</tr></thead><tbody>' + BK.map(k => { const s = D.curves[k].summary;
      return '<tr><td>' + k.split(':')[0].toUpperCase() + ' ' + k.split(':')[1] + '</td><td>' + s.sessions + '</td>'
        + '<td class=m>' + D.curves[k].skipped + '</td><td><b>' + s.accuracyReference + '%</b></td><td>' + s.profitFactor
        + '</td><td class=g>' + L(s.net) + '</td><td class=r>' + L(s.maxDrawdown) + '</td><td class=r>' + L(s.worst)
        + '</td><td>' + L(s.maxMargin) + '</td></tr>'; }).join('') + '</tbody>';
  drawBook();
})();

function drawBook() {
  const t = D.curves[bk].trades;
  const eq = el('eq'); clear(eq);
  const W = 560, H = 280, P = { l:54, r:12, t:12, b:22 };
  let c = 0; const cum = t.map(x => (c += x[1]));
  const lo = Math.min(0, ...cum), hi = Math.max(0, ...cum) * 1.05;
  const X = i => P.l + (W - P.l - P.r) * i / Math.max(1, t.length - 1);
  const Y = v => H - P.b - (H - P.t - P.b) * (v - lo) / ((hi - lo) || 1);
  axes(eq, W, H, P);
  for (let g = 0; g <= 4; g++) { const v = lo + (hi - lo) * g / 4;
    mk(eq, 'line', { x1:P.l, y1:Y(v), x2:W-P.r, y2:Y(v), stroke:'#1f2937', 'stroke-width':1 });
    mk(eq, 'text', { x:P.l-5, y:Y(v)+3, 'text-anchor':'end' }, (v/1000).toFixed(0) + 'k'); }
  let pk = -1e18; const ddPts = cum.map((v, i) => { pk = Math.max(pk, v); return [i, v, pk]; });
  mk(eq, 'polyline', { points: ddPts.map(p => X(p[0])+','+Y(p[2])).join(' '),
                       fill:'none', stroke:'#334155', 'stroke-width':1 });
  mk(eq, 'polyline', { points: cum.map((v,i) => X(i)+','+Y(v)).join(' '),
                       fill:'none', stroke:'#4ade80', 'stroke-width':1.8 });
  [0, t.length-1].forEach((i,j) => mk(eq, 'text', { x:X(i), y:H-7, 'text-anchor': j?'end':'start' }, t[i][0]));

  const ds = el('dist'); clear(ds);
  const vals = t.map(x => x[1]);
  const vmax = Math.max(...vals.map(Math.abs)) * 1.1;
  const Y2 = v => (H - P.t - P.b) / 2 + P.t - (H - P.t - P.b) / 2 * v / vmax;
  const bw = Math.max(1.5, (W - P.l - P.r) / t.length - 1.2);
  mk(ds, 'line', { x1:P.l, y1:Y2(0), x2:W-P.r, y2:Y2(0), stroke:'#475569', 'stroke-width':1 });
  [vmax/2, -vmax/2].forEach(v => { mk(ds, 'line', { x1:P.l, y1:Y2(v), x2:W-P.r, y2:Y2(v), stroke:'#1f2937', 'stroke-width':1 });
    mk(ds, 'text', { x:P.l-5, y:Y2(v)+3, 'text-anchor':'end' }, (v/1000).toFixed(1) + 'k'); });
  mk(ds, 'line', { x1:P.l, y1:P.t, x2:P.l, y2:H-P.b, stroke:'#334155', 'stroke-width':1 });
  t.forEach((x, i) => { const v = x[1], y = Y2(Math.max(v, 0)), h = Math.abs(Y2(v) - Y2(0));
    mk(ds, 'rect', { x:X(i) - bw/2, y:y, width:bw, height:Math.max(h, 0.8),
                     fill: v >= 0 ? '#4ade80' : '#f87171', opacity: x[2] === 'stop' ? 1 : .75 });
  });
  const wins = vals.filter(v => v > 0).length;
  mk(ds, 'text', { x:W-P.r, y:P.t+10, 'text-anchor':'end', fill:'#94a3b8' },
     wins + ' up / ' + (vals.length - wins) + ' down   ·   solid red = stopped out');
}

/* ---------- 4. the tests -------------------------------------------------- */
(function () {
  const v = D.verify;
  el('vsub').textContent = v.passed + ' of ' + v.total + ' claims reproduce · node verify.js';
  el('claims').innerHTML = v.claims.map(c =>
    '<details class=claim><summary>'
    + (c.pass ? '<span class="tag ok">PASS</span>' : '<span class="tag no">FAIL</span>')
    + '<span class=nmx>' + esc(c.claim) + '</span>'
    + '<span class=m style="font-size:12px">' + c.fields.length + ' fields</span></summary>'
    + '<table class=t style="margin:0 0 8px"><thead><tr><th>field</th><th>expected</th><th>got</th></tr></thead><tbody>'
    + c.fields.map(f => '<tr><td>' + esc(f.field) + '</td><td class=m>' + esc(JSON.stringify(f.expected))
        + '</td><td class=' + (f.pass ? 'g' : 'r') + '>' + esc(JSON.stringify(f.got)) + '</td></tr>').join('')
    + '</tbody></table></details>').join('');
})();

drawAnat();
</script>
</main></body></html>`;

process.stdout.write(HTML.replace('~~DATA~~', JSON.stringify(DATA)));
