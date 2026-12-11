// Provenance: own
VellumField.register({
  name: 'drift',
  label: 'Drift',
  technique: 'Gaussian radial glows trace small elliptical paths and gently change size.',
  // Light is drawn at 1; dark follows it automatically, as for every look (field.js, autoRule; DECISIONS 093).
  strength: 1,
  // Overlapping lamps take the strongest per channel, as Today's page does (see the frame's FIELD_STACK).
  stack: true,
  // Draws lamps D and E as well (DECISIONS 079): fieldMore below. With one to five lamps lit it still equals Today.
  lamps: 5,
  options: {
    driftAmount: { min: 0, max: 2, default: 1 },
    softness: { min: 0.75, max: 1.25, default: 1 },
  },
  glsl: `
    // Each lamp's falloff, in units of its reach: exp(-(a r^2 + b r^4 + c r^6)). The coefficients are least-squares fitted to
    // the 24 stops of the shipped lamp gradients (DECISIONS 064), one row per lamp slot and mode, so a still Drift at
    // strength 1 follows Today's lamps to under 0.2 percent of a lamp's peak. A single Gaussian (the first Drift) ran up to
    // 2 percent off, and in the tail of each lamp it was too wide. Dark is a different fit because dark lamps are shaped a
    // little differently (the page's own gradient is, too); darkMode only picks the row, never a colour.
    vec3 driftShape(float slot) {
      vec3 light = slot < 0.5 ? vec3(4.094, 1.502, 0.261)
                 : (slot < 1.5 ? vec3(4.327, 1.230, 0.044) : vec3(4.582, 0.657, 0.122));
      vec3 dark = slot < 0.5 ? vec3(4.019, 1.509, 0.298)
                : (slot < 1.5 ? vec3(4.345, 1.327, 0.065) : vec3(4.635, 0.743, 0.120));
      return mix(light, dark, darkMode);
    }

    // Slots 3 and 4 (lamps D and E) are the size and softness of lamp C, so they take its row.
    // One lamp per call, with constant indices at the call sites. A loop that writes
    // w[i] or reads lampPos[i] is rejected by ANGLE's Direct3D 11 translation.
    float driftGlow(vec2 p, float t, vec2 home, float radius, float slot) {
      float direction = slot * 2.4 + seed * 0.01;
      float angle = t * (0.12 + 0.017 * slot);
      vec2 orbit = vec2(0.044 * sin(angle), 0.028 * (1.0 - cos(angle)));
      vec2 center = home + rot(direction) * orbit * radius * driftAmount;
      float pulse = 1.0 + 0.036 * sin(angle) * driftAmount;
      float r = length(p - center) / max(radius * pulse * softness, 0.00001);
      float r2 = r * r;
      vec3 k = driftShape(slot);
      return exp(-(k.x * r2 + k.y * r2 * r2 + k.z * r2 * r2 * r2)) * (1.0 - smoothstep(0.95, 1.0, r));
    }

    vec3 field(vec2 uv, vec2 p, float t) {
      return vec3(driftGlow(p, t, lampPos[0], lampRad[0], 0.0),
                  driftGlow(p, t, lampPos[1], lampRad[1], 1.0),
                  driftGlow(p, t, lampPos[2], lampRad[2], 2.0));
    }

    // Lamps D and E, by constant index as above.
    vec2 fieldMore(vec2 uv, vec2 p, float t) {
      return vec2(driftGlow(p, t, lampPos[3], lampRad[3], 3.0),
                  driftGlow(p, t, lampPos[4], lampRad[4], 4.0));
    }
  `,
});
