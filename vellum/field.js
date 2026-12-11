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
  // data-field-canvas-share). A style's own options use the same scheme (Flow's pace is data-field-pace). Strength, canvas share and
  // sheet tint also take -light and -dark forms; the plain form sets both modes and the mode's own form wins over it.
  const kebab = name => name.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
  const attributeOf = name => 'data-field-' + kebab(name);
  const perModeNames = ['strength', 'canvasShare', 'sheetTint'];
  // data-field-built-in (DECISIONS 093): the mode the page was built in, which the other mode follows. Reserved, so no look's option takes it.
  const reservedAttributes = new Set(['data-field-motion', 'data-field-palette', 'data-field-speed', 'data-field-built-in',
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
  //   The three numbers live here, once, for every look. A look may set `auto: { eye, floor, ceiling }` to differ, or `auto: false` to keep
  //   fixed numbers (see register).
  const autoRule = { eye: 0.32, floor: 0.3, ceiling: 1 };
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
    // The window guard: x is the luminance limit, y the direction (0 off, 1 lower pixels above it, -1 lift pixels below it).
    uniform vec3 fieldGuard;
    #endif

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
    #ifdef FIELD_PALETTE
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
    const auto = declaredAuto === false ? false : { ...autoRule, ...declaredAuto };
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
      const bounds = scene.ground.map((ground, c) => {
        if (reach) return [Math.min(...reach.map(colour => colour[c])), Math.max(...reach.map(colour => colour[c]))];
        const deltas = [0, ...scene.on.map((lit, k) => scene.delta[3 * k + c])];
        return [ground + depth * Math.min(...deltas), ground + depth * Math.max(...deltas)];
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
      const width = table.clientWidth;
      const height = table.clientHeight;
      if (!ground || !width || !height) return null;
      // Match the shipped darken/lighten blend one RGB channel at a time.
      const blendDelta = dark ? Math.max : Math.min;
      const positions = [];
      const radii = [];
      const delta = [];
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
        delta.push(...(withColor
          ? color.rgb.map((channel, i) =>
            blendDelta(channel - ground.rgb[i], 0) * peak * opacity * color.opacity)
          : [0, 0, 0]));
      }
      // The mode's --lamp-strength (DECISIONS 093): what the plain lamps are drawn at, and what a lamp look falls back to when it cannot
      // measure. The engine does not multiply by it. Held to 0 to 1, as the CSS holds it; 1 when the page sets none.
      const lampStrength = number(parseFloat(css.getPropertyValue('--lamp-strength')), 0, 1, 1);
      return { ground: ground.rgb, positions, radii, delta, on, dark, frame, lampStrength };
    } finally {
      box.remove();
      if (!probe) pin.remove();
    }
  }

  // The stops a palette style draws from: the supplied palette, or the page's own colours (the canvas, then the
  // rendered peak colour of each lit lamp: the canvas mixed toward the lamp's colour at its token opacity, as the
  // lamp styles compute it), each fitted to the window of the scene's mode unless fit is 0. Each stop also has a
  // share of the run, as custom stop positions would (weight = share * stop count): equal by default;
  // for the page colours the canvas stop gets canvasShare and the lamps split the rest. canvas 0 leaves the
  // canvas out of the page colours (the lamps alone).
  function buildPalette(scene, supplied, fit, canvas, canvasShareOption, fitMode = normalFit) {
    const canvasShare = canvasShareOption ?? (scene.dark ? canvasShareDefault.dark : canvasShareDefault.light);
    let colours = supplied;
    const shares = new Float32Array(maxStops).fill(1);
    if (!colours) {
      colours = canvas ? [scene.ground] : [];
      scene.on.forEach((lit, k) => {
        if (lit) colours.push(scene.ground.map((channel, c) => clamp(channel + scene.delta[3 * k + c], 0, 1)));
      });
      while (colours.length < 2) colours.push(scene.ground);
    }
    // Only a supplied palette is fitted. The page's own colours are the lamps' rendered peaks, already inside the window
    // by the system's own check (RC13), so they stay exactly Vellum's; the window guard still covers their mixes.
    // The soft modes cap chroma at Vellum's own most colourful lit lamp in this mode (vellumCap, one fixed number per mode: "never louder than
    // Vellum's lamps", the same on every page; DECISIONS 087, 088).
    const cap = vellumCap[scene.dark ? 'dark' : 'light'];
    const canvasL = lightnessOf(luminanceOf(scene.ground.map(toLinear)));
    if (fit && supplied) colours = fitPalette(colours, scene.dark, fitMode, { cap, canvasL });
    // The canvas has a slot of its own (maxStops = 11: the canvas plus up to 10 supplied colours; owner, 2026-12-10), with
    // canvasShare as its share, so the page stays mostly plain canvas with the colour in the lamps' places and a ten-colour
    // palette keeps all ten. Each stop keeps the orbit of its place (orbits[]: the canvas is orbit 0, supplied colour i is orbit i + 1).
    const orbits = new Float32Array(maxStops).map((v, i) => i);
    if (supplied && canvas) colours = [scene.ground, ...colours];
    if (canvas && (supplied || colours.length > 1)) {
      const n = colours.length;
      shares[0] = canvasShare * n;
      for (let i = 1; i < n; i++) shares[i] = (1 - canvasShare) / (n - 1) * n;
    }
    const labs = colours.map(labOfSrgb);
    const stops = new Float32Array(3 * maxStops);
    labs.forEach((lab, i) => stops.set(lab, 3 * i));
    return { stops, shares, orbits, count: labs.length, colours, deltas: paletteDeltas(scene.ground, labs), guard: guardFor(scene.dark, fit, scene.ground),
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
          if (useDeeper) scene.softPalette ??= buildPalette(scene, config.palette, config.fit, config.canvas, config.canvasShare, 'soft');
          scene.palette = useDeeper ? scene.softPalette : scene.normalPalette;
        }
        const mode = modeKey();
        if (mode === builtIn()) declared = leadDefault(mode);
        else declared = lastPick && lastPick.picked !== null ? lastPick.picked : fixedFollow(mode);
      }
      config.strength = strengthOverride ?? declared;
    };
    const modeKey = () => scene?.dark ? 'dark' : 'light';
    const pickIn = (mode, name) => js[name]?.[mode] ?? attr[name]?.[mode];
    const pick = name => pickIn(modeKey(), name);
    // A lamp look that does not draw D and E leaves them out of its scene, so the sheet tint and the measuring follow what is drawn.
    const dropUndrawnLamps = s => {
      if (style.kind !== 'palette' && !style.moreLamps) {
        for (let k = 3; k < 5; k++) { s.on[k] = 0; s.delta.fill(0, 3 * k, 3 * k + 3); }
      }
    };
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
        const other = readTokens(table, probe);
        if (!other) return null;
        dropUndrawnLamps(other);
        const raw = js.palette ?? attr.palette ?? null;
        return { scene: other, colours: raw === null ? null : (parsePalette(raw, probe) ?? config.palette) };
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
        const currentNormalScene = style.kind === 'palette' ? { ...scene, palette: scene.normalPalette } : scene;
        const scenes = { [modeKey()]: currentNormalScene, [otherMode]: other.scene };
        const leadScene = scenes[lead], followScene = scenes[follow];
        const lightRawColours = modeKey() === 'light' ? config.palette : other.colours;
        rememberedLamps[modeKey()] = scene.lampStrength;
        rememberedLamps[otherMode] = other.scene.lampStrength;
        const leadStrength = pickIn(lead, 'strength') ?? leadDefault(lead);
        // A lamp look is drawn with its lamps in the fixed frame; a palette look does not place lamps.
        const framed = s => style.kind === 'palette' ? s : { ...s, positions: s.frame.positions, radii: s.frame.radii };
        const list = values => Array.from(values).join(',');
        const sceneKey = s => [s.dark ? 'dark' : 'light', list(s.ground), ...(s.palette
          ? [s.palette.count, list(s.palette.stops.subarray(0, 3 * s.palette.count)), list(s.palette.shares.subarray(0, s.palette.count)),
            list(s.palette.orbits.subarray(0, s.palette.count)), list(s.palette.guard)]
          : [list(s.on), list(s.delta), list(s.frame.positions), list(s.frame.radii), s.lampStrength])].join('|');
        const shared = [style.name, lead, eye, floor, ceiling, config.fit, config.canvas, config.seed,
          style.readsSpeed ? config.speed : '', JSON.stringify(config.options)].join('|');
        const followKey = shared + '#' + sceneKey(followScene);
        const leadKey = shared + '#' + leadStrength + '#' + sceneKey(leadScene);
        const deeperKey = leadKey + '##' + followKey;
        const key = deeperKey + '#' + (followSet ? 'set' : 'auto');
        if (autoCache.result?.key === key) return autoCache.result.answer;
        const began = win.performance.now();
        const firstOnContext = !measuredOn.has(renderer);
        measuredOn.add(renderer);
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
          // Too slow twice running (a software renderer): never again on this page, and a fixed strength from now on, so a slider cannot stall
          // the page on every change. One slow measuring (the first on a context included) is used as it is and counts for nothing, or once,
          // until a fast one.
          const budget = measureBudgetNow();
          if (!firstOnContext) slowInARow = autoCache.ms > budget ? slowInARow + 1 : 0;
          if (slowInARow >= 2) {
            measureStopped = 'two measurings in a row took over ' + budget + ' ms (the last ' + Math.round(autoCache.ms) + ' ms), so the field stopped measuring on this page and holds '
              + (style.kind === 'palette' ? 'the floor' : 'the page\'s --lamp-strength');
            autoCache.result = null;
            autoCache.deeper = null;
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
      // A look's pace multiplies the field's clock (Flow: tau = t * pace). When a running clock gets a new pace, scale
      // it by old / new so t * pace does not move: only the speed changes, not the picture. A new look keeps the clock.
      const pace = style?.options?.pace ? config.options.pace : null;
      if (pace === null) {
        clockPace = null;
        clockStyle = null;
      } else if (clockStyle === style) {
        if (clockPace !== null && pace !== clockPace) {
          const scale = clockPace / pace;
          time *= scale;
          stillTime *= scale;
        }
        clockPace = pace;
      } else {
        clockStyle = style;
        clockPace = pace;
      }
      resolveStrength();
    }
    function resolvePalette() {
      const raw = js.palette ?? attr.palette ?? null;
      config.palette = raw === null ? null : parsePalette(raw, table);
      checkPalette(raw);
    }
    readAttributes();
    let time = 0, stillTime = 0, clockPace = null, clockStyle = null, raf = 0, lastTick = null, nextDraw = null;
    let paused = false, active = false, lost = false, destroyed = false, pipeFailed = false;
    let restoreAllowed = false, configured = false, refreshMs = null;
    try { paused = win.sessionStorage.getItem(pauseKey) === '1'; } catch {}
    const still = () => config.motion === 'still' || table.dataset.fieldMotion === 'still' || reduced.matches;
    const moving = () => !still() && config.speed > 0 && !config.probe;
    const running = () => active && moving() && !paused && !doc.hidden && !print.matches;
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
      button.hidden = !active || !moving();
      button.setAttribute('aria-pressed', String(paused));
      syncPipe();
      if (!running()) stop();
      else if (!raf) raf = win.requestAnimationFrame(tick);
    }

    function refresh() {
      if (!style || !renderer || lost || destroyed) return;
      readAttributes();
      scene = readTokens(table);
      if (!scene) {
        configured = false;
        fallback();
        return;
      }
      rememberedLamps[modeKey()] = scene.lampStrength;
      dropUndrawnLamps(scene);
      resolvePalette();
      applySettings();
      if (style.kind === 'palette') {
        scene.normalPalette = buildPalette(scene, config.palette, config.fit, config.canvas, config.canvasShare);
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

    function setPaused(value) {
      paused = value;
      try { win.sessionStorage.setItem(pauseKey, value ? '1' : '0'); } catch {}
      sync();
    }

    const toggle = () => setPaused(!paused);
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
      pause() { if (!destroyed) setPaused(true); },
      play() { if (!destroyed) setPaused(false); },
      refresh,
      get strength() { return config.strength; },
      // The settings in effect now, for the page's current mode: what the page's JavaScript, the table's data-field-* attributes and the
      // defaults add up to. canvasShare is the share in use (the mode's default when the page gives none); palette is the page's own
      // palette as hex, or null for the page's own colours.
      get settings() {
        return {
          mode: modeKey(), builtIn: builtIn(), strength: config.strength, speed: config.speed, canvasShare: config.canvasShare ?? canvasShareDefault[modeKey()],
          sheetTint: config.sheetTint, palette: config.palette ? config.palette.map(hexOf) : null, options: { ...config.options },
        };
      },
      // The colours a palette style is drawing from now, fitted if fitting is on, as hex (empty for a lamp style).
      // What the fit used: the mode, the chroma cap (null if none), the canvas L* and the page's mode.
      // For every look while it draws: the automatic strength (autoStrength), and for a palette look also what the fit used.
      get fitInfo() { return active && scene ? { ...(scene.palette ? scene.palette.info : {}), ...deeperInfo(), ...autoStrengthInfo() } : null; },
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
        if (style?.options?.pace) clockPace = config.options.pace;
        lastTick = null;
        nextDraw = null;
        draw(false);
      },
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
    for (const table of document.querySelectorAll('.light-table[data-field]')) {
      if (styles.has(table.dataset.field)) mount(table);
    }
  }

  window.VellumField = {
    // The most a measuring of the automatic dark strength may take (ms) before the field stops measuring on a page and holds the floor.
    measureBudget: defaultMeasureBudget,
    register,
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
