// Provenance: own
// The tuning panel (DECISIONS 082): a small floating panel an agent adds to a user's page while the user decides how the background
// should look, and removes before the site is finished. It is NOT a look and never ships: no example page loads it, and the guide
// says to take its script tag out.
//
//   <script src="vellum/field.js"></script>
//   <script src="vellum/fields/drift.js"></script>
//   <script src="vellum/field-tune.js"></script>   <!-- after field.js; remove when the user has decided -->
//
// It finds the page's .light-table, mounts the engine on it if the page has not, and offers sliders for the colour strength (light and
// dark apart), the speed (Flow's pace), the card tint, a choice of look (Drift, Flow or a look added from fields/extra/) and, for Flow, two to ten palette colours, with a
// few palettes made from the page's own brand colours to start from (shades of the main one, it with its neighbours, the first two together)
// and a library of palettes behind "More...", which loads only when it is opened. Every
// control goes through the engine's setOption and setStyle, so the page changes live, in either mode, with no reload. "Copy settings"
// gives ONE line, the attributes of the .light-table that differ from the defaults, to paste back to the agent, who writes it on the
// element and removes the panel. Built from Vellum's own parts (a sheet, mono labels, the control buttons, the range slider, monochrome
// focus); its colours are roles, never literals.
(() => {
  'use strict';
  const own = document.currentScript && document.currentScript.src;
  const doc = document;
  const root = doc.documentElement;
  const Field = window.VellumField;
  if (!Field) { window.console.warn('Vellum tune: load field.js before field-tune.js.'); return; }
  if (window.VellumFieldTune) return;

  // Defaults the engine does not publish in list(); the test scripts/field-tests/tune-checks.mjs compares each with a bare page.
  // Card tint is off (0) by default, 0.10 when turned on (owner, 2026-12-10, replacing the 2026-12-06 0.25 default).
  const DEFAULT = { speed: 0.35, sheetTint: 0, canvas: 1, seed: 0, motion: 'auto', builtIn: 'light' };
  const TINT_ON = 0.1;
  const STORE = 'vellum-tune';
  const kebab = name => name.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const num = value => { const n = typeof value === 'string' && value.trim() ? Number(value) : value; return typeof n === 'number' && Number.isFinite(n) ? n : undefined; };
  const show = value => String(Number(value.toFixed(3)));
  const same = (a, b) => Math.abs(a - b) < 0.0005;

  function start() {
    // Two script tags parsed before DOMContentLoaded both get here: the first makes the panel, the second finds it and stops.
    if (window.VellumFieldTune || doc.querySelector('[data-vellum-tune]')) return;
    const table = doc.querySelector('.light-table');
    if (!table) { window.console.warn('Vellum tune: this page has no .light-table.'); return; }
    const base = own ? new URL('.', own).href : null;
    const looks = () => Field.list();
    const infoOf = name => looks().find(look => look.name === name);

    // Load fields/<name>.js from beside field.js when the look is not registered yet.
    function loadLook(name) {
      if (infoOf(name)) return Promise.resolve();
      if (!base || !/^[a-z][a-z0-9-]*$/.test(name)) return Promise.reject(new Error('cannot load the look ' + name));
      return new Promise((resolve, reject) => {
        const tag = doc.createElement('script');
        tag.src = base + 'fields/' + name + '.js';
        tag.onload = () => (infoOf(name) ? resolve() : reject(new Error(name + ' did not register')));
        tag.onerror = () => reject(new Error('could not load ' + tag.src));
        doc.head.append(tag);
      });
    }

    // The page's own attributes, taken once: what the panel starts from, and what an untouched setting passes back unchanged.
    const original = new Map([...table.attributes].filter(a => a.name === 'data-field' || a.name.startsWith('data-field-')).map(a => [a.name, a.value]));
    const startLook = original.get('data-field') || 'drift';
    const controller = Field.mount(table, table.dataset.field ? {} : { style: startLook });
    const touched = {}; // what the user moved: strength: { light, dark }, speed, pace, sheetTint, palette (array, or null for the page's colours), look
    let look = startLook;
    const settings = () => controller.settings;
    const mode = () => (root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
    const kindOf = name => (infoOf(name) || {}).kind;
    const isPalette = () => kindOf(look) === 'palette';
    const attr = name => original.get(name);

    // ---- A drag that may make the engine measure (the built-in mode's strength, pace, speed, a palette colour): live where the measuring is fast, settled
    // where it is not. Each of those changes the picture the automatic strength is measured from, which costs 3 to 10 ms on a GPU and half a second or more on
    // a software renderer (DECISIONS 090, fix round M3). When the last measuring took longer than a GPU's, the change goes to the engine 150 ms
    // after the last movement, or at once when the control is released (the `change` event), not on every `input`. Anything else that reads
    // the engine (a new look, a mode, the line, a palette button) sends what is waiting first.
    const FAST_MS = 25, SETTLE_MS = 150;
    const waiting = new Map();
    let settleTimer = null;
    function flushPending() {
      window.clearTimeout(settleTimer);
      settleTimer = null;
      if (!waiting.size) return;
      const queued = [...waiting];
      waiting.clear();
      for (const [name, value] of queued) controller.setOption(name, value);
      sync();
    }
    function setLive(name, value) {
      const last = ((controller.fitInfo || {}).autoStrength || {}).ms;
      if (!waiting.size && (typeof last !== 'number' || last <= FAST_MS)) { controller.setOption(name, value); return; }
      waiting.set(name, value);
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(flushPending, SETTLE_MS);
    }

    // ---- What the engine would use: the resolved values, as the engine resolves them (page value, then attribute, then default).
    // The strength a mode starts from with nothing set (DECISIONS 093). The mode that follows (dark, or light on a page built in dark: the
    // engine's fitInfo.autoStrength.mode) starts from what the engine draws it at: its automatic pick, measured in either mode, or its fixed
    // number when it could not measure, for every look. The mode the page was built in starts from the look's own number (1). The panel never
    // guesses: it re-reads fitInfo after every change (sync), so a slider for the built-in mode that moves the pick moves the other one.
    const autoInfo = () => (controller.fitInfo || {}).autoStrength || null;
    const followMode = () => (autoInfo() || {}).mode || 'dark';
    function styleStrength(m) {
      const info = autoInfo();
      if (info && m === info.mode) return info.picked ?? info.value;
      const declared = ((infoOf(look) || {}).strength || {})[m];
      return typeof declared === 'number' ? declared : 1;
    }
    // True when the mode m is the one the engine picks for (it follows, and the look's rule has a floor).
    const picksFor = m => { const info = autoInfo(); return Boolean(info) && info.floor !== null && m === info.mode; };
    const attrStrength = m => { const n = num(attr('data-field-strength-' + m)) ?? num(attr('data-field-strength')); return n === undefined ? undefined : clamp(n, 0, 2); };
    const strengthOf = m => clamp((touched.strength && touched.strength[m]) ?? attrStrength(m) ?? styleStrength(m), 0, 2);
    const optionSpec = key => ((infoOf(look) || {}).options || {})[key];
    const speedOf = () => clamp(touched.speed ?? num(attr('data-field-speed')) ?? DEFAULT.speed, 0, 1);
    const paceOf = () => { const spec = optionSpec('pace'); return spec ? clamp(touched.pace ?? num(attr('data-field-pace')) ?? spec.default, spec.min, spec.max) : undefined; };
    const parseTintAttr = value => (value === '' ? TINT_ON : num(value));
    const tintAttr = () => parseTintAttr(attr('data-field-sheet-tint-' + mode())) ?? parseTintAttr(attr('data-field-sheet-tint'));
    const tintOf = () => clamp(touched.sheetTint ?? tintAttr() ?? DEFAULT.sheetTint, 0, 1);

    // ---- The panel
    const style = doc.createElement('style');
    style.setAttribute('data-vellum-tune-style', '');
    style.textContent = `
.vellum-tune.card { position: fixed; z-index: 1000; width: min(340px, calc(100vw - 32px)); max-height: calc(100vh - 32px); overflow-y: auto; padding: var(--space-3) var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); font-family: var(--font-body); color: var(--color-text-primary); box-sizing: border-box; }
.vellum-tune[data-corner="bl"] { left: 16px; bottom: 16px; }
.vellum-tune[data-corner="tl"] { left: 16px; top: 16px; }
.vellum-tune[data-corner="tr"] { right: 16px; top: 16px; }
.vellum-tune[data-corner="br"] { right: 16px; bottom: 16px; }
.vellum-tune-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.vellum-tune-title { margin: 0; font-family: var(--font-display); font-size: var(--type-label); font-weight: var(--weight-title); text-transform: uppercase; letter-spacing: var(--tracking-title); color: var(--color-text-primary); }
.vellum-tune-head .btn { padding: 4px 10px; }
.vellum-tune-body { display: flex; flex-direction: column; gap: var(--space-3); }
.vellum-tune[data-collapsed] .vellum-tune-body { display: none; }
.vellum-tune-row { display: flex; flex-direction: column; gap: var(--space-1); }
.vellum-tune-line { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-2); }
.vellum-tune output { font-family: var(--font-mono); font-size: var(--type-label); font-weight: var(--weight-bold); letter-spacing: var(--tracking-numeral); color: var(--color-text-primary); }
.vellum-tune .range-slider { width: 100%; }
.vellum-tune-group { display: flex; gap: var(--space-2); flex-wrap: wrap; }
.vellum-tune-group .btn { padding: 5px 12px; }
.vellum-tune-colours { display: flex; flex-direction: column; gap: var(--space-2); }
.vellum-tune-colour { display: flex; align-items: center; gap: var(--space-2); }
.vellum-tune-colour input[type="color"] { width: 44px; height: 32px; padding: 2px; border: 1px solid var(--color-action-border); border-radius: var(--radius-control); background: var(--color-surface-raised); cursor: pointer; }
.vellum-tune-colour .vellum-tune-hex { flex: 1; font-family: var(--font-mono); font-size: var(--type-label); letter-spacing: var(--tracking-mono); text-transform: uppercase; color: var(--color-text-secondary); }
.vellum-tune .btn[disabled] { opacity: 0.4; cursor: default; }
.vellum-tune textarea { width: 100%; min-height: 76px; resize: vertical; padding: var(--space-2); font-family: var(--font-mono); font-size: var(--type-label); color: var(--color-text-primary); background: var(--color-surface-raised); border: 1px solid var(--color-action-border); border-radius: var(--radius-control); box-sizing: border-box; }
.vellum-tune textarea[hidden], .vellum-tune [hidden] { display: none; }
.vellum-tune-note { margin: 0; font-size: var(--type-label); color: var(--color-text-secondary); }
.vellum-tune-chips { display: flex; flex-direction: column; gap: var(--space-1); }
.vellum-tune-chip { display: flex; align-items: center; justify-content: flex-start; gap: var(--space-2); width: 100%; padding: 5px 10px; text-align: left; }
.vellum-tune-swatch { display: flex; flex: none; width: 56px; height: 16px; overflow: hidden; border: 1px solid var(--color-action-border); border-radius: var(--radius-control); }
.vellum-tune-swatch i { flex: 1; }
.vellum-tune-more { display: grid; grid-template-columns: repeat(auto-fill, minmax(54px, 1fr)); gap: var(--space-1); max-height: 160px; overflow-y: auto; padding: var(--space-1); border: 1px solid var(--color-action-border); border-radius: var(--radius-control); }
.vellum-tune-cell { height: 22px; padding: 0; border: 1px solid var(--color-action-border); border-radius: var(--radius-control); cursor: pointer; }
.vellum-tune-cell[aria-pressed="true"] { outline: 2px solid var(--color-text-primary); outline-offset: 1px; }
@media print { .vellum-tune { display: none; } }`;
    doc.head.append(style);

    const panel = doc.createElement('aside');
    panel.className = 'card vellum-tune';
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', 'Tune the background');
    panel.setAttribute('data-vellum-tune', '');
    let saved = {};
    try { saved = JSON.parse(window.localStorage.getItem(STORE) || '{}') || {}; } catch { saved = {}; }
    const corners = ['bl', 'tl', 'tr', 'br'];
    panel.dataset.corner = corners.includes(saved.corner) ? saved.corner : 'bl';
    if (saved.collapsed) panel.setAttribute('data-collapsed', '');
    const remember = () => {
      try { window.localStorage.setItem(STORE, JSON.stringify({ corner: panel.dataset.corner, collapsed: panel.hasAttribute('data-collapsed') })); } catch { /* storage blocked: it just will not keep its place */ }
    };

    const make = (tag, props = {}, ...children) => {
      const el = doc.createElement(tag);
      for (const [key, value] of Object.entries(props)) {
        if (key === 'text') el.textContent = value;
        else if (key in el && key !== 'list') el[key] = value;
        else el.setAttribute(key, value);
      }
      el.append(...children);
      return el;
    };
    const button = (text, onclick, extra = {}) => make('button', { type: 'button', className: 'btn btn-control', text, onclick, ...extra });

    // Head: title, move, collapse.
    const collapse = button('Collapse', () => {
      const closed = panel.toggleAttribute('data-collapsed');
      collapse.textContent = closed ? 'Open' : 'Collapse';
      collapse.setAttribute('aria-expanded', String(!closed));
      remember();
    }, { id: 'vellum-tune-collapse', 'aria-controls': 'vellum-tune-body' });
    collapse.setAttribute('aria-expanded', String(!panel.hasAttribute('data-collapsed')));
    if (panel.hasAttribute('data-collapsed')) collapse.textContent = 'Open';
    const move = button('Move', () => {
      panel.dataset.corner = corners[(corners.indexOf(panel.dataset.corner) + 1) % corners.length];
      remember();
    }, { 'aria-label': 'Move the panel to the next corner' });
    panel.append(make('div', { className: 'vellum-tune-head' }, make('h2', { className: 'vellum-tune-title', text: 'Tune the background' }), make('div', { className: 'vellum-tune-group' }, move, collapse)));
    panel.addEventListener('keydown', event => { if (event.key === 'Escape' && !panel.hasAttribute('data-collapsed')) collapse.click(); });

    const body = make('div', { className: 'vellum-tune-body', id: 'vellum-tune-body' });
    panel.append(body);

    // A labelled slider. `read` returns the value to show; `write` applies a changed value.
    const sliders = [];
    function slider(id, label, min, max, step, read, write) {
      const input = make('input', { type: 'range', className: 'range-slider', id, min, max, step });
      const out = make('output', { htmlFor: id });
      const paint = () => {
        const lo = Number(input.min), hi = Number(input.max);
        const value = clamp(read(), lo, hi);
        input.value = String(value);
        out.textContent = show(value);
        input.style.setProperty('--range-progress', (hi > lo ? ((value - lo) / (hi - lo)) * 100 : 0) + '%');
      };
      input.addEventListener('input', () => { write(clamp(Number(input.value), Number(input.min), Number(input.max))); sync(); });
      input.addEventListener('change', flushPending);
      const row = make('div', { className: 'vellum-tune-row' }, make('div', { className: 'vellum-tune-line' }, make('label', { className: 'label', htmlFor: id, text: label }), out), input);
      sliders.push({ paint, row, input, label: row.querySelector('label') });
      body.append(row);
      return sliders[sliders.length - 1];
    }

    // Look
    const lookButtons = new Map();
    const lookRow = make('div', { className: 'vellum-tune-row' }, make('span', { className: 'label', id: 'vellum-tune-look-label', text: 'Look' }));
    const lookGroup = make('div', { className: 'vellum-tune-group', role: 'group', 'aria-labelledby': 'vellum-tune-look-label' });
    // Drift and Flow, then any look the page itself loaded from fields/extra/ (DECISIONS 096).
    const extras = looks().filter(l => l.name !== 'drift' && l.name !== 'flow');
    for (const { name, label } of [{ name: 'drift', label: 'Drift' }, { name: 'flow', label: 'Flow' }, ...extras]) {
      const b = button(label || name, () => chooseLook(name), { 'aria-pressed': 'false' });
      lookButtons.set(name, b);
      lookGroup.append(b);
    }
    lookRow.append(lookGroup);
    body.append(lookRow);

    // Mode
    const modeButtons = new Map();
    const modeRow = make('div', { className: 'vellum-tune-row' }, make('span', { className: 'label', id: 'vellum-tune-mode-label', text: 'Viewing' }));
    const modeGroup = make('div', { className: 'vellum-tune-group', role: 'group', 'aria-labelledby': 'vellum-tune-mode-label' });
    for (const name of ['light', 'dark']) {
      const b = button(name === 'light' ? 'Light' : 'Dark', () => setMode(name), { 'aria-pressed': 'false' });
      modeButtons.set(name, b);
      modeGroup.append(b);
    }
    modeRow.append(modeGroup);
    body.append(modeRow);

    function setMode(next) {
      flushPending();
      if (mode() !== next) {
        // The page's own toggle, if it has one, so its icon and its saved choice stay true; otherwise the attribute.
        const toggle = doc.querySelector('[data-mode-toggle]');
        if (toggle) toggle.click();
        if (mode() !== next) root.setAttribute('data-theme', next);
      }
      sync();
    }

    // Strength, speed (pace for Flow), card tint (off by default, or on at 0.10 and adjustable)
    const strengthLight = slider('vellum-tune-strength-light', 'Colour strength, light', 0, 2, 0.05, () => strengthOf('light'), value => { (touched.strength ??= {}).light = value; applyStrength('light'); });
    const strengthDark = slider('vellum-tune-strength-dark', 'Colour strength, dark', 0, 2, 0.05, () => strengthOf('dark'), value => { (touched.strength ??= {}).dark = value; applyStrength('dark'); });
    const speedSlider = slider('vellum-tune-speed', 'Speed', 0, 1, 0.01, () => (optionSpec('pace') ? paceOf() : speedOf()), value => {
      const spec = optionSpec('pace');
      if (spec) { const v = clamp(value, spec.min, spec.max); touched.pace = v; setLive('pace', v); }
      else { const v = clamp(value, 0, 1); touched.speed = v; setLive('speed', v); }
    });
    const tintButtons = new Map();
    const tintRow = make('div', { className: 'vellum-tune-row' }, make('span', { className: 'label', id: 'vellum-tune-tint-label', text: 'Card tint' }));
    const tintGroup = make('div', { className: 'vellum-tune-group', role: 'group', 'aria-labelledby': 'vellum-tune-tint-label' });
    const setTint = value => { touched.sheetTint = value; controller.setOption('sheetTint', value); sync(); };
    tintButtons.set('off', button('Off', () => setTint(0), { 'aria-pressed': 'true' }));
    tintButtons.set('on', button('On', () => { if (tintOf() <= 0) setTint(TINT_ON); }, { 'aria-pressed': 'false' }));
    tintGroup.append(tintButtons.get('off'), tintButtons.get('on'));
    tintRow.append(tintGroup);
    body.append(tintRow);
    const tintSlider = slider('vellum-tune-tint', 'Tint level', 0, 1, 0.05, tintOf, value => { touched.sheetTint = value; controller.setOption('sheetTint', value); });
    tintRow.append(tintSlider.row);

    // The built-in mode's strength moves the pick, so it may wait (see setLive). A value for the mode that follows is explicit: the engine measures
    // nothing for it, so it goes at once, and takes any value that is still waiting with it (both are sent together).
    function applyStrength(m) {
      const s = touched.strength || {};
      const value = { light: s.light, dark: s.dark };
      if (m !== followMode()) { setLive('strength', value); return; }
      waiting.delete('strength');
      controller.setOption('strength', value);
    }

    // Palette colours (Flow)
    const paletteRow = make('div', { className: 'vellum-tune-row' }, make('span', { className: 'label', id: 'vellum-tune-palette-label', text: 'Palette colours' }));
    const colourList = make('div', { className: 'vellum-tune-colours', role: 'group', 'aria-labelledby': 'vellum-tune-palette-label' });
    const paletteNote = make('p', { className: 'vellum-tune-note' });
    const addColour = button('Add colour', () => {
      // With no palette yet, the first press only starts one, from the colours drawn now.
      if (!settings().palette) { setPalette(currentPalette()); return; }
      const list = currentPalette();
      if (list.length >= 10) return;
      const first = list[0], last = list[list.length - 1];
      const mix = [1, 3, 5].map(i => Math.round((parseInt(first.slice(i, i + 2), 16) + parseInt(last.slice(i, i + 2), 16)) / 2).toString(16).padStart(2, '0')).join('');
      setPalette([...list, '#' + mix]);
    });
    const usePage = button("Use the page's colours", () => setPalette(null));
    paletteRow.append(colourList, paletteNote, make('div', { className: 'vellum-tune-group' }, addColour, usePage));
    body.append(paletteRow);

    // Where a palette of the user's own starts: the colours of the lamps lit now, which is what Flow draws from when the page gives it none;
    // failing that the page's brand colours; failing that two neutral ones.
    const lampSeeds = () => {
      const cs = window.getComputedStyle(table);
      const out = [];
      for (const letter of 'abcde') {
        const colour = cs.getPropertyValue('--lamp-' + letter + '-color').trim().toLowerCase();
        if (Number(cs.getPropertyValue('--lamp-' + letter + '-opacity')) > 0 && /^#[0-9a-f]{6}$/.test(colour) && !out.includes(colour)) out.push(colour);
      }
      return out;
    };
    const brandSeeds = () => {
      const cs = window.getComputedStyle(root);
      const out = [];
      for (let i = 1; i <= 5; i++) {
        const v = cs.getPropertyValue('--brand-' + i).trim().toLowerCase();
        if (/^#[0-9a-f]{6}$/.test(v) && !out.includes(v)) out.push(v);
      }
      return out;
    };
    // The palette the user sees: the engine's own supplied palette (hex), else a starting one.
    const currentPalette = () => {
      const supplied = settings().palette;
      if (supplied) return supplied.map(h => h.toLowerCase());
      for (const seeds of [lampSeeds(), brandSeeds()]) if (seeds.length >= 2) return seeds;
      return ['#4f8cff', '#ff8a4f'];
    };
    function setPalette(list) {
      flushPending();
      touched.palette = list;
      if (list === null && table.hasAttribute('data-field-palette')) table.removeAttribute('data-field-palette');
      controller.setOption('palette', list);
      sync();
    }
    function paintPalette() {
      const supplied = settings().palette;
      paletteRow.hidden = !isPalette();
      if (!isPalette()) {
        colourList.replaceChildren();
        return;
      }
      if (!supplied) {
        colourList.replaceChildren();
        paletteNote.textContent = ((infoOf(look) || {}).label || look) + " is using the page's own colours.";
        paletteNote.hidden = false;
        addColour.textContent = 'Choose my own colours';
        usePage.hidden = true;
        return;
      }
      paletteNote.hidden = true;
      addColour.textContent = 'Add colour';
      usePage.hidden = false;
      const list = (waiting.get('palette') || supplied).map(h => h.toLowerCase());
      // Reuse rows when the colour count is unchanged so an open <input type="color"> is never rebuilt or blurred by sync().
      const rows = [...colourList.children];
      if (rows.length === list.length) {
        list.forEach((hex, index) => {
          const picker = rows[index].querySelector('input[type="color"]');
          const text = rows[index].querySelector('.vellum-tune-hex');
          const remove = rows[index].querySelector('button');
          if (picker.value.toLowerCase() !== hex) picker.value = hex;
          text.textContent = hex;
          remove.disabled = list.length <= 2;
        });
      } else {
        colourList.replaceChildren();
        list.forEach((hex, index) => {
          const id = 'vellum-tune-colour-' + index;
          const picker = make('input', { type: 'color', id, value: hex, 'aria-label': 'Palette colour ' + (index + 1) });
          const text = make('span', { className: 'vellum-tune-hex', text: hex });
          picker.addEventListener('input', () => { const next = [...(waiting.get('palette') || currentPalette())]; next[index] = picker.value.toLowerCase(); touched.palette = next; setLive('palette', next); text.textContent = picker.value; });
          // On fast GPUs setLive() applies immediately without queuing, so change still calls sync() to refresh auto strength and chips.
          picker.addEventListener('change', () => { if (waiting.size) flushPending(); else sync(); });
          const remove = button('Remove', () => { const next = currentPalette(); next.splice(index, 1); setPalette(next); }, { 'aria-label': 'Remove palette colour ' + (index + 1) });
          remove.disabled = list.length <= 2;
          colourList.append(make('div', { className: 'vellum-tune-colour' }, picker, text, remove));
        });
      }
      addColour.disabled = list.length >= 10;
    }

    // ---- Palettes made from the page's own brand colours, and the library behind "More..." (the owner's idea, 2026-12-07; the recipes are the lead's; DECISIONS 086)
    // The brand colours are --brand-1 ... --brand-5 as the page declares them (computed style). The chips, for the first (the main one):
    //   Shades of it        its own ramp (derive_ramp.js): the near-white (step 100), the light (300), the colour itself, the deep (800), light to
    //                       deep, as the Emerald preset is four shades of one green. A ramp step keeps the lightness of its number in every hue.
    //   It with neighbours  the colour with one slightly cooler and one slightly warmer, at the same OKLab lightness and chroma, the hue turned
    //                       25 degrees each way: toward orange (hue 60) for the warmer, away from it for the cooler. 25 is far enough to read as
    //                       another colour of the same family and near enough that the three still blend as neighbours (the colour rules: neighbours
    //                       keep 87 to 97 percent of their colour where they meet). A grey has no hue to turn, so it gets no neighbours.
    //   It and the second   the first two brand colours. When their hues are more than 120 degrees apart (OKLCH), a one-line note says so: advice, not a block.
    //   The page's lamps    the default: no palette of its own.
    const rampOf = hex => { const r = window.VellumRamp; return r && r.hexToRgb ? r.hexToRgb(hex) : null; };
    const toLin = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const fromLin = v => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
    function oklchOf(hex) {
      const [r, g, b] = [1, 3, 5].map(i => toLin(parseInt(hex.slice(i, i + 2), 16) / 255));
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
      const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
      const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, c = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
      return { L: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, C: Math.hypot(a, c), h: ((Math.atan2(c, a) * 180) / Math.PI + 360) % 360 };
    }
    // The colour with this OKLab lightness and hue, and as much of the chroma as sRGB holds there (never more than C).
    function hexOfOklch(L, C, h) {
      const rgbAt = chroma => {
        const a = chroma * Math.cos((h * Math.PI) / 180), b = chroma * Math.sin((h * Math.PI) / 180);
        const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
        return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
      };
      const inside = rgb => rgb.every(v => v >= -0.0005 && v <= 1.0005);
      let chroma = C;
      if (!inside(rgbAt(C))) {
        let lo = 0, hi = C;
        for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (inside(rgbAt(mid))) lo = mid; else hi = mid; }
        chroma = lo;
      }
      return '#' + rgbAt(chroma).map(v => Math.round(clamp(fromLin(clamp(v, 0, 1)), 0, 1) * 255).toString(16).padStart(2, '0')).join('');
    }
    const turn = (h, by) => (((h + by) % 360) + 360) % 360;
    const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
    // Below this OKLab chroma a colour has no hue worth keeping: its Shades are plain greys and it has no neighbours. One number for both chips
    // (round F review M1: Shades used 0.012 and neighbours 0.02, so a near-grey such as #8A8080 was offered a saturated pink ramp by one chip
    // and called hue-less by the other).
    const GREY_CHROMA = 0.02;
    const shadeCache = new Map();
    // Four steps of the brand colour's ramp, light to deep, or null while derive_ramp.js has not loaded.
    function shadesOf(hex) {
      const ramp = window.VellumRamp;
      if (!ramp || !ramp.deriveRamp) return null;
      if (!shadeCache.has(hex)) {
        const steps = oklchOf(hex).C < GREY_CHROMA ? ramp.deriveRampAtHue(0, 0) : ramp.deriveRamp(hex).steps;
        const list = [steps[100].hex, steps[300].hex, hex, steps[800].hex].map(h => h.toLowerCase());
        const lightness = h => ramp.labL(rampOf(h));
        shadeCache.set(hex, list.filter((h, i) => list.indexOf(h) === i).sort((a, b) => lightness(b) - lightness(a)));
      }
      return shadeCache.get(hex);
    }
    function neighboursOf(hex) {
      const { L, C, h } = oklchOf(hex);
      if (C < GREY_CHROMA) return null;
      let toward = ((60 - h + 540) % 360) - 180; // the short way round to orange, in degrees; its sign says which way is warmer
      toward = toward >= 0 ? 1 : -1;
      return [hexOfOklch(L, C, turn(h, -25 * toward)), hex, hexOfOklch(L, C, turn(h, 25 * toward))];
    }
    const HUE_OPPOSITE = 120;
    function brandChips() {
      const brand = brandSeeds();
      const list = [];
      const main = brand[0], second = brand[1];
      if (main) {
        const shades = shadesOf(main);
        if (shades && shades.length >= 3) list.push({ id: 'shades', label: 'Shades of ' + main.toUpperCase(), list: shades });
        const near = neighboursOf(main);
        if (near) list.push({ id: 'neighbours', label: main.toUpperCase() + ' with neighbours', list: near });
        if (second) {
          const a = oklchOf(main), b = oklchOf(second);
          list.push({ id: 'pair', label: main.toUpperCase() + ' and ' + second.toUpperCase(), list: [main, second],
            opposite: a.C >= 0.03 && b.C >= 0.03 && hueGap(a.h, b.h) > HUE_OPPOSITE });
        }
      }
      list.push({ id: 'lamps', label: "The page's lamps", list: null });
      return list;
    }
    const swatchOf = list => make('span', { className: 'vellum-tune-swatch', 'aria-hidden': 'true' }, ...list.map(hex => { const cell = make('i'); cell.style.background = hex; return cell; }));
    // Choosing any of them is choosing Flow's palette: Drift has none, so the panel moves to Flow first.
    async function usePalette(list) {
      if (!isPalette()) { await chooseLook('flow'); if (!isPalette()) return; }
      setPalette(list);
    }
    const samePalette = (a, b) => (a === null || b === null ? a === b : a.length === b.length && a.every((hex, i) => hex.toLowerCase() === b[i].toLowerCase()));
    const chipRow = make('div', { className: 'vellum-tune-row' }, make('span', { className: 'label', id: 'vellum-tune-chips-label', text: 'Palettes to try' }));
    const chipList = make('div', { className: 'vellum-tune-chips', role: 'group', 'aria-labelledby': 'vellum-tune-chips-label' });
    const chipNote = make('p', { className: 'vellum-tune-note', hidden: true, id: 'vellum-tune-chip-note' });
    const moreButton = button('More\u2026', () => toggleMore(), { 'aria-expanded': 'false', 'aria-controls': 'vellum-tune-more' });
    const moreGrid = make('div', { className: 'vellum-tune-more', id: 'vellum-tune-more', role: 'group', 'aria-label': 'Palette library', hidden: true });
    chipRow.append(chipList, chipNote, make('div', { className: 'vellum-tune-group' }, moreButton), moreGrid);
    body.append(chipRow);
    let chips = [];
    const chipButtons = new Map();
    function buildChips() {
      chips = brandChips();
      chipList.replaceChildren();
      chipButtons.clear();
      for (const chip of chips) {
        const b = button('', () => usePalette(chip.list), { 'aria-pressed': 'false' });
        b.classList.add('vellum-tune-chip');
        if (chip.list) b.append(swatchOf(chip.list));
        b.append(make('span', { text: chip.label }));
        chipButtons.set(chip.id, b);
        chipList.append(b);
      }
      const pair = chips.find(chip => chip.id === 'pair');
      chipNote.hidden = !(pair && pair.opposite);
      chipNote.textContent = pair && pair.opposite ? 'Opposite colours go a little grey where they meet.' : '';
    }
    // The library: swatches only, no names. palettes.js sits beside this file and is fetched the first time "More..." is opened.
    let library = null, libraryLoading = null, libraryCells = [];
    function loadLibrary() {
      if (library) return Promise.resolve(library);
      if (libraryLoading) return libraryLoading;
      libraryLoading = new Promise((resolve, reject) => {
        const done = () => (Array.isArray(window.VELLUM_PALETTES) ? resolve(window.VELLUM_PALETTES) : reject(new Error('palettes.js did not set VELLUM_PALETTES')));
        if (window.VELLUM_PALETTES) { done(); return; }
        if (!base) { reject(new Error('cannot find palettes.js')); return; }
        const tag = doc.createElement('script');
        tag.src = base + 'palettes.js';
        tag.onload = done;
        tag.onerror = () => reject(new Error('could not load ' + tag.src));
        doc.head.append(tag);
      }).then(list => { library = list; return list; }, error => { libraryLoading = null; throw error; });
      return libraryLoading;
    }
    function buildLibrary(list) {
      libraryCells = list.map((colours, index) => {
        const cell = make('button', { type: 'button', className: 'vellum-tune-cell', 'aria-label': 'Palette ' + (index + 1) + ' of ' + list.length, 'aria-pressed': 'false', tabIndex: index === 0 ? 0 : -1 });
        const step = 100 / colours.length;
        cell.style.background = 'linear-gradient(to right, ' + colours.map((hex, i) => hex + ' ' + (i * step).toFixed(2) + '% ' + ((i + 1) * step).toFixed(2) + '%').join(', ') + ')';
        cell.addEventListener('click', () => usePalette(colours.map(hex => hex.toLowerCase())));
        return cell;
      });
      moreGrid.replaceChildren(...libraryCells);
    }
    // Arrow keys move through the grid (one tab stop for the whole library, not 596).
    moreGrid.addEventListener('keydown', event => {
      const at = libraryCells.indexOf(doc.activeElement);
      if (at < 0) return;
      const row = libraryCells.filter(cell => cell.offsetTop === libraryCells[0].offsetTop).length || 1;
      const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: row, ArrowUp: -row }[event.key];
      if (!step) return;
      const next = libraryCells[clamp(at + step, 0, libraryCells.length - 1)];
      libraryCells.forEach(cell => { cell.tabIndex = cell === next ? 0 : -1; });
      next.focus();
      event.preventDefault();
    });
    async function toggleMore() {
      if (!moreGrid.hidden) { moreGrid.hidden = true; moreButton.setAttribute('aria-expanded', 'false'); moreButton.textContent = 'More\u2026'; return; }
      try { buildLibraryOnce(await loadLibrary()); } catch (error) { status.textContent = String(error.message); return; }
      moreGrid.hidden = false;
      moreButton.setAttribute('aria-expanded', 'true');
      moreButton.textContent = 'Fewer';
      paintChips();
    }
    const buildLibraryOnce = list => { if (!libraryCells.length) buildLibrary(list); };
    function paintChips() {
      const current = settings().palette;
      for (const chip of chips) {
        const on = chip.list === null ? isPalette() && current === null : isPalette() && current !== null && samePalette(chip.list, current);
        const b = chipButtons.get(chip.id);
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      }
      libraryCells.forEach((cell, i) => {
        const on = isPalette() && current !== null && samePalette(library[i], current);
        if (cell.getAttribute('aria-pressed') !== String(on)) cell.setAttribute('aria-pressed', String(on));
      });
    }
    // The ramp tool sits beside this file; the chips that need it appear when it has loaded.
    function loadRamp() {
      buildChips();
      if (window.VellumRamp || !base) return;
      const tag = doc.createElement('script');
      tag.src = base + 'derive_ramp.js';
      tag.onload = () => { buildChips(); sync(); };
      doc.head.append(tag);
    }

    // Copy settings
    const status = make('p', { className: 'vellum-tune-note', role: 'status' });
    const output = make('textarea', { readOnly: true, rows: 4, id: 'vellum-tune-line', hidden: true, 'aria-label': 'The settings line to paste back' });
    const copy = button('Copy settings', async () => {
      const text = line();
      output.hidden = false;
      output.value = text;
      let copied = false;
      try { await window.navigator.clipboard.writeText(text); copied = true; } catch { /* no clipboard here: the line stays in the box to copy by hand */ }
      if (!copied) { output.focus(); output.select(); try { copied = doc.execCommand('copy'); } catch { copied = false; } }
      status.textContent = copied ? 'Copied. Paste it back to the agent.' : 'Select the line above and copy it, then paste it back to the agent.';
    });
    body.append(make('div', { className: 'vellum-tune-row' }, copy, output, status));

    // ---- Look change
    async function chooseLook(name) {
      flushPending();
      try { await loadLook(name); } catch (error) { status.textContent = String(error.message); return; }
      look = name;
      touched.look = name;
      controller.setStyle(name);
      // A style's own options reset when the style changes; the user's pace survives.
      if (optionSpec('pace') && touched.pace !== undefined) controller.setOption('pace', paceOf());
      sync();
    }

    // ---- The one line
    const escapeAttr = value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    // The attributes of the .light-table that differ from the defaults, per-mode forms for the strength. Pasting the line on an
    // element reproduces what the panel showed (tune-checks.mjs compares the engine's resolved settings, both modes).
    function line() {
      flushPending();
      const out = new Map();
      out.set('data-field', look);
      const optionAttr = key => 'data-field-' + kebab(key);
      const every = new Set(looks().flatMap(l => Object.keys(l.options || {}).map(optionAttr)));
      const mine = Object.entries((infoOf(look) || {}).options || {}).map(([key, spec]) => [optionAttr(key), spec]);
      const managed = new Set(['data-field', 'data-field-strength', 'data-field-strength-light', 'data-field-strength-dark', 'data-field-speed', 'data-field-pace',
        'data-field-sheet-tint', 'data-field-sheet-tint-light', 'data-field-sheet-tint-dark', 'data-field-palette',
        // Removed setting (owner, 2026-12-10): never carry a retired data-field-fit-mode forward in Copy settings.
        'data-field-fit-mode']);
      // Everything else the page set passes through, unless it is the default or belongs to a look that is not in use.
      for (const [name, value] of original) {
        if (managed.has(name)) continue;
        const mineSpec = mine.find(([n]) => n === name);
        if (every.has(name) && !mineSpec) continue;
        const dflt = ({ 'data-field-motion': DEFAULT.motion, 'data-field-canvas': String(DEFAULT.canvas), 'data-field-seed': String(DEFAULT.seed), 'data-field-built-in': DEFAULT.builtIn })[name];
        if (dflt !== undefined && String(value) === dflt) continue;
        if (mineSpec && num(value) !== undefined && same(num(value), mineSpec[1].default)) continue;
        out.set(name, value);
      }
      // The automatic value of the mode that follows (DECISIONS 090, 093). Drift: an untouched one is left out, because a lamp look's pick is
      // worked out from the lamps of the page the line is pasted on, and those lamps travel with that page (its --lamp-strength follows them
      // too). Flow with a palette in the line: left out, the pick depends only on what the line holds. Flow with no palette (the page's own
      // colours): the value shown goes in explicitly, as 090 decided. A value the user dragged or the page set always goes in.
      const lineHasPalette = touched.palette !== undefined ? Boolean(touched.palette) : original.has('data-field-palette');
      for (const m of ['light', 'dark']) {
        const value = strengthOf(m);
        const set = ((touched.strength && touched.strength[m]) ?? attrStrength(m)) !== undefined;
        const explicit = picksFor(m) && (set || (isPalette() && !lineHasPalette));
        if (explicit || !same(value, styleStrength(m))) out.set('data-field-strength-' + m, show(value));
      }
      if (!same(speedOf(), DEFAULT.speed)) out.set('data-field-speed', show(speedOf()));
      const spec = optionSpec('pace');
      if (spec && !same(paceOf(), spec.default)) out.set('data-field-pace', show(paceOf()));
      if (touched.sheetTint !== undefined) {
        const tint = tintOf();
        if (!same(tint, DEFAULT.sheetTint)) {
          out.set('data-field-sheet-tint', same(tint, TINT_ON) ? '' : show(tint));
        }
      } else {
        const plainRaw = original.get('data-field-sheet-tint');
        const plainVal = parseTintAttr(plainRaw);
        if (plainVal !== undefined && !same(plainVal, DEFAULT.sheetTint)) out.set('data-field-sheet-tint', plainRaw);
        const fallback = plainVal ?? DEFAULT.sheetTint;
        for (const name of ['data-field-sheet-tint-light', 'data-field-sheet-tint-dark']) {
          const raw = original.get(name);
          const val = parseTintAttr(raw);
          if (val !== undefined && !same(val, fallback)) out.set(name, raw);
        }
      }
      // The palette stays in the line whichever look is showing: Drift ignores it, but the user may switch back on the built page, and the line
      // must not have lost their colours by then (round D review, L4).
      if (touched.palette !== undefined) { if (touched.palette) out.set('data-field-palette', touched.palette.join(', ')); }
      else if (original.has('data-field-palette')) out.set('data-field-palette', original.get('data-field-palette'));
      return [...out].map(([name, value]) => (value === '' ? name : name + '="' + escapeAttr(value) + '"')).join(' ');
    }

    // Repaint every control from the engine's resolved values.
    function sync() {
      const pace = optionSpec('pace');
      speedSlider.label.textContent = pace ? 'Pace' : 'Speed';
      speedSlider.input.min = String(pace ? pace.min : 0);
      speedSlider.input.max = String(pace ? pace.max : 1);
      for (const s of sliders) s.paint();
      for (const [name, b] of lookButtons) { b.classList.toggle('active', name === look); b.setAttribute('aria-pressed', String(name === look)); }
      for (const [name, b] of modeButtons) { b.classList.toggle('active', name === mode()); b.setAttribute('aria-pressed', String(name === mode())); }
      const tintOn = tintOf() > 0;
      tintButtons.get('off').classList.toggle('active', !tintOn);
      tintButtons.get('off').setAttribute('aria-pressed', String(!tintOn));
      tintButtons.get('on').classList.toggle('active', tintOn);
      tintButtons.get('on').setAttribute('aria-pressed', String(tintOn));
      tintSlider.row.hidden = !tintOn;
      paintPalette();
      paintChips();
    }
    // The page's own toggle changes the mode too; keep the panel in step.
    const themeWatch = new window.MutationObserver(sync);
    themeWatch.observe(root, { attributes: true, attributeFilter: ['data-theme'] });

    doc.body.append(panel);
    loadRamp();
    // A page that has not chosen a look yet: make sure the one it names is loaded, then show.
    Promise.resolve(loadLook(look)).then(() => { if (!controller.settings || !infoOf(look)) return; sync(); }, () => sync());
    sync();

    window.VellumFieldTune = {
      panel, table, controller, line, defaults: { ...DEFAULT },
      get look() { return look; },
      // For tests and the agent: the same calls the panel's controls make.
      chooseLook, setMode, setPalette, usePalette,
      // The palette chips made from the page's brand colours now: [{ id, label, list (hex, or null for the page's lamps), opposite? }].
      // Builds the chips again from the page's brand colours as they are now (they are read once, when the panel starts).
      refreshChips() { buildChips(); sync(); },
      get chips() { return chips.map(chip => ({ ...chip, list: chip.list && [...chip.list] })); },
      // Sends a change that is waiting to settle (see setLive) now.
      flush: flushPending,
      // Takes the panel away and leaves nothing of it behind: the observer is disconnected and its saved place is removed.
      destroy() {
        window.clearTimeout(settleTimer);
        waiting.clear();
        themeWatch.disconnect();
        panel.remove();
        style.remove();
        try { window.localStorage.removeItem(STORE); } catch { /* storage blocked: nothing was kept */ }
        delete window.VellumFieldTune;
      },
    };
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
