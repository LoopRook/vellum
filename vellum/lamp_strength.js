#!/usr/bin/env node
/**
 * The --lamp-strength a page with its own lamps needs (DECISIONS 093).
 *
 *   node lamp_strength.js --light "#0F62FE 0.2, #8A3FFC 0.15, off" --dark "#0F62FE 0.24, #8A3FFC 0.2, off"
 *   node lamp_strength.js --light ... --dark ... --built-in dark
 *
 * The background engine draws the mode a page was NOT built in (dark, unless the page says data-field-built-in="dark") at a strength
 * it works out, so that mode looks about as colourful as the one the page was built in. The plain CSS lamps show before the engine
 * starts and wherever it cannot run, so they need the same number, or the page visibly changes as the engine takes over:
 * --lamp-strength, per mode, multiplies every lamp's opacity. Vellum's stylesheet carries the number for Vellum's own lamps; a page that
 * lights its own lamps sets its own, and this prints it.
 *
 * --light and --dark list the page's lamps A, B, C, D, E in order, as they are in that mode: a 6-digit hex and an opacity, or "off".
 * A lamp not listed is off. --built-in dark for a page built in dark. --strength-light and --strength-dark when the page sets
 * data-field-strength for that mode (or data-field-strength for both): the plain lamps then follow that number, held to 1.
 *
 * It works the number out as the build does for Vellum's own lamps: it draws the lamps as the stylesheet does, small, in a 1440 x 900
 * window, measures how far the picture is from the plain canvas in colour (the mean OKLab a, b distance), and finds the strength at which
 * the following mode measures eye x the built-in mode's (eye, the floor and the ceiling are the engine's). The lamp positions and sizes
 * are Vellum's; a page that moves its lamps gets an approximate number. In a page, load it with a <script> tag: it gives
 * window.VellumLampStrength.strengthFor(lamps, options).
 */
(function (root) {
  'use strict';

  // The system's lamp geometry, canvas and the engine's rule, as the stylesheet and field.js have them.
  /* GENERATED:LAMPSTRENGTH:START (build.js, from tokens.json and field.js: DECISIONS 093. Do not edit.) */
  const SYSTEM = {
    "rule": { "eye": 0.32, "floor": 0.3, "ceiling": 1 },
    "frame": { "width": 1440, "height": 900 },
    "grid": { "width": 32, "height": 20 },
    "tooLittleLamp": { "light": 0.0015, "dark": 0.002 },
    "modes": {
      "light": {
        "canvas": [244, 246, 249],
        "lamps": [
          {
            "n": "a",
            "halfVw": 27.5,
            "scale": 1,
            "rho": 1.57419,
            "top": -0.1,
            "left": -0.15,
            "right": null,
            "stops": [0.621154, 0.616689, 0.603466, 0.581941, 0.553033, 0.517787, 0.477386, 0.433169, 0.386546, 0.338892, 0.291557, 0.245811, 0.202771, 0.163377, 0.1284, 0.098227, 0.073005, 0.052629, 0.036741, 0.024761, 0.016059, 0.010003, 0.005949, 0.003346, 0]
          },
          {
            "n": "b",
            "halfVw": 25,
            "scale": 1,
            "rho": 1.689656,
            "top": 0.05,
            "left": null,
            "right": -0.1,
            "stops": [0.549261, 0.545152, 0.532988, 0.513204, 0.486551, 0.454101, 0.417053, 0.376727, 0.334495, 0.291724, 0.24971, 0.209592, 0.172325, 0.138632, 0.109024, 0.083711, 0.062666, 0.045679, 0.032371, 0.022271, 0.014852, 0.009565, 0.005923, 0.003503, 0]
          },
          {
            "n": "c",
            "halfVw": 22.5,
            "scale": 1,
            "rho": 1.907753,
            "top": 0.45,
            "left": 0.25,
            "right": null,
            "stops": [0.435632, 0.43219, 0.422017, 0.405554, 0.383506, 0.356789, 0.326474, 0.293738, 0.259775, 0.225729, 0.192638, 0.16138, 0.13264, 0.106894, 0.084409, 0.065272, 0.049385, 0.036515, 0.026352, 0.018538, 0.01269, 0.008431, 0.005415, 0.003342, 0]
          },
          {
            "n": "d",
            "halfVw": 22.5,
            "scale": 1,
            "rho": 1.907753,
            "top": 0.62,
            "left": -0.1,
            "right": null,
            "stops": [0.435632, 0.43219, 0.422017, 0.405554, 0.383506, 0.356789, 0.326474, 0.293738, 0.259775, 0.225729, 0.192638, 0.16138, 0.13264, 0.106894, 0.084409, 0.065272, 0.049385, 0.036515, 0.026352, 0.018538, 0.01269, 0.008431, 0.005415, 0.003342, 0]
          },
          {
            "n": "e",
            "halfVw": 22.5,
            "scale": 1,
            "rho": 1.907753,
            "top": 0.66,
            "left": null,
            "right": -0.08,
            "stops": [0.435632, 0.43219, 0.422017, 0.405554, 0.383506, 0.356789, 0.326474, 0.293738, 0.259775, 0.225729, 0.192638, 0.16138, 0.13264, 0.106894, 0.084409, 0.065272, 0.049385, 0.036515, 0.026352, 0.018538, 0.01269, 0.008431, 0.005415, 0.003342, 0]
          }
        ]
      },
      "dark": {
        "canvas": [24, 24, 27],
        "lamps": [
          {
            "n": "a",
            "halfVw": 27.5,
            "scale": 0.98,
            "rho": 1.550515,
            "top": -0.298,
            "left": -0.225,
            "right": null,
            "stops": [0.632291, 0.627816, 0.614553, 0.592961, 0.563963, 0.528595, 0.488029, 0.443581, 0.396635, 0.348537, 0.300616, 0.254137, 0.210228, 0.169864, 0.133863, 0.102667, 0.076479, 0.055241, 0.038626, 0.026066, 0.016926, 0.010558, 0.006292, 0.003553, 0]
          },
          {
            "n": "b",
            "halfVw": 25,
            "scale": 0.98,
            "rho": 1.678504,
            "top": 0.522,
            "left": null,
            "right": -0.15,
            "stops": [0.562589, 0.558361, 0.545839, 0.525425, 0.497988, 0.464591, 0.426466, 0.384952, 0.341477, 0.297458, 0.254211, 0.212921, 0.174619, 0.140036, 0.10967, 0.083755, 0.062323, 0.045117, 0.031714, 0.021602, 0.014231, 0.009045, 0.005514, 0.0032, 0]
          },
          {
            "n": "c",
            "halfVw": 22.5,
            "scale": 0.98,
            "rho": 1.891924,
            "top": 0.45,
            "left": 0.25,
            "right": null,
            "stops": [0.450188, 0.446593, 0.435968, 0.418773, 0.395724, 0.367805, 0.336159, 0.302007, 0.266602, 0.231148, 0.196734, 0.164295, 0.134547, 0.107976, 0.084849, 0.065232, 0.049015, 0.035952, 0.025726, 0.017928, 0.012142, 0.007967, 0.005044, 0.003059, 0]
          },
          {
            "n": "d",
            "halfVw": 22.5,
            "scale": 0.98,
            "rho": 1.891924,
            "top": -0.1,
            "left": 0.679,
            "right": null,
            "stops": [0.450188, 0.446593, 0.435968, 0.418773, 0.395724, 0.367805, 0.336159, 0.302007, 0.266602, 0.231148, 0.196734, 0.164295, 0.134547, 0.107976, 0.084849, 0.065232, 0.049015, 0.035952, 0.025726, 0.017928, 0.012142, 0.007967, 0.005044, 0.003059, 0]
          },
          {
            "n": "e",
            "halfVw": 22.5,
            "scale": 0.98,
            "rho": 1.891924,
            "top": 0.55,
            "left": null,
            "right": 0.709,
            "stops": [0.450188, 0.446593, 0.435968, 0.418773, 0.395724, 0.367805, 0.336159, 0.302007, 0.266602, 0.231148, 0.196734, 0.164295, 0.134547, 0.107976, 0.084849, 0.065232, 0.049015, 0.035952, 0.025726, 0.017928, 0.012142, 0.007967, 0.005044, 0.003059, 0]
          }
        ]
      }
    }
  };
  /* GENERATED:LAMPSTRENGTH:END */

  const linC = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };

  /** OKLab (a, b) of an sRGB colour given as 0..255 channels. */
  function oklabAb(rgb) {
    const [r, g, b] = rgb.map(linC);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  }

  /** The weight a lamp's stops give at a fraction (0-100) of its reach. The stops are evenly spaced from 0 to 100. */
  function weightAt(stops, f) {
    if (f >= 100) return 0;
    const seg = 100 / (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(f / seg));
    const t = (f - i * seg) / seg;
    return stops[i] + t * (stops[i + 1] - stops[i]);
  }

  /**
   * The lamps of one mode as the layers draw them, at the grid's pixel centres in the frame: an array of [r, g, b] (0..255).
   * `geometry` is that mode's lamps as the stylesheet places them ({ n, halfVw, scale, rho, stops, top, left, right }); `lamps` is
   * { [n]: { rgb, opacity } }, a lamp missing from it off. Light darkens and dark lightens, per channel, as the blend does.
   */
  function picture(system, modeId, geometry, lamps, canvas) {
    const pick = modeId === 'light' ? Math.min : Math.max;
    const { width: W, height: H } = system.frame;
    const layers = geometry.filter((g) => lamps[g.n] && lamps[g.n].opacity > 0).map((g) => {
      const half = (g.halfVw * W / 100) * g.scale;
      return { g, cx: g.left !== null ? g.left * W + half : W - g.right * W - half, cy: g.top * H + half, r: half * g.rho, l: lamps[g.n] };
    });
    const pixels = [];
    for (let j = 0; j < system.grid.height; j++) {
      for (let i = 0; i < system.grid.width; i++) {
        const x = (i + 0.5) * W / system.grid.width, y = (j + 0.5) * H / system.grid.height;
        const rgb = canvas.slice();
        for (const L of layers) {
          const w = weightAt(L.g.stops, (100 * Math.hypot(x - L.cx, y - L.cy)) / L.r) * L.l.opacity;
          if (w > 0) for (let c = 0; c < 3; c++) rgb[c] = pick(rgb[c], canvas[c] + w * (L.l.rgb[c] - canvas[c]));
        }
        pixels.push(rgb);
      }
    }
    return pixels;
  }

  const fromLinC = (v) => {
    v = Math.min(1, Math.max(0, v));
    return v < 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(v, 0.0001), 1 / 2.4) - 0.055;
  };

  /** Linear sRGB for OKLab (L, a, b) scaled in chroma by k, rescaled so luminance is y0 (fieldVividTry in field.js). */
  function vividTry(lab, k, y0) {
    let l = lab[0] + k * (0.3963377774 * lab[1] + 0.2158037573 * lab[2]);
    let m = lab[0] + k * (-0.1055613458 * lab[1] - 0.0638541728 * lab[2]);
    let s = lab[0] + k * (-0.0894841775 * lab[1] - 1.2914855480 * lab[2]);
    l = l * l * l; m = m * m * m; s = s * s * s;
    const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const b = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const scale = y0 / Math.max(y, 0.0001);
    return [r * scale, g * scale, b * scale];
  }

  function inGamut(c) {
    return Math.min(c[0], c[1], c[2]) >= 0 && Math.max(c[0], c[1], c[2]) <= 1;
  }

  /** The engine's colour step above strength 1 (fieldVivid in field.js): srgb in 0..1, amount = strength - 1. */
  function vivid(srgb, amount) {
    const c = srgb.map((v) => (v < 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    const y0 = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    if (y0 < 0.0005) return srgb;
    const l = Math.pow(Math.max(0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2], 0.00001), 1 / 3);
    const m = Math.pow(Math.max(0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2], 0.00001), 1 / 3);
    const s = Math.pow(Math.max(0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2], 0.00001), 1 / 3);
    const lab = [
      0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    ];
    const gain = 1 + 1.5 * amount;
    let lo = 1, hi = gain;
    for (let i = 0; i < 14; i++) {
      const mid = 0.5 * (lo + hi);
      if (inGamut(vividTry(lab, mid, y0))) lo = mid; else hi = mid;
    }
    if (inGamut(vividTry(lab, gain, y0))) lo = gain;
    if (lo <= 1) return srgb;
    return vividTry(lab, lo, y0).map(fromLinC);
  }

  /** M of a picture at strength s (0..2): 0..1 mixes from the canvas toward what was drawn; above 1 keeps depth 1 and runs vivid. */
  function measure(pixels, canvas, s = 1) {
    const [a0, b0] = oklabAb(canvas);
    const depth = Math.min(1, Math.max(0, s));
    const amount = Math.max(0, Math.min(2, s) - 1);
    let sum = 0;
    for (const p of pixels) {
      let rgb = p.map((v, c) => Math.min(255, Math.max(0, canvas[c] + depth * (v - canvas[c]))));
      if (amount > 0) rgb = vivid(rgb.map((v) => v / 255), amount).map((v) => v * 255);
      const [a, b] = oklabAb(rgb);
      sum += Math.hypot(a - a0, b - b0);
    }
    return pixels.length ? sum / pixels.length : 0;
  }

  /**
   * The --lamp-strength of each mode for a page's lamps. `lamps` is { light, dark }, each { [n]: { rgb, opacity } } (n is a to e, rgb
   * 0..255). Options: builtIn ('light' unless the page says data-field-built-in="dark"); strength { light, dark }, a number for a mode
   * whose data-field-strength the page sets (0..2: built-in strength above 1 is measured with the engine's colour step); canvas { light, dark }
   * as 0..255, the system's when absent; system, the geometry (this file's own when absent); own { light, dark }, the page's own
   * --lamp-strength per mode where it sets one. The built-in mode is measured at 1, or its set strength (0..2); the other mode is the
   * engine's pick, rounded as the engine rounds (0.05) and held between the rule's floor and dark's ceiling (rule.ceiling for dark, 1 for
   * light, held to 0..1 for CSS), or its set strength. When the built-in mode
   * has too little colour to match, or the other mode's lamps at full strength and the target are both too faint to measure (under the
   * engine's cut-off for lamp looks in that mode, where its reading is noise), the other mode keeps the page's own --lamp-strength, 1 when
   * it sets none: nothing is dimmed. A target above that cut-off means the other mode rises, to its ceiling here. Only the returned CSS values are held
   * to 0..1, as the stylesheet holds them.
   * Returns { light, dark, follow, raw, target, measured, reason }.
   */
  function strengthFor(lamps, { builtIn = 'light', strength = {}, canvas = null, own = {}, system = SYSTEM } = {}) {
    if (!system) throw new Error('lamp_strength.js has no system geometry: run node build.js');
    const rule = system.rule;
    const follow = builtIn === 'dark' ? 'light' : 'dark';
    const engine = (v) => Math.min(2, Math.max(0, v));
    const css = (v) => Math.min(1, Math.max(0, v));
    const set = (mode) => (typeof strength[mode] === 'number' && Number.isFinite(strength[mode]) ? strength[mode] : null);
    const ground = (mode) => (canvas && canvas[mode]) || system.modes[mode].canvas;
    const draw = (mode) => picture(system, mode, system.modes[mode].lamps, lamps[mode] || {}, ground(mode));
    const leadAt = set(builtIn) === null ? 1 : engine(set(builtIn));
    const lead = measure(draw(builtIn), ground(builtIn), leadAt);
    const pixels = draw(follow);
    const full = measure(pixels, ground(follow));
    const target = follow === 'light' ? lead / rule.eye : rule.eye * lead;
    // rule.ceiling is dark's top only (field.js autoPick, docs/CHANGE-DARK-DEFAULT.md); light stays capped at CSS's 1.
    const ceiling = follow === 'dark' && typeof rule.ceiling === 'number' ? css(rule.ceiling) : 1;
    const held = (raw) => Math.min(ceiling, Math.max(rule.floor, Math.round(Math.round(raw / 0.05) * 5) / 100));
    const out = (value, raw, reason) => ({ [builtIn]: css(leadAt), [follow]: value, follow, raw, target, measured: full, reason });
    if (set(follow) !== null) return out(css(set(follow)), null, follow + ' strength is set on the page');
    const kept = typeof own[follow] === 'number' && Number.isFinite(own[follow]) ? css(own[follow]) : 1;
    const keptWhy = "so the page's own --lamp-strength" + (typeof own[follow] === 'number' ? '' : ' (1, as none is set)');
    if (lead < system.tooLittleLamp[builtIn]) return out(kept, null, 'too little colour to match, ' + keptWhy);
    if (full < system.tooLittleLamp[follow] && target <= system.tooLittleLamp[follow]) return out(kept, null, 'the ' + follow + ' lamps are too faint to measure, ' + keptWhy);
    if (follow === 'light' && full < target) return out(1, null, null);
    if (full <= target) return out(held(ceiling), ceiling, null);
    let lo = 0, hi = 1;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (measure(pixels, ground(follow), mid) < target) lo = mid; else hi = mid;
    }
    const raw = Math.min(ceiling, (lo + hi) / 2);
    return out(held(raw), raw, null);
  }

  const api = { strengthFor, picture, measure, oklabAb, weightAt, SYSTEM };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VellumLampStrength = api;

  /* ------------------------------------------------------------------ CLI */
  if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
    const args = process.argv.slice(2);
    const value = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
    const usage = () => {
      console.log('usage: node lamp_strength.js --light "#0F62FE 0.2, #8A3FFC 0.15, off" --dark "#0F62FE 0.24, #8A3FFC 0.2, off"');
      console.log('       [--built-in dark] [--strength-light N] [--strength-dark N]');
      console.log('Lamps A to E in order, each a 6-digit hex and an opacity, or "off". A lamp not listed is off.');
      process.exit(1);
    };
    const parseLamps = (text) => {
      if (text === undefined) usage();
      const out = {};
      const items = String(text).split(',').map((s) => s.trim()).filter((s) => s !== '');
      if (items.length > 5) { console.log('at most five lamps, A to E'); process.exit(1); }
      items.forEach((item, i) => {
        if (/^(off|-)$/i.test(item)) return;
        const m = /^#?([0-9a-f]{6})\s+(\d*\.?\d+)(%?)$/i.exec(item);
        if (!m) { console.log(`lamp ${'ABCDE'[i]}: "${item}" is not a 6-digit hex and an opacity, or "off"`); process.exit(1); }
        const opacity = parseFloat(m[2]) / (m[3] ? 100 : 1);
        if (!(opacity >= 0 && opacity <= 1)) { console.log(`lamp ${'ABCDE'[i]}: the opacity must be 0 to 1`); process.exit(1); }
        out['abcde'[i]] = { rgb: [0, 2, 4].map((k) => parseInt(m[1].slice(k, k + 2), 16)), opacity };
      });
      return out;
    };
    const number = (flag) => {
      const v = value(flag);
      if (v === undefined) return undefined;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 2) { console.log(`${flag} must be a number from 0 to 2`); process.exit(1); }
      return n;
    };
    const builtIn = value('--built-in') || 'light';
    if (!/^(light|dark)$/.test(builtIn)) usage();
    const found = strengthFor({ light: parseLamps(value('--light')), dark: parseLamps(value('--dark')) },
      { builtIn, strength: { light: number('--strength-light'), dark: number('--strength-dark') } });
    const why = found.reason ? ` (${found.reason})`
      : found.raw === null ? ' (the plain lamps stop at 1; the engine goes higher)'
      : ` (the engine's pick for these lamps, unrounded ${found.raw.toFixed(3)})`;
    console.log(`/* --lamp-strength for these lamps, built in ${builtIn}${why}: DECISIONS 093 */`);
    console.log(`:root, [data-theme="light"] { --lamp-strength: ${found.light}; }`);
    console.log('@media screen {');
    console.log(`  [data-theme="dark"] { --lamp-strength: ${found.dark}; }`);
    console.log('}');
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
