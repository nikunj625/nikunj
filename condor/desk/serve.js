#!/usr/bin/env node
// Serve the desk on this machine.
//
//   node desk/serve.js [--port=8787]
//
// Opens the same page that is published as the artifact, driven by desk/dash-local.js
// instead of the hosted runtime. The forward paper record is read live from
// data/forward/journal.json on every request, so the page always shows what the
// nightly runner has settled so far.
const http = require('http');
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const ROOT = path.join(HERE, '..');
const PORT = Number((process.argv.find(a => a.startsWith('--port=')) || '').split('=')[1]) || 8787;

const STATIC = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

const FILE_DATASETS = fs.readdirSync(path.join(HERE, 'data'))
  .filter(f => f.endsWith('.json') && !f.startsWith('_'))
  .map(f => f.slice(0, -5));

const DATASETS = FILE_DATASETS.concat(['forward_journal']).sort();

function journalEntries() {
  const p = path.join(ROOT, 'data', 'forward', 'journal.json');
  if (!fs.existsSync(p)) return [];
  try { return JSON.parse(fs.readFileSync(p, 'utf8')).entries || []; }
  catch (e) { console.error('journal unreadable:', e.message); return []; }
}

function page() {
  const body = fs.readFileSync(path.join(HERE, 'index.html'), 'utf8');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Options desk — local</title>
<style>
:root{
  --cds-gap-sm:8px; --cds-gap-md:12px; --cds-gap-lg:22px;
  --cds-pad-md:12px; --cds-pad-lg:18px; --cds-radius:8px;
  --cds-font-size-caption:12px; --cds-font-size-body:14px;
  --cds-font-size-heading:19px; --cds-font-size-title:26px;
  --cds-font-weight-medium:500;
  --font-anthropic-serif:ui-serif,Georgia,"Times New Roman",serif;
  --color-fg:#1f1d1a; --color-fg-muted:#6f6a62; --cds-text-secondary:#6f6a62;
  --color-panel:#faf9f7; --color-border-line:#e3dfd8; --cds-border:#e3dfd8;
  --color-ok:#3f7a52; --color-bad:#b2452f; --color-warn:#9a6b1f;
  --cds-surface-popover:#ffffff; --cds-shadow-popover:0 6px 18px rgba(0,0,0,.12);
  --cds-chart-grid:#ece8e1; --cds-chart-reference:#b9b2a7; --cds-chart-status-critical:#b2452f;
}
@media (prefers-color-scheme:dark){ :root{
  --color-fg:#ece8e1; --color-fg-muted:#9b948a; --cds-text-secondary:#9b948a;
  --color-panel:#232120; --color-border-line:#3a3734; --cds-border:#3a3734;
  --color-ok:#79b48c; --color-bad:#e08263; --color-warn:#d2a24e;
  --cds-surface-popover:#2b2927; --cds-chart-grid:#332f2c; --cds-chart-reference:#5e584f;
}}
html,body{margin:0;background:var(--color-panel);color:var(--color-fg);
  font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;}
body{background:color-mix(in srgb,var(--color-panel) 40%,transparent);}
#wrap{max-width:1180px;margin:0 auto;padding:28px 22px 80px;}
.local-bar{font-size:12px;color:var(--color-fg-muted);border:1px dashed var(--color-border-line);
  border-radius:8px;padding:8px 12px;margin-bottom:20px;}
.dash-skeleton{min-height:40px;opacity:.35;}
select,input{font:inherit;color:inherit;background:var(--color-panel);
  border:1px solid var(--color-border-line);border-radius:6px;padding:4px 6px;}
</style>
<script src="vendor/d3.min.js"></script>
<script src="dash-local.js"></script>
</head><body>
<div id="wrap">
<div class="local-bar">Running locally from <code>desk/serve.js</code> — same page as the published desk,
 with the forward record read live from <code>data/forward/journal.json</code>.</div>
${body}
</div>
<script>window.addEventListener('load',()=>window.__deskBoot());</script>
</body></html>`;
}

http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  const send = (code, type, payload) => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(payload);
  };
  try {
    if (url === '/' || url === '/index.html') return send(200, STATIC['.html'], page());
    if (url === '/data/_manifest.json') {
      return send(200, STATIC['.json'], JSON.stringify({
        datasets: DATASETS,
        params: JSON.parse(fs.readFileSync(path.join(HERE, 'params.json'), 'utf8')),
      }));
    }
    if (url === '/data/forward_journal.json') {
      return send(200, STATIC['.json'], JSON.stringify(journalEntries()));
    }
    const rel = path.normalize(url).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
    const file = path.join(HERE, rel);
    if (!file.startsWith(HERE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      return send(404, 'text/plain', 'not found: ' + url);
    }
    send(200, STATIC[path.extname(file)] || 'application/octet-stream', fs.readFileSync(file));
  } catch (e) {
    send(500, 'text/plain', String(e && e.stack || e));
  }
}).listen(PORT, () => {
  console.log('desk on http://localhost:' + PORT + '  (' + DATASETS.length + ' datasets)');
});
