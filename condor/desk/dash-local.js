// Minimal local stand-in for the hosted dashboard runtime, so desk/index.html
// can be opened and driven on this machine with no network and no account.
// It implements only what the page uses: params, calc, draw, onData, data, colors.
(function () {
  const DATA = {}, CALC = {}, DRAW = {}, ONDATA = [];
  const cache = new Map();
  let params = {}, ready = false;

  function data(id) {
    if (DATA[id]) return { status: 'ok', data: DATA[id] };
    const c = CALC[id];
    if (!c) return { status: 'missing', data: [] };
    const key = id + '|' + JSON.stringify(params);
    if (cache.has(key)) return cache.get(key);
    let r;
    try { r = { status: 'ok', data: c.fn(...(c.inputs || []).map(i => data(i).data)) }; }
    catch (e) { console.error('[dash] calc failed: ' + id, e); r = { status: 'error', data: [] }; }
    cache.set(key, r);
    return r;
  }

  function render() {
    if (!ready) return;
    document.querySelectorAll('[data-draw]').forEach(el => {
      const n = el.getAttribute('data-draw'), fn = DRAW[n];
      if (fn) { try { fn(el); } catch (e) { console.error('[dash] draw failed: ' + n, e); } }
    });
    ONDATA.forEach(fn => { try { fn(); } catch (e) { console.error('[dash] onData failed', e); } });
  }

  window.dash = {
    params: () => Object.assign({}, params),
    setParams(p) { params = Object.assign({}, params, p); cache.clear(); render(); },
    colors: ['#c4653a', '#4f7d8c', '#8a7a52', '#64805f', '#8f6a86', '#566b8f', '#a8794a', '#4f8c6e'],
    calc: (id, o) => { CALC[id] = o; },
    draw: (name, fn) => { DRAW[name] = fn; },
    onData: (fn) => { ONDATA.push(fn); },
    data,
  };

  window.__deskBoot = async function () {
    const man = await (await fetch('data/_manifest.json', { cache: 'no-store' })).json();
    params = man.params || {};
    await Promise.all(man.datasets.map(async id => {
      const r = await fetch('data/' + id + '.json', { cache: 'no-store' });
      if (r.ok) DATA[id] = await r.json();
      else console.warn('[dash] dataset missing: ' + id);
    }));
    ready = true;
    render();
    document.body.setAttribute('data-desk-ready', '1');
    console.log('[dash] ready — ' + man.datasets.length + ' datasets, ' +
      document.querySelectorAll('[data-draw]').length + ' draw targets');
  };
})();
