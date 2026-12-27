// Provenance: own
/**
 * The engine's palette fit, outside a page (S5 of the colour unification).
 *
 *   const VellumFieldFit = require('./field_fit.js');
 *   const colours = ['#1b4332', '#f4a261'].map(VellumFieldFit.parseHex);
 *   VellumFieldFit.fitPalette(colours, false, VellumFieldFit.normalFit, { cap: VellumFieldFit.vellumCap.light })
 *     .map(VellumFieldFit.hexOf);   // [ '#c1e7d4', '#ffeee1' ]
 *
 * The engine fits a supplied palette to the mode's lightness window with fitPalette (field.js), and the mirror the plain lamps need
 * (the palette tool) and a node script cannot run it. build.js copies the engine's palette-fit section into this file verbatim,
 * between GENERATED:FIT markers, as it writes lamp_strength.js's numbers (DECISIONS 093): one copy of the rule, and check 4t compares
 * the block with field.js, so a change to field.js that is not rebuilt fails the validator.
 *
 * Every name below is field.js's own. fitPalette takes sRGB triples (0 to 1) and returns triples, exactly as the engine calls it;
 * parseHex, splitColours and hexOf are the engine's own reader of a colour and a comma list, and its writer of hex. normalFit is the
 * fit a page gets ('range-soft'); fitPalette's own default is the first mode, 'edge'. vellumCap and lightnessWindow are the numbers a
 * caller needs: the soft modes' cap per mode (DECISIONS 087) and the window's limits in CIE L*.
 *
 * Node, and the tuning panel's page (S10d, DECISIONS 112): a <script> tag gives window.VellumFieldFit, the same functions, because the panel writes
 * the plain lamps' pair live with palette_lamps.js, which needs them. The engine has the same fit inside field.js; this file is a copy of its section.
 */
(function (root) {
  'use strict';

  /* GENERATED:FIT:START (build.js, from field.js's palette-fit section: S5 of the colour unification. Do not edit.) */
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  // ---- Palette colour maths (palette styles only; lamp styles never reach this) ----
  // Colours are arrays of three sRGB channels from 0 to 1. Hue and chroma are OKLab's; the lightness
  // window is CIE L* (the lamp window of DECISIONS 076): no point of the background darker than
  // windowLight in light mode, none brighter than windowDark in dark mode.
  const windowLight = 88, windowDark = 20;
  // Fitted stops land this far inside the window (in L*). Two things need the room. A mix of two stops in OKLab
  // can pass a limit that both sit on: measured on a library of 596 palettes (pair mixes and 300 random mixes each),
  // light mode never dips and dark mode runs up to 1.32 L* brighter than its stops. And the picture is 8-bit and
  // dithered: measured on rendered bare fields (gen-measure window, 12 times, both pages, four palettes), a fit at
  // 0.2 and 1.4 still read 87.86 and 20.24, so 0.6 and 1.8 were chosen, which read 88.26 or more and 19.81 or less.
  const windowMargin = { light: 0.6, dark: 1.8 };
  // The per-pixel guard (see fieldGuardTo in the shader) holds the window whatever the stops and their mixes do.
  // Its limit sits inside the window because the picture is 8-bit and the dither moves each channel by up to one code
  // value, all three the same way at worst. Searched over every colour on the limit's luminance (a grid of 0.25 code
  // steps, all three channels moved a full code): a colour at L* 88.5 can render as low as 88.15, and in dark mode one
  // at 19.6 can render as high as 20.06, at 19.5 as 19.96, at 19.4 as 19.86. So the dark limit is 19.4 and the light
  // limit 88.5; an earlier 19.6 could reach 20.04. A pixel guarded exactly at the limit is the worst case; most are
  // further inside. The guard acts on the style's own colour, before it is mixed with the canvas, so a page whose canvas is
  // itself outside the window still draws strength 0 as that canvas exactly (see the README: what an off-window canvas does).
  const guardLimit = { light: 88.5, dark: 19.4 };
  const maxStops = 11, maxSupplied = 10;
  // The canvas stop's share, per mode. The owner chose "Plain in both" and "Less colour" in dark from pictures (2026-12-06); the numbers are
  // the lead's, and so was giving a supplied palette the canvas stop too.
  const canvasShareDefault = { light: 0.7, dark: 0.85 };
  const toLinear = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const fromLinear = v => {
    v = clamp(v, 0, 1);
    return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  };
  const luminanceOf = lin => 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  const lightnessOf = y => y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : y * 24389 / 27;
  const luminanceAt = l => l > 8 ? ((l + 16) / 116) ** 3 : l * 27 / 24389;
  // The guard's limit as [luminance, direction] for the shader: direction -1 lifts pixels darker than the limit
  // (light mode), +1 lowers pixels brighter than it (dark mode), 0 is off. The same maths in JS, for the first-draw check.
  // [limit, direction, canvasLimit]: the window guard's luminance limit, its direction, and the limit that applies to the canvas
  // itself (the window limit, unless the page's own canvas lies outside the window, then the canvas's own luminance). The post-mix guard
  // runs from the canvas limit at strength 0 to the window limit at strength 1.
  const guardFor = (dark, fit, ground) => {
    if (!fit) return [0, 0, 0];
    const limit = luminanceAt(dark ? guardLimit.dark : guardLimit.light);
    const canvas = luminanceOf(ground.map(toLinear));
    // A canvas inside the true window (L* 88 / 20) gets the window limit at both ends, so every strength holds the window (a canvas
    // within 0.5 L* of the edge is moved that far inside at strength 0: the dither would otherwise push it across). Only a canvas
    // outside the window itself is drawn exactly at strength 0.
    const edge = luminanceAt(dark ? windowDark : windowLight);
    const outside = dark ? canvas > edge : canvas < edge;
    return [limit, dark ? 1 : -1, outside ? (dark ? Math.max(limit, canvas) : Math.min(limit, canvas)) : limit];
  };
  function guardSrgb(rgb, [limit, direction]) {
    if (!direction) return rgb;
    const lin = rgb.map(toLinear);
    const y = luminanceOf(lin);
    if (direction > 0) return y <= limit ? rgb : lin.map(v => fromLinear(v * limit / y));
    return y >= limit ? rgb : lin.map(v => fromLinear(v + (1 - v) * (limit - y) / (1 - y)));
  }
  function labOfLinear([r, g, b]) {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  }
  function linearOfLab([L, a, b]) {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
  }
  const labOfSrgb = rgb => labOfLinear(rgb.map(toLinear));
  const inGamut = lin => lin.every(v => v >= -1e-6 && v <= 1 + 1e-6);
  // The colour with OKLab hue and chroma (a, b) = chroma * (cosH, sinH) whose WCAG luminance is y,
  // found by bisecting OKLab lightness (luminance rises with it). Linear sRGB, not clamped.
  function linearAtLuminance(y, chroma, cosH, sinH) {
    let lo = 0, hi = 1.2;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (luminanceOf(linearOfLab([mid, chroma * cosH, chroma * sinH])) < y) lo = mid; else hi = mid;
    }
    return linearOfLab([(lo + hi) / 2, chroma * cosH, chroma * sinH]);
  }
  // The colour with the OKLab hue of rgb and the WCAG luminance y, keeping as much chroma as sRGB holds there, but
  // never more than cap (OKLab chroma) or than rgb itself has.
  function placeStop(rgb, y, cap = Infinity) {
    const [, a, b] = labOfSrgb(rgb);
    const chroma = Math.min(Math.hypot(a, b), cap);
    const hue = Math.hypot(a, b);
    const cosH = hue > 1e-9 ? a / hue : 0, sinH = hue > 1e-9 ? b / hue : 0;
    let fitted = linearAtLuminance(y, chroma, cosH, sinH);
    if (!inGamut(fitted)) {
      let lo = 0, hi = chroma;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (inGamut(linearAtLuminance(y, mid, cosH, sinH))) lo = mid; else hi = mid;
      }
      fitted = linearAtLuminance(y, lo, cosH, sinH);
    }
    return fitted.map(fromLinear);
  }
  const chromaOf = rgb => Math.hypot(...labOfSrgb(rgb).slice(1));
  // The inset target of a mode: the window limit moved inside by the margin. A stop is "beyond" it when it is darker
  // than the target in light mode, brighter in dark mode.
  const fitTarget = dark => dark ? windowDark - windowMargin.dark : windowLight + windowMargin.light;
  // Internal fit modes (not a page setting: the owner removed data-field-fit-mode and the fitMode option on 2026-12-10).
  // range-soft is the normal fit (owner, 2026-12-06); soft is used automatically for deeper colours in light on dark-built pages.
  //   edge        each stop beyond the target goes to the target, hue kept, as much chroma as fits.
  //   range       if any stop is beyond the target, every stop's CIE L* is mapped linearly from the palette's own
  //               [min, max] onto a band inside the window, so its lightness order and relative spread survive.
  //               Light: from the target (88.6) up to 2 L* below the canvas. Dark: from 2 L* above the canvas up to the
  //               target (18.2). The 2 L* keep the lightest (light) or darkest (dark) stop distinguishable from the
  //               plain canvas; the other end is the window itself. A palette wholly inside the window is untouched.
  //   soft        edge, plus a chroma cap: no stop more colourful than the cap (Vellum's own most colourful lit lamp, vellumCap, the same on every page).
  //   range-soft  range plus the same cap.
  const normalFit = 'range-soft';
  const fitModes = ['edge', 'range', 'soft', 'range-soft'];
  const canvasGap = 2;
  // The soft cap's reference (the lead's fix, which the owner saw as option 2 on 2026-12-07; DECISIONS 087): one fixed number per mode, the OKLab chroma of the most colourful lit lamp of
  // Vellum's OWN theme, the same on every page. It used to be the most colourful lit lamp of THE PAGE, so a page with faint lamps (the store's
  // dark lamps give 0.010 against Vellum's 0.050) muted a palette two to five times more than the picture the owner approved, and strength 2
  // looked flat there. The two numbers are written by build.js from the lamps in tokens.json: never edit them by hand (check 4t).
  /* GENERATED:FIELDCAP:START (build.js, from the lamps in tokens.json: DECISIONS 087. Do not edit.) */
  const vellumCap = { light: 0.0477262, dark: 0.0502755 };
  /* GENERATED:FIELDCAP:END */
  function fitPalette(colours, dark, mode = 'edge', { cap = Infinity, canvasL } = {}) {
    if (!fitModes.includes(mode)) mode = 'edge';
    if (!mode.endsWith('soft') && mode !== 'soft') cap = Infinity;
    const target = fitTarget(dark);
    const lights = colours.map(colour => lightnessOf(luminanceOf(colour.map(toLinear))));
    const beyond = lightness => dark ? lightness > target : lightness < target;
    if (mode.startsWith('range') && lights.some(beyond)) {
      const canvas = canvasL ?? (dark ? 8 : 97);
      const band = dark ? [Math.min(canvas + canvasGap, target), target] : [target, Math.max(canvas - canvasGap, target)];
      const low = Math.min(...lights), high = Math.max(...lights);
      return colours.map((colour, i) => placeStop(colour,
        luminanceAt(band[0] + (high > low ? (lights[i] - low) / (high - low) : 0.5) * (band[1] - band[0])), cap));
    }
    return colours.map((colour, i) => {
      if (!beyond(lights[i]) && !(chromaOf(colour) > cap)) return colour;
      return placeStop(colour, luminanceAt(beyond(lights[i]) ? target : lights[i]), cap);
    });
  }
  // '#abc', '#aabbcc' and the same without the '#'. Anything else is null.
  function parseHex(value) {
    if (typeof value !== 'string') return null;
    let hex = value.trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(hex)) hex = hex.replace(/./g, '$&$&');
    return /^[0-9a-f]{6}$/i.test(hex) ? [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) : null;
  }
  // A comma list ("#3B2A20, rgb(217 142 4), oklch(0.9 0.03 80)") as its entries. Commas inside brackets stay with their colour.
  function splitColours(text) {
    const entries = [];
    let depth = 0, start = 0;
    for (let i = 0; i <= text.length; i++) {
      const char = text[i];
      if (char === '(') depth++;
      else if (char === ')') depth = Math.max(0, depth - 1);
      else if ((char === ',' && depth === 0) || i === text.length) {
        entries.push(text.slice(start, i).trim());
        start = i + 1;
      }
    }
    return entries.filter(Boolean);
  }
  // What the fit needs from a mode's canvas: the chroma cap of that mode and the canvas's lightness. One place, for a palette look's stops, for
  // the lamps a palette lights in a lamp look, and for the node tool that mirrors those lamps in CSS (palette_lamps.js, S8).
  const fitContextFor = (ground, dark) => ({ cap: vellumCap[dark ? 'dark' : 'light'], canvasL: lightnessOf(luminanceOf(ground.map(toLinear))) });
  // The peaks of the first `lit` fitted colours as lamps (S7, S8; not lampPeaks, the scene reader below): lamp k is the canvas moved toward fitted colour k by the same per-channel
  // blend the page's lamps use (max in dark, min in light), so a fitted channel on the wrong side of the canvas is clipped to the canvas.
  // Per lamp: delta (the peak minus the canvas, three channels), clipped (the blend cut a channel) and drawn (the peak as the engine draws it
  // at strength 1: through the window guard, which lifts a clipped light peak that fell under the window; the identity with fit off, in dark
  // where no library peak reaches it, and whenever the peak is already inside).
  function paletteLampPeaks(fitted, ground, dark, lit, fit = 1) {
    const blend = dark ? Math.max : Math.min;
    const guard = guardFor(dark, fit, ground);
    const lamps = [];
    for (let k = 0; k < lit; k++) {
      let cut = false;
      const delta = ground.map((g, c) => {
        const want = fitted[k][c] - g;
        const have = blend(want, 0);
        if (Math.abs(have - want) > 1e-9) cut = true;
        return have;
      });
      const peak = ground.map((g, c) => clamp(g + delta[c], 0, 1));
      lamps.push({ delta, clipped: cut, peak, drawn: guardSrgb(peak, guard) });
    }
    return lamps;
  }
  // ---- A site's own background colours, by default (DECISIONS 118, 119) ----
  // A page that sets brand colours but not its background colours (the lamps) gets them from its own: Vellum's never fill in. This section works out
  // which colour goes where and how far the first is turned down; fillFromBrand, further down, reads the page and writes the answer.
  // BRAND_FILL: 'add'    a site with one colour also gets its two close colours (the owner, 2026-12-24, who may change it later);
  //             'repeat' the site's colours are repeated instead (what the leads recommended).
  const BRAND_FILL = 'add';
  /* GENERATED:BRANDFILL:START (build.js, from the brand colours and lamps in tokens.json: DECISIONS 118, 119. Do not edit.) */
  const vellumBrand = ['#38bdf8', '#a855f7', '#34d399', '#06b6d4', '#9333ea'];
  const brandFill = {
    // Per mode: lamp, the brand colour it takes, its opacity.
    slots: { light: [['a', 1, 0.45], ['b', 2, 0.25], ['c', 3, 0.2], ['d', 4, 0], ['e', 5, 0]],
      dark: [['a', 4, 0.26], ['b', 5, 0.2275], ['c', 3, 0], ['d', 1, 0], ['e', 2, 0]] },
    viewports: [[375, 812], [768, 1024], [1280, 800], [1440, 900], [1512, 950], [1920, 1080], [2560, 1440], [3440, 1440], [1024, 1366]],
    scale: 1,
    lamps: {
      a: { half: 27.5, top: -0.1, left: -0.15, right: null, reach: 1.57419,
        w: [0.62115, 0.61669, 0.60347, 0.58194, 0.55303, 0.51779, 0.47739, 0.43317, 0.38655, 0.33889, 0.29156, 0.24581, 0.20277, 0.16338, 0.1284, 0.09823, 0.07301, 0.05263, 0.03674, 0.02476, 0.01606, 0.01, 0.00595, 0.00335, 0] },
      b: { half: 25, top: 0.05, left: null, right: -0.1, reach: 1.68966,
        w: [0.54926, 0.54515, 0.53299, 0.5132, 0.48655, 0.4541, 0.41705, 0.37673, 0.3345, 0.29172, 0.24971, 0.20959, 0.17232, 0.13863, 0.10902, 0.08371, 0.06267, 0.04568, 0.03237, 0.02227, 0.01485, 0.00957, 0.00592, 0.0035, 0] },
      c: { half: 22.5, top: 0.45, left: 0.25, right: null, reach: 1.90775,
        w: [0.43563, 0.43219, 0.42202, 0.40555, 0.38351, 0.35679, 0.32647, 0.29374, 0.25977, 0.22573, 0.19264, 0.16138, 0.13264, 0.10689, 0.08441, 0.06527, 0.04938, 0.03651, 0.02635, 0.01854, 0.01269, 0.00843, 0.00542, 0.00334, 0] },
      d: { half: 22.5, top: 0.62, left: -0.1, right: null, reach: 1.90775,
        w: [0.43563, 0.43219, 0.42202, 0.40555, 0.38351, 0.35679, 0.32647, 0.29374, 0.25977, 0.22573, 0.19264, 0.16138, 0.13264, 0.10689, 0.08441, 0.06527, 0.04938, 0.03651, 0.02635, 0.01854, 0.01269, 0.00843, 0.00542, 0.00334, 0] },
      e: { half: 22.5, top: 0.66, left: null, right: -0.08, reach: 1.90775,
        w: [0.43563, 0.43219, 0.42202, 0.40555, 0.38351, 0.35679, 0.32647, 0.29374, 0.25977, 0.22573, 0.19264, 0.16138, 0.13264, 0.10689, 0.08441, 0.06527, 0.04938, 0.03651, 0.02635, 0.01854, 0.01269, 0.00843, 0.00542, 0.00334, 0] },
    },
  };
  /* GENERATED:BRANDFILL:END */
  // The close colours: the tuning panel's "with neighbours" recipe and derive_ramp.js's neighboursOf, 25 degrees of OKLab hue either way with the
  // lightness kept and as much of the chroma as sRGB holds. Null for a grey, which has no hue to turn (chroma under 0.02).
  function closeColours(rgb) {
    const [L, a, b] = labOfSrgb(rgb), C = Math.hypot(a, b);
    if (C < 0.02) return null;
    const hue = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
    const warmer = ((60 - hue + 540) % 360) - 180 >= 0 ? 1 : -1;
    const inside = lin => lin.every(v => v >= -0.0005 && v <= 1.0005);
    return [-25, 25].map(by => {
      const angle = (hue + by * warmer) * Math.PI / 180;
      const at = chroma => linearOfLab([L, chroma * Math.cos(angle), chroma * Math.sin(angle)]);
      let chroma = C;
      if (!inside(at(C))) {
        let lo = 0, hi = C;
        for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (inside(at(mid))) lo = mid; else hi = mid; }
        chroma = lo;
      }
      return at(chroma).map(v => fromLinear(clamp(v, 0, 1)));
    });
  }
  // Which colour each lamp takes in a mode. `own` is what the site set: { 1: '#rrggbb', 3: ... }, by brand number. A lamp whose own brand colour the site
  // set keeps it; the others take the site's colours in order, first those not showing yet, then from the start again. Lit lamps are served first.
  // Returns { a: '#rrggbb', ... } for all five, or null when the site set none.
  function brandLamps(own, dark, how = BRAND_FILL) {
    const given = [...new Set([1, 2, 3, 4, 5].map(n => own[n]).filter(Boolean))];
    if (!given.length) return null;
    const close = how === 'add' && given.length === 1 ? closeColours(parseHex(given[0])) : null;
    const pool = close ? [given[0], ...close.map(hexOf)] : given;
    const slots = brandFill.slots[dark ? 'dark' : 'light'];
    const out = {};
    for (const lit of [true, false]) {
      const group = slots.filter(([, , opacity]) => (opacity > 0) === lit);
      for (const [n, brand] of group) if (own[brand]) out[n] = own[brand];
      const shown = group.map(([n]) => out[n]);
      const waiting = pool.filter(colour => !shown.includes(colour));
      let turn = 0;
      for (const [n] of group) out[n] ??= waiting.shift() ?? pool[turn++ % pool.length];
    }
    return out;
  }
  // The darkest point (L*) of a set of light lamps, [{ n, rgb, opacity, place }], over the canvas: the plain lamps' own geometry, at build.js's nine window
  // shapes. `place` is where the page moved the lamp (lampPlaces), if it did. A coarser search than build.js's (a 24 x 16 grid, every centre and the lines between them), so a page can afford it; the validator
  // holds it to the full one.
  function darkestLight(lampSet, canvas) {
    const lit = lampSet.filter(l => l.opacity > 0);
    let least = luminanceOf(canvas.map(toLinear));
    for (const [v, [W, H]] of brandFill.viewports.entries()) {
      const at = lit.map(l => {
        const g = brandFill.lamps[l.n], half = g.half * (l.place?.scale ?? brandFill.scale) * W / 100, moved = l.place?.at[v];
        const side = moved ? moved.side : (g.left ?? g.right) * W;
        return { l, w: g.w, x: g.left === null ? W - side - half : side + half, y: (moved ? moved.top : g.top * H) + half, reach: half * g.reach };
      });
      const point = (x, y) => {
        const c = canvas.slice();
        for (const { l, w, x: cx, y: cy, reach } of at) {
          const f = Math.hypot(x - cx, y - cy) / reach * (w.length - 1);
          if (f >= w.length - 1) continue;
          const i = Math.floor(f), weight = (w[i] + (f - i) * (w[i + 1] - w[i])) * l.opacity;
          for (let k = 0; k < 3; k++) c[k] = Math.min(c[k], canvas[k] + weight * (l.rgb[k] - canvas[k]));
        }
        least = Math.min(least, luminanceOf(c.map(toLinear)));
      };
      for (let i = 0; i <= 24; i++) for (let j = 0; j <= 16; j++) point(W * i / 24, H * j / 16);
      at.forEach((p, i) => at.slice(i).forEach(q => {
        for (let t = 0; t <= 8; t++) point(clamp(p.x + (q.x - p.x) * t / 8, 0, W), clamp(p.y + (q.y - p.y) * t / 8, 0, H));
      }));
    }
    return lightnessOf(least);
  }
  // How far the lamps a site did not set are turned down in light so grey text stays readable (DECISIONS 119). Vellum's grey text is solved to 5 to 1 as
  // long as no point of the background is darker than L* 88 (076). easeMargin is the builder's: the drawn picture is rounded to 8 bits and comes out a
  // hair darker than the arithmetic. Only lit lamps marked `ours` move. First lamp A alone, to easeFloor (0.2, the leads' number, the guide's starting
  // page's); if that is not enough, every lit lamp of ours together, in step (the owner, 2026-12-25): A, B and C as shipped, D and E too if the system
  // lights them, and only the rest when the page set A itself. Where the page's own lamps are too dark by themselves, nothing of ours can put that right,
  // so ours are judged without them. Returns the new opacity of each lamp that moved, { a, b, c }, or null when none has to.
  const easeMargin = 0.3, easeFloor = 0.2;
  function easeLamps(lampSet, canvas) {
    const limit = windowLight + easeMargin, moves = l => l.ours && l.opacity > 0;
    const holds = list => darkestLight(list, canvas) >= limit;
    if (!lampSet.some(moves) || lightnessOf(luminanceOf(canvas.map(toLinear))) <= limit || holds(lampSet)) return null;
    if (!holds(lampSet.filter(l => !moves(l)))) return easeLamps(lampSet.filter(moves), canvas);
    const inside = opacityOf => holds(lampSet.map(l => ({ ...l, opacity: opacityOf(l) })));
    // The most, in thousandths of `top`, that still holds. Paler is never darker, so halving finds it.
    const most = (top, opacityOf) => {
      let lo = 0, hi = Math.round(top * 1000);
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (inside(l => opacityOf(l, mid / 1000))) lo = mid; else hi = mid; }
      return lo / 1000;
    };
    const first = lampSet.find(l => l.n === 'a' && moves(l)), floor = first && Math.min(easeFloor, first.opacity);
    const alone = value => l => l === first ? value : l.opacity;
    if (first && inside(alone(floor))) return { a: most(first.opacity, (l, value) => alone(value)(l)) };
    const together = (l, share) => moves(l) ? Math.floor((l === first ? floor : l.opacity) * share * 1000) / 1000 : l.opacity;
    const share = most(1, together);
    return Object.fromEntries(lampSet.filter(moves).map(l => [l.n, together(l, share)]));
  }
  // field.js's hexOf, which sits below its palette reader: the fit's result as hex.
  const hexOf = rgb => '#' + rgb.map(v => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
  /* GENERATED:FIT:END */

  const api = {
    closeColours, brandLamps, darkestLight, easeLamps, vellumBrand: vellumBrand.slice(), brandFillMode: BRAND_FILL,
    fitPalette, parseHex, splitColours, hexOf, fitContextFor, paletteLampPeaks, guardFor, guardSrgb,
    fitModes: fitModes.slice(),
    normalFit,
    vellumCap: { light: vellumCap.light, dark: vellumCap.dark },
    lightnessWindow: { light: windowLight, dark: windowDark },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VellumFieldFit = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
