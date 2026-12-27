#!/usr/bin/env node
/**
 * Derive a Vellum ramp from a brand colour.
 *
 *   node derive_ramp.js "#0F62FE"
 *   node derive_ramp.js "#0F62FE" --name brand --css
 *   node derive_ramp.js --palettes "#38BDF8,#A855F7"
 *
 * The rule, stated in GRAMMAR.md §3.4: take the hue angle of the colour, walk
 * nine fixed CIELAB L* targets, and at each rung take chroma =
 * min(target, gamut maximum). A step number therefore means the same lightness
 * in every hue, which is what lets contrast be reasoned about without checking
 * each ramp.
 *
 * The brand colour itself is NOT rounded to a rung. It goes in exactly as given
 * and drives the accent and the lamps; this ramp supplies its tints and shades.
 *
 * `--verify` regenerates the five shipped ramps and diffs them against
 * tokens.json, so the tool and the token file cannot drift apart.
 */

const L_TARGET = { 100: 95, 200: 89, 300: 82, 400: 74, 500: 65, 600: 55, 700: 45, 800: 36, 900: 29 };
const C_TARGET = { 100: 0.030, 200: 0.062, 300: 0.098, 400: 0.126, 500: 0.145, 600: 0.138, 700: 0.120, 800: 0.100, 900: 0.082 };
const STEPS = Object.keys(L_TARGET);

/* ------------------------------------------------------------ colour maths */
const srgbToLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linToSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

function hexToRgb(h) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h).trim());
  if (!m) throw new Error(`not a 6-digit hex colour: ${h}`);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
}
const rgbToHex = (v) =>
  '#' + v.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0').toUpperCase()).join('');

function linToOklab([r, g, b]) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}
function oklabToLin([L, a, b]) {
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.2914855480 * b, 3);
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}
const oklchToLin = (L, C, hDeg) => {
  const h = (hDeg * Math.PI) / 180;
  return oklabToLin([L, C * Math.cos(h), C * Math.sin(h)]);
};
const inGamut = (v) => v.every((x) => x >= -0.0005 && x <= 1.0005);
const maxChroma = (L, h) => {
  let lo = 0, hi = 0.4;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (inGamut(oklchToLin(L, m, h))) lo = m; else hi = m; }
  return lo;
};
const labL = ([r, g, b]) => {
  const Y = 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b);
  return 116 * (Y > 0.008856 ? Math.cbrt(Y) : 7.787 * Y + 16 / 116) - 16;
};
const hueOf = (hex) => {
  const [, a, b] = linToOklab(hexToRgb(hex).map(srgbToLin));
  return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
};

/* -------------------------------------------------------------- the ladder */
function deriveRamp(hex) {
  return { hue: hueOf(hex), steps: deriveRampAtHue(hueOf(hex)) };
}

function deriveRampAtHue(hue, chromaScale = 1, only = STEPS) {
  // The gamut maximum depends on lightness and hue, not on the step, so one walk of the
  // lightness ladder serves every step asked for. Keeping the per-step comparison in the same
  // order (and the same `<`, never `<=`) leaves each result exactly what it was.
  const out = {};
  for (const step of only) out[step] = null;
  for (let okL = 0.05; okL <= 1.0; okL += 0.0004) {
    const maxC = maxChroma(okL, hue);
    for (const step of only) {
      const target = L_TARGET[step];
      const C = Math.min(C_TARGET[step] * chromaScale, maxC);
      const rgb = oklchToLin(okL, C, hue).map(linToSrgb);
      const L = labL(rgb);
      const err = Math.abs(L - target);
      if (!out[step] || err < out[step].err) out[step] = { err, hex: rgbToHex(rgb), L };
    }
  }
  return out;
}

// A status's three values (GRAMMAR §3.9): the colour is the 500 rung, light-mode text the 700,
// dark-mode text the 500 again.
function deriveStatus(hex) {
  const { hue, steps } = deriveRamp(hex);
  return { hue, colour: steps[500].hex, fg: steps[700].hex, fgDark: steps[500].hex };
}

/* ---------------------------------------------- status themes (GRAMMAR §3.9)
 *
 * Standard is Vellum's five, unchanged. Matched chooses all five together from a site's palette,
 * so the set looks like the brand rather than like five unrelated alerts. Custom lets a user pick
 * any colour for any status, which is the point of it: the families, the margin, the closed gap
 * and the 40° separation do not bind Custom.
 *
 * The rules, weights and thresholds below are Vellum's numbers, from the status prototype. The 500
 * rung is the colour the prototype fixed; it is never moved. The words are solved like Standard's,
 * against the same tint over the same surfaces (DECISIONS 076), so only the 500 is derived in the
 * walk: a palette stays under two seconds instead of about six.
 */
const STATUS_THEME = {
  order: ['emerald', 'cyan', 'purple', 'amber', 'red'],   // the prototype's walk order
  standard: { red: '#F07B74', amber: '#D98E1E', emerald: '#13B37D', cyan: '#00ADCA', purple: '#B68AEB' },
  family: { red: [-15, 35], amber: [40, 95], emerald: [120, 170] },   // red wraps through 0°
  vivid: 0.06,          // below this OKLab chroma a colour is grey and cannot carry a status hue
  freeChroma: 0.145,    // the 500 rung's target chroma, C_TARGET[500]
  minDistance: 0.11,    // the standard set's closest pair is 0.112
  minGap: 39.5,         // degrees; the 40° rule, with a half-degree of rounding room
  familyGap: 35,        // two statuses inside fixed families may sit this close
  freeFrom: 200, freeTo: 335, freeStep: 5,
  mood: { min: 0.75, max: 1.25, step: 0.05 },   // the whole palette's chroma, as a scale on the ramps
  strengthMax: 1.3,     // Custom keeps a colour's chroma, softer or stronger, but never above this
};

/* GENERATED:STATUSSOLVE:START (build.js, from tokens.json: DECISIONS 076. Do not edit.) */
const STATUS_SOLVE = {
  "target": 4.5,
  "tintAlpha": 0.12,
  "modes": {
    "light": {
      "backdrops": [
        [220.6743180269198, 220.6743180269198, 220.6743180269198],
        [242.98601130942194, 242.98601130942194, 242.98601130942194],
        [251.3958033928266, 251.3958033928266, 251.3958033928266],
        [240.50114770403798, 242.20114770403796, 244.75114770403798]
      ]
    },
    "dark": {
      "backdrops": [
        [48.29081502292179, 48.29081502292179, 48.29081502292179],
        [41.29031680500018, 41.48321680500018, 41.676116805000184],
        [39.28393010385767, 39.532116453857675, 39.78030280385767],
        [26.429081502292178, 26.429081502292178, 29.12908150229218]
      ]
    }
  },
  "standard": {
    "red": { "colour": "#F07B74", "fg": "#98403C", "fgDark": "#FA847C" },
    "amber": { "colour": "#D98E1E", "fg": "#864F00", "fgDark": "#E2972C" },
    "emerald": { "colour": "#13B37D", "fg": "#006944", "fgDark": "#27BC85" },
    "cyan": { "colour": "#00ADCA", "fg": "#006478", "fgDark": "#1CB5D2" },
    "purple": { "colour": "#B68AEB", "fg": "#6F4C97", "fgDark": "#C093F5" }
  }
};
/* GENERATED:STATUSSOLVE:END */

const oklabOf = (hex) => linToOklab(hexToRgb(hex).map(srgbToLin));
const chromaOf = (hex) => { const [, a, b] = oklabOf(hex); return Math.hypot(a, b); };
const oklabDistance = (x, y) => {
  const p = oklabOf(x), q = oklabOf(y);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};
const roundTo = (v, step) => Math.round(v / step) * step;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };
const normalHex = (hex, what) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) throw new Error(`${what} is not a 6-digit hex colour: ${hex}`);
  return '#' + m[1].toUpperCase();
};

/* The words on a status's tint, solved as build.js solves Vellum's own (DECISIONS 076): keep the 500
 * colour's OKLab hue and chroma, move only its lightness until the text reaches the target on the
 * tint over every surface at the edge of the lamp window. The surfaces and the target are generated
 * into STATUS_SOLVE above from tokens.json, so a token change cannot leave this stale. */
const rgbLum = ([r, g, b]) => 0.2126 * srgbToLin(r / 255) + 0.7152 * srgbToLin(g / 255) + 0.0722 * srgbToLin(b / 255);
const contrastRgb = (a, b) => {
  const x = rgbLum(a), y = rgbLum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const overRgb = (fg, alpha, bg) => [0, 1, 2].map((i) => alpha * fg[i] + (1 - alpha) * bg[i]);
const rgb255Of = (hex) => hexToRgb(hex).map((v) => v * 255);
/** The status's tint at STATUS_SOLVE.tintAlpha over each surface at the window's edge. */
const statusBackdrops = (colour) => ({
  light: STATUS_SOLVE.modes.light.backdrops.map((bg) => overRgb(rgb255Of(colour), STATUS_SOLVE.tintAlpha, bg)),
  dark: STATUS_SOLVE.modes.dark.backdrops.map((bg) => overRgb(rgb255Of(colour), STATUS_SOLVE.tintAlpha, bg)),
});
/** The lightest (light) or darkest (dark) hex on `colour`'s hue and chroma that reaches the target. */
function solveStatusText(colour, mode) {
  const [, a, b] = oklabOf(colour);
  const C = Math.hypot(a, b);
  const h = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  const backdrops = mode === 'light' ? statusBackdrops(colour).light : statusBackdrops(colour).dark;
  const worst = (rgb) => Math.min(...backdrops.map((bg) => contrastRgb(rgb, bg)));
  const target = STATUS_SOLVE.target;
  let lo = 0, hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    // Clamped to the gamut as build.js's solver is, so the two give the same words.
    const ok = worst(oklchToLin(mid, C, h).map((v) => linToSrgb(Math.min(1, Math.max(0, v))) * 255)) >= target;
    if (mode === 'light') { if (ok) lo = mid; else hi = mid; } else if (ok) hi = mid; else lo = mid;
  }
  let L = mode === 'light' ? lo : hi;
  let hex = rgbToHex(oklchToLin(L, C, h).map(linToSrgb));
  for (let i = 0; i < 200 && worst(rgb255Of(hex)) < target; i++) {
    L += mode === 'light' ? -0.001 : 0.001;
    hex = rgbToHex(oklchToLin(L, C, h).map(linToSrgb));
  }
  return hex;
}
/** The solved pair for a 500 colour. A shipped standard colour takes its shipped words exactly. */
function solveStatus(colour) {
  const exact = Object.values(STATUS_SOLVE.standard || {}).find((s) => s.colour === colour.toUpperCase());
  if (exact) return { fg: exact.fg, fgDark: exact.fgDark };
  return { fg: solveStatusText(colour, 'light'), fgDark: solveStatusText(colour, 'dark') };
}
/** The worst contrast the words reach on this colour's tint, in one mode (for checks and tests). */
function statusContrast(colour, fg, mode) {
  const backdrops = mode === 'light' ? statusBackdrops(colour).light : statusBackdrops(colour).dark;
  const ink = rgb255Of(fg);
  return Math.min(...backdrops.map((bg) => contrastRgb(ink, bg)));
}

/** Vellum's five, at the values tokens.json ships (DECISIONS 076: the words are solved). */
function standardStatusTheme() {
  const statuses = {};
  for (const name of STATUS_THEME.order) {
    const s = STATUS_SOLVE.standard[name];
    statuses[name] = { colour: s.colour, fg: s.fg, fgDark: s.fgDark, hue: hueOf(s.colour), from: null, kind: 'standard' };
  }
  return statuses;
}

/**
 * A status theme for a palette of 2 to 10 hex colours.
 *
 * Returns `{ mode, palette, mood, statuses, note }`. `statuses[name]` carries `colour` (500),
 * `fg` (700), `fgDark` (500), `hue`, `from` (the palette hex that produced it, or null) and
 * `kind` ('standard', 'brand' or 'moved'). A grey palette, or one no set of five survives, gets
 * the standard set and a `note` saying so.
 */
function deriveStatusTheme(palette) {
  if (!Array.isArray(palette) || palette.length < 2 || palette.length > 10) {
    const got = Array.isArray(palette) ? `${palette.length} colour(s)` : typeof palette;
    throw new Error(`a status theme takes 2 to 10 hex colours, got ${got}`);
  }
  const colours = palette.map((c, i) => normalHex(c, `palette colour ${i + 1}`));
  const vivid = colours
    .map((hex) => ({ hex, chroma: chromaOf(hex), hue: hueOf(hex) }))
    .filter((c) => c.chroma >= STATUS_THEME.vivid)
    // A palette is a set: its order must not change the theme, so candidates are ordered by
    // colourfulness and then by hex, never by where they happened to sit in the list.
    .sort((a, b) => b.chroma - a.chroma || (a.hex < b.hex ? -1 : a.hex > b.hex ? 1 : 0));

  if (!vivid.length) {
    return {
      mode: 'matched', palette: colours, mood: 1, statuses: standardStatusTheme(),
      note: 'every colour in the palette is grey, so Vellum\'s standard status set is used unchanged',
      ok: true,
    };
  }

  const top = vivid.slice(0, 3);
  const meanChroma = top.reduce((sum, c) => sum + c.chroma, 0) / top.length;
  const mood = Number(roundTo(clamp(meanChroma / STATUS_THEME.freeChroma, STATUS_THEME.mood.min, STATUS_THEME.mood.max), STATUS_THEME.mood.step).toFixed(2));

  // Only the 500 rung is worked out here; the words are solved once, for the five that survive.
  // The hue is rounded as the prototype rounded it, so the colour is what deriveRampAtHue returns.
  const memo = new Map();
  const at = (h, k) => {
    h = ((h % 360) + 360) % 360;
    const key = `${h.toFixed(1)}/${k.toFixed(2)}`;
    if (!memo.has(key)) {
      const r = deriveRampAtHue(+h.toFixed(1), +k.toFixed(2), [500]);
      memo.set(key, { hue: h, colour: r[500].hex });
    }
    return memo.get(key);
  };
  const hueOfStandard = Object.fromEntries(STATUS_THEME.order.map((n) => [n, hueOf(STATUS_THEME.standard[n])]));

  const candidates = {};
  for (const name of STATUS_THEME.order) {
    const family = STATUS_THEME.family[name];
    const list = [{ from: null, kind: 'standard', ...at(hueOfStandard[name], mood), score: 0 }];
    for (const c of vivid) {
      let h = c.hue;
      const k = roundTo(clamp(c.chroma / STATUS_THEME.freeChroma, STATUS_THEME.mood.min, STATUS_THEME.strengthMax), STATUS_THEME.mood.step);
      if (family) {
        const s = h > 180 ? h - 360 : h;
        const [lo, hi] = family;
        const x = clamp(s, lo, hi);
        if (Math.abs(x - s) > 10) continue;   // too far to be this family at all
        h = x;
      } else if (h < 180 || h > 335) continue;   // a free status keeps out of the families, margins and gap
      list.push({
        from: c.hex, kind: 'brand', ...at(h, k),
        score: 1 + c.chroma / top[0].chroma - (family ? 0 : hueGap(h, hueOfStandard[name]) / 200),
      });
    }
    if (!family) {
      for (let h = STATUS_THEME.freeFrom; h <= STATUS_THEME.freeTo; h += STATUS_THEME.freeStep) {
        list.push({
          from: null, kind: 'moved', ...at(h, mood),
          score: -0.35 - hueGap(h, hueOfStandard[name]) / 400,
        });
      }
    }
    candidates[name] = list;
  }

  let best = null;
  const walk = (i, set, score) => {
    if (i === STATUS_THEME.order.length) {
      const near = Math.min(...STATUS_THEME.order.flatMap((a, x) => STATUS_THEME.order.slice(x + 1).map((b) => oklabDistance(set[a].colour, set[b].colour))));
      const total = score + near;
      if (!best || total > best.total) best = { total, near, set: { ...set } };
      return;
    }
    for (const c of candidates[STATUS_THEME.order[i]]) {
      let ok = true;
      for (let j = 0; j < i; j++) {
        const o = set[STATUS_THEME.order[j]];
        const bothFixed = Boolean(STATUS_THEME.family[STATUS_THEME.order[i]] && STATUS_THEME.family[STATUS_THEME.order[j]]);
        const tooNear = hueGap(o.hue, c.hue) < STATUS_THEME.minGap
          && !(bothFixed && hueGap(o.hue, c.hue) >= STATUS_THEME.familyGap);
        const sameColour = Boolean(o.from && o.from === c.from);
        const bothFree = !STATUS_THEME.family[STATUS_THEME.order[i]] && !STATUS_THEME.family[STATUS_THEME.order[j]];
        const lookAlike = oklabDistance(o.colour, c.colour) < (bothFree ? STATUS_THEME.freeChroma : STATUS_THEME.minDistance * Math.min(1, mood));
        if (tooNear || sameColour || lookAlike) { ok = false; break; }
      }
      if (ok) { set[STATUS_THEME.order[i]] = c; walk(i + 1, set, score + c.score); }
    }
  };
  walk(0, {}, 0);

  if (!best) {
    return {
      mode: 'matched', palette: colours, mood, statuses: standardStatusTheme(),
      note: `no set of five passed the rules from this palette, so Vellum's standard status set is used unchanged`,
      ok: false,
    };
  }

  const statuses = {};
  for (const name of STATUS_THEME.order) {
    const s = best.set[name];
    statuses[name] = { colour: s.colour, ...solveStatus(s.colour), hue: s.hue, from: s.from, kind: s.kind };
  }
  return { mode: 'matched', palette: colours, mood, statuses, note: null, ok: true };
}

/**
 * Custom: one status from one colour the user picked. The 500 colour is the one the user chose,
 * held to the same chroma strength; the words are solved as Standard's are, so a grey stays grey,
 * a soft sage stays soft, and the words stay readable.
 */
function deriveCustomStatus(hex) {
  const colour = normalHex(hex, 'the custom status colour');
  const hue = hueOf(colour);
  const strength = Math.min(STATUS_THEME.strengthMax, chromaOf(colour) / STATUS_THEME.freeChroma);
  const r = deriveRampAtHue(hue, strength, [500]);
  return { hue, strength, colour: r[500].hex, ...solveStatus(r[500].hex), from: colour };
}

/* ------------------------------------------------- the main button (DECISIONS 081)
 *
 * One button per view, the hero or main call-to-action, takes the brand colour; every other button stays ink
 * (GRAMMAR §2.5). A brand colour is anything: a pale yellow cannot carry a white label, a navy cannot be seen
 * on a dark page, and a yellow fill barely separates from a pale one. So the button's five colours are solved
 * here, once, when the site is built, and pasted; nothing is decided at runtime.
 *
 *   fill   Light mode: the brand colour itself where a label can reach 4.5:1 on it; otherwise the nearest step of
 *          its ramp, by lightness, that can. Dark mode: the brand colour or the nearest LIGHTER step that keeps a
 *          4.5:1 label and also stands 3:1 off the page (a dark ground's fill is always the lighter step).
 *   label  White or the system's dark ink (#0F172A in light; pure black in dark, GRAMMAR §2.5's one place for it),
 *          whichever reaches 4.5:1. If both do, the higher ratio wins. (With these inks both can pass only in a
 *          sliver of mid-tones, so it rarely arises.)
 *   edge   An outline, only where the fill stands under 3:1 off the page: the nearest DARKER step of the ramp that
 *          reaches 3:1 (light mode). Otherwise none, which the token writes as `transparent`. The page is measured
 *          at its canvas AND at the lamp window's edge (L* 88 light, L* 20 dark), and the worse of the two counts.
 *   hover / active  Hover lightens the fill and press darkens it, by as much as 6 L* that keeps the label at 4.5:1
 *          (and the fill at 3:1 where there is no edge). Where there is no room the state holds, as the ink button's
 *          press does in light.
 */
const CTA = {
  canvas: { light: '#F4F6F9', dark: '#18181B' },  // --color-bg-canvas; scripts/field-tests/cta-checks.mjs checks these against tokens.json (`--verify` checks the ramps only)
  window: { light: 88, dark: 20 },                 // the lamp window's edge, L*; semantic.lamp window
  ink: { light: '#0F172A', dark: '#000000' },      // the dark label, by mode
  white: '#FFFFFF',
  label: 4.5, edge: 3, shift: 6,
};

const relLum = (hex) => {
  const [r, g, b] = hexToRgb(hex).map(srgbToLin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const x = relLum(a), y = relLum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
// The grey whose CIELAB L* is `L`.
const greyAtL = (L) => {
  let lo = 0, hi = 255;
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2;
    if (labL([m / 255, m / 255, m / 255]) < L) lo = m; else hi = m;
  }
  const v = Math.round((lo + hi) / 2).toString(16).padStart(2, '0').toUpperCase();
  return '#' + v + v + v;
};
// The two colours the page can be under a button: its canvas and the lamp window's edge.
const pageOf = (mode) => [CTA.canvas[mode].toUpperCase(), greyAtL(CTA.window[mode])];
const pageRatio = (hex, mode) => Math.min(...pageOf(mode).map((p) => contrast(hex, p)));

// `hex` moved by `dL` CIELAB L* at its own hue and chroma (clamped to the gamut), as the ramp walks.
function shiftL(hex, dL) {
  const [okL0, a, b] = linToOklab(hexToRgb(hex).map(srgbToLin));
  const C0 = Math.hypot(a, b);
  const h = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  const target = labL(hexToRgb(hex)) + dL;
  let best = null;
  for (let okL = Math.max(0.02, okL0 - 0.3); okL <= Math.min(1, okL0 + 0.3); okL += 0.0004) {
    const C = Math.min(C0, maxChroma(okL, h));
    const rgb = oklchToLin(okL, C, h).map(linToSrgb);
    const err = Math.abs(labL(rgb) - target);
    if (!best || err < best.err) best = { err, hex: rgbToHex(rgb) };
  }
  return best.hex;
}

// The better label for a fill: white or the mode's dark ink, whichever reaches 4.5:1; the higher ratio if both do.
function ctaLabel(fill, mode) {
  const opts = [['white', CTA.white], ['ink', CTA.ink[mode]]].map(([name, hex]) => ({ name, hex, ratio: contrast(fill, hex) }));
  const ok = opts.filter((o) => o.ratio >= CTA.label);
  if (!ok.length) return null;
  return ok.sort((x, y) => y.ratio - x.ratio)[0];
}

function deriveCtaMode(hex, mode, ramp) {
  const L0 = labL(hexToRgb(hex));
  const pool = [{ name: 'brand colour', hex: rgbToHex(hexToRgb(hex)), L: L0 }]
    .concat(STEPS.map((s) => ({ name: 'step ' + s, hex: ramp[s].hex, L: ramp[s].L })));
  const ordered = pool
    .filter((c) => mode === 'light' || c.L >= L0 - 0.01)
    .sort((x, y) => Math.abs(x.L - L0) - Math.abs(y.L - L0));
  let fill = null;
  for (const c of ordered) {
    const label = ctaLabel(c.hex, mode);
    if (!label) continue;
    if (mode === 'dark' && pageRatio(c.hex, mode) < CTA.edge) continue;
    fill = { ...c, label };
    break;
  }
  if (!fill) throw new Error(`no fill of ${hex} carries a ${CTA.label}:1 label in ${mode} mode`);

  // An outline only where the fill stands under 3:1 off the page: the nearest darker step that reaches 3:1.
  let edge = null;
  if (pageRatio(fill.hex, mode) < CTA.edge) {
    const darker = STEPS.map((s) => ({ name: 'step ' + s, hex: ramp[s].hex, L: ramp[s].L }))
      .filter((c) => c.L < fill.L - 0.01).sort((x, y) => y.L - x.L);
    edge = darker.find((c) => pageRatio(c.hex, mode) >= CTA.edge) || { name: 'ink', hex: CTA.ink.light };
  }
  const holds = (h) => contrast(h, fill.label.hex) >= CTA.label && (edge || pageRatio(h, mode) >= CTA.edge);
  const moved = (sign) => {
    for (let d = CTA.shift; d >= 1; d--) {
      const h = shiftL(fill.hex, sign * d);
      if (holds(h)) return h;
    }
    return fill.hex;
  };
  return {
    fill: fill.hex, fillFrom: fill.name, hover: moved(+1), active: moved(-1),
    label: fill.label.hex, labelName: fill.label.name, labelRatio: fill.label.ratio,
    edge: edge ? edge.hex : null, edgeFrom: edge ? edge.name : null, edgeRatio: edge ? pageRatio(edge.hex, mode) : null,
    fillRatio: pageRatio(fill.hex, mode),
  };
}

/** The main button's colours for a brand colour, per mode (see above). */
function deriveCta(hex) {
  // A grey has no hue to walk: its ramp is grey, not a hue the arithmetic invents.
  const [, a, b] = linToOklab(hexToRgb(hex).map(srgbToLin));
  const steps = Math.hypot(a, b) < 0.012 ? deriveRampAtHue(0, 0) : deriveRamp(hex).steps;
  return { brand: rgbToHex(hexToRgb(hex)), light: deriveCtaMode(hex, 'light', steps), dark: deriveCtaMode(hex, 'dark', steps) };
}

/* ------------------------------------------- palettes made from the brand
 *
 * The tuning panel's own three recipes (field-tune.js, DECISIONS 086), lifted here unchanged
 * so an agent can offer the same palettes without a browser. This is a port, not a fresh
 * derivation: the panel's oklchOf/hexOfOklch are kept as they are (same constants, the same
 * 30-step search, the same rounding), because "the same colours as the panel" is the point.
 * field-tune.js keeps its copy until a later stage points it here.
 */
const toLin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLin = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
function oklchOf(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => toLin(parseInt(hex.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, c = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return { L: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, C: Math.hypot(a, c), h: ((Math.atan2(c, a) * 180) / Math.PI + 360) % 360 };
}
// The colour with this OKLab lightness and hue, and as much of the chroma as sRGB holds there (never more than C).
function hexOfOklch(L, C, h) {
  const rgbAt = (chroma) => {
    const a = chroma * Math.cos((h * Math.PI) / 180), b = chroma * Math.sin((h * Math.PI) / 180);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
  };
  const inside = (rgb) => rgb.every((v) => v >= -0.0005 && v <= 1.0005);
  let chroma = C;
  if (!inside(rgbAt(C))) {
    let lo = 0, hi = C;
    for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (inside(rgbAt(mid))) lo = mid; else hi = mid; }
    chroma = lo;
  }
  return '#' + rgbAt(chroma).map((v) => Math.round(clamp(fromLin(clamp(v, 0, 1)), 0, 1) * 255).toString(16).padStart(2, '0')).join('');
}
const turn = (h, by) => (((h + by) % 360) + 360) % 360;
// Below this OKLab chroma a colour has no hue worth keeping: its Shades are plain greys and it has no neighbours.
const GREY_CHROMA = 0.02;
const HUE_OPPOSITE = 120;

// Four steps of the brand colour's ramp, light to deep (the panel's shadesOf).
function shadesOf(hex) {
  const steps = oklchOf(hex).C < GREY_CHROMA ? deriveRampAtHue(0, 0) : deriveRamp(hex).steps;
  const list = [steps[100].hex, steps[300].hex, hex, steps[800].hex].map((h) => h.toLowerCase());
  const lightness = (h) => labL(hexToRgb(h));
  return list.filter((h, i) => list.indexOf(h) === i).sort((a, b) => lightness(b) - lightness(a));
}
// The colour with one slightly cooler and one slightly warmer neighbour (the panel's neighboursOf).
function neighboursOf(hex) {
  const { L, C, h } = oklchOf(hex);
  if (C < GREY_CHROMA) return null;
  let toward = ((60 - h + 540) % 360) - 180; // the short way round to orange; its sign says which way is warmer
  toward = toward >= 0 ? 1 : -1;
  return [hexOfOklch(L, C, turn(h, -25 * toward)), hex, hexOfOklch(L, C, turn(h, 25 * toward))];
}

/**
 * The palettes the tuning panel offers from a page's brand colours, in panel order:
 * Shades of the first, the first with neighbours, the first and second together, and all the brand colours
 * together (offered once: a palette that repeats an earlier one, colour for colour in the same order, is left out).
 * Brand colours are lower-cased and repeats are dropped, keeping the first of each, exactly as
 * the panel's brandSeeds() does, so every colour comes out as the panel shows it. Each palette
 * appears only when the panel shows it.
 */
function derivePalettes(brandHexes) {
  if (!Array.isArray(brandHexes) || brandHexes.length < 1 || brandHexes.length > 5) {
    throw new Error('give 1 to 5 hex colours');
  }
  const brand = [];
  for (const hex of brandHexes) {
    // A bad colour throws, unlike the panel, which skips it: an agent must be told, not left guessing.
    hexToRgb(hex);
    const norm = '#' + String(hex).trim().replace(/^#/, '').toLowerCase();
    if (!brand.includes(norm)) brand.push(norm);
  }
  const out = [];
  const main = brand[0], second = brand[1];
  const shades = shadesOf(main);
  if (shades.length >= 3) out.push({ id: 'shades', label: 'Shades of ' + main.toUpperCase(), colours: shades });
  const near = neighboursOf(main);
  if (near) out.push({ id: 'neighbours', label: main.toUpperCase() + ' with neighbours', colours: near });
  if (second) {
    const a = oklchOf(main), b = oklchOf(second);
    out.push({ id: 'pair', label: main.toUpperCase() + ' and ' + second.toUpperCase(), colours: [main, second],
      opposite: a.C >= 0.03 && b.C >= 0.03 && hueGap(a.h, b.h) > HUE_OPPOSITE });
  }
  // All the brand colours together, in brand order (owner, Q7 B, 2026-12-13: "Those three, plus all the brand colours together").
  // Leads' choices, not the owner's (DECISIONS 111): a palette needs two colours, so a one-colour brand gets no "all" (the owner has not ruled on
  // one-colour palettes); identical palettes are offered once, so with two brand colours "all" is the pair and is dropped; and the label
  // "All brand colours" is the leads' wording.
  if (brand.length >= 2) out.push({ id: 'all', label: 'All brand colours', colours: [...brand] });
  // Leads' choice (DECISIONS 111): "identical" means the same colours in the same order, because a reordered palette draws differently.
  const seen = new Set();
  return out.filter((p) => {
    const key = p.colours.join(',');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Node loads this with require(); a browser page with <script src="derive_ramp.js">, which
// exposes the same functions as window.VellumRamp. So an agent that cannot run Node can still
// derive a brand colour's steps or a status's rungs in a page (DECISIONS 063).
const api = { deriveRamp, deriveRampAtHue, deriveStatus, deriveStatusTheme, deriveCustomStatus, standardStatusTheme, solveStatus, statusContrast, deriveCta, derivePalettes, hueOf, labL, hexToRgb, chromaOf, oklabDistance, STATUS_THEME, STATUS_SOLVE, L_TARGET, C_TARGET, STEPS, CTA, contrast, pageOf, pageRatio, greyAtL };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.VellumRamp = api;

/* ---------------------------------------------------------------- the CLI */
if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
  const args = process.argv.slice(2);

  if (args.includes('--verify')) {
    const fs = require('fs');
    const path = require('path');
    const tokensPath = path.join(__dirname, '..', 'spec', 'tokens.json');
    const pc = JSON.parse(fs.readFileSync(tokensPath, 'utf8')).primitive.color;
    let bad = 0, checked = 0;
    for (const [name, ramp] of Object.entries(pc)) {
      if (typeof ramp !== 'object' || ramp.$value || name === 'neutral') continue;
      const rungs = Object.keys(ramp).filter((k) => !k.startsWith('$'));
      if (rungs.length !== STEPS.length) continue;
      // Re-deriving the hue from the stored 500 would inherit its 8-bit rounding,
      // so each ramp records the angle it was generated from.
      const ext = ramp.$extensions && ramp.$extensions['design.vellum.ramp'];
      if (!ext || typeof ext.hue !== 'number') {
        console.log(`  ${name}: no recorded hue — cannot verify`);
        bad++;
        continue;
      }
      const derived = deriveRampAtHue(ext.hue);
      for (const s of STEPS) {
        checked++;
        if (derived[s].hex.toUpperCase() !== ramp[s].$value.toUpperCase()) {
          console.log(`  DRIFT ${name}.${s}: tokens.json ${ramp[s].$value}, tool derives ${derived[s].hex}`);
          bad++;
        }
      }
    }
    console.log(bad === 0
      ? `✔ tool and tokens.json agree on all ${checked} rungs`
      : `✖ ${bad} of ${checked} rungs disagree`);
    process.exit(bad === 0 ? 0 : 1);
  }

  const palettesIdx = args.indexOf('--palettes');
  if (palettesIdx >= 0) {
    // The tuning panel's three brand recipes (DECISIONS 086), one line each: a label and the
    // colours to paste, plus the panel's note when the two brand colours are opposite.
    const raw = [];
    for (let i = palettesIdx + 1; i < args.length && !args[i].startsWith('--'); i++) raw.push(args[i]);
    let palettes;
    try {
      palettes = derivePalettes(raw.join(' ').split(/[\s,]+/).filter(Boolean));
    } catch (e) {
      console.error(`✖ ${e.message}`);
      console.error('  usage: node derive_ramp.js --palettes "#a,#b"   (1 to 5 hex colours, in brand order)');
      process.exit(1);
    }
    if (args.includes('--json')) { console.log(JSON.stringify(palettes, null, 2)); process.exit(0); }
    for (const p of palettes) {
      console.log(`${p.label}: ${p.colours.join(', ')}${p.opposite ? ' — Opposite colours go a little grey where they meet.' : ''}`);
    }
    process.exit(0);
  }

  const hex = args.find((a) => !a.startsWith('--'));
  if (!hex) {
    console.log('usage: node derive_ramp.js "#0F62FE" [--name brand] [--css] [--json] [--status <name>] [--custom]');
    console.log('       node derive_ramp.js --status-theme "#a,#b,#c" [--json]');
    console.log('       node derive_ramp.js --palettes "#a,#b"');
    console.log('       node derive_ramp.js --verify');
    process.exit(1);
  }
  const nameIdx = args.indexOf('--name');
  const name = nameIdx >= 0 ? args[nameIdx + 1] : 'brand';

  const themeIdx = args.indexOf('--status-theme');
  if (themeIdx >= 0) {
    // Matched (GRAMMAR §3.9): all five chosen together from the site's palette. The marker on
    // :root is what the validator reads; it derives the same five from those colours again.
    const raw = [];
    for (let i = themeIdx + 1; i < args.length && !args[i].startsWith('--'); i++) raw.push(args[i]);
    const palette = raw.join(' ').split(/[\s,]+/).filter(Boolean);
    let theme;
    try { theme = deriveStatusTheme(palette); } catch (e) {
      console.error(`✖ ${e.message}`);
      console.error('  usage: node derive_ramp.js --status-theme "#a,#b,#c"   (2 to 10 hex colours)');
      process.exit(1);
    }
    if (args.includes('--json')) { console.log(JSON.stringify(theme, null, 2)); process.exit(0); }
    const SHOW = ['red', 'amber', 'emerald', 'cyan', 'purple'];
    const provenance = (n) => {
      const s = theme.statuses[n];
      const h = s.hue.toFixed(1);
      if (s.kind === 'brand') return `palette ${s.from}, at ${h}deg${STATUS_THEME.family[n] ? ` inside ${n}'s family` : ''}`;
      if (s.kind === 'moved') return `no palette colour fitted, moved to ${h}deg`;
      return `Vellum's standard hue, at this palette's strength (mood ${theme.mood.toFixed(2)})`;
    };
    const markerPalette = theme.palette.join(' ');
    console.log(`/* status theme: Matched, from ${markerPalette} (GRAMMAR 3.9).`);
    for (const n of SHOW) console.log(`   ${n.padEnd(8)} ${provenance(n)}`);
    if (theme.note) console.log(`   note: ${theme.note}.`);
    console.log(`   The marker on :root tells the validator which rules apply; it works these values out again.`);
    console.log(`   One --status-set marker per site is enough. */`);
    console.log(':root, [data-theme="light"] {');
    console.log(`  --status-set: matched ${markerPalette};`);
    for (const n of SHOW) console.log(`  --color-status-${n}: ${theme.statuses[n].colour};`);
    for (const n of SHOW) console.log(`  --color-status-${n}-fg: ${theme.statuses[n].fg};`);
    console.log('}');
    console.log('@media screen {');
    console.log('  [data-theme="dark"] {');
    for (const n of SHOW) console.log(`    --color-status-${n}-fg: ${theme.statuses[n].fgDark};`);
    console.log('  }');
    console.log('}');
    // The five core .tag-* and .status-dot-* rules are already in styles.css.
    console.log('/* use: <span class="status-word"><span class="status-dot status-dot-red"></span>WORD</span> */');
    console.log('/* allowed, not the default (DECISIONS 074): <span class="tag-pill tag-status tag-red">WORD</span> */');
    process.exit(0);
  }

  const { hue, steps } = deriveRamp(hex);

  if (args.includes('--cta')) {
    // The main button (DECISIONS 081): five colours per mode, solved here, pasted into the site's stylesheet.
    const cta = deriveCta(hex);
    if (args.includes('--json')) { console.log(JSON.stringify(cta, null, 2)); process.exit(0); }
    const note = (m) => {
      const x = cta[m];
      return `${m}: fill ${x.fill} (${x.fillFrom}), label ${x.labelName === 'white' ? 'white' : 'dark ink'} ${x.labelRatio.toFixed(2)}:1, `
        + (x.edge ? `edge ${x.edge} (${x.edgeFrom}) ${x.edgeRatio.toFixed(2)}:1 because the fill is only ${x.fillRatio.toFixed(2)}:1 off the page`
          : `no edge, the fill is ${x.fillRatio.toFixed(2)}:1 off the page`);
    };
    const block = (m, pad) => [
      `--color-cta-bg: ${cta[m].fill};`, `--color-cta-bg-hover: ${cta[m].hover};`, `--color-cta-bg-active: ${cta[m].active};`,
      `--color-cta-fg: ${cta[m].label};`, `--color-cta-edge: ${cta[m].edge || 'transparent'};`,
    ].map((l) => pad + l);
    console.log(`/* main button: derived from ${hex.toUpperCase()} (GRAMMAR 2.5, DECISIONS 081). Use it on ONE button per page: class="btn btn-pill btn-primary btn-cta".`);
    console.log(`   ${note('light')}`);
    console.log(`   ${note('dark')} */`);
    console.log(':root {');
    block('light', '  ').forEach((l) => console.log(l));
    console.log('}');
    console.log('@media screen {');
    console.log('  [data-theme="dark"] {');
    block('dark', '    ').forEach((l) => console.log(l));
    console.log('  }');
    console.log('}');
    process.exit(0);
  }

  const statusIdx = args.indexOf('--status');
  if (statusIdx >= 0) {
    // A project's status (GRAMMAR §3.9, DECISIONS 058): the seed, its two rungs, the dark-mode
    // text rung, and the class that paints a pill with them. The validator regenerates each one.
    const st = args[statusIdx + 1];
    if (!st || st.startsWith('--') || !/^[a-z][a-z0-9-]*$/.test(st)) {
      console.log('usage: node derive_ramp.js "#0F62FE" --status <name>   (name: lowercase, e.g. backordered)');
      process.exit(1);
    }
    const s500 = steps[500].hex, s700 = steps[700].hex;
    if (args.includes('--custom')) {
      // Custom (GRAMMAR §3.9): the user's own colour for one status. The words are solved to 4.5:1
      // on their tint as Standard's are; the colour's own chroma is kept, up to 1.3.
      const custom = deriveCustomStatus(hex);
      // Say so when this status looks like another one. Custom never refuses: a status always has
      // a word beside it.
      const others = Object.entries(STATUS_THEME.standard).filter(([n]) => n !== (STATUS_THEME.order.includes(st) ? st : ''));
      const alike = others
        .map(([n, c]) => ({ n, d: oklabDistance(custom.colour, c) }))
        .filter((x) => x.d < STATUS_THEME.minDistance);
      const note = alike.length
        ? `${st} (${custom.colour}) and ${alike.map((x) => `Vellum's standard ${x.n}`).join(', ')} look alike (OKLab distance ${alike.map((x) => x.d.toFixed(3)).join(', ')}, under ${STATUS_THEME.minDistance}). Custom allows this: a status always has a word beside it.`
        : null;
      if (args.includes('--json')) { console.log(JSON.stringify({ mode: 'custom', name: st, ...custom, note }, null, 2)); process.exit(0); }
      console.log(`/* status ${st}: Custom, from ${hex.toUpperCase()}, strength ${custom.strength.toFixed(2)} (GRAMMAR 3.9).`);
      console.log(`   The words are solved to 4.5:1 on their tint, as Standard's are; the colour's own chroma is kept.`);
      if (note) console.log(`   Note: ${note}`);
      console.log(`   One --status-set marker per site is enough, however many Custom statuses you add. */`);
      console.log(':root, [data-theme="light"] {');
      console.log(`  --status-set: custom;`);
      console.log(`  --status-${st}: ${hex.toUpperCase()};`);
      console.log(`  --color-status-${st}: ${custom.colour};`);
      console.log(`  --color-status-${st}-fg: ${custom.fg};`);
      console.log('}');
      console.log('@media screen {');
      console.log('  [data-theme="dark"] {');
      console.log(`    --color-status-${st}-fg: ${custom.fgDark};`);
      console.log('  }');
      console.log('}');
      // styles.css already paints the five core status classes; only an added status gets its rules.
      if (!STATUS_THEME.order.includes(st)) {
        console.log(`.tag-${st} {`);
        console.log(`  --status: var(--color-status-${st});`);
        console.log(`  --status-fg: var(--color-status-${st}-fg);`);
        console.log('}');
        console.log(`.status-dot-${st} { background: var(--color-status-${st}); }`);
      }
      console.log(`/* use: <span class="status-word"><span class="status-dot status-dot-${st}"></span>WORD</span> */`);
      console.log(`/* allowed, not the default (DECISIONS 074): <span class="tag-pill tag-status tag-${st}">WORD</span> */`);
      process.exit(0);
    }
    console.log(`/* status ${st}: derived from ${hex.toUpperCase()}, hue ${hue.toFixed(1)}deg (GRAMMAR 3.9).`);
    console.log(`   If the seed is one of your brand colours, write var(--brand-<n>) in place of the hex. */`);
    console.log(':root {');
    console.log(`  --status-${st}: ${hex.toUpperCase()};`);
    console.log(`  --color-status-${st}: ${s500};`);
    console.log(`  --color-status-${st}-fg: ${s700};`);
    console.log('}');
    console.log('@media screen {');
    console.log('  [data-theme="dark"] {');
    console.log(`    --color-status-${st}-fg: ${s500};`);
    console.log('  }');
    console.log('}');
    console.log(`.tag-${st} {`);
    console.log(`  --status: var(--color-status-${st});`);
    console.log(`  --status-fg: var(--color-status-${st}-fg);`);
    console.log('}');
    console.log(`.status-dot-${st} { background: var(--color-status-${st}); }`);
    console.log(`/* use: <span class="status-word"><span class="status-dot status-dot-${st}"></span>WORD</span> */`);
    console.log(`/* allowed, not the default (DECISIONS 074): <span class="tag-pill tag-status tag-${st}">WORD</span> */`);
  } else if (args.includes('--json')) {
    const obj = {};
    for (const s of STEPS) obj[s] = { $value: steps[s].hex };
    console.log(JSON.stringify({ [name]: obj }, null, 2));
  } else if (args.includes('--css')) {
    console.log(`/* ${name} — derived from ${hex.toUpperCase()}, hue ${hue.toFixed(1)}deg */`);
    for (const s of STEPS) console.log(`  --color-${name}-${s}: ${steps[s].hex};`);
  } else {
    console.log(`\n  brand colour   ${hex.toUpperCase()}   hue ${hue.toFixed(1)}°   L* ${labL(hexToRgb(hex)).toFixed(1)}`);
    console.log('  The brand colour is used as given. This ramp supplies its tints and shades.\n');
    console.log('  step   hex        L*     target');
    for (const s of STEPS) {
      console.log(`  ${s.padEnd(6)} ${steps[s].hex}   ${steps[s].L.toFixed(1).padStart(5)}   ${String(L_TARGET[s]).padStart(6)}`);
    }
    console.log('\n  --css for custom properties, --json for a tokens.json fragment\n');
  }
}
