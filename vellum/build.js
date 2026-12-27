#!/usr/bin/env node
/**
 * Vellum — system build.
 *
 * Every generated artifact in the system comes from here, so nothing can drift.
 *
 * From ../spec/tokens.json (W3C DTCG, the one source of truth):
 *   1. the custom-property block inside styles.css, between the GENERATED:TOKENS
 *      markers, and the light table's lamp layers, between the GENERATED:LAMPS
 *      markers (DECISIONS 064)
 *   2. tokens.generated.js — the same values as data, so the workbench cards can
 *      render swatches and scales without hardcoding a single literal
 *
 * From the @dsCard and @dsExample markers on the files themselves:
 *   3. _ds_manifest.json — the card index Claude Design ingests
 *   4. the workbench sidebar in index.html
 *
 * And, from all of the above, as the last step of a run (not part of generate()):
 *   5. dist/design-system/project/ — the Design System Artifact layout, written by
 *      export_design_system.js into a git-ignored folder; check 4t-export guards it
 *
 * Hand-written CSS below the styles.css END marker is never touched.
 * Run this after editing tokens.json or any @dsCard / @dsExample marker.
 *
 * Generation and writing are separate. generate() computes every output in
 * memory and touches nothing; running this file writes what it computed. The
 * validator calls generate() and compares the result with what is on disk
 * (check 4t), which is the only thing that proves the shipped files were built
 * from the CURRENT tokens rather than from whatever they said last time.
 *
 * CSS custom-property names are derived mechanically from token paths:
 *   semantic.color.text-primary  ->  --color-text-primary
 *   semantic.radius.pill         ->  --radius-pill
 *   primitive.color.neutral.500  ->  --color-neutral-500
 * so a name can always be recovered from a path and vice versa.
 */

const fs = require('fs');
const path = require('path');

const DS_DIR = __dirname;
const TOKENS_PATH = path.join(DS_DIR, '..', 'spec', 'tokens.json');
const STYLES_PATH = path.join(DS_DIR, 'styles.css');
const GENERATED_JS_PATH = path.join(DS_DIR, 'tokens.generated.js');
const MANIFEST_PATH = path.join(DS_DIR, '_ds_manifest.json');
const INDEX_PATH = path.join(DS_DIR, 'index.html');
const FIELD_PATH = path.join(DS_DIR, 'field.js');
const LAMP_TOOL_PATH = path.join(DS_DIR, 'lamp_strength.js');
const FIT_PATH = path.join(DS_DIR, 'field_fit.js');
const PALETTE_LAMPS_PATH = path.join(DS_DIR, 'palette_lamps.js');
const RAMP_PATH = path.join(DS_DIR, 'derive_ramp.js');

const MODE_EXT = 'design.vellum.mode';
const START = '/* GENERATED:TOKENS:START';
const END = '/* GENERATED:TOKENS:END */';
const NAV_START = '<!-- GENERATED:NAV:START -->';
const NAV_END = '<!-- GENERATED:NAV:END -->';
const LAMPS_START = '/* GENERATED:LAMPS:START';
const LAMPS_END = '/* GENERATED:LAMPS:END */';
const LAMPSTRENGTH_START = '/* GENERATED:LAMPSTRENGTH:START';
const LAMPSTRENGTH_END = '/* GENERATED:LAMPSTRENGTH:END */';
const STATUSSOLVE_START = '/* GENERATED:STATUSSOLVE:START';
const STATUSSOLVE_END = '/* GENERATED:STATUSSOLVE:END */';
const CAP_START = '/* GENERATED:FIELDCAP:START';
const BRANDFILL_START = '/* GENERATED:BRANDFILL:START', BRANDFILL_END = '/* GENERATED:BRANDFILL:END */';
const CAP_END = '/* GENERATED:FIELDCAP:END */';
const FIT_START = '/* GENERATED:FIT:START';
const FIT_END = '/* GENERATED:FIT:END */';
const LAMPWINDOW_START = '/* GENERATED:LAMPWINDOW:START';
const LAMPWINDOW_END = '/* GENERATED:LAMPWINDOW:END */';
// Not generated: these two comments in field.js say where the palette-fit section the fit module copies begins and ends.
const FITCOPY_START = '/* FITCOPY:START';
const FITCOPY_END = '/* FITCOPY:END */';

const keys = (o) => Object.keys(o).filter((k) => !k.startsWith('$'));
const isToken = (v) => v && typeof v === 'object' && !Array.isArray(v) && '$value' in v;

/** A build failure. main() prints it exactly as the build always has; generate() only throws it. */
class BuildError extends Error {
  constructor(headline, details = []) {
    super([headline, ...details].join('\n'));
    this.headline = headline;
    this.details = details;
  }
}

/* ---------------------------------------------------------------- flatten */

function flatten(tree) {
  const out = {};
  (function walk(node, prefix, inheritedType) {
    const type = node.$type || inheritedType;
    for (const key of keys(node)) {
      const value = node[key];
      const p = prefix ? `${prefix}.${key}` : key;
      if (isToken(value)) {
        out[p] = { ...value, $type: value.$type || type };
      } else if (value && typeof value === 'object') {
        walk(value, p, type);
      }
    }
  })(tree, '', undefined);
  return out;
}

/* ---------------------------------------------------------------- resolve */

function resolve(raw, flat, seen = []) {
  // A reference inside a longer value — a lamp's gradient naming a brand colour — is emitted
  // as var(), so the link survives into the CSS and a project that repoints the colour moves
  // everything built from it (GRAMMAR §3.5, DECISIONS 046). A whole-value reference still
  // resolves to the value itself, as it always has.
  if (typeof raw === 'string' && /\{[a-z0-9.-]+\}/i.test(raw) && !/^\{[^{}]+\}$/.test(raw)) {
    return raw.replace(/\{([a-z0-9.-]+)\}/gi, (whole, ref) => {
      if (!flat[ref]) throw new Error(`Dangling alias {${ref}} inside "${raw}"`);
      return `var(${cssName(ref)})`;
    });
  }
  if (typeof raw !== 'string' || !raw.startsWith('{') || !raw.endsWith('}')) return raw;
  const ref = raw.slice(1, -1);
  if (seen.includes(ref)) throw new Error(`Circular alias: ${[...seen, ref].join(' -> ')}`);
  const target = flat[ref];
  if (!target) throw new Error(`Dangling alias {${ref}} (referenced from ${seen[seen.length - 1] || 'root'})`);
  return resolve(target.$value, flat, [...seen, ref]);
}

/** Resolve a token for one mode. Falls through to the light value when a mode value is absent. */
function resolveMode(token, flat, mode) {
  const ext = token.$extensions && token.$extensions[MODE_EXT];
  const raw = mode === 'dark' && ext && ext.dark !== undefined ? ext.dark : token.$value;
  return resolve(raw, flat);
}

/* ------------------------------------------------------------ CSS output */

/** semantic.color.text-primary -> --color-text-primary ; primitive.color.neutral.500 -> --color-neutral-500 */
function cssName(tokenPath) {
  const parts = tokenPath.split('.');
  parts.shift(); // drop the layer (primitive / semantic)
  return `--${parts.join('-')}`;
}

function cssValue(token, resolved) {
  if (token.$type === 'cubicBezier' && Array.isArray(resolved)) {
    return `cubic-bezier(${resolved.join(', ')})`;
  }
  return String(resolved);
}

// Colour-like groups get a light and a dark emission; everything else is mode-invariant.
const DUAL_MODE_GROUPS = ['semantic.color.', 'semantic.elevation.', 'semantic.lamp.'];
const isDualMode = (p) => DUAL_MODE_GROUPS.some((g) => p.startsWith(g));

// A lamp's colour keeps its link to the palette. It is a whole-value reference, which
// would otherwise resolve to the hex; it is emitted as var(--brand-n) instead, so a project
// that repoints a brand colour moves the lamp lit by it, as the old gradient string did
// (GRAMMAR §3.5, DECISIONS 046, 064).
// The accent keeps it too: it is a brand colour by name, so a project that repoints
// --brand-1 moves the accent with it, as the rules have always said it does (DECISIONS 047,
// 076). Before 076 it resolved to the hex, and a new brand left Vellum's sky behind.
const KEEPS_LINK = /^semantic\.lamp\.[a-z]+-color$|^semantic\.color\.accent$/;

// The seam a site's own background colours come in by (DECISIONS 118, 119). In styles.css a lamp's default colour reads a value field.js writes on the
// root when the page set brand colours but not that lamp, and its light opacity one it writes when the lamps would be too dark for grey
// text. Nothing writes them on Vellum's own pages, and a page's own --lamp-... line replaces the whole declaration, so neither ever reads them.
function withFill(p, mode, value) {
  const m = /^semantic\.lamp\.([a-e])-(color|opacity)$/.exec(p);
  if (m && m[2] === 'color') return `var(--fill-${mode}-${m[1]}, ${value})`;
  if (m && mode === 'light') return `var(--ease-light-${m[1]}, ${value})`;
  return value;
}

/** The value a token is emitted with, for one mode. A solved role emits its solved value. */
function emitValue(p, token, flat, mode, solved = {}) {
  if (solved[p]) return solved[p][mode];
  if (KEEPS_LINK.test(p)) {
    const ext = token.$extensions && token.$extensions[MODE_EXT];
    const raw = mode === 'dark' && ext && ext.dark !== undefined ? ext.dark : token.$value;
    const m = /^\{([a-z0-9.-]+)\}$/i.exec(String(raw));
    if (m) {
      if (!flat[m[1]]) throw new Error(`Dangling alias {${m[1]}} (referenced from ${p})`);
      return `var(${cssName(m[1])})`;
    }
  }
  return cssValue(token, resolveMode(token, flat, mode));
}

/* ============================================================================
   The light table's lamps (DECISIONS 064)
   ----------------------------------------------------------------------------
   .light-table paints the lamps itself, as opaque radial-gradient layers: each
   stop is the lamp's colour pre-mixed into the canvas colour, and the layers
   combine per channel, darken in light and lighten in dark (GRAMMAR §2.3). No
   filter, and no translucent stop, so the rasteriser's dither survives and the
   field does not band.

   The softness blur() used to add is baked into the stops. A lamp drawn as a
   linear cone (1 at the centre to 0.3 at the box edge, transparent beyond 70% of
   the box) and blurred by sigma has, as a function of distance / radius, one
   fixed profile for each value of sigma / radius. blurredProfile() computes it
   numerically; the stops sample it at SEGMENTS + 1 points out to where it fades
   below 0.002. Ported from an earlier lamp experiment (itself a port of lamps.html's optionD()).

   Every number comes from tokens.json: each lamp's size, blur and pins, the
   per-mode scale and soft, the segment count. Softness is held constant at every
   width (the vw term of the blur). WIDTH_STEPS is where @media (min-width) steps
   would go to reproduce the old blur's px ceiling on wide windows. It is empty:
   the owner ruled for constant softness (DECISIONS 064).
   ========================================================================== */

const WIDTH_STEPS = []; // e.g. [1700, 2100, 2600]; each repeats the layers at that width's softness

const LAMP_MODES = [
  // The lamps are the only light in dark, so they add; in light they tint a table already lit (GRAMMAR §2.3).
  { id: 'light', blend: 'darken', selector: '.light-table' },
  { id: 'dark', blend: 'lighten', selector: '[data-theme="dark"] .light-table', screenOnly: true },
];

function blurredProfile(r, sigma) {
  const L = r + 3.2 * sigma, N = 256, h = (2 * L) / N, R0 = 0.7 * Math.SQRT2 * r;
  let a = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const px = -L + (x + 0.5) * h, py = -L + (y + 0.5) * h, dd = Math.hypot(px, py);
    a[y * N + x] = dd > r ? 0 : Math.max(0, 1 - dd / R0);
  }
  const s = sigma / h, rad = Math.ceil(3 * s), k = [];
  let ks = 0;
  for (let i = -rad; i <= rad; i++) { const v = Math.exp(-(i * i) / (2 * s * s)); k.push(v); ks += v; }
  for (let i = 0; i < k.length; i++) k[i] /= ks;
  const pass = (src, horiz) => {
    const dst = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let acc = 0;
      for (let i = -rad; i <= rad; i++) {
        const xx = horiz ? x + i : x, yy = horiz ? y : y + i;
        if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue;
        acc += src[yy * N + xx] * k[i + rad];
      }
      dst[y * N + x] = acc;
    }
    return dst;
  };
  a = pass(pass(a, true), false);
  const row = N / 2, prof = [];
  for (let x = N / 2; x < N; x++) prof.push({ d: (x + 0.5) * h - L, v: (a[row * N + x] + a[(row - 1) * N + x]) / 2 });
  return { L, prof };
}

function sampleProfile(P, dist) {
  const p = P.prof;
  if (dist <= p[0].d) return p[0].v;
  for (let i = 1; i < p.length; i++) {
    if (p[i].d >= dist) { const t = (dist - p[i - 1].d) / (p[i].d - p[i - 1].d); return p[i - 1].v + t * (p[i].v - p[i - 1].v); }
  }
  return 0;
}

const fmtNum = (v, dp) => String(+v.toFixed(dp));

/**
 * The blur's sigma as a fraction of the lamp's radius. With no width, the vw term alone:
 * constant softness. At a width, the clamp evaluated there, as the old filter drew it.
 */
function softnessRatio(blur, halfVw, scale, soft, widthPx) {
  const m = /^clamp\(\s*([\d.]+)px\s*,\s*([\d.]+)vw\s*,\s*([\d.]+)px\s*\)$/.exec(blur) || /^()([\d.]+)vw()$/.exec(blur);
  if (!m) return null;
  const vw = parseFloat(m[2]);
  if (widthPx == null) return (vw * soft) / (halfVw * scale);
  let px = (vw * widthPx) / 100;
  if (m[1] !== '') px = Math.min(Math.max(px, parseFloat(m[1])), parseFloat(m[3]));
  return (px * soft) / ((halfVw * widthPx * scale) / 100);
}

/** The stops for one lamp at one softness: fractions of the reach, and the weight at each. */
function lampStops(ratio, segments) {
  const R = 1000; // any radius gives the same curve; a large one keeps the sampling grid fine
  const P = blurredProfile(R, ratio * R);
  const reachPoint = P.prof.find((q) => q.v < 0.002 && q.d > R);
  const reach = reachPoint ? reachPoint.d : P.L;
  const stops = [];
  for (let i = 0; i <= segments; i++) stops.push({ f: (100 * i) / segments, w: i === segments ? 0 : sampleProfile(P, (reach * i) / segments) });
  return { rho: reach / R, stops };
}

/**
 * The generated lamp block for styles.css, from the tokens. Throws BuildError where a lamp
 * is not fully declared.
 */
function renderLamps(source, flat) {
  const lampGroup = (source.semantic || {}).lamp || {};
  const profile = ((lampGroup.$extensions || {})['design.vellum.profile']) || null;
  if (!profile || !profile.size || !profile.blur || !profile.soft || !Number.isInteger(profile.segments)) {
    throw new BuildError('semantic.lamp has no complete design.vellum.profile.', ['It needs segments, size, blur and soft, which the lamp layers are generated from (DECISIONS 064).']);
  }
  const problems = [];
  const lamps = keys(profile.size).filter((k) => !k.startsWith('$')).map((n) => {
    const size = /^([\d.]+)vw$/.exec(String(profile.size[n]));
    const blurRef = profile.blur[n];
    let blur = null;
    try { blur = String(resolve(blurRef, flat)); } catch (e) { problems.push(`lamp ${n}: ${e.message}`); }
    const x = flat[`semantic.lamp.${n}-left`] ? 'left' : flat[`semantic.lamp.${n}-right`] ? 'right' : null;
    if (!size) problems.push(`lamp ${n}: size ${JSON.stringify(profile.size[n])} is not a vw length`);
    if (blur !== null && softnessRatio(blur, 1, 1, 1, null) === null) problems.push(`lamp ${n}: blur ${JSON.stringify(blur)} is neither clamp(Apx, Bvw, Cpx) nor Bvw`);
    for (const t of [`${n}-color`, `${n}-opacity`, `${n}-top`]) if (!flat[`semantic.lamp.${t}`]) problems.push(`lamp ${n}: semantic.lamp.${t} is missing`);
    if (!x) problems.push(`lamp ${n}: neither semantic.lamp.${n}-left nor semantic.lamp.${n}-right is declared`);
    return { n, halfVw: size ? parseFloat(size[1]) / 2 : 0, blur, x };
  });
  if (!flat['semantic.lamp.scale']) problems.push('semantic.lamp.scale is missing');
  for (const mode of LAMP_MODES) if (typeof profile.soft[mode.id] !== 'number') problems.push(`profile soft has no ${mode.id} value`);
  if (!lamps.length) problems.push('the profile sizes no lamps');
  if (problems.length) throw new BuildError('The lamp layers could not be generated:', problems);

  const segments = profile.segments;
  const half = (l) => `${fmtNum(l.halfVw, 4)}vw * var(--lamp-scale)`;

  const layer = (l, spec) => {
    const n = l.n;
    const cx = l.x === 'left' ? `calc(var(--lamp-${n}-left) + ${half(l)})` : `calc(100% - var(--lamp-${n}-right) - ${half(l)})`;
    const cy = `calc(var(--lamp-${n}-top) + ${half(l)})`;
    const stops = spec.stops.map((s, i) => (i === spec.stops.length - 1
      ? `var(--color-bg-canvas) ${fmtNum(s.f, 3)}%`
      : `color-mix(in srgb, var(--lamp-${n}-color) calc(min(1, var(--lamp-${n}-opacity) * clamp(0, var(--lamp-strength, 1), 1) * clamp(0, var(--lamp-${n}-strength, 1), 2)) * ${fmtNum(100 * s.w, 3)}%), var(--color-bg-canvas)) ${fmtNum(s.f, 3)}%`));
    return `    /* lamp ${n}: sigma/r ${fmtNum(spec.ratio, 5)}, reach ${fmtNum(spec.rho, 5)} r, peak ${fmtNum(spec.stops[0].w, 4)} of its opacity */\n`
      + `    radial-gradient(circle calc(${half(l)} * ${fmtNum(spec.rho, 5)}) at ${cx} ${cy} in srgb,\n      `
      + stops.join(',\n      ') + ')';
  };

  const rules = [];
  for (const widthPx of [null, ...WIDTH_STEPS]) {
    for (const mode of LAMP_MODES) {
      const scale = Number(resolveMode(flat['semantic.lamp.scale'], flat, mode.id));
      const soft = profile.soft[mode.id];
      const layers = lamps.map((l) => {
        const ratio = softnessRatio(l.blur, l.halfVw, scale, soft, widthPx);
        return layer(l, { ratio, ...lampStops(ratio, segments) });
      });
      let rule = [
        `/* ${mode.id}: --lamp-scale ${fmtNum(scale, 4)}, soft ${fmtNum(soft, 4)}${widthPx == null ? ', at every width' : `, from ${widthPx}px`} */`,
        `${mode.selector} {`,
        '  background:',
        `${layers.join(',\n')},`,
        '    var(--color-bg-canvas);',
        `  background-blend-mode: ${mode.blend};`,
        '}',
      ].join('\n');
      if (mode.screenOnly) rule = `@media screen {\n${rule}\n}`;
      if (widthPx != null) rule = `@media (min-width: ${widthPx}px) {\n${rule}\n}`;
      rules.push(rule);
    }
  }

  return [
    `${LAMPS_START} — built from ../spec/tokens.json by build.js (DECISIONS 064).`,
    '   Do not edit between these markers; your changes will be overwritten.',
    '   Each lamp is an opaque radial-gradient layer on .light-table: every stop is',
    '   the lamp colour, at its opacity times --lamp-strength (held to 0..1: the',
    '   automatic strength, DECISIONS 093) times the lamp own strength, --lamp-a-strength',
    '   (0..2, default 1, DECISIONS 104), the product held to 1, times the blurred profile, pre-mixed into',
    '   the canvas colour. A project repoints a lamp with --lamp-a-color and',
    '   --lamp-a-opacity (and b, c), per mode, and moves it with the pins and',
    '   --lamp-scale. Dark is a screen mode, as in the token block (DECISIONS 042). */',
    '',
    rules.join('\n\n'),
    '',
    LAMPS_END,
  ].join('\n');
}

/* ============================================================================
   Readable roles, solved at the edge of the lamp window (DECISIONS 076)
   ----------------------------------------------------------------------------
   The lamps darken the light table in light mode and brighten it in dark. The
   window on semantic.lamp bounds how far: no point of the field darker than
   L* 88 in light, none brighter than L* 20 in dark. Every lamp set the
   validator sees must stay inside it, at every width it measures.

   A role that carries `design.vellum.solve` is not set by hand. Its $value (and
   dark value) is a seed: for a colour, its OKLCH hue and chroma are kept and only
   its lightness moves; for a translucent edge, its ink is kept and only its
   opacity moves. The build moves it until the role reaches its target contrast
   against the window's edge: the worst point any lamp set may put behind it. It
   is solved once per mode, so every palette inside the window ships the same
   value, and a new palette needs no new decision.

   Contrast depends only on luminance, and L* is a function of luminance, so a
   grey at the window's edge stands for every colour at that edge. The solve
   checks the bare field and every sheet composited over it and keeps the worst.
   ========================================================================== */

const SOLVE_EXT = 'design.vellum.solve';
const WINDOW_EXT = 'design.vellum.window';

const hexRgb = (h) => { const s = String(h).trim().replace('#', ''); return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16)); };
const rgbHex = (c) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const linC = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const delinC = (v) => { v = Math.max(0, Math.min(1, v)); return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055); };
const lumY = (c) => 0.2126 * linC(c[0]) + 0.7152 * linC(c[1]) + 0.0722 * linC(c[2]);
const contrastOf = (a, b) => { const x = lumY(a), y = lumY(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const lStarOfY = (y) => 116 * (y > 216 / 24389 ? Math.cbrt(y) : (24389 / 27 * y + 16) / 116) - 16;
const lStar = (c) => lStarOfY(lumY(c));
const yOfLStar = (L) => { const f = (L + 16) / 116; return L > 8 ? f * f * f : L * 27 / 24389; };
/** A neutral grey (8-bit channels, unrounded) at a given L*. */
const greyAt = (L) => { const v = delinC(yOfLStar(L)); return [v, v, v]; };
const overRgb = (fg, a, bg) => [0, 1, 2].map((i) => a * fg[i] + (1 - a) * bg[i]);
/** rgba()/rgb()/#hex to { rgb, a }, or null. */
function parseColour(v) {
  const s = String(v).trim();
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/i.exec(s);
  if (m) {
    const a = m[4] === undefined ? 1 : /%$/.test(m[4]) ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { rgb: [+m[1], +m[2], +m[3]], a };
  }
  if (/^#[0-9a-f]{6}$/i.test(s)) return { rgb: hexRgb(s), a: 1 };
  if (/^#[0-9a-f]{3}$/i.test(s)) return { rgb: s.slice(1).split('').map((x) => parseInt(x + x, 16)), a: 1 };
  return null;
}
/** A colour (any parseColour form) laid over an opaque backdrop. */
const flattenOver = (v, under) => { const c = parseColour(v); return c ? overRgb(c.rgb, c.a, under) : null; };

function rgbOklch(c) {
  const [r, g, b] = c.map(linC);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return [L, Math.hypot(A, B), Math.atan2(B, A)];
}
function oklchRgb(L, C, h) {
  const A = C * Math.cos(h), B = C * Math.sin(h);
  const l = Math.pow(L + 0.3963377774 * A + 0.2158037573 * B, 3);
  const m = Math.pow(L - 0.1055613458 * A - 0.0638541728 * B, 3);
  const s = Math.pow(L - 0.0894841775 * A - 1.2914855480 * B, 3);
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ].map(delinC);
}

/**
 * The lightest (light mode) or darkest (dark mode) hex on the seed's hue and chroma that
 * reaches `target` against every backdrop. Text darkens toward its target in light mode and
 * lightens in dark. Rounded to 8 bits the way CSS sees it, and nudged on if rounding fell short.
 */
function solveText(seedHex, backdrops, target, mode) {
  const [, C, h] = rgbOklch(hexRgb(seedHex));
  const worst = (rgb) => Math.min(...backdrops.map((b) => contrastOf(rgb, b)));
  let lo = 0, hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const ok = worst(oklchRgb(mid, C, h)) >= target;
    if (mode === 'light') { if (ok) lo = mid; else hi = mid; } else if (ok) hi = mid; else lo = mid;
  }
  let L = mode === 'light' ? lo : hi;
  let hex = rgbHex(oklchRgb(L, C, h));
  for (let i = 0; i < 200 && worst(hexRgb(hex)) < target; i++) {
    L += mode === 'light' ? -0.001 : 0.001;
    hex = rgbHex(oklchRgb(L, C, h));
  }
  return hex;
}

/** The smallest opacity, in hundredths, at which the seed's ink reaches `target` over every backdrop. */
function solveEdge(inkRgb, backdrops, target) {
  for (let i = 0; i <= 100; i++) {
    const a = i / 100;
    if (backdrops.every((b) => contrastOf(overRgb(inkRgb, a, b), b) >= target)) return a;
  }
  return null;
}

/** The window declared on semantic.lamp: { light: { darkest }, dark: { brightest } }, as L*. */
function lampWindow(source) {
  const ext = (((source.semantic || {}).lamp || {}).$extensions || {})[WINDOW_EXT];
  if (!ext || !ext.light || !ext.dark || typeof ext.light.darkest !== 'number' || typeof ext.dark.brightest !== 'number') return null;
  return { light: ext.light.darkest, dark: ext.dark.brightest };
}

/** The surfaces text and controls sit on, flattened over a backdrop, as [label, rgb]. */
function surfacesOver(field, flat, mode) {
  const role = (n) => resolveMode(flat[`semantic.color.${n}`], flat, mode);
  const sheet = flattenOver(role('surface'), field);
  return [
    ['the bare field', field],
    ['a sheet', sheet],
    ['a tray', sheet && flattenOver(role('surface-raised'), sheet)],
    ['the nav sheet', flattenOver(role('surface-nav'), field)],
  ].filter((s) => s[1]);
}

/**
 * Every solved role, per mode: { [path]: { light, dark, target, seed: { light, dark } } }.
 * The light and dark values are what the build emits. Throws BuildError when a solve cannot be made.
 */
function solveRoles(source, flat) {
  const solved = {};
  const paths = Object.keys(flat).filter((p) => p.startsWith('semantic.') && flat[p].$extensions && flat[p].$extensions[SOLVE_EXT]);
  if (!paths.length) return solved;
  const win = lampWindow(source);
  if (!win) throw new BuildError(`semantic.lamp declares no ${WINDOW_EXT}, so the solved roles have nothing to be solved against.`, [`It needs { light: { darkest: <L*> }, dark: { brightest: <L*> } } (DECISIONS 076).`]);
  const problems = [];
  for (const p of paths) {
    const spec = flat[p].$extensions[SOLVE_EXT];
    const modes = spec.modes || ['light', 'dark'];
    const entry = { kind: spec.kind, target: spec.target, on: spec.on, modes, seed: {}, light: undefined, dark: undefined };
    for (const mode of ['light', 'dark']) {
      const seed = String(resolveMode(flat[p], flat, mode));
      entry.seed[mode] = seed;
      if (!modes.includes(mode)) { entry[mode] = seed; continue; }
      // A target is one number for both modes, or { light, dark }.
      const target = typeof spec.target === 'number' ? spec.target : (spec.target || {})[mode];
      if (typeof target !== 'number') { problems.push(`${p} (${mode}): ${SOLVE_EXT}.target is not a number`); continue; }
      const field = greyAt(mode === 'light' ? win.light : win.dark);
      let backdrops = surfacesOver(field, flat, mode).map((s) => s[1]);
      // Text on a tint (a status pill's -fg) is solved against the tint laid over every surface.
      if (spec.on) {
        const tintRef = /^\{([a-z0-9.-]+)\}$/i.exec(String(spec.on.tint || ''));
        const tint = tintRef && flat[tintRef[1]] ? parseColour(resolveMode(flat[tintRef[1]], flat, mode)) : null;
        if (!tint || typeof spec.on.alpha !== 'number') { problems.push(`${p} (${mode}): ${SOLVE_EXT}.on needs a tint reference and an alpha`); continue; }
        backdrops = backdrops.map((b) => overRgb(tint.rgb, spec.on.alpha, b));
      }
      const c = parseColour(seed);
      if (!c) { problems.push(`${p} (${mode}): seed ${JSON.stringify(seed)} is not a colour`); continue; }
      if (spec.kind === 'text') {
        if (c.a !== 1) { problems.push(`${p} (${mode}): a text seed is opaque; ${JSON.stringify(seed)} is not`); continue; }
        entry[mode] = solveText(rgbHex(c.rgb), backdrops, target, mode);
      } else if (spec.kind !== 'edge') {
        problems.push(`${p}: ${SOLVE_EXT}.kind is ${JSON.stringify(spec.kind)}; it is "text" (lightness moves) or "edge" (opacity of the ink moves)`);
        continue;
      } else {
        const a = solveEdge(c.rgb, backdrops, target);
        if (a === null) { problems.push(`${p} (${mode}): no opacity of ${seed}'s ink reaches ${target}:1`); continue; }
        entry[mode] = `rgba(${c.rgb.map((v) => Math.round(v)).join(', ')}, ${a})`;
      }
    }
    solved[p] = entry;
  }
  if (problems.length) throw new BuildError('The solved roles could not be solved:', problems);
  return solved;
}

/* ---------------------------------------------- the lamp field, as numbers */

// The widths and heights the window is checked at: phone, tablet, laptops, desktops, a deck,
// and one wide and one tall extreme. The pins mix % of the height with vw sizes, so where two
// lamps overlap depends on the shape of the window; each shape is sampled.
const FIELD_VIEWPORTS = [[375, 812], [768, 1024], [1280, 800], [1440, 900], [1512, 950], [1920, 1080], [2560, 1440], [3440, 1440], [1024, 1366]];
const FIELD_GRID = 96;

const _stopCache = new Map();
/** Each lamp's layer geometry for one mode, from the profile: as renderLamps writes it. */
function lampGeometry(source, flat, modeId) {
  const lampGroup = (source.semantic || {}).lamp || {};
  const profile = (lampGroup.$extensions || {})['design.vellum.profile'];
  const scale = Number(resolveMode(flat['semantic.lamp.scale'], flat, modeId));
  const soft = profile.soft[modeId];
  return keys(profile.size).map((n) => {
    const halfVw = parseFloat(profile.size[n]) / 2;
    const blur = String(resolve(profile.blur[n], flat));
    const ratio = softnessRatio(blur, halfVw, scale, soft, null);
    const key = `${ratio}|${profile.segments}`;
    if (!_stopCache.has(key)) _stopCache.set(key, lampStops(ratio, profile.segments));
    const { rho, stops } = _stopCache.get(key);
    const pin = (side) => { const t = flat[`semantic.lamp.${n}-${side}`]; return t ? parseFloat(resolveMode(t, flat, modeId)) / 100 : null; };
    return { n, halfVw, scale, rho, stops, top: pin('top'), left: pin('left'), right: pin('right') };
  });
}

/** The weight a lamp's stops give at a fraction (0-100) of its reach. */
function weightAt(stops, f) {
  // The stops are evenly spaced from 0 to 100 (lampStops), so the segment is found by division.
  if (f >= 100) return 0;
  const seg = 100 / (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(f / seg));
  const t = (f - stops[i].f) / (stops[i + 1].f - stops[i].f);
  return stops[i].w + t * (stops[i + 1].w - stops[i].w);
}

/**
 * The worst point of a lamp set's field, per mode: the darkest in light, the brightest in dark,
 * over every viewport in FIELD_VIEWPORTS. `lamps` is { [n]: { rgb, opacity } } for that mode;
 * a lamp missing from it is off. Returns { L, rgb, at: 'WxH x,y', peaks: { [n]: L* of its peak alone } }.
 *
 * Memoised per token tree and per lit lamp set: the deck and the spec sheet repeat the system's
 * set, and many sites share a colour and opacity per mode, so each distinct set is drawn once.
 * A lamp at opacity 0 is off either way, so it does not split the key.
 */
const _fieldCache = new WeakMap();
function fieldWorst(source, flat, modeId, lamps) {
  if (!_fieldCache.has(flat)) _fieldCache.set(flat, new Map());
  const cache = _fieldCache.get(flat);
  const key = modeId + '|' + Object.keys(lamps).filter((n) => lamps[n] && lamps[n].opacity > 0).sort()
    .map((n) => `${n}:${lamps[n].rgb.join(',')}@${lamps[n].opacity}`).join(';');
  if (!cache.has(key)) cache.set(key, drawFieldWorst(source, flat, modeId, lamps));
  const w = cache.get(key);
  return { ...w, rgb: w.rgb.slice(), peaks: { ...w.peaks } };
}
function drawFieldWorst(source, flat, modeId, lamps) {
  const steps = fieldWorstSteps(fieldData(source, flat, modeId), modeId, lamps);
  let step;
  while (!(step = steps.next()).done);
  return step.value;
}

/*
 * The worst-point search itself, as a generator that gives the thread back after each viewport (S10d). The build runs it to the end,
 * here; the tuning panel and palette_lamps.js run the very same text, copied between palette_lamps.js's GENERATED:LAMPWINDOW markers
 * (renderLampWindow below), so the plain lamps' hold is one piece of code in node and in the browser. It names only what that block
 * also defines: FIELD_VIEWPORTS, FIELD_GRID, weightAt, lumY, lStar, lStarOfY, overRgb. `data` is fieldData's: { canvas, geo }.
 */
/** What the search needs of one mode: the canvas (8-bit) and every lamp's layer geometry. */
function fieldData(source, flat, modeId) {
  return { canvas: hexRgb(resolveMode(flat['semantic.color.bg-canvas'], flat, modeId)), geo: lampGeometry(source, flat, modeId) };
}
function* fieldWorstSteps(data, modeId, lamps) {
  const canvas = data.canvas;
  const geo = data.geo.filter((g) => lamps[g.n] && lamps[g.n].opacity > 0);
  const pick = modeId === 'light' ? Math.min : Math.max;
  const better = modeId === 'light' ? (a, b) => a < b : (a, b) => a > b;
  const peaks = {};
  for (const g of geo) {
    const l = lamps[g.n];
    peaks[g.n] = lStar(overRgb(l.rgb, l.opacity * g.stops[0].w, canvas));
  }
  let worst = { Y: lumY(canvas), L: lStar(canvas), rgb: canvas, at: 'the canvas' };
  for (const [W, H] of FIELD_VIEWPORTS) {
    const layers = geo.map((g) => {
      const half = (g.halfVw * W / 100) * g.scale;
      const cx = g.left !== null ? g.left * W + half : W - g.right * W - half;
      const cy = g.top * H + half;
      return { g, cx, cy, r: half * g.rho, l: lamps[g.n] };
    });
    const points = [];
    for (let i = 0; i <= FIELD_GRID; i++) for (let j = 0; j <= FIELD_GRID; j++) points.push([(W * i) / FIELD_GRID, (H * j) / FIELD_GRID]);
    for (const L of layers) points.push([Math.min(W, Math.max(0, L.cx)), Math.min(H, Math.max(0, L.cy))]);
    for (const [x, y] of points) {
      let r = canvas[0], gg = canvas[1], b = canvas[2];
      for (const L of layers) {
        const w = weightAt(L.g.stops, (100 * Math.hypot(x - L.cx, y - L.cy)) / L.r) * L.l.opacity;
        if (w <= 0) continue;
        const c = L.l.rgb;
        r = pick(r, canvas[0] + w * (c[0] - canvas[0]));
        gg = pick(gg, canvas[1] + w * (c[1] - canvas[1]));
        b = pick(b, canvas[2] + w * (c[2] - canvas[2]));
      }
      // L* only moves with luminance, so the comparison is made on luminance and L* taken once.
      const Y = lumY([r, gg, b]);
      if (better(Y, worst.Y)) {
        worst = { Y, L: lStarOfY(Y), rgb: [r, gg, b], at: `${W}\u00d7${H} at ${Math.round(x)},${Math.round(y)}` };
      }
    }
    yield;
  }
  return { ...worst, peaks };
}

/** The system's own lamps for one mode, as fieldWorst takes them. */
function systemLamps(source, flat, modeId) {
  const out = {};
  for (const g of lampGeometry(source, flat, modeId)) {
    const c = flat[`semantic.lamp.${g.n}-color`], o = flat[`semantic.lamp.${g.n}-opacity`];
    if (!c || !o) continue;
    out[g.n] = { rgb: hexRgb(resolveMode(c, flat, modeId)), opacity: Number(resolveMode(o, flat, modeId)) };
  }
  return out;
}

const colour = { hexRgb, rgbHex, lumY, contrastOf, lStar, greyAt, overRgb, parseColour, flattenOver, rgbOklch };


/**
 * The soft chroma cap of the background engine (field.js), one number per mode, from Vellum's OWN lamps in tokens.json (DECISIONS 087).
 * The cap is the OKLab chroma of the most colourful lit lamp as the engine draws it: the canvas moved toward the lamp's colour by the
 * lamp's peak weight times its opacity, per channel, only the way the blend (darken in light, lighten in dark) lets it. It is the same
 * on every page, so a brand page whose own lamps are faint does not mute a palette more than Vellum's own page would.
 */
/** The peak weight of each lamp as the engine draws it, per mode: the last number of each mode's [reach, peak] pair in field.js's lamp table. */
function enginePeaks() {
  const text = fs.readFileSync(FIELD_PATH, 'utf8');
  const row = /\[\s*'([a-e])',\s*[0-9.]+,\s*'(?:left|right)',\s*\[\s*[0-9.]+,\s*([0-9.]+)\s*\],\s*\[\s*[0-9.]+,\s*([0-9.]+)\s*\]\s*\]/g;
  const peaks = { light: {}, dark: {} };
  for (const [, n, light, dark] of text.matchAll(row)) { peaks.light[n] = Number(light); peaks.dark[n] = Number(dark); }
  if (Object.keys(peaks.light).length !== 5) throw new BuildError("field.js's lamp table could not be read (five rows of ['a', vw, side, [reach, peak], [reach, peak]]).");
  return peaks;
}
function fieldCapChroma(source, flat, modeId) {
  const canvas = hexRgb(resolveMode(flat['semantic.color.bg-canvas'], flat, modeId));
  const lamps = systemLamps(source, flat, modeId);
  const weight = enginePeaks()[modeId];
  const pick = modeId === 'light' ? Math.min : Math.max;
  let cap = 0;
  for (const n of Object.keys(lamps)) {
    const l = lamps[n];
    if (!l || !(l.opacity > 0)) continue;
    const peak = canvas.map((ground, c) => Math.min(255, Math.max(0, ground + pick(l.rgb[c] - ground, 0) * weight[n] * l.opacity)));
    cap = Math.max(cap, rgbOklch(peak)[1]);
  }
  return Math.round(cap * 1e7) / 1e7;
}
/**
 * The cap per mode, with the one case a theme can break: a mode in which it lights no lamp (or only lamps with no chroma) has no lamp to measure, and a cap of 0 would
 * grey every supplied palette in that mode. That mode then takes the OTHER mode's cap, because the cap is the chroma of Vellum's own lamps as a number the owner
 * approved, and one mode's lamps are the best evidence of how colourful the theme's lamps are; the alternative, no cap, would let a palette shout in a theme
 * that has chosen no lamp loudness at all. A theme that lights no lamp in either mode has nothing to derive a cap from: the build refuses, with that message.
 * Returns { light, dark, note } where note says which mode fell back, or is empty.
 */
function fieldCaps(source, flat) {
  const caps = { light: fieldCapChroma(source, flat, 'light'), dark: fieldCapChroma(source, flat, 'dark') };
  const ok = (v) => Number.isFinite(v) && v > 0;
  const notes = [];
  if (!ok(caps.light) && !ok(caps.dark)) {
    throw new BuildError('The theme lights no lamp with any colour in either mode, so the background engine has no soft cap to derive.', [
      'field.js needs vellumCap (DECISIONS 087): the OKLab chroma of the most colourful lit lamp, per mode, from semantic.lamp in tokens.json.',
      `Light came to ${caps.light} and dark to ${caps.dark}. Turn on at least one lamp (a colour and an opacity above 0) in one mode.`,
    ]);
  }
  for (const [mode, other] of [['light', 'dark'], ['dark', 'light']]) {
    if (!ok(caps[mode])) {
      notes.push(`no lamp is lit in ${mode}, so ${mode} takes the ${other} cap`);
      caps[mode] = caps[other];
    }
  }
  return { ...caps, note: notes.join('; ') };
}
function renderFieldCap(source, flat) {
  const { light, dark, note } = fieldCaps(source, flat);
  const caps = `{ light: ${light}, dark: ${dark} }`;
  return CAP_START + ' (build.js, from the lamps in tokens.json: DECISIONS 087. Do not edit.' + (note ? ' ' + note + '.' : '') + ') */' + '\n' + '  const vellumCap = ' + caps + ';' + '\n' + '  ' + CAP_END;
}

/* ------------------------------------- a site's own background colours (DECISIONS 118, 119) */

/*
 * What field.js needs to fill and ease the lamps a site did not set: Vellum's five brand colours, which brand colour each lamp takes per mode and at
 * what opacity (lit or not), and the light lamps' geometry for the grey-text limit. The weights are the generated layers' own stops, to five places.
 */
function renderBrandFill(source, flat) {
  const names = keys(((source.semantic.lamp.$extensions || {})['design.vellum.profile']).size).filter((n) => !n.startsWith('$'));
  const slots = (mode) => names.map((n) => {
    const token = flat[`semantic.lamp.${n}-color`], ext = token.$extensions && token.$extensions[MODE_EXT];
    const ref = /^\{semantic\.brand\.(\d+)\}$/.exec(String(mode === 'dark' && ext ? ext.dark : token.$value));
    return [n, ref ? Number(ref[1]) : null, Number(resolveMode(flat[`semantic.lamp.${n}-opacity`], flat, mode))];
  });
  const brands = Object.keys(flat).filter((p) => /^semantic\.brand\.\d+$/.test(p)).sort().map((p) => String(resolve(flat[p].$value, flat)).toLowerCase());
  const js = (v) => JSON.stringify(v).replace(/"/g, "'").replace(/,/g, ', ');
  const lamps = lampGeometry(source, flat, 'light').map((g) =>
    `      ${g.n}: { half: ${fmtNum(g.halfVw, 4)}, top: ${g.top}, left: ${g.left}, right: ${g.right}, reach: ${fmtNum(g.rho, 5)},\n        w: ${js(g.stops.map((s) => Number(s.w.toFixed(5))))} },`);
  return BRANDFILL_START + ' (build.js, from the brand colours and lamps in tokens.json: DECISIONS 118, 119. Do not edit.) */\n' +
    `  const vellumBrand = ${js(brands)};\n  const brandFill = {\n    // Per mode: lamp, the brand colour it takes, its opacity.\n` +
    `    slots: { light: ${js(slots('light'))},\n      dark: ${js(slots('dark'))} },\n    viewports: ${js(FIELD_VIEWPORTS)},\n    scale: ${Number(resolveMode(flat['semantic.lamp.scale'], flat, 'light'))},\n    lamps: {\n${lamps.join('\n')}\n    },\n  };\n  ` + BRANDFILL_END;
}

/* ------------------------------------- the fit, for node (S5 of the colour unification) */

/*
 * A supplied palette is fitted to the mode's lightness window in the browser (field.js's fitPalette), and the mirror the plain lamps
 * need (S8) and any node script cannot run the engine. build.js copies the engine's palette-fit section, verbatim, into field_fit.js
 * (GENERATED:FIT), as it writes lamp_strength.js's numbers (DECISIONS 093): one copy of the rule, and check 4t compares the block with
 * field.js, so a change there that is not rebuilt fails the validator.
 *
 * The section is what field.js marks with FITCOPY, comments and all, so the copy explains itself. Two one-line declarations it reads
 * sit outside those markers on purpose: clamp, far above, which the rest of the engine reads too, and hexOf, below the palette reader.
 * Each is read by name, and the build refuses if either line is not what the copy needs.
 */
function renderFieldFit(fieldText) {
  const text = fieldText.replace(/\r\n/g, '\n');
  const start = text.indexOf(FITCOPY_START);
  const end = text.indexOf(FITCOPY_END, start + 1);
  if (start === -1 || end === -1) {
    throw new BuildError('field.js is missing its FITCOPY markers.', [`Expected "${FITCOPY_START} ... ${FITCOPY_END}" around the palette-fit section fitPalette lives in.`]);
  }
  const section = text.slice(text.indexOf('\n', text.indexOf('*/', start)) + 1, end).replace(/\s+$/, '');
  if (!/function fitPalette\(/.test(section)) throw new BuildError("field.js's FITCOPY section holds no fitPalette(), so field_fit.js would carry no fit.");
  const one = (pattern, what) => {
    const m = pattern.exec(text);
    if (!m) throw new BuildError(`field.js's ${what} could not be read, so field_fit.js cannot carry it.`, [`Expected a line matching ${pattern}.`]);
    return m[0];
  };
  const clamp = one(/^ {2}const clamp = \(value, min, max\) => Math\.min\(max, Math\.max\(min, value\)\);$/m, 'clamp');
  const hexOf = one(/^ {2}const hexOf = rgb => '[^\n]*$/m, 'hexOf');
  return FIT_START + " (build.js, from field.js's palette-fit section: S5 of the colour unification. Do not edit.) */" + '\n' +
    clamp + '\n' + section + '\n' +
    "  // field.js's hexOf, which sits below its palette reader: the fit's result as hex." + '\n' +
    hexOf + '\n  ' + FIT_END;
}

/* ------------------------------------- the plain lamps' window hold, for node and the browser (S10d) */

/*
 * palette_lamps.js holds the pair it prints inside the lightness window (DECISIONS 110), which needs the worst-point search of check 3.5
 * (fieldWorstSteps above). The tuning panel writes the same pair live in the browser, so the search cannot stay in build.js alone, and a second
 * hand-typed copy is what S5 and S8 were built to avoid. build.js copies the search and everything it names, verbatim, between
 * palette_lamps.js's GENERATED:LAMPWINDOW markers, with the system's lamps and canvases as plain numbers (full precision, so the copy draws
 * what build.js draws, bit for bit). Check 4t compares the block with this render, so a change to the window, the lamps or the search that
 * was not rebuilt fails the validator.
 */
function renderLampWindow(source, flat) {
  const win = lampWindow(source);
  if (!win) throw new BuildError('The lamp window is not declared (semantic.lamp, design.vellum.window), so palette_lamps.js cannot hold a pair inside it.');
  const code = (fn) => fn.toString().replace(/\r\n/g, '\n').split('\n').map((l) => '  ' + l).join('\n');
  const mode = (id) => {
    const d = fieldData(source, flat, id);
    return `    ${JSON.stringify(id)}: { "canvas": ${JSON.stringify(d.canvas)}, "geo": [\n${d.geo.map((g) => '      ' + JSON.stringify(g)).join(',\n')}\n    ] }`;
  };
  return LAMPWINDOW_START + ' (build.js, from the lamps and the window in tokens.json and from fieldWorstSteps in build.js: S10d of the colour unification. Do not edit.) */\n' +
    '  const WINDOW_DATA = {\n' +
    `    "limit": ${JSON.stringify(win)},\n` + mode('light') + ',\n' + mode('dark') + '\n  };\n' +
    `  const FIELD_VIEWPORTS = ${JSON.stringify(FIELD_VIEWPORTS)};\n  const FIELD_GRID = ${FIELD_GRID};\n` +
    ['  const linC = ' + code(linC).trimStart() + ';', '  const lumY = ' + code(lumY).trimStart() + ';', '  const lStarOfY = ' + code(lStarOfY).trimStart() + ';',
      '  const lStar = ' + code(lStar).trimStart() + ';', '  const overRgb = ' + code(overRgb).trimStart() + ';', code(weightAt), code(fieldWorstSteps)].join('\n') + '\n  ' + LAMPWINDOW_END;
}

/* ------------------------------------- the plain lamps' automatic strength (DECISIONS 093) */

/*
 * The background engine (field.js) picks the strength of the mode a page was NOT built in, so that it looks about as colourful as the
 * mode it was built in: it draws the look small, at 1440 x 900, measures the mean OKLab (a, b) distance from the canvas (M), and finds the
 * strength s at which M_following(s) = eye x M_light (dark following) or M_dark / eye (light following). The plain CSS lamps show before
 * the engine starts, and wherever it cannot draw, so they need the same number, or a dark page would visibly dim as the engine takes over:
 * --lamp-strength, per mode, multiplies every lamp's opacity in the generated layers (held to 0..1 there).
 *
 * The number is worked out by lamp_strength.js, the tool a site outside this repository runs for its own lamps: it draws the lamps as
 * the stylesheet does, from the layers' own geometry and stops (lampGeometry, weightAt), at the engine's frame (1440 x 900) and grid
 * (32 by 20 pixel centres), one still picture, combined per channel as the blend does (darken in light, lighten in dark). Below 1 a
 * strength moves every pixel toward the canvas, as the engine's last step does, so s is found by bisection on that mix. The engine's rule
 * (eye, floor, ceiling) is read from field.js. The CSS cannot go above 1, so neither does this number. The build writes the system's
 * geometry into the tool (GENERATED:LAMPSTRENGTH) and works out Vellum's own number from that same copy, so the build, the validator
 * (check 4aj) and the tool cannot disagree. The engine draws Drift, which follows these layers to under 0.2 percent of a lamp's peak,
 * moving through six moments; the two are checked to agree within 0.05 (scripts/field-tests/auto-lamp-checks.mjs).
 */
const LAMP_TOOL = require(LAMP_TOOL_PATH);
const MATCH_FRAME = { width: 1440, height: 900 };
const MATCH_GRID = { width: 32, height: 20 };

/** The engine's too-little-colour cut-off for lamp looks, per mode, from field.js's own text (DECISIONS 093). */
function engineTooLittleLamp() {
  const m = /const tooLittleLamp = \{ light: ([0-9.e-]+), dark: ([0-9.e-]+) \};/.exec(fs.readFileSync(FIELD_PATH, 'utf8'));
  if (!m || !(Number(m[1]) > 0) || !(Number(m[2]) > 0)) throw new BuildError("field.js's cut-off for lamp looks could not be read (const tooLittleLamp = { light: N, dark: N };).");
  return { light: Number(m[1]), dark: Number(m[2]) };
}

/** The engine's rule for lamp looks, from field.js's own text: { eye, floor, ceiling }. The plain lamps follow Drift, so eye is autoLampEye (DECISIONS 097). */
function engineAutoRule() {
  const text = fs.readFileSync(FIELD_PATH, 'utf8');
  const m = /const autoRule = \{ eye: ([0-9.]+), floor: ([0-9.]+), ceiling: ([0-9.]+) \};/.exec(text);
  if (!m) throw new BuildError("field.js's automatic rule could not be read (const autoRule = { eye: N, floor: N, ceiling: N };).");
  const lamp = /const autoLampEye = ([0-9.]+);/.exec(text);
  if (!lamp) throw new BuildError("field.js's eye for lamp looks could not be read (const autoLampEye = N;).");
  return { eye: Number(lamp[1]), floor: Number(m[2]), ceiling: Number(m[3]) };
}

/**
 * What lamp_strength.js needs of the system: the engine's rule, the frame and grid, and per mode the canvas and every lamp's geometry
 * as the layers place it (stops as their weights; they are evenly spaced from 0 to 100). Numbers are kept to 6 places, and the build
 * uses this rounded copy itself, so the tool's copy gives exactly the build's numbers. Memoised per token tree.
 */
const _lampSystemCache = new WeakMap();
function lampSystem(source, flat) {
  if (_lampSystemCache.has(flat)) return _lampSystemCache.get(flat);
  const r6 = (v) => (v === null ? null : Math.round(v * 1e6) / 1e6);
  const modes = {};
  for (const modeId of ['light', 'dark']) {
    modes[modeId] = {
      canvas: hexRgb(resolveMode(flat['semantic.color.bg-canvas'], flat, modeId)),
      lamps: lampGeometry(source, flat, modeId).map((g) => ({
        n: g.n, halfVw: r6(g.halfVw), scale: r6(g.scale), rho: r6(g.rho), top: r6(g.top), left: r6(g.left), right: r6(g.right),
        stops: g.stops.map((s) => r6(s.w)),
      })),
    };
  }
  const system = { rule: engineAutoRule(), frame: { ...MATCH_FRAME }, grid: { ...MATCH_GRID }, tooLittleLamp: engineTooLittleLamp(), modes };
  _lampSystemCache.set(flat, system);
  return system;
}

/** The tool's generated block: the system as a literal, arrays of numbers on one line. */
function renderLampSystem(source, flat) {
  const json = JSON.stringify(lampSystem(source, flat), null, 2)
    .replace(/\[\s+([-0-9.e,\s]+?)\s+\]/g, (m, inner) => '[' + inner.split(/,\s*/).join(', ') + ']')
    .replace(/\{\s+([^{}[\]]+?)\s+\}/g, (m, inner) => '{ ' + inner.replace(/\s*\n\s*/g, ' ') + ' }')
    .split('\n').map((l, i) => (i === 0 ? l : '  ' + l)).join('\n');
  return LAMPSTRENGTH_START + ' (build.js, from tokens.json and field.js: DECISIONS 093. Do not edit.) */' + '\n' + '  const SYSTEM = ' + json + ';' + '\n' + '  ' + LAMPSTRENGTH_END;
}

/**
 * What derive_ramp.js needs to solve a status's words as build.js solves Vellum's own (DECISIONS
 * 076): the target and the tint alpha from semantic.color.status-*-fg's solve, the surfaces at the
 * edge of the lamp window in each mode (the bare field, a sheet, a tray and the nav sheet), and
 * Vellum's five colours with their shipped, solved words. Memoised per token tree.
 */
const _statusSolveCache = new WeakMap();
function statusSolveSystem(source, flat, solved) {
  if (_statusSolveCache.has(flat)) return _statusSolveCache.get(flat);
  const win = lampWindow(source);
  if (!win) throw new BuildError('semantic.lamp declares no design.vellum.window, so Matched and Custom status words have no edge to be solved against.');
  const order = ['red', 'amber', 'emerald', 'cyan', 'purple'];
  const specs = order.map((n) => (flat[`semantic.color.status-${n}-fg`].$extensions || {})[SOLVE_EXT]);
  if (specs.some((s) => !s || s.kind !== 'text' || typeof s.target !== 'number' || !s.on || typeof s.on.alpha !== 'number')) {
    throw new BuildError('semantic.color.status-*-fg must carry a text solve with a target and an on.alpha, so Matched and Custom words can be solved.');
  }
  if (specs.some((s) => s.target !== specs[0].target || s.on.alpha !== specs[0].on.alpha)) {
    throw new BuildError('semantic.color.status-*-fg must share one target and tint alpha; Matched and Custom solve against one set of grounds.');
  }
  const modes = {};
  for (const mode of ['light', 'dark']) {
    const field = greyAt(mode === 'light' ? win.light : win.dark);
    modes[mode] = { backdrops: surfacesOver(field, flat, mode).map(([, rgb]) => rgb) };
  }
  const standard = {};
  for (const n of order) {
    const entry = solved[`semantic.color.status-${n}-fg`];
    standard[n] = {
      colour: String(resolveMode(flat[`semantic.color.status-${n}`], flat, 'light')).toUpperCase(),
      fg: entry.light,
      fgDark: entry.dark,
    };
  }
  const system = { target: specs[0].target, tintAlpha: specs[0].on.alpha, modes, standard };
  _statusSolveCache.set(flat, system);
  return system;
}

/** The tool's generated block: the grounds as a literal, arrays of numbers on one line. */
function renderStatusSolve(source, flat, solved) {
  const json = JSON.stringify(statusSolveSystem(source, flat, solved), null, 2)
    .replace(/\[\s+([-0-9.e,\s]+?)\s+\]/g, (m, inner) => '[' + inner.split(/,\s*/).join(', ') + ']')
    .replace(/\{\s+([^{}[\]]+?)\s+\}/g, (m, inner) => '{ ' + inner.replace(/\s*\n\s*/g, ' ') + ' }');
  return STATUSSOLVE_START + ' (build.js, from tokens.json: DECISIONS 076. Do not edit.) */' + '\n' + 'const STATUS_SOLVE = ' + json + ';' + '\n' + STATUSSOLVE_END;
}

/**
 * The --lamp-strength of each mode for a lamp set. `lamps` is { light, dark }, each as fieldWorst takes it ({ [n]: { rgb, opacity } });
 * options as lamp_strength.js's strengthFor takes them: builtIn ('light' unless the page says data-field-built-in="dark"), strength
 * ({ light, dark }, the page's data-field-strength per mode, where set) and canvas. Returns { light, dark, follow, raw, target, measured, reason }.
 */
function lampStrength(source, flat, lamps, options = {}) {
  return LAMP_TOOL.strengthFor(lamps, { ...options, system: lampSystem(source, flat) });
}

/**
 * Tokens whose values the build works out rather than reads (DECISIONS 093): semantic.lamp.strength, whose built-in mode (light) is its
 * $value and whose dark value is the engine's pick for Vellum's own lamps. Returns { [path]: { light, dark } } as emitted strings.
 */
function derivedTokens(source, flat) {
  const out = {};
  const p = 'semantic.lamp.strength';
  if (flat[p] && (flat[p].$extensions || {})['design.vellum.derive'] === 'automatic') {
    const lamps = { light: systemLamps(source, flat, 'light'), dark: systemLamps(source, flat, 'dark') };
    const found = lampStrength(source, flat, lamps);
    out[p] = { light: String(resolveMode(flat[p], flat, 'light')), dark: String(found.dark) };
  }
  return out;
}

/* ------------------------------------------------ tokens.generated.js output */

function renderGeneratedJs(data, source) {
  return `/**
 * GENERATED by build.js from ../spec/tokens.json — do not edit.
 *
 * The workbench foundation cards read this so every swatch, scale row, and
 * coverage table renders the value the CSS actually ships. A doc page and the
 * stylesheet cannot disagree if neither one holds a literal.
 *
 * Deliberately a CLASSIC script, not an ES module. The workbench is opened
 * straight from disk, and browsers fetch ES modules with CORS — which a file://
 * origin cannot satisfy, so \`import\` would leave every card blank. A classic
 * script assigning to a global works over file://, over http, and in Node.
 *
 * Browser:  <script src="../tokens.generated.js"></script>
 *           const { LIGHT, DARK, META } = VellumTokens;
 * Node:     const { LIGHT } = require('./tokens.generated.js');
 */
var VellumTokens = (function () {
  /** Resolved values, keyed by CSS custom-property name. */
  var LIGHT = ${JSON.stringify(data.light, null, 2)};
  var DARK = ${JSON.stringify(data.dark, null, 2)};

  /** Path, $type, alias target, dual-mode flag, and description per token. */
  var META = ${JSON.stringify(data.meta, null, 2)};

  return {
    NAME: ${JSON.stringify(source.name)},
    VERSION: ${JSON.stringify(source.version)},
    LIGHT: LIGHT,
    DARK: DARK,
    META: META,

    /** Values for whichever mode is currently active on <html>. */
    active: function () {
      return document.documentElement.getAttribute('data-theme') === 'dark' ? DARK : LIGHT;
    },

    /** Both modes for one custom property, e.g. modes('--color-text-primary'). */
    modes: function (name) {
      return { light: LIGHT[name], dark: DARK[name] };
    },

    /** Every custom property under a group prefix, e.g. group('--radius-'). */
    group: function (prefix) {
      return Object.keys(META).filter(function (n) { return n.indexOf(prefix) === 0; });
    },

    /** Every custom property whose token path starts with a prefix. */
    byPath: function (prefix) {
      return Object.keys(META).filter(function (n) { return META[n].path.indexOf(prefix) === 0; });
    },
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = VellumTokens;
`;
}

/* ============================================================================
   Manifest and workbench navigation
   ----------------------------------------------------------------------------
   The @dsCard marker on line 1 of each card, and the @dsExample marker in each
   example entry, are the single authority for how a card is named. The manifest
   and the sidebar are both generated from them, so the three cannot drift apart.
   ========================================================================== */

const GROUP_ORDER = ['Foundations', 'Components'];

// Reading order, not alphabetical order. The grammar comes first because it is the
// document that decides whether everything after it may be changed; the rest runs
// from the most primitive decision (colour, type) outward to the most composed.
const CARD_ORDER = [
  'foundations/grammar.html',
  'foundations/color.html',
  'foundations/type.html',
  'foundations/sheets.html',
  'foundations/layout.html',
  'foundations/icons.html',
  'foundations/wayfinding.html',
  'foundations/antipatterns.html',
  'foundations/states.html',
  'foundations/specimen.html',
  'foundations/print.html',
  'components/buttons.html',
  'components/console.html',
  'components/cards.html',
  'components/navigation.html',
  'components/forms.html',
  'components/table.html',
  'components/dialog.html',
];

function collect(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) collect(p, out);
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

const attrOf = (text, key) => {
  const m = new RegExp(`${key}="([^"]*)"`).exec(text);
  return m ? m[1].replace(/&amp;/g, '&') : null;
};

const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/'/g, '&#39;');

/* ------------------------------------------------------------------ build */

/**
 * Compute every build output from the current tokens.json and markers, in memory.
 * Reads, never writes. Throws BuildError where the build would have refused.
 *
 * Returns { outputs: [{ path, label, text }], stats }. The styles.css and
 * index.html texts are the WHOLE file with the generated region spliced in, so
 * each output can be compared with, or written over, its file as a unit.
 */
function generate() {
  const source = JSON.parse(fs.readFileSync(TOKENS_PATH, 'utf8'));
  const flat = flatten(source);

  // Only colours are emitted from the primitive layer — every other primitive is
  // reachable through semantics, which is the point of having a semantic layer.
  //
  // Colours are the exception because two legitimate cases need a mode-INVARIANT
  // reference: a tonal ramp used as a palette, and a material or ink sample that
  // must show the same value in both modes (a bead-blasted aluminium swatch stays
  // the light value under dark — it is depicting a physical substrate, not a UI surface).
  const primitivePaths = Object.keys(flat).filter((p) => /^primitive\.color\./.test(p));
  const semanticPaths = Object.keys(flat).filter((p) => p.startsWith('semantic.'));

  const errors = [];

  // Every dual-mode token must actually declare a dark value. This is the
  // check that makes "light AND dark for every one" enforceable rather than aspirational.
  for (const p of semanticPaths.filter(isDualMode)) {
    const ext = flat[p].$extensions && flat[p].$extensions[MODE_EXT];
    if (!ext || ext.dark === undefined) {
      errors.push(`${p} is missing its dark value ($extensions['${MODE_EXT}'].dark)`);
    }
  }
  if (errors.length) throw new BuildError('Token build failed:', errors);

  // The readable roles, solved against the lamp window before anything is emitted (DECISIONS 076).
  const solved = solveRoles(source, flat);
  // What is emitted: the solved roles, and the tokens the build works out (DECISIONS 093: the plain lamps' automatic strength).
  const emitted = { ...solved, ...derivedTokens(source, flat) };

  function emitGroup(paths, mode, label) {
    const lines = [];
    let lastGroup = null;
    for (const p of paths) {
      const group = p.split('.').slice(0, 2).join('.');
      if (group !== lastGroup) {
        if (lastGroup !== null) lines.push('');
        lines.push(`  /* ${group.replace('.', ' · ')}${label ? ` (${label})` : ''} */`);
        lastGroup = group;
      }
      const token = flat[p];
      lines.push(`  ${cssName(p)}: ${withFill(p, mode, emitValue(p, token, flat, mode, emitted))};`);
    }
    return lines.join('\n');
  }

  const iceBlock = [
    `${START} — built from ../spec/tokens.json by build.js.`,
    `   Do not edit between these markers; your changes will be overwritten.`,
    `   Component CSS below the END marker is hand-written and is never touched. */`,
    '',
    ':root {',
    emitGroup(primitivePaths, 'light', null),
    '',
    emitGroup(semanticPaths, 'light', null),
    '}',
    '',
    '/* Light mode, by name (DECISIONS 089). :root is light already; this block says the same thing about any element that carries',
    '   data-theme="light", so the background engine can ask a dark page for its light colours (a hidden probe with the attribute) without',
    '   writing to the page. It redeclares exactly the roles the dark block redeclares, with their light values. A page that repoints a',
    '   mode-dependent role in light writes its rule on `:root, [data-theme="light"]`, so the probe sees it too (check 4ai). */',
    '[data-theme="light"] {',
    '  color-scheme: light;',
    emitGroup(semanticPaths.filter(isDualMode), 'light', 'Light'),
    '}',
    '',
    '/* Dark mode. Only the mode-dependent roles are redeclared — everything',
    '   else inherits from :root, so a role can never exist in one mode only.',
    '   Dark is a screen mode: paper always takes the light values, whatever mode',
    '   the reader printed from (GRAMMAR §2.11, DECISIONS 042). */',
    '@media screen {',
    '[data-theme="dark"] {',
    emitGroup(semanticPaths.filter(isDualMode), 'dark', 'Dark'),
    '}',
    '}',
    '',
    END,
  ].join('\n');

  /* --------------------------------------------------- splice into styles.css */

  const css = fs.readFileSync(STYLES_PATH, 'utf8');
  const startIdx = css.indexOf(START);
  const endIdx = css.indexOf(END);

  if (startIdx === -1 || endIdx === -1) {
    throw new BuildError('styles.css is missing the GENERATED:TOKENS markers.', [`Expected "${START} ... ${END}".`]);
  }

  let nextCss = css.slice(0, startIdx) + iceBlock + css.slice(endIdx + END.length);

  // The lamp layers, in their own block beside the hand-written .light-table rule: they are
  // rules on an element, not custom properties, so they do not belong in the token block.
  const lampsStartIdx = nextCss.indexOf(LAMPS_START);
  const lampsEndIdx = nextCss.indexOf(LAMPS_END);
  if (lampsStartIdx === -1 || lampsEndIdx === -1) {
    throw new BuildError('styles.css is missing the GENERATED:LAMPS markers.', [`Expected "${LAMPS_START} ... ${LAMPS_END}".`]);
  }
  nextCss = nextCss.slice(0, lampsStartIdx) + renderLamps(source, flat) + nextCss.slice(lampsEndIdx + LAMPS_END.length);

  /* ---------------------------------------------- tokens.generated.js data */

  const data = { light: {}, dark: {}, meta: {} };
  for (const p of [...primitivePaths, ...semanticPaths]) {
    const token = flat[p];
    const name = cssName(p);
    data.light[name] = emitValue(p, token, flat, 'light', emitted);
    data.dark[name] = emitValue(p, token, flat, 'dark', emitted);
    data.meta[name] = {
      path: p,
      type: token.$type || null,
      alias: typeof token.$value === 'string' && token.$value.startsWith('{') ? token.$value.slice(1, -1) : null,
      dualMode: isDualMode(p),
      description: token.$description || null,
    };
    // A status role says whether its job is fixed (with the hue range it may move in) or free,
    // so a card can state the rule from the tokens (GRAMMAR §3.9, DECISIONS 058).
    const status = (token.$extensions || {})['design.vellum.status'];
    if (status) data.meta[name].status = status;
    // A solved role names its seeds and target instead of an alias: what it ships is computed (DECISIONS 076).
    if (solved[p]) {
      data.meta[name].alias = null;
      data.meta[name].solved = { kind: solved[p].kind, target: solved[p].target, modes: solved[p].modes, seed: solved[p].seed };
    }
  }

  const generatedJs = renderGeneratedJs(data, source);

  /* ------------------------------------------------------ cards and examples */

  const cards = [];
  const examples = [];

  for (const file of collect(DS_DIR)) {
    const relPath = path.relative(DS_DIR, file).replace(/\\/g, '/');
    // A card marker is always line 1. An example marker sits in the preamble, which
    // for a .dc.html canvas file runs past its <helmet> block — hence the wider window.
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const head = lines[0];
    const preamble = lines.slice(0, 14).join('\n');

    if (head.includes('@dsCard')) {
      cards.push({
        path: relPath,
        group: attrOf(head, 'group'),
        viewport: attrOf(head, 'viewport'),
        subtitle: attrOf(head, 'subtitle'),
        name: attrOf(head, 'name'),
      });
    }
    if (preamble.includes('@dsExample')) {
      // Scope attribute lookup to the marker line so an example's own page content
      // can never be mistaken for its metadata.
      const exMarker = preamble.split('\n').find((l) => l.includes('@dsExample'));
      // minWidth marks a FIXED-VIEWPORT format (GRAMMAR 2.12): a deck is composed
      // at a fixed aspect and is not expected to reflow. Everything without it must
      // be responsive, and the validator enforces exactly that split.
      const minWidth = attrOf(exMarker, 'minWidth');
      examples.push({
        name: attrOf(exMarker, 'name'),
        description: attrOf(exMarker, 'description'),
        folder: path.dirname(relPath),
        entryPath: relPath,
        ...(minWidth ? { minWidth: Number(minWidth) } : {}),
      });
    }
  }

  cards.sort((a, b) => {
    const g = GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group);
    if (g !== 0) return g;
    const ia = CARD_ORDER.indexOf(a.path);
    const ib = CARD_ORDER.indexOf(b.path);
    // A card not yet listed sorts to the end of its group rather than disappearing.
    return (ia === -1 ? Infinity : ia) - (ib === -1 ? Infinity : ib) || a.path.localeCompare(b.path);
  });

  const unordered = cards.filter((c) => !CARD_ORDER.includes(c.path));
  examples.sort((a, b) => a.name.localeCompare(b.name));

  /* --------------------------------------------------------------- manifest */

  const existing = fs.existsSync(MANIFEST_PATH) ? JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) : {};

  const manifest = {
    namespace: 'Vellum',
    // Vestigial, and preserved rather than dropped on purpose. Both have been
    // empty since RC1 and nothing here populates them: the Design System pane
    // builds its index from the @dsCard marker on each card's first line, which
    // is what `cards` below carries. `existing.* || []` means that if the host
    // ever writes into them, a local rebuild will not erase it — which is why
    // these are not simply deleted while the sync remains untested.
    components: existing.components || [],
    startingPoints: existing.startingPoints || [],
    cards,
    examples,
    hasThumbnailHtml: fs.existsSync(path.join(DS_DIR, 'thumbnail.html')),
    globalCssPaths: ['styles.css'],
    // Advertise the roles, not the ramps: a consumer picking a colour should be
    // choosing by meaning, and the ramps are reachable through them.
    tokens: semanticPaths
      .filter((p) => isDualMode(p) || /^semantic\.(font|radius|blur|type)\./.test(p))
      .map((p) => ({
        name: cssName(p),
        value: emitValue(p, flat[p], flat, 'light', emitted),
        kind: (flat[p].$type || 'other').toLowerCase(),
        definedIn: 'styles.css',
      })),
    themes: [
      { name: 'Light', selector: ':root', description: 'Light mode. Light ground, sheets lit from behind.' },
      { name: 'Dark', selector: '[data-theme="dark"]', description: 'Dark mode. Dark ground, dark sheets over dim lamps.' },
    ],
    fonts: [],
    brandFonts: [
      { family: 'Geist', status: 'ok', tokens: ['--font-display'], path: 'styles.css' },
      { family: 'Inter', status: 'ok', tokens: ['--font-body'], path: 'styles.css' },
      { family: 'JetBrains Mono', status: 'ok', tokens: ['--font-mono'], path: 'styles.css' },
    ],
    source: 'spa',
  };

  const manifestJson = JSON.stringify(manifest, null, 2) + '\n';

  /* ------------------------------------------------------ workbench sidebar */

  const navLines = [NAV_START];
  let lastGroup = null;
  for (const card of cards) {
    if (card.group !== lastGroup) {
      navLines.push(`    <div class="nav-section-title">${escHtml(card.group)}</div>`);
      lastGroup = card.group;
    }
    navLines.push(
      `    <div class="nav-item" onclick="loadCard('${card.path}', this)">${escHtml(card.name)}</div>`
    );
  }
  navLines.push('    <div class="nav-section-title">Examples</div>');
  for (const ex of examples) {
    navLines.push(
      `    <div class="nav-item" onclick="loadCard('${ex.entryPath}', this)">${escHtml(ex.name)}</div>`
    );
  }
  navLines.push(`    <div class="nav-item" onclick="loadCard('thumbnail.html', this)">Cover Thumbnail</div>`);
  navLines.push(`    ${NAV_END}`);

  const indexHtml = fs.readFileSync(INDEX_PATH, 'utf8');
  const navStartIdx = indexHtml.indexOf(NAV_START);
  const navEndIdx = indexHtml.indexOf(NAV_END);
  if (navStartIdx === -1 || navEndIdx === -1) {
    throw new BuildError('index.html is missing the GENERATED:NAV markers.');
  }
  const nextIndexHtml =
    indexHtml.slice(0, navStartIdx) + navLines.join('\n').trimStart() + indexHtml.slice(navEndIdx + NAV_END.length);

  // The engine's own copy of the soft cap, spliced between its markers (field.js is hand-written everywhere else).
  const fieldText = fs.readFileSync(FIELD_PATH, 'utf8');
  const capStartIdx = fieldText.indexOf(CAP_START);
  const capEndIdx = fieldText.indexOf(CAP_END);
  if (capStartIdx === -1 || capEndIdx === -1) {
    throw new BuildError('field.js is missing the GENERATED:FIELDCAP markers.', [`Expected "${CAP_START} ... ${CAP_END}".`]);
  }
  const cappedField = fieldText.slice(0, capStartIdx) + renderFieldCap(source, flat) + fieldText.slice(capEndIdx + CAP_END.length);
  const fillStartIdx = cappedField.indexOf(BRANDFILL_START);
  const fillEndIdx = cappedField.indexOf(BRANDFILL_END);
  if (fillStartIdx === -1 || fillEndIdx === -1) {
    throw new BuildError('field.js is missing the GENERATED:BRANDFILL markers.', [`Expected "${BRANDFILL_START} ... ${BRANDFILL_END}".`]);
  }
  const nextField = cappedField.slice(0, fillStartIdx) + renderBrandFill(source, flat) + cappedField.slice(fillEndIdx + BRANDFILL_END.length);

  // The fit module's copy of field.js's palette-fit section (S5), spliced between its markers. It is read from nextField, the field.js this
  // build is about to write, so the copy carries this build's cap and not the one on disk.
  const fitText = fs.existsSync(FIT_PATH) ? fs.readFileSync(FIT_PATH, 'utf8') : null;
  if (fitText === null) throw new BuildError('field_fit.js is missing.', ["Expected it beside field.js: it carries the engine's fit for node, between its GENERATED:FIT markers."]);
  const fitStartIdx = fitText.indexOf(FIT_START);
  const fitEndIdx = fitText.indexOf(FIT_END);
  if (fitStartIdx === -1 || fitEndIdx === -1) {
    throw new BuildError('field_fit.js is missing the GENERATED:FIT markers.', [`Expected "${FIT_START} ... ${FIT_END}".`]);
  }
  const nextFit = fitText.slice(0, fitStartIdx) + renderFieldFit(nextField) + fitText.slice(fitEndIdx + FIT_END.length);

  // The lamp strength tool's copy of the system's lamps (DECISIONS 093), spliced between its markers.
  const toolText = fs.readFileSync(LAMP_TOOL_PATH, 'utf8');
  const toolStartIdx = toolText.indexOf(LAMPSTRENGTH_START);
  const toolEndIdx = toolText.indexOf(LAMPSTRENGTH_END);
  if (toolStartIdx === -1 || toolEndIdx === -1) {
    throw new BuildError('lamp_strength.js is missing the GENERATED:LAMPSTRENGTH markers.', [`Expected "${LAMPSTRENGTH_START} ... ${LAMPSTRENGTH_END}".`]);
  }
  const nextTool = toolText.slice(0, toolStartIdx) + renderLampSystem(source, flat) + toolText.slice(toolEndIdx + LAMPSTRENGTH_END.length);

  // The plain lamps' window hold (S10d), spliced between palette_lamps.js's markers: the one copy of the worst-point search that node and the panel run.
  const palText = fs.readFileSync(PALETTE_LAMPS_PATH, 'utf8');
  const palStartIdx = palText.indexOf(LAMPWINDOW_START);
  const palEndIdx = palText.indexOf(LAMPWINDOW_END);
  if (palStartIdx === -1 || palEndIdx === -1) {
    throw new BuildError('palette_lamps.js is missing the GENERATED:LAMPWINDOW markers.', [`Expected "${LAMPWINDOW_START} ... ${LAMPWINDOW_END}".`]);
  }
  const nextPal = palText.slice(0, palStartIdx) + renderLampWindow(source, flat) + palText.slice(palEndIdx + LAMPWINDOW_END.length);

  // The ramp tool's copy of the status grounds and Vellum's solved words (DECISIONS 076).
  const rampText = fs.readFileSync(RAMP_PATH, 'utf8');
  const rampStartIdx = rampText.indexOf(STATUSSOLVE_START);
  const rampEndIdx = rampText.indexOf(STATUSSOLVE_END);
  if (rampStartIdx === -1 || rampEndIdx === -1) {
    throw new BuildError('derive_ramp.js is missing the GENERATED:STATUSSOLVE markers.', [`Expected "${STATUSSOLVE_START} ... ${STATUSSOLVE_END}".`]);
  }
  const nextRamp = rampText.slice(0, rampStartIdx) + renderStatusSolve(source, flat, solved) + rampText.slice(rampEndIdx + STATUSSOLVE_END.length);

  return {
    outputs: [
      { path: FIELD_PATH, label: 'field.js GENERATED:FIELDCAP block', text: nextField },
      { path: FIT_PATH, label: 'field_fit.js GENERATED:FIT block', text: nextFit },
      { path: LAMP_TOOL_PATH, label: 'lamp_strength.js GENERATED:LAMPSTRENGTH block', text: nextTool },
      { path: PALETTE_LAMPS_PATH, label: 'palette_lamps.js GENERATED:LAMPWINDOW block', text: nextPal },
      { path: RAMP_PATH, label: 'derive_ramp.js GENERATED:STATUSSOLVE block', text: nextRamp },
      { path: STYLES_PATH, label: 'styles.css GENERATED:TOKENS and GENERATED:LAMPS blocks', text: nextCss },
      { path: GENERATED_JS_PATH, label: 'tokens.generated.js', text: generatedJs },
      { path: MANIFEST_PATH, label: '_ds_manifest.json', text: manifestJson },
      { path: INDEX_PATH, label: 'index.html GENERATED:NAV sidebar', text: nextIndexHtml },
    ],
    stats: {
      primitives: primitivePaths.length,
      semantics: semanticPaths.length,
      dual: semanticPaths.filter(isDualMode).length,
      cards: cards.length,
      examples: examples.length,
      unordered: unordered.map((c) => c.path),
      entries: Object.keys(data.meta).length,
      advertised: manifest.tokens.length,
    },
  };
}

/* ------------------------------------------------------------------ write */

function main() {
  let built;
  try {
    built = generate();
  } catch (e) {
    if (!(e instanceof BuildError)) throw e;
    console.error(`\x1b[31m✖ ${e.headline}\x1b[0m`);
    e.details.forEach((d) => console.error('  ' + d));
    process.exit(1);
  }

  const { outputs, stats } = built;
  if (stats.unordered.length) {
    console.warn(`  ⚠ not in CARD_ORDER, appended to group: ${stats.unordered.join(', ')}`);
  }
  for (const o of outputs) fs.writeFileSync(o.path, o.text, 'utf8');
  // The two guides an agent reads are spliced from agent-shared.md (DECISIONS 080); check 4af compares them.
  const guides = require(path.join(DS_DIR, 'agent_guides.js')).write().filter((g) => g.exists);

  console.log('=== Vellum: build ===');
  console.log(`  source        ${path.relative(DS_DIR, TOKENS_PATH).replace(/\\/g, '/')}`);
  console.log(`  primitives    ${stats.primitives} ramp steps emitted`);
  console.log(`  semantics     ${stats.semantics} roles (${stats.dual} dual-mode, ${stats.semantics - stats.dual} mode-invariant)`);
  console.log(`  cards         ${stats.cards} from @dsCard markers`);
  console.log(`  examples      ${stats.examples} from @dsExample markers`);
  console.log(`  -> field.js              GENERATED:FIELDCAP block spliced`);
  console.log(`  -> field_fit.js          GENERATED:FIT block spliced from field.js`);
  console.log(`  -> palette_lamps.js      GENERATED:LAMPWINDOW block spliced (the window hold's search and the system's lamps)`);
  console.log(`  -> styles.css            token block and lamp layers spliced between markers`);
  console.log(`  -> tokens.generated.js   ${stats.entries} entries`);
  console.log(`  -> _ds_manifest.json     ${stats.advertised} tokens advertised`);
  console.log(`  -> index.html            sidebar regenerated`);
  console.log(`  -> agent guides          ${guides.length} spliced from agent-shared.md (${guides.map((g) => path.basename(g.file)).join(', ')})`);

  // The Design System export is derived from the outputs just written, so it
  // runs last. It writes to dist/design-system/ (git-ignored), never into the
  // system, and check 4t-export compares it with the sources. DECISIONS 063 follow-up.
  const { writeExport } = require(path.join(DS_DIR, 'export_design_system.js'));
  const exported = writeExport({ quiet: true });
  console.log(`  -> dist/design-system/   ${Object.keys(exported.files).length} files, ${exported.report.carried.length} tokens carried, ${exported.report.dropped.length} dropped`);
  if (exported.problems.length) {
    console.error(`\x1b[31m✖ The Design System export breaks the format's rules:\x1b[0m`);
    exported.problems.forEach((p) => console.error('  ' + p));
    process.exit(1);
  }
  console.log('\x1b[32m✔ Build passed\x1b[0m');
}

module.exports = {
  generate, BuildError, fieldCaps, START, END, NAV_START, NAV_END, LAMPS_START, LAMPS_END, CAP_START, CAP_END, BRANDFILL_START, BRANDFILL_END,
  flatten, resolveMode, solveRoles, lampWindow, surfacesOver, fieldWorst, systemLamps, colour, SOLVE_EXT, WINDOW_EXT,
  lampStrength, lampSystem, derivedTokens, engineAutoRule, LAMPSTRENGTH_START, LAMPSTRENGTH_END,
  statusSolveSystem, STATUSSOLVE_START, STATUSSOLVE_END, FIT_START, FIT_END, renderFieldFit, LAMPWINDOW_START, LAMPWINDOW_END, renderLampWindow, fieldWorstSteps, fieldData,
};

if (require.main === module) main();
