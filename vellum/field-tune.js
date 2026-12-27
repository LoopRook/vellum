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
// dark apart), the speed (one dial for every look), the card tint, a choice of look (Drift, Flow or a look added from fields/extra/) and, in every look,
// two to ten palette colours (a lamp look draws its first five, or three), with a few palettes made from the page's own brand colours to start from
// (shades of the main one, it with its neighbours, the first two together, all of them together) and, on a page that has Vellum's own brand colours,
// a library of palettes behind "More...", which loads only when it is opened. Choosing a palette never changes the look. Every
// control goes through the engine's setOption and setStyle, so the page changes live, in either mode, with no reload. "Copy settings"
// gives one line, the attributes of the .light-table that differ from the defaults, then the CSS that goes with it (the plain lamps' pair when
// the palette or a strength moved, and any colour strengths), then notes, to paste back to the agent, who writes the line on the element, puts
// the CSS after the page's own blocks and removes the panel (S11). Built from Vellum's own parts (a sheet, mono labels, the control buttons, the range slider, monochrome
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

  // ---- Where the panel's brand colours come from (the one place; the senior lead's ruling, 2026-12-14, on open point 3)
  // VELLUM_BRAND is Vellum's own five brand colours, the --brand-1..5 of styles.css, in order. brand-palette-checks.mjs fails if it stops
  // equalling styles.css. Two jobs: "More..." (the palette library) is offered only on a page whose --brand-1..5 all equal these (the owner's
  // ruling "D", 2026-12-13: the library is Vellum's, so it shows on Vellum's own colours), and BRAND_FROM_PAGE_ONLY below.
  // Leads' choice (DECISIONS 111): the five are a literal here, with a check against styles.css, not a build-generated block (that would edit
  // build.js and the validator, which stage 8 is changing). The owner has not ruled it.
  const VELLUM_BRAND = ['#38bdf8', '#a855f7', '#34d399', '#06b6d4', '#9333ea'];
  // The colours handed to the brand palettes (derive_ramp.js derivePalettes), switched here, by this one constant:
  //   true (built; the owner's ruling, 2026-12-24, DECISIONS 117: "Vellum's colours shouldn't come into play"): only the colours the page itself
  //          sets (brandSet, below). A page that sets none is on Vellum's own brand, and gets all five.
  //   false: all five --brand-1..5 as the page computes them, Vellum's defaults filling the gaps. Kept for the tests, which fail with it.
  const BRAND_FROM_PAGE_ONLY = true;

  // ---- The text Copy settings gives (S11; DECISIONS 113)
  // Pure, so scripts/field-tests/copy-compose-checks.mjs can take these out of this file by name and try every combination in node.
  // Pieces, in this order, and a piece that is empty is left out: the line; the pair, exactly as palette_lamps.js prints it (its own trailing newline
  // trimmed); the colour-strength rules; then one paragraph per note ("Note: ..."), in the order tool notes, the notes that ask for an action
  // (the delete note, the command note), the grey-text note last (DECISIONS 108). A tool note and the grey note end "This note sets nothing."
  const SETS_NOTHING = ' This note sets nothing.';
  const withStop = text => (/[.!?]$/.test(text) ? text : text + '.');
  function composeCopy({ line, pair = '', lamps = '', info = [], acts = [], grey = null }) {
    const head = [line, pair.replace(/\n+$/, ''), lamps].filter(Boolean).join('\n');
    return [head, ...info.map(n => 'Note: ' + withStop(n) + SETS_NOTHING), ...acts.map(n => 'Note: ' + n), ...(grey ? ['Note: ' + withStop(grey) + SETS_NOTHING] : [])].join('\n\n');
  }
  // The leads' choices (DECISIONS 113); the owner let them stand on page 39 (DECISIONS 117).
  const DELETE_PAIR_NOTE = "Delete the page's lamp pair (the two rules marked --lamp-set: palette); the line no longer names a palette.";
  const CANVAS_NOTE = "The pair above is worked out on Vellum's own canvas for one palette; a palette that differs by mode, or a page with its own canvas, is not covered.";
  // The exact command that gives the pair the panel could not work out, built from what the pair depends on (the panel's mirrorInput()):
  // a palette, the mode the page is built in, a strength only where one was pinned, and the fit switch.
  function pairCommand(input) {
    const flags = ['--palette "' + input.palette.join(', ') + '"'];
    if (input.builtIn === 'dark') flags.push('--built-in dark');
    for (const m of ['light', 'dark']) if (typeof input.strength[m] === 'number') flags.push('--strength-' + m + ' ' + String(Number(input.strength[m].toFixed(3))));
    if (input.fit === 0) flags.push('--no-fit');
    return 'node palette_lamps.js ' + flags.join(' ');
  }
  // Path-neutral (S11 fix round 2): the file is named, not a repository path, because the engine folder is vellum/ in the public copy, tools/ in the export
  // and systems/vellum/ in the repository. The agent runs the command from the folder that holds palette_lamps.js (it sits next to field.js).
  const commandNote = input => "The plain lamps could not be worked out in the panel. Run this from the engine folder, the one that holds palette_lamps.js beside field.js, and paste its output after the page's own blocks, replacing any earlier pair: " + pairCommand(input);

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
    const touched = {}; // what the user moved: strength: { light, dark }, speed, sheetTint, palette (array, or null for the page's colours), look
    let look = startLook;
    const settings = () => controller.settings;
    const mode = () => (root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
    const kindOf = name => (infoOf(name) || {}).kind;
    const isPalette = () => kindOf(look) === 'palette';
    // How many palette colours the look in view draws: a palette look all ten, a lamp look its lamps (Drift five, a look without lamps D and E three).
    // The engine's own rule (field.js lampCount); the panel offers no more than this in a lamp look (the owner's Q3, 2026-12-13: "only use palettes up to 5").
    // Leads' choices (DECISIONS 111), not the owner's: the limit 3 for a look without lamps D and E (no shipped look is one), and "Add colour"
    // stopping at the limit (below). The owner ruled only that longer palettes are not offered in Drift.
    const colourLimit = () => (isPalette() ? 10 : ((infoOf(look) || {}).moreLamps ? 5 : 3));
    const attr = name => original.get(name);

    // ---- A drag that may make the engine measure (the built-in mode's strength, speed, a palette colour): live where the measuring is fast, settled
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
    const speedOf = () => clamp(touched.speed ?? num(attr('data-field-speed')) ?? DEFAULT.speed, 0, 1);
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
.vellum-tune-lamp-name { display: inline-flex; align-items: center; gap: var(--space-2); }
.vellum-tune-value { display: inline-flex; align-items: baseline; gap: var(--space-2); }
.vellum-tune .btn.vellum-tune-auto { padding: 2px 8px; }
.vellum-tune-dot { width: 12px; height: 12px; border-radius: 50%; border: 1px solid var(--color-action-border); flex: none; }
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
.vellum-tune-cell[aria-disabled="true"] { opacity: 0.35; cursor: default; }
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
      if (closed) dropSpare(); // hidden with the rows, it would still be there on opening
      else followBrand();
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

    // ---- The pressed button stays where it is on screen when its press changes how many rows the panel has. The panel's scroll is set, at once and
    // never animated, so the button is back where it was before the next frame. When too little is left below to scroll that far, spare space is
    // left under the last row, never more than the button moved or the rows changed, whichever is more. The space goes
    // as soon as nothing needs it: what a scroll takes out of view goes at once (nothing on screen moves), and the rest when the mouse leaves the panel, the focus leaves it (the mouse not being on it), or a press lands
    // outside it. Two things are out of reach, because the panel's size follows its rows: a button that would need a scroll above the top, and a
    // panel that grows upwards in a window tall enough to show all of it.
    const USER_SCROLL_MS = 100; // how long after a wheel or finger movement the user counts as still scrolling: the panel then sets no scroll
    let spare = 0, userScroll = -Infinity, pressed = null;
    const setSpare = px => { spare = Math.max(0, px); body.style.paddingBottom = spare ? spare + 'px' : ''; };
    // Take away the spare space that is out of view, below the panel's edge.
    function trimSpare() {
      const unseen = Math.floor(panel.scrollHeight - panel.clientHeight - panel.scrollTop);
      if (spare && unseen > 0) setSpare(spare - unseen);
    }
    const dropSpare = () => { if (spare) setSpare(0); };
    const contentHeight = () => panel.scrollHeight - spare;
    function holdPressed({ button: held, top, height }) {
      const gone = () => !held.isConnected || !held.getClientRects().length;
      if (gone() || window.performance.now() - userScroll < USER_SCROLL_MS) return;
      const off = () => held.getBoundingClientRect().top - top;
      if (Math.abs(off()) >= 1) {
        const most = spare + Math.ceil(Math.max(Math.abs(off()), Math.abs(contentHeight() - height)));
        panel.scrollTop += off();
        const plain = { spare, scroll: panel.scrollTop, off: Math.abs(off()) };
        // Too little to scroll: the most space there may be, then back what was too much (a panel at the bottom of the window grows upwards with it).
        if (off() >= 1) { setSpare(most); panel.scrollTop += off(); }
        if (off() <= -1 && spare) { setSpare(spare + Math.floor(off())); panel.scrollTop += off(); }
        if (Math.abs(off()) >= plain.off) { setSpare(plain.spare); panel.scrollTop = plain.scroll; } // space that does not help is not left
      }
      trimSpare();
    }
    // A press that began less than REPAINT_MS after the palettes were made again was aimed at what was there before (coming to the panel is what makes
    // them again): it does nothing. It counts from when the pointer went down, or for a key from the click (DECISIONS 117).
    const REPAINT_MS = 500;
    let repainted = -Infinity, down = 0;
    panel.addEventListener('pointerdown', () => { down = window.performance.now(); }, true);
    // Before the button's own handler runs, and after it.
    body.addEventListener('click', event => {
      if ((event.detail ? down : window.performance.now()) - repainted < REPAINT_MS) { event.stopPropagation(); event.preventDefault(); pressed = null; return; }
      const target = event.target.closest('button');
      pressed = target && { button: target, top: target.getBoundingClientRect().top, height: contentHeight() };
    }, true);
    body.addEventListener('click', event => {
      if (pressed) holdPressed(pressed);
      if (pressed && pressed.focus && event.isTrusted && event.detail === 0) showFocus(pressed.focus);
      pressed = null;
    });
    // A key press (a real click with no detail; a script's click() is not one) that moved the focus must leave it where the user can see it. Holding the row can leave the control with the
    // focus past the panel's edge: then the panel scrolls just enough to show it and its focus ring. A mouse press shows no ring and moves nothing more.
    const RING = 4; // px: the ring is 2 px wide, 2 px off the control
    function showFocus(control) {
      if (window.performance.now() - userScroll < USER_SCROLL_MS) return; // as for the hold: nothing scrolls while the user is scrolling
      const top = panel.getBoundingClientRect().top + panel.clientTop, at = control.getBoundingClientRect();
      const below = at.bottom + RING - (top + panel.clientHeight), above = at.top - RING - top;
      if (below > 0) panel.scrollTop += below;
      else if (above < 0) panel.scrollTop += above;
    }
    const userScrolls = () => { userScroll = window.performance.now(); };
    panel.addEventListener('wheel', userScrolls, { passive: true });
    panel.addEventListener('touchmove', userScrolls, { passive: true });
    panel.addEventListener('scroll', () => {
      if (window.performance.now() - userScroll < USER_SCROLL_MS) userScrolls(); // the same scroll, still running
      trimSpare();
    }, { passive: true });
    // A finger "leaves" at every lift, before its click, so only a mouse counts here.
    panel.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') dropSpare(); });
    panel.addEventListener('focusout', event => { if (!panel.contains(event.relatedTarget) && !panel.matches(':hover')) dropSpare(); });
    const pressOutside = event => { if (!panel.contains(event.target)) dropSpare(); };
    doc.addEventListener('pointerdown', pressOutside, true);

    // A labelled slider. `read` returns the value to show; `write` applies a changed value.
    const sliders = [];
    // `reset`, when given, adds an "Auto" button beside the value: it puts the slider back to where the page started (its automatic value,
    // or the page's own), and stays in place, greyed out, while there is nothing to undo, so the row never changes size.
    function slider(id, label, min, max, step, read, write, reset) {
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
      const auto = reset && button('Auto', () => { reset.undo(); sync(); }, { className: 'btn btn-control vellum-tune-auto', 'aria-label': label + ': back to automatic' });
      const shown = auto ? make('span', { className: 'vellum-tune-value' }, auto, out) : out;
      const row = make('div', { className: 'vellum-tune-row' }, make('div', { className: 'vellum-tune-line' }, make('label', { className: 'label', htmlFor: id, text: label }), shown), input);
      const paintAll = auto ? () => { paint(); auto.disabled = !reset.set(); } : paint;
      sliders.push({ paint: paintAll, row, input, label: row.querySelector('label') });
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

    // Strength, speed (one dial, in every look), card tint (off by default, or on at 0.10 and adjustable)
    // "Auto" on a strength forgets the user's value for that mode: the engine goes back to the page's value, or to automatic.
    const strengthReset = m => ({
      set: () => touched.strength?.[m] !== undefined,
      undo: () => {
        flushPending();
        dropMirror();
        if (touched.strength) delete touched.strength[m];
        controller.setOption('strength', { light: touched.strength?.light, dark: touched.strength?.dark });
      },
    });
    const strengthLight = slider('vellum-tune-strength-light', 'Colour strength, light', 0, 2, 0.05, () => strengthOf('light'), value => { (touched.strength ??= {}).light = value; applyStrength('light'); }, strengthReset('light'));
    const strengthDark = slider('vellum-tune-strength-dark', 'Colour strength, dark', 0, 2, 0.05, () => strengthOf('dark'), value => { (touched.strength ??= {}).dark = value; applyStrength('dark'); }, strengthReset('dark'));
    const speedSlider = slider('vellum-tune-speed', 'Speed', 0, 1, 0.01, speedOf, value => { const v = clamp(value, 0, 1); touched.speed = v; setLive('speed', v); });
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
      dropMirror();
      const s = touched.strength || {};
      const value = { light: s.light, dark: s.dark };
      if (m !== followMode()) { setLive('strength', value); return; }
      waiting.delete('strength');
      controller.setOption('strength', value);
    }

    // Each colour's own strength (DECISIONS 104, 107; S10b): one slider per colour a strength reaches, for the mode in view, 0 to 2, starting
    // from the page's own value (1 unless the page sets --lamp-<letter>-strength). A colour's strength is --lamp-<letter>-strength: the supplied
    // colours 1 to 5 in a palette look (one per supplied colour, as many as the palette has, up to five), the lit lamps in a lamp look and on a
    // palette look's own colours. It changes that colour and nothing else: the automatic strength does not measure it (owner, 2026-12-11:
    // "if i'm adjusting one lamp I only want to adjust that one"). Set live through a style element of the panel's own, so the plain lamps
    // and the engine read the same number; Copy settings gives the CSS to keep. The row shows in every look (S10b): the owner saw it as
    // "Each colour" on page 27, in Drift and in Flow on one palette, and Flow drew the strengths from S6 on (DECISIONS 107).
    const LETTERS = ['a', 'b', 'c', 'd', 'e'];
    const lampStyle = make('style', { id: 'vellum-tune-lamp-strengths' });
    doc.head.append(lampStyle);
    const lampLabel = make('span', { className: 'label', id: 'vellum-tune-lamps-label', text: 'Each lamp' });
    const lampRow = make('div', { className: 'vellum-tune-row' }, lampLabel);
    const lampBox = make('div', { className: 'vellum-tune-colours', role: 'group', 'aria-labelledby': 'vellum-tune-lamps-label' });
    lampRow.append(lampBox);
    // The grey-text note (the owner's ruling "B. Let it, and say so", 2026-12-12; DECISIONS 108): one line, the last item of the colour row, when
    // grey text placed on the canvas would read under 4.5 to 1. It sits outside lampBox, which paintLamps empties and refills.
    const greyNote = make('p', { className: 'vellum-tune-note', id: 'vellum-tune-grey-note', 'aria-live': 'polite', hidden: true });
    lampRow.append(greyNote);
    body.append(lampRow);
    let lampSignature = '';
    let lampSliders = [];
    const hexOfRgb = text => {
      const m = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(text || '');
      return m ? '#' + m.slice(1, 4).map(v => Math.round(Number(v)).toString(16).padStart(2, '0')).join('').toUpperCase() : '';
    };
    // The panel's own style sheets (the lamps' strengths above, and the plain lamps' pair below) switched off while the page's own CSS is read,
    // so nothing the panel wrote is ever taken for the page's (S10d).
    const panelSheets = () => [lampStyle, mirror.sheet].filter(Boolean);
    function withPanelSheetsOff(read) {
      const off = panelSheets().filter(s => s.sheet && !s.sheet.disabled);
      for (const s of off) s.sheet.disabled = true;
      try { return read(); } finally { for (const s of off) if (s.sheet) s.sheet.disabled = false; }
    }
    // The lamps of one mode as the page's own CSS has them (every panel rule switched off while reading), through a hidden probe that
    // carries that mode, as the engine reads the other mode.
    function lampsIn(m) {
      const probe = doc.createElement('i');
      probe.dataset.theme = m; // as the engine sets its own probe: a detached element, never the page's data-theme
      probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:0;height:0';
      const swatch = doc.createElement('i');
      probe.append(swatch);
      table.append(probe);
      try {
        return withPanelSheetsOff(() => {
          const css = window.getComputedStyle(probe);
          return LETTERS.map(letter => {
            const opacity = num(css.getPropertyValue('--lamp-' + letter + '-opacity')) || 0;
            swatch.style.color = 'var(--lamp-' + letter + '-color)';
            const own = num(css.getPropertyValue('--lamp-' + letter + '-strength'));
            return { letter, lit: opacity > 0, hex: hexOfRgb(window.getComputedStyle(swatch).color), base: own === undefined ? 1 : clamp(own, 0, 2) };
          });
        });
      } finally {
        probe.remove();
      }
    }
    const lampValue = (m, letter, base) => touched.lamps?.[m]?.[letter] ?? base;
    function writeLampStyle() {
      const rule = (selector, values) => {
        const declarations = Object.entries(values || {}).map(([letter, value]) => '--lamp-' + letter + '-strength: ' + show(value) + ';').join(' ');
        return declarations ? selector + ' { ' + declarations + ' }' : '';
      };
      // Specificity 0,2,0, above the page's :root and [data-theme] blocks; the doubled attribute also reaches the engine's probe for the other mode.
      lampStyle.textContent = [rule(':root:not([data-theme="dark"]), [data-theme="light"][data-theme]', touched.lamps?.light),
        rule('[data-theme="dark"][data-theme]', touched.lamps?.dark)].filter(Boolean).join('\n');
    }
    function setLampStrength(m, letter, value) {
      ((touched.lamps ??= {})[m] ??= {})[letter] = clamp(value, 0, 2);
      writeLampStyle();
      controller.refresh();
    }
    // ---- The plain lamps' pair, live (S10d; DECISIONS 112)
    // The pair of CSS rules palette_lamps.js prints for the palette in view: what the page looks like before the engine starts and wherever it cannot
    // run, and what Copy settings gives an agent (S11: copyText() takes mirror.css as it stands, never works it out again). The panel holds no colour maths of its
    // own: it loads field_fit.js, lamp_strength.js and palette_lamps.js from beside itself and runs pairSteps, the same text the tool and check 4ak run
    // (the window hold is generated into palette_lamps.js by build.js). The pair is written to a style element of the panel's own, both modes at once.
    // Rules: nothing is written until the user has changed something (S11: the palette, a strength, the look, the speed, the tint; an untouched panel adds no element and no pixel); a change
    // clears the sheet at once and the fresh pair replaces it when it is ready, so a stale pair is never shown as current (state "updating" until
    // then); the work waits until the change has settled and runs in slices of about MIRROR_SLICE_MS, handing the thread back between them, because a
    // palette whose lamps overlap needs the hold (measured in a browser, S10d report: library 457 takes 2.3 s in one go).
    const MIRROR_SLICE_MS = 12;
    let destroyed = false;
    const mirror = { sheet: null, state: 'none', key: null, token: 0, started: 0, timer: null, css: '', notes: [], error: '', waiters: [] };
    const setMirrorState = state => {
      mirror.state = state;
      if (mirror.sheet) mirror.sheet.setAttribute('data-mirror', state);
      if (state !== 'updating') for (const done of mirror.waiters.splice(0)) done(state);
    };
    const writeMirror = css => {
      if (!mirror.sheet) { mirror.sheet = make('style', { id: 'vellum-tune-mirror' }); doc.head.append(mirror.sheet); }
      mirror.sheet.textContent = css;
      mirror.sheet.setAttribute('data-mirror', mirror.state);
    };
    // The tool's text with only its two selectors replaced by ones that beat the page's own blocks (specificity 0,2,0, as the lamp strengths' rules above).
    function liveCss(css) {
      const light = ':root, [data-theme="light"] {', dark = '[data-theme="dark"] {';
      if (css.split(light).length !== 2 || css.split(dark).length !== 2) throw new Error('the pair has an unexpected shape, so its selectors were not replaced');
      return css.replace(light, ':root:not([data-theme="dark"]), [data-theme="light"][data-theme] {').replace(dark, '[data-theme="dark"][data-theme] {');
    }
    const mirrorReady = () => (mirror.state === 'updating' ? new Promise(done => mirror.waiters.push(done)) : Promise.resolve(mirror.state));
    let pairLoading = null;
    function loadPair() {
      if (window.VellumPaletteLamps) return Promise.resolve();
      if (pairLoading) return pairLoading;
      if (!base) return Promise.reject(new Error('cannot find palette_lamps.js'));
      const script = file => new Promise((resolve, reject) => {
        const tag = doc.createElement('script');
        tag.src = base + file;
        tag.onload = resolve;
        tag.onerror = () => reject(new Error('could not load ' + tag.src));
        doc.head.append(tag);
      });
      pairLoading = (async () => {
        if (!window.VellumFieldFit) await script('field_fit.js');
        if (!window.VellumLampStrength) await script('lamp_strength.js');
        await script('palette_lamps.js');
        if (!window.VellumPaletteLamps) throw new Error('palette_lamps.js did not set VellumPaletteLamps');
      })().catch(error => { pairLoading = null; throw error; });
      return pairLoading;
    }
    const turn = (() => {
      const channel = typeof window.MessageChannel === 'function' ? new window.MessageChannel() : null;
      const queue = [];
      if (channel) channel.port1.onmessage = () => { const resolve = queue.shift(); if (resolve) resolve(); };
      return () => new Promise(resolve => { if (!channel) { window.setTimeout(resolve, 0); return; } queue.push(resolve); channel.port2.postMessage(0); });
    })();
    // What the pair depends on, or null when nothing is to be written: a palette in view, and the user has changed something.
    const pinnedStrength = m => (touched.strength && touched.strength[m]) ?? attrStrength(m);
    function mirrorInput() {
      const palette = waiting.get('palette') || settings().palette;
      // Any change the user made counts (the leads' ruling 3, S11; DECISIONS 113): the palette, an overall strength, the look, the speed, the card tint or
      // a colour's own strength. A palette page with no pair of its own (the store) then gains one in the copy, and live as 10d does.
      const has = o => Boolean(o) && Object.values(o).some(v => v !== undefined);
      const changed = touched.palette !== undefined || has(touched.strength) || touched.look !== undefined || touched.speed !== undefined
        || touched.sheetTint !== undefined || has(touched.lamps?.light) || has(touched.lamps?.dark);
      if (!palette || palette.length < 2 || !changed) return null;
      return { palette: palette.map(h => String(h).toLowerCase()), builtIn: settings().builtIn === 'dark' ? 'dark' : 'light',
        strength: { light: pinnedStrength('light'), dark: pinnedStrength('dark') }, fit: num(attr('data-field-fit')) === 0 ? 0 : 1 };
    }
    async function runMirror(input, token) {
      try {
        await loadPair();
        if (token !== mirror.token) return;
        mirror.started++;
        const steps = window.VellumPaletteLamps.pairSteps(input.palette, { builtIn: input.builtIn, strength: input.strength, fit: input.fit });
        for (;;) {
          const started = window.performance.now();
          let step;
          do { step = steps.next(); } while (!step.done && window.performance.now() - started < MIRROR_SLICE_MS);
          if (token !== mirror.token) return;
          if (step.done) {
            const pair = step.value;
            const live = liveCss(pair.css);
            mirror.css = pair.css;
            mirror.notes = pair.notes.slice();
            setMirrorState('current');
            writeMirror(live);
            paintMirrorNote();
            return;
          }
          await turn();
          if (token !== mirror.token) return;
        }
      } catch (error) {
        if (token !== mirror.token) return;
        mirror.css = '';
        mirror.notes = [];
        mirror.error = String((error && error.message) || error);
        window.console.warn('Vellum tune: the plain lamps for this palette could not be worked out: ' + mirror.error);
        if (mirror.sheet) mirror.sheet.textContent = '';
        setMirrorState('error');
        paintMirrorNote();
      }
    }
    // Called after every change (sync): starts, restarts or clears the work when what the pair depends on has moved.
    function updateMirror() {
      if (destroyed) return;
      const input = mirrorInput();
      const key = input ? JSON.stringify(input) : null;
      if (key === mirror.key) return;
      mirror.key = key;
      mirror.token++;
      window.clearTimeout(mirror.timer);
      mirror.css = '';
      mirror.notes = [];
      mirror.error = '';
      if (mirror.sheet) mirror.sheet.textContent = '';
      setMirrorState(input ? 'updating' : 'none');
      if (input) { const token = mirror.token; mirror.timer = window.setTimeout(() => runMirror(input, token), SETTLE_MS); }
      paintMirrorNote();
    }
    // The pair taken off the page at once and the work forgotten, but the sheet kept (for the next pair). Called BEFORE the engine is told about a
    // palette or strength change or Reset all: the engine works out its automatic strength from the page's lamps at the moment it is told, and
    // nothing makes it read them again when a sheet is emptied afterwards, so a pair still on the page then would be read as the page's own (S10d
    // diagnosis). It must be followed, in the same turn, by updateMirror() (sync() does it): that starts the new pair, or settles the state at "none".
    // Until then the state reads "updating" and nobody waiting in mirrorReady() is answered, so a waiter only ever hears the final state of the latest
    // change (review of 10d, MEDIUM 1). The key is left unlike any real one so that updateMirror() always goes on to settle the state.
    function dropMirror() {
      mirror.key = undefined;
      mirror.token++;
      window.clearTimeout(mirror.timer);
      mirror.css = '';
      mirror.notes = [];
      mirror.error = '';
      if (mirror.sheet) { mirror.sheet.textContent = ''; mirror.sheet.setAttribute('data-mirror', 'updating'); }
      mirror.state = 'updating';
    }
    function clearMirror() {
      mirror.key = null;
      mirror.token++;
      window.clearTimeout(mirror.timer);
      mirror.css = '';
      mirror.notes = [];
      mirror.error = '';
      if (mirror.sheet) mirror.sheet.remove();
      mirror.sheet = null;
      setMirrorState('none');
    }
    // A page that already carries a pair (its CSS says --lamp-set: palette): the panel cannot take the page's rules away, so "The page's lamps" are
    // that pair's colours. Read once, with every panel sheet off (the page's CSS does not change while the panel is open).
    const pagePair = (() => {
      const probe = doc.createElement('i');
      probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:0;height:0';
      table.append(probe);
      try {
        return withPanelSheetsOff(() => ['light', 'dark'].some(m => {
          probe.dataset.theme = m;
          return window.getComputedStyle(probe).getPropertyValue('--lamp-set').trim() === 'palette';
        }));
      } finally { probe.remove(); }
    })();

    function paintLamps() {
      // One row per colour a strength reaches (S10b, the lead's choice): supplied colours 1 to 5 in a palette look, whether or not that
      // lamp is lit in this mode (a colour's strength steps supplied colour k either way, S6 review LOW 2); the lit lamps in a lamp look and
      // on a palette look's own colours. The label is the prototype's: "Each colour" where a supplied palette is drawn, "Each lamp" otherwise.
      // A supplied palette is drawn by every look (S7 lit the lamp looks from it; 10c shows it in every look): a lamp look's rows are its first colours.
      const drawn = settings().palette || null;
      const m = mode();
      const page = lampsIn(m);
      const lamps = drawn
        ? drawn.slice(0, Math.min(LETTERS.length, isPalette() ? drawn.length : colourLimit(), drawn.length)).map((hex, k) => ({ letter: LETTERS[k], lit: true, hex: hex.toUpperCase(), base: page[k].base }))
        : (isPalette() ? page.filter(l => l.lit) : page);
      lampRow.hidden = false;
      lampLabel.textContent = drawn ? 'Each colour' : 'Each lamp';
      const signature = (drawn ? 'colours|' : 'lamps|') + m + '|' + lamps.map(l => (l.lit ? l.letter + l.hex : '')).join(',');
      if (signature !== lampSignature) {
        lampSignature = signature;
        lampSliders = lamps.filter(l => l.lit).map(l => {
          const id = 'vellum-tune-lamp-' + l.letter;
          const input = make('input', { type: 'range', className: 'range-slider', id, min: 0, max: 2, step: 0.05 });
          const out = make('output', { htmlFor: id });
          const chip = make('span', { className: 'vellum-tune-dot', 'aria-hidden': 'true' });
          chip.style.background = l.hex;
          const name = drawn ? 'Colour ' + (LETTERS.indexOf(l.letter) + 1) : 'Lamp ' + l.letter.toUpperCase();
          const label = make('label', { className: 'label', htmlFor: id, text: name + ' ' + l.hex });
          // A real drag goes through the same path as the API: the value is drawn at once, and sync() repaints this row, updates the
          // grey-text note and re-enables "Reset all" (the strength sliders above do the same, field-tune.js:220-221).
          input.addEventListener('input', () => { setLampStrength(m, l.letter, Number(input.value)); sync(); });
          input.addEventListener('change', flushPending);
          const auto = button('Auto', () => {
            if (touched.lamps?.[m]) delete touched.lamps[m][l.letter];
            writeLampStyle();
            controller.refresh();
            sync();
          }, { className: 'btn btn-control vellum-tune-auto', 'aria-label': name + ': back to the page\'s own strength' });
          return { letter: l.letter, input, out, auto, row: make('div', { className: 'vellum-tune-row' }, make('div', { className: 'vellum-tune-line' }, make('span', { className: 'vellum-tune-lamp-name' }, chip, label), make('span', { className: 'vellum-tune-value' }, auto, out)), input) };
        });
        lampBox.replaceChildren(...lampSliders.map(s => s.row));
        if (!lampSliders.length) lampBox.append(make('p', { className: 'vellum-tune-note', text: 'No lamp is lit in this mode.' }));
      }
      for (const s of lampSliders) {
        const value = clamp(lampValue(m, s.letter, lamps.find(l => l.letter === s.letter).base), 0, 2);
        s.input.value = String(value);
        s.out.textContent = show(value);
        s.input.style.setProperty('--range-progress', (value / 2) * 100 + '%');
        s.auto.disabled = touched.lamps?.[m]?.[s.letter] === undefined;
      }
    }
    // The CSS for Copy settings: for every lamp moved in either mode, its value in both modes, so a light-only change does not reach dark
    // through :root. Empty when nothing differs from the page.
    function lampCss() {
      const moved = LETTERS.filter(letter => ['light', 'dark'].some(m => touched.lamps?.[m]?.[letter] !== undefined));
      if (!moved.length) return '';
      const page = { light: lampsIn('light'), dark: lampsIn('dark') };
      const keep = moved.filter(letter => ['light', 'dark'].some(m => {
        const base = page[m].find(l => l.letter === letter).base;
        return !same(lampValue(m, letter, base), base);
      }));
      if (!keep.length) return '';
      const block = (selector, m) => selector + ' { ' + keep.map(letter => '--lamp-' + letter + '-strength: '
        + show(lampValue(m, letter, page[m].find(l => l.letter === letter).base)) + ';').join(' ') + ' }';
      // Dark's rule sits in @media screen, as the pair's dark rule does and as every dark rule of a page must (GRAMMAR 2.11: paper prints as light), so
      // one paste rule covers all copied CSS (S11 fix round 2).
      return [block(':root, [data-theme="light"]', 'light'), '@media screen {', '  ' + block('[data-theme="dark"]', 'dark'), '}'].join('\n');
    }

    // ---- The grey-text note (the owner's ruling, 2026-12-12; DECISIONS 108)
    // The sentence the owner saw on the page they ruled on, less that page's "Mock: ".
    const GREY_TEXT = mode => 'Grey text on the canvas may be hard to read at this strength (' + mode + ').';
    // The lead's wording (2026-12-12) for a device that cannot measure: silence would read as "grey text is fine". The lead's, not the owner's.
    const GREY_UNCHECKED = 'Grey text on the canvas could not be checked on this device.';
    let greyNow = null; // the engine's last reading: { light, dark }, or null
    // What the panel and Copy settings say about a reading: null when there is nothing to say.
    function greySentence(result) {
      if (!result) return null;
      const under = ['light', 'dark'].filter(m => result[m] && result[m].under);
      if (under.length) return GREY_TEXT(under.length === 2 ? 'light and dark' : under[0]);
      return ['light', 'dark'].some(m => !result[m] || result[m].lowest === null) ? GREY_UNCHECKED : null;
    }
    function paintGreyNote() {
      const sentence = greySentence(greyNow);
      greyNote.textContent = sentence || '';
      greyNote.hidden = !sentence;
    }
    // Ask the engine now (it measures only when asked, so a page without the panel pays nothing), and show what it says.
    function updateGreyNote() {
      greyNow = controller.greyCheck ? controller.greyCheck() : null;
      paintGreyNote();
    }

    // Palette colours (Flow)
    const paletteRow = make('div', { className: 'vellum-tune-row' }, make('span', { className: 'label', id: 'vellum-tune-palette-label', text: 'Palette colours' }));
    const colourList = make('div', { className: 'vellum-tune-colours', role: 'group', 'aria-labelledby': 'vellum-tune-palette-label' });
    const paletteNote = make('p', { className: 'vellum-tune-note', id: 'vellum-tune-palette-note' });
    const addColour = button('Add colour', () => {
      // With no palette yet, the first press only starts one, from the colours drawn now.
      if (!settings().palette) { setPalette(currentPalette()); return; }
      const list = currentPalette();
      // The leads' choice (DECISIONS 111), which the owner let stand (117): "Add colour" stops at the look's limit (five in Drift).
      if (list.length >= colourLimit()) return;
      const first = list[0], last = list[list.length - 1];
      const mix = [1, 3, 5].map(i => Math.round((parseInt(first.slice(i, i + 2), 16) + parseInt(last.slice(i, i + 2), 16)) / 2).toString(16).padStart(2, '0')).join('');
      setPalette([...list, '#' + mix]);
    });
    const usePage = button("Use the page's colours", () => setPalette(null));
    paletteRow.append(colourList, paletteNote, make('div', { className: 'vellum-tune-group' }, addColour, usePage));
    body.append(paletteRow);

    // Where a palette of the user's own starts: the colours of the lamps lit now, which is what Flow draws from when the page gives it none;
    // failing that the page's brand colours, then shades of its one colour; failing that two neutral ones.
    const lampSeeds = () => withPanelSheetsOff(() => {
      const cs = window.getComputedStyle(table);
      const out = [];
      for (const letter of 'abcde') {
        const colour = cs.getPropertyValue('--lamp-' + letter + '-color').trim().toLowerCase();
        if (Number(cs.getPropertyValue('--lamp-' + letter + '-opacity')) > 0 && /^#[0-9a-f]{6}$/.test(colour) && !out.includes(colour)) out.push(colour);
      }
      return out;
    });
    // Which of --brand-1..5 the page itself sets: the engine's answer (field.js brandSet, DECISIONS 117), the one its default background is filled from (118).
    const SLOTS = [1, 2, 3, 4, 5];
    const brandIn = (style, i) => style.getPropertyValue('--brand-' + i).trim().toLowerCase();
    const brandSet = () => Field.brandSet(table);
    // The brand colours the palettes are made from, lower case, repeats dropped. See BRAND_FROM_PAGE_ONLY at the top. A page whose own colours are all
    // in a form the ramp tool does not read (--brand-<n> is a 6-digit hex) gets none: never Vellum's in their place.
    const brandSeeds = () => {
      const computed = window.getComputedStyle(table);
      const page = BRAND_FROM_PAGE_ONLY ? brandSet() : [];
      if (!page) return [];
      return [...new Set((page.length ? page : SLOTS).map(i => brandIn(computed, i)).filter(v => /^#[0-9a-f]{6}$/.test(v)))];
    };
    // True when the page is on Vellum's own brand colours (the library of palettes is Vellum's, so it is offered only then; owner, 2026-12-13).
    const brandIsDefault = () => {
      const computed = window.getComputedStyle(table);
      return SLOTS.every(i => brandIn(computed, i) === VELLUM_BRAND[i - 1]) && (!BRAND_FROM_PAGE_ONLY || brandSet()?.length === 0);
    };
    // The palette the user sees: the engine's own supplied palette (hex), else a starting one. On a page with a brand of its own the
    // engine has filled the lamps the page left unset from that brand (DECISIONS 118), so this starts from what is showing. Any of Vellum's that is
    // still there, where the engine could not tell whose a colour is, is left out (117).
    const currentPalette = () => {
      const supplied = settings().palette;
      if (supplied) return supplied.map(h => h.toLowerCase());
      const brand = brandSeeds();
      const lamps = lampSeeds().filter(hex => brand.includes(hex) || !VELLUM_BRAND.includes(hex));
      for (const seeds of [lamps, brand]) if (seeds.length >= 2) return seeds;
      const made = brandChips().find(chip => chip.list);
      return made ? [...made.list] : ['#4f8cff', '#ff8a4f'];
    };
    function setPalette(list) {
      flushPending();
      dropMirror();
      touched.palette = list;
      if (list === null && table.hasAttribute('data-field-palette')) table.removeAttribute('data-field-palette');
      controller.setOption('palette', list);
      sync();
    }
    // The rows are made again when their number changes, so the pressed Remove is gone. The one now in its row (the row above, after the last) takes its
    // place: it is held where the pressed one was (holdPressed) and has the focus. At two colours no Remove works, so the focus goes to "Add colour";
    // the row is still what is held, so that a second press in the same place does not add a colour.
    function afterRemove(index) {
      const rows = colourList.children;
      const next = rows[Math.min(index, rows.length - 1)].querySelector('button');
      if (pressed) pressed.button = next;
      handedTo = next.disabled ? addColour : next;
      handedTo.focus({ preventScroll: true });
      if (pressed) pressed.focus = handedTo;
    }
    // A key still held down from that press repeats on the control the focus was moved to: held Enter would go on removing, then add colours back. The
    // repeats do nothing there; a new press of the key works.
    let handedTo = null;
    panel.addEventListener('keydown', event => {
      if (!event.repeat) handedTo = null;
      else if (event.target === handedTo && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
    }, true);
    function paintPalette() {
      const supplied = settings().palette;
      // The palette row shows in every look (10c; the owner: "I would expect drift, flow, and all 60 or wahtever styles to be fairly the same").
      paletteRow.hidden = false;
      if (!supplied) {
        colourList.replaceChildren();
        paletteNote.textContent = ((infoOf(look) || {}).label || look) + " is using the page's own colours.";
        paletteNote.hidden = false;
        addColour.textContent = 'Choose my own colours';
        usePage.hidden = true;
        return;
      }
      const list = (waiting.get('palette') || supplied).map(h => h.toLowerCase());
      // A palette longer than the look draws (made in Flow, then Drift chosen): the engine draws its first colours and says so in the console;
      // the panel says it in one line too (the leads' choice, 2026-12-14; the owner let it stand on page 39, DECISIONS 117).
      const limit = colourLimit();
      paletteNote.hidden = list.length <= limit;
      paletteNote.textContent = list.length > limit ? (((infoOf(look) || {}).label || look) + ' draws the first ' + limit + ' colours.') : '';
      addColour.textContent = 'Add colour';
      usePage.hidden = false;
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
          picker.addEventListener('input', () => { const next = [...(waiting.get('palette') || currentPalette())]; next[index] = picker.value.toLowerCase(); touched.palette = next; dropMirror(); setLive('palette', next); updateMirror(); paintMirrorNote(); text.textContent = picker.value; });
          // On fast GPUs setLive() applies immediately without queuing, so change still calls sync() to refresh auto strength and chips.
          picker.addEventListener('change', () => { if (waiting.size) flushPending(); else sync(); });
          const remove = button('Remove', () => { const next = currentPalette(); next.splice(index, 1); setPalette(next); afterRemove(index); }, { 'aria-label': 'Remove palette colour ' + (index + 1) });
          remove.disabled = list.length <= 2;
          colourList.append(make('div', { className: 'vellum-tune-colour' }, picker, text, remove));
        });
      }
      addColour.disabled = list.length >= limit;
    }

    // ---- Palettes made from the page's own brand colours, and the library behind "More..." (the owner's idea, 2026-12-07; the recipes are the lead's; DECISIONS 086)
    // The three recipes (shades of the main colour, it with a cooler and a warmer neighbour, and the first two brand colours
    // together) now live in derive_ramp.js as derivePalettes, so an agent gets the same palettes without a browser. The brand
    // colours are --brand-1 ... --brand-5 as the page declares them. Until derive_ramp.js has loaded, only "The page's lamps"
    // is offered; loadRamp() rebuilds the chips when it arrives. If the tool never loads (no base, a failed script, or an older
    // copy without derivePalettes), the brand-colour chips never appear and the console says why once.
    function brandChips() {
      const ramp = window.VellumRamp;
      const brand = brandSeeds();
      const list = ramp && typeof ramp.derivePalettes === 'function' && brand.length
        ? ramp.derivePalettes(brand).map(p => ({ id: p.id, label: p.label, list: p.colours, ...(p.opposite === undefined ? {} : { opposite: p.opposite }) }))
        : [];
      list.push({ id: 'lamps', label: "The page's lamps", list: null });
      return list;
    }
    const swatchOf = list => make('span', { className: 'vellum-tune-swatch', 'aria-hidden': 'true' }, ...list.map(hex => { const cell = make('i'); cell.style.background = hex; return cell; }));
    // Choosing a palette sets the page's palette and leaves the look alone (10a; the owner: "choosing a palette changes the colours and the look
    // stays"). The name stays on the API because tests and agents call it.
    function usePalette(list) { setPalette(list); }
    const samePalette = (a, b) => (a === null || b === null ? a === b : a.length === b.length && a.every((hex, i) => hex.toLowerCase() === b[i].toLowerCase()));
    const chipRow = make('div', { className: 'vellum-tune-row' }, make('span', { className: 'label', id: 'vellum-tune-chips-label', text: 'Palettes to try' }));
    const chipList = make('div', { className: 'vellum-tune-chips', role: 'group', 'aria-labelledby': 'vellum-tune-chips-label' });
    const chipNote = make('p', { className: 'vellum-tune-note', hidden: true, id: 'vellum-tune-chip-note' });
    const moreButton = button('More\u2026', () => toggleMore(), { 'aria-expanded': 'false', 'aria-controls': 'vellum-tune-more' });
    const moreGrid = make('div', { className: 'vellum-tune-more', id: 'vellum-tune-more', role: 'group', 'aria-label': 'Palette library', hidden: true });
    const moreGroup = make('div', { className: 'vellum-tune-group' }, moreButton);
    // Two lines about the plain lamps (S10d). The pair note is the leads' choice (DECISIONS 112, its last sentence 115), not the owner's: a page
    // that already carries its own lamp pair keeps it when the user picks "The page's lamps", because the panel cannot remove the page's CSS.
    const pairNote = make('p', { className: 'vellum-tune-note', hidden: true, id: 'vellum-tune-pair-note' });
    const mirrorNote = make('p', { className: 'vellum-tune-note', hidden: true, id: 'vellum-tune-mirror-note' });
    function paintMirrorNote() {
      const showPair = pagePair && !settings().palette;
      pairNote.hidden = !showPair;
      pairNote.textContent = showPair ? 'This page carries its own lamp pair, so "The page\'s lamps" are that pair. Delete the pair from the page to go back to the lamps it had.' : '';
      mirrorNote.hidden = mirror.state !== 'error';
      mirrorNote.textContent = mirror.state === 'error' ? 'The plain lamps could not be worked out.' : '';
    }
    chipRow.append(chipList, chipNote, pairNote, mirrorNote, moreGroup, moreGrid);
    body.append(chipRow);
    let chips = [];
    const chipButtons = new Map();
    let brandKey = '', brandSeen = '';
    // Cheap to read, for the watcher: the five values and the inline ones. A script may write the root's style on every frame.
    const brandSigns = () => { const computed = window.getComputedStyle(table); return SLOTS.map(i => brandIn(computed, i) + brandIn(root.style, i)).join(); };
    const brandNow = () => { const computed = window.getComputedStyle(table); return SLOTS.map(i => brandIn(computed, i)) + '|' + brandSet(); };
    function buildChips() {
      chips = brandChips();
      brandKey = brandNow();
      brandSeen = brandSigns();
      chipList.replaceChildren();
      chipButtons.clear();
      for (const chip of chips) {
        const b = button('', () => { if (!followBrand()) usePalette(chip.list); }, { 'aria-pressed': 'false' });
        b.classList.add('vellum-tune-chip');
        if (chip.list) b.append(swatchOf(chip.list));
        b.append(make('span', { text: chip.label }));
        chipButtons.set(chip.id, b);
        chipList.append(b);
      }
      const pair = chips.find(chip => chip.id === 'pair');
      chipNote.hidden = !(pair && pair.opposite);
      chipNote.textContent = pair && pair.opposite ? 'Opposite colours go a little grey where they meet.' : '';
      // The library is Vellum's own palettes: offered only while the page's brand colours are Vellum's (owner, 2026-12-13, "D"). A page with its own
      // brand colours gets the palettes made from them and no "More...".
      const offered = brandIsDefault();
      moreGroup.hidden = !offered;
      if (!offered) closeMore();
    }
    // A page can set its brand after the panel started. It is read again when the root's attributes or the head change, when the pointer or the focus comes
    // to the panel, when the panel opens, and before a palette or "More..." does what it was pressed for. True when it had changed: the palettes are made
    // again, and what was pressed, made from the old brand, is not applied (DECISIONS 117). The focus goes to the first palette if its control has gone.
    function followBrand() {
      if (brandNow() === brandKey) return false;
      const at = doc.activeElement, inPanel = panel.contains(at);
      buildChips();
      sync();
      repainted = window.performance.now();
      if (inPanel && !at.getClientRects().length) { handedTo = chipList.firstChild; handedTo.focus({ preventScroll: true }); } // a key still held does nothing there
      return true;
    }
    panel.addEventListener('pointerenter', followBrand);
    panel.addEventListener('focusin', event => { if (!panel.contains(event.relatedTarget) && !chipList.contains(event.target)) followBrand(); });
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
        // A palette longer than the look draws is greyed out and does nothing (aria-disabled, not hidden, so the grid never jumps; paintChips sets it).
        cell.addEventListener('click', () => { if (!followBrand() && cell.getAttribute('aria-disabled') !== 'true') usePalette(colours.map(hex => hex.toLowerCase())); });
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
    function closeMore() { moreGrid.hidden = true; moreButton.setAttribute('aria-expanded', 'false'); moreButton.textContent = 'More\u2026'; }
    async function toggleMore() {
      if (followBrand()) return;
      if (!moreGrid.hidden) { closeMore(); return; }
      try { buildLibraryOnce(await loadLibrary()); } catch (error) { status.textContent = String(error.message); return; }
      if (moreGroup.hidden) return; // the brand changed while it loaded
      moreGrid.hidden = false;
      moreButton.setAttribute('aria-expanded', 'true');
      moreButton.textContent = 'Fewer';
      paintChips();
    }
    const buildLibraryOnce = list => { if (!libraryCells.length) buildLibrary(list); };
    function paintChips() {
      const current = settings().palette;
      for (const chip of chips) {
        const on = chip.list === null ? current === null : current !== null && samePalette(chip.list, current);
        const b = chipButtons.get(chip.id);
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      }
      const limit = colourLimit();
      libraryCells.forEach((cell, i) => {
        const on = current !== null && samePalette(library[i], current);
        if (cell.getAttribute('aria-pressed') !== String(on)) cell.setAttribute('aria-pressed', String(on));
        const off = library[i].length > limit;
        if (cell.getAttribute('aria-disabled') !== String(off)) cell.setAttribute('aria-disabled', String(off));
      });
    }
    // Why the brand-colour palettes are missing, or null when they are not (and while the script is still on its way).
    // Kept pure so the Node check can try every case without a browser.
    function paletteToolWarning(brandCount, hasBase, ramp, loadFailed) {
      if (!brandCount) return null;
      if (ramp && typeof ramp.derivePalettes === 'function') return null;
      if (ramp) return 'Vellum tune: the derive_ramp.js on this page is an older copy without derivePalettes, so the palettes made from the brand colours are not offered. Replace it with the current file.';
      if (loadFailed || !hasBase) return 'Vellum tune: derive_ramp.js could not be loaded, so the palettes made from the brand colours are not offered. Load derive_ramp.js before field-tune.js.';
      return null;
    }
    // The ramp tool sits beside this file; the chips that need it appear when it has loaded.
    let rampWarned = false;
    const warnMissingPaletteTool = loadFailed => {
      if (rampWarned) return;
      const message = paletteToolWarning(brandSeeds().length, Boolean(base), window.VellumRamp, loadFailed);
      if (!message) return;
      rampWarned = true;
      window.console.warn(message);
    };
    function loadRamp() {
      buildChips();
      if (window.VellumRamp) { warnMissingPaletteTool(false); return; }
      if (!base) { warnMissingPaletteTool(false); return; }
      const tag = doc.createElement('script');
      tag.src = base + 'derive_ramp.js';
      tag.onload = () => { buildChips(); sync(); warnMissingPaletteTool(false); };
      tag.onerror = () => warnMissingPaletteTool(true);
      doc.head.append(tag);
    }

    // Copy settings
    const status = make('p', { className: 'vellum-tune-note', role: 'status' });
    const output = make('textarea', { readOnly: true, rows: 4, id: 'vellum-tune-line', hidden: true, 'aria-label': 'The settings line to paste back' });
    // True when the line names a palette (the user's, or the page's own attribute).
    const lineHasPalette = () => (touched.palette !== undefined ? Boolean(touched.palette) : original.has('data-field-palette'));
    // The text Copy settings gives (S11; DECISIONS 113): the line, the pair the panel shows (mirror.css, never worked out again here), the colour
    // strengths, the notes. It waits first for anything still settling, so every piece reads one settled state and a change made during the wait is in
    // the text. mirrorReady() answers only with the final state of the latest change (N10l), so the loop below ends when the pair is current or in error.
    let copiesWaiting = 0;
    async function copyText() {
      flushPending();
      if (waiting.size || mirror.state === 'updating') {
        const WAITING = 'Working out the plain lamps…'; // the leads' wording (DECISIONS 113)
        status.textContent = WAITING;
        copiesWaiting++;
        // The status is the wait's own: when the last waiting call settles it is cleared (S11 review LOW 4), so a direct copyText() call leaves
        // nothing stale behind. The button writes its own status ("Copied...") after that.
        try { while (!destroyed && (waiting.size || mirror.state === 'updating')) { await mirrorReady(); flushPending(); } }
        finally { if (--copiesWaiting === 0 && status.textContent === WAITING) status.textContent = ''; }
      }
      const attributes = line();
      const given = mirror.state === 'current';
      const info = given ? [...mirror.notes, CANVAS_NOTE] : [];
      const acts = [];
      const input = mirror.state === 'error' ? mirrorInput() : null;
      if (input) acts.push(commandNote(input)); // the pair could not be worked out: no pair is given, the command for it is
      if (pagePair && !lineHasPalette()) acts.push(DELETE_PAIR_NOTE); // the panel showed the page's own pair as "The page's lamps"; the line names no palette
      updateGreyNote();
      return composeCopy({ line: attributes, pair: given ? mirror.css : '', lamps: lampCss(), info, acts, grey: greySentence(greyNow) });
    }
    // A press while an earlier press is still waiting supersedes it: the latest press writes.
    let copyPress = 0;
    const copy = button('Copy settings', async () => {
      const press = ++copyPress;
      const text = await copyText();
      if (press !== copyPress || destroyed) return;
      output.hidden = false;
      output.value = text;
      let copied = false;
      try { await window.navigator.clipboard.writeText(text); copied = true; } catch { /* no clipboard here: the line stays in the box to copy by hand */ }
      if (!copied) { output.focus(); output.select(); try { copied = doc.execCommand('copy'); } catch { copied = false; } }
      status.textContent = copied ? 'Copied. Paste it back to the agent.' : 'Select the line above and copy it, then paste it back to the agent.';
    });
    // Reset all: everything back to how the page started, without a reload (the table's own attributes, the look, every value).
    const resetAll = button('Reset all', () => {
      window.clearTimeout(settleTimer);
      waiting.clear();
      for (const a of [...table.attributes]) if ((a.name === 'data-field' || a.name.startsWith('data-field-')) && !original.has(a.name)) table.removeAttribute(a.name);
      for (const [name, value] of original) if (table.getAttribute(name) !== value) table.setAttribute(name, value);
      for (const key of Object.keys(touched)) delete touched[key];
      dropMirror();
      writeLampStyle();
      for (const name of ['strength', 'speed', 'palette', 'sheetTint']) controller.setOption(name, null);
      if (look !== startLook) { look = startLook; controller.setStyle(startLook); }
      controller.refresh();
      output.hidden = true;
      status.textContent = 'Back to how the page started.';
      sync();
    }, { 'aria-label': 'Reset all: back to how the page started' });
    body.append(make('div', { className: 'vellum-tune-row' }, make('div', { className: 'vellum-tune-group' }, copy, resetAll), output, status));

    // ---- Look change
    // Choosing the look already showing changes nothing, so it is not a change of the user's: no pair is written and "Reset all" stays off.
    async function chooseLook(name) {
      if (name === look) return;
      flushPending();
      try { await loadLook(name); } catch (error) { status.textContent = String(error.message); return; }
      look = name;
      touched.look = name;
      controller.setStyle(name);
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
      const managed = new Set(['data-field', 'data-field-strength', 'data-field-strength-light', 'data-field-strength-dark', 'data-field-speed',
        'data-field-sheet-tint', 'data-field-sheet-tint-light', 'data-field-sheet-tint-dark', 'data-field-palette',
        // Removed settings: never carry a retired data-field-fit-mode (owner, 2026-12-10) or data-field-pace (Flow's own clock, gone with
        // DECISIONS 106: the engine ignores it, so it is dropped here too) forward in Copy settings.
        'data-field-fit-mode', 'data-field-pace']);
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
      // The automatic value of the mode that follows (DECISIONS 090, 093, 109): written only when the user dragged it or the page's own attribute set
      // it, in every look, with or without a palette (the owner's Q6 A, DECISIONS 109; S11). Left out, the pick is worked out on the page the line is
      // pasted on, from its own lamps, which travel with that page. Until S11, Flow on the page's own colours wrote the dark shown (090's review M1);
      // that rule ended here, because under it a look switch on the built page could no longer move dark, which Q6 A rules out.
      for (const m of ['light', 'dark']) {
        const value = strengthOf(m);
        const set = ((touched.strength && touched.strength[m]) ?? attrStrength(m)) !== undefined;
        // A strength somebody set is always written (S11 review LOW 1): in the mode that follows, and in the mode the page was built in, even when it
        // equals the look's own number now, because another look's number may differ and a look switch on the built page must keep it.
        const explicit = set;
        if (explicit || !same(value, styleStrength(m))) out.set('data-field-strength-' + m, show(value));
      }
      if (!same(speedOf(), DEFAULT.speed)) out.set('data-field-speed', show(speedOf()));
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
      // The palette stays in the line whichever look is showing: Drift lights its lamps from it too (S7), and the user may switch looks on the
      // built page, so the line must not lose their colours (round D review, L4).
      if (touched.palette !== undefined) { if (touched.palette) out.set('data-field-palette', touched.palette.join(', ')); }
      else if (original.has('data-field-palette')) out.set('data-field-palette', original.get('data-field-palette'));
      return [...out].map(([name, value]) => (value === '' ? name : name + '="' + escapeAttr(value) + '"')).join(' ');
    }

    // Repaint every control from the engine's resolved values.
    function sync() {
      if (destroyed) return;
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
      paintLamps();
      updateGreyNote();
      updateMirror();
      paintMirrorNote();
      resetAll.disabled = !Object.keys(touched).some(key => key !== 'lamps') && !LETTERS.some(letter => ['light', 'dark'].some(m => touched.lamps?.[m]?.[letter] !== undefined));
    }
    // The page's own toggle changes the mode too; keep the panel in step.
    const themeWatch = new window.MutationObserver(sync);
    themeWatch.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    const brandWatch = new window.MutationObserver(changes => {
      if (changes.some(change => change.type === 'childList') || brandSigns() !== brandSeen) { brandSeen = brandSigns(); followBrand(); }
    });
    brandWatch.observe(root, { attributes: true, attributeFilter: ['style', 'class', 'data-theme'] });
    brandWatch.observe(doc.head, { childList: true });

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
      // Each lamp (DECISIONS 104): set one lamp's own strength in a mode, as its slider does, and the CSS Copy settings adds for them.
      setLampStrength(m, letter, value) { setLampStrength(m, letter, value); sync(); }, lampCss,
      // The grey-text note (DECISIONS 108): its text, or null when there is nothing to say.
      get greyNote() { return greyNote.hidden ? null : greyNote.textContent; },
      // The engine's last grey-text reading, per mode: { light, dark } of { lowest, under, reason, ms }.
      get greyText() { return greyNow; },
      // The palette chips made from the page's brand colours now: [{ id, label, list (hex, or null for the page's lamps), opposite? }].
      // Builds the chips again from the page's brand colours as they are now (the panel also follows a change by itself: followBrand).
      refreshChips() { buildChips(); sync(); },
      get chips() { return chips.map(chip => ({ ...chip, list: chip.list && [...chip.list] })); },
      // The plain lamps' pair (S10d): { state: 'none' | 'updating' | 'current' | 'error', css, notes, error }. css is the tool's exact text, and only
      // while the state is "current"; mirrorReady() answers when the pair is no longer being worked out.
      get mirror() { return { state: mirror.state, css: mirror.state === 'current' ? mirror.css : '', notes: [...mirror.notes], error: mirror.error, started: mirror.started }; },
      mirrorCss() { return mirror.state === 'current' ? mirror.css : ''; },
      // The page's own lamps in a mode, and the colours of the lamps lit now, read with every panel sheet off (for tests and the agent).
      pageLamps: lampsIn, lampSeeds,
      mirrorReady,
      // The text Copy settings gives, as a promise of the text (the button calls this same function): the line, the pair, the colour strengths, the
      // notes (S11). It waits for anything still settling first. Tests need no clipboard.
      copyText,
      // Sends a change that is waiting to settle (see setLive) now.
      flush: flushPending,
      // Takes the panel away and leaves nothing of it behind: the observer is disconnected and its saved place is removed.
      destroy() {
        destroyed = true;
        window.clearTimeout(settleTimer);
        waiting.clear();
        clearMirror();
        themeWatch.disconnect();
        brandWatch.disconnect();
        doc.removeEventListener('pointerdown', pressOutside, true);
        panel.remove();
        style.remove();
        lampStyle.remove();
        controller.refresh();
        try { window.localStorage.removeItem(STORE); } catch { /* storage blocked: nothing was kept */ }
        delete window.VellumFieldTune;
      },
    };
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
