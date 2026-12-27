// Provenance: own
(() => {
  'use strict';

  const styles = new Map();
  const mounted = new WeakMap();
  const restoreBudgets = new WeakMap();
  const pendingStyles = new Map();
  const pauseKey = 'vellum-field-paused';
  const common = {
    // 0 to 1 is depth; 1 to 2 keeps depth 1 and raises colour at fixed luminance (see fieldVivid).
    strength: { min: 0, max: 2, default: 1 },
    speed: { min: 0, max: 1, default: 0.35 },
    seed: { min: 0, max: 65535, default: 0 },
  };
  const defaults = {
    motion: 'auto', pipe: 'auto', probe: null, dpr: 1, fps: 30,
    // Palette styles only. palette: 2 to 10 hex colours (null = the page's own colours). fit: 0 draws them raw.
    // canvas 1 (default) makes the page's canvas the first stop, for the page's own colours and for a supplied palette; canvas 0
    // leaves it out. canvasShare is the canvas stop's share of the run (the other stops split the rest). canvasShare null uses the
    // mode's own default (canvasShareDefault below); a number from the page wins in both modes, as strength does.
    palette: null, fit: 1, canvas: 1, canvasShare: null,
    // Every style. sheetTint: 0 (off, default) to 1; bare data-field-sheet-tint (and its -light / -dark forms) and sheetTint: true
    // mean 0.10 (on 2026-12-06 the owner chose 0.25, and replaced it on 2026-12-10: off by default, 10 when turned on). How far the
    // sheets lean toward the palette's most colourful colour (see "Sheet tint" below). A value from the page wins; 0 turns it off.
    // tintMix: 'keep' holds each sheet's luminance where sRGB allows; 'plain' is the first prototype's mix.
    sheetTint: 0, tintMix: 'keep',
  };
  // Words a look's option may not be called: names the engine's shader prelude and GLSL use, and, last, the names of a second clock (DECISIONS 106):
  // a look's motion comes only from t, which the one speed dial drives, so no look declares a rate of its own. (`speed` is refused already, as a common
  // option. A look that multiplies t by some other option cannot be detected here; the guide and the review cover it.)
  const reservedOptions = new Set(`
    lampPos lampRad lampOn lampOnMore darkMode redistribute px style options hash noise rot fbm smin aaStep main
    GL_ES GL_FRAGMENT_PRECISION_HIGH
    attribute const uniform varying break continue do for while if else in out inout
    float int void bool true false lowp mediump highp precision invariant discard return
    mat2 mat3 mat4 vec2 vec3 vec4 ivec2 ivec3 ivec4 bvec2 bvec3 bvec4
    sampler2D samplerCube struct asm class union enum typedef template this packed goto
    switch default inline noinline volatile public static extern external interface
    long short double half fixed unsigned superp input output hvec2 hvec3 hvec4
    dvec2 dvec3 dvec4 fvec2 fvec3 fvec4 sampler1D sampler3D sampler1DShadow
    sampler2DShadow sampler2DRect sampler3DRect sampler2DRectShadow sizeof cast
    namespace using row_major layout flat smooth centroid case uint uvec2 uvec3 uvec4 sample
    radians degrees sin cos tan asin acos atan pow exp log exp2 log2 sqrt inversesqrt
    abs sign floor ceil fract mod min max clamp mix step smoothstep length distance dot
    cross normalize faceforward reflect refract matrixCompMult lessThan lessThanEqual
    greaterThan greaterThanEqual equal notEqual any all not texture2D texture2DProj
    texture2DLod texture2DProjLod textureCube textureCubeLod dFdx dFdy fwidth
    pace tempo rate velocity
  `.trim().split(/\s+/));
  const lamps = [
    // Shipped 064 CSS: base radius in vw, horizontal pin, [reach, peak] by mode.
    ['a', 27.5, 'left', [1.57419, 0.62115], [1.55051, 0.63229]],
    ['b', 25, 'right', [1.68966, 0.54926], [1.67850, 0.56259]],
    ['c', 22.5, 'left', [1.90775, 0.43563], [1.89192, 0.45019]],
    // D and E are drawn the size and softness of C (DECISIONS 079), so they take its profile.
    ['d', 22.5, 'left', [1.90775, 0.43563], [1.89192, 0.45019]],
    ['e', 22.5, 'right', [1.90775, 0.43563], [1.89192, 0.45019]],
  ];
  const maxRestores = 2;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  function finiteNumber(value) {
    if (typeof value === 'string' && value.trim()) value = Number(value);
    return Number.isFinite(value) ? value : undefined;
  }
  function number(value, min, max, fallback) {
    const parsed = finiteNumber(value);
    return parsed === undefined ? fallback : clamp(parsed, min, max);
  }
  const numericOption = (value, spec) => number(value, spec.min, spec.max, spec.default);

  // ---- Page attributes ----
  // Every setting a page can make is also an attribute of the .light-table: data-field-<name>, the name in kebab case (canvasShare is
  // data-field-canvas-share). A style's own options use the same scheme (Flow's swirl is data-field-swirl). Strength, canvas share and
  // sheet tint also take -light and -dark forms; the plain form sets both modes and the mode's own form wins over it.
  const kebab = name => name.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
  const attributeOf = name => 'data-field-' + kebab(name);
  const perModeNames = ['strength', 'canvasShare', 'sheetTint'];
  // data-field-built-in (DECISIONS 093): the mode the page was built in, which the other mode follows. Reserved, so no look's option takes it.
  // data-field-pause-button (DECISIONS 099): the page offers the "Pause background" button. Without it there is no button.
  const reservedAttributes = new Set(['data-field-motion', 'data-field-palette', 'data-field-speed', 'data-field-built-in', 'data-field-pause-button',
    ...perModeNames.flatMap(name => [attributeOf(name), attributeOf(name) + '-light', attributeOf(name) + '-dark'])]);
  // A value that may differ by mode: one value sets both modes, { light, dark } sets each. A side that is missing or invalid is
  // undefined: it has no value from the page, so the next source (the attribute, then the default) decides.
  function modeValue(raw, parse) {
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) return { light: parse(raw.light), dark: parse(raw.dark) };
    const value = parse(raw);
    return { light: value, dark: value };
  }
  const sheetTintOn = 0.1;
  const parseStrength = value => number(value, common.strength.min, common.strength.max, undefined);
  const parseShare = value => { const share = finiteNumber(value); return share === undefined ? undefined : clamp(share, 0, 1); };
  const parseTint = value => value === true ? sheetTintOn : number(value, 0, 1, undefined);
  const modeParsers = { strength: parseStrength, canvasShare: parseShare, sheetTint: parseTint };
  const attrModeParsers = { ...modeParsers, sheetTint: value => value === '' ? sheetTintOn : parseTint(value) };

  /* FITCOPY:START (build.js copies the lines from here to FITCOPY:END, verbatim, into field_fit.js, the engine's fit for node: change it
     here, then run the build.) */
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
  /* FITCOPY:END */
  // Two to ten valid colours, as an array of sRGB triples; otherwise null. The value is an array or a comma list. An entry is any CSS
  // colour: a hex is read here, anything else (rgb(), hsl(), oklch(), a name, var(--token)) is resolved by the browser, in `owner`'s
  // context (an element; the page's body if none). A colour with no opacity at all is not a colour for a background.
  function parsePalette(value, owner = null) {
    const list = typeof value === 'string' ? splitColours(value) : Array.isArray(value) ? value : null;
    if (!list || list.length < 2 || list.length > maxSupplied) return null;
    let pin = null;
    try {
      const colours = list.map(entry => {
        const hex = parseHex(entry);
        if (hex) return hex;
        if (typeof entry !== 'string' || !entry.trim()) return null;
        if (!pin) {
          const doc = owner ? owner.ownerDocument : document;
          pin = doc.createElement('i');
          pin.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;margin:0;padding:0;border:0;height:0';
          (owner ?? doc.body ?? doc.documentElement).append(pin);
        }
        const colour = cssColor(pin, entry.trim());
        return colour && colour.opacity > 0 ? colour.rgb : null;
      });
      return colours.every(Boolean) ? colours : null;
    } finally {
      pin?.remove();
    }
  }
  const hexOf = rgb => '#' + rgb.map(v => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
  // Per-channel extent of everything the style can draw from these stops (as offsets from the canvas), for the
  // first-draw check. The blend is a weighted mean in OKLab, which can leave the stops' own per-channel box, so
  // the extent is sampled: every stop, 15 steps along every pair, and runs of three. Measured on 596
  // palettes in both modes (400 random mixes each), no mix passes these bounds by more than 0.02 of a code
  // value, well inside the check's slack of 2.5.
  function paletteDeltas(ground, labs) {
    const out = [[0, 0, 0]];
    const add = lab => out.push(linearOfLab(lab).map((v, c) => fromLinear(v) - ground[c]));
    for (const lab of labs) add(lab);
    for (let i = 0; i < labs.length; i++) {
      for (let j = i + 1; j < labs.length; j++) {
        for (let k = 1; k < 16; k++) add(labs[i].map((v, c) => v + (labs[j][c] - v) * k / 16));
      }
    }
    for (let i = 0; i + 2 < labs.length; i++) add(labs[i].map((v, c) => (v + labs[i + 1][c] + labs[i + 2][c]) / 3));
    return out;
  }

  // ---- The automatic strength (every look; DECISIONS 090, 093) ----
  // The same OKLab chroma looks three to five times stronger against a near-black canvas, so a look drawn in dark at full strength is far
  // more colourful than the same look in light. The automatic strength is the one at which the mode the page was NOT built in looks about as
  // colourful as the one it was built in, for THIS page's look, lamps and palette, and it is measured, not modelled: the look draws a tiny
  // hidden picture of itself (32 by 20 pixels, six moments) for each mode, one after the other on the field's own context, and the pixels are
  // read back (see renderer.measure).
  //   The measure M of a picture is the mean, over its pixels, of the OKLab (a, b) distance between the pixel and that mode's own canvas.
  //   It is 0 at strength 0 in both modes. (The first version measured chroma over lightness; a dark canvas has a little chroma over very
  //   little lightness, so that measure counted the canvas's own faint tint as colour and chased zero.) The mean, not the 95th percentile,
  //   because it follows the canvas share: a palette that is mostly plain canvas is mostly plain canvas.
  //   The rule: M_dark(s) = eye x M_light. `eye` (0.32) is the one constant that ties dark to light. It comes from two of the owner's
  //   judgements (a green palette and library palette 493, each drawn in dark at 0.3 and found to match light at 1), and
  //   scripts/field-tests/auto-dark-reference.mjs prints it. A page is built in light unless it says data-field-built-in="dark"; the mode it was
  //   built in is drawn at its own strength (1, or what the page sets), so a louder light gives a stronger dark, and the other mode follows.
  //   Dark, following, is drawn once at strength 1 and mixed down in JS to find s (exact below 1, where the stops and lamps do not move): one
  //   division, then one secant step. The result is held between the floor and the ceiling and rounded to 0.05. Dark's ceiling is 1 (above 1
  //   the dial boosts colour, and the faint dark lamps a page chose must not be raised). Light, following dark, is found from M_light(s) =
  //   M_dark / eye the same way below 1; when light at 1 falls short it is drawn at 2, and if that passes the target once more at the
  //   first straight-line estimate, then one more step between the two points around the target (at most two draws above 1), so light may go
  //   to the dial's top. A lamp look is measured in a fixed 1440 x 900 frame (see readTokens), so a resize measures nothing.
  //   The three numbers live here, once, for every look; a lamp look takes autoLampEye, below, in place of eye. A look may set `auto: { eye, floor, ceiling }` to differ, or `auto: false` to keep
  //   fixed numbers (see register).
  const autoRule = { eye: 0.32, floor: 0.3, ceiling: 1 };
  // Lamp looks (Drift) have their own eye (DECISIONS 097). Dark's lamps used to sit in the corners with much of their glow off the screen; since
  // they sit where light's do, the same lamps measure about 1.7 times as much, and 0.32 turned dark down by that much. 0.54 gives 549 library
  // palettes the strength they had before the move, and in a blind test on twelve palettes the owner chose it 8 times of the 9 decided.
  const autoLampEye = 0.54;
  // Designed in dark first: deeper colours in light (owner, 2026-12-10). On a dark-built page with a supplied palette, if light at
  // strength 2 with the normal fit (range-soft) reaches less than this share of the dark target, light is refitted with soft and its
  // automatic strength is worked out again. 0.75 is the lead's number (navy 0.44, purples 0.36, mixed 0.54; teal 0.96, emerald 0.97).
  const deeperThreshold = 0.75;
  const measurePixels = { width: 32, height: 20 };
  const measureMoments = [9, 31, 53, 77, 101, 140];
  // The window a lamp look's lamps are placed in for the measuring: the pins and sizes converted to it, so the picture, and the pick, are
  // the same at every window size. 1440 x 900 is the lead's choice, an ordinary laptop window; the owner never named a size.
  const measureFrame = { width: 1440, height: 900 };
  const measureAspect = measureFrame.width / measureFrame.height;
  // Too little colour to match (DECISIONS 090, 093): the built-in mode's measure M below which there is nothing to match. A palette look
  // fills the page, so it keeps 090's 0.005. A lamp look lights part of the page, so a quiet lamp set measures well under that and must
  // still be matched: its cut-off is where the 8-bit, 32 x 20 reading turns to noise, per mode, and it holds for both pictures, the
  // built-in mode's and the following mode's at full strength. Below the distance of one code step from the canvas (light 1.06e-3 to
  // 1.69e-3, dark 1.56e-3 to 2.49e-3) the picture is on average less than one code from the canvas and the dither decides the reading.
  // Measured: scripts/field-tests/lamp-noise.mjs reads lamp sets through the shader's own dither, still, and finds the light reading more
  // than 10 percent off the exact picture from 1.17e-3 down (warm lamps; 2e-4 to 5e-4 for teal, green and blue); in the engine, moving,
  // the test portfolio's dark lamps (exact 1.42e-3) read 11 percent high (auto-lamp-checks.mjs, case quiet). Under the cut-off a lamp
  // look keeps the page's own --lamp-strength, never the floor: nothing is dimmed. lamp_strength.js and check 4aj use the same numbers
  // (build.js copies them).
  const tooLittleColour = 0.005;
  const tooLittleLamp = { light: 0.0015, dark: 0.002 };
  // The most a measuring may take, in ms (draws and read-backs, for both pictures). A GPU takes 3 to 10; a software renderer takes 0.5 to 1 s,
  // on the main thread. Over it, the field stops measuring on that page and holds a fixed strength (see autoPick, DECISIONS 090, 093).
  // It stops the measuring only after TWO measurings in a row go over it, and the first measuring after a context is created (it includes the
  // shader compile) is not counted, so a slow moment on a GPU never switches the pick off; a software renderer trips on its second slow one.
  // VellumField.measureBudget changes the number (Infinity never stops). It is for tests and diagnostics, not for pages: it is not in the guides.
  const defaultMeasureBudget = 100;
  const measureBudgetNow = () => {
    const set = window.VellumField && window.VellumField.measureBudget;
    return typeof set === 'number' && set > 0 ? set : defaultMeasureBudget;
  };
  const byteLinear = new Float64Array(256).map((v, i) => toLinear(i / 255));
  // WCAG 2 contrast of the muted grey text against one drawn pixel; the text colour is composited over the pixel when it carries alpha
  // (the system's tokens are opaque). `leastGreyContrast` returns the lowest ratio over every pixel of a measuring read.
  const greyLimit = 4.5;
  const luminanceOfBytes = (r, g, b) => byteLinear[r] * 0.2126 + byteLinear[g] * 0.7152 + byteLinear[b] * 0.0722;
  const leastGreyContrast = (bytes, text) => {
    const channels = text.rgb.map(channel => channel * 255);
    const alpha = text.opacity;
    const solid = alpha >= 1;
    const over = (index, value) => (solid ? value : alpha * value + (1 - alpha) * bytes[index]);
    const textLuminance = i => luminanceOfBytes(Math.round(over(i, channels[0])), Math.round(over(i + 1, channels[1])), Math.round(over(i + 2, channels[2])));
    const fixed = solid ? luminanceOfBytes(Math.round(channels[0]), Math.round(channels[1]), Math.round(channels[2])) : null;
    let lowest = Infinity;
    for (let i = 0; i < bytes.length; i += 4) {
      const front = fixed ?? textLuminance(i);
      const back = luminanceOfBytes(bytes[i], bytes[i + 1], bytes[i + 2]);
      const ratio = (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05);
      if (ratio < lowest) lowest = ratio;
    }
    return lowest;
  };
  // The mean OKLab (a, b) distance from `ground` (sRGB, 0 to 1) over the pixels of RGBA bytes, where each pixel is first moved `mix` of the
  // way from the ground toward what was read (mix 1: as read) and held to bytes, as the shader would have drawn it at that strength.
  function colourDistance(bytes, ground, mix = 1) {
    const [, a0, b0] = labOfSrgb(ground);
    const code = ground.map(channel => channel * 255);
    let sum = 0, count = 0;
    for (let i = 0; i < bytes.length; i += 4) {
      const lin = mix >= 1 ? [byteLinear[bytes[i]], byteLinear[bytes[i + 1]], byteLinear[bytes[i + 2]]]
        : [0, 1, 2].map(c => byteLinear[Math.round(clamp(code[c] + mix * (bytes[i + c] - code[c]), 0, 255))]);
      const [, a, b] = labOfLinear(lin);
      sum += Math.hypot(a - a0, b - b0);
      count++;
    }
    return count ? sum / count : 0;
  }
  // The following mode's strength from the two pictures. `lead` is M of the built-in mode's picture at its own strength; `followBytes` the
  // following mode's picture at strength 1, on `followGround`. Dark follows light at M_dark = eye x M_light, light follows dark at
  // M_light = M_dark / eye. `above(s)` draws the following mode at strength s above 1 and returns its M (or null); it is asked at most
  // twice, only when the ceiling is above 1 and the picture at 1 falls short. Returns { raw, value, target, measured, reason, unmeasured }:
  // raw is the strength before the floor and ceiling (null when there is too little colour to match, or the reading is not usable); value is
  // the answer held between floor and ceiling and rounded to 0.05; unmeasured is true when any picture could not be measured (so the caller
  // does not cache it).
  // `tooLittle` is the built-in mode's cut-off (tooLittleColour for a palette look, tooLittleLamp for a lamp look) and `below` the answer
  // under it (the floor when null: a palette look; a lamp look gives the page's own --lamp-strength). `faint` (lamp looks) is the following
  // mode's cut-off: a following picture fainter than it at full strength cannot be measured against a target that is in the noise too, so
  // it gives `below`. A target above that cut-off is certainly more than the picture at 1 gives, so the following mode rises as when it
  // falls short at 1 (dark to its ceiling, 1; light drawn at 2 and solved, held at 2).
  function pickFollowStrength(lead, followBytes, followGround, { follow, eye, floor, ceiling, above = null, tooLittle = tooLittleColour, below = null, faint = null }) {
    const full = colourDistance(followBytes, followGround);
    const target = follow === 'light' ? lead / eye : eye * lead;
    const held = raw => clamp(Math.round(Math.round(raw / 0.05) * 5) / 100, floor, ceiling);
    if (!Number.isFinite(lead) || !Number.isFinite(full)) return { raw: null, value: null, target: null, measured: null, reason: 'the picture could not be measured', unmeasured: true };
    // Too little colour to match is the built-in mode's: a grey palette, a strength of 0, a palette equal to the canvas. A following mode
    // that is only faint at full strength (Field Notes' dark lamps, 0.07 each) falls short of the target, so it is given the ceiling below.
    if (lead < tooLittle) {
      return below === null ? { raw: null, value: held(floor), target, measured: full, reason: 'too little colour to match', unmeasured: false }
        : { raw: null, value: below, target, measured: full, reason: "too little colour to match, so the page's own --lamp-strength", unmeasured: false };
    }
    if (faint !== null && below !== null && full < faint && target <= faint) {
      return { raw: null, value: below, target, measured: full, reason: "the " + follow + " lamps are too faint to measure, so the page's own --lamp-strength", unmeasured: false };
    }
    let raw = 1, reason = null, unmeasured = false;
    if (full > target) {
      const first = target / full;
      const there = colourDistance(followBytes, followGround, first);
      raw = full > there ? first + (target - there) * (1 - first) / (full - there) : first;
    } else if (full < target && ceiling > 1) {
      // Only above 1 does the picture have to be drawn again: the colour step is the shader's, not a mix JS can repeat.
      // Never draw more than twice above 1: at the ceiling, and when that passes the target once more at the first straight-line estimate,
      // then one more step between the two points around the target.
      const top = above ? above(ceiling) : null;
      if (top === null || !Number.isFinite(top)) { reason = 'it falls short at 1, and the picture above 1 could not be measured'; unmeasured = true; }
      else if (top <= full + 1e-6) reason = 'it falls short at 1, and this device draws nothing stronger (no colour step above 1)';
      else if (top <= target) raw = ceiling;
      else {
        const first = 1 + (target - full) * (ceiling - 1) / (top - full);
        if (first > 1 && first < ceiling) {
          const mid = above(first);
          if (mid === null || !Number.isFinite(mid)) { reason = 'it falls short at 1, and the picture above 1 could not be measured'; unmeasured = true; }
          else if (mid > target) raw = 1 + (target - full) * (first - 1) / (mid - full);
          else if (mid < target) raw = first + (target - mid) * (ceiling - first) / (top - mid);
          else raw = first;
        } else {
          raw = first;
        }
      }
    }
    raw = clamp(raw, 0, ceiling);
    return { raw, value: held(raw), target, measured: full, reason, unmeasured };
  }


  // ---- Sheet tint (every style; the sheets are the translucent cards, nav and trays on top of the page) ----
  // One tint, built once and driven by the palette, never by the style. The tint colour is the most colourful of the colours the
  // page's light is made of: the fitted stops of a palette style (without the canvas stop), or the lit lamps' rendered peaks for a
  // lamp style (and for a palette style on the page's own colours, which are the same peaks). A tie goes to the earlier colour.
  // Not chosen: lamp A or the first stop (it can be the palest or nearest the canvas, so the sheets would stay grey); the mean of the
  // stops (hues cancel into a muddy grey); the colour with the largest share (the canvas, grey). Because it comes from the fitted
  // stops, the tint is never louder than the lamps in the soft fit modes (range-soft, the default, and soft: they cap chroma at the
  // most colourful lamp; edge and range do not, so a strong palette gives a strong tint there), and in dark it is a dark colour of its
  // own, not the light one dimmed. A sheet is assumed to be inside the lightness window already (the shipped ones are); one that is
  // not keeps its luminance until the chroma no longer fits, and then moves to the window.
  const sheetTokens = ['--color-surface', '--color-surface-raised', '--color-surface-nav'];
  const tintMixes = ['keep', 'plain'];
  function lampPeaks(scene) {
    return scene.on.flatMap((lit, k) => lit
      ? [scene.ground.map((channel, c) => clamp(channel + scene.delta[3 * k + c], 0, 1))] : []);
  }
  function tintColour(scene) {
    let colours = scene.palette ? scene.palette.colours : lampPeaks(scene);
    if (scene.palette?.info.canvasStop) colours = colours.slice(1);
    let best = null, most = 1e-3;
    for (const colour of colours) {
      const chroma = chromaOf(colour);
      if (chroma > most + 1e-6) { best = colour; most = chroma; }
    }
    return best;
  }
  // The colour with OKLab (a, b) at the WCAG luminance y. sRGB cannot hold every pair: white holds no chroma at luminance 1 and a
  // near-black holds little. Where it cannot, the luminance moves the least that does (down for the pale sheets, up for the dark
  // ones), stopping at the lightness window (L* 88 light, 20 dark) because the greys were solved against it (DECISIONS 076). If
  // no luminance inside the window holds that chroma, the chroma is lowered until one does. Linear sRGB.
  function placeAtLuminance(y, a, b, dark) {
    const chroma = Math.hypot(a, b);
    const cosH = chroma > 1e-9 ? a / chroma : 0, sinH = chroma > 1e-9 ? b / chroma : 0;
    const at = (c, L) => linearOfLab([L, c * cosH, c * sinH]);
    const edge = luminanceAt(dark ? windowDark : windowLight);
    const fits = lin => inGamut(lin) && (dark ? luminanceOf(lin) <= edge + 1e-9 : luminanceOf(lin) >= edge - 1e-9);
    const home = linearAtLuminance(y, chroma, cosH, sinH);
    if (inGamut(home)) return home;
    const L0 = labOfLinear(home)[0];
    const nearest = c => {
      for (let k = 1; k <= 520; k++) {
        for (const sign of [1, -1]) {
          const L = L0 + sign * 0.002 * k;
          if (L < 0 || L > 1.05 || !fits(at(c, L))) continue;
          let out = L - sign * 0.002, inside = L;
          for (let i = 0; i < 30; i++) {
            const mid = (out + inside) / 2;
            if (fits(at(c, mid))) inside = mid; else out = mid;
          }
          return inside;
        }
      }
      return null;
    };
    const L = nearest(chroma);
    if (L !== null) return at(chroma, L);
    let lo = 0, hi = chroma;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (nearest(mid) !== null) lo = mid; else hi = mid;
    }
    return at(lo, nearest(lo) ?? L0);
  }
  // A sheet colour (sRGB 0 to 1) moved `level` (0 to 1) of the way toward the tint colour. 'keep': hue and chroma move (OKLab a and b),
  // the luminance is held as above. 'plain': every channel moves, the way the first prototype did, so the luminance follows the tint
  // colour (comparison only). Alpha is not touched here.
  function tintSheet(sheet, tint, level, mix = 'keep', dark = false) {
    if (mix === 'plain') return sheet.map((v, i) => v + (tint[i] - v) * level);
    const [, a0, b0] = labOfSrgb(sheet), [, a1, b1] = labOfSrgb(tint);
    return placeAtLuminance(luminanceOf(sheet.map(toLinear)), a0 + (a1 - a0) * level, b0 + (b1 - b0) * level, dark).map(fromLinear);
  }

  // The alpha a colour is written with, only when it really has a fourth component: `/ a` (any syntax), or four comma-separated
  // components in rgb[a]() / hsl[a](). Otherwise null (a legacy rgb(0, 0, 0) must not read its blue as alpha, a named colour or a hex has
  // none). The resolved colour keeps alpha only to 8 bits (0.0685 reads 0.0667), which is why the text is read at all.
  function writtenAlpha(text) {
    const m = /^(?:rgba?|hsla?)\(([^()]*)\)$/i.exec(String(text).trim());
    if (!m) return null;
    let part = null;
    if (m[1].includes('/')) part = m[1].split('/').pop();
    else if (m[1].split(',').length === 4) part = m[1].split(',')[3];
    const a = part && /^\s*([\d.]+)(%?)\s*$/.exec(part);
    return a && Number.isFinite(Number(a[1])) ? clamp(Number(a[1]) / (a[2] ? 100 : 1), 0, 1) : null;
  }
  // One record per document: the three sheet tokens are owned once. `saved` is the page's own inline values, taken before the first
  // tint (null while nobody tints); `holders` are the fields that want a tint, the most recently active last; `writer` is the one whose
  // values are on the page now. When the last holder leaves, the page's own values return exactly.
  const sheetRecords = new WeakMap();
  const sheetRecord = doc => {
    if (!sheetRecords.has(doc)) sheetRecords.set(doc, { saved: null, holders: [], writer: null, written: new Map() });
    return sheetRecords.get(doc);
  };
  // A page may change one of its own sheet tokens inline while a tint is on. What the page changed is what the field did not write: an
  // inline value that differs from the one the field last wrote (or, for a token it did not write, from the saved one) is the page's
  // own new value, so it replaces the saved one and the next write tints from it.
  function sheetsAdopt(rec, body) {
    if (!rec.saved) return;
    for (const [name, [value]] of rec.saved.values) {
      const expected = rec.written.has(name) ? rec.written.get(name) : value;
      const now = body.style.getPropertyValue(name);
      if (now !== expected) rec.saved.values.set(name, [now, body.style.getPropertyPriority(name)]);
    }
  }
  function sheetsPutBack(rec, body) {
    if (!rec.saved) return;
    for (const [name, [value, priority]] of rec.saved.values) {
      if (value) body.style.setProperty(name, value, priority); else body.style.removeProperty(name);
    }
    // Removing the last property leaves an empty style="" behind: take the attribute off again if the page had none.
    if (!rec.saved.hadStyle && !body.getAttribute('style')) body.removeAttribute('style');
  }

  const vertex = `
    attribute vec2 corner;
    attribute vec2 tile;
    varying mediump vec2 fieldTile;
    void main() {
      fieldTile = tile;
      gl_Position = vec4(corner, 0.0, 1.0);
    }
  `;
  const prelude = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
      const float fieldWeightLimit = 1.0e20;
    #else
      precision mediump float;
      // Keep the sum of five weights within the guaranteed mediump range (2^14).
      const float fieldWeightLimit = 3000.0;
    #endif
    // Five lamps, A to E. lampOn says which of A, B and C are lit and lampOnMore which of D and E. Index lampPos and lampRad
    // by constant only.
    uniform vec2 lampPos[5];
    uniform float lampRad[5];
    uniform vec3 lampOn;
    uniform vec2 lampOnMore;
    // One in dark mode, zero in light. For placing highlights and shade, or a mode-level shape or blend switch (the frame's
    // stack blend, Drift's falloff row); never for choosing a lamp's colour.
    uniform float darkMode;
    uniform float px;
    uniform float strength;
    uniform float speed;
    uniform float seed;
    #ifdef FIELD_PALETTE
    // Palette styles: up to eleven stops in OKLab (lightness, a, b), already fitted to the window by the frame
    // (up to ten supplied colours plus a slot of its own for the canvas; owner, 2026-12-10).
    // Read them by constant index (fieldStop[0] ... fieldStop[10]); never index the array with a variable.
    // fieldCount is how many are in use: a style must give a stop at or beyond it no weight.
    uniform vec3 fieldStop[11];
    uniform float fieldCount;
    // Each stop's share of the run times the stop count (1 for all: equal shares). Weight a stop's colour by it.
    uniform float fieldShare[11];
    // Which orbit each stop follows (its original place in the palette: 0 for the canvas, i + 1 for supplied colour i).
    uniform float fieldOrbit[11];
    #endif
    // The window guard: x is the luminance limit, y the direction (0 off, 1 lower pixels above it, -1 lift pixels below it).
    // Palette styles always use it; a lamp look uses it only when its lamps are lit from a palette (y is 0 otherwise).
    uniform vec3 fieldGuard;

    float hash(vec2 p) {
      vec3 q = fract(vec3(p.x, p.y, p.x) * vec3(0.1031, 0.1030, 0.0973));
      q += dot(q, q.yzx + 33.33);
      #ifndef GL_FRAGMENT_PRECISION_HIGH
        q = fract(q * vec3(0.1031, 0.1030, 0.0973));
      #endif
      return fract((q.x + q.y) * q.z);
    }

    float noise(vec2 p) {
      vec2 cell = floor(p);
      vec2 f = smoothstep(vec2(0.0), vec2(1.0), fract(p));
      float bottom = mix(hash(cell), hash(cell + vec2(1.0, 0.0)), f.x);
      float top = mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0)), f.x);
      return mix(bottom, top, f.y);
    }

    mat2 rot(float radians) {
      float c = cos(radians), s = sin(radians);
      return mat2(c, s, -s, c);
    }

    float fbm(vec2 p) {
      float total = 0.0;
      float amplitude = 0.5;
      for (int i = 0; i < 5; i++) {
        total += amplitude * noise(p);
        p = rot(0.5) * p * 2.0 + vec2(13.0, 9.0);
        amplitude *= 0.5;
      }
      return total / 0.96875;
    }

    // For styles that give each lamp its own layer. When lamp A or B is unlit its layer is handed
    // to the other of the two, or to C when that is lit too, so the picture keeps its layers and
    // loses a colour instead. An unlit C is dropped, as it is the optional accent.
    vec3 redistribute(vec3 w) {
      vec3 kept = w * lampOn;
      float a = w.x * (1.0 - lampOn.x);
      float b = w.y * (1.0 - lampOn.y);
      kept.y += a * lampOn.y;
      kept.z += a * (1.0 - lampOn.y) * lampOn.z;
      kept.x += b * lampOn.x;
      kept.z += b * (1.0 - lampOn.x) * lampOn.z;
      return kept;
    }

    float smin(float a, float b, float k) {
      float h = max(k - abs(a - b), 0.0);
      return min(a, b) - h * h / (4.0 * max(k, 0.000001));
    }

    float aaStep(float edge, float value) {
      return smoothstep(edge - 0.5 * px, edge + 0.5 * px, value);
    }
  `;
  const fragment = `
    uniform vec2 fieldSize;
    uniform float fieldAspect;
    uniform float fieldTime;
    uniform vec3 fieldGround;
    uniform vec3 fieldDelta[5];
    uniform int fieldProbe;
    varying mediump vec2 fieldTile;

    // The centred Bayer thresholds give zero-mean offsets fixed in screen space.
    float fieldThreshold(vec2 pixel) {
      vec2 b0 = mod(pixel, 2.0);
      vec2 b1 = mod(floor(pixel * 0.5), 2.0);
      vec2 b2 = mod(floor(pixel * 0.25), 2.0);
      float i0 = 2.0 * b0.x + 3.0 * b0.y - 4.0 * b0.x * b0.y;
      float i1 = 2.0 * b1.x + 3.0 * b1.y - 4.0 * b1.x * b1.y;
      float i2 = 2.0 * b2.x + 3.0 * b2.y - 4.0 * b2.x * b2.y;
      return 1.0 - (16.0 * i0 + 4.0 * i1 + i2 + 0.5) / 64.0;
    }

    float fieldWeight(float on, float weight) {
      return on > 0.0 && weight > 0.0 ? min(weight, fieldWeightLimit) : 0.0;
    }

    // Vivid (strength above 1): more colour at the same luminance. Readability depends on WCAG relative luminance Y
    // alone, so the chroma (OKLab a, b) is scaled by up to 1 + 1.5 * amount (amount = strength - 1) and the linear colour is
    // then rescaled so Y equals the original. The largest gain whose linear channels all lie inside 0 to 1 is found by
    // bisection (a constant 14 steps, so the gain varies smoothly across the screen), so nothing is clipped and Y is the
    // original up to float rounding. If no gain above 1 fits, the input colour is returned untouched. Compiled only
    // where the fragment shader has highp; elsewhere strength above 1 behaves as 1. One helper, no lamp loops.
    #if defined(GL_FRAGMENT_PRECISION_HIGH) && !defined(FIELD_NO_VIVID)
    vec3 fieldToLinear(vec3 c) {
      return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
    }
    vec3 fieldFromLinear(vec3 c) {
      c = clamp(c, 0.0, 1.0);
      return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0001)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
    }
    // Linear sRGB for OKLab (L, a, b) scaled in chroma by k, rescaled so luminance is y0.
    vec3 fieldVividTry(vec3 lab, float k, float y0) {
      float l = lab.x + k * (0.3963377774 * lab.y + 0.2158037573 * lab.z);
      float m = lab.x + k * (-0.1055613458 * lab.y - 0.0638541728 * lab.z);
      float s = lab.x + k * (-0.0894841775 * lab.y - 1.2914855480 * lab.z);
      l = l * l * l; m = m * m * m; s = s * s * s;
      vec3 c = vec3(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
                    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
                    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
      float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
      return c * (y0 / max(y, 0.0001));
    }
    bool fieldInGamut(vec3 c) {
      return min(min(c.x, c.y), c.z) >= 0.0 && max(max(c.x, c.y), c.z) <= 1.0;
    }
    vec3 fieldVivid(vec3 srgb, float amount) {
      vec3 c = fieldToLinear(srgb);
      float y0 = dot(c, vec3(0.2126, 0.7152, 0.0722));
      if (y0 < 0.0005) return srgb;
      float l = pow(max(0.4122214708 * c.x + 0.5363325363 * c.y + 0.0514459929 * c.z, 0.00001), 1.0 / 3.0);
      float m = pow(max(0.2119034982 * c.x + 0.6806995451 * c.y + 0.1073969566 * c.z, 0.00001), 1.0 / 3.0);
      float s = pow(max(0.0883024619 * c.x + 0.2817188376 * c.y + 0.6299787005 * c.z, 0.00001), 1.0 / 3.0);
      vec3 lab = vec3(0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
                      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
                      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s);
      float gain = 1.0 + 1.5 * amount;
      float lo = 1.0;
      float hi = gain;
      for (int i = 0; i < 14; i++) {
        float mid = 0.5 * (lo + hi);
        if (fieldInGamut(fieldVividTry(lab, mid, y0))) lo = mid; else hi = mid;
      }
      if (fieldInGamut(fieldVividTry(lab, gain, y0))) lo = gain;
      if (lo <= 1.0) return srgb;
      return fieldFromLinear(fieldVividTry(lab, lo, y0));
    }
    // The lightness window as a guarantee, per pixel and closed form (no loop). Dark mode: a pixel whose WCAG luminance
    // Y is above the limit has its linear colour scaled by limit / Y, which keeps its chromaticity. Light mode: a pixel
    // below the limit is mixed toward white by (limit - Y) / (1 - Y), which lands exactly on the limit. A pixel inside
    // the window is returned untouched. OKLab mixing of opposite hues can lift CIE L* well above both stops, so
    // fitting the stops alone cannot hold the window; this does. It runs twice: on the style's colour before the mix with the
    // canvas, and on the mix itself (an sRGB mix of two different hues can be darker than both ends), with a limit that runs
    // from the canvas's own limit at strength 0 to the window limit at strength 1. So strength 0 is always the canvas exactly,
    // a canvas inside the window keeps every strength inside it, and from strength 1 up the picture is inside the window even
    // on a page whose own canvas is not; the colour step keeps luminance, so the window holds through it too.
    vec3 fieldGuardTo(vec3 srgb, float limit) {
      if (fieldGuard.y == 0.0) return srgb;
      vec3 c = fieldToLinear(srgb);
      float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
      if (fieldGuard.y > 0.0) {
        if (y <= limit) return srgb;
        c *= limit / y;
      } else {
        if (y >= limit) return srgb;
        c = mix(c, vec3(1.0), (limit - y) / max(1.0 - y, 0.0001));
      }
      return fieldFromLinear(c);
    }
    #endif

    #ifdef FIELD_PALETTE
    // OKLab (lightness, a, b) to sRGB, clamped, as the style's own colour.
    vec3 fieldLabToSrgb(vec3 lab) {
      float l = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
      float m = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
      float s = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;
      l = l * l * l; m = m * m * m; s = s * s * s;
      vec3 c = clamp(vec3(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
                          -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
                          -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s), 0.0, 1.0);
      return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0001)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
    }
    #endif

    void main() {
      vec2 uv = vec2(gl_FragCoord.x, fieldSize.y - gl_FragCoord.y) / fieldSize;
      #ifdef FIELD_PALETTE
      // A palette style returns the pixel's colour in OKLab. Strength 0 is the canvas, 0 to 1 mixes from the
      // canvas to that colour, and 1 to 2 takes the same colour step as the lamp styles.
      vec3 target = fieldLabToSrgb(field(uv, vec2(uv.x * fieldAspect, uv.y), fieldTime));
      #if defined(GL_FRAGMENT_PRECISION_HIGH) && !defined(FIELD_NO_VIVID)
      target = fieldGuardTo(target, fieldGuard.x);
      #endif
      vec3 base = clamp(fieldGround + min(strength, 1.0) * (target - fieldGround), 0.0, 1.0);
      #if defined(GL_FRAGMENT_PRECISION_HIGH) && !defined(FIELD_NO_VIVID)
      // The mix itself can leave the window even when both of its ends are inside it (an sRGB mix of two different hues can
      // be darker than both). So the mix is guarded too, with a limit that runs from the canvas's own limit at strength 0
      // (the exact canvas, even if the page's canvas is outside the window) to the window limit at strength 1.
      base = fieldGuardTo(base, mix(fieldGuard.z, fieldGuard.x, min(strength, 1.0)));
      #endif
      #else
      vec3 weights = field(uv, vec2(uv.x * fieldAspect, uv.y), fieldTime);
      // No loop and no variable index: ANGLE's Direct3D 11 translation rejects some dynamic
      // writes and reads of vector components, so each lamp is written out.
      float wa = fieldWeight(lampOn.x, weights.x);
      float wb = fieldWeight(lampOn.y, weights.y);
      float wc = fieldWeight(lampOn.z, weights.z);
      // Lamps D and E: only a style that declares lamps: 5 draws them (it must define fieldMore); for any other style they have
      // no weight, and the frame drops them from its colours too.
      #ifdef FIELD_LAMPS5
      vec2 more = fieldMore(uv, vec2(uv.x * fieldAspect, uv.y), fieldTime);
      float wd = fieldWeight(lampOnMore.x, more.x);
      float we = fieldWeight(lampOnMore.y, more.y);
      #else
      float wd = 0.0;
      float we = 0.0;
      #endif
      float total = wa + wb + wc + wd + we;
      #ifdef FIELD_STACK
      // Opt-in (style property stack: true): the lamps overlap as Today's page does, each channel taking the strongest lamp
      // (CSS darken in light mode, lighten in dark; the deltas are never above zero in light and never below it in dark),
      // not the sum. Total is not used: the strongest lamp already caps the result at its own peak.
      vec3 stackA = wa * fieldDelta[0];
      vec3 stackB = wb * fieldDelta[1];
      vec3 stackC = wc * fieldDelta[2];
      vec3 stackD = wd * fieldDelta[3];
      vec3 stackE = we * fieldDelta[4];
      vec3 delta = mix(min(min(min(min(stackA, stackB), stackC), stackD), stackE),
                       max(max(max(max(stackA, stackB), stackC), stackD), stackE), darkMode);
      vec3 base = clamp(fieldGround + min(strength, 1.0) * delta, 0.0, 1.0);
      #else
      vec3 delta = wa * fieldDelta[0] + wb * fieldDelta[1] + wc * fieldDelta[2] + wd * fieldDelta[3] + we * fieldDelta[4];
      // Strength to 1 is depth (bit-identical to before); from 1 to 2 depth stays at 1 and colour rises.
      vec3 base = clamp(fieldGround + min(strength, 1.0) * delta / max(total, 1.0), 0.0, 1.0);
      #endif
      #if defined(GL_FRAGMENT_PRECISION_HIGH) && !defined(FIELD_NO_VIVID)
      // Lamps lit from a palette hold the lightness window as a palette look does (the guard's y is 0, so this is the identity, for
      // every page without a palette and when a colour's strength is above 1). The same limit run as the palette look's post-mix guard.
      base = fieldGuardTo(base, mix(fieldGuard.z, fieldGuard.x, min(strength, 1.0)));
      #endif
      #endif
      #if defined(GL_FRAGMENT_PRECISION_HIGH) && !defined(FIELD_NO_VIVID)
      if (strength > 1.0) base = fieldVivid(base, strength - 1.0);
      #endif
      vec3 code = base * 255.0;
      if (fieldProbe == 1) {
        code = floor(code);
      } else if (fieldProbe == 2) {
        code = fract(code) * 255.0;
      } else {
        #ifdef GL_FRAGMENT_PRECISION_HIGH
          vec2 pixel = floor(vec2(gl_FragCoord.x, fieldSize.y - gl_FragCoord.y));
        #else
          vec2 pixel = floor(fieldTile);
        #endif
        code = floor(code) + step(vec3(fieldThreshold(pixel)), fract(code));
      }
      gl_FragColor = vec4(code / 255.0, 1.0);
    }
  `;

  function register(style) {
    const { name, label, technique, glsl, options = {} } = style;
    // 'lamp' (default): field() returns three lamp weights. 'palette': field() returns an OKLab colour from the
    // frame's fitted stops (see Writing a style). highp: the style needs high-precision fragments; without
    // them it is not compiled and the lamps stay.
    const kind = style.kind ?? 'lamp';
    const highp = Boolean(style.highp);
    // stack: lamp styles only. The lamps overlap per channel as Today's page does (darken in light, lighten in dark)
    // instead of adding up; see FIELD_STACK in the fragment shader. Off by default, so no other style changes.
    const stack = kind === 'lamp' && style.stack === true;
    // lamps: 5 (lamp styles only): the style also draws lamps D and E, by defining vec2 fieldMore(vec2 uv, vec2 p, float t),
    // their two weights. The default, 3, draws A to C; a lit D or E is then left out of the picture and of the sheet tint.
    const moreLamps = kind === 'lamp' && style.lamps === 5;
    // A default strength is one number for both modes, or { light, dark } with one for each. The mode the page was built in draws at its
    // number (a number only; 1 when the look gives an object for it). The other mode follows it automatically, and uses its number only when
    // the automatic strength cannot be worked out, or when the look sets `auto: false`. Its number may also be { pageColours, suppliedPalette }:
    // one for a page that uses its own colours and one for a page that supplies a palette (see resolveStrength).
    const declared = style.strength ?? 1;
    const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    const strength = plain(declared) ? { light: structuredClone(declared.light), dark: structuredClone(declared.dark) }
      : { light: declared, dark: declared };
    const validStrength = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= common.strength.max;
    const validDefault = value => validStrength(value)
      || (plain(value) && Object.keys(value).every(key => key === 'pageColours' || key === 'suppliedPalette')
        && validStrength(value.pageColours) && validStrength(value.suppliedPalette));
    // The automatic strength is on for every look (DECISIONS 093), with the frame's one rule (autoRule). A look may set `auto: false` (fixed
    // numbers only), or `auto: { eye, floor, ceiling }` to differ from the rule: eye above 0 and at most 2, floor and ceiling between 0 and 1,
    // the floor not above the ceiling. The ceiling is dark's; light, when it follows, may go to the dial's top (2).
    const declaredAuto = style.auto ?? {};
    const validAuto = declaredAuto === false || (plain(declaredAuto)
      && Object.keys(declaredAuto).every(key => key === 'eye' || key === 'floor' || key === 'ceiling')
      && (declaredAuto.eye === undefined || (validStrength(declaredAuto.eye) && declaredAuto.eye > 0))
      && (declaredAuto.floor === undefined || (validStrength(declaredAuto.floor) && declaredAuto.floor <= 1))
      && (declaredAuto.ceiling === undefined || (validStrength(declaredAuto.ceiling) && declaredAuto.ceiling <= 1))
      && (declaredAuto.floor ?? autoRule.floor) <= (declaredAuto.ceiling ?? autoRule.ceiling));
    if (!/^[a-z][a-z0-9-]*$/.test(name) || name === 'today' || styles.has(name)
        || (kind !== 'lamp' && kind !== 'palette')
        || (style.lamps !== undefined && style.lamps !== 3 && style.lamps !== 5)
        || typeof glsl !== 'string' || !validDefault(strength.light) || !validDefault(strength.dark) || !validAuto) {
      throw new Error('Invalid or duplicate Vellum Field style: ' + name);
    }
    const auto = declaredAuto === false ? false : { ...autoRule, ...(kind === 'lamp' ? { eye: autoLampEye } : {}), ...declaredAuto };
    for (const [key, spec] of Object.entries(options)) {
      if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) || key.startsWith('field')
          || key.startsWith('gl_') || key.startsWith('webgl_') || key.includes('__')
          || reservedOptions.has(key)
          || Object.hasOwn(common, key) || Object.hasOwn(defaults, key) || reservedAttributes.has(attributeOf(key))
          || ![spec.min, spec.max, spec.default].every(Number.isFinite)
          || spec.default < spec.min || spec.default > spec.max) {
        throw new Error('Invalid Vellum Field option: ' + key);
      }
    }
    // Whether the look's own shader text reads the `speed` uniform (comments removed); decided here rather than from the GL driver.
    const readsSpeed = /\bspeed\b/.test(glsl.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, ''));
    styles.set(name, { name, label, technique, kind, highp, stack, moreLamps, readsSpeed, glsl, strength, auto, options: structuredClone(options) });
    for (const pending of pendingStyles.values()) {
      if (pending.name === name) pending.retry();
    }
    if (document.readyState !== 'loading') mountDeclared();
  }

  function makeRenderer(canvas) {
    const gl = canvas.getContext('webgl', {
      alpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true,
    });
    if (!gl) throw new Error('WebGL is unavailable');
    gl.disable(gl.DITHER);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const highPrecision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT).precision > 0;
    let program, uniforms, tile, vertices = 3, geometryWidth, geometryHeight;
    let unchecked = false, validatedProbe = false, checkErrors = false, reason = null, current = null;

    function configureGeometry(width, height) {
      if (highPrecision || (geometryWidth === width && geometryHeight === height)) return;
      geometryWidth = width;
      geometryHeight = height;
      // Blocks start at a whole Bayer cycle and interpolate only small pixel coordinates.
      // A mediump fragment can distinguish their pixel centres even on a large canvas.
      const block = 128;
      const data = new Float32Array(Math.ceil(width / block) * Math.ceil(height / block) * 24);
      let offset = 0;
      for (let y = 0; y < height; y += block) {
        for (let x = 0; x < width; x += block) {
          const w = Math.min(block, width - x), h = Math.min(block, height - y);
          const left = 2 * x / width - 1, right = 2 * (x + w) / width - 1;
          const top = 1 - 2 * y / height, bottom = 1 - 2 * (y + h) / height;
          data.set([left, top, 0, 0, left, bottom, 0, h, right, top, w, 0,
            right, top, w, 0, left, bottom, 0, h, right, bottom, w, h], offset);
          offset += 24;
        }
      }
      vertices = data.length / 4;
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    }

    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
      const error = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(error || 'Shader compilation failed');
    }

    function use(style) {
      // A queued error from the outgoing program belongs to that program.
      if (program) {
        const previousError = webGLError();
        if (previousError) console.warn('Vellum Field (previous style):', previousError);
      }
      let vert, frag, next;
      try {
        // The window guard needs the same linear-light helpers as the colour step, so every palette style needs highp.
        if ((style.highp || style.kind === 'palette') && !highPrecision) throw new Error(style.label + ' needs high-precision shaders, which this device does not have');
        const options = Object.keys(style.options).map(name => 'uniform float ' + name + ';').join('\n');
        vert = compile(gl.VERTEX_SHADER, vertex);
        // Without highp the colour step above strength 1 is not compiled; the dial then acts as 1.
        frag = compile(gl.FRAGMENT_SHADER, [highPrecision ? '' : '#define FIELD_NO_VIVID',
          style.kind === 'palette' ? '#define FIELD_PALETTE' : '', style.stack ? '#define FIELD_STACK' : '', style.moreLamps ? '#define FIELD_LAMPS5' : '', prelude, options, style.glsl, fragment].join('\n'));
        next = gl.createProgram();
        gl.attachShader(next, vert);
        gl.attachShader(next, frag);
        gl.linkProgram(next);
        if (!gl.getProgramParameter(next, gl.LINK_STATUS)) {
          throw new Error(gl.getProgramInfoLog(next) || 'Shader linking failed');
        }
      } catch (error) {
        if (next) gl.deleteProgram(next);
        throw error;
      } finally {
        if (vert) gl.deleteShader(vert);
        if (frag) gl.deleteShader(frag);
      }
      if (program) {
        gl.disableVertexAttribArray(gl.getAttribLocation(program, 'corner'));
        if (tile >= 0) gl.disableVertexAttribArray(tile);
        gl.deleteProgram(program);
      }
      program = next;
      current = style;
      unchecked = true;
      validatedProbe = false;
      reason = null;
      size = null;
      gl.useProgram(program);
      const corner = gl.getAttribLocation(program, 'corner');
      gl.enableVertexAttribArray(corner);
      gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, highPrecision ? 0 : 16, 0);
      tile = gl.getAttribLocation(program, 'tile');
      // The packed corner-and-tile buffer exists only on the low-precision path. With
      // high precision the buffer holds three bare corners, so reading `tile` from it
      // (stride 16, offset 8) leaves room for one vertex and Firefox rejects the draw.
      if (tile >= 0 && highPrecision) {
        gl.disableVertexAttribArray(tile);
        gl.vertexAttrib2f(tile, 0, 0);
        tile = -1;
      } else if (tile >= 0) {
        gl.enableVertexAttribArray(tile);
        gl.vertexAttribPointer(tile, 2, gl.FLOAT, false, 16, 8);
      }
      const names = ['fieldSize', 'fieldAspect', 'fieldTime', 'fieldGround', 'fieldDelta[0]', 'fieldStop[0]', 'fieldShare[0]', 'fieldOrbit[0]', 'fieldCount', 'fieldGuard',
        'fieldProbe', 'lampPos[0]', 'lampRad[0]', 'lampOn', 'lampOnMore', 'darkMode', 'px', ...Object.keys(common),
        ...Object.keys(style.options)];
      uniforms = Object.fromEntries(names.map(name => [name, gl.getUniformLocation(program, name)]));
    }

    // Everything that changes only with the size, the tokens or an option. The caller runs this
    // from resize, theme-change and option-change handlers, never once per frame.
    let size = null;
    const optionUniforms = {};
    // The uniforms that come from a scene (the canvas, the lamps, the palette's stops and guard).
    function sendScene(scene) {
      gl.uniform3fv(uniforms.fieldGround, scene.ground);
      gl.uniform3fv(uniforms['fieldDelta[0]'], scene.delta);
      gl.uniform2fv(uniforms['lampPos[0]'], scene.positions);
      gl.uniform1fv(uniforms['lampRad[0]'], scene.radii);
      gl.uniform3fv(uniforms.lampOn, scene.on.slice(0, 3));
      gl.uniform2fv(uniforms.lampOnMore, scene.on.slice(3, 5));
      gl.uniform1f(uniforms.darkMode, scene.dark ? 1 : 0);
      if (scene.palette) {
        gl.uniform3fv(uniforms.fieldGuard, scene.palette.guard);
        gl.uniform3fv(uniforms['fieldStop[0]'], scene.palette.stops);
        gl.uniform1fv(uniforms['fieldShare[0]'], scene.palette.shares);
        gl.uniform1fv(uniforms['fieldOrbit[0]'], scene.palette.orbits);
        gl.uniform1f(uniforms.fieldCount, scene.palette.count);
      } else {
        // A lamp look: the window guard is on only for lamps lit from a palette (scene.guard); otherwise off (y 0), as before.
        gl.uniform3fv(uniforms.fieldGuard, scene.guard ?? noGuard);
      }
    }
    function configure(width, height, aspect, scene, config, probe, style) {
      if (gl.isContextLost()) return false;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) return false;
      // A program first drawn in a probe gets one read for that probe. Compile a
      // fresh program when normal output resumes so it gets its own range check.
      if (validatedProbe && !probe) {
        try {
          use(style);
        } catch (error) {
          reason = error.message;
          return false;
        }
      }
      configureGeometry(width, height);
      checkErrors = true;
      if (!size || width !== size.width || height !== size.height || aspect !== size.aspect) {
        gl.viewport(0, 0, width, height);
        gl.uniform2f(uniforms.fieldSize, width, height);
        gl.uniform1f(uniforms.fieldAspect, aspect);
        gl.uniform1f(uniforms.px, 1 / height);
      }
      if (size?.scene !== scene || size?.palette !== scene.palette) sendScene(scene);
      if (!size || size.probe !== probe) {
        gl.uniform1i(uniforms.fieldProbe, probe === 'hi' ? 1 : probe === 'lo' ? 2 : 0);
      }
      const values = { strength: config.strength, speed: config.speed, seed: config.seed, ...config.options };
      for (const [name, value] of Object.entries(values)) {
        if (!size || optionUniforms[name] !== value) {
          gl.uniform1f(uniforms[name], value);
          optionUniforms[name] = value;
        }
      }
      size = { width, height, aspect, scene, palette: scene.palette, strength: config.strength, probe };
      return true;
    }

    // Steady frames only update time and draw. Configuration arms the error check.
    function frame(time) {
      if (unchecked && size.scene.palette && size.strength > 1) {
        // The window guard turns any colour into one of the right brightness, so above strength 1 the luminance band
        // alone would let a wrong palette colour through. Check the first draw of a palette style per channel as well,
        // by drawing it once at strength 1 (the same stops, mixes and guard, without the colour step).
        const base = { ...size, strength: 1 };
        const early = markSample(base);
        gl.uniform1f(uniforms.strength, 1);
        gl.uniform1f(uniforms.fieldTime, time);
        gl.drawArrays(gl.TRIANGLES, 0, vertices);
        checkErrors = false;
        if (gl.isContextLost()) return false;
        reason = webGLError() || checkSample(early);
        gl.uniform1f(uniforms.strength, size.strength);
        if (reason) return false;
      }
      const sample = unchecked ? markSample(size) : null;
      gl.uniform1f(uniforms.fieldTime, time);
      gl.drawArrays(gl.TRIANGLES, 0, vertices);
      if (checkErrors || sample) {
        checkErrors = false;
        if (gl.isContextLost()) return false;
        reason = webGLError();
        if (!reason && sample) {
          reason = checkSample(sample);
          unchecked = false;
          validatedProbe = Boolean(size.probe);
        }
        if (reason) return false;
      }
      return true;
    }

    function webGLError() {
      const errors = [];
      for (let code = gl.getError(); code !== gl.NO_ERROR && errors.length < 8; code = gl.getError()) {
        errors.push(code);
      }
      return errors.length ? 'WebGL error ' + errors.join(', ') : null;
    }

    function markSample({ width, height, scene, strength, probe }) {
      const x = Math.floor(width / 2), y = Math.floor(height / 2);
      const depth = Math.min(strength, 1);
      // A palette style's reach is the fitted stops and their mixes, after both guards (the colour, then its mix with the canvas,
      // with the limit that runs from the canvas limit to the window limit); a lamp style's is its lamps.
      const reach = scene.palette && scene.palette.deltas.map(delta => {
        const [limit, direction, canvasLimit] = scene.palette.guard;
        const colour = guardSrgb(scene.ground.map((ground, c) => ground + delta[c]), scene.palette.guard);
        const mixed = scene.ground.map((ground, c) => ground + depth * (colour[c] - ground));
        return guardSrgb(mixed, [canvasLimit + (limit - canvasLimit) * depth, direction]);
      });
      // A lamp style lit from a palette also has the window guard (scene.guard: limit, direction, canvas limit), which the shader applies to the
      // lamps' colour with the limit running from the canvas limit to the window limit; the box of lamp colours is moved by the same guard,
      // taken at its corners, so a guarded centre pixel is not read as out of range.
      const box = scene.ground.map((ground, c) => {
        const deltas = [0, ...scene.on.map((lit, k) => scene.delta[3 * k + c])];
        return [ground + depth * Math.min(...deltas), ground + depth * Math.max(...deltas)];
      });
      const guard = !reach && scene.guard?.[1] ? [scene.guard[2] + (scene.guard[0] - scene.guard[2]) * depth, scene.guard[1]] : null;
      const guarded = guard && [0, 1, 2, 3, 4, 5, 6, 7].map(corner => guardSrgb(box.map((range, c) => range[(corner >> c) & 1]), guard));
      const bounds = scene.ground.map((ground, c) => {
        if (reach) return [Math.min(...reach.map(colour => colour[c])), Math.max(...reach.map(colour => colour[c]))];
        if (guarded) return [Math.min(...guarded.map(colour => colour[c])), Math.max(...guarded.map(colour => colour[c]))];
        return box[c];
      });
      const marker = bounds.map(([low, high]) => low > 1 - high ? 0 : 1);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(x, y, 1, 1);
      // Probe RGB can occupy the entire byte range. A zero-alpha marker is
      // impossible in any valid output, since the frame always writes opaque pixels.
      gl.clearColor(...marker, probe ? 0 : 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.SCISSOR_TEST);
      // Above strength 1 the colour leaves the per-channel lamp range on purpose but keeps its
      // luminance, so the check compares WCAG luminance with the strength-1 range instead.
      return { x, y, bounds: probe === 'lo' ? null : bounds, marker, luminance: strength > 1 && highPrecision };
    }

    function checkSample({ x, y, bounds, marker, luminance }) {
      const slack = 2.5 / 255;
      const bytes = new Uint8Array(4);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      const error = webGLError();
      if (error) return 'The canvas could not be read back: ' + error;
      if (bytes[3] !== 255) return 'The first draw did not write an opaque pixel';
      if (bounds && luminance) {
        // The luminance band alone could pass a draw that never happened (the marker itself, or black on
        // a very dark canvas), so the pixel must also have been overwritten, and exact black or white is
        // accepted only when the band reaches it.
        if (marker.every((m, c) => Math.abs(bytes[c] / 255 - m) <= slack)) return 'The first draw did not overwrite the marked pixel';
        const black = bytes[0] + bytes[1] + bytes[2] === 0, white = bytes[0] + bytes[1] + bytes[2] === 765;
        if ((black && !bounds.every(([l]) => l * 255 < 1)) || (white && !bounds.every(([, h]) => h * 255 > 254))) {
          return 'The first draw produced an exact ' + (black ? 'black' : 'white') + ' pixel';
        }
        const linear = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        const lum = channels => channels.reduce((sum, v, c) => sum + [0.2126, 0.7152, 0.0722][c] * linear(clamp(v, 0, 1)), 0);
        const seen = lum(Array.from(bytes.slice(0, 3), v => v / 255));
        const low = lum(bounds.map(([l]) => l - slack)), high = lum(bounds.map(([, h]) => h + slack));
        if (seen < low - 0.002 || seen > high + 0.002) {
          return 'The first draw produced a pixel outside the lamp luminance range (' + Array.from(bytes.slice(0, 3)) + ')';
        }
      } else if (bounds?.some(([low, high], c) => bytes[c] / 255 < low - slack || bytes[c] / 255 > high + slack)) {
        return 'The first draw produced pixels outside the lamp range (' + Array.from(bytes.slice(0, 3)) + ')';
      }
      return null;
    }

    // A small hidden picture of the style, for the automatic dark strength (DECISIONS 090): one scene with its settings, at the given times,
    // drawn into a 32 by 20 framebuffer on this same context and program, and read back as RGBA bytes (the times one after the other).
    // It leaves the visible canvas alone, and puts the viewport back and forgets what it sent (size = null), so the next configure sends
    // everything again. It does not touch `unchecked` or the first-draw check. Returns null when it cannot be measured (the framebuffer is
    // incomplete, a GL error, a lost context, or a pixel with no alpha).
    // Without high precision the vertices come from the packed corner-and-tile buffer, which is laid out for the size drawn last: measure()
    // lays it out for its own 32 by 20 picture and puts the visible canvas's back afterwards (DECISIONS 093; before, Drift on such a device
    // read past the buffer and the measuring failed every time).
    let target = null;
    function measure(scene, values, times) {
      if (!program || gl.isContextLost()) return null;
      const { width, height } = measurePixels;
      const each = 4 * width * height;
      const bytes = new Uint8Array(each * times.length);
      const laidOut = [geometryWidth, geometryHeight];
      let ok = false;
      try {
        configureGeometry(width, height);
        if (!target) {
          const texture = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          const framebuffer = gl.createFramebuffer();
          gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
          gl.bindTexture(gl.TEXTURE_2D, null);
          target = { texture, framebuffer };
        } else {
          gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
        }
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
          gl.viewport(0, 0, width, height);
          gl.uniform2f(uniforms.fieldSize, width, height);
          gl.uniform1f(uniforms.fieldAspect, measureAspect);
          gl.uniform1f(uniforms.px, 1 / height);
          sendScene(scene);
          gl.uniform1i(uniforms.fieldProbe, 0);
          for (const [name, value] of Object.entries(values)) if (uniforms[name] !== undefined) gl.uniform1f(uniforms[name], value);
          times.forEach((time, k) => {
            gl.uniform1f(uniforms.fieldTime, time);
            gl.drawArrays(gl.TRIANGLES, 0, vertices);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes.subarray(k * each, (k + 1) * each));
          });
          ok = !gl.isContextLost() && !webGLError();
        }
      } catch {
        ok = false;
      } finally {
        try {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, canvas.width, canvas.height);
          if (laidOut[0] !== undefined) configureGeometry(laidOut[0], laidOut[1]);
        } catch {}
        size = null;
      }
      for (let i = 3; ok && i < bytes.length; i += 4) if (bytes[i] === 0) ok = false;
      return ok ? bytes : null;
    }

    return {
      use, configure, frame, measure,
      // Whether strength above 1 draws more colour here (the colour step is compiled only with high-precision fragments).
      vivid: highPrecision,
      get failure() { return reason; },
      get style() { return current; },
      destroy() {
        if (program) gl.deleteProgram(program);
        if (target) { gl.deleteFramebuffer(target.framebuffer); gl.deleteTexture(target.texture); }
        gl.deleteBuffer(buffer);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      },
    };
  }

  function cssColor(pin, value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    pin.style.backgroundColor = '';
    pin.style.backgroundColor = 'color(from ' + value + ' srgb r g b / alpha)';
    const result = pin.ownerDocument.defaultView.getComputedStyle(pin).backgroundColor;
    if (!result.startsWith('color(srgb ')) return null;
    const [channels, alpha = '1'] = result.slice(11, -1).split('/');
    const rgb = channels.trim().split(/\s+/).map(Number);
    const opacity = Number(alpha);
    if (rgb.length !== 3 || !rgb.every(Number.isFinite) || !Number.isFinite(opacity)) return null;
    return { rgb: rgb.map(channel => clamp(channel, 0, 1)), opacity: clamp(opacity, 0, 1) };
  }

  // The tokens of the table's mode. With a probe (an element already inside the table, whose data-theme says the mode: see probeElement) they
  // are the tokens of THAT mode, read from the probe's own computed style, and the table's mode is not consulted; the caller removes the probe.
  // `frame` is the lamps placed in the fixed measuring frame (measureFrame, 1440 x 900; DECISIONS 093), in the same units as positions and
  // radii: each pin is resolved inside a hidden box of that size (so a percentage pin is exact and a px pin is read as px of the frame), the
  // size is the lamp's share of the viewport width (vw times --lamp-scale) times the frame's width, and every number is rounded to four places,
  // so neither the window's size, nor a scrollbar, nor sub-pixel rounding changes it.
  function readTokens(table, probe = null) {
    const doc = table.ownerDocument;
    const win = doc.defaultView;
    const pin = probe ?? doc.createElement('i');
    if (!probe) {
      pin.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;margin:0;padding:0;border:0;height:0';
      table.append(pin);
    }
    const box = doc.createElement('i');
    box.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;margin:0;padding:0;border:0;width:'
      + measureFrame.width + 'px;height:' + measureFrame.height + 'px';
    const framePin = doc.createElement('i');
    framePin.style.cssText = 'position:absolute;margin:0;padding:0;border:0;width:0;height:0';
    box.append(framePin);
    pin.append(box);
    try {
      const css = win.getComputedStyle(probe ?? table);
      const dark = probe ? probe.dataset.theme === 'dark' : css.backgroundBlendMode.split(',')[0].trim() === 'lighten';
      const ground = cssColor(pin, 'var(--color-bg-canvas)');
      // The mode's grey text (--color-text-muted), read beside the canvas, for the grey-text note (DECISIONS 108).
      const muted = cssColor(pin, 'var(--color-text-muted)');
      const width = table.clientWidth;
      const height = table.clientHeight;
      if (!ground || !width || !height) return null;
      // Match the shipped darken/lighten blend one RGB channel at a time.
      const blendDelta = dark ? Math.max : Math.min;
      const positions = [];
      const radii = [];
      const delta = [];
      // Each lamp's own strength, --lamp-<letter>-strength, per mode, 0 to 2 (DECISIONS 104, 107). It scales what is drawn only:
      // baseDelta (the lamps without it) is what the automatic strength measures, so changing one colour moves that colour and nothing else.
      const baseDelta = [];
      const gain = [];
      const on = [];
      const frame = { positions: [], radii: [] };
      const scaleText = css.getPropertyValue('--lamp-scale').trim();
      const scale = scaleText === '' ? 1 : Number(scaleText);
      const fixed = value => Math.round(value * 1e4) / 1e4;
      for (const [letter, vw, side, lightProfile, darkProfile] of lamps) {
        const base = '--lamp-' + letter;
        const opacity = number(parseFloat(css.getPropertyValue(base + '-opacity')), 0, 1, 0);
        const color = opacity && cssColor(pin, 'var(' + base + '-color)');
        const [reach, peak] = dark ? darkProfile : lightProfile;
        pin.style.width = 'calc(' + vw + 'vw * var(--lamp-scale, 1))';
        pin.style.left = side === 'left' ? 'var(' + base + '-left, 0px)' : 'auto';
        pin.style.right = side === 'right' ? 'var(' + base + '-right, 0px)' : 'auto';
        pin.style.top = 'var(' + base + '-top, 0px)';
        const resolved = win.getComputedStyle(pin);
        const radius = parseFloat(resolved.width);
        const edge = parseFloat(resolved[side]) + radius;
        positions.push((side === 'right' ? width - edge : edge) / height,
          (parseFloat(resolved.top) + radius) / height);
        radii.push(radius * reach / height);
        // The same lamp in the measuring frame. A --lamp-scale that is not a plain number is read from the size it gives in this window.
        framePin.style.left = pin.style.left;
        framePin.style.right = pin.style.right;
        framePin.style.top = pin.style.top;
        const placed = win.getComputedStyle(framePin);
        const half = (Number.isFinite(scale) ? vw / 100 * scale : radius / win.innerWidth) * measureFrame.width;
        const x = side === 'right' ? measureFrame.width - parseFloat(placed.right) - half : parseFloat(placed.left) + half;
        frame.positions.push(fixed(x / measureFrame.height), fixed((parseFloat(placed.top) + half) / measureFrame.height));
        frame.radii.push(fixed(half * reach / measureFrame.height));
        const withColor = color && color.opacity > 0;
        on.push(withColor ? 1 : 0);
        const own = number(parseFloat(css.getPropertyValue(base + '-strength')), 0, 2, 1);
        gain.push(own);
        const lampDelta = withColor
          ? color.rgb.map((channel, i) => blendDelta(channel - ground.rgb[i], 0) * peak * opacity * color.opacity)
          : [0, 0, 0];
        baseDelta.push(...lampDelta);
        delta.push(...lampDelta.map(value => value * own));
      }
      // The mode's --lamp-strength (DECISIONS 093): what the plain lamps are drawn at, and what a lamp look falls back to when it cannot
      // measure. The engine does not multiply by it. Held to 0 to 1, as the CSS holds it; 1 when the page sets none.
      const lampStrength = number(parseFloat(css.getPropertyValue('--lamp-strength')), 0, 1, 1);
      return { ground: ground.rgb, muted, positions, radii, delta, baseDelta, gain, on, dark, frame, lampStrength };
    } finally {
      box.remove();
      if (!probe) pin.remove();
    }
  }

  // ---- A site's own background colours: reading the page (DECISIONS 118, 119; the arithmetic is above, beside the fit) ----
  const SLOTS = [1, 2, 3, 4, 5];
  const brandIn = (style, i) => style.getPropertyValue('--brand-' + i).trim().toLowerCase();
  // Which of --brand-1..5 the page itself sets (DECISIONS 117). One that differs from Vellum's is the page's. One that equals Vellum's is the page's
  // only when something other than Vellum's own rule declares it: a site whose real brand colour is #38bdf8 has that brand, not Vellum's five.
  // The colours are read at the light table, where the look is drawn: it has the root's unless something nearer sets them, such as the body.
  // Vellum's own rule is the one that declares all five with Vellum's values. The engine writes the same colour in it another way (#38bdf8ff) and
  // reads the page: if the page's value did not follow, something else sets it, wherever that is (a sheet, another origin's, an inline style).
  // Where Vellum's rule is not found (its sheet cannot be read, or someone edited it), the rules that can be read are looked at instead, and only one
  // that gives Vellum's value counts: the page shows that value, so a rule with another one does not apply. A rule with all five may be that edited
  // block, so its unchanged colours stay Vellum's. In doubt a colour is missed, never one of Vellum's let in.
  function brandRules(doc) {
    const window = doc.defaultView, root = doc.documentElement;
    const found = [root.style];
    const applies = media => !media || !media.mediaText || window.matchMedia(media.mediaText).matches;
    // Only what is known to apply is looked into: a matching @media, a true @supports, a layer. Not @container or @scope, which cannot be told cheaply.
    const holds = rule => (rule.media ? applies(rule.media) : rule instanceof window.CSSSupportsRule ? window.CSS.supports(rule.conditionText) : rule instanceof window.CSSLayerBlockRule);
    const walk = rules => {
      for (const rule of rules) {
        if (rule.styleSheet) read(rule.styleSheet);
        else if (rule.selectorText !== undefined) { try { if (root.matches(rule.selectorText)) found.push(rule.style); } catch {} }
        else if (rule.cssRules && holds(rule)) walk(rule.cssRules);
      }
    };
    const read = sheet => { try { if (!sheet.disabled && applies(sheet.media)) walk(sheet.cssRules); } catch {} }; // another origin's sheet cannot be read
    [...doc.styleSheets, ...(doc.adoptedStyleSheets || [])].forEach(read);
    return found.filter(style => SLOTS.some(i => brandIn(style, i)));
  }
  // The answer is a list, empty when the page is on Vellum's own colours. It is null when that cannot be proved, because Vellum's rule was not found:
  // then nothing of Vellum's is offered, neither its palettes nor "More...", as the page may be a site whose colour equals Vellum's.
  function brandSet(table) {
    const window = table.ownerDocument.defaultView;
    const computed = window.getComputedStyle(table);
    const all = brandRules(table.ownerDocument);
    const vellum = all.filter(style => SLOTS.every(i => brandIn(style, i) === vellumBrand[i - 1]));
    const others = all.filter(style => !SLOTS.every(i => brandIn(style, i)));
    // All five at once, so the page's styles are worked out again once and not five times.
    const was = vellum.flatMap(style => SLOTS.map(i => { const name = '--brand-' + i; return [style, name, vellumBrand[i - 1] + 'ff', style.getPropertyValue(name), style.getPropertyPriority(name)]; }));
    let follows;
    try { for (const [style, name, same, , priority] of was) style.setProperty(name, same, priority); follows = SLOTS.map(i => brandIn(computed, i) === vellumBrand[i - 1] + 'ff'); }
    finally { for (const [style, name, , value, priority] of was) style.setProperty(name, value, priority); }
    const pageDeclares = i => (vellum.length ? !follows[i - 1] : others.some(style => brandIn(style, i) === vellumBrand[i - 1]));
    const set = SLOTS.filter(i => { const v = brandIn(computed, i); return v && (v !== vellumBrand[i - 1] || pageDeclares(i)); });
    return set.length || vellum.length ? set : null;
  }
  // Writes what the page left unset: --fill-<mode>-<letter>, the colour of each lamp, and --ease-light-<letter>, the opacity of a lamp that had to be turned
  // down. styles.css reads them inside its default lamp lines only, so a page's own --lamp-... line wins without being looked for, and the plain CSS lamps
  // (the backup picture) and the engine always show the same colours. They go on the root, in both modes at once, and before the engine tries to draw, so a
  // page whose engine cannot run has them too. A page that sets no brand colour gets nothing written. The first light table of a document speaks for it.
  // The brand colours are read in the mode on screen: a brand colour is the same in both modes (agent-shared.md).
  const fills = new WeakMap(); // per document: what was written, and what it was worked out from
  const fillNames = [...'abcde'].flatMap(n => ['--fill-light-' + n, '--fill-dark-' + n]).concat([...'abcde'].map(n => '--ease-light-' + n));
  const brandsAt = table => { const css = table.ownerDocument.defaultView.getComputedStyle(table); return SLOTS.map(i => brandIn(css, i)).join(); };
  // Where the page puts its light lamps, for the search of easeLamps: { scale, at: [per window shape: { side, top }] } in px, or null at Vellum's own places.
  // Each window shape is a hidden box of that size with a pin in it, so any CSS length the page uses is worked out by the browser (vw, by this window's).
  function lampPlaces(table, css) {
    const doc = table.ownerDocument, win = doc.defaultView, say = v => css.getPropertyValue(v).trim(), near = (text, v) => /^-?[\d.]+%$/.test(text) && Math.abs(parseFloat(text) / 100 - v) < 1e-6;
    const names = Object.keys(brandFill.lamps), sideOf = n => (brandFill.lamps[n].left === null ? 'right' : 'left');
    if (Number(say('--lamp-scale') || 1) === brandFill.scale && names.every(n => near(say('--lamp-' + n + '-top'), brandFill.lamps[n].top) && near(say('--lamp-' + n + '-' + sideOf(n)), brandFill.lamps[n][sideOf(n)]))) return null;
    const holder = doc.createElement('i');
    holder.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
    const value = v => say(v) || '0px';
    const pins = brandFill.viewports.map(([W, H]) => {
      const box = doc.createElement('i');
      box.style.cssText = 'position:absolute;left:0;top:0;width:' + W + 'px;height:' + H + 'px';
      holder.append(box);
      return names.map(n => {
        const pin = doc.createElement('i');
        pin.style.cssText = 'position:absolute;height:0;' + sideOf(n) + ':' + value('--lamp-' + n + '-' + sideOf(n)) + ';top:' + value('--lamp-' + n + '-top') + ';width:calc(100vw * ' + (say('--lamp-scale') || 1) + ')';
        box.append(pin);
        return pin;
      });
    });
    table.append(holder);
    try {
      const wide = parseFloat(win.getComputedStyle(pins[0][0]).width), hundred = doc.createElement('i');
      hundred.style.cssText = 'position:absolute;width:100vw';
      holder.append(hundred);
      const scale = wide / parseFloat(win.getComputedStyle(hundred).width);
      return Object.fromEntries(names.map((n, k) => [n, { scale: Number.isFinite(scale) ? scale : brandFill.scale,
        at: pins.map(row => { const got = win.getComputedStyle(row[k]); return { side: parseFloat(got[sideOf(n)]) || 0, top: parseFloat(got.top) || 0 }; }) }]));
    } finally { holder.remove(); }
  }
  // `again`: a sheet or an element changed, so whose colours these are is asked anew even where every colour reads the same.
  function fillFromBrand(doc, again = false) {
    const table = doc.querySelector('.light-table');
    if (!table) return;
    const win = doc.defaultView, root = doc.documentElement, last = fills.get(doc), watch = watchBrand(doc, table);
    // The panel's plain-lamp pair stands in for a palette the engine draws; it is not the page's (readPageTokens leaves it out the same way).
    const pair = doc.getElementById('vellum-tune-mirror')?.sheet, pairOn = Boolean(pair && !pair.disabled);
    if (pairOn) pair.disabled = true;
    // Until something is found to have changed, nothing here touches the page: this runs at every redraw, and a page that watches its nodes or attributes and
    // redraws on each change would never come to rest.
    let probe = null;
    try {
      const onTable = win.getComputedStyle(table), dark = onTable.backgroundBlendMode.split(',')[0].trim() === 'lighten';
      const line = (n, what) => css.getPropertyValue('--lamp-' + n + '-' + what).trim();
      // Which brand colours are the page's (brandSet). A colour equal to Vellum's reads the same declared or not, so the answer is part of the state; it is
      // asked again when what can be read of the declarations changed (reading writes nothing; brandSet does, for a moment).
      const signs = [brandsAt(table), ...[doc.body, table].map(e => SLOTS.map(i => brandIn(e.style, i)).join()), ...brandRules(doc).map(style => SLOTS.map(i => brandIn(style, i)).join()),
        doc.styleSheets.length, (doc.adoptedStyleSheets || []).length].join('|');
      const declared = !again && last && last.signs === signs ? last.declared : brandSet(table) ?? [];
      const write = values => { for (const name of fillNames) { if (values[name]) root.style.setProperty(name, values[name]); else root.style.removeProperty(name); } };
      const clear = () => { if (last?.wrote) { write({}); if (!last.hadStyle && !root.style.length) root.removeAttribute('style'); } };
      // No brand colour of the page's own: nothing to fill, so its lamps are not read either.
      if (!declared.length) {
        clear();
        fills.set(doc, { state: null, signs, declared, wrote: false });
        return;
      }
      // Light's lines, whichever mode is on screen: from the table itself in light, else from a hidden element inside it that asks for light.
      const css = dark ? win.getComputedStyle(watch.lightElement()) : onTable;
      // Everything the answer depends on. Unchanged: nothing is read further, and nothing is written.
      const state = () => [brandsAt(table), 'set ' + declared, [...'abcde'].map(n => ['color', 'opacity', 'top', 'left', 'right'].map(what => line(n, what)).join(' ')), css.getPropertyValue('--lamp-scale'),
        css.getPropertyValue('--color-bg-canvas'), dark, fillNames.map(name => root.style.getPropertyValue(name))].join('|');
      if (last && last.state === state()) { last.signs = signs; return; }
      const hadStyle = root.hasAttribute('style');
      // Something changed: a hidden element to work colours out in, gone again below. Its mode is set before it goes in, as readOtherMode does: on an element
      // already in the page it would read as a change of theme.
      probe = doc.createElement('i');
      if (dark) probe.dataset.theme = 'light';
      probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;margin:0;padding:0;border:0;height:0';
      table.append(probe);
      const own = {};
      for (const i of declared) {
        const colour = cssColor(probe, brandIn(onTable, i));
        if (colour && colour.opacity > 0) own[i] = hexOf(colour.rgb);
      }
      const colours = { light: brandLamps(own, false), dark: brandLamps(own, true) };
      if (!colours.light) {
        clear();
        fills.set(doc, { state: state(), signs, declared, wrote: false });
        return;
      }
      const values = {};
      for (const mode of ['light', 'dark']) for (const n of 'abcde') values['--fill-' + mode + '-' + n] = colours[mode][n];
      // Whose is each light line? A mark goes in through the seam and is read back: a line that shows the mark is Vellum's default, any other is the page's.
      // Nothing is painted in between.
      const defaults = Object.fromEntries(brandFill.slots.light.map(([n, , opacity]) => [n, opacity]));
      const marks = {};
      for (const n of 'abcde') { marks['--fill-light-' + n] = '#010203'; marks['--ease-light-' + n] = String(defaults[n] + 0.0007); }
      write({ ...values, ...marks });
      const ours = Object.fromEntries([...'abcde'].map(n => [n, line(n, 'color') === '#010203' && Math.abs(Number(line(n, 'opacity')) - defaults[n] - 0.0007) < 1e-6]));
      write(values);
      const canvas = cssColor(probe, 'var(--color-bg-canvas)'), places = lampPlaces(table, css);
      // A lamp's own strength (--lamp-<letter>-strength) and the page's --lamp-strength are left out on purpose. A strength is what someone chose, and it goes
      // as deep as they set it (the owner, 2026-12-12, DECISIONS 108); easing against it would undo it. The engine does not draw by --lamp-strength at all.
      const lampSet = [...'abcde'].map(n => {
        const opacity = number(parseFloat(line(n, 'opacity')), 0, 1, 0), colour = opacity ? cssColor(probe, 'var(--lamp-' + n + '-color)') : null;
        return { n, ours: ours[n], rgb: colour?.rgb ?? [1, 1, 1], opacity: colour ? opacity * colour.opacity : 0, place: places?.[n] };
      });
      const eased = canvas && easeLamps(lampSet, canvas.rgb);
      if (eased) {
        for (const [n, opacity] of Object.entries(eased)) values['--ease-light-' + n] = String(opacity);
        write(values);
      }
      fills.set(doc, { state: state(), signs, declared, wrote: true, hadStyle: last?.wrote ? last.hadStyle : hadStyle });
    } finally {
      probe?.remove();
      if (pairOn) pair.disabled = false;
    }
  }
  // Follows a brand that is set, changed or taken away after the page has loaded, with or without WebGL (DECISIONS 118). Three ways to notice, one answer
  // (brandSet, which the tuning panel asks too): attributes of the root, the body and the table; style elements and linked sheets that come, go, change
  // or finish loading, wherever they are in the page; and, for what no event tells of (adoptedStyleSheets, insertRule), a hidden element whose brand colours "transition", which the
  // browser reports whenever their value changes. Many changes at once are read once. What is written lands on the root's style, which every mounted
  // field already watches, so it draws again. It stays with the document, as the values do.
  const brandWatches = new WeakMap(); // per document
  function watchBrand(doc, table) {
    let watch = brandWatches.get(doc);
    if (!watch) {
      const win = doc.defaultView;
      let due = false, whole = false;
      const later = again => {
        whole ||= again;
        if (due) return;
        due = true;
        win.setTimeout(() => {
          const asked = whole;
          due = whole = false;
          fillFromBrand(doc, asked);
          observer.takeRecords(); // what this very reading wrote on the root is not news
        }, 0);
      };
      // The panel's own sheets hold no brand colours and change with every move of a slider.
      const isSheet = node => /^(style|link)$/i.test(node?.nodeName ?? '') && !/^vellum-tune/.test(node.id);
      // The page's sheets as they were last seen. A style element that comes, goes or gets new text gives the document another sheet object, so this short
      // list answers for a change of nodes or text anywhere in the page, without looking through what was added.
      const sheetsNow = () => [...doc.styleSheets].filter(sheet => !/^vellum-tune/.test(sheet.ownerNode?.id ?? ''));
      let sheets = sheetsNow();
      const sheetsChanged = () => {
        const now = sheetsNow(), changed = now.length !== sheets.length || now.some((sheet, i) => sheet !== sheets[i]);
        sheets = now;
        return changed;
      };
      const nodes = new win.MutationObserver(() => { if (sheetsChanged()) later(true); });
      // A class can bring in a rule that declares the colour the page already shows, so whose it is is asked again. An inline style is read either way.
      const observer = new win.MutationObserver(records => {
        const news = records.filter(r => !/^vellum-tune/.test(r.target.id));
        if (news.length) later(news.some(r => r.attributeName !== 'style'));
      });
      const pin = doc.createElement('i');
      pin.setAttribute('aria-hidden', 'true');
      pin.style.cssText = 'position:absolute!important;width:0!important;height:0!important;visibility:hidden!important;pointer-events:none!important;transition:'
        + SLOTS.map(i => '--brand-' + i + ' 1ms step-start allow-discrete').join() + '!important';
      // brandSet writes Vellum's colours another way for a moment, which can start a transition too: only a colour that really differs counts.
      pin.addEventListener('transitionrun', event => {
        event.stopPropagation();
        const seen = fills.get(doc), at = pin.parentNode;
        if (/^--brand-/.test(event.propertyName) && at && seen && brandsAt(at) !== seen.signs.split('|')[0]) later(true);
      });
      doc.addEventListener('load', event => { if (isSheet(event.target)) later(true); }, true);
      nodes.observe(doc.documentElement, { childList: true, characterData: true, subtree: true });
      // Where a dark page's light lines are read: a hidden element that asks for light. It goes in once, on a dark page with a brand of its own, and stays, so a
      // redraw where nothing changed adds and removes nothing. A new one is made if the page took it away or changed its mode.
      let light = null;
      const lightElement = () => {
        if (light?.parentNode !== watch.table || light.dataset.theme !== 'light') {
          light?.remove();
          light = doc.createElement('i');
          light.dataset.theme = 'light';
          light.setAttribute('aria-hidden', 'true');
          light.style.cssText = 'display:none!important';
          watch.table.append(light);
        }
        return light;
      };
      watch = { observer, pin, lightElement, table: null };
      brandWatches.set(doc, watch);
    }
    if (watch.table === table && watch.pin.parentNode === table) return watch;
    watch.table = table;
    table.append(watch.pin);
    watch.observer.disconnect();
    watch.observer.observe(doc.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme'] });
    if (doc.head) watch.observer.observe(doc.head, { subtree: true, attributes: true, attributeFilter: ['media', 'disabled', 'href', 'rel'] });
    if (doc.body) watch.observer.observe(doc.body, { attributes: true, attributeFilter: ['style', 'class'] });
    watch.observer.observe(table, { attributes: true, attributeFilter: ['style', 'class'] });
    return watch;
  }

  // A colour's own strength (owner, 2026-12-12, DECISIONS 107): 0 to 2, moving along the sRGB line from the canvas
  // through the colour (canvas + strength * (colour - canvas)), each channel held to 0..1. Below 1 fades toward the
  // canvas; above 1 goes deeper, further from the canvas, the same rule as a lamp's own strength in Drift (DECISIONS 104).
  const stepColour = (rgb, strength, ground) => (strength === 1
    ? rgb
    : rgb.map((v, c) => clamp(ground[c] + strength * (v - ground[c]), 0, 1)));

  // One predicate for opening the lightness window guard (DECISIONS 107). A later stage (overall strength above 1)
  // adds its condition here in one place.
  function windowGuardOpen(colourGains) {
    return Boolean(colourGains && colourGains.some(g => g > 1));
  }

  // The active colour strengths for a palette look: supplied colours 1 to 5 (colours 6 to 10 stay 1), or for the
  // page's own colours the lit lamps' strengths in lamp order (matching scene.on).
  function activeColourGains(scene, supplied) {
    if (!scene?.gain) return null;
    return supplied ? scene.gain.slice(0, Math.min(5, supplied.length)) : scene.gain.filter((_, k) => scene.on[k]);
  }

  // What the fit needs from a scene: the chroma cap of its mode and its canvas's lightness (one place, for a palette look's stops and for
  // the lamps a palette lights in a lamp look).
  const fitContext = scene => fitContextFor(scene.ground, scene.dark);
  const noGuard = [0, 0, 0];

  // Lamps lit from a palette (S7): in a lamp look with a palette, lamp k (A to E) takes palette colour k, fitted
  // to the scene's mode as a palette look fits it (the whole palette is fitted, then colours 1 to `lampCount` are taken), for as many
  // colours as the look has lamps; later lamps are off. It replaces the page's own lamp colours and opacities (not their places, sizes or
  // strengths). A lamp's peak is the canvas moved toward the fitted colour by the same per-channel blend the page's lamps use (max in dark,
  // min in light), so a fitted channel on the wrong side of the canvas is clipped to the canvas. Each lamp's own strength scales it as
  // before (delta); baseDelta is without it, for the automatic strength. The window guard (scene.guard) is open when a colour's strength
  // is above 1 (windowGuardOpen); scene.guardClosed is what the measuring uses. No palette: the scene is returned as it was, untouched.
  function lampsFromPalette(scene, supplied, fit, lampCount) {
    if (!supplied) return scene;
    const { cap, canvasL } = fitContext(scene);
    const fitted = fit ? fitPalette(supplied, scene.dark, normalFit, { cap, canvasL }) : supplied;
    const lit = Math.min(fitted.length, lampCount, 5);
    const peaks = paletteLampPeaks(fitted, scene.ground, scene.dark, lit, fit);
    const clipped = peaks.map(p => p.clipped);
    for (let k = 0; k < 5; k++) {
      const on = k < lit;
      scene.on[k] = on ? 1 : 0;
      for (let c = 0; c < 3; c++) {
        const have = on ? peaks[k].delta[c] : 0;
        scene.baseDelta[3 * k + c] = have;
        scene.delta[3 * k + c] = have * scene.gain[k];
      }
    }
    const open = windowGuardOpen(scene.gain.slice(0, lit));
    scene.guardClosed = guardFor(scene.dark, fit, scene.ground);
    scene.guard = open ? noGuard : scene.guardClosed;
    scene.paletteLamps = { fitted: fitted.slice(0, lit), clipped, drawnPeaks: peaks.map(p => p.drawn), drawn: lit, given: supplied.length };
    return scene;
  }

  // The stops a palette style draws from: the supplied palette, or the page's own colours (the canvas, then the
  // rendered peak colour of each lit lamp: the canvas mixed toward the lamp's colour at its token opacity, as the
  // lamp styles compute it), each fitted to the window of the scene's mode unless fit is 0. When colourGains is given
  // (the drawn palette; omitted when measuring the automatic strength), each active colour (supplied 1 to 5, or each
  // lit lamp) is then stepped by its own strength, and the window guard opens if windowGuardOpen(colourGains) holds.
  // Each stop also has a share of the run, as custom stop positions would (weight = share * stop count): equal by
  // default; for the page colours the canvas stop gets canvasShare and the lamps split the rest. canvas 0 leaves the
  // canvas out of the page colours (the lamps alone).
  function buildPalette(scene, supplied, fit, canvas, canvasShareOption, fitMode = normalFit, colourGains = null) {
    const canvasShare = canvasShareOption ?? (scene.dark ? canvasShareDefault.dark : canvasShareDefault.light);
    let colours = supplied;
    const shares = new Float32Array(maxStops).fill(1);
    if (!colours) {
      colours = [];
      scene.on.forEach((lit, k) => {
        if (lit) colours.push(scene.ground.map((channel, c) => clamp(channel + (scene.baseDelta ?? scene.delta)[3 * k + c], 0, 1)));
      });
    }
    // Only a supplied palette is fitted. The page's own colours are the lamps' rendered peaks, already inside the window
    // by the system's own check (RC13), so they stay exactly Vellum's; the window guard still covers their mixes.
    // The soft modes cap chroma at Vellum's own most colourful lit lamp in this mode (vellumCap, one fixed number per mode: "never louder than
    // Vellum's lamps", the same on every page; DECISIONS 087, 088).
    const { cap, canvasL } = fitContext(scene);
    if (fit && supplied) colours = fitPalette(colours, scene.dark, fitMode, { cap, canvasL });
    // After the fit and chroma cap, apply each active colour's own strength (colours 1 to 5; colours 6 to 10 stay as fitted).
    if (colourGains) colours = colours.map((rgb, i) => (i < colourGains.length ? stepColour(rgb, colourGains[i], scene.ground) : rgb));
    const open = windowGuardOpen(colourGains);
    // The canvas has a slot of its own (maxStops = 11: the canvas plus up to 10 supplied colours; owner, 2026-12-10), with
    // canvasShare as its share, so the page stays mostly plain canvas with the colour in the lamps' places and a ten-colour
    // palette keeps all ten. Each stop keeps the orbit of its place (orbits[]: the canvas is orbit 0, supplied colour i is orbit i + 1).
    const orbits = new Float32Array(maxStops).map((v, i) => i);
    if (canvas) colours = [scene.ground, ...colours];
    if (!supplied) while (colours.length < 2) colours.push(scene.ground);
    if (canvas && (supplied || colours.length > 1)) {
      const n = colours.length;
      shares[0] = canvasShare * n;
      for (let i = 1; i < n; i++) shares[i] = (1 - canvasShare) / (n - 1) * n;
    }
    const labs = colours.map(labOfSrgb);
    const stops = new Float32Array(3 * maxStops);
    labs.forEach((lab, i) => stops.set(lab, 3 * i));
    return { stops, shares, orbits, count: labs.length, colours, deltas: paletteDeltas(scene.ground, labs),
      guard: open ? [0, 0, 0] : guardFor(scene.dark, fit, scene.ground),
      info: { fitMode: fit && supplied ? fitMode : null, orbits: Array.from(orbits.slice(0, labs.length)), canvasStop: Boolean(canvas), cap: fit && supplied && fitMode.endsWith('soft') && Number.isFinite(cap) ? cap : null, canvasL, dark: scene.dark } };
  }

  function optionValue(name, value) {
    if (Object.hasOwn(common, name)) return numericOption(value, common[name]);
    switch (name) {
      case 'motion': return value === 'still' ? 'still' : 'auto';
      case 'pipe': return value === 'video' || value === 'canvas' ? value : 'auto';
      case 'probe': return value === 'hi' || value === 'lo' ? value : null;
      case 'dpr': return number(value, 1, 2, 1);
      case 'fps': return number(value, 1, 60, 30);
      case 'fit': case 'canvas': return finiteNumber(value) === 0 ? 0 : 1;
      case 'tintMix': return tintMixes.includes(value) ? value : 'keep';
    }
  }

  function mount(table, supplied = {}) {
    if (mounted.has(table)) return mounted.get(table);
    const doc = table.ownerDocument;
    const win = doc.defaultView;
    const root = doc.documentElement;
    fillFromBrand(doc);
    const canvas = doc.createElement('canvas');
    canvas.className = 'vellum-field-canvas';
    canvas.hidden = true;
    canvas.setAttribute('aria-hidden', 'true');
    table.append(canvas);
    const button = doc.createElement('button');
    // The pause button is the system's own control (.btn-control: monospace, one line, the control radius); field.css only places it.
    button.className = 'btn btn-control vellum-field-pause';
    button.type = 'button';
    button.hidden = true;
    button.textContent = 'Pause background';
    doc.body.append(button);

    const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
    const scheme = win.matchMedia('(prefers-color-scheme: dark)');
    const print = win.matchMedia('print');
    const config = { style: supplied.style ?? table.dataset.field ?? null, options: {}, palette: null };
    // Settings that have a value in the page (a page value in `js`, from mount() or setOption(), or the table's data-field-*
    // attributes in `attr`) are resolved by applySettings(): the JavaScript value wins, then the attribute, then the default. A
    // per-mode setting is { light, dark }, each side possibly undefined. The other settings are plain JavaScript options.
    const js = { options: {} };
    const attr = {};
    const jsParsers = {
      speed: value => number(value, common.speed.min, common.speed.max, undefined),
      palette: value => value ?? undefined,
      // The mode the page was built in (DECISIONS 093): 'light' or 'dark'; anything else is no value, and light is the default.
      builtIn: value => value === 'light' || value === 'dark' ? value : undefined,
      ...Object.fromEntries(perModeNames.map(name => [name, value => modeValue(value, modeParsers[name])])),
    };
    for (const [name, value] of Object.entries(defaults)) {
      if (!Object.hasOwn(jsParsers, name)) config[name] = optionValue(name, supplied[name] ?? value);
    }
    config.seed = optionValue('seed', supplied.seed);
    for (const name of Object.keys(jsParsers)) {
      if (supplied[name] != null) js[name] = jsParsers[name](supplied[name]);
    }
    // An invalid palette is treated as none (the page's own colours); say so once per mount.
    let paletteWarned = false;
    const checkPalette = value => {
      if (value == null || config.palette || paletteWarned) return;
      paletteWarned = true;
      win.console.warn('Vellum Field: the palette must be 2 to 10 CSS colours; using the page colours.');
    };
    let strengthOverride;

    let renderer, style, scene, video, stream, frameTrack;
    // Without a strength from the page, the mode the page was built in (light, unless the page says data-field-built-in="dark" or mount() or
    // setOption() gives builtIn: 'dark'; never inferred from which strength is set, so nudging one mode never moves the other) draws at the number its
    // look declares for it, and the other mode follows it automatically (see autoPick), or uses its declared number when the pick cannot be
    // worked out or the look sets auto: false. A strength from the page (for both modes or for one) wins and keeps across style changes.
    const builtIn = () => js.builtIn ?? attr.builtIn ?? 'light';
    const followOf = lead => lead === 'light' ? 'dark' : 'light';
    const leadDefault = mode => typeof style.strength[mode] === 'number' ? style.strength[mode] : common.strength.default;
    // A lamp look's fixed number for a mode is the page's own --lamp-strength for that mode (what its plain lamps are drawn at), remembered
    // per mode so nothing jumps when the engine takes over without a pick or flips builtIn (DECISIONS 093); a palette look's is what it declares.
    const rememberedLamps = { light: null, dark: null };
    const fixedFollow = mode => {
      if (style.kind !== 'palette') {
        const own = scene && mode === modeKey() ? scene.lampStrength : rememberedLamps[mode];
        if (typeof own === 'number') return own;
      }
      const declared = style.strength[mode];
      return typeof declared === 'number' ? declared : config.palette ? declared.suppliedPalette : declared.pageColours;
    };
    // The automatic pick of the last resolveStrength (see autoPick): null when the look has none or it could not be worked out yet.
    let lastPick = null;
    const resolveStrength = () => {
      let declared = common.strength.default;
      if (style) {
        // The automatic strength (and the deeper-colours decision for light on a dark-built page) is worked out here, in both modes
        // (fitInfo and the panel show it in the built-in mode too), and nowhere else: never from a frame, a resize or a getter.
        lastPick = style.auto ? autoPick() : null;
        if (style.kind === 'palette' && scene?.normalPalette) {
          const useDeeper = !scene.dark && Boolean(lastPick?.deeper?.used);
          if (useDeeper) scene.softPalette ??= buildPalette(scene, config.palette, config.fit, config.canvas, config.canvasShare, 'soft', activeColourGains(scene, config.palette));
          scene.palette = useDeeper ? scene.softPalette : scene.normalPalette;
        }
        const mode = modeKey();
        if (mode === builtIn()) declared = leadDefault(mode);
        else declared = lastPick && lastPick.picked !== null ? lastPick.picked : fixedFollow(mode);
      }
      config.strength = strengthOverride ?? declared;
    };
    // The strength a mode is drawn at now: the page's or the panel's value where it sets one, the built-in mode's own number, otherwise the
    // automatic pick (the following mode) or the look's fixed number. It is the rule resolveStrength applies to the mode on screen, asked of
    // either mode, for the grey-text note (DECISIONS 108).
    function drawnStrengthFor(mode) {
      const given = pickIn(mode, 'strength');
      if (given !== undefined) return given;
      if (mode === builtIn()) return leadDefault(mode);
      return lastPick && lastPick.picked !== null ? lastPick.picked : fixedFollow(mode);
    }
    const modeKey = () => scene?.dark ? 'dark' : 'light';
    const pickIn = (mode, name) => js[name]?.[mode] ?? attr[name]?.[mode];
    const pick = name => pickIn(modeKey(), name);
    // A lamp look that does not draw D and E leaves them out of its scene, so the sheet tint and the measuring follow what is drawn.
    const dropUndrawnLamps = s => {
      if (style.kind !== 'palette' && !style.moreLamps) {
        for (let k = 3; k < 5; k++) { s.on[k] = 0; s.delta.fill(0, 3 * k, 3 * k + 3); s.baseDelta?.fill(0, 3 * k, 3 * k + 3); }
      }
    };
    // A lamp look with a palette lights its lamps from it (lampsFromPalette): as many colours as the look has lamps (five for a look that
    // declares lamps: 5, otherwise three). A longer palette draws its first colours and says so once per page and look (the lead's wording,
    // 2026-12-13; the owner has not ruled how a longer palette is pared).
    const lampCount = () => style.moreLamps ? 5 : 3;
    const lightLamps = (s, colours) => {
      if (style.kind !== 'palette' && colours) lampsFromPalette(s, colours, config.fit, lampCount());
    };
    const longNotes = new WeakMap();
    const noteLongPalette = () => {
      if (style.kind === 'palette' || !config.palette || config.palette.length <= lampCount()) return;
      const seen = longNotes.get(doc) ?? new Set();
      longNotes.set(doc, seen);
      if (seen.has(style.name)) return;
      seen.add(style.name);
      win.console.warn('Vellum: this look draws up to ' + lampCount() + ' colours; the palette has ' + config.palette.length + ', so colours '
        + (lampCount() + 1) + ' to ' + config.palette.length + ' are not drawn.');
    };
    // The tables tokens are read through, with the tuning panel's plain-lamp pair (field-tune.js, #vellum-tune-mirror) switched off while a palette is
    // supplied (DECISIONS 115). The pair is written for the plain lamps; its --lamp-strength is not the page's, and read as the page's own it moved
    // the automatic strength's cache key and fallback, so a colour's slider re-measured. The panel's per-colour strengths stay on.
    function readPageTokens(probe) {
      const pair = (js.palette ?? attr.palette) == null ? null : doc.getElementById('vellum-tune-mirror')?.sheet;
      if (!pair || pair.disabled) return readTokens(table, probe);
      pair.disabled = true;
      try { return readTokens(table, probe); } finally { pair.disabled = false; }
    }
    // The page's OTHER mode, for the automatic strength (DECISIONS 090): a hidden element that carries the other mode's data-theme is
    // put inside the table (the attribute is set before it is appended, and it is read by computed style, so nothing is painted), read as
    // refresh() reads the table, and removed again. The page's own data-theme is never written, by this or by anything else in the engine.
    // The palette is read inside the probe too, so a var(--role) colour gets that mode's own value. Null when the table cannot be read.
    function readOtherMode() {
      if (!scene) return null;
      const probe = doc.createElement('i');
      probe.dataset.theme = scene.dark ? 'light' : 'dark';
      probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;margin:0;padding:0;border:0;height:0';
      table.append(probe);
      try {
        const other = readPageTokens(probe);
        if (!other) return null;
        dropUndrawnLamps(other);
        const raw = js.palette ?? attr.palette ?? null;
        const colours = raw === null ? null : (parsePalette(raw, probe) ?? config.palette);
        lightLamps(other, colours);
        return { scene: other, colours };
      } finally {
        probe.remove();
      }
    }
    // The automatic strength of the look now on screen (DECISIONS 090, 093), or null when it cannot be worked out now (a palette look with no
    // palette yet, or the renderer is not on this look yet). Otherwise { mode, picked, reason, floor, ceiling, target, measured }: mode is the
    // mode that follows (dark on a page built in light); picked is null when the picture could not be measured or the other mode could not be
    // read (reason says why), the floor (palette) or the page's own --lamp-strength (lamps) when there is too little colour to match.
    // The pictures are measured by the look's own renderer (renderer.measure); a lamp look's lamps are placed in the fixed frame (readTokens).
    // They are kept under a key of everything they depend on, in parts (the following mode's picture at strength 1, and above 1 when it was
    // needed; the built-in mode's measure at its own strength), so a slider for the built-in mode re-measures that mode alone, and anything that
    // changes nothing (a resize, a refresh) measures nothing. The cache is cleared when the WebGL context is lost, and an answer is never kept
    // when any picture could not be measured.
    const autoCache = { follow: null, above: null, normalTop: null, lead: null, deeper: null, result: null, runs: 0, ms: null };
    let measuring = false;
    // Set once two measurings in a row have taken longer than the budget: the reason it gives, and the field measures nothing more on this page.
    let measureStopped = null;
    let slowInARow = 0;
    // The renderers that have measured once already: a new context means a new renderer, and its first measuring is not counted against the budget.
    const measuredOn = new WeakSet();
    // The strength the following mode holds when the field has stopped measuring on this page.
    // A palette look holds its floor (DECISIONS 090); a lamp look the page's --lamp-strength (093).
    const stoppedStrength = (follow, rule) => style.kind === 'palette' ? rule.floor : fixedFollow(follow);
    // Everything in a scene that changes the picture, as one string, for a cache key. `base` takes the lamps without each one's own strength
    // (what the automatic strength measures, DECISIONS 104); false takes the lamps as drawn (the grey-text note, DECISIONS 108).
    const list = values => Array.from(values).join(',');
    const sceneKey = (s, base = true) => [s.dark ? 'dark' : 'light', list(s.ground), ...(s.palette
      ? [s.palette.count, list(s.palette.stops.subarray(0, 3 * s.palette.count)), list(s.palette.shares.subarray(0, s.palette.count)),
        list(s.palette.orbits.subarray(0, s.palette.count)), list(s.palette.guard)]
      : [list(s.on), list((base ? s.baseDelta : null) ?? s.delta), list(s.frame.positions), list(s.frame.radii), s.lampStrength,
        ...(s.guardClosed ? [list(base ? s.guardClosed : s.guard)] : [])])].join('|');
    // One measuring counted against the slow-device budget (DECISIONS 090): two in a row over it stop the measuring on this page, and the
    // following mode holds a fixed strength, so a slider cannot stall the page on every change. The first measuring on a context is not
    // counted (it includes the shader compile). True when this one stopped it.
    const countMeasuring = (ms, firstOnContext) => {
      measuredOn.add(renderer);
      const budget = measureBudgetNow();
      if (!firstOnContext) slowInARow = ms > budget ? slowInARow + 1 : 0;
      if (slowInARow < 2) return false;
      measureStopped = 'two measurings in a row took over ' + budget + ' ms (the last ' + Math.round(ms) + ' ms), so the field stopped measuring on this page and holds '
        + (style.kind === 'palette' ? 'the floor' : 'the page\'s --lamp-strength');
      autoCache.result = null;
      autoCache.deeper = null;
      return true;
    };
    function autoPick() {
      if (destroyed || lost || !scene || !renderer || renderer.style !== style) return null;
      if (style.kind === 'palette' && !scene.normalPalette) return null;
      if (measuring) return autoCache.result?.answer ?? null;
      const rule = style.auto;
      const lead = builtIn(), follow = followOf(lead);
      const { eye, floor } = rule;
      const ceiling = follow === 'dark' ? rule.ceiling : common.strength.max;
      const deeperEligible = style.kind === 'palette' && Boolean(config.palette) && Boolean(config.fit) && lead === 'dark';
      const followSet = pickIn(follow, 'strength') !== undefined;
      const answer = (found, reason, deeper = null) => ({ mode: follow, picked: found?.value ?? null, reason: found ? found.reason : reason, floor, ceiling,
        target: found?.target ?? null, measured: found?.measured ?? null, deeper });
      // A strength set on the page, by setOption or by the panel for the following mode is the one drawn, so the pick is not used: nothing is
      // measured. (setOption('strength', null) and removing the attribute bring the pick back, measured then.) On a dark-built page with a
      // supplied palette, the deeper-colours decision is still made from light at 2 so moving light's dial never changes which colours are used.
      if (followSet && !deeperEligible) return answer(null, follow + ' strength is set, so the pick is not used and was not measured');
      if (measureStopped) {
        return answer(followSet ? null : { value: stoppedStrength(follow, rule), reason: measureStopped, target: null, measured: null },
          followSet ? follow + ' strength is set, so the pick is not used and was not measured' : null,
          deeperEligible ? { used: false, reason: measureStopped, share: null } : null);
      }
      measuring = true;
      try {
        const other = readOtherMode();
        if (!other) {
          return answer(null, "the page's other mode could not be read",
            deeperEligible ? { used: false, reason: "the page's other mode could not be read", share: null } : null);
        }
        // Dark from some other source (a class, a media query) reads the same canvas whichever data-theme is asked for.
        if (other.scene.ground.every((channel, c) => Math.abs(channel - scene.ground[c]) < 1e-4)) {
          const why = "the page's other mode reads the same canvas, so it cannot be told apart (dark comes from somewhere other than data-theme)";
          return answer(null, why, deeperEligible ? { used: false, reason: why, share: null } : null);
        }
        const otherMode = other.scene.dark ? 'dark' : 'light';
        if (style.kind === 'palette') {
          other.scene.palette = buildPalette(other.scene, other.colours, config.fit, config.canvas, pickIn(otherMode, 'canvasShare') ?? null);
        }
        const currentNormalScene = style.kind === 'palette' ? { ...scene, palette: scene.measuredPalette ?? scene.normalPalette } : scene;
        const scenes = { [modeKey()]: currentNormalScene, [otherMode]: other.scene };
        const leadScene = scenes[lead], followScene = scenes[follow];
        const lightRawColours = modeKey() === 'light' ? config.palette : other.colours;
        rememberedLamps[modeKey()] = scene.lampStrength;
        rememberedLamps[otherMode] = other.scene.lampStrength;
        const leadStrength = pickIn(lead, 'strength') ?? leadDefault(lead);
        // A lamp look is drawn with its lamps in the fixed frame; a palette look does not place lamps.
        // ...and without each lamp's own strength (DECISIONS 104): the base lamps, so a lamp turned up or down moves nothing else.
        const framed = s => style.kind === 'palette' ? s : { ...s, delta: s.baseDelta ?? s.delta, positions: s.frame.positions, radii: s.frame.radii, guard: s.guardClosed ?? s.guard };
        const shared = [style.name, lead, eye, floor, ceiling, config.fit, config.canvas, config.seed,
          style.readsSpeed ? config.speed : '', JSON.stringify(config.options)].join('|');
        const followKey = shared + '#' + sceneKey(followScene);
        const leadKey = shared + '#' + leadStrength + '#' + sceneKey(leadScene);
        const deeperKey = leadKey + '##' + followKey;
        const key = deeperKey + '#' + (followSet ? 'set' : 'auto');
        if (autoCache.result?.key === key) return autoCache.result.answer;
        const began = win.performance.now();
        const firstOnContext = !measuredOn.has(renderer);
        const settings = strength => ({ strength, speed: config.speed, seed: config.seed, ...config.options });
        let drew = false;
        const measureAt = (targetScene, cacheKey, strength) => {
          if (autoCache.above?.key !== cacheKey) autoCache.above = { key: cacheKey, top: null, mid: null };
          const slot = strength === ceiling ? 'top' : 'mid';
          if (autoCache.above[slot]?.strength !== strength) {
            const bytes = renderer.measure(framed(targetScene), settings(strength), measureMoments);
            drew = true;
            autoCache.above[slot] = bytes ? { strength, distance: colourDistance(bytes, targetScene.ground) } : null;
          }
          return autoCache.above[slot] ? autoCache.above[slot].distance : null;
        };
        const ensureLead = () => {
          if (autoCache.lead?.key !== leadKey) {
            const bytes = renderer.measure(framed(leadScene), settings(leadStrength), measureMoments);
            autoCache.lead = bytes && { key: leadKey, distance: colourDistance(bytes, leadScene.ground) };
            drew = true;
          }
        };
        let deeper = null;
        if (deeperEligible) {
          if (autoCache.deeper?.key === deeperKey) {
            deeper = autoCache.deeper;
          } else {
            ensureLead();
            if (!autoCache.lead) {
              deeper = { used: false, reason: 'the picture could not be measured', share: null, unmeasured: true };
            } else if (autoCache.lead.distance < tooLittleColour) {
              deeper = { used: false, reason: 'too little colour to match', share: null, unmeasured: false };
            } else if (!renderer.vivid) {
              // Without the colour step above 1, light cannot reach 2, so the 0.75 test does not mean the same thing and palettes such as teal would be changed wrongly.
              deeper = { used: false, reason: 'this device has no colour step above 1', share: null, unmeasured: false };
            } else {
              const target = autoCache.lead.distance / eye;
              let top;
              if (autoCache.normalTop?.key === followKey) {
                top = autoCache.normalTop.distance;
              } else {
                top = measureAt(followScene, followKey, ceiling);
                if (top !== null && Number.isFinite(top)) autoCache.normalTop = { key: followKey, distance: top };
              }
              if (top === null || !Number.isFinite(top)) {
                deeper = { used: false, reason: 'the picture could not be measured', share: null, unmeasured: true };
              } else {
                const share = top / target;
                deeper = share < deeperThreshold
                  ? { used: true, reason: null, share, unmeasured: false }
                  : { used: false, reason: 'light at 2 reaches ' + Math.round(share * 100) + '% of the target (at or above ' + Math.round(deeperThreshold * 100) + '%)', share, unmeasured: false };
              }
            }
            if (!deeper.unmeasured) autoCache.deeper = { key: deeperKey, used: deeper.used, reason: deeper.reason, share: deeper.share };
          }
        }
        let found = null;
        if (!followSet) {
          let activeFollowScene = followScene, activeFollowKey = followKey;
          if (deeper?.used) {
            const softPalette = buildPalette(followScene, lightRawColours, config.fit, config.canvas, pickIn('light', 'canvasShare') ?? null, 'soft');
            activeFollowScene = { ...followScene, palette: softPalette };
            activeFollowKey = shared + '#soft#' + sceneKey(activeFollowScene);
          }
          if (autoCache.follow?.key !== activeFollowKey) {
            const bytes = renderer.measure(framed(activeFollowScene), settings(1), measureMoments);
            autoCache.follow = bytes && { key: activeFollowKey, bytes };
            drew = true;
          }
          ensureLead();
          // The following mode above 1 (light following dark only, and only when light at 1 falls short): the colour step is the shader's own,
          // so it is drawn. Where the step is not compiled the picture above 1 is the one at 1, so nothing is drawn and the pick is 1.
          const above = strength => {
            if (!renderer.vivid) return colourDistance(autoCache.follow.bytes, activeFollowScene.ground);
            if (!deeper?.used && strength === ceiling && autoCache.normalTop?.key === activeFollowKey) return autoCache.normalTop.distance;
            return measureAt(activeFollowScene, activeFollowKey, strength);
          };
          found = autoCache.follow && autoCache.lead
            ? pickFollowStrength(autoCache.lead.distance, autoCache.follow.bytes, activeFollowScene.ground, { follow, eye, floor, ceiling, above,
              ...(style.kind === 'palette' ? {} : { tooLittle: tooLittleLamp[lead], faint: tooLittleLamp[follow], below: fixedFollow(follow) }) })
            : null;
        }
        if (drew) {
          autoCache.runs++;
          autoCache.ms = Math.round((win.performance.now() - began) * 10) / 10;
          // Too slow twice running (a software renderer): never again on this page, and a fixed strength from now on.
          if (countMeasuring(autoCache.ms, firstOnContext)) {
            return answer(followSet ? null : { value: stoppedStrength(follow, rule), reason: measureStopped, target: null, measured: null },
              followSet ? follow + ' strength is set, so the pick is not used and was not measured' : null,
              deeperEligible ? { used: false, reason: measureStopped, share: null } : null);
          }
        }
        const deeperOut = deeper ? { used: deeper.used, reason: deeper.reason, share: deeper.share } : null;
        const result = followSet
          ? answer(null, follow + ' strength is set, so the pick is not used and was not measured', deeperOut)
          : (found ? answer(found, null, deeperOut) : answer(null, 'the picture could not be measured', deeperOut));
        // Never keep an answer when any picture could not be measured: the next refresh tries again.
        const unmeasured = (followSet ? false : (!found || found.unmeasured)) || Boolean(deeper?.unmeasured);
        autoCache.result = unmeasured ? null : { key, answer: result };
        return result;
      } finally {
        measuring = false;
      }
    }
    // The grey-text note (the owner's ruling "B. Let it, and say so", 2026-12-12; DECISIONS 108): the engine reads its own drawn picture in each
    // mode and finds the lowest WCAG contrast of that mode's --color-text-muted against any pixel of it. Per mode it returns
    // { lowest, under, reason, ms }: lowest is the ratio (null when there is no figure), under is lowest < 4.5, reason says why there is none.
    // The picture is the one drawn at the strength in use in that mode: each colour's or lamp's own strength included, and for a palette look the
    // palette the picture draws (stepped, guard open), not the unstepped one the automatic strength measures. Nothing is written or capped.
    // It runs only when it is called (the panel calls it on every settle and on a mode change): a page without the panel never pays for it.
    const greyCache = { result: null, cache: {} };
    const greyMomentsNow = () => {
      const set = window.VellumField && window.VellumField.greyMoments;
      return Array.isArray(set) && set.length && set.every(moment => typeof moment === 'number') ? set : measureMoments;
    };
    function greyCheck() {
      if (destroyed || lost || !scene || !renderer || renderer.style !== style) return null;
      if (measuring) return greyCache.result;
      const moments = greyMomentsNow();
      const currentMode = modeKey();
      const other = readOtherMode();
      const otherMode = other ? (other.scene.dark ? 'dark' : 'light') : null;
      // The other mode as it would be drawn: a palette look gets its palette with the colours' own strengths (and, on a dark-built page whose
      // light uses them, the deeper soft fit); a lamp look's scene already carries each lamp's own strength.
      let otherDrawn = other ? other.scene : null;
      if (otherDrawn && style.kind === 'palette') {
        const gains = activeColourGains(otherDrawn, other.colours);
        const share = pickIn(otherMode, 'canvasShare') ?? null;
        const normal = buildPalette(otherDrawn, other.colours, config.fit, config.canvas, share, normalFit, gains);
        const soft = otherMode === 'light' && builtIn() === 'dark' && lastPick?.deeper?.used
          ? buildPalette(otherDrawn, other.colours, config.fit, config.canvas, share, 'soft', gains) : null;
        otherDrawn = { ...otherDrawn, palette: soft ?? normal };
      }
      // A lamp look is measured with its lamps where the measuring frame puts them, as the automatic strength does.
      const drawable = s => style.kind === 'palette' ? s : { ...s, positions: s.frame.positions, radii: s.frame.radii };
      const result = { light: null, dark: null };
      const beganAll = win.performance.now();
      const firstOnContext = !measuredOn.has(renderer);
      let drew = false;
      for (const mode of ['light', 'dark']) {
        const source = mode === currentMode ? scene : otherDrawn;
        if (!source) {
          result[mode] = { lowest: null, under: false, reason: "the page's " + mode + ' mode could not be read', ms: null };
          continue;
        }
        if (measureStopped) {
          result[mode] = { lowest: null, under: false, reason: measureStopped, ms: null };
          continue;
        }
        const s = drawable(source);
        const strength = drawnStrengthFor(mode);
        const key = [style.name, mode, strength, moments.join(','), sceneKey(s, false), config.seed, style.readsSpeed ? config.speed : '', JSON.stringify(config.options)].join('|');
        if (greyCache.cache[mode]?.key === key) {
          result[mode] = greyCache.cache[mode].value;
          continue;
        }
        const began = win.performance.now();
        const bytes = renderer.measure(s, { strength, speed: config.speed, seed: config.seed, ...config.options }, moments);
        const ms = Math.round((win.performance.now() - began) * 10) / 10;
        drew = true;
        const lowest = bytes && s.muted ? leastGreyContrast(bytes, s.muted) : null;
        const value = { lowest, under: lowest !== null && lowest < greyLimit, ms,
          reason: lowest === null ? (s.muted ? 'the picture could not be measured' : 'the page has no --color-text-muted in that mode') : null };
        result[mode] = value;
        if (lowest !== null) greyCache.cache[mode] = { key, value };
      }
      greyCache.result = result;
      if (drew) {
        countMeasuring(win.performance.now() - beganAll, firstOnContext);
        // renderer.measure() leaves its 32 x 20 size, the measuring frame's aspect and the last-measured mode's uniforms on the context
        // (measure() clears its own `size`, not these). `configured` would still be true, so tick() and renderAt() would draw the visible
        // canvas with the measuring state until something refreshed. Mark the renderer unconfigured, so the next frame sends the page's
        // own scene and size again, and redraw a page that is on screen now rather than leave the last good frame standing.
        configured = false;
        if (active) draw(true);
      }
      return result;
    }
    // What controller.fitInfo says about deeper colours in light on dark-built pages (palette looks only; owner, 2026-12-10).
    function deeperInfo() {
      if (!style || style.kind !== 'palette' || !scene?.palette) return {};
      const make = (used, reason, share = null) => ({ deeper: { used, reason, share, threshold: deeperThreshold } });
      if (builtIn() !== 'dark') return make(false, 'page is built in light');
      if (!config.palette) return make(false, 'no supplied palette');
      if (!config.fit) return make(false, 'fitting is off');
      if (!style.auto) return make(false, 'the look does not pick its strength');
      const d = lastPick?.deeper;
      if (!d) return make(false, 'not worked out yet');
      if (scene.dark) return make(false, 'applies to light mode only', d.share ?? null);
      return make(Boolean(d.used), d.used ? null : (d.reason ?? 'not worked out yet'), d.share ?? null);
    }
    // What controller.fitInfo says about the automatic strength (DECISIONS 093; 090 called it darkStrength): the strength the following mode
    // is drawn at (or would be, while the page shows the built-in mode) and where it came from. Always the same keys (null where they do not
    // apply): mode (the following mode: dark, unless the page was built in dark), value, auto (true when the automatic pick decides, false when
    // a page or slider value, or the fixed numbers, do), picked, floor, ceiling, target (what the following mode's measure is matched to: eye x
    // light's measure, or dark's divided by eye), measured (the following mode's measure at strength 1), reason, ms (the last measuring: its
    // draws and read-backs only, not the probe read or the key) and runs (how many times it has drawn). It reads what resolveStrength worked
    // out; it measures nothing.
    function autoStrengthInfo() {
      if (!style) return {};
      const rule = style.auto;
      const follow = followOf(builtIn());
      const given = pickIn(follow, 'strength');
      const picked = lastPick && lastPick.picked !== null ? lastPick.picked : null;
      return { autoStrength: {
        mode: follow,
        value: given ?? picked ?? fixedFollow(follow),
        auto: picked !== null && given === undefined,
        picked,
        floor: rule ? rule.floor : null,
        ceiling: rule ? (follow === 'dark' ? rule.ceiling : common.strength.max) : null,
        target: lastPick?.target ?? null,
        measured: lastPick?.measured ?? null,
        reason: rule ? (lastPick ? lastPick.reason : 'not worked out yet') : 'the look does not pick its strength',
        ms: autoCache.ms,
        runs: autoCache.runs,
      } };
    }
    // The table's data-field-* attributes, read on mount and again whenever one changes.
    function readAttributes() {
      const read = name => table.getAttribute(attributeOf(name)) ?? undefined;
      for (const name of perModeNames) {
        // Each form is parsed on its own: a mode's form that is not a valid value falls back to the plain form, then to the default.
        // For sheetTint, an attribute written with no value ("") means 0.10 (owner, 2026-12-10).
        const parse = attrModeParsers[name];
        const both = parse(read(name));
        attr[name] = { light: parse(read(name + '-light')) ?? both, dark: parse(read(name + '-dark')) ?? both };
      }
      for (const name of ['speed', 'builtIn']) attr[name] = jsParsers[name](read(name));
      attr.palette = read('palette');
    }
    // Everything that does not need the table's tokens: the effective speed, canvas share, sheet tint, strength and the
    // style's own options, for the page's current mode.
    function applySettings() {
      config.speed = js.speed ?? attr.speed ?? common.speed.default;
      config.canvasShare = pick('canvasShare') ?? null;
      config.sheetTint = pick('sheetTint') ?? defaults.sheetTint;
      strengthOverride = pick('strength');
      // The style's own options come first: the automatic strength is measured with them.
      if (style) {
        for (const [key, spec] of Object.entries(style.options)) {
          config.options[key] = numericOption(js.options[key] ?? table.getAttribute(attributeOf(key)) ?? undefined, spec);
        }
      }
      resolveStrength();
    }
    function resolvePalette() {
      const raw = js.palette ?? attr.palette ?? null;
      config.palette = raw === null ? null : parsePalette(raw, table);
      checkPalette(raw);
    }
    readAttributes();
    let time = 0, stillTime = 0, raf = 0, lastTick = null, nextDraw = null;
    let paused = false, active = false, lost = false, destroyed = false, pipeFailed = false;
    let restoreAllowed = false, configured = false, refreshMs = null;
    // The "Pause background" button is off unless the page asks for it (DECISIONS 099: the owner never approved it on every page):
    // mount(table, { pauseButton: true }) or data-field-pause-button on the table. Reduced motion stills the background either way.
    const offersPause = () => supplied.pauseButton === true || table.hasAttribute('data-field-pause-button');
    // A pause kept from earlier in the session only counts where the page offers the button, so a person can always undo it.
    try { paused = offersPause() && win.sessionStorage.getItem(pauseKey) === '1'; } catch {}
    // So does one made with the button on this page: take the button away and the background moves again; offer it again and the pause is back.
    // A page's own controller.pause() holds with or without the button, because the page has its own control to undo it.
    let pausedByPage = false;
    const pauseHeld = () => paused && (pausedByPage || offersPause());
    const still = () => config.motion === 'still' || table.dataset.fieldMotion === 'still' || reduced.matches;
    const moving = () => !still() && config.speed > 0 && !config.probe;
    const running = () => active && moving() && !pauseHeld() && !doc.hidden && !print.matches;
    const stop = () => {
      win.cancelAnimationFrame(raf);
      raf = 0;
      lastTick = null;
      nextDraw = null;
      refreshMs = null;
    };

    function stopPipe() {
      stream?.getTracks().forEach(track => track.stop());
      if (video) {
        video.pause();
        video.srcObject = null;
        video.remove();
      }
      video = stream = frameTrack = null;
      canvas.classList.remove('vellum-field-source');
    }

    function syncPipe() {
      const wanted = active && moving() && !pipeFailed && canvas.captureStream
        && (config.pipe === 'video' || (config.pipe === 'auto' && win.navigator.userAgent.includes('Firefox/')));
      if (!wanted) {
        if (video) stopPipe();
        return;
      }
      if (video) return;
      try {
        stream = canvas.captureStream(0);
        frameTrack = stream.getVideoTracks()[0];
        if (!frameTrack?.requestFrame) {
          stream.getTracks().forEach(track => track.stop());
          stream = canvas.captureStream(config.fps);
          frameTrack = null;
        }
        const media = doc.createElement('video');
        video = media;
        media.className = 'vellum-field-video';
        media.hidden = true;
        media.setAttribute('aria-hidden', 'true');
        media.muted = media.playsInline = true;
        media.addEventListener('loadeddata', () => {
          if (video !== media) return;
          media.hidden = false;
          canvas.classList.add('vellum-field-source');
        }, { once: true });
        const fail = () => {
          if (video !== media) return;
          pipeFailed = true;
          stopPipe();
        };
        media.addEventListener('error', fail, { once: true });
        media.srcObject = stream;
        table.append(media);
        media.play().catch(fail);
      } catch {
        pipeFailed = true;
        stopPipe();
      }
    }

    // ---- Sheet tint ----
    // The three sheet tokens are set inline on <body> (the root's attributes are watched, so the frame does not trigger itself) and
    // only while the field is drawing. They are owned once per document (sheetRecord above): the page's own values are saved before the
    // first tint, every write starts from them (so a recompute, a second field or a theme flip never tints a tint), the most recently
    // active field writes, and when the last field leaves the page's own values return exactly. A field whose table has left the
    // document (removed without destroy()) never writes and never removes another field's tokens.
    const body = doc.body;
    const holder = { table, apply: () => applySheets() };
    let tinted = null, held = false, tintless = false;
    function releaseSheets() {
      tinted = null;
      tintless = false;
      if (!held) return;
      held = false;
      const rec = sheetRecord(doc);
      rec.holders = rec.holders.filter(h => h !== holder && h.table.isConnected);
      if (!rec.holders.length) {
        sheetsAdopt(rec, body);
        sheetsPutBack(rec, body);
        rec.saved = null;
        rec.writer = null;
        rec.written.clear();
      } else if (rec.writer === holder || !rec.holders.includes(rec.writer)) {
        rec.writer = null;
        rec.holders.at(-1).apply();
      }
    }
    function applySheets() {
      const rec = sheetRecord(doc);
      const tint = scene && tintColour(scene);
      if (!tint) { releaseSheets(); tintless = true; return; }
      tintless = false;
      rec.holders = rec.holders.filter(h => h !== holder && h.table.isConnected);
      rec.holders.push(holder);
      held = true;
      if (!rec.saved) {
        rec.saved = { values: new Map(sheetTokens.map(name => [name, [body.style.getPropertyValue(name), body.style.getPropertyPriority(name)]])),
          hadStyle: body.hasAttribute('style') };
      }
      sheetsAdopt(rec, body);
      sheetsPutBack(rec, body);
      rec.written.clear();
      const pin = doc.createElement('i');
      pin.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;margin:0;padding:0;border:0;height:0';
      table.append(pin);
      try {
        const set = {}, level = config.sheetTint;
        for (const name of sheetTokens) {
          const base = cssColor(pin, 'var(' + name + ')');
          if (!base) continue;
          const alpha = writtenAlpha(win.getComputedStyle(body).getPropertyValue(name)) ?? base.opacity;
          const rgb = tintSheet(base.rgb, tint, level, config.tintMix, scene.dark).map(channel => Math.round(clamp(channel, 0, 1) * 255));
          set[name] = 'rgba(' + rgb.join(', ') + ', ' + Number(alpha.toFixed(4)) + ')';
        }
        for (const [name, value] of Object.entries(set)) {
          body.style.setProperty(name, value);
          rec.written.set(name, body.style.getPropertyValue(name));
        }
        rec.writer = holder;
        tinted = { colour: hexOf(tint), level, mix: config.tintMix, tokens: set };
      } finally {
        pin.remove();
      }
    }
    // recompute: the tokens, the palette or the mode may have changed. Otherwise only turn the tint on or off.
    function syncSheets(recompute) {
      const want = active && !destroyed && !lost && !print.matches && config.sheetTint > 0 && scene && table.isConnected;
      if (!want) { releaseSheets(); return; }
      if (recompute || (!tinted && !tintless)) { applySheets(); return; }
      // The field that wrote last may have left the document without destroy(): then the newest connected field takes the page back.
      const rec = sheetRecord(doc);
      if (held && rec.writer && rec.writer !== holder && !rec.writer.table.isConnected) {
        rec.writer = null;
        rec.holders = rec.holders.filter(h => h.table.isConnected);
        rec.holders.at(-1)?.apply();
      }
    }

    function fallback() {
      active = false;
      stop();
      stopPipe();
      table.removeAttribute('data-vellum-field-active');
      canvas.hidden = button.hidden = true;
      syncSheets(false);
    }

    // draw(true) sets the size, tokens and options as well; draw(false) is the per-frame path.
    function draw(configure = true) {
      if (destroyed || lost || !scene || !renderer || !style) return;
      const reconfigure = configure || !configured;
      if (reconfigure) {
        const dpr = Math.min(win.devicePixelRatio || 1, config.dpr);
        const width = Math.round(table.clientWidth * dpr);
        const height = Math.round(table.clientHeight * dpr);
        configured = Boolean(width && height && renderer.configure(width, height,
          table.clientWidth / table.clientHeight, scene, config, config.probe, style));
      }
      if (!configured || !renderer.frame(still() ? stillTime : time)) {
        configured = false;
        fallback();
        if (renderer.failure) {
          // A rejected draw is treated like a compile failure: lamps only, until another style is chosen.
          win.console.warn('Vellum Field:', renderer.failure);
          style = null;
          config.options = {};
        }
        return;
      }
      if (!active) {
        active = true;
        canvas.hidden = false;
        table.setAttribute('data-vellum-field-active', '');
      }
      syncSheets(reconfigure);
      frameTrack?.requestFrame();
    }

    function tick(now) {
      raf = 0;
      if (!running()) return;
      if (lastTick !== null) {
        const elapsed = now - lastTick;
        time += elapsed * config.speed / 1000;
        const period = clamp(elapsed, 2, 50);
        refreshMs = refreshMs === null ? period : refreshMs + (period - refreshMs) * 0.1;
      }
      lastTick = now;
      nextDraw ??= now;
      // Draw on the display frame nearest the due time. A fixed tolerance of half a millisecond
      // skipped a whole frame whenever a callback arrived a hair early and dropped 30 to about 20.
      if (now + (refreshMs ?? 0) / 2 >= nextDraw) {
        const interval = 1000 / config.fps;
        nextDraw += interval * Math.max(1, Math.floor((now - nextDraw) / interval) + 1);
        draw(false);
      }
      if (running()) raf = win.requestAnimationFrame(tick);
    }

    function sync() {
      syncSheets(false);
      button.hidden = !offersPause() || !active || !moving();
      button.setAttribute('aria-pressed', String(pauseHeld()));
      syncPipe();
      if (!running()) stop();
      else if (!raf) raf = win.requestAnimationFrame(tick);
    }

    function refresh() {
      if (!destroyed) fillFromBrand(doc);
      if (!style || !renderer || lost || destroyed) return;
      readAttributes();
      scene = readPageTokens();
      if (!scene) {
        configured = false;
        fallback();
        return;
      }
      rememberedLamps[modeKey()] = scene.lampStrength;
      dropUndrawnLamps(scene);
      resolvePalette();
      lightLamps(scene, config.palette);
      noteLongPalette();
      applySettings();
      if (style.kind === 'palette') {
        const gains = activeColourGains(scene, config.palette);
        const moved = Boolean(gains && gains.some(g => g !== 1));
        scene.normalPalette = buildPalette(scene, config.palette, config.fit, config.canvas, config.canvasShare, normalFit, gains);
        scene.measuredPalette = moved ? buildPalette(scene, config.palette, config.fit, config.canvas, config.canvasShare) : scene.normalPalette;
        scene.palette = scene.normalPalette;
        // The automatic strength (and deeper-colours choice) needs the palette, so the strength is settled again now that it exists.
        resolveStrength();
      }
      redraw();
    }

    function redraw() {
      // Start the pipe only after an opaque WebGL frame exists. Draw once more so
      // a manually stepped capture track also gets a frame when already paused.
      draw();
      sync();
      if (video && video.hidden) draw(false);
    }

    function choose(name, values = {}) {
      pendingStyles.delete(table);
      config.style = name;
      config.options = {};
      js.options = { ...values };
      style = styles.get(name);
      if (!style) {
        if (name && name !== 'today') {
          pendingStyles.set(table, { name, retry: () => choose(name, values) });
        }
        fallback();
        return;
      }
      applySettings();
      if (lost) return;
      configured = false;
      try {
        renderer ??= makeRenderer(canvas);
        renderer.use(style);
      } catch (error) {
        style = null;
        config.options = {};
        fallback();
        win.console.warn('Vellum Field:', error.message);
        return;
      }
      refresh();
    }

    function setPaused(value, byPage) {
      paused = value;
      pausedByPage = value && byPage;
      try { win.sessionStorage.setItem(pauseKey, value ? '1' : '0'); } catch {}
      sync();
    }

    const toggle = () => setPaused(!pauseHeld(), false);
    const changeMotion = () => {
      stillTime = 0;
      refresh();
    };
    // A lost context is restored at most maxRestores times a visit. After that the lamps stay,
    // so a page cannot be stuck in a loop of losing and rebuilding its context.
    const contextLost = event => {
      if (destroyed) return;
      if (lost) {
        if (restoreAllowed) event.preventDefault();
        return;
      }
      const restores = restoreBudgets.get(doc) ?? 0;
      restoreAllowed = restores < maxRestores;
      if (restoreAllowed) {
        restoreBudgets.set(doc, restores + 1);
        event.preventDefault();
      }
      lost = true;
      renderer = null;
      autoCache.follow = autoCache.above = autoCache.normalTop = autoCache.lead = autoCache.deeper = autoCache.result = null;
      greyCache.result = null;
      greyCache.cache = {};
      fallback();
    };
    const contextRestored = () => {
      if (destroyed || !restoreAllowed) return;
      restoreAllowed = false;
      lost = false;
      if (!pendingStyles.has(table)) choose(config.style, config.options);
    };
    let resolution;
    function watchResolution() {
      resolution?.removeEventListener('change', resolutionChanged);
      resolution = win.matchMedia('(resolution: ' + (win.devicePixelRatio || 1) + 'dppx)');
      resolution.addEventListener('change', resolutionChanged);
    }
    function resolutionChanged() {
      if (destroyed) return;
      watchResolution();
      refresh();
    }
    let styleAttribute = table.dataset.field ?? null;
    const deliverRecords = records => {
      // The table is watched whole, because a style's own options have attributes of their own. The field's own marker
      // (data-vellum-field-active) is not one of the page's.
      const names = records.filter(record => record.target !== table || /^(class|style|data-field)/.test(record.attributeName))
        .map(record => record.attributeName);
      if (!names.length) return;
      if (names.includes('data-field-motion')) stillTime = 0;
      readAttributes();
      if (names.includes('data-field') && (table.dataset.field ?? null) !== styleAttribute) {
        styleAttribute = table.dataset.field ?? null;
        if (styleAttribute !== config.style) {
          choose(styleAttribute);
          return;
        }
      }
      refresh();
    };
    const theme = new win.MutationObserver(deliverRecords);
    theme.observe(root, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
    theme.observe(table, { attributes: true });
    const size = new win.ResizeObserver(refresh);
    size.observe(table);
    canvas.addEventListener('webglcontextlost', contextLost);
    canvas.addEventListener('webglcontextrestored', contextRestored);
    button.addEventListener('click', toggle);
    doc.addEventListener('visibilitychange', sync);
    win.addEventListener('resize', refresh);
    watchResolution();
    reduced.addEventListener('change', changeMotion);
    scheme.addEventListener('change', refresh);
    print.addEventListener('change', sync);

    const controller = {
      pause() { if (!destroyed) setPaused(true, true); },
      play() { if (!destroyed) setPaused(false, true); },
      refresh,
      get strength() { return config.strength; },
      // The settings in effect now, for the page's current mode: what the page's JavaScript, the table's data-field-* attributes and the
      // defaults add up to. canvasShare is the share in use (the mode's default when the page gives none); palette is the page's own
      // palette as hex, or null for the page's own colours.
      get settings() {
        return {
          mode: modeKey(), builtIn: builtIn(), strength: config.strength, speed: config.speed, canvasShare: config.canvasShare ?? canvasShareDefault[modeKey()],
          sheetTint: config.sheetTint, palette: config.palette ? config.palette.map(hexOf) : null, options: { ...config.options },
          // Each lamp's own strength in this mode (DECISIONS 104), A to E, from --lamp-<letter>-strength; 1 where the page sets none.
          lampStrengths: scene?.gain ? Object.fromEntries(scene.gain.map((value, k) => ['abcde'[k], value])) : null,
        };
      },
      // The colours a palette style is drawing from now, fitted if fitting is on, as hex (empty for a lamp style).
      // What the fit used: the mode, the chroma cap (null if none), the canvas L* and the page's mode.
      // For every look while it draws: the automatic strength (autoStrength), and for a palette look also what the fit used.
      // A lamp look lit from a palette (S7) also reports `lamps`: the fitted colour of each lit lamp as hex, whether the lamp blend clipped it
      // (a channel on the wrong side of the canvas), each lamp's peak as drawn at strength 1 (hex), how many colours the look drew, and how many the palette has.
      get fitInfo() {
        const lamps = scene?.paletteLamps && { fitted: scene.paletteLamps.fitted.map(hexOf), clipped: scene.paletteLamps.clipped.slice(),
          peaks: scene.paletteLamps.fitted.map((_, k) => hexOf(scene.ground.map((g, c) => clamp(g + scene.baseDelta[3 * k + c], 0, 1)))),
          drawnPeaks: scene.paletteLamps.drawnPeaks.map(hexOf), drawn: scene.paletteLamps.drawn, given: scene.paletteLamps.given };
        return active && scene ? { ...(scene.palette ? scene.palette.info : {}), ...deeperInfo(), ...autoStrengthInfo(), ...(greyCache.result ? { greyText: greyCache.result } : {}),
          ...(lamps ? { lamps } : {}) } : null;
      },
      get stops() { return active && scene?.palette ? scene.palette.colours.map(hexOf) : []; },
      // What the sheet tint is doing now: { colour, level, mix, tokens, onPage } while this field holds a tint (onPage is false when another
      // field of the same document wrote more recently), otherwise null (also when the palette has no colourful stop).
      get tint() { return tinted && { ...tinted, tokens: { ...tinted.tokens }, onPage: sheetRecord(doc).writer === holder }; },
      setStyle(name) { if (!destroyed && (name !== config.style || !style)) choose(name); },
      setOption(name, value) {
        if (destroyed) return;
        if (Object.hasOwn(config.options, name)) {
          js.options[name] = value;
          applySettings();
        } else if (Object.hasOwn(jsParsers, name)) {
          // A value from the page; null clears it, and the table's attribute (if any) shows through again.
          readAttributes();
          js[name] = jsParsers[name](value);
          if (['palette', 'canvasShare'].includes(name)) {
            refresh();
            return;
          }
          applySettings();
        } else if (Object.hasOwn(defaults, name) || Object.hasOwn(common, name)) {
          const previous = config[name];
          config[name] = optionValue(name, value);
          if (['fit', 'canvas', 'seed'].includes(name)) {
            refresh();
            return;
          }
          if (name === 'fps' && previous !== config.fps) {
            nextDraw = win.performance.now() + 1000 / config.fps;
          }
          if (name === 'pipe' || name === 'fps') {
            stopPipe();
            pipeFailed = false;
          }
          if (name === 'motion') stillTime = 0;
        } else {
          return;
        }
        redraw();
      },
      renderAt(seconds) {
        if (destroyed) return;
        time = stillTime = number(seconds, 0, 1e9, 0);
        lastTick = null;
        nextDraw = null;
        draw(false);
      },
      // The grey-text note (DECISIONS 108): read the drawn picture in both modes now, or null when there is nothing to read. It measures only
      // when it is called; a repeat call on the same picture draws nothing. fitInfo.greyText gives the last answer without measuring.
      greyCheck,
      destroy() {
        if (destroyed) return;
        destroyed = true;
        pendingStyles.delete(table);
        canvas.removeEventListener('webglcontextlost', contextLost);
        canvas.removeEventListener('webglcontextrestored', contextRestored);
        button.removeEventListener('click', toggle);
        fallback();
        renderer?.destroy();
        theme.disconnect();
        size.disconnect();
        doc.removeEventListener('visibilitychange', sync);
        win.removeEventListener('resize', refresh);
        resolution.removeEventListener('change', resolutionChanged);
        reduced.removeEventListener('change', changeMotion);
        scheme.removeEventListener('change', refresh);
        print.removeEventListener('change', sync);
        canvas.remove();
        button.remove();
        mounted.delete(table);
      },
    };
    mounted.set(table, controller);
    choose(config.style, supplied.options);
    return controller;
  }

  function mountDeclared() {
    fillFromBrand(document);
    for (const table of document.querySelectorAll('.light-table[data-field]')) {
      if (styles.has(table.dataset.field)) mount(table);
    }
  }

  window.VellumField = {
    // The most a measuring of the automatic dark strength may take (ms) before the field stops measuring on a page and holds the floor.
    measureBudget: defaultMeasureBudget,
    // The moments a grey-text reading draws, when a test pins them (DECISIONS 108); the six measuring moments when it is not an array.
    greyMoments: null,
    register,
    // Which of --brand-1..5 the page around `table` sets, by number: [] on Vellum's own colours, null when that cannot be told (DECISIONS 117).
    brandSet,
    // Each style's label, kind, technique, defaults and options. A palette style also reports the frame's palette
    // options as `palette`: the page-wide palette, fit, canvas and canvasShare, with their ranges and defaults.
    list: () => [...styles.values()].map(({ glsl, ...info }) => ({
      ...structuredClone(info),
      ...(info.kind === 'palette' ? { palette: {
        palette: { colours: [2, maxSupplied], default: null },
        fit: { min: 0, max: 1, default: 1 },
        canvas: { min: 0, max: 1, default: 1 },
        canvasShare: { min: 0, max: 1, default: { ...canvasShareDefault } },
      } } : {}),
    })),
    mount,
    // For boards and tests: a sheet colour moved `level` of the way toward a tint colour, as hex. mix 'keep' or 'plain'; mode 'light' or
    // 'dark' (the lightness window the luminance may not leave). Null if either colour is invalid.
    tintSheet(sheet, tint, level, mix = 'keep', mode = 'light') {
      const [from, to] = [parseHex(sheet), parseHex(tint)];
      return from && to ? hexOf(tintSheet(from, to, number(level, 0, 1, 0), tintMixes.includes(mix) ? mix : 'keep', mode === 'dark')) : null;
    },
    // The lamps a palette would light on `table` in a mode ('light' or 'dark'): for each of the look's lamps (lampCount, 3 or 5), whether it is
    // lit, the fitted colour, the peak the lamp blend makes of it (peak) and the peak as drawn at strength 1 through the window guard (drawn), as hex, and whether the lamp blend clipped it. Reads the table's canvas
    // in that mode (a hidden probe, as the automatic strength does); null if the palette or table cannot be read. Fits as the page does (fit 1).
    lampsFor(table, palette, mode, lampCount = 5) {
      if (!table?.isConnected) return null;
      const probe = table.ownerDocument.createElement('i');
      probe.dataset.theme = mode === 'dark' ? 'dark' : 'light';
      probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;margin:0;padding:0;border:0;height:0';
      table.append(probe);
      try {
        // A var() colour is read inside the probe, so it gets the requested mode's own value (as readOtherMode does for the other mode).
        const colours = parsePalette(palette, probe);
        if (!colours) return null;
        const s = readTokens(table, probe);
        if (!s) return null;
        lampsFromPalette(s, colours, 1, lampCount);
        const info = s.paletteLamps;
        return Array.from({ length: 5 }, (_, k) => (k < info.drawn
          ? { lit: true, fitted: hexOf(info.fitted[k]), peak: hexOf(s.ground.map((g, c) => clamp(g + s.baseDelta[3 * k + c], 0, 1))), drawn: hexOf(info.drawnPeaks[k]), clipped: info.clipped[k] }
          : { lit: false, fitted: null, peak: null, drawn: null, clipped: false }));
      } finally {
        probe.remove();
      }
    },
    // Internal test helper only (fit mode is NOT a page setting: the owner removed data-field-fit-mode and the fitMode option on 2026-12-10).
    // Returns the fitted version of a palette in a mode ('light' or 'dark') under a named internal mode, as hex; null if invalid.
    // context: { cap, canvasL }. The soft modes need a cap (OKLab chroma); without one they cannot cap and say so. This fits
    // the supplied colours only: it does not add the canvas stop, so with canvas 1 (the default) its result is not the frame's stop list.
    fit(palette, mode, fitMode = 'edge', context = {}) {
      if (String(fitMode).endsWith('soft') && !Number.isFinite(context.cap)) {
        window.console.warn('Vellum Field: VellumField.fit(' + fitMode + ') needs context.cap (OKLab chroma); none was given, so no chroma cap is applied.');
      }
      const colours = parsePalette(palette);
      return colours && fitPalette(colours, mode === 'dark', fitMode, context).map(hexOf);
    },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountDeclared, { once: true });
  else mountDeclared();
})();
