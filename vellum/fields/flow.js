// Provenance: own
// Flow: a palette style (up to ten colours), written for Vellum's frame (DECISIONS 096).
//
// One soft sheet of colour and canvas is folded over itself. Three wave shears and two wandering hooks move the sheet without squeezing or
// stretching its area, so the colours sweep, hook and narrow to ribbons, and the plain canvas folds in between them. On the unfolded sheet
// the colours lie side by side in bands, so a pixel only ever mixes two neighbours and ten colours never turn to mud.
//
// Every stop is read by its constant index (fieldStop[0] ... fieldStop[10]); reading the array with a variable index is what Direct3D 11
// rejected before.
VellumField.register({
  name: 'flow',
  label: 'Flow',
  technique: 'One soft sheet of colour and canvas folds slowly over itself, so the colours sweep, hook and narrow to ribbons.',
  kind: 'palette',
  highp: true,
  // The default strength of each mode: light is full. Dark follows light automatically, as for every look: the frame draws a tiny hidden
  // picture of this style in each mode and picks the strength at which dark looks about as colourful as light (DECISIONS 090, 093; the rule
  // and its numbers live in field.js, autoRule). The numbers below are what dark uses when that cannot be worked out (the page's other mode
  // cannot be read or measured): 0.55 when the page uses its own colours and 0.3 when it supplies a palette. A page built in dark
  // (data-field-built-in="dark") draws dark at 1 and light follows. A strength from the page, for both modes or for one, wins.
  strength: { light: 1, dark: { pageColours: 0.55, suppliedPalette: 0.3 } },
  options: {
    // How large the folds are: 0 small, 1 large.
    scale: { min: 0, max: 1, default: 0.5 },
    // How deeply the sheet folds: 0 is nearly flat bands.
    warp: { min: 0, max: 1, default: 0.6 },
    // Extra turn in the two hooks.
    swirl: { min: 0, max: 1, default: 0.1 },
  },
  glsl: `
    // Constant-index stop lookup (Direct3D 11 / ANGLE forbids variable indexing).
    vec3 flowStopAt(float k) {
      if (k < 0.5) return fieldStop[0];
      if (k < 1.5) return fieldStop[1];
      if (k < 2.5) return fieldStop[2];
      if (k < 3.5) return fieldStop[3];
      if (k < 4.5) return fieldStop[4];
      if (k < 5.5) return fieldStop[5];
      if (k < 6.5) return fieldStop[6];
      if (k < 7.5) return fieldStop[7];
      if (k < 8.5) return fieldStop[8];
      if (k < 9.5) return fieldStop[9];
      return fieldStop[10];
    }

    // Harmonious bijection on {0..count-1} that interleaves light/dark and
    // nearby hues (evens then odds for 4..10 stops) so neighbouring bands have
    // rich tonal contrast without pairing opposite complements into mud.
    float flowPerm(float slot, float count) {
      if (count < 3.5) return slot;
      float halfCount = floor((count + 1.0) * 0.5);
      return slot < halfCount - 0.5 ? slot * 2.0 : (slot - halfCount) * 2.0 + 1.0;
    }

    // Exact area-preserving wave shear along the axis perpendicular to dir.
    vec2 flowShear(vec2 q, float angle, float freq, float amp, float phase) {
      vec2 dir = vec2(cos(angle), sin(angle));
      vec2 perp = vec2(-dir.y, dir.x);
      return q + amp * sin(dot(dir, q) * freq + phase) * perp;
    }

    // Exact area-preserving broad rotational hook around a wandering pivot.
    vec2 flowHook(vec2 q, vec2 pivot, float radius, float strength) {
      vec2 d = q - pivot;
      float ang = strength * exp(-dot(d, d) / (radius * radius));
      return pivot + rot(ang) * d;
    }

    // Wrap a time offset to one turn, so a page left open for days keeps its precision (the maths is unchanged).
    float flowTurn(float x) {
      return mod(x, 6.2831853);
    }

    vec3 field(vec2 uv, vec2 p, float t) {
      // The 0.5 is the pace Flow's picture was chosen at (DECISIONS 093); the engine's one speed dial now drives t for every look (DECISIONS 106).
      float tau = t * 0.5 * 0.90;
      float sd = mod(seed, 997.0) * 0.0618034;

      // Aspect-corrected centered coordinates scaled by the area size dial.
      float aspect = p.x / max(uv.x, 0.00001); // p is uv with x times the page's aspect
      vec2 pc = p - vec2(0.5 * aspect, 0.5);
      float area = exp((scale - 0.5) * 0.95);
      vec2 q = pc / area;

      // Smoothly dial folding amplitude from calm (warp = 0) to deep liquid folds (warp = 1).
      float wNorm = warp / 0.6;
      // Softly compress extreme warp above default so warp = 1 stays silky, never pinched.
      float wEff = wNorm / (1.0 + 0.18 * max(wNorm - 1.0, 0.0));

      // Stage 1: Broad sweeping S-fold across the page.
      float a1 = 0.42 + sd * 1.13 + flowTurn(tau * 0.104);
      q = flowShear(q, a1, 2.05, 0.64 * wEff, flowTurn(tau * 0.49) + sd * 2.1);

      // Stage 2: Broad wandering fluid hook (bends and narrows sweeping bodies into ribbons).
      vec2 piv1 = vec2(
        0.54 * sin(flowTurn(tau * 0.29) + sd * 1.7 + 0.5),
        0.35 * cos(flowTurn(tau * 0.22) + sd * 2.3 + 1.2)
      );
      float hook1 = (1.88 * wEff + 1.35 * swirl) * (0.82 + 0.18 * sin(flowTurn(tau * 0.19) + sd));
      q = flowHook(q, piv1, 0.66, hook1);

      // Stage 3: Cross-axis fold (folds pale canvas and colour arms over one another).
      float a2 = a1 + 1.28 + 0.34 * sin(flowTurn(tau * 0.13) + sd * 0.9);
      q = flowShear(q, a2, 2.48, 0.52 * wEff, flowTurn(-tau * 0.44) + sd * 1.5 + 1.8);

      // Stage 4: Counter-hook and gentle sculpting fold (narrows into soft ribbons, opens into pools).
      vec2 piv2 = vec2(
        -0.56 * cos(flowTurn(tau * 0.25) + sd * 0.8 + 2.1),
        -0.37 * sin(flowTurn(tau * 0.20) + sd * 1.9 + 0.4)
      );
      float hook2 = -(1.46 * wEff + 1.15 * swirl) * (0.80 + 0.20 * cos(flowTurn(tau * 0.16) + sd * 1.4));
      q = flowHook(q, piv2, 0.70, hook2);

      float a3 = a2 + 1.10 + 0.22 * cos(flowTurn(tau * 0.12) + sd * 1.3);
      q = flowShear(q, a3, 2.85, 0.16 * wEff, flowTurn(tau * 0.35) + sd * 2.7 + 3.4);

      // Stop 0 is the canvas; the rest are the colours. s0 is the canvas's share of the page, 0 to 1.
      float s0 = clamp(fieldShare[0] / max(fieldCount, 1.0), 0.0, 1.0);
      float colourCount = max(fieldCount - 1.0, 1.0);

      // Slowly rotating material frame for the unfolded colour-and-canvas sheet.
      float sheetAng = 0.28 + sd * 0.7 + flowTurn(tau * 0.058);
      vec2 m = rot(sheetAng) * q;

      // Colour-band coordinate runs across the sweeping fold arms so 3-5 neighbouring
      // stops glide cleanly beside each other on 4- and 10-colour palettes without mud.
      float tK = clamp((colourCount - 2.0) / 8.0, 0.0, 1.0);
      float sK = sqrt(tK);
      float bandFreq = mix(0.94, 3.15, sK);
      float bandRate = mix(0.13, 0.58, sK);
      float bandAxis = dot(m, vec2(0.84, -0.54));
      float bandCross = dot(m, vec2(0.54, 0.84));
      float bandCoord = bandAxis * bandFreq
                      + 0.38 * sin(bandCross * 1.45 + flowTurn(tau * 0.28) + sd * 1.3)
                      + mod(tau * bandRate, colourCount) + sd * 2.5;

      // Blend only the two adjacent interleaved stops along the band (never averages distant stops -> no mud).
      float wrapped = mod(bandCoord, colourCount);
      if (wrapped < 0.0) wrapped += colourCount;
      if (wrapped >= colourCount) wrapped = 0.0;
      float sA = floor(wrapped);
      float sB = mod(sA + 1.0, colourCount);
      float f = wrapped - sA;
      float edgePad = colourCount < 2.5 ? 0.25 : 0.16;
      float mixF = smoothstep(edgePad, 1.0 - edgePad, f);

      vec3 stopA = flowStopAt(1.0 + flowPerm(sA, colourCount));
      vec3 stopB = flowStopAt(1.0 + flowPerm(sB, colourCount));
      vec3 bandColor = mix(stopA, stopB, mixF);

      // Pale canvas folded in the exact same deformed space m:
      // Skewed wave (theta + 0.52 sin(theta)) creates one fairly quick soft folded edge
      // and one long, airy fade on the opposite side of every fold.
      float canvasPhase = dot(m, vec2(2.38, 2.58))
                        + 0.46 * sin(dot(m, vec2(-1.60, 1.30)) + flowTurn(tau * 0.27) + sd)
                        - flowTurn(tau * 0.32) + sd * 3.1;
      float skewed = canvasPhase + 0.52 * sin(canvasPhase);
      float wave = 0.5 + 0.5 * sin(skewed);

      // Calibrate visible canvas share from fieldShare[0] (light s0=0.70 -> ~48-55% colour,
      // dark s0=0.85 -> calmer ~32-40% colour; s0=0 -> full colour, s0=1 -> pure canvas).
      float colourBudget = 1.0 - s0;
      float cut = mix(-0.14, 0.74, s0);
      float lo = cut - 0.16;
      float hi = cut + 0.30;
      float ink = smoothstep(lo, hi, wave) * smoothstep(0.0, 0.05, colourBudget);
      // A share of 0 asks for no canvas at all, so the troughs fill in as s0 approaches 0.
      ink = mix(1.0, ink, smoothstep(0.0, 0.05, s0));

      return mix(fieldStop[0], bandColor, clamp(ink, 0.0, 1.0));
    }
  `,
});
