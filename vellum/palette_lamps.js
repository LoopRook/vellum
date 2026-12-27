#!/usr/bin/env node
// Provenance: own
/**
 * The plain lamps for a palette: the pair of CSS rules that makes the page look the same before the engine starts, and wherever it cannot
 * run (S8 of the colour unification, DECISIONS 110).
 *
 *   node palette_lamps.js --palette "#c1121f, #f4a261, #2a9d8f"
 *   node palette_lamps.js --palette ... --built-in dark --strength-light 0.8 --strength-dark 0.6
 *   node palette_lamps.js --palette "#aaa, #bbb" --palette-dark "#111, #222"     (a palette whose var() colours differ by mode)
 *
 * A page that names a palette (data-field-palette) is lit by the engine from that palette's colours, fitted to each mode (S7). The plain
 * CSS lamps know nothing of it, so the page changes as the engine takes over. This prints the pair of rules that gives them the same
 * peaks: --lamp-set: palette (the marker), --lamp-a-color to --lamp-e-color and their opacities, and --lamp-strength, per mode. Paste it
 * after the page's own blocks and replace any earlier pair (a palette removed means the pair goes). Check 4ak of validate_system.js works
 * the same pair out again and fails a pair that is off.
 *
 * What it does, with the engine's own maths (field_fit.js, which build.js copies from field.js, so there is one copy of the fit and of the
 * lamp peaks):
 *   - fits the palette to the mode's lightness window and takes colours 1 to 5 as lamps A to E (Drift has five lamps; a longer palette
 *     is cut there, with a note: the leads' choice, not ruled). Lamps past the palette are off (opacity 0).
 *   - aims each lamp at the peak the engine draws at strength 1: the fitted colour as the lamp blend can make it (a channel on the wrong
 *     side of the canvas is clipped to the canvas), then through the window guard, so a light peak the blend left under L* 88 is drawn at
 *     the window's edge, as the engine does. The plain lamps have no guard; this is how they stay inside the window.
 *   - writes each lamp's colour as canvas + (peak - canvas) / (peak weight x opacity), at opacity 0.5, raised in steps of 0.01 to the least
 *     value at which that colour is inside sRGB (21 of 2692 light peaks of the library need more than 0.5; none in dark).
 *   - holds the pair inside the lightness window (check 3.5): the engine's guard also lifts pixels where lamps overlap, which plain CSS cannot,
 *     so a pair whose overlaps reach outside the window (library 457 reaches L* 87.0, 578 87.7; 2 of 596) has the lamps involved lowered,
 *     0.01 of opacity at a time, until it is inside (DECISIONS 110, fix round 1). The notes say which lamps moved; the plain peak of a lowered
 *     lamp is then up to 4 codes paler than the engine's drawn peak (the window is the owner's and wins over matching a backup).
 *   - works out --lamp-strength with lamp_strength.js (the engine's rule for Drift, eye 0.54), on the lamps it just wrote: light 1 (or
 *     --strength-light), dark Drift's own automatic number. Flow's own automatic dark may differ (DECISIONS 109); the plain lamps are
 *     Drift's backup, so they follow Drift's.
 *
 * The opacity point (DECISIONS 110). CSS holds opacity x --lamp-strength x the lamp's own strength to 1; the engine does not. At
 * opacity 0.5 the two agree up to an own strength of 2, the top of the dial. A lamp raised above 0.5 stops short of the engine above an own
 * strength of 1 / opacity. That is accepted: the plain lamps are a backup. Each such lamp is named in the notes.
 *
 * Colours are #RGB or #RRGGBB. Another form (rgb(), oklch(), a name) is refused by name: write it as hex. The page's canvas is the
 * system's unless the module is given another (option canvas).
 *
 * Node and the browser (S10d, DECISIONS 112). In node it is `require`d, or run as a command. In a page, load field_fit.js, lamp_strength.js and then
 * this file with <script> tags: it gives window.VellumPaletteLamps, with the very same code and the same window hold (the search and the system's
 * lamps are generated into the GENERATED:LAMPWINDOW block below by build.js, and check 4t compares the block). pairSteps(palette, options) is
 * pairFor as a generator that gives the thread back between pieces of work, for a page that must stay responsive; pairFor runs it to the end.
 */
(function (root) {
  'use strict';

  const inNode = typeof module !== 'undefined' && module.exports && typeof require === 'function';
  const FIT = inNode ? require('./field_fit.js') : root.VellumFieldFit;
  const LAMP = inNode ? require('./lamp_strength.js') : root.VellumLampStrength;
  if (!FIT || !LAMP) throw new Error('palette_lamps.js needs field_fit.js and lamp_strength.js loaded first (VellumFieldFit, VellumLampStrength)');

  const KEYS = ['a', 'b', 'c', 'd', 'e'];
  const MODES = ['light', 'dark'];
  const MAX_LAMPS = KEYS.length;
  const BASE_OPACITY = 0.5;

  // The window (DECISIONS 110, fix round 1). The engine's guard lifts a drawn light pixel under L* 88.5 toward white; the plain CSS cannot, so
  // where lamps overlap the pair could reach outside the window that check 3.5 holds (library 457 reaches L* 87.0). limits is
  // { light, dark, worst(mode, lamps), worstSteps(mode, lamps) } with worst as build.js's fieldWorst (lamps: { a: { rgb, opacity } }), worstSteps the
  // same as a generator, and light / dark the window. The default is built from the generated block below, the same text in node and in a page;
  // windowOf builds one from build.js and tokens already read (the validator's, so check 4ak recomputes from the current tokens).
  function windowOf(BUILD, tokens, flat) {
    const win = BUILD.lampWindow(tokens);
    if (!win) return null;
    const worst = (mode, lamps) => BUILD.fieldWorst(tokens, flat, mode, lamps);
    return { light: win.light, dark: win.dark, worst, worstSteps: function* (mode, lamps) { return worst(mode, lamps); } };
  }

  // GENERATED:LAMPWINDOW is the system's lamps and canvases, the window and the worst-point search, copied from build.js.
  /* GENERATED:LAMPWINDOW:START (build.js, from the lamps and the window in tokens.json and from fieldWorstSteps in build.js: S10d of the colour unification. Do not edit.) */
  const WINDOW_DATA = {
    "limit": {"light":88,"dark":20},
    "light": { "canvas": [244,246,249], "geo": [
      {"n":"a","halfVw":27.5,"scale":1,"rho":1.574190340909091,"stops":[{"f":0,"w":0.6211538910865784},{"f":4.166666666666667,"w":0.6166889828940233},{"f":8.333333333333334,"w":0.6034663021564484},{"f":12.5,"w":0.5819405168294908},{"f":16.666666666666668,"w":0.5530334363381068},{"f":20.833333333333332,"w":0.5177873447537423},{"f":25,"w":0.4773856848478318},{"f":29.166666666666668,"w":0.4331685950358708},{"f":33.333333333333336,"w":0.38654619455337536},{"f":37.5,"w":0.33889158070087433},{"f":41.666666666666664,"w":0.2915569494167963},{"f":45.833333333333336,"w":0.24581131245940932},{"f":50,"w":0.2027709260582923},{"f":54.166666666666664,"w":0.16337699877719092},{"f":58.333333333333336,"w":0.12840012429902953},{"f":62.5,"w":0.0982269714586437},{"f":66.66666666666667,"w":0.0730051994323731},{"f":70.83333333333333,"w":0.05262884482120472},{"f":75,"w":0.03674070583656434},{"f":79.16666666666667,"w":0.024760752411869657},{"f":83.33333333333333,"w":0.016059201831618963},{"f":87.5,"w":0.010003100964240728},{"f":91.66666666666667,"w":0.005948967145135004},{"f":95.83333333333333,"w":0.003346008796749326},{"f":100,"w":0}],"top":-0.1,"left":-0.15,"right":null},
      {"n":"b","halfVw":25,"scale":1,"rho":1.68965625,"stops":[{"f":0,"w":0.5492607951164246},{"f":4.166666666666667,"w":0.5451522208750248},{"f":8.333333333333334,"w":0.5329876393079758},{"f":12.5,"w":0.5132044181227684},{"f":16.666666666666668,"w":0.4865514934062958},{"f":20.833333333333332,"w":0.45410075411200523},{"f":25,"w":0.41705287247896194},{"f":29.166666666666668,"w":0.37672712467610836},{"f":33.333333333333336,"w":0.3344954550266266},{"f":37.5,"w":0.29172381199896336},{"f":41.666666666666664,"w":0.24970950931310654},{"f":45.833333333333336,"w":0.20959243644028902},{"f":50,"w":0.1723245605826378},{"f":54.166666666666664,"w":0.13863203208893538},{"f":58.333333333333336,"w":0.10902375169098377},{"f":62.5,"w":0.08371120924130082},{"f":66.66666666666667,"w":0.06266649439930916},{"f":70.83333333333333,"w":0.045678536873310804},{"f":75,"w":0.03237108886241913},{"f":79.16666666666667,"w":0.022271327674388885},{"f":83.33333333333333,"w":0.014852373395115137},{"f":87.5,"w":0.009565067011862993},{"f":91.66666666666667,"w":0.005922953365370631},{"f":95.83333333333333,"w":0.0035032275918638334},{"f":100,"w":0}],"top":0.05,"left":null,"right":-0.1},
      {"n":"c","halfVw":22.5,"scale":1,"rho":1.9077534722222227,"stops":[{"f":0,"w":0.43563151359558105},{"f":4.166666666666667,"w":0.4321902710944414},{"f":8.333333333333334,"w":0.4220171819130579},{"f":12.5,"w":0.405554249882698},{"f":16.666666666666668,"w":0.38350593298673624},{"f":20.833333333333332,"w":0.35678905621171003},{"f":25,"w":0.3264736123383045},{"f":29.166666666666668,"w":0.29373843284944695},{"f":33.333333333333336,"w":0.2597745358943939},{"f":37.5,"w":0.22572866082191465},{"f":41.666666666666664,"w":0.19263772418101627},{"f":45.833333333333336,"w":0.1613795766606926},{"f":50,"w":0.13263951241970054},{"f":54.166666666666664,"w":0.10689367928231747},{"f":58.333333333333336,"w":0.08440933935344212},{"f":62.5,"w":0.06527238618582487},{"f":66.66666666666667,"w":0.04938469578822451},{"f":70.83333333333333,"w":0.03651472181081772},{"f":75,"w":0.026351721491664634},{"f":79.16666666666667,"w":0.018538072394827982},{"f":83.33333333333333,"w":0.012690261472016563},{"f":87.5,"w":0.00843100884230807},{"f":91.66666666666667,"w":0.005415010421226423},{"f":95.83333333333333,"w":0.0033424096764065204},{"f":100,"w":0}],"top":0.45,"left":0.25,"right":null},
      {"n":"d","halfVw":22.5,"scale":1,"rho":1.9077534722222227,"stops":[{"f":0,"w":0.43563151359558105},{"f":4.166666666666667,"w":0.4321902710944414},{"f":8.333333333333334,"w":0.4220171819130579},{"f":12.5,"w":0.405554249882698},{"f":16.666666666666668,"w":0.38350593298673624},{"f":20.833333333333332,"w":0.35678905621171003},{"f":25,"w":0.3264736123383045},{"f":29.166666666666668,"w":0.29373843284944695},{"f":33.333333333333336,"w":0.2597745358943939},{"f":37.5,"w":0.22572866082191465},{"f":41.666666666666664,"w":0.19263772418101627},{"f":45.833333333333336,"w":0.1613795766606926},{"f":50,"w":0.13263951241970054},{"f":54.166666666666664,"w":0.10689367928231747},{"f":58.333333333333336,"w":0.08440933935344212},{"f":62.5,"w":0.06527238618582487},{"f":66.66666666666667,"w":0.04938469578822451},{"f":70.83333333333333,"w":0.03651472181081772},{"f":75,"w":0.026351721491664634},{"f":79.16666666666667,"w":0.018538072394827982},{"f":83.33333333333333,"w":0.012690261472016563},{"f":87.5,"w":0.00843100884230807},{"f":91.66666666666667,"w":0.005415010421226423},{"f":95.83333333333333,"w":0.0033424096764065204},{"f":100,"w":0}],"top":0.62,"left":-0.1,"right":null},
      {"n":"e","halfVw":22.5,"scale":1,"rho":1.9077534722222227,"stops":[{"f":0,"w":0.43563151359558105},{"f":4.166666666666667,"w":0.4321902710944414},{"f":8.333333333333334,"w":0.4220171819130579},{"f":12.5,"w":0.405554249882698},{"f":16.666666666666668,"w":0.38350593298673624},{"f":20.833333333333332,"w":0.35678905621171003},{"f":25,"w":0.3264736123383045},{"f":29.166666666666668,"w":0.29373843284944695},{"f":33.333333333333336,"w":0.2597745358943939},{"f":37.5,"w":0.22572866082191465},{"f":41.666666666666664,"w":0.19263772418101627},{"f":45.833333333333336,"w":0.1613795766606926},{"f":50,"w":0.13263951241970054},{"f":54.166666666666664,"w":0.10689367928231747},{"f":58.333333333333336,"w":0.08440933935344212},{"f":62.5,"w":0.06527238618582487},{"f":66.66666666666667,"w":0.04938469578822451},{"f":70.83333333333333,"w":0.03651472181081772},{"f":75,"w":0.026351721491664634},{"f":79.16666666666667,"w":0.018538072394827982},{"f":83.33333333333333,"w":0.012690261472016563},{"f":87.5,"w":0.00843100884230807},{"f":91.66666666666667,"w":0.005415010421226423},{"f":95.83333333333333,"w":0.0033424096764065204},{"f":100,"w":0}],"top":0.66,"left":null,"right":-0.08}
    ] },
    "dark": { "canvas": [24,24,27], "geo": [
      {"n":"a","halfVw":27.5,"scale":0.98,"rho":1.550514552411874,"stops":[{"f":0,"w":0.6322914958000183},{"f":4.166666666666667,"w":0.6278155160446962},{"f":8.333333333333334,"w":0.614552932480971},{"f":12.5,"w":0.5929609276354313},{"f":16.666666666666668,"w":0.5639626532793045},{"f":20.833333333333332,"w":0.5285952351987361},{"f":25,"w":0.48802870512008667},{"f":29.166666666666668,"w":0.44358104902009177},{"f":33.333333333333336,"w":0.3966353038946789},{"f":37.5,"w":0.34853697009384615},{"f":41.666666666666664,"w":0.30061610167225195},{"f":45.833333333333336,"w":0.2541365946332614},{"f":50,"w":0.21022813022136702},{"f":54.166666666666664,"w":0.16986403490106253},{"f":58.333333333333336,"w":0.13386254447201884},{"f":62.5,"w":0.10266674589365722},{"f":66.66666666666667,"w":0.07647907361388212},{"f":70.83333333333333,"w":0.05524073494598274},{"f":75,"w":0.038626044057309565},{"f":79.16666666666667,"w":0.026065964989053697},{"f":83.33333333333333,"w":0.016926112429549292},{"f":87.5,"w":0.010557698784396068},{"f":91.66666666666667,"w":0.006292310310527669},{"f":95.83333333333333,"w":0.0035532213029606887},{"f":100,"w":0}],"top":-0.1,"left":-0.15,"right":null},
      {"n":"b","halfVw":25,"scale":0.98,"rho":1.6785044642857143,"stops":[{"f":0,"w":0.5625885725021362},{"f":4.166666666666667,"w":0.5583612856765588},{"f":8.333333333333334,"w":0.5458394189675649},{"f":12.5,"w":0.5254249349236488},{"f":16.666666666666668,"w":0.4979875286420187},{"f":20.833333333333332,"w":0.4645910176138083},{"f":25,"w":0.4264657944440842},{"f":29.166666666666668,"w":0.3849515343705813},{"f":33.333333333333336,"w":0.3414767881234486},{"f":37.5,"w":0.297458017244935},{"f":41.666666666666664,"w":0.2542114381988843},{"f":45.833333333333336,"w":0.21292062910894546},{"f":50,"w":0.17461891099810595},{"f":54.166666666666664,"w":0.14003613994767264},{"f":58.333333333333336,"w":0.10966967884451148},{"f":62.5,"w":0.08375506149604922},{"f":66.66666666666667,"w":0.062323229387402514},{"f":70.83333333333333,"w":0.0451167095452547},{"f":75,"w":0.03171405242756012},{"f":79.16666666666667,"w":0.021602092582421992},{"f":83.33333333333333,"w":0.01423115989503759},{"f":87.5,"w":0.009045401820912955},{"f":91.66666666666667,"w":0.005514405493158846},{"f":95.83333333333333,"w":0.0032001739406647745},{"f":100,"w":0}],"top":0.05,"left":null,"right":-0.1},
      {"n":"c","halfVw":22.5,"scale":0.98,"rho":1.891924248866213,"stops":[{"f":0,"w":0.45018795132637024},{"f":4.166666666666667,"w":0.44659345721205074},{"f":8.333333333333334,"w":0.4359675707916419},{"f":12.5,"w":0.41877303272485733},{"f":16.666666666666668,"w":0.39572388678789133},{"f":20.833333333333332,"w":0.36780533132453763},{"f":25,"w":0.3361591622233391},{"f":29.166666666666668,"w":0.3020066283643245},{"f":33.333333333333336,"w":0.26660163203875215},{"f":37.5,"w":0.2311479076743126},{"f":41.666666666666664,"w":0.19673353061079973},{"f":45.833333333333336,"w":0.16429524496197703},{"f":50,"w":0.13454746082425115},{"f":54.166666666666664,"w":0.10797570909683898},{"f":58.333333333333336,"w":0.08484908472746608},{"f":62.5,"w":0.06523215537890792},{"f":66.66666666666667,"w":0.04901487007737157},{"f":70.83333333333333,"w":0.03595183153326308},{"f":75,"w":0.025725801242515438},{"f":79.16666666666667,"w":0.01792800201413531},{"f":83.33333333333333,"w":0.012141690123826246},{"f":87.5,"w":0.007967444631503883},{"f":91.66666666666667,"w":0.005043611512519409},{"f":95.83333333333333,"w":0.0030592484060131668},{"f":100,"w":0}],"top":0.45,"left":0.25,"right":null},
      {"n":"d","halfVw":22.5,"scale":0.98,"rho":1.891924248866213,"stops":[{"f":0,"w":0.45018795132637024},{"f":4.166666666666667,"w":0.44659345721205074},{"f":8.333333333333334,"w":0.4359675707916419},{"f":12.5,"w":0.41877303272485733},{"f":16.666666666666668,"w":0.39572388678789133},{"f":20.833333333333332,"w":0.36780533132453763},{"f":25,"w":0.3361591622233391},{"f":29.166666666666668,"w":0.3020066283643245},{"f":33.333333333333336,"w":0.26660163203875215},{"f":37.5,"w":0.2311479076743126},{"f":41.666666666666664,"w":0.19673353061079973},{"f":45.833333333333336,"w":0.16429524496197703},{"f":50,"w":0.13454746082425115},{"f":54.166666666666664,"w":0.10797570909683898},{"f":58.333333333333336,"w":0.08484908472746608},{"f":62.5,"w":0.06523215537890792},{"f":66.66666666666667,"w":0.04901487007737157},{"f":70.83333333333333,"w":0.03595183153326308},{"f":75,"w":0.025725801242515438},{"f":79.16666666666667,"w":0.01792800201413531},{"f":83.33333333333333,"w":0.012141690123826246},{"f":87.5,"w":0.007967444631503883},{"f":91.66666666666667,"w":0.005043611512519409},{"f":95.83333333333333,"w":0.0030592484060131668},{"f":100,"w":0}],"top":0.62,"left":-0.1,"right":null},
      {"n":"e","halfVw":22.5,"scale":0.98,"rho":1.891924248866213,"stops":[{"f":0,"w":0.45018795132637024},{"f":4.166666666666667,"w":0.44659345721205074},{"f":8.333333333333334,"w":0.4359675707916419},{"f":12.5,"w":0.41877303272485733},{"f":16.666666666666668,"w":0.39572388678789133},{"f":20.833333333333332,"w":0.36780533132453763},{"f":25,"w":0.3361591622233391},{"f":29.166666666666668,"w":0.3020066283643245},{"f":33.333333333333336,"w":0.26660163203875215},{"f":37.5,"w":0.2311479076743126},{"f":41.666666666666664,"w":0.19673353061079973},{"f":45.833333333333336,"w":0.16429524496197703},{"f":50,"w":0.13454746082425115},{"f":54.166666666666664,"w":0.10797570909683898},{"f":58.333333333333336,"w":0.08484908472746608},{"f":62.5,"w":0.06523215537890792},{"f":66.66666666666667,"w":0.04901487007737157},{"f":70.83333333333333,"w":0.03595183153326308},{"f":75,"w":0.025725801242515438},{"f":79.16666666666667,"w":0.01792800201413531},{"f":83.33333333333333,"w":0.012141690123826246},{"f":87.5,"w":0.007967444631503883},{"f":91.66666666666667,"w":0.005043611512519409},{"f":95.83333333333333,"w":0.0030592484060131668},{"f":100,"w":0}],"top":0.66,"left":null,"right":-0.08}
    ] }
  };
  const FIELD_VIEWPORTS = [[375,812],[768,1024],[1280,800],[1440,900],[1512,950],[1920,1080],[2560,1440],[3440,1440],[1024,1366]];
  const FIELD_GRID = 96;
  const linC = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lumY = (c) => 0.2126 * linC(c[0]) + 0.7152 * linC(c[1]) + 0.0722 * linC(c[2]);
  const lStarOfY = (y) => 116 * (y > 216 / 24389 ? Math.cbrt(y) : (24389 / 27 * y + 16) / 116) - 16;
  const lStar = (c) => lStarOfY(lumY(c));
  const overRgb = (fg, a, bg) => [0, 1, 2].map((i) => a * fg[i] + (1 - a) * bg[i]);
  function weightAt(stops, f) {
    // The stops are evenly spaced from 0 to 100 (lampStops), so the segment is found by division.
    if (f >= 100) return 0;
    const seg = 100 / (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(f / seg));
    const t = (f - stops[i].f) / (stops[i + 1].f - stops[i].f);
    return stops[i].w + t * (stops[i + 1].w - stops[i].w);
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
  /* GENERATED:LAMPWINDOW:END */

  const memo = new Map();
  const keyOf = (mode, lamps) => mode + '|' + Object.keys(lamps).filter((n) => lamps[n] && lamps[n].opacity > 0).sort()
    .map((n) => `${n}:${lamps[n].rgb.join(',')}@${lamps[n].opacity}`).join(';');
  function* builtWorstSteps(mode, lamps) {
    const key = keyOf(mode, lamps);
    if (!memo.has(key)) {
      const w = yield* fieldWorstSteps(WINDOW_DATA[mode], mode, lamps);
      if (memo.size > 200) memo.clear();
      memo.set(key, w);
    }
    const w = memo.get(key);
    return { ...w, rgb: w.rgb.slice(), peaks: { ...w.peaks } };
  }
  const builtWorst = (mode, lamps) => { const it = builtWorstSteps(mode, lamps); let s; while (!(s = it.next()).done); return s.value; };
  const BUILT_WINDOW = { light: WINDOW_DATA.limit.light, dark: WINDOW_DATA.limit.dark, worst: builtWorst, worstSteps: builtWorstSteps };
  // One look at the window, as a generator when the limits have one.
  function* worstVia(limits, mode, lamps) { return limits.worstSteps ? yield* limits.worstSteps(mode, lamps) : limits.worst(mode, lamps); }

  /**
   * Lowers the opacity of lamps, 0.01 at a time, until the pair's worst point is inside the window. Each step takes the lamp whose 0.01 helps
   * the worst point most (ties go to the earlier lamp), so only lamps that meet at the worst point move, by the smallest change this
   * rule finds. recs: the mode's lamps ({ n, rgb, opacity, from }); lamps: the same as fieldWorst reads them (kept in step).
   */
  function* holdWindow(mode, recs, lamps, limits, notes) {
    const light = mode === 'light';
    const limit = light ? limits.light : limits.dark;
    const outside = (L) => (light ? L < limit - 1e-9 : L > limit + 1e-9);
    const score = (L) => (light ? L : -L);
    let now = yield* worstVia(limits, mode, lamps);
    for (let guard = 0; outside(now.L) && guard < 600; guard++) {
      let best = null;
      for (const r of recs) {
        const op = Math.round((r.opacity - 0.01) * 100) / 100;
        if (op < 0.01) continue;
        const w = yield* worstVia(limits, mode, { ...lamps, [r.n]: { rgb: r.rgb, opacity: op } });
        if (!best || score(w.L) > score(best.w.L) + 1e-12) best = { r, op, w };
      }
      if (!best || score(best.w.L) <= score(now.L) + 1e-12) break;
      best.r.opacity = best.op;
      lamps[best.r.n] = { rgb: best.r.rgb, opacity: best.op };
      now = best.w;
    }
    const moved = recs.filter((r) => r.opacity < r.from);
    if (outside(now.L)) notes.push(`the pair reaches L* ${now.L.toFixed(2)} in ${mode}, outside the window of L* ${light ? '>= ' : '<= '}${limit}, and lowering its lamps does not bring it in`);
    if (moved.length) {
      notes.push(`${mode}: to stay inside the window of L* ${light ? '>= ' : '<= '}${limit} where lamps overlap (the plain lamps have no guard), ` + moved.map((r) => `lamp ${r.n.toUpperCase()} is lowered from opacity ${r.from} to ${r.opacity}`).join(', ') + `; the worst point is L* ${now.L.toFixed(2)}`);
    }
  }

  const hex8 = (rgb) => '#' + rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');

  /** A palette as colour triples (0 to 1), or a thrown Error naming what is wrong. */
  function parseColours(list, where) {
    const entries = Array.isArray(list) ? list : FIT.splitColours(String(list));
    const colours = entries.map((entry) => {
      const rgb = Array.isArray(entry) ? entry : FIT.parseHex(entry);
      if (!rgb || rgb.length !== 3 || rgb.some((v) => !Number.isFinite(v))) {
        throw new Error(`${where}: "${entry}" is not a hex colour; palette_lamps.js reads #RGB or #RRGGBB (write rgb(), oklch() and names as hex)`);
      }
      return rgb;
    });
    if (colours.length < 2) throw new Error(`${where}: a palette is two to ten colours; ${colours.length} given (a one-colour palette is not ruled, and the engine treats it as none)`);
    if (colours.length > 10) throw new Error(`${where}: a palette is two to ten colours; ${colours.length} given`);
    return colours;
  }

  /**
   * The pair for a palette.
   *   palette  a comma list, an array, or { light, dark } of either (a var() colour can differ by mode: resolve it per mode first)
   *   options  builtIn ('light' | 'dark'), strength ({ light, dark }: the page's data-field-strength per mode), canvas ({ light, dark }
   *            as 0..255 triples), fit (1; 0 draws the colours raw), system (lamp_strength.js's geometry; build.js passes the one it
   *            builds from tokens.json)
   * Returns { light, dark, notes, given, lit, css }; light and dark each { lamps, strength } where a lamp is { n, lit, colour, opacity, fitted,
   * peak, drawn, plain, clipped, raised, short, limit } (hex strings; limit is the own strength above which a raised lamp stops short).
   */
  function* pairSteps(palette, { builtIn = 'light', strength = {}, canvas = null, fit = 1, system = LAMP.SYSTEM, limits } = {}) {
    if (!system) throw new Error('palette_lamps.js has no system geometry: run node build.js');
    const perMode = palette && typeof palette === 'object' && !Array.isArray(palette) && (palette.light || palette.dark) ? palette : { light: palette, dark: palette };
    const window = limits === undefined ? BUILT_WINDOW : limits;
    const out = { notes: [] };
    const asLamps = { light: {}, dark: {} };
    let given = 0;
    for (const mode of MODES) {
      const dark = mode === 'dark';
      const cols = parseColours(perMode[mode] ?? perMode.light ?? perMode.dark, `${mode} palette`);
      given = cols.length;
      const ground = ((canvas && canvas[mode]) || system.modes[mode].canvas).map((v) => v / 255);
      const fitted = fit ? FIT.fitPalette(cols, dark, FIT.normalFit, FIT.fitContextFor(ground, dark)) : cols;
      const lit = Math.min(fitted.length, MAX_LAMPS);
      const peaks = FIT.paletteLampPeaks(fitted, ground, dark, lit, fit);
      const blend = dark ? Math.max : Math.min;
      const recs = [];
      for (let k = 0; k < lit; k++) {
        const weight = system.modes[mode].lamps[k].stops[0];
        // What the plain lamps can reach: the drawn peak, held to the canvas's side by the same per-channel blend the layers use.
        const target = peaks[k].drawn.map((v, c) => blend(v, ground[c]));
        const need = (op) => target.map((t, c) => 255 * (ground[c] + (t - ground[c]) / (weight * op)));
        const inside = (rgb) => rgb.every((v) => v >= -0.5 && v <= 255.5);
        let step = Math.round(BASE_OPACITY * 100);
        while (step < 100 && !inside(need(step / 100))) step++;
        const opacity = step / 100;
        const rgb = need(opacity).map((v) => Math.round(Math.min(255, Math.max(0, v))));
        recs.push({ k, n: KEYS[k], weight, rgb, opacity, from: opacity, short: !inside(need(opacity)) });
        asLamps[mode][KEYS[k]] = { rgb, opacity };
      }
      // The window (DECISIONS 110): the plain CSS has no overlap guard, so a pair that reaches outside the window is lowered until it does not.
      if (window) yield* holdWindow(mode, recs, asLamps[mode], window, out.notes);
      const lamps = KEYS.map((n, k) => {
        if (k >= lit) return { n, lit: false, colour: null, opacity: 0 };
        const r = recs[k];
        const plain = r.rgb.map((v, c) => blend(ground[c] + r.weight * r.opacity * (v / 255 - ground[c]), ground[c]) * 255);
        return {
          n, lit: true, colour: hex8(r.rgb), opacity: r.opacity, fitted: FIT.hexOf(fitted[k]), peak: FIT.hexOf(peaks[k].peak), drawn: FIT.hexOf(peaks[k].drawn),
          plain: hex8(plain), clipped: peaks[k].clipped, raised: r.opacity > BASE_OPACITY, short: r.short,
          limit: r.opacity > BASE_OPACITY ? Math.round(100 / r.opacity) / 100 : null, held: r.opacity < r.from ? { from: r.from, to: r.opacity } : null,
        };
      });
      out[mode] = { lamps };
      out.lit = lit;
    }
    out.given = given;
    yield; // the strength below draws the lamps once at the engine's frame: its own piece of work
    const found = LAMP.strengthFor(asLamps, { builtIn, strength, canvas, system });
    for (const mode of MODES) out[mode].strength = found[mode];
    out.follow = found.follow;
    out.reason = found.reason;
    if (given > MAX_LAMPS) out.notes.push(`Vellum: this look draws up to ${MAX_LAMPS} colours; the palette has ${given}, so colours ${MAX_LAMPS + 1} to ${given} are not drawn.`);
    for (const mode of MODES) {
      for (const l of out[mode].lamps) {
        if (l.raised) out.notes.push(`lamp ${l.n.toUpperCase()} in ${mode} is written at opacity ${l.opacity} (its colour needs more than ${BASE_OPACITY}); it stops short of the engine above its own strength ${l.limit}${l.short ? ', and even at opacity 1 its colour is outside sRGB, so the plain lamp is paler than the engine' : ''}`);
        else if (l.short) out.notes.push(`lamp ${l.n.toUpperCase()} in ${mode}: its colour is outside sRGB even at opacity 1, so the plain lamp is paler than the engine`);
      }
    }
    out.css = cssOf(out);
    return out;
  }
  /** The pair for a palette, all at once (pairSteps run to the end). */
  function pairFor(palette, options) {
    const steps = pairSteps(palette, options);
    let step;
    while (!(step = steps.next()).done);
    return step.value;
  }

  const MARKER_COMMENT = '/* Vellum background settings: from Copy settings or palette_lamps.js. Replace the whole pair. */';

  function blockOf(selector, data, indent = '') {
    const lines = ['--lamp-set: palette;'];
    const lit = data.lamps.filter((l) => l.lit);
    for (const l of lit) lines.push(`--lamp-${l.n}-color: ${l.colour}; --lamp-${l.n}-opacity: ${l.opacity};`);
    const off = data.lamps.filter((l) => !l.lit).map((l) => `--lamp-${l.n}-opacity: 0;`);
    if (off.length) lines.push(off.join(' '));
    lines.push(`--lamp-strength: ${data.strength};`);
    return `${indent}${selector} {\n${lines.map((l) => indent + '  ' + l).join('\n')}\n${indent}}`;
  }

  // Dark's rule sits in @media screen, as every dark rule of a page does (GRAMMAR 2.11: paper prints as light).
  function cssOf(pair) {
    return [MARKER_COMMENT, blockOf(':root, [data-theme="light"]', pair.light),
      '@media screen {', blockOf('[data-theme="dark"]', pair.dark, '  '), '}'].join('\n') + '\n';
  }

  const api = { pairFor, pairSteps, parseColours, cssOf, windowOf, KEYS, MARKER_COMMENT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VellumPaletteLamps = api;

  /* ------------------------------------------------------------------ CLI */
  if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
    const args = process.argv.slice(2);
    const value = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
    const usage = () => {
      console.error('usage: node palette_lamps.js --palette "#c1121f, #f4a261, #2a9d8f" [--palette-dark "..."] [--built-in dark]');
      console.error('       [--strength-light N] [--strength-dark N] [--no-fit]');
      console.error('The pair of CSS rules the plain lamps need for that palette, on stdout; notes on stderr. Colours are hex.');
      process.exit(1);
    };
    const number = (flag) => {
      const v = value(flag);
      if (v === undefined) return undefined;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 2) { console.error(`${flag} must be a number from 0 to 2`); process.exit(1); }
      return n;
    };
    const first = value('--palette');
    if (first === undefined) usage();
    const builtIn = value('--built-in') || 'light';
    if (!/^(light|dark)$/.test(builtIn)) usage();
    const darkList = value('--palette-dark');
    try {
      const pair = pairFor(darkList === undefined ? first : { light: first, dark: darkList },
        { builtIn, strength: { light: number('--strength-light'), dark: number('--strength-dark') }, fit: args.includes('--no-fit') ? 0 : 1 });
      for (const note of pair.notes) console.error(note);
      process.stdout.write(pair.css);
    } catch (e) {
      console.error(e.message);
      process.exit(1);
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
