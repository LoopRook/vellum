#!/usr/bin/env node
/**
 * Vellum — system validator and evidence generator.
 *
 * Does not assert that the system is consistent; it measures it, writes the
 * measurements to VERIFICATION.md, and exits non-zero if any check fails.
 *
 *   1. Structure     — every card and example in the manifest exists and is marked
 *   2. Token coverage— every semantic role has a light AND a dark value
 *   3. Reference     — no token used-but-undefined, none defined-but-unused
 *   4. Drift         — tokens.json <-> styles.css <-> _ds_manifest.json <-> @dsCard
 *   5. Naming        — no retired name survives anywhere in the system
 *   6. Grammar       — mechanically checkable invariants from GRAMMAR.md
 *   7. Convention    — kebab-case custom properties, derivable from token paths
 *
 * Usage: node validate_system.js [--no-report]
 *
 * --no-report runs every check and exits the same way, but does not rewrite
 * VERIFICATION.md. The pre-commit hook and CI use it: they gate a commit, and a
 * gate that dirties the tree it is checking leaves an unstaged file behind.
 *
 * Neither the hook nor CI runs build.js first. Building before validating would
 * regenerate the outputs and make check 4t pass by construction.
 */

const fs = require('fs');
const path = require('path');

const DS = __dirname;
// The repository root, or the download's root: in a public copy the system sits in <download>/vellum, and nothing outside
// the download is read or written (DECISIONS 096). In the source repository it sits in <repo>/systems/vellum.
const REPO = path.basename(path.dirname(DS)) === 'systems' && fs.existsSync(path.join(path.dirname(DS), 'spec')) ? path.resolve(DS, '..', '..') : path.resolve(DS, '..');
const MODE_EXT = 'design.vellum.mode';

const manifestPath = path.join(DS, '_ds_manifest.json');
const themePath = path.join(DS, 'theme.json');
const stylesPath = path.join(DS, 'styles.css');
const tokensPath = path.join(DS, '..', 'spec', 'tokens.json');
const reportPath = path.join(DS, 'VERIFICATION.md');

const errors = [];
const warnings = [];
const out = [];

const rel = (p) => path.relative(DS, p).replace(/\\/g, '/');
const keys = (o) => Object.keys(o).filter((k) => !k.startsWith('$'));
const isToken = (v) => v && typeof v === 'object' && !Array.isArray(v) && '$value' in v;
const fail = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

/* ------------------------------------------------------------ collect files */

const sourceFiles = [];
const walkInto = (dir) => {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    // fields/extra/ holds looks the user added; the validator leaves it alone (DECISIONS 096).
    if (e.isDirectory()) { if (p !== path.join(DS, 'fields', 'extra')) walkInto(p); }
    else if (/\.(html|css|js|json|md)$/.test(e.name)) sourceFiles.push(p);
  }
};
walkInto(DS);

/*
 * Consumer sites are held to the same grammar as the system.
 *
 * They were outside the walk until RC6, which is how the acceptance test came
 * to cite `semantic.mesh` — retired in RC4 — and how two of the three test
 * sites ended up lit by Vellum's own palette. A rule nothing checks on the
 * artifacts built from the system is a rule that only applies to the manual.
 *
 * Token-level checks stay system-only; there are no tokens out here to check.
 */
const IMPLEMENTATIONS = path.join(REPO, 'implementations');
const implFiles = [];
{
  const before = sourceFiles.length;
  walkInto(IMPLEMENTATIONS);
  for (let i = before; i < sourceFiles.length; i++) implFiles.push(sourceFiles[i]);
}

// examples/ is already inside DS, so walkInto(DS) above already walked it —
// walking it again here would double-add every example file. Filter instead.
const EXAMPLES = path.join(DS, 'examples');
// Two examples are whole sites in their own brand: they declare a brand, lamps and statuses, so
// they are held to the consumer-site checks as well (DECISIONS 077). They stay in the examples
// list for everything an example is held to, and join implFiles, which the site checks read.
const SITE_EXAMPLES = ['field-notes', 'store'];
for (const p of sourceFiles) {
  if (SITE_EXAMPLES.some((d) => p.startsWith(path.join(EXAMPLES, d) + path.sep)) && !implFiles.includes(p)) implFiles.push(p);
}
const exampleFiles = sourceFiles.filter((p) => p.startsWith(EXAMPLES + path.sep));

const styleFiles = sourceFiles.filter((p) => /\.(html|css)$/.test(p));

/* ------------------------------------------------------------------ inputs */

// Every check below reads these three. If one cannot be read there is nothing to
// check, so this stops here and says which file and why. It used to throw a bare
// stack trace from this line — loud, but not a diagnosis. DECISIONS 018.
const readInput = (p, parse) => {
  try {
    const text = fs.readFileSync(p, 'utf8');
    return parse ? JSON.parse(text) : text;
  } catch (e) {
    console.error(`\x1b[31m✖ VALIDATION FAILED — cannot read ${rel(p)}, so no check could run: ${e.message}\x1b[0m`);
    process.exit(1);
  }
};
const tokens = readInput(tokensPath, true);
const manifest = readInput(manifestPath, true);
const css = readInput(stylesPath, false);

function flatten(tree) {
  const flat = {};
  (function walk(node, prefix, inherited) {
    const type = node.$type || inherited;
    for (const k of keys(node)) {
      const v = node[k];
      const p = prefix ? `${prefix}.${k}` : k;
      if (isToken(v)) flat[p] = { ...v, $type: v.$type || type };
      else if (v && typeof v === 'object') walk(v, p, type);
    }
  })(tree, '', undefined);
  return flat;
}
const flat = flatten(tokens);

// DECISIONS 076. A role that carries design.vellum.solve ships what build.js solves from its
// seed, not the seed itself. Every check below reads what ships, so the solved values take the
// seeds' place here, once, from the same solver the build runs. A solve that cannot be made
// fails here; the build refuses it too.
const BUILD = require(path.join(DS, 'build.js'));
let SOLVED = {};
try {
  SOLVED = BUILD.solveRoles(tokens, BUILD.flatten(tokens));
} catch (e) {
  fail(`SOLVED ROLES — ${e.message.replace(/\s*\n\s*/g, ' ')} (DECISIONS 076)`);
}
for (const [p, s] of Object.entries(SOLVED)) {
  const ext = { ...(flat[p].$extensions || {}) };
  ext[MODE_EXT] = { ...(ext[MODE_EXT] || {}), dark: s.dark };
  flat[p] = { ...flat[p], $value: s.light, $extensions: ext };
}
// The tinted state pill's wash, as the solve names it (design.vellum.solve.on.alpha on each
// status-*-fg), so 4f, 4f-lamps and the build read one number. Every status shares it, and the
// .tag-status rule in styles.css is held to it (check 4f-tint, below).
const PILL_TINT = (() => {
  const alphas = new Set(Object.entries(SOLVED)
    .filter(([p, s]) => /^semantic\.color\.status-[a-z]+-fg$/.test(p) && s.on && typeof s.on.alpha === 'number')
    .map(([, s]) => s.on.alpha));
  if (alphas.size !== 1) {
    fail(`SOLVED ROLES — the status-*-fg solves name ${alphas.size ? [...alphas].join(', ') : 'no'} tint alpha(s); every status is laid on one tint, so they name one (design.vellum.solve.on.alpha, DECISIONS 076)`);
  }
  return alphas.size ? Math.max(...alphas) : 1;
})();

function cssName(tokenPath) {
  const parts = tokenPath.split('.');
  parts.shift();
  return `--${parts.join('-')}`;
}

function resolve(raw, seen = []) {
  if (typeof raw !== 'string' || !raw.startsWith('{') || !raw.endsWith('}')) return raw;
  const ref = raw.slice(1, -1);
  if (seen.includes(ref)) return '<circular>';
  return flat[ref] ? resolve(flat[ref].$value, [...seen, ref]) : '<dangling>';
}

/* ============================================ 1. STRUCTURE ================ */

out.push('## 1. Structure\n');
out.push('| Kind | Name | Path | Marker |');
out.push('| :--- | :--- | :--- | :--- |');

for (const card of manifest.cards) {
  const p = path.join(DS, card.path);
  if (!fs.existsSync(p)) {
    fail(`Card file missing: ${card.path}`);
    out.push(`| Card | ${card.name} | \`${card.path}\` | **FILE MISSING** |`);
    continue;
  }
  const marked = fs.readFileSync(p, 'utf8').includes('@dsCard');
  if (!marked) fail(`Card missing @dsCard marker: ${card.path}`);
  out.push(`| Card | ${card.name} | \`${card.path}\` | ${marked ? 'ok' : '**NO @dsCard**'} |`);
}
for (const ex of manifest.examples) {
  const p = path.join(DS, ex.entryPath);
  if (!fs.existsSync(p)) {
    fail(`Example entry missing: ${ex.entryPath}`);
    out.push(`| Example | ${ex.name} | \`${ex.entryPath}\` | **FILE MISSING** |`);
    continue;
  }
  const src = fs.readFileSync(p, 'utf8');
  const marked = src.includes('@dsExample');
  if (!marked) fail(`Example missing @dsExample marker: ${ex.entryPath}`);

  /* GRAMMAR 2.12 — an example is either RESPONSIVE or a declared FIXED-VIEWPORT
     format. There is no third state, and neither may be silent: an example with
     no breakpoints and no minWidth is simply broken on a phone, which is how the
     deck sat unnoticed. */
  const hasBreakpoint = /@media[^{]*max-width/.test(src);
  let reach;
  if (ex.minWidth) {
    reach = `fixed ≥${ex.minWidth}px`;
    if (hasBreakpoint) {
      fail(`Example declares minWidth but also carries max-width breakpoints — ` +
        `pick one: ${ex.entryPath}`);
      reach = '**BOTH**';
    }
  } else if (hasBreakpoint) {
    reach = 'responsive';
  } else {
    fail(`Example is neither responsive nor declared fixed-viewport: ${ex.entryPath} ` +
      `— add a max-width breakpoint, or minWidth="…" to its @dsExample marker (GRAMMAR §2.12)`);
    reach = '**NEITHER**';
  }

  out.push(`| Example | ${ex.name} | \`${ex.entryPath}\` | ${marked ? reach : '**NO @dsExample**'} |`);
}
out.push(`\n${manifest.cards.length} cards, ${manifest.examples.length} examples.\n`);

/* ============================================ 2. TOKEN COVERAGE =========== */

const DUAL = ['semantic.color.', 'semantic.elevation.', 'semantic.lamp.'];
const isDual = (p) => DUAL.some((g) => p.startsWith(g));
const semanticPaths = Object.keys(flat).filter((p) => p.startsWith('semantic.'));

/*
 * Which files consume each custom property.
 *
 * Two forms count. A static `var(--x)` is the obvious one. But the foundation
 * cards now render swatches and scales by importing tokens.generated.js and
 * naming tokens as strings — `LIGHT['--color-neutral-500']`, `var(${n})`. Those are
 * real consumers, and counting only the static form would under-report exactly
 * the cards that were fixed to stop hardcoding values.
 */
const usedBy = new Map();
const addUse = (name, file) => {
  // A trailing hyphen means this is a group prefix being used for string matching
  // (e.g. n.replace('--radius-', '')), not a reference to a token.
  if (name.endsWith('-')) return;
  if (!usedBy.has(name)) usedBy.set(name, new Set());
  usedBy.get(name).add(rel(file));
};

for (const file of styleFiles) {
  const text = fs.readFileSync(file, 'utf8');
  for (const m of text.matchAll(/var\((--[a-z0-9-]+)/g)) addUse(m[1], file);
  // Dynamic reference: a token named as a quoted string inside a module script.
  if (text.includes("from '../tokens.generated.js'") || text.includes('tokens.generated.js')) {
    for (const m of text.matchAll(/['"`](--[a-z0-9-]+)['"`]/g)) addUse(m[1], file);
    // Ramp families enumerated by regex rather than listed literally.
    for (const m of text.matchAll(/--color-\(?([a-z|]+)\)?-\\d/g)) {
      for (const family of m[1].split('|')) {
        Object.keys(flat)
          .filter((p) => p.startsWith(`primitive.color.${family}.`))
          .forEach((p) => addUse(cssName(p), file));
      }
    }
    // Groups discovered by token PATH rather than by name — the colour card walks
    // META looking for `primitive.color.*`, so it consumes every ramp step without
    // ever writing one of their names down.
    for (const m of text.matchAll(/['"`]((?:primitive|semantic)\.[a-z-]+)['"`]/g)) {
      Object.keys(flat)
        .filter((p) => p.startsWith(m[1] + '.'))
        .forEach((p) => addUse(cssName(p), file));
    }
    for (const m of text.matchAll(/parts\[1\] !== '([a-z-]+)'/g)) {
      Object.keys(flat)
        .filter((p) => p.startsWith(`primitive.${m[1]}.`))
        .forEach((p) => addUse(cssName(p), file));
    }
  }
}

out.push('## 2. Token coverage\n');
out.push('Every semantic role, both modes. A blank cell in light or dark is a failure.\n');
out.push('| Custom property | Light | Dark | Source | Used by |');
out.push('| :--- | :--- | :--- | :--- | ---: |');

let dualCount = 0;
for (const p of semanticPaths) {
  const t = flat[p];
  const name = cssName(p);
  const light = resolve(t.$value);
  const ext = t.$extensions && t.$extensions[MODE_EXT];
  const dual = isDual(p);
  if (dual) dualCount++;

  let obs;
  if (dual) {
    if (!ext || ext.dark === undefined) {
      fail(`${p} has no dark value`);
      obs = '**MISSING**';
    } else {
      obs = resolve(ext.dark);
    }
  } else {
    obs = '_(inherits)_';
  }

  if (light === undefined || light === '' || String(light).startsWith('<')) fail(`${p} has no resolvable light value`);

  const alias = typeof t.$value === 'string' && t.$value.startsWith('{') ? t.$value.slice(1, -1) : 'literal';
  const consumers = usedBy.get(name);
  out.push(
    `| \`${name}\` | \`${light}\` | ${obs === '_(inherits)_' ? obs : '`' + obs + '`'} | \`${alias}\` | ${consumers ? consumers.size : 0} |`
  );
}
out.push(`\n${semanticPaths.length} semantic roles — ${dualCount} dual-mode, ${semanticPaths.length - dualCount} mode-invariant.\n`);

/* ============================================ 3. REFERENCE INTEGRITY ====== */

const definedProps = new Set([...css.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((m) => m[1]));

// A consumer site declares its own properties — a brand hex and its derived ramp.
// Those are defined, just not by the system, so collect them before the
// undefined-property check runs.
const consumerProps = new Set();
for (const f of implFiles) {
  if (!/\.(html|css)$/.test(f)) continue;
  for (const m of fs.readFileSync(f, 'utf8').matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)) {
    if (!definedProps.has(m[1])) consumerProps.add(m[1]);
    definedProps.add(m[1]);
  }
}

// Custom properties legitimately set from JavaScript or scoped to one component.
// --fill-<mode>-<lamp> and --ease-light-<lamp> are written by the engine on a page that sets brand colours but not its lamps (DECISIONS 118, 119, check 4al).
const FILL_PROPS = [...'abcde'].flatMap((n) => [`--fill-light-${n}`, `--fill-dark-${n}`]).concat([...'abcde'].map((n) => `--ease-light-${n}`));
const RUNTIME_PROPS = new Set(['--range-progress', '--status', '--status-fg', ...FILL_PROPS]);

const missing = [...usedBy.keys()].filter((n) => !definedProps.has(n) && !RUNTIME_PROPS.has(n));
const orphan = [...definedProps].filter((n) => !usedBy.has(n));

out.push('## 3. Reference integrity\n');

out.push('### Used but never defined\n');
if (missing.length === 0) {
  out.push('None.\n');
} else {
  out.push('| Custom property | Referenced in |');
  out.push('| :--- | :--- |');
  for (const n of missing) {
    fail(`Undefined custom property ${n} (used in ${[...usedBy.get(n)].join(', ')})`);
    out.push(`| \`${n}\` | ${[...usedBy.get(n)].map((f) => '`' + f + '`').join(', ')} |`);
  }
  out.push('');
}

/*
 * Two kinds of unused token, and only one is a defect.
 *
 * A SCALE member (a ramp step, a spacing step, a type step) is unused because a
 * complete scale is the deliverable — you ship the whole ramp so a project can
 * reach for any step. A BREAKPOINT is unused because CSS @media cannot read a
 * custom property at all; those values exist for JavaScript and documentation.
 *
 * A ROLE is different. An unused role means the system declares a meaning that
 * nothing expresses — either wire it up or delete it.
 */
// Classify by token PATH, not by name pattern: the path already records whether
// something is a raw palette value or a declared role, so the check cannot drift
// out of step with how tokens happen to be named.
const pathOf = {};
for (const p of Object.keys(flat)) pathOf[cssName(p)] = p;

// Weight is not here. Each weight step has its own job (GRAMMAR §2.13), so an unused
// weight is a role nothing expresses, not a spare step (DECISIONS 050).
// A site's status seed (--status-<name>, GRAMMAR §3.9) is read by the validator, which derives
// the rungs from it, and by no CSS. It is not a scale step (DECISIONS 059).
const isSeed = (n) => consumerProps.has(n) && /^--status-[a-z]/.test(n) && n !== '--status-fg' && n !== '--status-set';
const isScale = (n) =>
  !isSeed(n) && (
    consumerProps.has(n) ||
    (pathOf[n] || '').startsWith('primitive.') ||
    /^semantic\.(space|type|leading|tracking)\./.test(pathOf[n] || ''));
const isReference = (n) => (pathOf[n] || '').startsWith('semantic.breakpoint.');

const orphanScale = orphan.filter(isScale);
const orphanReference = orphan.filter(isReference);
const orphanSeed = orphan.filter(isSeed);
const orphanRole = orphan.filter((n) => !isScale(n) && !isReference(n) && !isSeed(n));

/*
 * A use inside a rule that matches nothing is not a use (DECISIONS 054). .brand-badge was the
 * only consumer of --color-wash-strong and matched no element, so the orphan check read the
 * role as expressed for eight releases. Here a rule is dead when every selector in its list
 * names a class that no element carries anywhere in the tree: written in markup, in a script's
 * template string, or added with classList. One-sided on purpose. A class used anywhere counts
 * as present, so this misses a compound or structural selector that cannot match and never
 * calls a live rule dead. verify.html's "Every rule can match" reads the rendered pages and
 * sees the rest. A role whose every var() use is in a dead rule joins the orphans.
 */
const classesPresent = new Set();
for (const f of sourceFiles) {
  const r = rel(f);
  const isPage = /\.html$/.test(r);
  const isScript = /\.js$/.test(r) && /^examples\//.test(r) && !/\/(support|ds-base)\.js$/.test(r);
  if (!isPage && !isScript && !implFiles.includes(f)) continue;
  if (!/\.(html|js)$/.test(r)) continue;
  const text = fs.readFileSync(f, 'utf8');
  for (const m of text.matchAll(/class(?:Name)?\s*=\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)/g)) {
    for (const c of (m[1] || m[2] || m[3] || '').split(/\s+/)) if (c) classesPresent.add(c);
  }
  for (const m of text.matchAll(/classList\.(?:add|toggle|replace)\(([^)]*)\)/g)) {
    for (const s of m[1].matchAll(/["'`]([A-Za-z0-9_-]+)["'`]/g)) classesPresent.add(s[1]);
  }
}
const ruleBlocks = (file) => {
  const text = fs.readFileSync(file, 'utf8')
    .replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, (s) => s.replace(/[^\n]/g, ''))
    .replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ''));
  const sheets = /\.css$/.test(file) ? [text] : [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
  const blocks = [];
  for (const sheet of sheets) {
    for (const m of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = m[1].trim();
      if (!selector || selector.startsWith('@') || /^(?:from|to|[\d.]+%)(?:\s*,\s*(?:from|to|[\d.]+%))*$/.test(selector)) continue;
      const dead = selector.split(',').every((part) => {
        const named = [...part.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((c) => c[1]);
        return named.some((c) => !classesPresent.has(c));
      });
      blocks.push({ selector: selector.replace(/\s+/g, ' '), body: m[2], dead });
    }
  }
  return blocks;
};
const deadOnlyRoles = [];
{
  const live = new Map();
  const dead = new Map();
  const staticFiles = new Map();
  for (const f of styleFiles) {
    for (const b of ruleBlocks(f)) {
      for (const v of b.body.matchAll(/var\((--[a-z0-9-]+)/g)) {
        const bucket = b.dead ? dead : live;
        if (!bucket.has(v[1])) bucket.set(v[1], []);
        bucket.get(v[1]).push(`${rel(f)}  ${b.selector}`);
        if (!staticFiles.has(v[1])) staticFiles.set(v[1], new Set());
        staticFiles.get(v[1]).add(rel(f));
      }
    }
  }
  for (const [n, where] of dead) {
    if (live.has(n) || isScale(n) || isReference(n) || orphan.includes(n)) continue;
    // A use outside any rule (a style attribute, a script naming the property) is a live use.
    const users = usedBy.get(n) || new Set();
    if ([...users].some((u) => !staticFiles.get(n).has(u))) continue;
    const inline = styleFiles.some((f) => /\.html$/.test(f) && [...fs.readFileSync(f, 'utf8').matchAll(/style\s*=\s*"[^"]*"/g)].some((s) => s[0].includes(`var(${n}`)));
    if (inline) continue;
    deadOnlyRoles.push({ name: n, where });
  }
}

out.push('### Defined but never used\n');
out.push('| Class | Count | Verdict | Tokens |');
out.push('| :--- | ---: | :--- | :--- |');
out.push(
  `| Scale step | ${orphanScale.length} | Expected — a complete scale is the deliverable | ${orphanScale.map((n) => '`' + n + '`').join(', ') || '—'} |`
);
out.push(
  `| Reference value | ${orphanReference.length} | Expected — CSS \`@media\` cannot read custom properties | ${orphanReference.map((n) => '`' + n + '`').join(', ') || '—'} |`
);
out.push(
  `| Status seed | ${orphanSeed.length} | Expected — read by the validator, which derives the rungs; no CSS reads it (GRAMMAR §3.9) | ${orphanSeed.map((n) => '`' + n + '`').join(', ') || '—'} |`
);
out.push(
  `| **Role** | ${orphanRole.length} | ${orphanRole.length === 0 ? 'None — every declared role is expressed' : '**Defect — wire up or delete**'} | ${orphanRole.map((n) => '`' + n + '`').join(', ') || '—'} |`
);
out.push('');

for (const n of orphanRole) warn(`Orphaned role ${n} — declared as a meaning but nothing expresses it`);
for (const { name, where } of deadOnlyRoles) {
  warn(`Orphaned role ${name} — every use is in a rule that matches no element (${where.join('; ')}). Nothing on screen expresses it (DECISIONS 054)`);
}
if (deadOnlyRoles.length) {
  out.push(`Roles whose every use is in a rule that matches no element: ${deadOnlyRoles.map((r) => '`' + r.name + '`').join(', ')}.\n`);
}

out.push(
  `Defined: ${definedProps.size} · Referenced: ${usedBy.size} · Undefined: ${missing.length} · Orphaned roles: ${orphanRole.length + deadOnlyRoles.length}\n`
);

/* ============================================ 4. DRIFT ==================== */

out.push('## 4. Drift\n');

const driftRows = [];

// 4a. tokens.json -> styles.css
const notEmitted = semanticPaths.map(cssName).filter((n) => !definedProps.has(n));
for (const n of notEmitted) fail(`Semantic token ${n} is in tokens.json but not emitted into styles.css — run node systems/vellum/build.js (see check 4t)`);

// 4t. The build's outputs were written from the CURRENT tokens.
//
// build.js reads tokens.json and writes the GENERATED:TOKENS block in styles.css,
// tokens.generated.js, _ds_manifest.json and the index.html sidebar. Until this
// rule, nothing checked that those files were written from the tokens.json that is
// on disk NOW. Two things passed with 0 errors: a token changed in tokens.json with
// the build never run, so styles.css shipped the old value; and a value hand-edited
// inside the generated block, the one edit the handoff says never to make. 4a only
// asks whether a property NAME is present; every other check that reads a value
// (4f, 4q, 4r) reads it from tokens.json, not from what styles.css ships.
//
// This re-runs the build in memory (build.js's generate(), which writes nothing)
// and compares every output with its file, value by value, then byte for byte.
// Line endings are normalised first: with core.autocrlf a Windows checkout holds
// CRLF files that the build writes as LF, and that is not drift. Nothing else is.
//
// It cannot pass on an empty comparison. It fails if the build cannot run, if an
// expected output is missing from what generate() returns, or if any output yields
// zero values to compare — the same guard 4f and 4s carry, for DECISIONS 006.
//
// Lettered 4t because letters go in order of creation; it sits beside 4a because
// 4r reads its verdict. When the build is stale, 4r used to say theme.json was
// wrong and that "the system ships" a value styles.css did not yet ship.
const buildStale = [];
{
  const LF = (s) => s.replace(/\r\n/g, '\n');
  const vm = require('vm');
  const { generate, START: TOK_START, END: TOK_END, NAV_START, NAV_END, CAP_START, CAP_END, LAMPSTRENGTH_START, LAMPSTRENGTH_END, STATUSSOLVE_START, STATUSSOLVE_END, FIT_START, FIT_END, LAMPWINDOW_START, LAMPWINDOW_END, BRANDFILL_START, BRANDFILL_END } = require(path.join(DS, 'build.js'));
  const between = (text, a, b) => {
    const i = text.indexOf(a);
    const j = text.indexOf(b, i + 1);
    if (i === -1 || j === -1) throw new Error(`markers ${a} ... ${b} not found`);
    return text.slice(i, j + b.length);
  };

  // Each output becomes a map of named values, so a failure can name what moved
  // instead of only saying the bytes differ.
  const UNITS = {
    'styles.css': (text) => {
      const units = new Map();
      let selector = null;
      for (const line of between(text, TOK_START, TOK_END).split('\n')) {
        const sel = /^(\S[^{]*?)\s*\{\s*$/.exec(line);
        if (sel) { selector = sel[1]; continue; }
        const decl = /^\s*(--[a-z0-9-]+)\s*:\s*(.*?);\s*$/.exec(line);
        if (decl) units.set(`${decl[1]} (${selector})`, decl[2]);
      }
      return units;
    },
    // The engine's soft cap per mode (DECISIONS 087): the two numbers between its markers, so a hand edit, or lamps that moved without a build, fail here.
    'field.js': (text) => {
      const units = new Map();
      const block = between(text, CAP_START, CAP_END);
      for (const mode of ['light', 'dark']) {
        const m = new RegExp(mode + ':\\s*([^,}\\s]+)').exec(block);
        // A cap of 0, or one that is not a finite number, would grey every supplied palette in that mode (DECISIONS 087): say so plainly.
        if (!m || !Number.isFinite(Number(m[1])) || !(Number(m[1]) > 0)) {
          throw new Error(`vellumCap ${mode} is ${m ? m[1] : 'missing'}, not a number above 0: the soft cap would grey every supplied palette in ${mode}`);
        }
        units.set(`vellumCap ${mode}`, m[1]);
      }
      // What a site's own background colours are worked out from (DECISIONS 118, 119): Vellum's brand colours, its lamps and their geometry, line by line.
      const lines = between(text, BRANDFILL_START, BRANDFILL_END).split('\n');
      if (lines.length < 15) throw new Error(`the block between the BRANDFILL markers is ${lines.length} line(s), so this compares nothing usable`);
      lines.forEach((line, i) => units.set(`brand fill line ${i + 1}`, line));
      return units;
    },
    // The lamp strength tool's copy of the system's lamps (DECISIONS 093): every number between its markers, by where it sits.
    'lamp_strength.js': (text) => {
      const block = between(text, LAMPSTRENGTH_START, LAMPSTRENGTH_END);
      const literal = /const SYSTEM = ([\s\S]*?);\s*\/\* GENERATED:LAMPSTRENGTH:END/.exec(block);
      if (!literal) throw new Error('no const SYSTEM = {...}; between the markers');
      const units = new Map();
      (function walk(v, at) {
        if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, at ? `${at}.${k}` : k);
        else units.set(at, JSON.stringify(v));
      })(JSON.parse(literal[1]), '');
      return units;
    },
    // The fit module's copy of the engine's palette-fit section (S5): every line between its markers, by where it sits, so a change to
    // field.js that was not rebuilt, or any hand edit of the copy (a constant, a helper, the cap inside it), fails here.
    'field_fit.js': (text) => {
      const block = between(text, FIT_START, FIT_END);
      const units = new Map();
      block.split('\n').forEach((line, i) => units.set(`line ${i + 1}`, line));
      if (units.size < 20) throw new Error(`the block between the FIT markers is ${units.size} line(s); the palette-fit section is longer, so this compares nothing usable`);
      return units;
    },
    // The plain lamps' tool's copy of the window hold (S10d, DECISIONS 112): the system's lamps and canvases, the window, and the worst-point
    // search of build.js, line by line, so a change to the lamps, the window or the search that was not rebuilt, or any hand edit, fails here.
    'palette_lamps.js': (text) => {
      const block = between(text, LAMPWINDOW_START, LAMPWINDOW_END);
      const units = new Map();
      block.split('\n').forEach((line, i) => units.set(`line ${i + 1}`, line));
      if (units.size < 40) throw new Error(`the block between the LAMPWINDOW markers is ${units.size} line(s); the lamps and the search are longer, so this compares nothing usable`);
      return units;
    },
    // The ramp tool's copy of the status grounds and Vellum's solved words (DECISIONS 076), by where each value sits.
    'derive_ramp.js': (text) => {
      const block = between(text, STATUSSOLVE_START, STATUSSOLVE_END);
      const literal = /const STATUS_SOLVE = ([\s\S]*?);\s*\/\* GENERATED:STATUSSOLVE:END/.exec(block);
      if (!literal) throw new Error('no const STATUS_SOLVE = {...}; between the markers');
      const units = new Map();
      (function walk(v, at) {
        if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, at ? `${at}.${k}` : k);
        else units.set(at, JSON.stringify(v));
      })(JSON.parse(literal[1]), '');
      return units;
    },
    'tokens.generated.js': (text) => {
      const t = vm.runInNewContext(`${text}\n;VellumTokens`, {}, { timeout: 1000 });
      const units = new Map([['NAME', JSON.stringify(t.NAME)], ['VERSION', JSON.stringify(t.VERSION)]]);
      for (const [group, obj] of [['LIGHT', t.LIGHT], ['DARK', t.DARK], ['META', t.META]]) {
        for (const [k, v] of Object.entries(obj || {})) units.set(`${group} ${k}`, JSON.stringify(v));
      }
      return units;
    },
    '_ds_manifest.json': (text) => {
      const m = JSON.parse(text);
      const units = new Map();
      for (const [k, v] of Object.entries(m)) {
        if (k === 'tokens') for (const t of v) units.set(`tokens ${t.name}`, JSON.stringify(t));
        else if (k === 'cards') for (const c of v) units.set(`cards ${c.path}`, JSON.stringify(c));
        else if (k === 'examples') for (const e of v) units.set(`examples ${e.entryPath}`, JSON.stringify(e));
        else units.set(k, JSON.stringify(v));
      }
      return units;
    },
    'index.html': (text) => {
      const units = new Map();
      between(text, NAV_START, NAV_END).split('\n').map((l) => l.trim()).filter(Boolean)
        .forEach((l, i) => units.set(`sidebar line ${i + 1}`, l));
      return units;
    },
  };

  // What each output is generated from, so a failure points at the file to change.
  const SOURCE_OF = {
    'styles.css': 'tokens.json',
    'field.js': 'lamps in tokens.json',
    'field_fit.js': "field.js's palette-fit section",
    'lamp_strength.js': 'lamps in tokens.json and the rule in field.js',
    'palette_lamps.js': "lamps and window in tokens.json and build.js's worst-point search",
    'derive_ramp.js': 'status colours, the tint and the surfaces in tokens.json',
    'tokens.generated.js': 'tokens.json',
    '_ds_manifest.json': 'tokens.json and @dsCard / @dsExample markers',
    'index.html': '@dsCard / @dsExample markers',
  };

  let built = null;
  try {
    built = generate();
  } catch (e) {
    fail(`BUILD — check 4t could not re-run build.js in memory, so it compared nothing and cannot vouch for styles.css, tokens.generated.js or _ds_manifest.json: ${e.message}`);
  }

  let totalCompared = 0;
  const perOutput = [];
  // Every output that was not compared is named in the report, so VERIFICATION.md
  // can never say "every output matches" about one this check did not look at.
  const uncompared = built ? [] : Object.keys(UNITS);
  if (built) {
    const byName = new Map(built.outputs.map((o) => [path.basename(o.path), o]));
    for (const name of Object.keys(UNITS)) {
      if (!byName.has(name)) {
        uncompared.push(name);
        fail(`BUILD — check 4t expected build.js's generate() to return ${name} and it did not, so that output is no longer compared. An output that drops out of a comparison is a guard that quietly stopped running.`);
      }
    }
    for (const o of built.outputs) {
      const name = path.basename(o.path);
      const extract = UNITS[name];
      if (!extract) {
        uncompared.push(name);
        fail(`BUILD — build.js now generates ${name}, which check 4t has no comparison for. Add it to UNITS in validate_system.js.`);
        continue;
      }
      const expectedText = LF(o.text);
      const diskText = fs.existsSync(o.path) ? LF(fs.readFileSync(o.path, 'utf8')) : null;

      let expected;
      try {
        expected = extract(expectedText);
      } catch (e) {
        uncompared.push(name);
        fail(`BUILD — check 4t could not read ${name} as build.js generates it (${e.message}), so it compared nothing for that output.`);
        continue;
      }
      if (expected.size === 0) {
        uncompared.push(name);
        fail(`BUILD — check 4t found 0 values in ${name} as build.js generates it, so the comparison could not have failed on anything. A check that cannot fail is DECISIONS 006.`);
        continue;
      }
      totalCompared += expected.size;
      perOutput.push(`${name} ${expected.size}`);

      const stale = (detail) => {
        buildStale.push(name);
        const src = SOURCE_OF[name];
        fail(`BUILD — ${o.label} does not match what build.js produces from the current ${src}: ${detail}. ` +
          `Either ${src} changed and the build was not run, or the file was edited by hand. ` +
          `If the on-disk value is the one you want, put it in ${src}. Then run node systems/vellum/build.js (check 4t).`);
      };

      if (diskText === null) { stale('the file does not exist'); continue; }
      let onDisk;
      try {
        onDisk = extract(diskText);
      } catch (e) {
        stale(`the file on disk cannot be read (${e.message})`);
        continue;
      }

      const diffs = [];
      for (const [k, v] of expected) {
        if (!onDisk.has(k)) diffs.push(`${k} is missing on disk; the build writes ${v}`);
        else if (onDisk.get(k) !== v) diffs.push(`${k} is ${onDisk.get(k)} on disk; the build writes ${v}`);
      }
      for (const [k, v] of onDisk) if (!expected.has(k)) diffs.push(`${k} (${v}) is on disk but the build does not write it`);

      if (diffs.length) {
        const shown = diffs.slice(0, 3).join('; ') + (diffs.length > 3 ? `; and ${diffs.length - 3} more (VERIFICATION.md lists them)` : '');
        stale(`${diffs.length} of ${expected.size} value(s) differ — ${shown}`);
        for (const d of diffs) driftRows.push(`| \`${name}\` | build output | ${d.replace(/\|/g, '\\|')} | run \`build.js\` |`);
      } else if (diskText !== expectedText) {
        // Every value matches, but something else in the file does not — a comment,
        // an ordering, text around the generated region that the build rewrites.
        const a = diskText.split('\n');
        const b = expectedText.split('\n');
        let i = 0;
        while (i < Math.max(a.length, b.length) && a[i] === b[i]) i++;
        stale(`all ${expected.size} values match, but the file differs at line ${i + 1}: on disk ${JSON.stringify((a[i] || '').trim())}, the build writes ${JSON.stringify((b[i] || '').trim())}`);
        driftRows.push(`| \`${name}\` | build output | line ${i + 1} differs outside the values | run \`build.js\` |`);
      }
    }
  }
  if (built && totalCompared === 0) {
    fail('BUILD — check 4t compared 0 values across every build output. It cannot have failed on anything, so it has not shown the build is current.');
  }
  const verdict = [];
  if (buildStale.length) verdict.push(`**Stale: ${buildStale.join(', ')}.**`);
  if (uncompared.length) verdict.push(`**Not compared: ${uncompared.join(', ')}.**`);
  out.push(`Build currency (check 4t): ${totalCompared} value(s) compared against a fresh in-memory build — ${perOutput.join(', ') || 'none'}. ` +
    `${verdict.length ? verdict.join(' ') : 'Every output matches.'}\n`);
}

// 4t-export. The Design System export agrees with its sources.
//
// export_design_system.js lays Vellum out as the project/ tree of Claude's Design
// System Artifact type, in dist/design-system/ (git-ignored). It is derived, like
// the outputs 4t compares, but it lives outside the repository's tracked files, so
// it gets its own rule. Three parts:
//
//   1. Accounting. Every token the build emits (tokens.generated.js META, from the
//      in-memory build 4t just ran) is either carried into the export's tokens.json
//      at the value styles.css ships, in every mode, or listed as dropped with a
//      reason. A token that is neither has fallen out of the export unnoticed, which
//      is the drift this rule exists for.
//   2. Format. The tree keeps the type's caps and name rules (export_design_system.js
//      RULES): list-shaped families, one shared name namespace, card identifiers,
//      line-1 markers, file sizes.
//   3. Currency. When the folder exists on disk, it is byte-for-byte what the
//      generator writes now (design-system.json's two timestamps aside). The hook
//      and CI validate a copy without it, so this part only runs on a working tree.
//   Added by DECISIONS 072: every path the exported READMEs name is a file in the
//   export (export_design_system.js missingPaths, reported with the format), and
//   each card's marked markup reaches its README unchanged (read here from the card).
//
// It cannot pass on an empty comparison: 0 tokens accounted for fails (DECISIONS 006).
{
  let exp = null;
  let ex = null;
  try {
    ex = require(path.join(DS, 'export_design_system.js'));
    exp = ex.generateExport();
  } catch (e) {
    fail(`EXPORT — check 4t-export could not run export_design_system.js in memory, so the Design System export is unchecked: ${e.message}`);
  }
  if (exp) {
    const vm = require('vm');
    const { generate } = require(path.join(DS, 'build.js'));
    const genJs = generate().outputs.find((o) => path.basename(o.path) === 'tokens.generated.js').text;
    const VT = vm.runInNewContext(`${genJs}\n;VellumTokens`, {}, { timeout: 1000 });

    // Every carried token, found again in tokens.json by name, per mode.
    const inExport = new Map();
    for (const [fam, block] of Object.entries(exp.tokens)) {
      if (!block || !Array.isArray(block.tokens)) continue;
      for (const t of block.tokens) inExport.set(t.name, { fam, value: t.value });
    }
    for (const [k, v] of Object.entries((exp.tokens.type && exp.tokens.type.families) || {})) inExport.set(`font-${k}`, { fam: 'type.families', value: v });
    const dropped = new Map(exp.report.dropped.map((d) => [d.name, d]));

    let accounted = 0;
    const lost = [];
    const wrong = [];
    for (const cssName of Object.keys(VT.META)) {
      const name = cssName.replace(/^--/, '');
      const light = String(VT.LIGHT[cssName]);
      const dark = String(VT.DARK[cssName]);
      if (dropped.has(name)) { accounted++; continue; }
      const t = inExport.get(name);
      if (!t) { lost.push(cssName); continue; }
      accounted++;
      // A colour alias "{x}" is the format's spelling of var(--x), which is what styles.css ships.
      const unalias = (v) => (typeof v === 'string' ? v.replace(/^\{([A-Za-z0-9_.-]+)\}$/, 'var(--$1)') : v);
      const l = unalias(typeof t.value === 'string' ? t.value : t.value.light);
      const d = unalias(typeof t.value === 'string' ? t.value : (t.value.dark !== undefined ? t.value.dark : t.value.light));
      if (l !== light) wrong.push(`${cssName} light is ${l} in the export; styles.css ships ${light}`);
      if (d !== dark) wrong.push(`${cssName} dark is ${d} in the export; styles.css ships ${dark}`);
    }
    for (const n of lost) fail(`EXPORT — ${n} is in tokens.json but neither carried into the Design System export nor listed as dropped. Route it in export_design_system.js ROUTES (check 4t-export).`);
    for (const w of wrong) fail(`EXPORT — ${w}. The export no longer matches the build (check 4t-export).`);
    if (accounted === 0) fail('EXPORT — check 4t-export accounted for 0 tokens, so it cannot have failed on anything (DECISIONS 006).');

    // Examples and tools: exported exactly as the sources are (ruled 2026-11-18).
    // Every @dsExample is in the export. A kept file and tools/derive_ramp.js are
    // byte-identical to their source. A page card is its source with line 1
    // replaced by the card marker and, at most, the ../../styles.css link and the
    // ./ds-base.js loader taken out; this is recomputed here from the source
    // rather than from the generator's code, so a content edit in the generator
    // cannot pass.
    let examplesChecked = 0;
    {
      const LFx = (s) => s.replace(/\r\n/g, '\n');
      const REMOVABLE = [/^\s*<link rel="stylesheet" href="\.\.\/\.\.\/styles\.css"\s*\/?>\s*$/, /^\s*<script src="\.\/ds-base\.js"><\/script>\s*$/];
      // The engine's three tags (DECISIONS 078, 100): kept, with the path pointed at tools/, where the export carries the engine.
      const ENGINE_PATH = /(<link rel="stylesheet" href="|<script src=")\.\.\/\.\.\/(field\.css"|field\.js"|fields\/[a-z0-9-]+\.js")/g;
      const byPath = new Map((exp.report.examples || []).map((e) => [e.path, e]));
      for (const m of manifest.examples) {
        const e = byPath.get(m.entryPath);
        if (!e) { fail(`EXPORT — example ${m.entryPath} is not in the Design System export, as a page card or a kept file (check 4t-export).`); continue; }
        const src = LFx(fs.readFileSync(path.join(DS, m.entryPath), 'utf8'));
        const got = exp.files[e.to];
        if (got === undefined) { fail(`EXPORT — example ${m.entryPath} is recorded at ${e.to}, which the export does not contain (check 4t-export).`); continue; }
        examplesChecked++;
        if (e.kind === 'kept') {
          if (LFx(got) !== src) fail(`EXPORT — ${e.to} is not byte-identical to ${m.entryPath}; a kept example is exported exactly as the source is (check 4t-export).`);
          continue;
        }
        const gl = LFx(got).split('\n');
        if (!/^<!-- @dsCard group="Examples" page\b/.test(gl[0])) fail(`EXPORT — ${e.to} line 1 is not a page marker in the Examples group (check 4t-export).`);
        const expected = src.split('\n').slice(1).filter((l) => !REMOVABLE.some((r) => r.test(l))).map((l) => l.replace(ENGINE_PATH, '$1../../tools/$2'));
        const body = gl.slice(1);
        if (body.join('\n') !== expected.join('\n')) {
          let i = 0;
          while (i < Math.max(body.length, expected.length) && body[i] === expected[i]) i++;
          fail(`EXPORT — ${e.to} differs from ${m.entryPath} beyond the frame-contract rewrites, at line ${i + 2}: export ${JSON.stringify((body[i] || '').trim().slice(0, 80))}, source ${JSON.stringify((expected[i] || '').trim().slice(0, 80))}. Examples are exported exactly as the sources are (check 4t-export).`);
        }
      }
      const ramp = LFx(fs.readFileSync(path.join(DS, 'derive_ramp.js'), 'utf8'));
      if (exp.files['tools/derive_ramp.js'] === undefined) fail('EXPORT — tools/derive_ramp.js is missing from the Design System export (check 4t-export).');
      else if (LFx(exp.files['tools/derive_ramp.js']) !== ramp) fail('EXPORT — tools/derive_ramp.js is not byte-identical to derive_ramp.js (check 4t-export).');
      else examplesChecked++;
      // The engine rides along under tools/ (DECISIONS 080): field.js, field.css and every file in fields/, each byte-identical to its source.
      const engineSources = [['field.js', 'field.js'], ['field.css', 'field.css'], ['field-tune.js', 'field-tune.js'], ['palettes.js', 'palettes.js'], ['lamp_strength.js', 'lamp_strength.js'], ['field_fit.js', 'field_fit.js'], ['palette_lamps.js', 'palette_lamps.js'],
        ...(fs.existsSync(path.join(DS, 'fields')) ? fs.readdirSync(path.join(DS, 'fields')).filter((n) => /\.js$/.test(n)).sort().map((n) => ['fields/' + n, 'fields/' + n]) : [])];
      let engineCompared = 0;
      for (const [from, to] of engineSources) {
        const got = exp.files['tools/' + to];
        if (got === undefined) { fail(`EXPORT — tools/${to} is missing from the Design System export (check 4t-export).`); continue; }
        if (LFx(got) !== LFx(fs.readFileSync(path.join(DS, from), 'utf8'))) fail(`EXPORT — tools/${to} is not byte-identical to ${from}; the engine is exported exactly as the source is (check 4t-export).`);
        else engineCompared++;
      }
      for (const p of Object.keys(exp.files)) {
        const m = /^tools\/(fields\/.+|field\.js|field\.css|field-tune\.js|palettes\.js|lamp_strength\.js|field_fit\.js|palette_lamps\.js)$/.exec(p);
        if (m && !engineSources.some(([, to]) => to === m[1])) fail(`EXPORT — ${p} is in the export but has no source file in the system (check 4t-export).`);
      }
      if (engineCompared < 3) fail(`EXPORT — check 4t-export compared ${engineCompared} engine file(s); there are at least field.js, field.css and one look, so it cannot have passed on fewer (DECISIONS 006).`);
      else examplesChecked += engineCompared;
      const readme = exp.files['README.md'] || '';
      for (const p of [...(exp.report.examples || []).filter((e) => e.kind === 'kept').map((e) => e.to), 'tools/derive_ramp.js', 'tools/lamp_strength.js', 'tools/field.js', 'tools/field.css']) {
        if (!readme.includes('`' + p + '`')) fail(`EXPORT — the exported README.md does not name ${p}, so an agent reading it cannot find the file (check 4t-export).`);
      }
      if (manifest.examples.length && examplesChecked === 0) fail('EXPORT — check 4t-export compared 0 examples, so it cannot have failed on any (DECISIONS 006).');
    }

    // Markup snippets (DECISIONS 072). Each card marks the markup a consumer copies
    // with <!-- @dsSnippet name="…" --> … <!-- /@dsSnippet -->, and the card's
    // exported README carries it in an html fence. The regions are read again here
    // from the card itself, not through the generator, so a README whose markup has
    // drifted from its card fails. Every card in the Components group marks at least
    // one region: a part with nothing to copy is not a part.
    let snippetsChecked = 0;
    {
      const LFx = (s) => s.replace(/\r\n/g, '\n');
      const byCardPath = new Map((exp.report.cards || []).map((c) => [c.path, c]));
      for (const card of manifest.cards) {
        const src = LFx(fs.readFileSync(path.join(DS, card.path), 'utf8'));
        const opens = (src.match(/<!-- @dsSnippet\b/g) || []).length;
        const closes = (src.match(/<!-- \/@dsSnippet -->/g) || []).length;
        if (opens !== closes) fail(`EXPORT — ${card.path} opens ${opens} @dsSnippet region(s) and closes ${closes}; every region is closed by <!-- /@dsSnippet --> on a line of its own (check 4t-export).`);
        const regions = [];
        const lines = src.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const open = /^\s*<!-- @dsSnippet name="([^"]+)" -->\s*$/.exec(lines[i]);
          if (!open) continue;
          let j = i + 1;
          while (j < lines.length && !/^\s*<!-- \/@dsSnippet -->\s*$/.test(lines[j])) j++;
          const body = lines.slice(i + 1, j);
          const cut = Math.min(...body.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
          regions.push({ name: open[1], code: body.map((l) => l.slice(cut)).join('\n').replace(/\s+$/, '') });
          i = j;
        }
        const c = byCardPath.get(card.path);
        if (!c) continue;
        const readme = LFx(exp.files[`components/${c.ident}/README.md`] || '');
        if (card.group === 'Components' && regions.length === 0) fail(`EXPORT — ${card.path} is a Components card with no @dsSnippet region, so its exported README has no markup to copy (check 4t-export).`);
        for (const r of regions) {
          snippetsChecked++;
          if (!readme.includes(`### ${r.name}\n\n\`\`\`html\n${r.code}\n\`\`\`\n`)) fail(`EXPORT — components/${c.ident}/README.md does not carry the "${r.name}" markup exactly as ${card.path} marks it (check 4t-export).`);
        }
      }
      if (snippetsChecked === 0) fail('EXPORT — check 4t-export compared 0 markup snippets, so it cannot have failed on any (DECISIONS 006, 072).');
    }

    const problems = ex.formatProblems(exp);
    for (const p of problems) fail(`EXPORT — the Design System export breaks the format: ${p} (check 4t-export).`);

    // Currency of the folder on disk, when there is one.
    let currency = 'no export on disk (dist/design-system/ is git-ignored; build.js writes it)';
    if (fs.existsSync(ex.OUT_DIR)) {
      const onDisk = ex.listTree(ex.OUT_DIR);
      const expected = Object.keys(exp.files);
      const diffs = [];
      for (const p of expected) {
        const full = path.join(ex.OUT_DIR, ...p.split('/'));
        if (!fs.existsSync(full)) diffs.push(`${p} is missing`);
        else if (ex.comparable(p, fs.readFileSync(full, 'utf8')) !== ex.comparable(p, exp.files[p])) diffs.push(`${p} differs`);
      }
      for (const p of onDisk) if (!exp.files[p]) diffs.push(`${p} is on disk but no longer generated`);
      if (diffs.length) {
        fail(`EXPORT — dist/design-system/project/ is stale: ${diffs.slice(0, 3).join('; ')}${diffs.length > 3 ? `; and ${diffs.length - 3} more` : ''}. Run node systems/vellum/build.js (check 4t-export).`);
        currency = `**stale: ${diffs.length} file(s) differ**`;
      } else {
        currency = `${expected.length} file(s) on disk match`;
      }
    }

    const r = exp.report;
    out.push(`Design System export (check 4t-export): ${accounted} token(s) accounted for — ${r.carried.length} carried at the shipped value, ${r.dropped.length} dropped with a reason` +
      `${lost.length ? `, **${lost.length} lost**` : ''}${wrong.length ? `, **${wrong.length} wrong**` : ''}; ` +
      `${r.styles.carried.length} type style(s) carried, ${r.styles.dropped.length} dropped; ${r.cards.length} card(s) + cover; ${snippetsChecked} markup snippet(s) matching their cards; ${examplesChecked} example(s) and tool(s) exported exactly as their sources; ` +
      `${problems.length ? `**${problems.length} format problem(s)**` : 'inside the format\'s caps'}; ${currency}.\n`);
  }
}

// 4b. @dsCard <-> manifest
for (const card of manifest.cards) {
  const p = path.join(DS, card.path);
  if (!fs.existsSync(p)) continue;
  const head = fs.readFileSync(p, 'utf8').split('\n')[0];
  const attr = (k) => {
    const m = new RegExp(`${k}="([^"]*)"`).exec(head);
    return m ? m[1].replace(/&amp;/g, '&') : null;
  };
  for (const [field, manifestValue] of [['name', card.name], ['viewport', card.viewport], ['subtitle', card.subtitle]]) {
    const cardValue = attr(field);
    if (cardValue !== manifestValue) {
      fail(`Manifest drift in ${card.path} [${field}]: @dsCard "${cardValue}" vs manifest "${manifestValue}"`);
      driftRows.push(`| \`${card.path}\` | ${field} | \`${cardValue}\` | \`${manifestValue}\` |`);
    }
  }
}

// 4c. workbench sidebar labels must match @dsCard names
const workbench = fs.readFileSync(path.join(DS, 'index.html'), 'utf8');
let sidebarMatched = 0;
for (const card of manifest.cards) {
  const re = new RegExp(`loadCard\\('${card.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'[^>]*>([^<]*)<`);
  const m = re.exec(workbench);
  if (m) {
    sidebarMatched++;
    const label = m[1].replace(/&amp;/g, '&').replace(/&#39;/g, "'").trim();
    if (label !== card.name) {
      fail(`Workbench label drift for ${card.path}: sidebar "${label}" vs card "${card.name}"`);
      driftRows.push(`| \`${card.path}\` | sidebar label | \`${card.name}\` | \`${label}\` |`);
    }
  }
}
if (manifest.cards.length && sidebarMatched === 0) {
  fail(`Workbench label check (4c) found none of the ${manifest.cards.length} cards in the index.html sidebar, so it compared nothing. The loadCard pattern has stopped matching (DECISIONS 006).`);
}

// 4d. cards must DERIVE role lists from the token file, not hand-list them
const HAND_LISTED = [
  ['foundations/color.html', 'ROLES', /const ROLES\s*=\s*\[[^\]]*'--color-/],
];
for (const [file, what, re] of HAND_LISTED) {
  const full = path.join(DS, file);
  // A card that moved used to switch this check off without a word.
  if (!fs.existsSync(full)) {
    fail(`${file} does not exist, so check 4d could not confirm it derives ${what} from the tokens. Update HAND_LISTED in validate_system.js if the card moved.`);
    continue;
  }
  const text = fs.readFileSync(full, 'utf8');
  if (re.test(text)) {
    fail(`${file} hand-lists ${what}; derive it from META so it cannot fall behind semantic.color`);
    driftRows.push(`| \`${file}\` | ${what} | hand-listed | must derive from \`META\` |`);
  } else if (!/parts\[0\] === 'semantic' && parts\[1\] === 'color'/.test(text)) {
    fail(`${file} no longer derives ${what} from the semantic.color path`);
    driftRows.push(`| \`${file}\` | ${what} | derivation missing | must filter on \`semantic.color\` |`);
  }
}


// 4e. ramps still follow the rule that generated them
const L_TARGET = { 100:95, 200:89, 300:82, 400:74, 500:65, 600:55, 700:45, 800:36, 900:29 };
const L_TOLERANCE = 1.5;
// `neutral` is deliberately uneven and documented as such; it is not generated.
const EXEMPT_RAMPS = new Set(['neutral']);

const _lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const _labL = (hex) => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
  const Y = 0.2126 * _lin(r) + 0.7152 * _lin(g) + 0.0722 * _lin(b);
  return 116 * (Y > 0.008856 ? Math.cbrt(Y) : 7.787 * Y + 16 / 116) - 16;
};

const rampFamilies = {};
for (const [p2, v] of Object.entries(flat)) {
  const parts = p2.split('.');
  if (parts[0] !== 'primitive' || parts[1] !== 'color' || parts.length !== 4) continue;
  if (EXEMPT_RAMPS.has(parts[2])) continue;
  (rampFamilies[parts[2]] = rampFamilies[parts[2]] || []).push({ step: parseInt(parts[3], 10), value: v.$value });
}

const rampNames = Object.keys(rampFamilies);
const stepSets = rampNames.map((n) => rampFamilies[n].map((s) => s.step).sort((a, b) => a - b).join(','));
const uniqueSets = [...new Set(stepSets)];
// The basis is the step set most ramps carry. It used to be whichever ramp was
// enumerated first, so a rung deleted from amber failed the four intact ramps and
// never named amber.
const basis = uniqueSets.reduce((a, b) =>
  (stepSets.filter((s) => s === b).length > stepSets.filter((s) => s === a).length ? b : a), uniqueSets[0]);
const basisName = rampNames[stepSets.indexOf(basis)];

// Every generated family carries the same rungs.
if (uniqueSets.length > 1) {
  rampNames.forEach((n, i) => {
    if (stepSets[i] !== basis) {
      fail(`GRAMMAR — ramp \`${n}\` carries steps ${stepSets[i]}, but \`${basisName}\` carries ${basis}; every generated ramp uses the same basis`);
      driftRows.push(`| \`primitive.color.${n}\` | step basis | \`${stepSets[i]}\` | \`${basis}\` |`);
    }
  });
}

// The same rungs, and the nine GRAMMAR §3.4 names. The basis check above would pass if a
// rung were deleted from every family alike, and regeneration skips a family without nine
// (DECISIONS 037).
const NINE = Object.keys(L_TARGET).map(Number).sort((a, b) => a - b).join(',');
rampNames.forEach((n, i) => {
  if (stepSets[i] === NINE) return;
  fail(`GRAMMAR — ramp \`${n}\` carries steps ${stepSets[i]}; every generated ramp carries the nine rungs ${NINE} (GRAMMAR §3.4, DECISIONS 037)`);
  driftRows.push(`| \`primitive.color.${n}\` | nine rungs | \`${stepSets[i]}\` | \`${NINE}\` |`);
});
if (rampNames.length === 0) fail('GRAMMAR — no generated ramps were found to hold to the nine rungs, so the ramp checks read nothing (DECISIONS 006).');

// Status colours sit on the 500 rung of their hue, in both modes, so they stay interchangeable
// in a pill (GRAMMAR §3.3, DECISIONS 037). What a site may do with them is §3.9, checked below.
{
  const statusRoles = Object.keys(flat).filter((p) => /^semantic\.color\.status-[a-z]+$/.test(p));
  if (statusRoles.length === 0) fail('GRAMMAR — found no semantic.color.status-* roles to hold to the 500 rung (DECISIONS 006).');
  for (const p of statusRoles) {
    const hue = p.split('status-')[1];
    const want = `{primitive.color.${hue}.500}`;
    const ext = flat[p].$extensions && flat[p].$extensions[MODE_EXT];
    for (const [mode, v] of [['light', flat[p].$value], ['dark', ext && ext.dark !== undefined ? ext.dark : flat[p].$value]]) {
      if (v === want) continue;
      fail(`GRAMMAR — ${p} is ${v} in ${mode}; a status colour sits on the 500 rung of its hue, ${want}, so every status stays interchangeable in a pill (GRAMMAR §3.3, DECISIONS 037)`);
      driftRows.push(`| \`${p}\` (${mode}) | status rung | \`${v}\` | \`${want}\` |`);
    }
  }
}

// Exact regeneration: the tool that derives ramps must reproduce what shipped.
// Each family records the hue it came from, because re-deriving the angle from a
// stored hex would inherit that hex's 8-bit rounding.
let deriveTool = null;
try { deriveTool = require('./derive_ramp.js'); } catch (e) { /* optional */ }
if (deriveTool) {
  const pcRaw = tokens.primitive.color;
  for (const [name, ramp] of Object.entries(pcRaw)) {
    if (EXEMPT_RAMPS.has(name) || typeof ramp !== 'object' || ramp.$value) continue;
    const rungs = Object.keys(ramp).filter((k) => !k.startsWith('$'));
    if (rungs.length !== 9) continue;
    const ext = ramp.$extensions && ramp.$extensions['design.vellum.ramp'];
    if (!ext || typeof ext.hue !== 'number') {
      fail(`GRAMMAR — ramp \`${name}\` records no generating hue, so it cannot be regenerated`);
      driftRows.push(`| \`primitive.color.${name}\` | recorded hue | missing | \`$extensions.design.vellum.ramp.hue\` |`);
      continue;
    }
    const derived = deriveTool.deriveRampAtHue(ext.hue);
    for (const step of rungs) {
      const want = derived[step] && derived[step].hex.toUpperCase();
      const got = (ramp[step].$value || '').toUpperCase();
      if (want && want !== got) {
        fail(`GRAMMAR — ${name}.${step} is ${got}, but the rule at hue ${ext.hue} derives ${want}`);
        driftRows.push(`| \`primitive.color.${name}.${step}\` | derived value | \`${got}\` | \`${want}\` |`);
      }
    }
  }
}

// §3.3 — a site's brand steps are derived, not chosen (DECISIONS 041, 046). A site declares its
// brand colours as --brand-1, --brand-2 … each a hex exactly as given, and every step it declares,
// --color-brand-<n>-<rung>, must be what derive_ramp.js makes of brand <n>. A step with no
// brand colour to derive it from fails, since nothing says it was derived. The unnumbered
// spellings (--brand, --color-brand-<rung>) predate a palette of several colours and fail too:
// one spelling, so an agent never has to guess which one a project uses.
let siteRamps = 0;
for (const file of implFiles) {
  if (!/\.(html|css)$/.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ''));
  const lineAt = (i) => text.slice(0, i).split('\n').length;
  for (const m of text.matchAll(/--brand\s*:|--color-brand-\d{3}\b/g)) {
    fail(`GRAMMAR §3.3 — ${rel(file)}:${lineAt(m.index)} uses \`${m[0].replace(/\s*:$/, '')}\`; brand colours are numbered: --brand-1, and its steps --color-brand-1-<rung> (DECISIONS 046)`);
  }
  const steps = [...text.matchAll(/--color-brand-(\d+)-(\d{3})\s*:\s*([^;}"']+)/gi)];
  if (!steps.length) continue;
  siteRamps++;
  const hexes = Object.fromEntries([...text.matchAll(/--brand-(\d+)\s*:\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));
  if (!deriveTool) { fail(`GRAMMAR §3.3 — derive_ramp.js is unavailable, so ${rel(file)}'s brand steps could not be regenerated`); continue; }
  for (const m of steps) {
    const hex = hexes[m[1]];
    if (!hex) { fail(`GRAMMAR §3.3 — ${rel(file)}:${lineAt(m.index)} declares a step of brand ${m[1]}, but no \`--brand-${m[1]}\` hex to derive it from; a project supplies a hex and the system derives the rest (DECISIONS 041, 046)`); continue; }
    const want = deriveTool.deriveRamp(hex).steps[m[2]];
    const got = m[3].trim().toUpperCase();
    if (!want || want.hex.toUpperCase() !== got) {
      fail(`GRAMMAR §3.3 — ${rel(file)}:${lineAt(m.index)} sets brand ${m[1]}'s ${m[2]} step to ${got}, but ${hex} derives ${want ? want.hex.toUpperCase() : 'no such rung'}. The steps are derived, not chosen: node systems/vellum/derive_ramp.js "${hex}" --css --name brand-${m[1]} (DECISIONS 041, 046)`);
    }
  }
}

for (const [name, steps] of Object.entries(rampFamilies)) {
  steps.sort((a, b) => a.step - b.step);
  let prev = null;
  for (const { step, value } of steps) {
    const L = _labL(value);
    if (L === null) continue;
    const target = L_TARGET[step];
    if (target !== undefined && Math.abs(L - target) > L_TOLERANCE) {
      fail(`GRAMMAR — ${name}.${step} is L* ${L.toFixed(1)}, off its ${target} target by ${Math.abs(L - target).toFixed(1)}`);
      driftRows.push(`| \`primitive.color.${name}.${step}\` | L* target | \`${L.toFixed(1)}\` | \`${target}\` |`);
    }
    if (prev !== null && L >= prev.L) {
      fail(`GRAMMAR — ramp \`${name}\` reverses at ${step}: L* ${L.toFixed(1)} is not below ${prev.step}'s ${prev.L.toFixed(1)}`);
      driftRows.push(`| \`primitive.color.${name}.${step}\` | monotonic | \`${L.toFixed(1)}\` | \`< ${prev.L.toFixed(1)}\` |`);
    }
    prev = { step, L };
  }
}


// 4f. declared foreground/background pairings clear WCAG AA, in both modes
const AA = 4.5;
const PAIRINGS = [
  // One row per core status, read from the tokens, so a status added to the core is measured
  // without anyone remembering to list it (DECISIONS 058).
  ...Object.keys(flat).filter((p) => /^semantic\.color\.status-[a-z]+$/.test(p)).map((p) => {
    const h = p.split('status-')[1];
    return [`status pill, ${h}`, `--color-status-${h}-fg`, `--color-status-${h}`, PILL_TINT];
  }),
  ['status toggle badge',  '--color-status-emerald-fg', '--color-status-emerald', 0.10],
  ['action label, resting', '--color-action-fg',         '--color-action-bg',        1],
  ['action label, hover',   '--color-action-fg',         '--color-action-bg-hover',  1],
  ['action label, pressed', '--color-action-fg',         '--color-action-bg-active', 1],
  ['body text on a sheet', '--color-text-primary',      null,                     0],
  ['secondary on a sheet', '--color-text-secondary',    null,                     0],
  ['muted on a sheet',     '--color-text-muted',        null,                     0],
  // A cavity is dark in BOTH modes, so its text is mode-invariant and is not any of the
  // sheet rows above (text-primary is #0F172A in light: 1.00:1 on a #0F172A cavity).
  ['text on a cavity',      '--color-text-on-sunken',           '--color-surface-sunken', 1],
  ['secondary on a cavity', '--color-text-on-sunken-secondary', '--color-surface-sunken', 1],
  // The landing example's stage-placeholder caption is coloured with the raw status role
  // (--color-status-cyan, not its -fg rung) directly on the cavity. Declared so it is measured.
  ['status-cyan on a cavity', '--color-status-cyan',             '--color-surface-sunken', 1],
];

const _hexOnly = (v) => /^#[0-9a-f]{6}$/i.test((v || '').trim());
const _rgb = (v) => { const h = v.trim().replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
const _lin8 = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const _Y = (v) => 0.2126 * _lin8(v[0]) + 0.7152 * _lin8(v[1]) + 0.0722 * _lin8(v[2]);
const _ratio = (a, b) => { const x = _Y(a), y = _Y(b), hi = Math.max(x, y), lo = Math.min(x, y); return (hi + 0.05) / (lo + 0.05); };
const _mix = (c, alpha, back) => [0, 1, 2].map((i) => alpha * c[i] + (1 - alpha) * back[i]);
// A translucent surface value, composited over the ground it sits on.
const _flatten = (value, ground) => {
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/i.exec(value || '');
  if (m) return _mix([+m[1], +m[2], +m[3]], m[4] === undefined ? 1 : +m[4], ground);
  return _hexOnly(value) ? _rgb(value) : null;
};

// A semantic role's resolved value in one mode. Shared by 4f and 4q.
const readRoleIn = (isDark, name) => {
  const path2 = Object.keys(flat).find((k) => cssName(k) === name);
  if (!path2) return null;
  const t = flat[path2];
  const raw = isDark
    ? ((t.$extensions && t.$extensions['design.vellum.mode'] && t.$extensions['design.vellum.mode'].dark) || t.$value)
    : t.$value;
  return resolve(raw);
};

// A pairing that cannot be measured is an ERROR, never a pass (DECISIONS 006: a guard that
// matches too narrowly is worse than no guard). The only way out is to name the pairing here
// with the reason its value cannot be a flat colour. Empty today: every pairing is measured.
const UNMEASURABLE = {
  // 'label of the pairing': 'why no contrast ratio can be computed for it (e.g. a gradient)',
};
for (const [label, reason] of Object.entries(UNMEASURABLE)) {
  if (!PAIRINGS.some((p) => p[0] === label)) fail(`CONTRAST — UNMEASURABLE names "${label}", which is not a declared pairing`);
  if (!String(reason || '').trim()) fail(`CONTRAST — "${label}" is excluded as unmeasurable without a stated reason`);
}

const pairRows = [];
let pairMeasured = 0;
for (const mode of ['LIGHT', 'DARK']) {
  const read = (name) => readRoleIn(mode === 'DARK', name);
  const ground = _flatten(read('--color-bg-canvas'), [255, 255, 255]);
  const sheet = ground && _flatten(read('--color-surface'), ground);
  if (!ground || !sheet) {
    fail(`CONTRAST — ${mode} mode is unmeasured: --color-bg-canvas (${JSON.stringify(read('--color-bg-canvas'))}) or --color-surface (${JSON.stringify(read('--color-surface'))}) does not resolve to a colour`);
    continue;
  }

  for (const [label, fgName, tintName, alpha] of PAIRINGS) {
    if (Object.prototype.hasOwnProperty.call(UNMEASURABLE, label)) continue;
    const fgVal = read(fgName);
    const tintVal = tintName ? read(tintName) : null;
    if (!_hexOnly(fgVal)) {
      fail(`CONTRAST — "${label}" in ${mode} is unmeasured: foreground ${fgName} resolves to ${JSON.stringify(fgVal)}, not a 6-digit hex`);
      continue;
    }
    if (tintName && !_hexOnly(tintVal)) {
      fail(`CONTRAST — "${label}" in ${mode} is unmeasured: background ${tintName} resolves to ${JSON.stringify(tintVal)}, not a 6-digit hex`);
      continue;
    }
    const bg = tintName ? _mix(_rgb(tintVal), alpha, sheet) : sheet;
    const v = _ratio(_rgb(fgVal), bg);
    if (!Number.isFinite(v)) {
      fail(`CONTRAST — "${label}" in ${mode} is unmeasured: the ratio is ${v}`);
      continue;
    }
    pairMeasured++;
    if (v < AA) {
      fail(`CONTRAST — ${label} in ${mode}: ${v.toFixed(2)}:1, below AA (${fgName} on ${tintName ? tintName + ' at ' + alpha * 100 + '%' : 'the sheet'})`);
      pairRows.push(`| ${label} | ${mode} | \`${v.toFixed(2)}:1\` | \`>= ${AA}\` |`);
    }
  }
}
// Every declared pairing, in both modes, is either measured or named in UNMEASURABLE.
const pairExpected = (PAIRINGS.length - Object.keys(UNMEASURABLE).length) * 2;
if (pairMeasured !== pairExpected) {
  fail(`CONTRAST — ${pairMeasured} of ${pairExpected} expected pairing measurements were made; the rest were not measured`);
}
if (pairRows.length) driftRows.push(...pairRows);

// 4f, non-text. A control's boundary is how a reader finds it, and WCAG 1.4.11 asks 3:1 for
// it. The edge is translucent, so it is composited over what it sits on, in both modes, on
// the ground and on a sheet. The control edge stood at 1.31:1 in light and 1.57:1 in dark
// until DECISIONS 034. A value that cannot be composited is a failure, never a pass.
{
  const NON_TEXT = 3;
  const EDGES = [
    ['control edge', '--color-action-border'],
  ];
  let edgeMeasured = 0;
  for (const mode of ['LIGHT', 'DARK']) {
    const read = (name) => readRoleIn(mode === 'DARK', name);
    const ground = _flatten(read('--color-bg-canvas'), [255, 255, 255]);
    const sheet = ground && _flatten(read('--color-surface'), ground);
    for (const [label, name] of EDGES) {
      for (const [where, under] of [['the ground', ground], ['a sheet', sheet]]) {
        const edge = under && _flatten(read(name), under);
        const v = edge ? _ratio(edge, under) : NaN;
        if (!Number.isFinite(v)) {
          fail(`CONTRAST — ${label} (${name}) on ${where} in ${mode} is unmeasured: ${JSON.stringify(read(name))} does not composite to a colour`);
          continue;
        }
        edgeMeasured++;
        if (v < NON_TEXT) {
          fail(`CONTRAST — ${label} on ${where} in ${mode}: ${v.toFixed(2)}:1, below the ${NON_TEXT}:1 WCAG 1.4.11 asks of a control's boundary (${name}; DECISIONS 034)`);
          driftRows.push(`| ${label} on ${where} | ${mode} | \`${v.toFixed(2)}:1\` | \`>= ${NON_TEXT}\` |`);
        }
      }
    }
  }
  if (edgeMeasured !== EDGES.length * 4) fail(`CONTRAST — ${edgeMeasured} of ${EDGES.length * 4} control-edge measurements were made; the rest were not measured`);
}


// 4f-cta. The main button (DECISIONS 081). One button per page takes the brand colour, so its five roles are
// measured like the pairings above, in both modes, and are regenerated from the brand by derive_ramp.js --cta so
// a hand-tuned value cannot stand. The measuring here uses this file's own luminance, not derive_ramp.js's, so the
// tool cannot approve itself: a label reaches 4.5:1 on its fill (resting, hover, pressed), and the fill, or its
// edge where there is one, stands 3:1 off the page, which is the canvas AND the lamp window's edge (L* 88 light,
// L* 20 dark). A page can be anywhere between them, and the worse of the two counts. Vellum's own roles come from
// tokens.json; a site's from the roles it declares. A site that sets its own brand declares its own (below).
const CTA_PROPS = ['bg', 'bg-hover', 'bg-active', 'fg', 'edge'];
const CTA_SLOT = { bg: 'bg', hover: 'bg-hover', active: 'bg-active', label: 'fg', edge: 'edge' };
const ctaRows = [];
let ctaMeasured = 0;
// vals: { light: { bg, 'bg-hover', 'bg-active', fg, edge }, dark: {...} }, each a 6-digit hex or `transparent`. Returns faults.
const measureCta = (vals, where) => {
  const faults = [];
  const win = BUILD.lampWindow(tokens);
  for (const mode of ['light', 'dark']) {
    const v = vals[mode] || {};
    const pageHexes = [readRoleIn(mode === 'dark', '--color-bg-canvas'), BUILD.colour.rgbHex(BUILD.colour.greyAt(win[mode]))];
    if (!pageHexes.every(_hexOnly)) { faults.push(`${where}, ${mode}: the page colours did not resolve (${pageHexes.join(', ')})`); continue; }
    const pages = pageHexes.map(_rgb);
    const need = (name) => {
      if (name === 'edge' ? !(v.edge === 'transparent' || _hexOnly(v.edge)) : !_hexOnly(v[name])) {
        faults.push(`${where}, ${mode}: --color-cta-${name} is ${JSON.stringify(v[name])}, not a 6-digit hex${name === 'edge' ? ' or transparent' : ''}`);
        return false;
      }
      return true;
    };
    if (!CTA_PROPS.every(need)) continue;
    const hasEdge = v.edge !== 'transparent';
    for (const state of ['bg', 'bg-hover', 'bg-active']) {
      const label = _ratio(_rgb(v.fg), _rgb(v[state]));
      ctaMeasured++;
      if (label < AA) faults.push(`${where}, ${mode}: the label (${v.fg}) on --color-cta-${state} (${v[state]}) is ${label.toFixed(2)}:1, below ${AA}:1`);
      if (!hasEdge) {
        const off = Math.min(...pages.map((pg) => _ratio(_rgb(v[state]), pg)));
        ctaMeasured++;
        if (off < 3) faults.push(`${where}, ${mode}: with no edge, --color-cta-${state} (${v[state]}) stands ${off.toFixed(2)}:1 off the page, below 3:1; the role needs an edge (derive_ramp.js --cta)`);
      }
    }
    if (hasEdge) {
      const off = Math.min(...pages.map((pg) => _ratio(_rgb(v.edge), pg)));
      ctaMeasured++;
      if (off < 3) faults.push(`${where}, ${mode}: the edge ${v.edge} stands ${off.toFixed(2)}:1 off the page, below 3:1`);
    }
  }
  return faults;
};
// The roles a tool would print for a brand colour, in the same shape.
const ctaFromTool = (hex) => {
  const d = deriveTool.deriveCta(hex), out = {};
  for (const mode of ['light', 'dark']) {
    const x = d[mode];
    out[mode] = { bg: x.fill.toUpperCase(), 'bg-hover': x.hover.toUpperCase(), 'bg-active': x.active.toUpperCase(), fg: x.label.toUpperCase(), edge: x.edge ? x.edge.toUpperCase() : 'transparent' };
  }
  return out;
};
const ctaDiff = (have, want) => {
  const diffs = [];
  for (const mode of ['light', 'dark']) for (const p of CTA_PROPS) {
    const a = String((have[mode] || {})[p] || '').toLowerCase(), b = String(want[mode][p]).toLowerCase();
    if (a !== b) diffs.push(`${mode} ${p}: ${a || 'missing'}, the tool derives ${b}`);
  }
  return diffs;
};
{
  if (!deriveTool || typeof deriveTool.deriveCta !== 'function') {
    fail('CTA (4f-cta) — derive_ramp.js is unavailable or has no deriveCta, so the main button\'s roles cannot be regenerated (DECISIONS 081)');
  } else {
    // Vellum's own roles, from tokens.json, against brand 1.
    const own = { light: {}, dark: {} };
    for (const p of CTA_PROPS) for (const mode of ['light', 'dark']) {
      const v = readRoleIn(mode === 'dark', `--color-cta-${p}`);
      own[mode][p] = typeof v === 'string' ? v.trim() : v;
    }
    // Vellum's own theme draws its main button in ink, like every other button (DECISIONS 085): its sky is a lamp colour, not a brand.
    // So its roles must equal the action roles, mode by mode, with no edge. The "regenerated from the brand" check below is for a site
    // that brings its own brand (4ag).
    const inkOf = { bg: '--color-action-bg', 'bg-hover': '--color-action-bg-hover', 'bg-active': '--color-action-bg-active', fg: '--color-action-fg' };
    for (const mode of ['light', 'dark']) {
      for (const [p, action] of Object.entries(inkOf)) {
        const want = readRoleIn(mode === 'dark', action);
        if (String(own[mode][p]).toLowerCase() !== String(want).toLowerCase()) fail(`CTA (4f-cta) — Vellum's own --color-cta-${p} in ${mode} is ${own[mode][p]}, but Vellum's own theme draws its main button in ink: it must equal ${action} (${want}). Its sky is a lamp colour, not a brand (DECISIONS 085)`);
      }
      if (String(own[mode].edge).toLowerCase() !== 'transparent') fail(`CTA (4f-cta) — Vellum's own --color-cta-edge in ${mode} is ${own[mode].edge}; the ink fill needs no edge, so it must be transparent (DECISIONS 085)`);
    }
    for (const f of measureCta(own, "Vellum's main button (tokens.json)")) fail(`CTA (4f-cta) — ${f} (DECISIONS 081)`);
    ctaRows.push(['own', 'Vellum', 'ink']);
  }
}


// 4ag. The main button, per page and per site (DECISIONS 081, 084). "A view" is a page, so the check counts the buttons marked
// `btn-cta` in each HTML file: at most one. A button is marked in a class attribute written with double quotes, single quotes or
// none, or by a script that adds the class (classList.add, className =). A page may carry the same main button twice, once for
// desktop and once in a mobile menu, with one of the two shown at any width: the copy is marked `data-cta-duplicate` (any
// quoting) and is counted once with its original, and a page with only marked copies fails. A site that sets its own brand carries
// its own five roles (derive_ramp.js --cta), because without them the button would take Vellum's sky; the two example sites always
// carry them, and any other consumer site must as soon as it uses the class. The brand is read from the page and from the
// stylesheets it links (not styles.css or field.css), and it must be a 6-digit hex there: the roles are derived from it, so
// another form fails clearly rather than skipping the check. Declared roles are regenerated from one of the site's brand colours
// and measured by 4f-cta's own function. A page with no main button has no obligation beyond that.
{
  const ctaPages = sourceFiles.filter((f) => /\.html$/.test(f));
  let pagesWithCta = 0, sitesChecked = 0;
  const blank = (s) => s.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, '')).replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''));
  const attrOf = (attrs, name) => {
    const m = new RegExp('(?:^|[\\s"\'])' + name + '(?:\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s"\'>=`]+)))?(?=[\\s/>]|$)', 'i').exec(attrs);
    return m ? { present: true, value: m[1] ?? m[2] ?? m[3] ?? '' } : { present: false, value: '' };
  };
  // The main buttons of a page's markup: { total, marked, duplicates, dynamic }.
  const countCtas = (text) => {
    let marked = 0, duplicates = 0;
    for (const tag of text.matchAll(/<([a-zA-Z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g)) {
      if (!attrOf(tag[2], 'class').value.split(/\s+/).includes('btn-cta')) continue;
      if (attrOf(tag[2], 'data-cta-duplicate').present) duplicates++; else marked++;
    }
    // A script that adds the class to a button is a main button too.
    const dynamic = [...text.matchAll(/classList\s*\.\s*(?:add|toggle)\s*\([^)]*['"]btn-cta['"]|className\s*=\s*['"][^'"]*\bbtn-cta\b|setAttribute\s*\(\s*['"]class['"]\s*,\s*['"][^'"]*\bbtn-cta\b/g)].length;
    return { marked, duplicates, dynamic };
  };
  for (const file of ctaPages) {
    const raw = fs.readFileSync(file, 'utf8');
    const text = blank(raw);
    const { marked, duplicates, dynamic } = countCtas(text);
    const used = marked + dynamic;
    if (used + duplicates > 0) pagesWithCta++;
    if (used > 1) fail(`CTA (4ag) — ${rel(file)} marks ${used} buttons btn-cta (counting any that a script adds); the brand-coloured main button is one per page, and every other button stays ink. If a mobile menu repeats the same button and only one of the two is shown at any width, mark the copy data-cta-duplicate (GRAMMAR §2.5, DECISIONS 081, 084)`);
    if (duplicates > 0 && used === 0) fail(`CTA (4ag) — ${rel(file)} has ${duplicates} btn-cta button(s) marked data-cta-duplicate and no original; a duplicate repeats the page's one main button (GRAMMAR §2.5, DECISIONS 084)`);
    if (!implFiles.includes(file)) continue;
    // The page's own CSS, and the local stylesheets it links other than the system's own.
    let css = text;
    for (const link of text.matchAll(/<link\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
      const href = attrOf(link[1], 'href').value;
      if (!/stylesheet/i.test(attrOf(link[1], 'rel').value) || !href || /^[a-z]+:|^\/\//i.test(href) || /(^|\/)(styles|field)\.css(\?|#|$)/.test(href)) continue;
      const target = path.resolve(path.dirname(file), href.replace(/[?#].*$/, ''));
      if (fs.existsSync(target)) css += '\n' + blank(fs.readFileSync(target, 'utf8'));
    }
    const brandDecls = [...css.matchAll(/--brand-(\d+)\s*:\s*([^;}]+)/gi)].map((m) => ({ n: m[1], value: m[2].trim() }));
    const brands = brandDecls.filter((d) => /^#[0-9a-f]{6}$/i.test(d.value)).map((d) => d.value.toUpperCase());
    const nonHex = brandDecls.filter((d) => !/^#[0-9a-f]{6}$/i.test(d.value));
    const declared = { light: {}, dark: {} };
    let twice = false;
    for (const m of css.matchAll(/--color-cta-(bg-hover|bg-active|bg|fg|edge)\s*:\s*(#[0-9a-f]{6}|transparent)\s*;/gi)) {
      const head = css.slice(0, css.lastIndexOf('{', m.index));
      const selector = head.slice(Math.max(head.lastIndexOf('}'), head.lastIndexOf('{')) + 1);
      const mode = /data-theme\s*=\s*["']dark["']/i.test(selector) ? 'dark' : 'light';
      if (declared[mode][m[1]] !== undefined) twice = true;
      declared[mode][m[1]] = m[2].toLowerCase() === 'transparent' ? 'transparent' : m[2].toUpperCase();
    }
    const any = Object.keys(declared.light).length + Object.keys(declared.dark).length;
    if (nonHex.length && (used + duplicates > 0 || any)) {
      for (const d of nonHex) fail(`CTA (4ag) — ${rel(file)} declares --brand-${d.n}: ${d.value}, which is not a 6-digit hex, so its main-button roles cannot be derived or checked; write the brand as hex (derive_ramp.js takes nothing else, GRAMMAR §3.3, DECISIONS 084)`);
      continue;
    }
    if (!brands.length) continue;
    const mustCarry = used + duplicates > 0 || SITE_EXAMPLES.some((d) => file.startsWith(path.join(EXAMPLES, d) + path.sep));
    if (!any) {
      if (mustCarry) fail(`CTA (4ag) — ${rel(file)} sets its own brand but declares no main-button roles, so its btn-cta would be Vellum's sky; paste \`node systems/vellum/derive_ramp.js "${brands[0]}" --cta\` (DECISIONS 081)`);
      continue;
    }
    sitesChecked++;
    if (twice) fail(`CTA (4ag) — ${rel(file)} declares a main-button role twice in one mode (DECISIONS 081)`);
    if (!deriveTool || typeof deriveTool.deriveCta !== 'function') continue;
    const diffsPer = brands.map((b) => ctaDiff(declared, ctaFromTool(b)));
    if (!diffsPer.some((d) => d.length === 0)) {
      for (const d of diffsPer[0]) fail(`CTA (4ag) — ${rel(file)}'s main button disagrees with derive_ramp.js "${brands[0]}" --cta: ${d}. The roles are derived, not chosen (DECISIONS 081)`);
    }
    for (const f of measureCta(declared, `${rel(file)}'s main button`)) fail(`CTA (4ag) — ${f} (DECISIONS 081)`);
  }
  ctaRows.push(['pages', `${ctaPages.length} page(s), ${pagesWithCta} with a main button`, `${sitesChecked} site(s) carry their own roles`]);
  if (pagesWithCta === 0) fail('CTA (4ag) — no page uses btn-cta, so the check has nothing to count and cannot have failed on anything (DECISIONS 006)');
  if (ctaMeasured < 12) fail(`CTA (4f-cta) — only ${ctaMeasured} main-button measurements were made; expected the system's own and each site's (DECISIONS 006)`);
}

// 4ag, print. The main button is the one screen colour that is not a neutral, and paper has two inks (GRAMMAR §2.11), so styles.css's
// @media print block must put it back to the ink the other buttons print in: the .btn-primary.btn-cta rule sets background-color,
// color and border-color to the action roles, each !important (a site's own roles come later and would otherwise win).
{
  const cssText = fs.readFileSync(path.join(DS, 'styles.css'), 'utf8').replace(/\r\n/g, '\n');
  const start = cssText.indexOf('@media print {');
  let printBlock = '';
  if (start >= 0) {
    let depth = 0;
    for (let i = cssText.indexOf('{', start); i < cssText.length; i++) {
      if (cssText[i] === '{') depth++;
      else if (cssText[i] === '}' && --depth === 0) { printBlock = cssText.slice(start, i + 1); break; }
    }
  }
  const rule = /(^|[}\s,])\.btn-primary\.btn-cta\s*\{([^}]*)\}/.exec(printBlock);
  if (!printBlock) fail('CTA (4ag-print) — styles.css has no @media print block, so the main button\'s print rule cannot be checked (DECISIONS 084)');
  else if (!rule) fail('CTA (4ag-print) — the @media print block does not neutralise .btn-primary.btn-cta, so the main button prints as a brand-coloured block; paper has two inks (GRAMMAR §2.11, DECISIONS 084)');
  else {
    for (const [prop, role] of [['background-color', '--color-action-bg'], ['color', '--color-action-fg'], ['border-color', '--color-action-bg']]) {
      if (!new RegExp('(^|[;\\s])' + prop + '\\s*:\\s*var\\(' + role + '\\)\\s*!important').test(rule[2])) {
        fail(`CTA (4ag-print) — in @media print, .btn-primary.btn-cta must set ${prop}: var(${role}) !important, so the main button prints in the ink of the other buttons (GRAMMAR §2.11, DECISIONS 084)`);
      }
    }
  }
}

// 4g. every GRAMMAR section cross-reference resolves to a real section
const grammarPath = path.join(DS, '..', 'spec', 'GRAMMAR.md');
let grammarRefs = 0;
if (!fs.existsSync(grammarPath)) {
  fail('GRAMMAR.md is missing, so check 4g could not resolve a single § reference');
} else {
  const grammarText = fs.readFileSync(grammarPath, 'utf8');
  const sections = new Set(
    [...grammarText.matchAll(/^###\s+(\d+\.\d+)\s/gm)].map((m) => m[1])
  );
  // Where a reference is allowed to appear. Release notes are frozen history.
  const refFiles = sourceFiles.filter(
    (f) => /\.(md|js|html)$/.test(f) && !/VERIFICATION\.md$/.test(f)
  );
  const specDir = path.join(DS, '..', 'spec');
  for (const f of ['GRAMMAR.md', 'DESIGN.md', 'DECISIONS.md', 'PROMPT_TEMPLATE.md']) {
    const full = path.join(specDir, f);
    if (fs.existsSync(full) && !refFiles.includes(full)) refFiles.push(full);
  }
  for (const file of refFiles) {
    const text = fs.readFileSync(file, 'utf8');
    text.split('\n').forEach((line, i) => {
      // Only GRAMMAR sections are numbered this way; DESIGN uses single digits.
      for (const m of line.matchAll(/GRAMMAR[^\n]{0,12}?§(\d+\.\d+)|§(\d+\.\d+)/g)) {
        const ref = m[1] || m[2];
        grammarRefs++;
        // DESIGN.md §5.1 and validate_system's own §-labelled checks are grammar refs too,
        // but a reference to a section that does not exist is always wrong.
        if (!sections.has(ref) && /^[23]\./.test(ref)) {
          fail(`Dangling reference §${ref} at ${rel(file)}:${i + 1} — no such section in GRAMMAR.md`);
          driftRows.push(`| \`${rel(file)}:${i + 1}\` | cross-reference | \`§${ref}\` | no such section |`);
        }
      }
    });
  }
  if (grammarRefs === 0) fail('Check 4g found 0 § references across the system and spec, so it resolved nothing. The spec cites GRAMMAR sections throughout, so the pattern has stopped matching (DECISIONS 006).');
}


// 4h. consumer sites must not hardcode a value the system already owns
const systemColours = new Map();
for (const [p2, t] of Object.entries(flat)) {
  // Vellum's own brand palette is identity too (DECISIONS 046): a site hardcoding #38BDF8 is lit
  // by Vellum's sky whether it reached it through a lamp or a literal.
  if (!/^primitive\.color\.|^semantic\.brand\./.test(p2)) continue;
  const v = (t.$value || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
    systemColours.set(`${r},${g},${b}`, p2);
  }
}
// Neutrals and the two grounds are shared furniture, not identity.
const SHARED = /^primitive\.color\.(neutral|ground-light|ground-dark|white|black|steel)/;

// A page whose job is to DISPLAY the system's values has to type them. Inside <code> only,
// 4h does not look; check the block after 4z compares exactly those <code> literals to the tokens, so
// the exemption is a swap of guards, not a hole. Outside <code> the page is held as before.
const DOC_PAGES = [path.join(EXAMPLES, 'document', 'spec.html')];

let brandLiterals = 0;
for (const file of new Set(implFiles.concat(exampleFiles))) {
  if (!/\.(html|css)$/.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  // A site with a status-set marker (GRAMMAR §3.9) states its status colours as derived values:
  // the marker verifies each one against the theme or --custom in check 3.9, so they are not the
  // site quietly wearing Vellum's palette. The marker must be real: one written inside a comment
  // does not count. Its own line is not exempt, and neither are added status seeds.
  const uncommented = text
    .replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ''))
    .replace(/<!--[\s\S]*?-->/g, (s) => s.replace(/[^\n]/g, ''));
  const markerFile = /--status-set\s*:/.test(uncommented);
  text.split('\n').forEach((rawLine, i) => {
    const statusFree = markerFile
      ? rawLine.replace(/--(?:color-status-[a-z0-9-]*|status-(?!set\b)[a-z0-9-]*)\s*:\s*[^;}]+;?/gi, '')
      : rawLine;
    const line = DOC_PAGES.includes(file) ? statusFree.replace(/<code>[^<]*<\/code>/g, '<code></code>') : statusFree;
    const seen = new Set();
    // #RRGGBBAA and space-separated rgb() are the same owned colour in another
    // notation. rgba(r, g, b, a) was already a leak at any alpha, but `\b` after six
    // hex digits refused #D98E1ECC and the comma-only pattern refused rgb(217 142 30).
    for (const m of line.matchAll(/#([0-9a-f]{6})(?:[0-9a-f]{2})?\b|rgba?\(\s*(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})/gi)) {
      brandLiterals++;
      let key;
      if (m[1]) {
        const [r, g, b] = [0, 2, 4].map((k) => parseInt(m[1].slice(k, k + 2), 16));
        key = `${r},${g},${b}`;
      } else {
        key = `${+m[2]},${+m[3]},${+m[4]}`;
      }
      const owner = systemColours.get(key);
      if (owner && !SHARED.test(owner) && !seen.has(key)) {
        seen.add(key);
        fail(`BRAND LEAK — ${rel(file)}:${i + 1} hardcodes ${m[0]}, which is \`${owner}\`; a site's colours are its own (GRAMMAR §3.3)`);
        driftRows.push(`| \`${rel(file)}:${i + 1}\` | brand leak | \`${m[0]}\` | \`${owner}\` |`);
      }
    }
  });
}
// Every site declares its own brand hex and ramp, so the scan always has colours to
// compare. None means the pattern has stopped matching.
if (brandLiterals === 0) fail('BRAND LEAK — check 4h read 0 colour literals across the sites and examples, so it compared nothing. Each site declares its own brand ramp, so the pattern has stopped matching (DECISIONS 006).');


// 4i. one mechanism for dark mode. Two selectors applied at two levels means a
// token can be "applied" and silently not apply — see DECISIONS 009.
for (const file of styleFiles) {
  const text = fs.readFileSync(file, 'utf8');
  text.split('\n').forEach((line, i) => {
    if (/\bdark-theme\b/.test(line)) {
      fail(`DUAL DARK MECHANISM — ${rel(file)}:${i + 1} uses \`.dark-theme\`; the only dark selector is [data-theme="dark"] on <html> (GRAMMAR §2, DECISIONS 009)`);
    }
  });
}


// Every colour in a declaration, and the opacity it is drawn at. Shared by 4u, which holds
// dark shadows and sheet edges to zero, and by 4j, which holds a lamp's colour to opaque.
//
// Returns { alphas, unread }. `unread` lists every colour whose opacity cannot be
// read, and the whole declaration when it holds no colour at all (`none`, a bare
// var()). It began as the lamps' reader, when a lamp was one gradient string whose
// colour-mix() carried its opacity (DECISIONS 019). The old reader knew two
// spellings and returned nothing for any other, and nothing to compare passed:
// rgb(6 182 212 / 0.9), three and a half times the dark ceiling, built clean.
const lampColours = (decl) => {
  const alphas = [];
  const unread = [];
  const num = (s) => {
    const t = String(s).trim();
    if (/^\d*\.?\d+%$/.test(t)) return parseFloat(t) / 100;
    if (/^\d*\.?\d+$/.test(t)) return parseFloat(t);
    return null;
  };
  const closeOf = (text, open) => {
    let depth = 0;
    for (let i = open; i < text.length; i++) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')' && --depth === 0) return i;
    }
    return -1;
  };
  const splitTop = (s) => {
    const parts = [];
    let depth = 0, start = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') depth--;
      else if (s[i] === ',' && depth === 0) { parts.push(s.slice(start, i)); start = i + 1; }
    }
    parts.push(s.slice(start));
    return parts.map((p) => p.trim());
  };
  // A colour function's arguments, comma or space syntax. Three channels and no
  // alpha is opaque.
  const rgbAlpha = (args) => {
    if (args.includes('var(')) return null;
    if (args.includes(',')) {
      const p = args.split(',');
      if (p.length === 3) return 1;
      return p.length === 4 ? num(p[3]) : null;
    }
    const [chans, a] = args.split('/');
    if (chans.trim().split(/\s+/).length !== 3) return null;
    return a === undefined ? 1 : num(a);
  };
  // Any colour function: rgb/hsl take either syntax; hwb, lab, lch, oklab and oklch
  // take the space syntax; color() carries its colour space as a first token.
  const fnAlpha = (name, args) => {
    const n = name.toLowerCase();
    if (n === 'color-mix') return mixAlpha(args);
    if (n === 'color') return rgbAlpha(args.replace(/^\s*\S+\s+/, ''));
    return rgbAlpha(args);
  };
  const hexAlpha = (h) => (h.length === 5 ? parseInt(h[4] + h[4], 16) / 255
    : h.length === 9 ? parseInt(h.slice(7), 16) / 255 : 1);
  // color-mix(in <space>, <colour> [P%], transparent [Q%]), in either order.
  const mixAlpha = (args) => {
    const p = splitTop(args);
    if (p.length !== 3 || !/^in\s/.test(p[0])) return null;
    const comps = p.slice(1).map((c) => {
      let m = /^(.*?)\s+(\d*\.?\d+)%$/.exec(c);
      if (m) return { colour: m[1].trim(), pct: parseFloat(m[2]) };
      m = /^(\d*\.?\d+)%\s+(.*)$/.exec(c);
      if (m) return { colour: m[2].trim(), pct: parseFloat(m[1]) };
      return { colour: c, pct: undefined };
    });
    const t = comps.findIndex((c) => c.colour === 'transparent');
    if (t === -1) return null;
    const c = comps[1 - t];
    let pc = c.pct, pt = comps[t].pct;
    if (pc === undefined && pt === undefined) { pc = 50; pt = 50; }
    else if (pc === undefined) pc = 100 - pt;
    else if (pt === undefined) pt = 100 - pc;
    const sum = pc + pt;
    if (!(sum > 0)) return null;
    // The colour's own opacity: a var() or a keyword is taken as opaque, as it
    // always was here; a literal with an alpha of its own multiplies in.
    let own = 1;
    const fn = /^([a-z-]+)\(/i.exec(c.colour);
    if (fn && fn[1].toLowerCase() !== 'var') own = fnAlpha(fn[1], c.colour.slice(fn[0].length, c.colour.lastIndexOf(')')));
    else if (/^#[0-9a-f]{3,8}$/i.test(c.colour)) own = hexAlpha(c.colour);
    if (own === null) return null;
    return own * (pc / sum) * Math.min(1, sum / 100);
  };

  const re = /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|color)\(|#[0-9a-f]{3,8}\b/gi;
  let m;
  while ((m = re.exec(decl)) !== null) {
    if (m[0].startsWith('#')) { alphas.push(hexAlpha(m[0])); continue; }
    const open = m.index + m[0].length - 1;
    const close = closeOf(decl, open);
    if (close === -1) { unread.push(decl.slice(m.index).trim()); break; }
    const args = decl.slice(open + 1, close);
    const a = fnAlpha(m[1], args);
    if (a === null || !Number.isFinite(a)) unread.push(decl.slice(m.index, close + 1));
    else alphas.push(Math.round(a * 10000) / 10000);
    re.lastIndex = close + 1;
  }
  if (alphas.length === 0 && unread.length === 0) unread.push(decl.trim());
  return { alphas, unread };
};

/*
 * The lamps, as DECISIONS 064 declares them. Each lamp, in each mode, is two values: a
 * colour (--lamp-a-color) and the peak opacity it is drawn at (--lamp-a-opacity, a number
 * from 0 to 1). build.js turns them into .light-table's opaque layers. Shared by 4j, 4p,
 * 4r and the §3.5 palette check, so all four read one declaration the same way.
 */
// The lamps the profile sizes, in its order. Not a fixed three: the count may grow (DECISIONS 076).
const LAMP_KEYS = keys((((tokens.semantic.lamp || {}).$extensions || {})['design.vellum.profile'] || {}).size || {});
if (!LAMP_KEYS.length) fail('GRAMMAR §3.5 — the profile on semantic.lamp sizes no lamps, so no lamp check can read one (DECISIONS 064, 076).');
const LAMP_DECL = /--lamp-([a-z])-(color|opacity)\s*:\s*([^;]+)/g;
// (?![-\w]) and not \b: a hyphen is a non-word character, so `palette-foo` would pass \b as `palette`.
const PAIR_MARKER = /--lamp-set\s*:\s*palette(?![-\w])/;

/** A lamp token's raw value for one mode: `semantic.lamp.<k>-<prop>`. */
const systemLamp = (k, prop, mode) => {
  const t = tokens.semantic.lamp && tokens.semantic.lamp[`${k}-${prop}`];
  if (!t) return undefined;
  const ext = t.$extensions && t.$extensions[MODE_EXT];
  return mode === 'dark' && ext && ext.dark !== undefined ? ext.dark : t.$value;
};

/** A lamp's opacity as a number, or null when it is not a plain number (or N%). */
const lampOpacity = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v === undefined ? '' : v).replace(/!important/i, '').trim();
  if (/^\d*\.?\d+$/.test(t)) return parseFloat(t);
  if (/^\d*\.?\d+%$/.test(t)) return parseFloat(t) / 100;
  return null;
};

/** Blank generated blocks, HTML comments and CSS comments while keeping newlines so line numbers hold. */
const stripForScan = (rawText) => {
  const keep = (s) => s.replace(/[^\n]/g, ' ');
  return rawText
    .replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, keep)
    .replace(/GENERATED:LAMPS:START[\s\S]*?GENERATED:LAMPS:END/g, keep)
    .replace(/<!--[\s\S]*?-->/g, keep)
    .replace(/\/\*[\s\S]*?\*\//g, keep);
};

/**
 * Every lamp declaration a page or stylesheet makes outside the generated blocks, with the
 * modes it holds in. A rule on the root in dark ([data-theme="dark"]) is dark; a rule on
 * the root otherwise (:root, html) is light; any other rule sits nearer the table than the
 * root's mode values, and an inline style outranks them both, so either holds in both modes.
 * Comments (CSS and HTML) are blanked to their newlines, so line numbers still hold.
 */
const lampDeclsIn = (rawText) => {
  // Most files declare no lamp. The block scan below is slow on long brace-free text, so
  // they return here.
  if (!/--lamp-[a-z]-(?:color|opacity)\s*:/.test(rawText)) return [];
  const text = stripForScan(rawText);
  const lineAt = (i) => text.slice(0, i).split('\n').length;
  const decls = [];
  // Each innermost block whose body names a lamp. Its selector is the text back to the brace
  // before it. (One regex holding both, ([^{}]*)\{...\}, backtracks quadratically over every
  // brace-free run and cost about half a second a pass; this finds the same blocks.)
  for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
    if (!/--lamp-[a-z]-(?:color|opacity)/.test(m[1])) continue;
    const open = m.index;
    const from = open === 0 ? 0 : Math.max(text.lastIndexOf('{', open - 1), text.lastIndexOf('}', open - 1)) + 1;
    const selector = text.slice(from, open).split(/[;}]/).pop().replace(/^[\s\S]*<style\b[^>]*>/i, '');
    const modes = /\[data-theme=["']?dark["']?\]/.test(selector) ? ['dark']
      : /(^|[\s,]):root\b|(^|[\s,])html\b|\[data-theme=["']?light["']?\]/.test(selector) ? ['light'] : ['light', 'dark'];
    const bodyStart = open + 1;
    // The pair palette_lamps.js prints (S8, DECISIONS 110) says so in each of its two rules; check 4ak holds what it declares.
    const marked = PAIR_MARKER.test(m[1]);
    for (const d of m[1].matchAll(LAMP_DECL)) {
      decls.push({ k: d[1], prop: d[2], value: d[3].trim(), modes, line: lineAt(bodyStart + d.index), inline: false, marked });
    }
  }
  for (const a of text.matchAll(/\sstyle=(?:"([^"]*)"|'([^']*)')/g)) {
    const body = a[1] !== undefined ? a[1] : a[2];
    const at = a.index + a[0].indexOf(body);
    for (const d of body.matchAll(LAMP_DECL)) {
      decls.push({ k: d[1], prop: d[2], value: d[3].trim(), modes: ['light', 'dark'], line: lineAt(at + d.index), inline: true });
    }
  }
  return decls;
};

/** What a page shows for each lamp, per mode: its own declarations over the system's. */
const lampsShown = (decls) => {
  const shown = {};
  for (const mode of ['light', 'dark']) {
    shown[mode] = {};
    for (const k of LAMP_KEYS) {
      shown[mode][k] = {
        color: { value: systemLamp(k, 'color', mode), own: false },
        opacity: { value: systemLamp(k, 'opacity', mode), own: false },
      };
    }
  }
  // Inline styles come last: they outrank every rule.
  for (const d of [...decls.filter((x) => !x.inline), ...decls.filter((x) => x.inline)]) {
    for (const mode of d.modes) shown[mode][d.k][d.prop] = { value: d.value, own: true, marked: Boolean(d.marked) };
  }
  return shown;
};

// 4j. lamp opacity stays within the bounds declared on semantic.lamp
const lampBounds = (tokens.semantic.lamp.$extensions || {})['design.vellum.bounds'];
if (!lampBounds) {
  fail('semantic.lamp declares no opacity bounds, so nothing constrains the light table');
} else {
  // A lamp in the pair palette_lamps.js prints (marked) is written at 0.5 or more, above the ceiling: its value is the tool's, held exactly by
  // check 4ak, so the ceiling is not asked of it. The floor and the readable-number rule still are (DECISIONS 110).
  const checkLamp = (where, value, mode, marked = false) => {
    const b = lampBounds[mode];
    if (!b) return;
    const a = lampOpacity(value);
    if (a === null) {
      fail(`GRAMMAR §3.5 — ${where}: lamp opacity cannot be read from \`${value}\` (${mode}), so it cannot be held to the ${b.min}–${b.max} band. Write --lamp-<x>-opacity as a number from 0 to 1. A lamp that is off is opacity 0 (DECISIONS 019, 064).`);
      driftRows.push(`| ${where} | lamp opacity (${mode}) | \`unreadable\` | \`${b.min}–${b.max}, or 0\` |`);
      return;
    }
    // Zero is not a dim lamp, it is no lamp — GRAMMAR §3.5 (DECISIONS 008) lets
    // dark mode run on two, and an unused lamp is not held to the floor that
    // exists to catch a lamp too faint to still be doing its job.
    if (a === 0) return;
    if (a < b.min) {
      fail(`GRAMMAR §3.5 — ${where}: lamp opacity ${a} is below the ${mode} floor of ${b.min}; a sheet has nothing left to diffuse`);
      driftRows.push(`| ${where} | lamp floor (${mode}) | \`${a}\` | \`>= ${b.min}\` |`);
    } else if (a > b.max && !marked) {
      fail(`GRAMMAR §3.5 — ${where}: lamp opacity ${a} is above the ${mode} ceiling of ${b.max}; the lamps stop being ambient light`);
      driftRows.push(`| ${where} | lamp ceiling (${mode}) | \`${a}\` | \`<= ${b.max}\` |`);
    }
  };

  // The system's own defaults, from the token file. Every lamp declares both values.
  for (const k of LAMP_KEYS) {
    for (const prop of ['color', 'opacity']) {
      if (!tokens.semantic.lamp[`${k}-${prop}`]) fail(`GRAMMAR §3.5 — semantic.lamp.${k}-${prop} is missing; every lamp declares a colour and an opacity, per mode (DECISIONS 064).`);
    }
    for (const mode of ['light', 'dark']) {
      if (tokens.semantic.lamp[`${k}-opacity`]) checkLamp(`semantic.lamp.${k}-opacity`, systemLamp(k, 'opacity', mode), mode);
    }
  }

  // Anything that repoints them.
  let lampRepoints = 0;
  for (const file of styleFiles) {
    for (const d of lampDeclsIn(fs.readFileSync(file, 'utf8'))) {
      if (d.prop !== 'opacity') continue;
      lampRepoints++;
      for (const mode of d.modes) checkLamp(`${rel(file)}:${d.line}${d.inline ? ' (inline style)' : ''}`, d.value, mode, d.marked);
    }
  }
  // Every site lights its own table in its brand hue (GRAMMAR §3.5), so there are
  // always repoints to read. None means the scan has stopped matching.
  if (lampRepoints === 0) fail('GRAMMAR §3.5 — check 4j found 0 lamp opacity repoints across every page and site, so it held nothing to the bands. Each site repoints its lamps, so the scan has stopped matching (DECISIONS 006).');
}

// 4j, the colour. A lamp's colour is opaque. build.js mixes it into the canvas colour at
// the lamp's opacity, so every stop comes out opaque and the rasteriser can dither the
// ramp; a translucent colour makes the stops translucent again and brings the banding
// back (DECISIONS 064). A var() is followed to its declaration: the page's own first, then
// the system's.
{
  const systemValue = (name, mode) => {
    const p = pathOf[name];
    if (!p || !flat[p]) return undefined;
    const ext = flat[p].$extensions && flat[p].$extensions[MODE_EXT];
    return String(resolve(mode === 'dark' && ext && ext.dark !== undefined ? ext.dark : flat[p].$value));
  };
  const literalOf = (value, own, mode) => {
    let v = String(value).trim();
    for (let i = 0; i < 8; i++) {
      const m = /^var\(\s*(--[a-z0-9-]+)\s*(?:,[^)]*)?\)$/i.exec(v);
      if (!m) return v;
      const next = own[m[1]] !== undefined ? own[m[1]] : systemValue(m[1], mode);
      if (next === undefined) return null;
      v = String(next).trim();
    }
    return null;
  };
  let coloursHeld = 0;
  const holdOpaque = (where, value, own, mode) => {
    coloursHeld++;
    const lit = literalOf(value, own, mode);
    if (lit === null) {
      fail(`GRAMMAR §3.5 — ${where}: lamp colour \`${value}\` (${mode}) leads to no declared colour, so it cannot be shown to be opaque (DECISIONS 064).`);
      return;
    }
    const { alphas, unread } = lampColours(lit);
    if (unread.length || alphas.length !== 1) {
      fail(`GRAMMAR §3.5 — ${where}: lamp colour \`${value}\` (${mode}) resolves to \`${lit}\`, whose opacity cannot be read, so it cannot be shown to be opaque. A lamp's colour is one opaque colour; its strength is --lamp-<x>-opacity (DECISIONS 064).`);
    } else if (alphas[0] !== 1) {
      fail(`GRAMMAR §3.5 — ${where}: lamp colour \`${value}\` (${mode}) is translucent (\`${lit}\`, opacity ${alphas[0]}). A translucent lamp colour makes the generated stops translucent and brings the banding back; use an opaque colour and set the strength with --lamp-<x>-opacity (DECISIONS 064).`);
      driftRows.push(`| ${where} | lamp colour (${mode}) | \`${lit}\` | \`opaque\` |`);
    }
  };
  for (const k of LAMP_KEYS) for (const mode of ['light', 'dark']) {
    const v = systemLamp(k, 'color', mode);
    if (v !== undefined) holdOpaque(`semantic.lamp.${k}-color`, String(resolve(v)), {}, mode);
  }
  for (const file of styleFiles) {
    if (/styles\.css$/.test(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    const decls = lampDeclsIn(text).filter((d) => d.prop === 'color');
    if (!decls.length) continue;
    // The page's own custom properties, last declaration wins. Mode is not tracked here: a
    // colour the page declares is a brand hex or a step, which do not change with the mode.
    const own = {};
    for (const m of text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[a-z0-9-]+)\s*:\s*([^;{}]+)/gi)) own[m[1]] = m[2].trim();
    for (const d of decls) for (const mode of d.modes) holdOpaque(`${rel(file)}:${d.line}${d.inline ? ' (inline style)' : ''}`, d.value, own, mode);
  }
  if (coloursHeld === 0) fail('GRAMMAR §3.5 — the lamp colour check held 0 colours to opaque, so it could not have failed on anything (DECISIONS 006, 064).');
}

/*
 * 4f-lamps. Text and control edges are measured against the lamps, not only the plain canvas
 * (DECISIONS 076, the owner's ruling 9 of 2026-11-21). 4f measures every pairing on a sheet laid
 * over the plain canvas. The lamps are behind every page, and they eat that margin: muted text
 * measured 4.68:1 on the canvas and 3.88:1 on the buttons card, over lamp A's peak. Four parts:
 *
 *   1. The window. Every lamp set, the system's and each page's or site's that repoints one, is
 *      drawn from its tokens (build.js fieldWorst: the same stops the layers are written from) at
 *      nine window shapes. Its worst point, the darkest in light and the brightest in dark, must
 *      stay inside semantic.lamp's design.vellum.window. Any number of lamps.
 *   2. The edge. Every text role and the control edge, on the bare field and on each sheet, at the
 *      window's edge. A solved role must reach its target there; any other text role, AA.
 *   3. The lamps themselves. The same, against each lamp set's actual worst colour, not a grey.
 *   4. The steps. Primary, secondary and muted text stay three steps at the window's edge, each
 *      at least STEP_L L* from the next, so solving one cannot merge it into another.
 *
 * Nothing here can pass on an empty comparison (DECISIONS 006).
 */
const windowRows = [];
{
  const C = BUILD.colour;
  const bflat = BUILD.flatten(tokens);
  const win = BUILD.lampWindow(tokens);
  // Each text step at least this far from the next, in both modes. The owner ruled for three
  // clearly distinct steps; dark's secondary-to-muted gap is 5.9 L* and light's 6.1 (DECISIONS 076).
  const STEP_L = 5;
  const STATUS_PATHS = Object.keys(flat).filter((p) => /^semantic\.color\.status-[a-z]+$/.test(p));
  const EDGE_ROLE = '--color-action-border';
  const TEXT_ROLES = ['--color-text-primary', '--color-text-secondary', '--color-text-muted'];
  const targetOf = (name) => { const s = SOLVED[pathOf[name]]; return s ? s.target : null; };
  const shipped = (name, mode) => String(readRoleIn(mode === 'dark', name));
  // What a mode's surfaces flatten to over a field: from the build's own reader, fed the shipped values.
  const surfaces = (field, mode) => BUILD.surfacesOver(field, flat, mode);
  let measured = 0;
  const measureOn = (where, field, mode, rows) => {
    for (const [onWhat, bg] of surfaces(field, mode)) {
      for (const name of TEXT_ROLES) {
        const fg = C.parseColour(shipped(name, mode));
        if (!fg || fg.a !== 1) { fail(`CONTRAST — ${name} in ${mode} is ${JSON.stringify(shipped(name, mode))}, not an opaque colour, so it cannot be measured against the lamps (DECISIONS 076)`); continue; }
        const need = targetOf(name) && SOLVED[pathOf[name]].modes.includes(mode) ? targetOf(name) : AA;
        const v = C.contrastOf(fg.rgb, bg);
        measured++;
        if (v < need - 1e-9) {
          fail(`CONTRAST — ${name} on ${onWhat} over ${where} in ${mode}: ${v.toFixed(2)}:1, below ${need}:1 (DECISIONS 076)`);
          driftRows.push(`| ${name} on ${onWhat}, ${where} | ${mode} | \`${v.toFixed(2)}:1\` | \`>= ${need}\` |`);
        }
        if (rows && name === '--color-text-muted') rows.push(['muted', onWhat, v]);
      }
      // A control sits on a field or a sheet; the nav holds controls too.
      const edge = C.flattenOver(shipped(EDGE_ROLE, mode), bg);
      const need = targetOf(EDGE_ROLE) || 3;
      const v = edge ? C.contrastOf(edge, bg) : NaN;
      if (!Number.isFinite(v)) { fail(`CONTRAST — ${EDGE_ROLE} in ${mode} does not composite to a colour over ${where}`); continue; }
      measured++;
      if (v < need - 1e-9) {
        fail(`CONTRAST — the control edge on ${onWhat} over ${where} in ${mode}: ${v.toFixed(2)}:1, below ${need}:1 (${EDGE_ROLE}; DECISIONS 034, 076)`);
        driftRows.push(`| control edge on ${onWhat}, ${where} | ${mode} | \`${v.toFixed(2)}:1\` | \`>= ${need}\` |`);
      }
      if (rows) rows.push(['edge', onWhat, v]);
      // The tinted state pill: its -fg text on PILL_TINT of its status over this surface. Solved to its
      // target like muted text, and held to it here (DECISIONS 076).
      for (const p of STATUS_PATHS) {
        const tint = C.parseColour(shipped(cssName(p), mode)), fg = C.parseColour(shipped(`${cssName(p)}-fg`, mode));
        if (!tint || !fg) { fail(`CONTRAST — ${cssName(p)}-fg in ${mode} cannot be measured on its tint (DECISIONS 076)`); continue; }
        const pv = C.contrastOf(fg.rgb, C.overRgb(tint.rgb, PILL_TINT, bg));
        const pneed = targetOf(`${cssName(p)}-fg`) || AA;
        measured++;
        if (pv < pneed - 1e-9) {
          fail(`CONTRAST — ${cssName(p)}-fg on its pill, on ${onWhat} over ${where} in ${mode}: ${pv.toFixed(2)}:1, below ${pneed}:1 (DECISIONS 076)`);
          driftRows.push(`| ${cssName(p)}-fg pill on ${onWhat}, ${where} | ${mode} | \`${pv.toFixed(2)}:1\` | \`>= ${pneed}\` |`);
        }
        if (rows) rows.push(['pill', onWhat, pv]);
      }
    }
  };

  if (!win) {
    fail('GRAMMAR §3.5 — semantic.lamp declares no design.vellum.window, so nothing bounds how far the lamps move the field, and the solved roles have no edge to be solved against (DECISIONS 076).');
  } else {
    const edgeOf = (mode) => (mode === 'light' ? win.light : win.dark);

    // 2. At the window's edge.
    const atEdge = {};
    for (const mode of ['light', 'dark']) {
      atEdge[mode] = [];
      measureOn(`the window's edge (L* ${edgeOf(mode)})`, C.greyAt(edgeOf(mode)), mode, atEdge[mode]);
    }

    // 4. The steps, at the window's edge.
    for (const mode of ['light', 'dark']) {
      const field = C.greyAt(edgeOf(mode));
      const steps = TEXT_ROLES.map((name) => {
        const fg = C.parseColour(shipped(name, mode));
        return fg && { name, L: C.lStar(fg.rgb), ratio: C.contrastOf(fg.rgb, field) };
      });
      if (steps.some((s) => !s)) continue;
      for (let i = 1; i < steps.length; i++) {
        const a = steps[i - 1], b = steps[i];
        if (!(a.ratio > b.ratio) || Math.abs(a.L - b.L) < STEP_L) {
          fail(`GRAMMAR §2.6 — ${b.name} is not a step below ${a.name} in ${mode}: L* ${b.L.toFixed(1)} against ${a.L.toFixed(1)}, ${b.ratio.toFixed(2)}:1 against ${a.ratio.toFixed(2)}:1 at the window's edge. Text keeps three steps, each at least ${STEP_L} L* from the next (DECISIONS 076).`);
          driftRows.push(`| ${b.name} below ${a.name} | ${mode} | \`${Math.abs(a.L - b.L).toFixed(1)} L*\` | \`>= ${STEP_L} L*\` |`);
        }
      }
      windowRows.push(`| Text steps, ${mode} | ${steps.map((s) => `${s.name.replace('--color-text-', '')} L* ${s.L.toFixed(1)} (${s.ratio.toFixed(2)}:1)`).join(', ')} |`);
    }
    for (const mode of ['light', 'dark']) {
      const worst = (kind) => Math.min(...atEdge[mode].filter((r) => r[0] === kind).map((r) => r[2]));
      windowRows.push(`| At the window's edge, ${mode} (L* ${edgeOf(mode)}) | muted text worst ${worst('muted').toFixed(2)}:1, control edge worst ${worst('edge').toFixed(2)}:1, state pill text worst ${worst('pill').toFixed(2)}:1 |`);
    }

    // 1 and 3. Every lamp set.
    const systemValueOf = (name, mode) => {
      const p = pathOf[name];
      if (!p || !flat[p]) return undefined;
      const ext = flat[p].$extensions && flat[p].$extensions[MODE_EXT];
      return String(resolve(mode === 'dark' && ext && ext.dark !== undefined ? ext.dark : flat[p].$value));
    };
    const colourOf = (value, own, mode) => {
      // A lamp the page leaves on the system's default still names its token: {semantic.brand.1}.
      let v = String(/^\{[^{}]+\}$/.test(String(value).trim()) ? resolve(String(value).trim()) : value).trim();
      for (let i = 0; i < 8; i++) {
        const m = /^var\(\s*(--[a-z0-9-]+)\s*(?:,[^)]*)?\)$/i.exec(v);
        if (!m) break;
        const next = own[m[1]] !== undefined ? own[m[1]] : systemValueOf(m[1], mode);
        if (next === undefined) return null;
        v = String(next).trim();
      }
      const c = C.parseColour(v);
      return c && c.a === 1 ? c.rgb : null;
    };
    const sets = [];
    {
      const lamps = {};
      for (const mode of ['light', 'dark']) lamps[mode] = BUILD.systemLamps(tokens, bflat, mode);
      sets.push({ where: 'semantic.lamp', lamps });
      // The five-lamp set the owner approved on 2026-12-05 (DECISIONS 079): the system's lamps, with D and E lit as approved and, in
      // dark, C too. Vellum ships D and E off; this holds the values a brand may light them at, in the window, from the same tokens.
      const approved = {
        light: { d: [4, 0.30], e: [5, 0.30] },
        dark: { c: [3, 0.22], d: [1, 0.22], e: [2, 0.22] },
      };
      const five = { light: { ...lamps.light }, dark: { ...lamps.dark } };
      for (const mode of ['light', 'dark']) {
        for (const [k, [brand, opacity]] of Object.entries(approved[mode])) {
          if (!bflat[`semantic.lamp.${k}-top`]) continue;
          five[mode][k] = { rgb: C.hexRgb(String(bflat[`semantic.brand.${brand}`].$value)), opacity };
        }
      }
      sets.push({ where: 'semantic.lamp with D and E lit as approved (DECISIONS 079)', lamps: five });
    }
    for (const file of styleFiles) {
      if (/styles\.css$/.test(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      const decls = lampDeclsIn(text);
      if (!decls.length) continue;
      const own = {};
      for (const m of text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[a-z0-9-]+)\s*:\s*([^;{}]+)/gi)) own[m[1]] = m[2].trim();
      const shown = lampsShown(decls);
      const lamps = { light: {}, dark: {} };
      let readable = true;
      for (const mode of ['light', 'dark']) for (const k of LAMP_KEYS) {
        const rgb = colourOf(shown[mode][k].color.value, shown[mode][k].color.own ? own : {}, mode);
        const op = lampOpacity(shown[mode][k].opacity.value);
        if (op === 0) continue;
        if (!rgb || op === null) {
          readable = false;
          fail(`GRAMMAR §3.5 — ${rel(file)} lamp ${k.toUpperCase()} in ${mode} cannot be drawn (colour ${JSON.stringify(shown[mode][k].color.value)}, opacity ${JSON.stringify(shown[mode][k].opacity.value)}), so it cannot be held to the window (DECISIONS 076).`);
          continue;
        }
        lamps[mode][k] = { rgb, opacity: op };
      }
      if (readable) sets.push({ where: rel(file), lamps });
    }
    for (const set of sets) {
      const cells = [];
      for (const mode of ['light', 'dark']) {
        const w = BUILD.fieldWorst(tokens, bflat, mode, set.lamps[mode]);
        const out = mode === 'light' ? w.L < win.light - 1e-9 : w.L > win.dark + 1e-9;
        if (out) {
          fail(`GRAMMAR §3.5 — ${set.where} in ${mode}: the lamps reach L* ${w.L.toFixed(1)} (${C.rgbHex(w.rgb)}, ${w.at}), outside the window of L* ${mode === 'light' ? '>= ' + win.light : '<= ' + win.dark}. Lower the strongest lamp's opacity, or light it with a ${mode === 'light' ? 'lighter' : 'darker'} colour (DECISIONS 076).`);
          driftRows.push(`| ${set.where} | lamp window (${mode}) | \`L* ${w.L.toFixed(1)}\` | \`${mode === 'light' ? '>= ' + win.light : '<= ' + win.dark}\` |`);
        }
        const rows = [];
        measureOn(`${set.where}'s lamps`, w.rgb, mode, rows);
        const worst = (kind) => Math.min(...rows.filter((r) => r[0] === kind).map((r) => r[2]));
        cells.push(`${mode} L* ${w.L.toFixed(1)}${out ? ' **outside**' : ''}, muted ${worst('muted').toFixed(2)}:1, edge ${worst('edge').toFixed(2)}:1, pill ${worst('pill').toFixed(2)}:1`);
      }
      windowRows.push(`| \`${set.where}\` | ${cells.join('; ')} |`);
    }
    if (sets.length < 2) fail(`GRAMMAR §3.5 — the window check drew ${sets.length} lamp set(s); every site repoints its lamps, so the scan has stopped matching (DECISIONS 006, 076).`);
  }
  if (measured === 0) fail('CONTRAST — the check against the lamps measured nothing (DECISIONS 006, 076).');
}

// 4f-tint. The state pill's wash in styles.css is the tint the solve measured the -fg text on.
// The stylesheet cannot read a solve, so its percentage is held to PILL_TINT here: change the
// alpha in tokens.json and this fails until the rule follows (DECISIONS 076).
{
  const m = /\.tag-status\b[^{}]*\{[^{}]*?background\s*:\s*color-mix\(\s*in\s+srgb\s*,\s*var\(--status\)\s+([\d.]+)%\s*,\s*transparent\s*\)/
    .exec(css.replace(/\/\*[\s\S]*?\*\//g, ''));
  if (!m) {
    fail('CONTRAST — styles.css has no `.tag-status { background: color-mix(in srgb, var(--status) N%, transparent) }`, so the state pill\'s tint cannot be held to the solve (DECISIONS 006, 076)');
  } else if (Math.abs(Number(m[1]) / 100 - PILL_TINT) > 1e-9) {
    fail(`CONTRAST — styles.css lays the state pill's tint at ${m[1]}%, but the status-*-fg roles are solved on ${+(PILL_TINT * 100).toFixed(4)}% (design.vellum.solve.on.alpha). Change one to match the other and rebuild (DECISIONS 076)`);
    driftRows.push(`| .tag-status tint | styles.css | \`${m[1]}%\` | \`${+(PILL_TINT * 100).toFixed(4)}%\` |`);
  }
}
out.push('## Against the lamps (check 4f-lamps)\n');
out.push('Every lamp set\'s worst point, drawn from its tokens at nine window shapes, and the worst muted text and control edge over it, on the bare field and every sheet (DECISIONS 076).\n');
out.push('| Where | Measured |');
out.push('| :--- | :--- |');
out.push(...windowRows, '');


// 4l. the browser must be told the scheme, or it paints its own chrome light.
// Comments are removed first: `:root { /* color-scheme: light */ }` declares nothing,
// and it passed.
const cssUncommented = css.replace(/\/\*[\s\S]*?\*\//g, '');
if (!/:root\s*\{[^}]*color-scheme\s*:\s*light/.test(cssUncommented) ||
    !/\[data-theme="dark"\]\s*\{[^}]*color-scheme\s*:\s*dark/.test(cssUncommented)) {
  fail('NO COLOR-SCHEME — styles.css must declare `color-scheme: light` on :root and `color-scheme: dark` under [data-theme="dark"], or scrollbars and native controls render light on a dark page');
}


// 4m. an example must consume roles, not restate them. A consumer site declares its
// own brand ramp and is exempt; an example has no brand of its own.
const ROLE_BYPASS = [
  ['background-color', '--color-surface-sunken'],
  // `background` shorthand is the same bypass as `background-color` — DECISIONS
  // 006, "a guard that matches too narrowly is worse than no guard." The regex
  // below requires the prop name to be followed by optional whitespace then
  // `:`, so `background-color:` never matches this `background` entry (the
  // `-color` right after `background` is neither whitespace nor `:`) and this
  // entry never double-reports a `background-color:` line.
  ['background',       '--color-surface-sunken'],
  ['box-shadow',       '--elevation-stage'],
  // Widened 2026-09-04 per the user's direct rule: "I don't think anything
  // should be hardcoded in examples." Every colour-bearing property, not
  // just the three the dark-mode work happened to touch (DECISIONS 006).
  ['color',            '--color-text-primary'],
  // `border-color` is longhand; `border` is the shorthand that also carries
  // width/style before the colour. Same anti-double-report trick as
  // `background`/`background-color`: the `border` entry's regex requires
  // `border` to be followed by optional whitespace then `:`, so it never
  // matches a `border-color:` line (the `-color` right after `border` is
  // neither whitespace nor `:`). The colour match itself is not anchored to
  // right after the colon (`[^;]*` before it), so a shorthand like
  // `border: 1px solid #fff` is still caught.
  ['border-color',     '--color-border'],
  ['border',           '--color-border'],
  ['outline-color',    '--color-focus-ring'],
  // `outline` is the shorthand `outline-color` is longhand for — same
  // anti-double-report as `border`/`border-color`: this entry's anchor
  // requires `outline` to be followed by optional whitespace then `:`, so it
  // never matches an `outline-color:` line. No example currently sets a
  // literal colour on the bare shorthand, but the family stays closed so the
  // next author cannot introduce one (DECISIONS 006).
  ['outline',          '--color-focus-ring'],
  ['fill',             '--color-text-primary'],
  ['stroke',           '--color-text-primary'],
  // Fix round 1 (2026-09-04): `border`/`border-color` alone left the four
  // per-side longhands and their colour longhands uncovered — DECISIONS 006
  // again, a guard too narrow is worse than none. Per-side colour longhands
  // must come before their matching per-side shorthand in this list for the
  // same reason `background-color` precedes `background`: each entry's own
  // anchor (`prop` immediately followed by optional whitespace then `:`)
  // already prevents a shorter prop from matching a longer line (`border-top`
  // never matches a `border-top-color:` line, because `-color` sits where
  // the anchor requires whitespace-or-colon) — list order here doesn't
  // change matching, only groups the family for readability.
  ['border-top-color',    '--color-border'],
  ['border-right-color',  '--color-border'],
  ['border-bottom-color', '--color-border'],
  ['border-left-color',   '--color-border'],
  ['border-top',          '--color-border'],
  ['border-right',        '--color-border'],
  ['border-bottom',       '--color-border'],
  ['border-left',         '--color-border'],
];
let roleDecls = 0;
// styles.css is read too, outside its generated token block, which is where the values are
// defined: the system's own stylesheet takes its colours from roles like an example does. It
// was outside this scan, which is how the Firefox slider thumb kept two literals while the
// WebKit thumb used the roles (DECISIONS 031).
for (const file of exampleFiles.concat([stylesPath])) {
  if (!/\.(html|css)$/.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8')
    .replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, (s) => s.replace(/[^\n]/g, ''));
  text.split('\n').forEach((line, i) => {
    // Every declaration on the line, not only one that opens it. Anchored to the line,
    // `.x { color: #fff; }` and `padding: 0; color: #fff;` were invisible, and a var(--
    // anywhere on the line excused every literal beside it. style="..." bodies are
    // blanked first: 4n owns those and reports them itself.
    const decls = line.replace(/\sstyle=(?:"[^"]*"|'[^']*')/g, ' ').split(/[{;}]/);
    for (const decl of decls) {
      for (const [prop, role] of ROLE_BYPASS) {
        if (new RegExp('^\\s*' + prop + '\\s*:').test(decl)) roleDecls++;
        const re = new RegExp('^\\s*' + prop + '\\s*:[^;]*(#[0-9A-Fa-f]{3,8}|rgba?\\()');
        if (re.test(decl) && !decl.includes('var(--')) {
          fail(`ROLE BYPASS — ${rel(file)}:${i + 1} sets ${prop} literally; use \`var(${role})\` or the role the value belongs to (DESIGN §2.1: roles, not palettes)`);
        }
      }
    }
  });
}
if (roleDecls === 0) fail('ROLE BYPASS — check 4m read 0 colour-bearing declarations across the examples, so it checked nothing. Every example sets colours, so the scan has stopped matching (DECISIONS 006).');


// 4n. A colour literal inside an inline `style="..."` attribute. This rule exists
// because 4m's regex was anchored to line start and could not see one — not
// exempt, just unseen. 4m now blanks attribute bodies and leaves them to this
// check, so each literal is reported once. This is a FAILURE. It began as a warning while it was
// undecided whether text inside a `.stage-cavity` was chrome; the owner ruled
// that it is, and it now takes --color-text-on-sunken / -secondary, whose
// pairings 4f measures in both modes. No literal remains, so any new one is a
// defect. Reuses ROLE_BYPASS so widening one list widens both checks.
let inlineDecls = 0;
for (const file of exampleFiles) {
  if (!/\.html$/.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  // Either quote. style='...' is as valid as style="..." and was unseen.
  for (const attrMatch of text.matchAll(/\sstyle=(?:"([^"]*)"|'([^']*)')/g)) {
    const styleBody = attrMatch[1] !== undefined ? attrMatch[1] : attrMatch[2];
    const bodyStart = attrMatch.index + attrMatch[0].indexOf(styleBody);
    let cursor = 0;
    for (const decl of styleBody.split(';')) {
      // Past the whitespace a declaration starts with. In a style attribute that
      // runs over several lines that whitespace holds the newline, and the line
      // reported was the one before the declaration.
      const declStart = bodyStart + cursor + (decl.length - decl.trimStart().length);
      cursor += decl.length + 1; // +1 for the ';' consumed by split
      if (decl.trim()) inlineDecls++;
      for (const [prop] of ROLE_BYPASS) {
        const re = new RegExp('^\\s*' + prop + '\\s*:[^;]*(#[0-9A-Fa-f]{3,8}|rgba?\\()');
        if (re.test(decl) && !decl.includes('var(--')) {
          const lineNum = text.slice(0, declStart).split('\n').length;
          fail(`INLINE STYLE COLOUR — ${rel(file)}:${lineNum} sets ${prop} literally inside a \`style="..."\` attribute (4m leaves attributes to this check). Use a role. Text on a cavity takes --color-text-on-sunken or --color-text-on-sunken-secondary (a cavity is dark in both modes, so --color-text-primary is wrong there) — see GRAMMAR §2.6, DESIGN §5.3.`);
        }
      }
    }
  }
}
if (inlineDecls === 0) fail('INLINE STYLE COLOUR — check 4n read 0 declarations inside style attributes across the examples, so it checked nothing. The examples carry hundreds, so the scan has stopped matching (DECISIONS 006).');

// 4o. tray is a nested rung. A sheet laid directly on the canvas is --color-surface.
// GRAMMAR §2.2: "A tray is always inside a card."
// It began reading implFiles only, a constraint of the task that wrote it; it now
// reads the examples too (DECISIONS 023).
//
// Walks a real tag stack rather than testing textual proximity. "Does a card
// class appear within N characters before this class" is neither necessary
// nor sufficient for DOM containment: an element declared after every card
// is invisible to it (false negative), and enough intervening markup makes a
// genuinely nested element invisible too (false positive). A tag stack
// answers containment exactly, independent of ordering or distance.
const TRAY_VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);
const TRAY_TAG_RE = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^"'>])*?)(\/?)>/g;

// Returns { satisfied, inconclusive }. `satisfied` holds every tray-role
// class for which at least one element carrying it opened with a
// `card` element somewhere on the currently-open tag stack.
// `inconclusive` is true when a closing tag couldn't be matched to anything
// open on the stack — the markup is too irregular to trust either answer,
// so the caller should assert neither containment nor its absence.
function traysNestedInCards(text, trayClasses) {
  // <script>/<style> bodies can contain "<"/">" that are not markup (JS
  // comparisons, CSS combinators like ".foo > .bar") — blank the bodies but
  // keep the tags themselves so the stack still balances around them.
  const scrubbed = text.replace(
    /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,
    (whole, tag) => `<${tag}></${tag}>`
  );
  const stack = [];
  const satisfied = new Set();
  let inconclusive = false;
  TRAY_TAG_RE.lastIndex = 0;
  let m;
  while ((m = TRAY_TAG_RE.exec(scrubbed))) {
    if (m[0].startsWith('<!--')) continue;
    const closingName = m[1];
    if (closingName) {
      const name = closingName.toLowerCase();
      let idx = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === name) { idx = i; break; }
      }
      if (idx === -1) {
        // No open element anywhere on the stack matches this close — note
        // it and keep walking so one stray tag doesn't abort the whole file.
        inconclusive = true;
      } else {
        stack.length = idx;
      }
      continue;
    }
    const tagName = (m[2] || '').toLowerCase();
    if (!tagName) continue;
    const attrs = m[3] || '';
    const selfClosing = Boolean(m[4]) || TRAY_VOID_ELEMENTS.has(tagName);
    const classAttr = attrs.match(/\bclass\s*=\s*"([^"]*)"/i) || attrs.match(/\bclass\s*=\s*'([^']*)'/i);
    // Whole-token comparison — "card-feature" must not satisfy a check for "card".
    const classes = new Set((classAttr ? classAttr[1] : '').split(/\s+/).filter(Boolean));
    const hasCardAncestor = stack.some(
      (frame) => frame.classes.has('card')
    );
    if (hasCardAncestor) {
      for (const cls of classes) {
        if (trayClasses.has(cls)) satisfied.add(cls);
      }
    }
    if (!selfClosing) stack.push({ tag: tagName, classes });
  }
  return { satisfied, inconclusive };
}

// It used to read only the sites, and only tray classes a site defined itself, so a
// site using the system's own `.tray` was never checked and the rule inspected
// nothing. It now also recognises `.tray` wherever an element carries it, and reads
// the examples as well (DECISIONS 023).
let trayFiles = 0;
for (const file of new Set(implFiles.concat(exampleFiles))) {
  if (!/\.(html|css)$/.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  const trayClasses = new Set();
  for (const m of text.matchAll(/\.([a-z0-9_-]+)\s*\{([^}]*)\}/gi)) {
    const [, cls, body] = m;
    if (body.includes('--color-surface-raised') && body.includes('--blur-raised')) {
      trayClasses.add(cls);
    }
  }
  if (/\bclass\s*=\s*["'](?:[^"']*\s)?tray(?:\s[^"']*)?["']/i.test(text)) trayClasses.add('tray');
  if (trayClasses.size === 0) continue;
  trayFiles++;
  const { satisfied, inconclusive } = traysNestedInCards(text, trayClasses);
  if (inconclusive) {
    warn(`TRAY NESTING INCONCLUSIVE — ${rel(file)}: an unmatched or unbalanced closing tag made card-containment for its tray-role class(es) impossible to determine (GRAMMAR §2.2)`);
    continue;
  }
  for (const cls of trayClasses) {
    if (!satisfied.has(cls)) {
      warn(`TRAY AT CANVAS DEPTH — ${rel(file)}: \`.${cls}\` takes the tray role but no element with that class appears inside a card (GRAMMAR §2.2)`);
    }
  }
}
// Zero is a clean result here, not a broken scan: a page with no tray has nothing
// to nest. So the count is reported rather than asserted.
out.push(`Tray depth (check 4o): ${trayFiles} page(s) with a tray-role class checked for card containment.\n`);


// 4p. lamp count per mode. DECISIONS 079 (which replaces the 2-3 of DECISIONS 008): a brand lights
// one to five lamps in each mode, chosen per mode; Vellum's own default stays three in light and
// two in dark. A lamp at opacity 0 is not a dim lamp, it is an unused slot, and does not count
// toward the floor. The count is read
// from the opacities: the table paints every lamp, so markup no longer fixes it
// (DECISIONS 064).
{
  const LAMPS_MIN = 1, LAMPS_MAX = 5;
  const LAMPS_RANGE = `${LAMPS_MIN}-${LAMPS_MAX}`;
  // The same reader as 4j. An unreadable opacity counts as no lamp here; 4j fails it.
  const lit = (v) => {
    const a = lampOpacity(v);
    return a !== null && a > 0;
  };

  for (const mode of ['light', 'dark']) {
    const count = LAMP_KEYS.filter((k) => lit(systemLamp(k, 'opacity', mode))).length;
    if (count < LAMPS_MIN || count > LAMPS_MAX) {
      fail(`LAMP COUNT — semantic.lamp's ${mode} opacities light ${count} lamp(s) above zero; DECISIONS 079 bounds this at ${LAMPS_RANGE} in both modes (GRAMMAR §3.5)`);
      driftRows.push(`| semantic.lamp (${mode}) | lamp count | \`${count}\` | \`${LAMPS_RANGE}\` |`);
    }
  }

  // A site that repoints its lamps is held to the same count, per mode (DECISIONS 037). A
  // lamp it does not repoint keeps the system's value for that mode.
  let sitesCounted = 0;
  for (const file of implFiles.filter((f) => /\.(html|css)$/.test(f))) {
    const decls = lampDeclsIn(fs.readFileSync(file, 'utf8'));
    if (!decls.length) continue;
    sitesCounted++;
    const shown = lampsShown(decls);
    for (const mode of ['light', 'dark']) {
      const count = LAMP_KEYS.filter((k) => lit(shown[mode][k].opacity.value)).length;
      if (count < LAMPS_MIN || count > LAMPS_MAX) {
        fail(`LAMP COUNT — ${rel(file)} lights ${count} lamp(s) in ${mode}; a page using sheets runs ${LAMPS_RANGE} in both modes (GRAMMAR §3.5, DECISIONS 079, 037)`);
        driftRows.push(`| \`${rel(file)}\` (${mode}) | lamp count | \`${count}\` | \`${LAMPS_RANGE}\` |`);
      }
    }
  }
  // Every site repoints its lamps (4j's tripwire says so too), so none counted means the
  // scan has stopped matching (DECISIONS 006).
  if (sitesCounted === 0) fail('LAMP COUNT — check 4p found 0 sites that repoint their lamps, so it counted nothing but the system (DECISIONS 006).');
  out.push(`Lamp count (check 4p): the system's lamps and ${sitesCounted} site(s) that repoint theirs, held to ${LAMPS_RANGE} per mode.\n`);
}


// 4ai. Light mode by name (DECISIONS 089). The background engine asks a page for the colours of its OTHER mode with a hidden element that
// carries data-theme, never by writing to the page's own attribute. A dark page can then be asked for its light colours only if light
// has a selector an element can match, so (a) styles.css has a [data-theme="light"] block that redeclares exactly the roles the dark
// block redeclares, with the values :root gives them, and (b) a page or site that repoints a lamp or the canvas for light writes the rule
// on `:root, [data-theme="light"]`: written on `:root` alone, its light lamps are invisible to the probe and the engine would read the
// system's lamps instead of the page's. The guide's skeleton is held to the same rule.
{
  const names = (body) => [...body.matchAll(/(--[a-z0-9-]+|color-scheme)\s*:\s*([^;]+);/gi)].map((m) => [m[1], m[2].trim()]);
  const blockAt = (text, header) => {
    const open = text.indexOf(header);
    if (open === -1) return null;
    const start = text.indexOf('{', open) + 1;
    return text.slice(start, text.indexOf('}', start));
  };
  const generated = css.slice(css.indexOf('GENERATED:TOKENS:START'), css.indexOf('GENERATED:TOKENS:END'));
  const rootBlock = blockAt(generated, ':root {');
  const lightBlock = blockAt(generated, '[data-theme="light"] {');
  const darkBlock = blockAt(generated, '[data-theme="dark"] {');
  let found = 0;
  if (lightBlock === null) {
    fail('LIGHT BY NAME — styles.css has no [data-theme="light"] block in its generated tokens, so a dark page cannot be asked for its light colours (DECISIONS 089). Run node systems/vellum/build.js.');
  } else if (rootBlock !== null && darkBlock !== null) {
    const root = new Map(names(rootBlock));
    const light = new Map(names(lightBlock));
    const dark = names(darkBlock).map(([n]) => n);
    found = light.size;
    for (const n of dark) {
      if (!light.has(n)) fail(`LIGHT BY NAME — the dark block redeclares ${n}, and the [data-theme="light"] block does not; it must redeclare exactly the dark block's roles (DECISIONS 089)`);
      else if (light.get(n) !== root.get(n)) fail(`LIGHT BY NAME — ${n} is "${light.get(n)}" in [data-theme="light"] but "${root.get(n)}" in :root; they are the same mode and must agree (DECISIONS 089)`);
    }
    for (const n of light.keys()) {
      if (n !== 'color-scheme' && !dark.includes(n)) fail(`LIGHT BY NAME — the [data-theme="light"] block declares ${n}, which the dark block does not; a mode-dependent role is in both or in neither (DECISIONS 089)`);
    }
    if (light.get('color-scheme') !== 'light') fail('LIGHT BY NAME — the [data-theme="light"] block must declare color-scheme: light (DECISIONS 089)');
  } else {
    fail('LIGHT BY NAME — check 4ai could not find the :root and dark blocks of styles.css, so it compared nothing (DECISIONS 006).');
  }

  // (b) Every rule that repoints a lamp or the canvas on the root, in a site and in the guide's skeleton.
  const probeInputs = /--(?:lamp-[a-z]-(?:color|opacity|top|left|right)|lamp-scale|lamp-strength|color-bg-canvas)\s*:/;
  let rootRules = 0;
  const readRules = (file, rawText) => {
    // Only the style text: a page's <style> blocks (the guide's skeleton sits in a fenced one), or a stylesheet whole.
    let style = rawText;
    if (!/\.css$/.test(file)) {
      style = '';
      let cursor = 0;
      for (const x of rawText.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
        const bodyAt = x.index + x[0].indexOf(x[1] === '' ? '</style>' : x[1]);
        style += rawText.slice(cursor, bodyAt).replace(/[^\n]/g, '') + ';' + x[1];
        cursor = bodyAt + x[1].length;
      }
    }
    const text = style.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ''));
    for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
      if (!probeInputs.test(m[1])) continue;
      const from = m.index === 0 ? 0 : Math.max(text.lastIndexOf('{', m.index - 1), text.lastIndexOf('}', m.index - 1)) + 1;
      const selector = text.slice(from, m.index).split(/[;}]/).pop().trim();
      const entries = selector.split(',').map((e) => e.trim());
      if (!entries.some((e) => /^(:root|html)$/i.test(e))) continue;
      rootRules++;
      if (!entries.some((e) => /^\[data-theme=["']?light["']?\]$/.test(e))) {
        fail(`LIGHT BY NAME — ${file}:${text.slice(0, m.index).split('\n').length} repoints a lamp or the canvas on \`${selector}\`; write it on \`:root, [data-theme="light"]\`, or the engine cannot read this page's light colours from a dark page (DECISIONS 089, check 4ai)`);
      }
    }
  };
  for (const file of implFiles.filter((f) => /\.(html|css)$/.test(f))) readRules(rel(file), fs.readFileSync(file, 'utf8'));
  readRules('agent-shared.md', fs.readFileSync(path.join(DS, 'agent-shared.md'), 'utf8'));
  if (rootRules < 3) fail(`LIGHT BY NAME — check 4ai found ${rootRules} root rule(s) that set a lamp or the canvas (two example sites and the guide's skeleton have one each), so its scan has stopped matching (DECISIONS 006).`);
  out.push(`Light by name (check 4ai): styles.css's [data-theme="light"] block agrees with :root on ${found} declaration(s); ${rootRules} root rule(s) in sites and the guide set a lamp or the canvas and are held to \`:root, [data-theme="light"]\`.\n`);
}

// 4aj. The plain lamps follow too (DECISIONS 093). The background engine draws the mode a page was not built in at a strength it works
// out, and --lamp-strength gives the plain CSS lamps the same number, so nothing changes as the engine takes over. The stylesheet carries
// the number for Vellum's own lamps (build.js works it out); any page that repoints its lamps, sets data-field-strength, is built in dark
// (data-field-built-in="dark"), draws a palette look, sets its own --lamp-strength or --color-bg-canvas, or moves/scales its lamps is held
// to GRAMMAR §3.5 — Vellum's own lamps included. This works the number out for each such page with the same code the build and
// lamp_strength.js use, refuses any --lamp-strength above 1 or not a plain number, and fails one more than 0.05 off, naming the right value.
// For a page that moves or scales its lamps (--lamp-*-top/left/right or --lamp-scale), lamp_strength.js is only approximate, so the check
// still validates any --lamp-strength syntax/bounds and notes the approximation in the report rather than failing on tolerance.
// A page whose table draws a palette look (Flow) is not worked out: there the engine follows the palette, not the lamps, so no number
// keeps the plain lamps level with it, and the lamps are the page's own choice (the store's were set by eye, DECISIONS 092). Such a page
// sets --lamp-strength in the mode that follows, so it never takes the system's number, which belongs to Vellum's own lamps, by accident.
// The guide's skeleton is held to the same rule.
{
  // The looks that draw a palette, from their own declarations in fields/ and in fields/extra/ (looks a user added, DECISIONS 096).
  const paletteLooks = new Set();
  const lookFiles = ['fields', path.join('fields', 'extra')].map((d) => path.join(DS, d)).filter((d) => fs.existsSync(d))
    .flatMap((d) => fs.readdirSync(d).filter((n) => /\.js$/.test(n)).map((n) => path.join(d, n)));
  for (const file of lookFiles) {
    const text = fs.readFileSync(file, 'utf8');
    const look = /\bname:\s*['"]([a-z0-9-]+)['"]/.exec(text);
    if (look && /\bkind:\s*['"]palette['"]/.test(text)) paletteLooks.add(look[1]);
  }
  if (!paletteLooks.has('flow')) fail('LAMP STRENGTH — check 4aj found no palette look in fields/ (Flow declares kind: \'palette\'), so it cannot tell which pages it works out (DECISIONS 006).');
  const C = BUILD.colour;
  const bflat = BUILD.flatten(tokens);
  const derived = (BUILD.derivedTokens(tokens, bflat) || {})['semantic.lamp.strength'];
  const systemStrength = derived ? { light: Number(derived.light), dark: Number(derived.dark) } : null;
  const MODES = ['light', 'dark'];
  const systemValueOf = (name, mode) => {
    const p = pathOf[name];
    if (!p || !flat[p]) return undefined;
    const ext = flat[p].$extensions && flat[p].$extensions[MODE_EXT];
    return String(resolve(mode === 'dark' && ext && ext.dark !== undefined ? ext.dark : flat[p].$value));
  };
  // For --lamp-strength and --color-bg-canvas only, a declaration counts only when its selector reaches the .light-table
  // (:root, html, body, [data-theme="light"|"dark"], .light-table, or a combination of only those, or inline style on
  // html, body or .light-table). Any other selector does not contain the table and is ignored.
  const TABLE_SCOPED = new Set(['--lamp-strength', '--color-bg-canvas']);
  const THEME_ATTR = `\\[data-theme=(?:"(?:light|dark)"|'(?:light|dark)'|(?:light|dark))\\]`;
  const TABLE_COMPOUND = new RegExp(`^(?:(?:html|body)(?![-\\w]))?(?::root(?![-\\w])|${THEME_ATTR}|\\.light-table(?![-\\w]))*$`, 'i');
  const isTableSelector = (sel) => {
    const s = sel.trim().replace(/\[\s*([^\]]+?)\s*\]/g, (_, inner) => '[' + inner.replace(/\s+/g, '') + ']');
    if (!s) return false;
    return s.split(/\s*>\s*|\s+/).every((c) => c.length > 0 && TABLE_COMPOUND.test(c));
  };
  const tagHasClass = (attrs, cls) => {
    const m = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
    if (!m) return false;
    return (m[1] ?? m[2] ?? m[3] ?? '').trim().split(/\s+/).includes(cls);
  };
  const stripImportant = (v) => String(v === undefined ? '' : v).trim().replace(/\s*!important$/i, '').trim();

  // Every custom property a page or stylesheet declares outside the generated blocks, with the modes it holds in, as lampDeclsIn reads
  // the lamps: a rule on the root in dark is dark, on the root otherwise light, anywhere else (and inline) both; later rules win.
  const ownProps = (rawText) => {
    const text = stripForScan(rawText);
    const own = { light: {}, dark: {} };
    const lineOf = { light: {}, dark: {} };
    const lineAt = (i) => text.slice(0, i).split('\n').length;
    const rootCarried = {}, rootLine = {};
    for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
      if (!/--[a-z0-9-]+\s*:/i.test(m[1])) continue;
      const from = m.index === 0 ? 0 : Math.max(text.lastIndexOf('{', m.index - 1), text.lastIndexOf('}', m.index - 1)) + 1;
      const selector = text.slice(from, m.index).split(/[;}]/).pop().replace(/^[\s\S]*<style\b[^>]*>/i, '');
      const dark = /\[data-theme=["']?dark["']?\]/.test(selector);
      const onRoot = /(^|[\s,]):root\b|(^|[\s,])html\b/.test(selector);
      const modes = dark ? ['dark'] : onRoot || /\[data-theme=["']?light["']?\]/.test(selector) ? ['light'] : MODES;
      const tableParts = selector.split(',').map((s) => s.trim()).filter(isTableSelector);
      for (const d of m[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+)/gi)) {
        const prop = d[1];
        const val = stripImportant(d[2]);
        const line = lineAt(m.index + 1 + d.index);
        if (TABLE_SCOPED.has(prop)) {
          for (const part of tableParts) {
            const pDark = /\[data-theme=["']?dark["']?\]/i.test(part);
            const pRoot = /(^|[\s,]):root\b|(^|[\s,])html\b/i.test(part);
            const pLight = /\[data-theme=["']?light["']?\]/i.test(part);
            const pModes = pDark ? ['dark'] : pRoot || pLight ? ['light'] : MODES;
            for (const mode of pModes) { own[mode][prop] = val; lineOf[mode][prop] = line; }
            if (pRoot && !pDark) { rootCarried[prop] = val; rootLine[prop] = line; }
          }
          continue;
        }
        for (const mode of modes) { own[mode][prop] = val; lineOf[mode][prop] = line; }
        // A rule on :root matches in dark too, and the page's rules come after the stylesheet's dark block, so what it declares holds
        // in dark wherever the page's own dark rules do not declare it again (a brand colour, or a light-only --lamp-strength).
        if (onRoot && !dark) { rootCarried[prop] = val; rootLine[prop] = line; }
      }
    }
    for (const [name, v] of Object.entries(rootCarried)) {
      if (own.dark[name] === undefined) { own.dark[name] = v; lineOf.dark[name] = rootLine[name]; }
    }
    for (const tag of text.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi)) {
      const styleAttr = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag[2]);
      if (!styleAttr) continue;
      const body = styleAttr[1] !== undefined ? styleAttr[1] : styleAttr[2];
      const isTableHost = /^(?:html|body)$/i.test(tag[1]) || tagHasClass(tag[2], 'light-table');
      for (const d of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+)/gi)) {
        const prop = d[1];
        if (TABLE_SCOPED.has(prop) && !isTableHost) continue;
        const val = stripImportant(d[2]);
        for (const mode of MODES) { own[mode][prop] = val; lineOf[mode][prop] = lineAt(tag.index); }
      }
    }
    return { own, lineOf };
  };
  const colourIn = (value, own, mode) => {
    let v = stripImportant(value);
    if (/^\{[^{}]+\}$/.test(v)) v = String(resolve(v)).trim();
    for (let i = 0; i < 8; i++) {
      const m = /^var\(\s*(--[a-z0-9-]+)\s*(?:,[^)]*)?\)$/i.exec(v);
      if (!m) break;
      const next = own[m[1]] !== undefined ? own[m[1]] : systemValueOf(m[1], mode);
      if (next === undefined) return null;
      v = stripImportant(next);
    }
    const c = C.parseColour(v);
    return c && c.a === 1 ? c.rgb : null;
  };
  // Every .light-table element's own settings: the mode it was built in and any strength it sets, per mode.
  const tablesOf = (rawText) => {
    const clean = stripForScan(rawText);
    const attrOf = (attrs, name) => {
      const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, 'i').exec(attrs);
      return m ? (m[1] ?? m[2] ?? m[3] ?? '').trim() : undefined;
    };
    const num = (v) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
    const found = [];
    for (const tag of clean.matchAll(/<[a-z][a-z0-9-]*\b([^>]*)>/gi)) {
      if (!tagHasClass(tag[1], 'light-table')) continue;
      const both = num(attrOf(tag[1], 'data-field-strength'));
      found.push({
        look: attrOf(tag[1], 'data-field'),
        builtIn: attrOf(tag[1], 'data-field-built-in') === 'dark' ? 'dark' : 'light',
        builtInRaw: attrOf(tag[1], 'data-field-built-in'),
        strength: { light: num(attrOf(tag[1], 'data-field-strength-light')) ?? both, dark: num(attrOf(tag[1], 'data-field-strength-dark')) ?? both },
        palette: attrOf(tag[1], 'data-field-palette'),
        fit: num(attrOf(tag[1], 'data-field-fit')),
      });
    }
    return found;
  };
  const tableHasTrigger = (table) => table.strength.light !== undefined || table.strength.dark !== undefined
    || table.builtIn === 'dark' || table.builtInRaw !== undefined || paletteLooks.has(table.look);
  const MOVED_PROP = /^--lamp-(?:([a-z])-(top|left|right)|scale)$/;
  const QUICK_4AJ = /--(?:lamp-(?:strength|scale|[a-z]-(?:top|left|right))|color-bg-canvas)\s*:/;
  const sameMeasure = (a, b) => {
    const x = String(a === undefined ? '' : a).trim();
    const y = String(b === undefined ? '' : b).trim();
    if (x === y) return true;
    if (/^[+-]?\d*\.?\d+$/.test(x) && /^[+-]?\d*\.?\d+$/.test(y)) return Math.abs(Number(x) - Number(y)) < 1e-6;
    if (/^[+-]?\d*\.?\d+%$/.test(x) && /^[+-]?\d*\.?\d+%$/.test(y)) return Math.abs(parseFloat(x) - parseFloat(y)) < 1e-6;
    const zero = /^[+-]?0+(?:\.0+)?(?:%|px|vw|vh|em|rem)?$/i;
    return zero.test(x) && zero.test(y);
  };
  const movedPropsOf = (own, lamps) => {
    const moved = new Set();
    for (const mode of MODES) {
      for (const [prop, val] of Object.entries(own[mode])) {
        const m = MOVED_PROP.exec(prop);
        if (!m) continue;
        const sys = systemValueOf(prop, mode);
        if (sys === undefined) continue;
        if (m[1]) {
          // A pin moves the picture only when that lamp is lit in this mode and its value differs from the system's.
          if (!lamps[mode][m[1]]) continue;
        } else if (!Object.keys(lamps[mode]).length) {
          continue;
        }
        if (!sameMeasure(val, sys)) moved.add(prop);
      }
    }
    return [...moved];
  };
  const rows = [];
  let checked = 0;
  const hold = (where, rawText) => {
    const decls = lampDeclsIn(rawText);
    const tables = tablesOf(rawText);
    const anyTableTrigger = tables.some(tableHasTrigger);
    if (!decls.length && !anyTableTrigger && !QUICK_4AJ.test(rawText)) return;
    const { own, lineOf } = ownProps(rawText);
    const hasAnyMove = MODES.some((m) => Object.keys(own[m]).some((k) => MOVED_PROP.test(k)));
    const hasOwnStrength = MODES.some((m) => own[m]['--lamp-strength'] !== undefined);
    const hasOwnCanvas = MODES.some((m) => own[m]['--color-bg-canvas'] !== undefined);
    if (!decls.length && !anyTableTrigger && !hasAnyMove && !hasOwnStrength && !hasOwnCanvas) return;
    const shown = lampsShown(decls);
    const lamps = { light: {}, dark: {} };
    for (const mode of MODES) for (const k of LAMP_KEYS) {
      const op = lampOpacity(shown[mode][k].opacity.value);
      if (op === 0) continue;
      const rgb = colourIn(shown[mode][k].color.value, shown[mode][k].color.own ? own[mode] : {}, mode);
      if (!rgb || op === null) {
        fail(`LAMP STRENGTH — ${where} lamp ${k.toUpperCase()} in ${mode} cannot be read (colour ${JSON.stringify(shown[mode][k].color.value)}, opacity ${JSON.stringify(shown[mode][k].opacity.value)}), so its --lamp-strength cannot be worked out (DECISIONS 093, check 4aj).`);
        return;
      }
      lamps[mode][k] = { rgb, opacity: op };
    }
    const moved = movedPropsOf(own, lamps);
    const pageTrigger = Boolean(decls.length || moved.length || hasOwnStrength || hasOwnCanvas);
    if (!pageTrigger && !anyTableTrigger) return;
    const canvas = {};
    for (const mode of MODES) {
      if (own[mode]['--color-bg-canvas'] === undefined) continue;
      canvas[mode] = colourIn(own[mode]['--color-bg-canvas'], own[mode], mode);
      if (!canvas[mode]) { fail(`LAMP STRENGTH — ${where} sets --color-bg-canvas in ${mode} to ${JSON.stringify(own[mode]['--color-bg-canvas'])}, which cannot be read as a colour (DECISIONS 093, check 4aj).`); return; }
    }
    // The page's own --lamp-strength, per mode: under the cut-off for lamp looks the engine keeps it, so the check does too.
    const ownStrength = {};
    for (const mode of MODES) {
      const v = own[mode]['--lamp-strength'];
      if (v !== undefined && /^\d*\.?\d+$/.test(v) && Number(v) <= 1) ownStrength[mode] = Number(v);
    }
    const list = tables.length ? tables : [{ look: undefined, builtIn: 'light', builtInRaw: undefined, strength: { light: undefined, dark: undefined } }];
    let fileChecked = false;
    list.forEach((table, idx) => {
      if (!pageTrigger && !tableHasTrigger(table)) return;
      const target = list.length > 1 ? `${where} (table ${idx + 1})` : where;
      if (table.builtInRaw !== undefined && !/^(light|dark)$/.test(table.builtInRaw)) {
        fail(`LAMP STRENGTH — ${target} says data-field-built-in="${table.builtInRaw}"; it is light or dark (DECISIONS 093, check 4aj).`);
      }
      const want = BUILD.lampStrength(tokens, bflat, lamps, { builtIn: table.builtIn, strength: table.strength, canvas, own: ownStrength });
      if (!fileChecked) { checked++; fileChecked = true; }
      const cells = [];
      if (paletteLooks.has(table.look)) {
        const follow = want.follow;
        const set = own[follow]['--lamp-strength'];
        const block = follow === 'dark' ? '`[data-theme="dark"]`' : '`:root, [data-theme="light"]`';
        if (set === undefined) {
          fail(`LAMP STRENGTH — ${target} draws ${table.look}, a palette look, and leaves --lamp-strength in ${follow} at the system's ${systemStrength[follow]}, which is the number for Vellum's own lamps. The engine follows the palette there, not the lamps, so set the plain lamps' own number in ${block}: 1 keeps them as written; node systems/vellum/lamp_strength.js gives the number that matches them to ${table.builtIn} (DECISIONS 093, check 4aj).`);
        }
        // The built-in mode is drawn at the look's default (1 for Flow), not the lamps' number, so the
        // plain lamps must match it there too. A page built in light inherits the stylesheet's 1 and
        // needs no line of its own; a page built in dark inherits 0.55 and does.
        const builtInSet = own[table.builtIn]['--lamp-strength'];
        const builtInHas = builtInSet !== undefined ? Number(builtInSet) : systemStrength[table.builtIn];
        // --lamp-strength is a plain number from 0 to 1 (the loop below), so a built-in strength above 1 (the dial goes to 2) is held at 1: the plain lamps stop there
        // (DECISIONS 110, fix round 1; before, a page with data-field-strength-light="1.5" needed 1.5 here and failed the cap, so no value passed).
        const builtInWant = table.strength[table.builtIn] !== undefined ? Math.min(1, table.strength[table.builtIn]) : 1;
        const builtInBlock = table.builtIn === 'dark' ? '`[data-theme="dark"]`' : '`:root, [data-theme="light"]`';
        if (!Number.isFinite(builtInHas) || Math.abs(builtInHas - builtInWant) > 1e-9) {
          fail(`LAMP STRENGTH — ${target} draws ${table.look}, a palette look, and its built-in mode (${table.builtIn}) has --lamp-strength ${builtInSet === undefined ? `the system's ${systemStrength[table.builtIn]}` : builtInSet}; it needs ${builtInWant} in ${builtInBlock}. The engine draws the built-in mode at its look default, so the plain lamps must match it (DECISIONS 093, check 4aj).`);
        }
        for (const mode of MODES) {
          const v = own[mode]['--lamp-strength'];
          if (v !== undefined && (!/^\d*\.?\d+$/.test(v) || Number(v) > 1)) {
            fail(`LAMP STRENGTH — ${target}:${lineOf[mode]['--lamp-strength']} sets --lamp-strength in ${mode} to ${JSON.stringify(v)}; it is a plain number from 0 to 1 (DECISIONS 093, check 4aj).`);
          }
        }
        rows.push(`${target}: draws ${table.look} (a palette look), so not worked out; ${follow} ${set === undefined ? 'not set' : set + ' (set)'} (the lamps alone would need ${want[follow]})`);
        return;
      }
      if (moved.length) {
        for (const mode of MODES) {
          const set = own[mode]['--lamp-strength'];
          const has = set !== undefined ? Number(set) : systemStrength[mode];
          if (set !== undefined && !(/^\d*\.?\d+$/.test(set) && Number.isFinite(has) && has <= 1)) {
            fail(`LAMP STRENGTH — ${target}:${lineOf[mode]['--lamp-strength']} sets --lamp-strength in ${mode} to ${JSON.stringify(set)}; it is a plain number from 0 to 1 (DECISIONS 093, check 4aj).`);
            continue;
          }
          cells.push(`${mode} ${has}${set !== undefined ? ' (set)' : ''}, tool gives ${want[mode]} (approximate)`);
        }
        rows.push(`${target}: moves or scales its lamps (${moved.join(', ')}), so lamp_strength.js is only approximate — not failed (${cells.join('; ')})`);
        return;
      }
      for (const mode of MODES) {
        const set = own[mode]['--lamp-strength'];
        const has = set !== undefined ? Number(set) : systemStrength[mode];
        if (set !== undefined && !(/^\d*\.?\d+$/.test(set) && Number.isFinite(has) && has <= 1)) {
          fail(`LAMP STRENGTH — ${target}:${lineOf[mode]['--lamp-strength']} sets --lamp-strength in ${mode} to ${JSON.stringify(set)}; it is a plain number from 0 to 1 (DECISIONS 093, check 4aj).`);
          continue;
        }
        const block = mode === 'dark' ? '`[data-theme="dark"]`' : '`:root, [data-theme="light"]`';
        if (Math.abs(has - want[mode]) > 0.05 + 1e-9) {
          const from = set !== undefined ? `sets it to ${has} (line ${lineOf[mode]['--lamp-strength']})` : `leaves it at the system's ${has}`;
          const why = mode === want.follow
            ? (want.reason ? `: ${want.reason}`
              : want.raw === null ? ': the plain lamps stop at 1; the engine goes higher'
              : `: the engine's pick for its lamps, measured against ${table.builtIn} (unrounded ${want.raw.toFixed(3)})`)
            : `: ${mode} is the mode the page was built in${table.strength[mode] !== undefined ? ', at the strength it sets' : ''}`;
          fail(`LAMP STRENGTH — ${target} ${from} in ${mode}; ${decls.length ? 'its own lamps' : 'its lamps'} need --lamp-strength: ${want[mode]} there${why}. Write it in ${block} (node systems/vellum/lamp_strength.js prints both modes for a set of lamps; DECISIONS 093, check 4aj).`);
          driftRows.push(`| ${target} | --lamp-strength (${mode}) | \`${has}\` | \`${want[mode]}\` |`);
        }
        cells.push(`${mode} ${has}${set !== undefined ? ' (set)' : ''}, needs ${want[mode]}`);
      }
      rows.push(`${target}: ${cells.join('; ')}`);
    });
  };
  if (!systemStrength || !MODES.every((m) => Number.isFinite(systemStrength[m]))) {
    fail('LAMP STRENGTH — semantic.lamp.strength is missing or not derived (design.vellum.derive: "automatic"), so the plain lamps have no strength to follow the engine with (DECISIONS 093, check 4aj).');
  } else {
    for (const file of styleFiles) {
      if (/styles\.css$/.test(file)) continue;
      hold(rel(file), fs.readFileSync(file, 'utf8'));
    }
    // The guide's skeleton: its first html fence.
    const shared = fs.readFileSync(path.join(DS, 'agent-shared.md'), 'utf8');
    const fence = /```html\n([\s\S]*?)```/.exec(shared.replace(/\r\n/g, '\n'));
    if (!fence) fail("LAMP STRENGTH — check 4aj found no html fence in agent-shared.md, so the guide's skeleton was not held to it (DECISIONS 006).");
    else hold("agent-shared.md's skeleton", fence[1]);
    // Field Notes, the store, the deck, the test portfolio and the skeleton light their own lamps today.
    // The test portfolio is not in the public copy (DECISIONS 069), so there the count is one lower.
    const leastPages = fs.existsSync(path.join(REPO, 'scripts')) ? 5 : 4;
    if (checked < leastPages) fail(`LAMP STRENGTH — check 4aj worked out ${checked} page(s) with their own lamps; the examples, the test site and the guide's skeleton have at least ${leastPages}, so its scan has stopped matching (DECISIONS 006).`);
    // 4ak. The plain lamps for a palette (S8, DECISIONS 110). A page that names a palette is lit by the engine from the palette's colours,
    // fitted to each mode; the plain CSS lamps show first, and wherever the engine cannot run, so a page carries the pair of rules
    // node systems/vellum/palette_lamps.js prints for that palette (--lamp-set: palette in each of two rules, five lamp colours and
    // opacities, --lamp-strength). This finds each such pair, works it out again from the table's data-field-palette (and data-field-strength*,
    // data-field-built-in, data-field-fit, and the page's own canvas), and fails any value that is off, naming the right one. A pair
    // with no palette on the table, two pairs, a marker with another value, or anything in the pair but custom properties fails too.
    // The strength is held as 4aj holds it (within 0.05); a page that moves or scales its lamps has its values held and its strength noted.
    // A colour may be hex or a var() the page declares (read in each mode); anything else is refused by name. A page with no marker is
    // not read: the plain lamps of a palette page without a pair stay the page's own choice, as they were.
    const PALETTE_TOOL = require(path.join(DS, 'palette_lamps.js'));
    const FIT_TOOL = require(path.join(DS, 'field_fit.js'));
    const palSystem = BUILD.lampSystem(tokens, bflat);
    // The window the pair is held to, from the same tokens and the same fieldWorst as the window check of 3.5 (DECISIONS 110).
    const palLimits = PALETTE_TOOL.windowOf(BUILD, tokens, bflat);
    const PAIR_RULES = new Set([':root, [data-theme="light"]', '[data-theme="dark"]']);
    // Selectors no heavier than the pair's, so that with a pair on the page the later declaration wins in a browser as it does here (DECISIONS 115).
    const PLAIN_LAMP_SELECTORS = new Set([':root', '[data-theme="light"]', '[data-theme="dark"]']);
    const selectorAt = (text, m) => {
      const from = m.index === 0 ? 0 : Math.max(text.lastIndexOf('{', m.index - 1), text.lastIndexOf('}', m.index - 1)) + 1;
      return text.slice(from, m.index).split(/[;}]/).pop().replace(/^[\s\S]*<style\b[^>]*>/i, '').replace(/\s+/g, ' ').replace(/\[\s*([^\]]+?)\s*\]/g, '[$1]').trim();
    };
    const pairProblems = (rawText) => {
      const problems = [], notes = [];
      const text = stripForScan(rawText);
      if (!/--lamp-set\s*:/.test(text)) return { pair: false, problems, notes };
      const seen = { light: 0, dark: 0 };
      for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
        if (!/--lamp-set\s*:/.test(m[1])) continue;
        const selector = selectorAt(text, m);
        if (!PAIR_MARKER.test(m[1])) { problems.push('declares --lamp-set as something other than palette (the only value) in `' + selector + '`'); continue; }
        if (!PAIR_RULES.has(selector)) { problems.push('has the marker in `' + selector + '`; the pair is two rules, `:root, [data-theme="light"]` and `[data-theme="dark"]`'); continue; }
        seen[selector.includes('dark') ? 'dark' : 'light']++;
        for (const d of m[1].split(';').map((s) => s.trim()).filter(Boolean)) {
          if (!/^--[a-z0-9-]+\s*:/i.test(d)) problems.push('holds "' + d.slice(0, 40) + '" in `' + selector + '`; the pair holds only custom properties');
        }
      }
      // A lamp colour in a heavier rule is drawn over the pair, while this check and 3.5 read declarations in text order and would not see it.
      for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
        const set = /(--lamp-[a-e]-color)\s*:/.exec(m[1]);
        if (!set) continue;
        const selector = selectorAt(text, m);
        if (!selector.split(',').every((part) => PLAIN_LAMP_SELECTORS.has(part.trim().replace(/=["']?([a-z]+)["']?\]$/, '="$1"]')))) {
          problems.push('sets ' + set[1] + ' in `' + selector + '`; with a pair on the page a lamp colour is set only on `:root`, `[data-theme="light"]` or `[data-theme="dark"]`, because a heavier rule is drawn over the pair and this check cannot see it');
        }
      }
      for (const mode of MODES) {
        if (seen[mode] === 0) problems.push('has no pair rule for ' + mode + ' (the pair is one rule per mode, each with --lamp-set: palette)');
        if (seen[mode] > 1) problems.push('has ' + seen[mode] + ' pair rules for ' + mode + '; replace the whole pair, do not add to it');
      }
      const tables = tablesOf(rawText).filter((tb) => tb.palette !== undefined && tb.palette !== '');
      if (!tables.length) { problems.push('carries the pair but no table names a palette (data-field-palette); a palette removed means the pair goes'); return { pair: true, problems, notes }; }
      const table = tables[0];
      if (tables.some((tb) => tb.palette !== table.palette)) problems.push('has tables that name different palettes; one pair serves one palette');
      const { own } = ownProps(rawText);
      const entries = FIT_TOOL.splitColours(table.palette);
      const lists = { light: [], dark: [] };
      for (const entry of entries) {
        for (const mode of MODES) {
          if (FIT_TOOL.parseHex(entry)) { lists[mode].push(entry); continue; }
          const rgb = /^var\(/i.test(entry) ? colourIn(entry, own[mode], mode) : null;
          if (rgb) lists[mode].push(rgb.map((v) => v / 255));
          else { problems.push('names the palette colour "' + entry + '" (' + mode + '), which is neither hex nor a var() the page declares; write it as hex or var(--name)'); return { pair: true, problems, notes }; }
        }
      }
      const canvas = {};
      for (const mode of MODES) if (own[mode]['--color-bg-canvas'] !== undefined) canvas[mode] = colourIn(own[mode]['--color-bg-canvas'], own[mode], mode);
      let want;
      try {
        want = PALETTE_TOOL.pairFor(lists, { builtIn: table.builtIn, strength: table.strength, canvas: Object.keys(canvas).length ? canvas : null, fit: table.fit === 0 ? 0 : 1, system: palSystem, limits: palLimits });
      } catch (e) { problems.push('names a palette palette_lamps.js cannot read: ' + e.message); return { pair: true, problems, notes }; }
      const shown = lampsShown(lampDeclsIn(rawText));
      const litNow = { light: {}, dark: {} };
      for (const mode of MODES) {
        for (const l of want[mode].lamps) {
          const K = l.n.toUpperCase();
          const s = shown[mode][l.n];
          const op = lampOpacity(s.opacity.value);
          if (l.lit) litNow[mode][l.n] = true;
          if (!l.lit) {
            if (op !== 0) problems.push('lamp ' + K + ' in ' + mode + ' has opacity ' + s.opacity.value + '; the palette has no colour ' + (l.n.charCodeAt(0) - 96) + ', so the pair turns it off (opacity 0)');
            continue;
          }
          const rgb = colourIn(s.color.value, s.color.own ? own[mode] : {}, mode);
          const got = rgb ? '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('') : null;
          if (got !== l.colour) problems.push('lamp ' + K + ' in ' + mode + ' is ' + (got || JSON.stringify(s.color.value)) + '; the palette needs ' + l.colour + ' there (node systems/vellum/palette_lamps.js)');
          if (op === null || Math.abs(op - l.opacity) > 1e-9) problems.push('lamp ' + K + ' in ' + mode + ' has opacity ' + s.opacity.value + '; the palette needs ' + l.opacity + ' there');
        }
      }
      const moved = movedPropsOf(own, litNow);
      for (const mode of MODES) {
        const set = own[mode]['--lamp-strength'];
        const w = want[mode].strength;
        if (set === undefined) { problems.push('sets no --lamp-strength in ' + mode + '; the pair needs ' + w + ' there'); continue; }
        if (!/^\d*\.?\d+$/.test(set) || Number(set) > 1) { problems.push('sets --lamp-strength in ' + mode + ' to ' + JSON.stringify(set) + '; it is a plain number from 0 to 1'); continue; }
        if (Math.abs(Number(set) - w) > 0.05 + 1e-9) {
          if (moved.length) notes.push(mode + ' ' + set + ', the tool gives ' + w + ' (approximate: the page moves or scales its lamps)');
          else problems.push('sets --lamp-strength in ' + mode + ' to ' + set + '; the pair needs ' + w + ' there' + (mode === want.follow ? ": Drift's own automatic pick for these lamps (DECISIONS 109)" : ': ' + mode + ' is the mode the page was built in'));
        }
      }
      return { pair: true, problems, notes };
    };
    let pairsHeld = 0;
    const pairRows = [];
    const holdPairs = (where, rawText) => {
      const r = pairProblems(rawText);
      if (!r.pair) return;
      pairsHeld++;
      for (const pr of r.problems) fail('PALETTE LAMPS — ' + where + ' ' + pr + ' (DECISIONS 110, check 4ak)');
      pairRows.push(where + ': ' + (r.problems.length ? r.problems.length + ' off' : 'pair matches') + (r.notes.length ? '; ' + r.notes.join('; ') : ''));
    };
    for (const file of styleFiles) {
      if (/styles\.css$/.test(file)) continue;
      holdPairs(rel(file), fs.readFileSync(file, 'utf8'));
    }
    holdPairs("agent-shared.md's skeleton", fence ? fence[1] : '');
    // The check works on pairs the tool prints. No page in the tree carries one yet, so it is also run on two in memory (library palettes 15
    // and 493, the second with ten colours) and on copies with one value off each: if it cannot see a stale pair it says so (DECISIONS 006).
    const fixtures = [['library 15', ['#1A123A', '#372075', '#6030D5', '#7240FD', '#AD96FF']],
      ['library 493', ['#0A090E', '#7B3FC8', '#3C6594', '#B5122C', '#B0175F', '#E8A21C', '#01989E', '#1F6FD6', '#E1541A', '#1FA43B']]];
    let fixtureBreaks = 0;
    for (const [name, list] of fixtures) {
      const pair = PALETTE_TOOL.pairFor(list, { system: palSystem, limits: palLimits });
      const page = (css, attr = 'data-field-palette="' + list.join(', ') + '"') => '<style>\n' + css + '</style>\n<div class="light-table" data-field="drift" ' + attr + '></div>\n';
      const base = pair.css;
      const good = pairProblems(page(base));
      if (!good.pair || good.problems.length) fail('PALETTE LAMPS — check 4ak found the pair palette_lamps.js prints for ' + name + ' wrong: ' + (good.problems[0] || 'no pair found') + ' (DECISIONS 110)');
      // A strength more than 0.05 from the pair's own, whatever it is: 0.2 when the pair's is above 0.5, else 0.8.
      const darkNeed = pair.dark.strength > 0.5 ? '0.2' : '0.8';
      const breaks = [
        ['a lamp colour', page(base.replace(/(--lamp-a-color: #)([0-9a-f])/, (m, a, d) => a + (d === '0' ? '1' : '0')))],
        ['an opacity', page(base.replace(/(--lamp-a-opacity: )[0-9.]+/, '$10.4'))],
        ['dark strength', page(base.replace(/(\[data-theme="dark"\][\s\S]*--lamp-strength: )[0-9.]+/, '$1' + darkNeed))],
        ['the marker, dark', page(base.replace(/(\[data-theme="dark"\] \{\n)\s*--lamp-set: palette;\n/, '$1'))],
        ['the palette removed', page(base, '')],
        ['the palette changed', page(base, 'data-field-palette="' + list.slice(1).join(', ') + '"')],
        ['an extra property', page(base.replace(/(\[data-theme="dark"\] \{\n)/, '$1    color: red;\n'))],
        ['a heavier rule', page('#page .light-table { --lamp-a-color: #ff0000; }\n' + base)],
      ];
      for (const [what, text] of breaks) {
        if (pairProblems(text).problems.length === 0) fail('PALETTE LAMPS — check 4ak did not see ' + what + ' off in the pair for ' + name + ', so it cannot tell a stale pair from a right one (DECISIONS 006, 110)');
        else fixtureBreaks++;
      }
    }
    out.push('Palette lamps (check 4ak): ' + pairsHeld + ' page(s) with a pair' + (pairsHeld ? '' : ' (none today)') + '; run on ' + fixtures.length + ' pairs the tool prints and ' + fixtureBreaks + ' stale copies, which it fails.\n' + pairRows.map((r) => '- ' + r).join('\n') + (pairRows.length ? '\n' : ''));
    // 4al. A site's own background colours, by default (DECISIONS 118, 119). A page that sets brand colours but not its lamps has them filled from its own
    // colours by the engine, and in light the first turned down (then all three) so no point is darker than the window that grey text is solved to. No page
    // here shows it, so this runs the engine's own section on brands that need it and holds the result to the full worst-point search of 3.5; it also holds
    // the seam: styles.css reads every value the engine writes, once per rule it belongs in, and nothing in this repository writes one by hand.
    {
      const hexOf = (rgb) => FIT_TOOL.hexOf(rgb), canvas = C.hexRgb(String(BUILD.resolveMode(bflat['semantic.color.bg-canvas'], bflat, 'light'))).map((v) => v / 255);
      const grey = C.hexRgb(BUILD.solveRoles(tokens, bflat)['semantic.color.text-muted'].light), limit = BUILD.lampWindow(tokens).light;
      const base = BUILD.systemLamps(tokens, bflat, 'light');
      const brands = { 'a teal': ['#0e7c86'], 'a red': ['#ff0000'], 'navy and orange': ['#1e3a8a', '#f97316'], 'brown, amber and cream': ['#3b2a20', '#d98e04', '#f3e9dc'], 'a navy': ['#0b1f4b'], 'a dark green': ['#0b3d2e'], black: ['#000000'] };
      const rowsAl = [];
      for (const [name, list] of Object.entries(brands)) {
        const own = Object.fromEntries(list.map((h, i) => [i + 1, h]));
        const light = FIT_TOOL.brandLamps(own, false), dark = FIT_TOOL.brandLamps(own, true);
        const stray = [...Object.values(light), ...Object.values(dark)].filter((h) => FIT_TOOL.vellumBrand.includes(h) && !list.includes(h));
        if (stray.length) fail(`BRAND FILL — check 4al: ${name} is given ${stray.join(', ')}, one of Vellum's own colours (DECISIONS 118)`);
        const set = Object.entries(base).map(([n, l]) => ({ n, rgb: FIT_TOOL.parseHex(light[n]), opacity: l.opacity, ours: true }));
        const asSet = BUILD.fieldWorst(tokens, bflat, 'light', Object.fromEntries(set.map((l) => [l.n, { rgb: C.hexRgb(hexOf(l.rgb)), opacity: l.opacity }])));
        const eased = FIT_TOOL.easeLamps(set, canvas) || {};
        const after = BUILD.fieldWorst(tokens, bflat, 'light', Object.fromEntries(set.map((l) => [l.n, { rgb: C.hexRgb(hexOf(l.rgb)), opacity: eased[l.n] ?? l.opacity }])));
        if (asSet.L >= limit) fail(`BRAND FILL — check 4al: ${name} no longer needs turning down (L* ${asSet.L.toFixed(1)}), so it tests nothing; choose a darker brand (DECISIONS 006)`);
        if (after.L < limit || C.contrastOf(after.rgb, grey) < 5) fail(`BRAND FILL — check 4al: ${name} comes to L* ${after.L.toFixed(2)} and grey text at ${C.contrastOf(after.rgb, grey).toFixed(2)} to 1; the limit is L* ${limit} and 5 to 1 (DECISIONS 119)`);
        rowsAl.push(`${name}: ${C.contrastOf(asSet.rgb, grey).toFixed(2)} to ${C.contrastOf(after.rgb, grey).toFixed(2)} at ${Object.keys(base).filter((n) => base[n].opacity > 0).map((n) => eased[n] ?? base[n].opacity).join(' / ')}`);
      }
      const vellumSet = Object.entries(base).map(([n, l]) => ({ n, rgb: l.rgb.map((v) => v / 255), opacity: l.opacity, ours: true }));
      if (FIT_TOOL.easeLamps(vellumSet, canvas) !== null) fail("BRAND FILL — check 4al: Vellum's own lamps would be turned down too; they are inside the window and must not change (DECISIONS 119)");
      const sheet = fs.readFileSync(path.join(DS, 'styles.css'), 'utf8');
      for (const n of FILL_PROPS) {
        const [, kind, mode, lamp] = /^--(fill|ease)-(light|dark)-([a-e])$/.exec(n);
        const line = `--lamp-${lamp}-${kind === 'fill' ? 'color' : 'opacity'}: var(${n}, `, want = mode === 'light' ? 2 : 1; // light is declared on :root and on [data-theme="light"]
        const reads = sheet.split(line).length - 1, all = sheet.split(n + ',').length - 1;
        if (reads !== want || all !== want) fail(`BRAND FILL — check 4al: styles.css reads ${n} ${reads} time(s) in lamp ${lamp}'s own line and ${all} in all; it must be ${want} (DECISIONS 118). Run node systems/vellum/build.js`);
      }
      for (const file of styleFiles) {
        const hand = /--(?:fill-(?:light|dark)-[a-e]|ease-light-[a-e])\s*:/.exec(fs.readFileSync(file, 'utf8'));
        if (hand) fail(`BRAND FILL — ${rel(file)} writes ${hand[0].replace(/\s*:$/, '')} by hand; the engine writes it. Set --lamp-<letter>-color and --lamp-<letter>-opacity instead (DECISIONS 118, check 4al)`);
      }
      out.push(`A site's own background colours (check 4al): ${rowsAl.length} brands filled and held to L* ${limit}, lowest grey-text contrast as set and as turned down. ${rowsAl.join('; ')}.\n`);
    }
    out.push(`Lamp strength (check 4aj): ${checked} page(s) checked; the system's own is light ${systemStrength.light}, dark ${systemStrength.dark}.\n` + rows.map((r) => `- ${r}`).join('\n') + '\n');
  }
}


// 4q. the material's physics. DECISIONS 013: with ambient front-light (light mode) a
// sheet composites LIGHTER than the ground it covers; without it (dark mode) DARKER,
// and each further layer moves the same way as the last. Composited in sRGB, read with
// derive_ramp.js's own labL. Unlike 4o this reads the values, not the markup: a token
// edit that reversed either mode used to build clean. A missing labL is a failure, not
// a skip — a guard that quietly does not run is DECISIONS 006's defect.
{
  if (!deriveTool || typeof deriveTool.labL !== 'function') {
    fail('PHYSICS — derive_ramp.js is unavailable, so DECISIONS 013\'s lightness direction cannot be measured');
    driftRows.push('| derive_ramp.js | labL | `missing` | `exported` |');
  } else {
    const Lstar = (rgb) => deriveTool.labL(rgb.map((c) => c / 255));
    for (const mode of ['light', 'dark']) {
      const isDark = mode === 'dark';
      const ground = _flatten(readRoleIn(isDark, '--color-bg-canvas'), [255, 255, 255]);
      const card = ground && _flatten(readRoleIn(isDark, '--color-surface'), ground);
      const tray = card && _flatten(readRoleIn(isDark, '--color-surface-raised'), card);
      if (!ground || !card || !tray) {
        fail(`PHYSICS — ${mode}: --color-bg-canvas, --color-surface or --color-surface-raised did not resolve to a colour, so the lightness direction cannot be measured (DECISIONS 013)`);
        driftRows.push(`| ${mode} sheet stack | resolves | \`no\` | \`yes\` |`);
        continue;
      }
      const want = isDark ? 'darker' : 'lighter';
      const steps = [
        ['--color-surface over --color-bg-canvas', Lstar(ground), Lstar(card)],
        ['--color-surface-raised over --color-surface', Lstar(card), Lstar(tray)],
      ];
      for (const [label, under, over] of steps) {
        const ok = isDark ? over < under : over > under;
        if (!ok) {
          fail(`PHYSICS — ${mode}: ${label} composites to L* ${over.toFixed(2)} over L* ${under.toFixed(2)}; ${isDark ? 'without front-light' : 'with ambient front-light'} a sheet must read ${want} than what it covers (DECISIONS 013, GRAMMAR §2.3)`);
          driftRows.push(`| ${mode}: ${label} | composites ${want} | \`L* ${over.toFixed(2)}\` | \`${isDark ? '<' : '>'} L* ${under.toFixed(2)}\` |`);
        }
      }
    }
  }
}


// 4r. theme.json describes the system to host tooling, and nothing consumes it, so
// nothing noticed it still holding RC10's dark palette a release after the ground
// moved. Its accent had been updated a commit earlier, which made it look maintained.
// Every field is compared against the token it claims to describe. There are three
// outcomes and none of them is a skip:
//   compared — the value must equal what the system ships, or this fails naming the
//              field, theme.json's value and the shipped value;
//   excluded — listed BY NAME in THEME_EXCLUDED with the reason it cannot be
//              compared, and printed in VERIFICATION.md so the exclusion is visible;
//   neither  — a field with no counterpart and no exclusion fails. A check that
//              passes what it cannot read is DECISIONS 006's defect, and 4f shipped it.
// A mapping or exclusion whose field theme.json no longer carries fails too: an entry
// that matches nothing is a guard that quietly stopped running.
const themeReport = [];
{
  const theme = JSON.parse(fs.readFileSync(themePath, 'utf8'));

  const modeVal = (p, mode) => {
    const t = flat[p];
    if (!t) return `<no token ${p}>`;
    const ext = t.$extensions && t.$extensions[MODE_EXT];
    const raw = mode === 'dark' && ext && ext.dark !== undefined ? ext.dark : t.$value;
    return String(resolve(raw));
  };
  // A role that is the same in both modes reports one value; if they differ, the
  // shipped value says so and can never equal a single string in theme.json.
  const bothModes = (p) => {
    const l = modeVal(p, 'light');
    const d = modeVal(p, 'dark');
    return l === d ? l : `light ${l} / dark ${d}`;
  };
  const stackOf = (p) => modeVal(p, 'light').split(',').map((s) => s.trim());
  const firstFamily = (p) => stackOf(p)[0].replace(/^['"]|['"]$/g, '');
  const genericOf = (p) => { const g = stackOf(p).pop(); return g === 'sans-serif' ? 'sans' : g; };
  const definedWeights = Object.keys(flat)
    .filter((p) => p.startsWith('primitive.font.weight.'))
    .map((p) => Number(flat[p].$value))
    .sort((a, b) => a - b);
  const dualDeclared = semanticPaths.filter(isDual).every((p) => {
    const ext = flat[p].$extensions && flat[p].$extensions[MODE_EXT];
    return ext && ext.dark !== undefined;
  });

  // Formatting is not drift: "#0a0b0e" and "#0A0B0E", "rgba(0,0,0,.5)" and
  // "rgba(0, 0, 0, 0.5)" are the same value. Nothing else is normalised.
  const norm = (v) => String(v).replace(/\s+/g, '').toLowerCase()
    .replace(/(^|[^0-9])\.([0-9])/g, (m, a, b) => `${a}0.${b}`);

  // field in theme.json -> { shipped: what the system ships, src: where that comes from,
  //                          same?: (themeValue) => bool  for a field that is not a scalar }
  const THEME_MAP = {
    'name': { shipped: String(tokens.name), src: 'tokens.json name' },
    'palette.scheme': { shipped: String(tokens.name).toLowerCase(), src: 'tokens.json name, lower-cased' },
    'palette.band': { shipped: dualDeclared ? 'dual' : 'single', src: 'every semantic.color/elevation/lamp token declares a dark value' },
    'palette.accent': { shipped: bothModes('semantic.color.accent'), src: 'semantic.color.accent' },
    'palette.success': { shipped: bothModes('semantic.color.status-emerald'), src: 'semantic.color.status-emerald' },
  };
  for (const mode of ['light', 'dark']) {
    for (const [k, role] of [['bg', 'bg-canvas'], ['surface', 'surface'], ['text', 'text-primary'], ['border', 'border']]) {
      THEME_MAP[`palette.${mode}.${k}`] = { shipped: modeVal(`semantic.color.${role}`, mode), src: `semantic.color.${role} (${mode})` };
    }
  }
  for (const [k, sem] of [['heading', 'display'], ['body', 'body'], ['mono', 'mono']]) {
    THEME_MAP[`fonts.${k}.family`] = { shipped: firstFamily(`semantic.font.${sem}`), src: `semantic.font.${sem}, first family` };
    THEME_MAP[`fonts.${k}.class`] = { shipped: genericOf(`semantic.font.${sem}`), src: `semantic.font.${sem}, generic fallback` };
    THEME_MAP[`fonts.${k}.weights`] = {
      shipped: `only weights from {${definedWeights.join(', ')}}`,
      src: 'primitive.font.weight.*',
      same: (v) => Array.isArray(v) && v.length > 0 && v.every((w) => definedWeights.includes(w)),
    };
  }
  // theme.json's "card" is the host's word for the outer sheet, which the system calls the
  // stage; the separate card role was retired (DECISIONS 048).
  const themeRadius = { card: 'stage', tray: 'tray', pill: 'pill', control: 'control' };
  for (const [k, role] of Object.entries(themeRadius)) THEME_MAP[`radius.${k}`] = { shipped: modeVal(`semantic.radius.${role}`, 'light'), src: `semantic.radius.${role}` };
  for (const k of ['stage', 'raised', 'nav']) THEME_MAP[`blur.${k}`] = { shipped: modeVal(`semantic.blur.${k}`, 'light'), src: `semantic.blur.${k}` };
  // The brand palette, in order, and which colour lights each lamp per mode (DECISIONS 046).
  // A host tool reads the palette from here, so it must be the palette the tokens declare.
  const brandHexes = Object.keys(flat).filter((p) => /^semantic\.brand\.\d+$/.test(p))
    .sort((a, b) => +a.split('.').pop() - +b.split('.').pop()).map((p) => String(flat[p].$value).toUpperCase());
  THEME_MAP['palette.brand'] = {
    shipped: JSON.stringify(brandHexes), src: 'semantic.brand.*, in order',
    same: (v) => Array.isArray(v) && JSON.stringify(v.map((h) => String(h).toUpperCase())) === JSON.stringify(brandHexes),
  };
  for (const mode of ['light', 'dark']) {
    const lit = LAMP_KEYS.map((k) => {
      if (lampOpacity(systemLamp(k, 'opacity', mode)) === 0) return 'off';
      const ref = /^\{semantic\.brand\.(\d+)\}$|^\{primitive\.color\.(neutral\.\d+)\}$/.exec(String(systemLamp(k, 'color', mode)).trim());
      return ref ? (ref[1] ? `brand-${ref[1]}` : ref[2].replace('.', '-')) : '<no palette colour>';
    });
    THEME_MAP[`palette.lamps.${mode}`] = {
      shipped: JSON.stringify(lit), src: `semantic.lamp.${LAMP_KEYS[0]} to ${LAMP_KEYS[LAMP_KEYS.length - 1]}-color and -opacity (${mode})`,
      same: (v) => JSON.stringify(v) === JSON.stringify(lit),
    };
  }

  // Fields that genuinely cannot be compared. By name, with the reason. Adding a
  // field to theme.json does NOT add it here: it fails until someone decides.
  const THEME_EXCLUDED = {
    'density': 'A unitless multiplier for host tooling. The system has one fixed spacing scale and no density token to compare against.',
    'dividers': 'A categorical label ("hairline"). Tokens hold values, not style names; the divider colour itself is semantic.color.divider.',
    'buttonAlign': 'A categorical label for the button style. Its measurable parts are compared separately as radius.pill and radius.control.',
    'modes.light': 'A display label for the mode, not a value. The mode itself is enforced by check 2 (every dual-mode role carries both values).',
    'modes.dark': 'A display label for the mode, not a value. The mode itself is enforced by check 2 (every dual-mode role carries both values).',
  };

  const leaves = {};
  (function walk(node, prefix) {
    for (const k of Object.keys(node)) {
      const v = node[k];
      const p = prefix ? `${prefix}.${k}` : k;
      // An empty object is a leaf on purpose: recursing into it would yield nothing,
      // and a field that yields nothing is a field that was never compared.
      if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) walk(v, p);
      else leaves[p] = v;
    }
  })(theme, '');

  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const shown = (v) => JSON.stringify(v);
  let compared = 0;

  for (const [field, value] of Object.entries(leaves)) {
    if (has(THEME_EXCLUDED, field)) continue;
    if (!has(THEME_MAP, field)) {
      fail(`THEME — theme.json field \`${field}\` (${shown(value)}) has no counterpart in tokens.json and is not in the named exclusion list — compare it in check 4r's THEME_MAP or exclude it there with a reason; it is never skipped`);
      driftRows.push(`| theme.json | ${field} | \`${shown(value)}\` | \`(no counterpart)\` |`);
      continue;
    }
    compared++;
    const rule = THEME_MAP[field];
    if (/^<|undefined|<dangling>|<circular>/.test(rule.shipped) || rule.shipped.includes('<no token')) {
      fail(`THEME — ${field}: the token it describes (${rule.src}) did not resolve (${rule.shipped}), so theme.json's ${shown(value)} cannot be verified`);
      driftRows.push(`| theme.json | ${field} | \`${shown(value)}\` | \`${rule.shipped}\` |`);
      continue;
    }
    const ok = rule.same ? rule.same(value) : norm(value) === norm(rule.shipped);
    if (!ok && buildStale.length) {
      // `shipped` is read from tokens.json, which is only what the system ships once
      // the build has run. With the build stale (4t), styles.css may still ship exactly
      // what theme.json says, so the first thing out of date is the build, not this file.
      fail(`THEME — theme.json ${field} is ${shown(value)} and tokens.json now says ${shown(rule.shipped)} (${rule.src}), but the build is stale (check 4t: ${buildStale.join(', ')}), so the system does not ship ${shown(rule.shipped)} yet. Run node systems/vellum/build.js first; if this still fails afterwards, update theme.json to match (check 4r)`);
      driftRows.push(`| theme.json | ${field} | \`${shown(value)}\` | \`${rule.shipped}\` (tokens.json; build stale) |`);
    } else if (!ok) {
      fail(`THEME — theme.json ${field} is ${shown(value)} but the system ships ${shown(rule.shipped)} (${rule.src}). Nothing reads theme.json, so it does not follow the tokens by itself — update it to match (check 4r)`);
      driftRows.push(`| theme.json | ${field} | \`${shown(value)}\` | \`${rule.shipped}\` |`);
    }
  }
  for (const field of [...Object.keys(THEME_MAP), ...Object.keys(THEME_EXCLUDED)]) {
    if (!has(leaves, field)) {
      fail(`THEME — check 4r expects theme.json to carry \`${field}\` but it does not — a compared or excluded field that has gone is an entry that matches nothing; remove it from THEME_MAP / THEME_EXCLUDED in validate_system.js if the field was removed on purpose`);
      driftRows.push(`| theme.json | ${field} | \`(absent)\` | \`expected\` |`);
    }
  }

  themeReport.push('### theme.json <-> tokens (check 4r)', '');
  themeReport.push(`${compared} field(s) compared against the resolved tokens; ${Object.keys(THEME_EXCLUDED).length} excluded by name:`, '');
  themeReport.push('| Excluded field | Why it cannot be compared |', '| :--- | :--- |');
  for (const [f, why] of Object.entries(THEME_EXCLUDED)) themeReport.push(`| \`${f}\` | ${why} |`);
  themeReport.push('');
}

// 4s. The weight ladder is 400 / 500 / 700 / 800 / 900. Seven places had typed a
// raw 600 — a weight with no token, no $description and no line of prose anywhere
// in GRAMMAR or DESIGN saying what it was for. Five of them were labels in the deck,
// one a print spec key, and one a rule (`.brand-badge`) that matched no element at
// all. Nobody chose 600 over 500; there was nothing stating which to choose, so it
// was picked by eye, seven times, in four files.
//
// The ladder is now stated in GRAMMAR §2.13, and this is the check behind it.
// It fails on any font-weight literal that is not a defined weight, wherever it
// appears — a stylesheet rule or an inline `style="..."` attribute, since 4m and 4n
// learned the hard way that a line-anchored regex never sees the attribute.
//
// It does NOT require the token in place of the number: 65 sites set 700 directly
// (28 more reach it through --weight-bold, 93 in all) and converting them is a
// separate change. This check is only that the number is one the system defines.
//
// This comment said 87 when the rule was written, and DECISIONS 015 shipped that
// figure in RC12. It was never measured — it came from a count that conflated raw
// literals with token references and matched neither. See DECISIONS 016. A wrong
// number in a comment about measurement is the thing this system exists to catch.
//
// It did not scan .js, so two raw 600s in the deck runtimes (deck-stage.js:524,
// support.js:1359) were invisible here (DECISIONS 016). Both are now 700, and the
// example runtimes (every .js under examples/) are scanned for weights, so neither
// can come back unseen. DECISIONS 021. This covers weights only: whether their
// colour literals are held to the grammar is still open.
{
  const allowed = Object.keys(flat)
    .filter((p) => p.startsWith('primitive.font.weight.'))
    .map((p) => Number(resolve(flat[p].$value)))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);

  if (allowed.length === 0) {
    fail('WEIGHT — check 4s found no primitive.font.weight.* tokens to check against, so it could not have failed on anything. A check that cannot fail is DECISIONS 006.');
  }

  let inspected = 0;
  const exampleRuntimes = exampleFiles.filter((f) => f.endsWith('.js'));
  for (const file of styleFiles.concat(exampleRuntimes)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/font-weight\s*:\s*([0-9]+)/g)) {
      inspected++;
      const weight = Number(m[1]);
      if (allowed.includes(weight)) continue;
      const lineNum = text.slice(0, m.index).split('\n').length;
      fail(`WEIGHT — ${rel(file)}:${lineNum} sets font-weight ${weight}, which the system does not define. The ladder is ${allowed.join(' / ')} (GRAMMAR §2.13). Use the nearest defined weight, or add the primitive and say in GRAMMAR what it is for.`);
    }
    // Two other ways to set a weight, which the literal scan above cannot see (DECISIONS
    // 037): the `font:` shorthand, whose weight is a bare number before the size; and a
    // custom property the file declares itself, `--w: 600; font-weight: var(--w)`.
    for (const m of text.matchAll(/(?:^|[;{\s"'])font\s*:\s*([^;"'}]+)/g)) {
      const before = m[1].split(/\s+\d+(?:\.\d+)?(?:px|rem|em|%|pt)\b/)[0];
      const w = (before.match(/\b([1-9]00)\b/) || [])[1];
      if (!w) continue;
      inspected++;
      if (allowed.includes(Number(w))) continue;
      fail(`WEIGHT — ${rel(file)}:${text.slice(0, m.index).split('\n').length} sets weight ${w} in a font shorthand, which the system does not define. The ladder is ${allowed.join(' / ')} (GRAMMAR §2.13).`);
    }
    const ownProps = new Map([...text.matchAll(/(--[a-z0-9-]+)\s*:\s*([0-9]+)\s*[;}]/g)].map((d) => [d[1], Number(d[2])]));
    for (const m of text.matchAll(/font-weight\s*:\s*var\(\s*(--[a-z0-9-]+)\s*\)/g)) {
      if (!ownProps.has(m[1])) continue;
      inspected++;
      const w = ownProps.get(m[1]);
      if (allowed.includes(w)) continue;
      fail(`WEIGHT — ${rel(file)}:${text.slice(0, m.index).split('\n').length} sets font-weight through ${m[1]}, which this file declares as ${w}: not a weight the system defines. The ladder is ${allowed.join(' / ')} (GRAMMAR §2.13).`);
    }
  }

  // The deck's five literals lived inside style="..." attributes, which is exactly
  // where 4m could not see. If this ever counts nothing, the regex has stopped
  // matching and the check is passing on an empty set rather than on clean files.
  if (inspected === 0) {
    fail('WEIGHT — check 4s inspected 0 font-weight declarations across ' + styleFiles.length + ' files. The system sets font-weight in well over a hundred places, so this means the scan matched nothing, not that nothing is wrong.');
  }
  out.push(`Weight ladder (check 4s): ${inspected} font-weight literal(s) inspected against ${allowed.join(' / ')}, including ${exampleRuntimes.length} example runtime(s).\n`);
}


// 4u. No cast shadow and no sheet edge in dark mode. GRAMMAR §2.3: a shadow needs a
// directional source above, and an edge is front-light catching a sheet's thickness; dark
// has neither. DECISIONS 011 zeroed `stage` and `hover` and left every other shadow role at
// 0.5-0.8 black in dark, so five sheets cast a shadow there and nothing noticed.
// DECISIONS 025.
//
// Every semantic.elevation role's dark value must draw every colour at opacity 0, read with
// the lamps' reader (4j), so a value it cannot read fails rather than passes. The ruling is
// about the lighting, not about what kind of object casts the shadow, so there is no
// sheet/non-sheet split to maintain. The one way out is DARK_SHADOW_EXEMPT, by name, with a
// reason. A dark-mode rule that writes its own literal shadow is read the same way.
{
  const DARK_SHADOW_EXEMPT = {
    'semantic.elevation.action-hover': 'The primary action is an opaque solid, not a sheet, and its dark value is a glow the fill gives off, not a shadow cast onto the board. Whether it stays is the open review in DECISIONS 011 ("without the light it emits"). Remove this entry when that review rules.',
  };
  // A sheet's edge. border-subtle is a divider drawn inside a sheet, not the sheet's edge.
  const DARK_EDGES = ['semantic.color.border', 'semantic.color.border-hover', 'semantic.color.border-document'];
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const darkOf = (p) => {
    const e = flat[p].$extensions && flat[p].$extensions[MODE_EXT];
    return String(resolve(e && e.dark !== undefined ? e.dark : flat[p].$value));
  };
  const holdDark = (where, value, what) => {
    const { alphas, unread } = lampColours(value);
    for (const u of unread) {
      fail(`DARK LIGHTING — ${where}: the opacity of \`${u}\` cannot be read, so it cannot be shown to be 0 in dark. Write the colour as rgba(r, g, b, 0) (GRAMMAR §2.3, DECISIONS 025).`);
      driftRows.push(`| ${where} | dark ${what} | \`unreadable\` | \`opacity 0\` |`);
    }
    const lit = alphas.filter((a) => a !== 0);
    if (lit.length) {
      fail(`DARK LIGHTING — ${where} draws a ${what} in dark at opacity ${lit.join(', ')} (\`${value}\`). Dark has no front-light, so a ${what} there is 0 (GRAMMAR §2.3, DECISIONS 025).`);
      driftRows.push(`| ${where} | dark ${what} | \`${lit.join(', ')}\` | \`0\` |`);
    }
  };

  let shadowRoles = 0;
  for (const p of Object.keys(flat).filter((k) => k.startsWith('semantic.elevation.'))) {
    if (own(DARK_SHADOW_EXEMPT, p)) continue;
    shadowRoles++;
    holdDark(p, darkOf(p), 'shadow');
  }
  for (const [p, why] of Object.entries(DARK_SHADOW_EXEMPT)) {
    if (!flat[p]) fail(`DARK LIGHTING — DARK_SHADOW_EXEMPT names ${p}, which is not a token. An exemption that matches nothing is a guard that quietly stopped running.`);
    if (!String(why || '').trim()) fail(`DARK LIGHTING — ${p} is exempt without a stated reason.`);
  }
  if (shadowRoles === 0) fail('DARK LIGHTING — check 4u found no semantic.elevation.* roles to hold to zero in dark, so it could not have failed on anything (DECISIONS 006).');
  for (const p of DARK_EDGES) {
    if (!flat[p]) fail(`DARK LIGHTING — ${p} is not a token, so check 4u could not hold that sheet edge to zero in dark. Update DARK_EDGES if it was renamed.`);
    else holdDark(p, darkOf(p), 'sheet edge');
  }

  // A dark-mode rule that writes its own shadow sidesteps the roles above.
  let darkRules = 0;
  for (const file of styleFiles) {
    if (/antipatterns\.html$/.test(file)) continue; // depicts violations on purpose, as §2.1, §2.4, §2.5 allow
    const keep = (s) => s.replace(/[^\n]/g, '');
    const text = fs.readFileSync(file, 'utf8')
      .replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, keep)
      .replace(/\/\*[\s\S]*?\*\//g, keep);
    for (const m of text.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      const selector = m[1].split(/[;}]/).pop();
      if (!/\[data-theme=["']?dark["']?\]/.test(selector)) continue;
      darkRules++;
      const bs = /box-shadow\s*:\s*([^;]+)/i.exec(m[2]);
      if (!bs || /^\s*(none|var\(--elevation-[a-z-]+\))\s*(!important)?\s*$/i.test(bs[1])) continue;
      const line = text.slice(0, m.index + m[0].indexOf('{')).split('\n').length;
      holdDark(`${rel(file)}:${line}`, bs[1].trim(), 'shadow');
    }
  }
  // A literal shadow in an ordinary rule renders in dark as well, where the roles above are
  // zero, so every shadow goes through a role. Three kinds of layer are not cast shadows and
  // pass: a focus ring (no offset, no blur, a spread in a role colour, GRAMMAR §2.10), a
  // layer already at opacity 0, and a status dot's glow in its own hue: a lit LED is a light
  // source, and the owner ruled it may glow (DECISIONS 028). Only the anti-patterns card,
  // which depicts violations, is skipped. DECISIONS 028.
  let literalShadows = 0;
  const splitLayers = (v) => {
    const parts = [];
    let depth = 0, start = 0;
    for (let i = 0; i < v.length; i++) {
      if (v[i] === '(') depth++;
      else if (v[i] === ')') depth--;
      else if (v[i] === ',' && depth === 0) { parts.push(v.slice(start, i).trim()); start = i + 1; }
    }
    parts.push(v.slice(start).trim());
    return parts.filter(Boolean);
  };
  const layerPasses = (layer, body) => {
    if (/^var\(\s*--elevation-[a-z-]+\s*\)$/i.test(layer)) return true;
    if (/^(inset\s+)?0(px)?\s+0(px)?\s+0(px)?\s+[\d.]+px\s+var\(\s*--color-[a-z-]+\s*\)$/i.test(layer)) return true;
    const { alphas, unread } = lampColours(layer);
    if (!unread.length && alphas.length && alphas.every((a) => a === 0)) return true;
    if (/^0(px)?\s+0(px)?\s+[\d.]+px\b/.test(layer) && /background(?:-color)?\s*:\s*var\(\s*--color-status-/i.test(body)) return true;
    return false;
  };
  const holdLiteral = (where, value, body) => {
    const v = value.replace(/!important/i, '').trim();
    if (/^(none|inherit|initial|unset)$/i.test(v)) return;
    literalShadows++;
    const bad = splitLayers(v).filter((l) => !layerPasses(l, body));
    if (bad.length) {
      fail(`DARK LIGHTING — ${where} writes a literal shadow, \`${bad.join(', ')}\`. It renders in dark as well, where every shadow is 0; use an --elevation-* role, which 4u holds to zero in dark (GRAMMAR §2.3, DECISIONS 028).`);
      driftRows.push(`| ${where} | literal shadow | \`${bad.join(', ').replace(/\|/g, '\\|')}\` | \`an --elevation-* role\` |`);
    }
  };
  for (const file of styleFiles) {
    if (/antipatterns\.html$/.test(file)) continue;
    const keep = (s) => s.replace(/[^\n]/g, '');
    const text = fs.readFileSync(file, 'utf8')
      .replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, keep)
      .replace(/\/\*[\s\S]*?\*\//g, keep);
    const lineOf = (i) => text.slice(0, i).split('\n').length;
    for (const m of text.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      if (/\[data-theme=["']?dark["']?\]/.test(m[1].split(/[;}]/).pop())) continue; // read above
      for (const bs of m[2].matchAll(/box-shadow\s*:\s*([^;]+)/gi)) holdLiteral(`${rel(file)}:${lineOf(m.index + m[0].indexOf('{') + 1 + bs.index)}`, bs[1], m[2]);
    }
    for (const a of text.matchAll(/\sstyle=(?:"([^"]*)"|'([^']*)')/g)) {
      const body = a[1] !== undefined ? a[1] : a[2];
      for (const bs of body.matchAll(/box-shadow\s*:\s*([^;]+)/gi)) holdLiteral(`${rel(file)}:${lineOf(a.index)} (style attribute)`, bs[1], body);
    }
  }
  if (literalShadows === 0) fail('DARK LIGHTING — check 4u read 0 box-shadow declarations outside dark rules. There are about thirty today, so the scan has stopped matching (DECISIONS 006).');
  if (darkRules === 0) fail('DARK LIGHTING — check 4u found no [data-theme="dark"] rules in any stylesheet or page outside the generated block. There are four today, so the scan has stopped matching (DECISIONS 006).');
  out.push(`Dark lighting (check 4u): ${shadowRoles} shadow role(s) and ${DARK_EDGES.length} sheet edge(s) held to opacity 0 in dark, ${Object.keys(DARK_SHADOW_EXEMPT).length} exempt by name; ${darkRules} dark-mode rule(s) and ${literalShadows} other box-shadow declaration(s) read for literal shadows.\n`);
}


// 4v. --type-micro is the floor for type. GRAMMAR §5: below it, reduce the content, not the
// size. Nothing read font-size, and 113 rendered elements on 13 pages sat under it at desktop
// width, from 47 literal declarations. DECISIONS 026.
//
// Every font-size literal in px, in rem (at 16px) or as a clamp()'s first argument is held to
// the floor, in stylesheets, pages, examples, sites, style attributes and example runtimes (the
// files 4s reads). The one exception is the one tokens.json already described and GRAMMAR §5
// now states: the console family's compact controls, inside a max-width block of 420px or
// less, down to COMPACT_FLOOR. em and % sizes are relative and cannot be resolved here; they
// are counted, not held.
{
  const COMPACT_SELECTORS = new Set(['.console-group .label', '.btn-control', '.btn-chip', '.btn-stepper', '.btn-status-toggle']);
  const COMPACT_MAX_WIDTH = 420;
  const COMPACT_FLOOR = 9.5;
  const microPath = 'semantic.type.micro';
  const floorMatch = flat[microPath] && /^([\d.]+)px$/.exec(String(resolve(flat[microPath].$value)).trim());
  if (!floorMatch) {
    fail(`SIZE — ${microPath} does not resolve to a px value, so check 4v has no floor to hold font sizes to.`);
  } else {
    const FLOOR = Number(floorMatch[1]);
    const toPx = (v) => {
      let m = /^clamp\(\s*([\d.]+)(px|rem)\b/.exec(v);
      if (m) return m[2] === 'rem' ? +m[1] * 16 : +m[1];
      m = /^([\d.]+)(px|rem)\b/.exec(v);
      if (m) return m[2] === 'rem' ? +m[1] * 16 : +m[1];
      return null;
    };
    let sizes = 0;
    let relative = 0;
    const keep = (s) => s.replace(/[^\n]/g, '');
    for (const file of styleFiles.concat(exampleFiles.filter((f) => f.endsWith('.js')))) {
      const text = fs.readFileSync(file, 'utf8')
        .replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, keep)
        .replace(/\/\*[\s\S]*?\*\//g, keep);
      // The block each position sits in: the narrowest enclosing max-width, and the selector.
      const heads = [];
      const at = [];
      let prev = 0;
      const decls = [...text.matchAll(/font-size\s*:\s*([^;"'}\n]+)/g)];
      let d = 0;
      for (let i = 0; i <= text.length && d < decls.length; i++) {
        while (d < decls.length && decls[d].index === i) { at.push(heads.slice()); d++; }
        const c = text[i];
        if (c === '{') {
          const head = text.slice(prev, i).trim();
          const mw = /@media[^{]*max-width\s*:\s*(\d+)px/.exec(head);
          heads.push({ maxWidth: mw ? Number(mw[1]) : null, selector: head.replace(/\s+/g, ' ') });
          prev = i + 1;
        } else if (c === '}') {
          heads.pop();
          prev = i + 1;
        } else if (c === ';') {
          prev = i + 1;
        }
      }
      decls.forEach((m, k) => {
        const value = m[1].trim();
        sizes++;
        const px = toPx(value);
        if (px === null) { if (/(^|[\d.])(em|%)\b|%/.test(value) && !/rem\b/.test(value)) relative++; return; }
        if (px >= FLOOR) return;
        const ctx = at[k] || [];
        const widths = ctx.map((h) => h.maxWidth).filter((w) => w !== null);
        const narrow = widths.length ? Math.min(...widths) : null;
        const selector = ctx.length ? ctx[ctx.length - 1].selector : '';
        const compact = narrow !== null && narrow <= COMPACT_MAX_WIDTH && COMPACT_SELECTORS.has(selector);
        if (compact && px >= COMPACT_FLOOR) return;
        const line = text.slice(0, m.index).split('\n').length;
        const why = compact
          ? `below the ${COMPACT_FLOOR}px the compact controls may go to`
          : `below --type-micro (${FLOOR}px), the floor for anything a reader reads`;
        fail(`SIZE — ${rel(file)}:${line} sets font-size ${value}, ${why} (GRAMMAR §5). Use var(--type-micro), or reduce the content. The only exception is the console family's compact controls at max-width ${COMPACT_MAX_WIDTH}px or less, down to ${COMPACT_FLOOR}px.`);
        driftRows.push(`| \`${rel(file)}:${line}\` | font-size | \`${value}\` | \`>= ${FLOOR}px\` |`);
      });
    }
    if (sizes === 0) fail('SIZE — check 4v read 0 font-size declarations. The system sets hundreds, so the scan has stopped matching (DECISIONS 006).');
    out.push(`Type floor (check 4v): ${sizes} font-size declaration(s) held to ${FLOOR}px (${COMPACT_FLOOR}px for the console family at max-width ${COMPACT_MAX_WIDTH}px or less); ${relative} relative (em/%) size(s) counted, not resolvable here.\n`);
  }
}


// 4w. Display type is weight 800-900 only (GRAMMAR §2.1). 4s asks only whether a weight is on
// the ladder, and 700 is, so h3 and h4 sat in the display face at --weight-bold from the first
// release, against a spec whose typography table had set card titles at 800 from the start.
// DECISIONS 027.
//
// Two readings. (a) The base heading rules in styles.css: every h1-h6 must be given a weight
// that resolves to 800 or 900, because a heading that sets none takes the browser's bold, 700;
// and a letter-spacing that names a display tracking role. (b) Every rule and style attribute,
// anywhere, that sets the display family, targets a heading, or sits on a heading tag: if it
// sets a weight, the weight resolves to 800 or 900, and if it sets tracking, the tracking names
// a role (DECISIONS 029, 061). The roles themselves tighten with size and are never positive.
{
  const DISPLAY_WEIGHTS = new Set([800, 900]);
  const keep = (s) => s.replace(/[^\n]/g, '');
  const lastPart = (sel) => sel.trim().split(/[\s>+~]+/).pop() || '';
  const tokenValue = (name) => {
    const p = Object.keys(flat).find((k) => cssName(k) === name);
    return p ? String(resolve(flat[p].$value)).trim() : null;
  };
  const weightOf = (v) => {
    v = v.replace(/!important/i, '').trim();
    const t = /^var\(\s*(--[a-z0-9-]+)\s*\)$/.exec(v);
    const raw = t ? tokenValue(t[1]) : v;
    return raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
  };
  const trackingOf = (v) => {
    v = v.replace(/!important/i, '').trim();
    const t = /^var\(\s*(--[a-z0-9-]+)\s*\)$/.exec(v);
    const raw = t ? tokenValue(t[1]) : v;
    const m = raw !== null && /^(-?[\d.]+)(em|px|rem)?$/.exec(raw);
    return m ? Number(m[1]) : null;
  };
  // Display tracking is one of three roles, largest type first (DECISIONS 061). A literal, even a
  // negative one, is a value nobody can retune: 26 of them had slipped through when this check
  // asked only for "negative".
  const TRACKING_ROLES = new Set(['--tracking-display', '--tracking-statement', '--tracking-title']);
  const trackingRole = (v) => {
    const t = /^var\(\s*(--[a-z0-9-]+)\s*\)$/.exec(String(v).replace(/!important/i, '').trim());
    return t && TRACKING_ROLES.has(t[1]) ? t[1] : null;
  };
  const DISPLAY_FAMILY = /font-family\s*:\s*(?:var\(\s*--font-display\s*\)|['"]?Geist\b)/i;
  const OTHER_FAMILY = /font-family\s*:\s*(?!var\(\s*--font-display\s*\))(?!['"]?Geist\b)\S/i;
  const isHeadingSel = (sel) => sel.split(',').some((part) => /^h[1-6](?![\w-])/i.test(lastPart(part)));

  // (a) The base heading rules.
  const baseText = css.replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, keep).replace(/\/\*[\s\S]*?\*\//g, keep)
    .replace(/@media\s+print\s*\{[\s\S]*?\n\}/g, keep); // paper has its own rules (§2.11)
  const base = {};
  for (const m of baseText.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const parts = m[1].trim().split(',').map((s) => s.trim());
    if (!parts.every((s) => /^h[1-6]$/i.test(s))) continue;
    for (const h of parts) {
      const b = (base[h.toLowerCase()] = base[h.toLowerCase()] || {});
      const w = /font-weight\s*:\s*([^;]+)/i.exec(m[2]);
      const ls = /letter-spacing\s*:\s*([^;]+)/i.exec(m[2]);
      if (w) b.weight = w[1].trim();
      if (ls) b.tracking = ls[1].trim();
    }
  }
  if (!Object.keys(base).length) fail('DISPLAY WEIGHT — check 4w found no h1-h6 rules in styles.css, so the base headings were not checked (DECISIONS 006).');
  for (let n = 1; n <= 6; n++) {
    const h = `h${n}`;
    const b = base[h] || {};
    const w = b.weight === undefined ? null : weightOf(b.weight);
    if (b.weight === undefined) {
      fail(`DISPLAY WEIGHT — styles.css gives ${h} no font-weight, so it renders at the browser's bold, 700, in the display face. Display type is 800-900 only (GRAMMAR §2.1, DECISIONS 027).`);
      driftRows.push(`| \`styles.css\` ${h} | font-weight | \`unset (700)\` | \`800 or 900\` |`);
    } else if (!DISPLAY_WEIGHTS.has(w)) {
      fail(`DISPLAY WEIGHT — styles.css sets ${h} to font-weight ${b.weight}${w !== null ? ` (${w})` : ''}. ${h} is display type, which is 800-900 only (GRAMMAR §2.1, DECISIONS 027).`);
      driftRows.push(`| \`styles.css\` ${h} | font-weight | \`${b.weight}\` | \`800 or 900\` |`);
    }
    if (b.tracking === undefined || !trackingRole(b.tracking)) {
      fail(`DISPLAY WEIGHT — styles.css gives ${h} ${b.tracking === undefined ? 'no letter-spacing' : `letter-spacing ${b.tracking}`}. Display tracking names a role: ${[...TRACKING_ROLES].map((r) => `var(${r})`).join(', ')} (GRAMMAR §2.1, DECISIONS 061).`);
      driftRows.push(`| \`styles.css\` ${h} | letter-spacing | \`${b.tracking || 'unset'}\` | \`a display tracking role\` |`);
    }
  }

  // The roles themselves: tracking tightens with size and is never positive (DECISIONS 061).
  {
    const vals = [...TRACKING_ROLES].map((r) => [r, trackingOf(`var(${r})`)]);
    if (vals.some(([, v]) => v === null)) fail(`DISPLAY WEIGHT — a display tracking role does not resolve: ${vals.map(([r, v]) => `${r} ${v}`).join(', ')} (DECISIONS 006, 061).`);
    else {
      for (let i = 0; i < vals.length; i++) {
        if (vals[i][1] > 0) fail(`DISPLAY WEIGHT — ${vals[i][0]} is ${vals[i][1]}em; display tracking is never positive (GRAMMAR §2.1, DECISIONS 061).`);
        if (i && !(vals[i - 1][1] < vals[i][1])) fail(`DISPLAY WEIGHT — ${vals[i - 1][0]} (${vals[i - 1][1]}em) is not tighter than ${vals[i][0]} (${vals[i][1]}em); display tracking tightens with size (GRAMMAR §2.1, DECISIONS 061).`);
      }
    }
  }

  // (b) Every display rule and heading, everywhere.
  let displayUnits = 0;
  for (const file of styleFiles) {
    if (/antipatterns\.html$/.test(file)) continue; // depicts violations on purpose
    const text = fs.readFileSync(file, 'utf8')
      .replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, keep)
      .replace(/\/\*[\s\S]*?\*\//g, keep);
    const judge = (where, body, heading) => {
      displayUnits++;
      // Tracking (DECISIONS 029, 061): anything that sets the display face, or is a heading in
      // it, names a display tracking role when it sets letter-spacing; one that sets the face and
      // is not a heading must set it. A heading with none takes its role from (a). A heading set
      // in another face (a mono label in an h4) is not display type.
      if (DISPLAY_FAMILY.test(body) || (heading && !OTHER_FAMILY.test(body))) {
        const ls = /letter-spacing\s*:\s*([^;"']+)/i.exec(body);
        if (ls ? !trackingRole(ls[1]) : !heading) {
          fail(`DISPLAY WEIGHT — ${where} sets display type ${ls ? `with letter-spacing ${ls[1].trim()}` : 'with no letter-spacing'}. Display tracking names a role: var(--tracking-display) for headlines and large numerals, var(--tracking-statement) for statement banners, slide titles and headings larger than a section title, var(--tracking-title) for section and card titles, subheads and wordmarks (GRAMMAR §2.1, DECISIONS 061).`);
          driftRows.push(`| \`${where}\` | display tracking | \`${ls ? ls[1].trim() : 'unset'}\` | \`a display tracking role\` |`);
        }
      }
      const w = /font-weight\s*:\s*([^;"']+)/i.exec(body);
      if (!w) return;
      const n = weightOf(w[1]);
      if (n === null && /^(inherit|unset|initial|revert)\b/i.test(w[1].trim())) return;
      if (n !== null && DISPLAY_WEIGHTS.has(n)) return;
      fail(`DISPLAY WEIGHT — ${where} sets display type to font-weight ${w[1].trim()}${n !== null ? ` (${n})` : ', which cannot be resolved'}. Display type is 800-900 only (GRAMMAR §2.1, DECISIONS 027).`);
      driftRows.push(`| \`${where}\` | display weight | \`${w[1].trim()}\` | \`800 or 900\` |`);
    };
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = m[1].split(/[;}]/).pop().replace(/^[\s\S]*<style[^>]*>/i, '').trim();
      if (!/^[^<]*$/.test(selector)) continue;
      if (!DISPLAY_FAMILY.test(m[2]) && !isHeadingSel(selector)) continue;
      // The base rules are (a)'s, and reported there once.
      if (file === stylesPath && selector.split(',').every((s) => /^h[1-6]$/i.test(s.trim()))) { displayUnits++; continue; }
      judge(`${rel(file)}:${text.slice(0, m.index + m[0].indexOf('{')).split('\n').length}`, m[2], isHeadingSel(selector));
    }
    for (const m of text.matchAll(/<([a-z][a-z0-9]*)\b[^>]*?\sstyle=(?:"([^"]*)"|'([^']*)')/gi)) {
      const body = m[2] !== undefined ? m[2] : m[3];
      if (!DISPLAY_FAMILY.test(body) && !/^h[1-6]$/i.test(m[1])) continue;
      judge(`${rel(file)}:${text.slice(0, m.index).split('\n').length} (style attribute)`, body, /^h[1-6]$/i.test(m[1]));
    }
  }
  if (displayUnits === 0) fail('DISPLAY WEIGHT — check 4w found no display-face rules or headings anywhere, so it held nothing to 800-900 (DECISIONS 006).');
  out.push(`Display weight (check 4w): h1-h6 in styles.css held to 800/900 and a display tracking role; ${displayUnits} display rule(s), heading(s) and style attribute(s) held to 800/900.\n`);
}


// 4x. Monospace is always uppercase (GRAMMAR §2.1), with two kinds of text that keep their
// literal case because uppercasing changes what they say: code and identifiers (`--space-4`,
// `.btn-pill`, `ArrowRight`) and units (`ms`, `dB`, `px`). Nothing read text-transform, and
// 126 mono elements rendered lowercase outside <code>. DECISIONS 030.
//
// Case is inherited, so the check reads where it is declared. (a) styles.css keeps the
// exceptions' case with one rule: code, kbd, samp, pre, .literal and .unit at
// text-transform: none !important, so an exception inside an uppercased label stays as
// written. (b) Every rule and style attribute that sets the mono family must declare
// text-transform: uppercase, unless it is itself an exception (code, kbd, samp, pre,
// .literal, .unit); a style attribute also passes if its element carries a class whose rule
// declares uppercase. The example runtimes are not read (vendored, DECISIONS 023), nor is the
// anti-patterns card.
{
  const EXCEPT_ELEMENTS = ['code', 'kbd', 'samp', 'pre'];
  const EXCEPT_CLASSES = ['literal', 'unit'];
  const MONO = /font-family\s*:\s*(?:var\(\s*--font-mono\s*\)|['"]?JetBrains\b)/i;
  const UPPER = /text-transform\s*:\s*uppercase/i;
  const keep = (s) => s.replace(/[^\n]/g, '');
  const lastPart = (sel) => sel.trim().split(/[\s>+~]+/).pop() || '';
  const isException = (sel) => sel.split(',').every((part) => {
    const c = lastPart(part.replace(/::?[a-z-]+(\([^)]*\))?/gi, ''));
    return EXCEPT_ELEMENTS.some((e) => new RegExp(`^${e}(?![\\w-])`, 'i').test(c)) ||
      EXCEPT_CLASSES.some((k) => new RegExp(`\\.${k}(?![\\w-])`).test(c));
  });
  const strip = (file) => fs.readFileSync(file, 'utf8')
    .replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, keep)
    .replace(/\/\*[\s\S]*?\*\//g, keep);
  const rulesOf = (text) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    m, selector: m[1].split(/[;}]/).pop().replace(/^[\s\S]*<style[^>]*>/i, '').trim(), body: m[2],
  })).filter((r) => /^[^<]*$/.test(r.selector));
  // Classes whose own rule declares uppercase, per file (styles.css counts for every file).
  const upperClasses = (rules) => {
    const s = new Set();
    for (const r of rules) {
      if (!UPPER.test(r.body)) continue;
      for (const part of r.selector.split(',')) for (const k of lastPart(part).matchAll(/\.([\w-]+)/g)) s.add(k[1]);
    }
    return s;
  };
  const baseText = strip(stylesPath);
  const baseRules = rulesOf(baseText);
  const baseUpper = upperClasses(baseRules);

  // (a)
  const keeper = baseRules.find((r) => {
    const parts = r.selector.split(',').map((s) => s.trim());
    return EXCEPT_ELEMENTS.every((e) => parts.includes(e)) && EXCEPT_CLASSES.every((k) => parts.includes(`.${k}`)) &&
      /text-transform\s*:\s*none\s*!important/i.test(r.body);
  });
  if (!keeper) fail(`MONO CASE — styles.css has no rule giving ${EXCEPT_ELEMENTS.join(', ')}, ${EXCEPT_CLASSES.map((k) => '.' + k).join(', ')} text-transform: none !important together, so code and units inside an uppercased label inherit the uppercase (GRAMMAR §2.1, DECISIONS 030).`);

  // (b)
  let monoUnits = 0;
  for (const file of styleFiles) {
    if (/antipatterns\.html$/.test(file)) continue;
    const text = strip(file);
    const rules = rulesOf(text);
    const upper = new Set([...baseUpper, ...(file === stylesPath ? [] : upperClasses(rules))]);
    const lineOf = (i) => text.slice(0, i).split('\n').length;
    const flag = (where, what) => {
      fail(`MONO CASE — ${where} sets monospace without text-transform: uppercase. Monospace is always uppercase (GRAMMAR §2.1): declare it, or, for code and identifiers, use <code> or class="literal", and for units class="unit" (DECISIONS 030).`);
      driftRows.push(`| \`${where}\` | mono case | \`${what}\` | \`uppercase, or an exception\` |`);
    };
    for (const r of rules) {
      if (!MONO.test(r.body)) continue;
      monoUnits++;
      if (UPPER.test(r.body) || isException(r.selector)) continue;
      flag(`${rel(file)}:${lineOf(r.m.index + r.m[0].indexOf('{'))}`, r.selector.slice(0, 60));
    }
    for (const a of text.matchAll(/<([a-z][a-z0-9]*)\b([^>]*?)\sstyle=(?:"([^"]*)"|'([^']*)')/gi)) {
      const body = a[3] !== undefined ? a[3] : a[4];
      if (!MONO.test(body)) continue;
      monoUnits++;
      if (UPPER.test(body) || EXCEPT_ELEMENTS.includes(a[1].toLowerCase())) continue;
      const cls = (/\sclass=["']([^"']*)["']/i.exec(a[0]) || [, ''])[1].split(/\s+/).filter(Boolean);
      if (cls.some((k) => EXCEPT_CLASSES.includes(k) || upper.has(k))) continue;
      flag(`${rel(file)}:${lineOf(a.index)} (style attribute)`, `<${a[1]}${cls.length ? ' .' + cls.join('.') : ''}>`);
    }
  }
  if (monoUnits === 0) fail('MONO CASE — check 4x found no rule or style attribute setting the mono family, so it held nothing to uppercase (DECISIONS 006).');
  out.push(`Mono case (check 4x): ${monoUnits} mono rule(s) and style attribute(s) read; exceptions ${EXCEPT_ELEMENTS.join(', ')}, ${EXCEPT_CLASSES.map((k) => '.' + k).join(', ')}.\n`);
}


// 4y. The case exceptions are honest. 4x lets an element marked class="literal" or
// class="unit" stay lowercase, so a label marked `literal` would slip through it. This reads
// what each marker holds: a unit is a unit of measurement and nothing else; a literal looks
// like code (a token, a class, a var(), a hex, a version, one identifier, or a "token · value"
// pair). A marker whose text is written by the page's own script (`${...}`, or a placeholder
// the script fills) cannot be read here; those are counted and reported, and each one prints
// token names or values by construction. DECISIONS 032.
{
  const UNIT_TEXT = /^(ms|s|k\/s|dB|px|em|rem|nm|%|vw|vh|pt|fps|Hz|kHz|kB|MB|GB|x)$/;
  const LITERAL_TEXT = [
    /^--[a-z0-9-]+$/,                          // a custom property
    /^(\.[a-z][\w-]*)+( \([\w]+\))?$/,          // a class chain, optionally with a size note
    /^var\(--[a-z0-9-]+\)$/,                    // a var()
    /^#[0-9a-f]{3,8}$/i,                        // a hex
    /^v\d[\w.-]*$/,                             // a version
    /^[A-Z][a-z]+(?:[A-Z][a-z0-9]*)*$/,         // one PascalCase identifier (a component or glyph name)
    /^[a-z]+(?:[A-Z][a-z0-9]*)+$/,              // one camelCase identifier
    /^--[a-z0-9-]+ · [\w.%-]+$/,                // a token and its value
  ];
  const scripted = (t) => /\$\{/.test(t) || /^[\s…]*$/.test(t);
  let markers = 0;
  let generated = 0;
  for (const file of styleFiles.filter((f) => f.endsWith('.html'))) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/<([a-z][a-z0-9]*)\b[^>]*\sclass=["']([^"']*)["'][^>]*>([^<]*)<\/\1>/gi)) {
      const classes = m[2].split(/\s+/);
      const kind = classes.includes('unit') ? 'unit' : classes.includes('literal') ? 'literal' : null;
      if (!kind) continue;
      markers++;
      const t = m[3].replace(/\s+/g, ' ').trim();
      if (scripted(t)) { generated++; continue; }
      const ok = kind === 'unit' ? UNIT_TEXT.test(t) : LITERAL_TEXT.some((re) => re.test(t));
      if (ok) continue;
      const line = text.slice(0, m.index).split('\n').length;
      fail(`MONO CASE — ${rel(file)}:${line} marks "${t.slice(0, 40)}" as class="${kind}", but it is not ${kind === 'unit' ? 'a unit of measurement' : 'code or an identifier'}, so it keeps a case 4x would otherwise uppercase. Mark only ${kind === 'unit' ? 'the unit itself' : 'the code'} (GRAMMAR §2.1, DECISIONS 032).`);
      driftRows.push(`| \`${rel(file)}:${line}\` | ${kind} marker | \`${t.slice(0, 40)}\` | \`${kind === 'unit' ? 'a unit' : 'code'}\` |`);
    }
  }
  if (markers === 0) fail('MONO CASE — check 4y found no class="literal" or class="unit" markers, so it checked nothing. The system carries dozens, so the scan has stopped matching (DECISIONS 006).');
  out.push(`Case exceptions (check 4y): ${markers} literal/unit marker(s) read; ${generated} written by the page's own script and not readable here.\n`);
}


// 4z. Radius and blur come from their scales. GRAMMAR §2.8: radius says what a thing is,
// so a radius chosen by eye breaks the grammar even when it looks fine. §2.2: the blur ladder
// may not be extended with a new value. Nothing read either, and 34 radii and 9 blurs were
// typed by hand, most of them equal to a step. DECISIONS 035.
//
// Every border-radius (and corner longhand) must be a --radius-* role, 0, a circle (50%),
// or inherited. Every backdrop-filter must be none or blur(var(--blur-*)). Paper (@media
// print) has its own rules (§2.11), and an @supports test is a query, not a declaration.
// Letters: this is the last single letter. The next check needs a new scheme, not 4k.
{
  const RADIUS_OK = /^(0|0px|50%|inherit|initial|unset)$|^(var\(\s*--radius-[a-z0-9-]+\s*\)\s*)+$|\$\{/;
  const BLUR_OK = /^(none|blur\(\s*var\(\s*--blur-[a-z0-9-]+\s*\)\s*\))$/;
  const keep = (s) => s.replace(/[^\n]/g, '');
  const withoutPrint = (text) => {
    // Blank every @media print block, braces balanced, lines kept.
    let t = text;
    for (let i = t.search(/@media\s+print\b/); i !== -1; i = t.slice(i + 1).search(/@media\s+print\b/) === -1 ? -1 : i + 1 + t.slice(i + 1).search(/@media\s+print\b/)) {
      let depth = 0, j = t.indexOf('{', i);
      for (; j < t.length; j++) { if (t[j] === '{') depth++; else if (t[j] === '}' && --depth === 0) break; }
      t = t.slice(0, i) + keep(t.slice(i, j + 1)) + t.slice(j + 1);
    }
    return t;
  };
  let radii = 0;
  let blurs = 0;
  for (const file of styleFiles) {
    const text = withoutPrint(fs.readFileSync(file, 'utf8')
      .replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, keep)
      .replace(/\/\*[\s\S]*?\*\//g, keep)
      .replace(/@supports[^{]*/g, keep));
    const lineOf = (i) => text.slice(0, i).split('\n').length;
    for (const m of text.matchAll(/(border(?:-(?:top|bottom)-(?:left|right))?-radius)\s*:\s*([^;"'}\n]+)/g)) {
      radii++;
      const v = m[2].replace(/!important/i, '').trim();
      if (RADIUS_OK.test(v)) continue;
      fail(`SCALE — ${rel(file)}:${lineOf(m.index)} sets ${m[1]} ${v}. Radius says what a thing is (GRAMMAR §2.8): use the --radius-* role for what this element is; a fully rounded end is --radius-pill, a circle is 50% (DECISIONS 035).`);
      driftRows.push(`| \`${rel(file)}:${lineOf(m.index)}\` | radius | \`${v}\` | \`a --radius-* role\` |`);
    }
    for (const m of text.matchAll(/(?:-webkit-)?backdrop-filter\s*:\s*([^;"'}\n]+)/g)) {
      blurs++;
      const v = m[1].replace(/!important/i, '').trim();
      if (BLUR_OK.test(v)) continue;
      fail(`SCALE — ${rel(file)}:${lineOf(m.index)} sets backdrop-filter ${v}. The blur ladder may not be extended (GRAMMAR §2.2): use blur(var(--blur-*)) for this rung (DECISIONS 035).`);
      driftRows.push(`| \`${rel(file)}:${lineOf(m.index)}\` | blur | \`${v}\` | \`blur(var(--blur-*))\` |`);
    }
  }
  if (radii === 0 || blurs === 0) fail(`SCALE — check 4z read ${radii} radius and ${blurs} blur declaration(s). The system sets dozens of each, so the scan has stopped matching (DECISIONS 006).`);
  // The ladder's order, from the furthest back and most diffuse down (GRAMMAR §2.2). The
  // rungs may be skipped, never reordered (DECISIONS 037).
  const LADDER = ['stage', 'drawer', 'nav', 'raised', 'field'];
  const rung = LADDER.map((k) => {
    const p = `semantic.blur.${k}`;
    const v = flat[p] ? String(resolve(flat[p].$value)) : '';
    return { k, px: /^([\d.]+)px$/.test(v) ? parseFloat(v) : NaN, v };
  });
  for (const r of rung) if (!Number.isFinite(r.px)) fail(`SCALE — semantic.blur.${r.k} is ${JSON.stringify(r.v)}, not a px value, so the blur ladder's order cannot be checked (DECISIONS 037).`);
  for (let i = 1; i < rung.length; i++) {
    if (Number.isFinite(rung[i].px) && Number.isFinite(rung[i - 1].px) && !(rung[i].px < rung[i - 1].px)) {
      fail(`SCALE — the blur ladder is out of order: ${rung[i].k} (${rung[i].px}px) is not below ${rung[i - 1].k} (${rung[i - 1].px}px). The order is ${LADDER.join(' > ')} (GRAMMAR §2.2, DECISIONS 037).`);
    }
  }
  /*
   * Breakpoints (DECISIONS 054). An @media query cannot read a custom property, so the
   * scale's five widths were reference values that nothing compared: thirteen queries used
   * six widths that were not on it. Every width in a media query, and in a matchMedia string,
   * has to be a semantic.breakpoint value. min-width, max-width and the range form are all
   * read; em and rem are taken at 16px.
   *
   * BREAKPOINT_EXCEPTIONS is the written list of queries that are allowed off the scale, one
   * line each with a reason. It is empty. An entry that no longer matches a query fails, so
   * the list cannot go stale.
   */
  const BREAKPOINT_EXCEPTIONS = [
    // { file: 'examples/deck/Deck.dc.html', width: 1920, reason: 'why this one stays off the scale' },
  ];
  const stepPx = Object.keys(flat).filter((p) => p.startsWith('semantic.breakpoint.'))
    .map((p) => ({ k: p.split('.').pop(), px: parseFloat(String(resolve(flat[p].$value))) }))
    .filter((s) => Number.isFinite(s.px));
  const onScale = new Set(stepPx.map((s) => s.px));
  const unit = (n, u) => parseFloat(n) * (u === 'px' ? 1 : 16);
  const widthsIn = (query) => {
    const found = [];
    for (const m of query.matchAll(/(?:min|max)-width\s*:\s*([\d.]+)(px|rem|em)/g)) found.push(unit(m[1], m[2]));
    for (const m of query.matchAll(/\bwidth\s*(?:<=|>=|<|>)\s*([\d.]+)(px|rem|em)/g)) found.push(unit(m[1], m[2]));
    for (const m of query.matchAll(/([\d.]+)(px|rem|em)\s*(?:<=|>=|<|>)\s*width\b/g)) found.push(unit(m[1], m[2]));
    return found;
  };
  let queries = 0;
  const excepted = new Set();
  for (const file of styleFiles) {
    const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, keep);
    const lineOf = (i) => text.slice(0, i).split('\n').length;
    const seen = [];
    for (const m of text.matchAll(/@media\b([^{]*)\{/g)) seen.push({ at: m.index, query: m[1] });
    for (const m of text.matchAll(/matchMedia\(\s*(['"`])([^'"`]*)\1/g)) seen.push({ at: m.index, query: m[2] });
    for (const q of seen) {
      for (const px of widthsIn(q.query)) {
        queries++;
        if (onScale.has(px)) continue;
        const ex = BREAKPOINT_EXCEPTIONS.findIndex((e) => e.width === px && rel(file) === e.file);
        if (ex !== -1) { excepted.add(ex); continue; }
        const near = stepPx.slice().sort((a, b) => Math.abs(a.px - px) - Math.abs(b.px - px))[0];
        fail(`SCALE — ${rel(file)}:${lineOf(q.at)} queries a width of ${px}px, which is not a breakpoint. The scale is ${stepPx.map((s) => `${s.k} ${s.px}`).join(', ')} (semantic.breakpoint), and the nearest step is ${near.k} ${near.px}px. Use a step, or write the exception down in BREAKPOINT_EXCEPTIONS with a reason (DECISIONS 054).`);
        driftRows.push(`| \`${rel(file)}:${lineOf(q.at)}\` | breakpoint | \`${px}px\` | \`${stepPx.map((s) => s.px).join(' / ')}\` |`);
      }
    }
  }
  BREAKPOINT_EXCEPTIONS.forEach((e, i) => {
    if (!excepted.has(i)) fail(`SCALE — BREAKPOINT_EXCEPTIONS lists ${e.width}px in ${e.file}, but no query there uses it. Remove the entry (DECISIONS 054).`);
  });
  if (queries === 0 || stepPx.length === 0) fail(`SCALE — check 4z read ${queries} media-query width(s) against ${stepPx.length} breakpoint(s). The system sets dozens of queries, so the scan has stopped matching (DECISIONS 023).`);
  out.push(`Scales (check 4z): ${radii} radius and ${blurs} blur declaration(s) held to the --radius-* and --blur-* roles; ${queries} media-query width(s) held to the ${stepPx.length} breakpoints.\n`);
}


// Page values: the tail of check 4h. Values written as page text do not follow the tokens, and nothing compared them.
// theme.json drifted that way for a release (4r now holds it), and two shipped pages still
// did: the document example's token table showed RC10's dark ground, surface, cavity and
// green after RC12. theme.html also retyped theme.json's fonts by hand and disagreed with it,
// until the card was removed (DECISIONS 057).
// This is deliberately NOT a sweep of every hex in prose: DESIGN.md cites the pre-lift ground
// as history, antipatterns.html is wrong on purpose, and DECISIONS.md is an append-only log.
// It reads only the pages whose job is to display the system's values, and only the
// positions where a value is a claim:
//   - document/spec.html (4h): every <code> colour literal must equal a token's value in either
//     mode; and in a row whose first cell names a --color-* token, its light cell must be
//     that token's light value and its dark cell the dark value (a hit on some OTHER token
//     is still a lie about this one).
// The spec.html part is 4h's, which exempts that page's <code> from its brand-leak scan.
// Letters ran out at 4z (DECISIONS 035), so this is added to the checks it serves, not given a new one.
{
  const modeOf = (p, mode) => {
    const t = flat[p];
    if (!t) return null;
    const ext = t.$extensions && t.$extensions[MODE_EXT];
    const raw = mode === 'dark' && ext && ext.dark !== undefined ? ext.dark : t.$value;
    return String(resolve(raw));
  };
  const nv = (v) => String(v).replace(/\s+/g, '').toLowerCase().replace(/(^|[^0-9])\.([0-9])/g, (m, a, b) => `${a}0.${b}`);
  const COLOUR = /#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\([^)]*\)/gi;
  const shipped = new Map(); // normalised value -> a role that carries it
  for (const p of Object.keys(flat)) {
    if (!/^(primitive|semantic)\.(color|elevation)\./.test(p)) continue;
    for (const mode of ['light', 'dark']) {
      const v = modeOf(p, mode);
      if (v) for (const m of v.matchAll(COLOUR)) if (!shipped.has(nv(m[0]))) shipped.set(nv(m[0]), p);
    }
  }

  let compared = 0;
  const specPath = DOC_PAGES[0];
  const spec = fs.readFileSync(specPath, 'utf8');
  const specLine = (idx) => spec.slice(0, idx).split('\n').length;
  for (const m of spec.matchAll(/<code>([^<]*)<\/code>/g)) {
    for (const c of m[1].matchAll(COLOUR)) {
      compared++;
      if (!shipped.has(nv(c[0]))) {
        fail(`STALE VALUE — ${rel(specPath)}:${specLine(m.index)} shows \`${c[0]}\`, which no token carries in either mode. This page displays the system's values, so it must follow the tokens (check 4h).`);
        driftRows.push(`| \`${rel(specPath)}:${specLine(m.index)}\` | stale value | \`${c[0]}\` | \`(no token carries it)\` |`);
      }
    }
  }
  for (const row of spec.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const cells = [...row[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map((x) => x[1]);
    const name = cells[0] && /<code>(--color-[a-z0-9-]+)<\/code>/.exec(cells[0]);
    if (!name || cells.length < 3) continue;
    const role = `semantic.color.${name[1].slice('--color-'.length)}`;
    for (const [i, mode] of [[1, 'light'], [2, 'dark']]) {
      const want = modeOf(role, mode);
      const got = /<code>([^<]*)<\/code>/.exec(cells[i]);
      if (want === null) {
        fail(`STALE VALUE — ${rel(specPath)}:${specLine(row.index)} names \`${name[1]}\`, which is not a token (check 4h).`);
        driftRows.push(`| \`${rel(specPath)}:${specLine(row.index)}\` | stale value | \`${name[1]}\` | \`(no such token)\` |`);
        break;
      }
      if (!got) continue;
      compared++;
      if (nv(got[1]) !== nv(want)) {
        fail(`STALE VALUE — ${rel(specPath)}:${specLine(row.index)} shows \`${got[1]}\` as ${name[1]} in ${mode}, but the token is \`${want}\` (check 4h).`);
        driftRows.push(`| \`${rel(specPath)}:${specLine(row.index)}\` | stale value | \`${got[1]}\` | \`${want}\` |`);
      }
    }
  }
  if (compared === 0) fail('STALE VALUE — check 4h compared 0 values on document/spec.html, so it read nothing. The token table is made of <code> cells; the pattern has stopped matching (DECISIONS 006).');

  out.push(`Page values (check 4h): ${compared} value(s) on document/spec.html held to the tokens.
`);
}


if (driftRows.length === 0) {
  out.push('`tokens.json` -> `styles.css` -> `_ds_manifest.json` -> `@dsCard` -> workbench sidebar: no drift.\n');
} else {
  out.push('| File | Field | Card / source | Manifest / sidebar |');
  out.push('| :--- | :--- | :--- | :--- |');
  out.push(...driftRows);
  out.push('');
}
out.push(...themeReport);

/* ============================================ 5. NAMING =================== */

const RETIRED = [
  ['Universal Frosted', 'pre-Vellum working title'],
  ['UniversalFrosted', 'pre-Vellum namespace'],
  ['FROSTED HARDWARE', 'pre-Vellum wordmark'],
  ['frosted-hardware', 'pre-Vellum slug'],
  ['STUDIO.MATRIX', 'placeholder brand'],
  ['Studio.Matrix', 'placeholder brand'],
  ['Claude DS', 'placeholder system name'],
  ['claude-design-system', 'pre-rename folder'],
  ['Ice Studio', 'pre-RC4 mode name — modes are "light" and "dark" from RC8'],
  ['Aurora Obsidian', 'pre-RC4 mode name — modes are "light" and "dark" from RC8'],
  ['Obsidian', 'RC7 mode name — use "dark"'],
  ['--color-ice', 'RC7 primitive — use --color-ground-light'],
  ['--color-obsidian', 'RC7 primitive — use --color-ground-dark'],
  ["'design.vellum.mode'].obsidian", 'RC7 mode key — use .dark'],
  ['primitive.color.obsidian', 'RC7 primitive path — use primitive.color.ground-dark'],
  ['primitive.color.ice', 'RC7 primitive path — use primitive.color.ground-light'],
  ['VellumTokens.ICE', 'RC7 generated export — use LIGHT'],
  ['VellumTokens.OBSIDIAN', 'RC7 generated export — use DARK'],
  ['Swiss Frost', 'previous brand — renamed to Vellum at 1.0.0-RC3'],
  ['--print-ink-strong', 'retired in DECISIONS 045 — --print-ink is pure black now; use it'],
  ['--print-rule-strong', 'retired in DECISIONS 045 — --print-rule is pure black now; use it'],
  ['--radius-card', 'retired in DECISIONS 048 — same 20px as the stage, and cards never used it; use --radius-stage'],
  ['--duration-normal', 'retired in DECISIONS 049 — same 350ms as --duration-smooth; use it'],
  ['SWISS FROST', 'previous brand — renamed to Vellum at 1.0.0-RC3'],
  ['SwissFrost', 'previous brand namespace'],
  ['swiss-frost', 'previous brand slug'],
  ['swissfrost', 'previous brand key'],
  ['--color-glass-', 'RC3 token name — surfaces are --color-surface* from RC4'],
  ['--mesh-orb-', 'RC3 token name — the backlights are --lamp-* from RC4'],
  ['--blur-orb-', 'RC3 token name — became the lamp blurs, which DECISIONS 064 retired'],
  ['lamp lamp-', 'retired in DECISIONS 064 — the light table paints the lamps itself; write an empty <div class="light-table"></div>'],
  ['--lamp-a:', 'retired in DECISIONS 064 — a lamp is repointed with --lamp-a-color and --lamp-a-opacity, per mode'],
  ['--lamp-b:', 'retired in DECISIONS 064 — a lamp is repointed with --lamp-b-color and --lamp-b-opacity, per mode'],
  ['--lamp-c:', 'retired in DECISIONS 064 — a lamp is repointed with --lamp-c-color and --lamp-c-opacity, per mode'],
  ['--blur-lamp-', 'retired in DECISIONS 064 (proposed, not yet ruled) — no filter draws the lamps; the blur is baked into the generated stops'],
  ['--lamp-soft', 'retired in DECISIONS 064 (proposed, not yet ruled) — softness is baked into the generated stops, per mode'],
  ['glass-card', 'RC3 class name — now .card'],
  ['glass-console', 'RC3 class name — now .tray'],
  ['glass-nav', 'RC3 class name — now .nav'],
  ['--radius-console', 'RC3 token name - the inner tray radius is --radius-tray from RC6'],
  ['mesh-container', 'RC3 class name — now .light-table'],
  ['TOGGLE OBSIDIAN', 'RC7 toggle label — use "TOGGLE DARK MODE"'],
  ['STUDIO_ARCHIVE', 'placeholder brand in a sample value'],
  ['@template', 'pre-RC11 marker — the marker is @dsExample (DECISIONS 014)'],
  ['templates/', 'pre-RC11 folder — the folder is examples/ (DECISIONS 014)'],
  ['"templates"', 'pre-RC11 manifest key — the key is "examples" (DECISIONS 014)'],
  ['Landing Template', 'pre-RC11 name — it is an example, not a template (DECISIONS 014)'],
  ['landing template', 'pre-RC11 name — it is an example, not a template (DECISIONS 014)'],
  ['example template', 'pre-RC11 name — an example is not a template (DECISIONS 014)'],
];

out.push('## 5. Naming\n');

/*
 * The change log below records what was renamed and where it was found, at the
 * line numbers it occupied in v1.0.0-RC2. The scan that follows re-checks every
 * retired string against the current tree, so the log is self-verifying: if a
 * retired name came back, the scan fails and this section stops agreeing with
 * itself.
 */
const RENAME_LOG = [
  ['systems/claude-design-system/', '(directory)', 'systems/vellum/', 'Working title as a path'],
  ['_ds_manifest.json', '2', '"namespace": "UniversalFrostedHardware" → "Vellum"', ''],
  ['_builtin.json', '2', '"slug": "frosted-hardware" → "vellum"', ''],
  ['theme.json', '5', '"scheme": "frosted-hardware" → "vellum"', ''],
  ['foundations/antipatterns.html', '182', 'UNIVERSAL / FROSTED HARDWARE → VELLUM / DESIGN LANGUAGE', 'DO specimen'],
  ['foundations/antipatterns.html', '198', 'UNIVERSAL / FROSTED HARDWARE → VELLUM / DESIGN LANGUAGE', "DON'T specimen"],
  ['examples/deck/Deck.dc.html', '190', 'STUDIO.MATRIX → VELLUM', 'Slide stage wordmark'],
  ['examples/deck/example-deck.html', '139', '[ SWISS TYPOGRAPHY & FROSTED HARDWARE ] → [ SWISS TYPOGRAPHY & FROSTED GLASS ]', 'Cover kicker'],
  ['examples/landing/index.html', '7', '<title>Universal Frosted Design System — Landing Starter</title> → Vellum — Landing Starter', 'Page title'],
  ['styles.css', '5', 'Default Light Mode (light mode) → generated light mode token block', 'Mode name'],
  ['readme.md', '62', 'light mode → light mode', 'Mode name'],
  ['examples/deck/example-deck.html', '238', 'Light & Dark Engine → light mode & dark mode Engine', 'Mode name'],
  ['examples/document/spec.html', '252', 'Light Value (light mode) → Light Value (light mode)', 'Mode name'],
  ['examples/landing/index.html', '435', 'light mode (Light) → light mode (Light)', 'Mode name'],
  ['examples/landing/index.html', '571', 'light mode / dark mode → light / dark', 'Mode name'],
  ['../spec/DESIGN.md', '104, 295', 'light mode / dark mode → light / dark', 'Rewritten'],
  ['../spec/PROMPT_TEMPLATE.md', '42', 'light mode / dark mode → light / dark', 'Rewritten'],
];

out.push('### Change log — retired names found and replaced\n');
out.push('Line numbers are the positions these occupied in v1.0.0-RC2.\n');
out.push('| Location | Line | Change | Context |');
out.push('| :--- | ---: | :--- | :--- |');
for (const [file, line, change, ctx] of RENAME_LOG) out.push(`| \`${file}\` | ${line} | ${change} | ${ctx} |`);
out.push(`\n${RENAME_LOG.length} instances across ${new Set(RENAME_LOG.map((r) => r[0])).size} files.\n`);

out.push('### Scan — do any survive?\n');
const nameHits = [];
for (const file of sourceFiles) {
  if (path.basename(file) === 'VERIFICATION.md' || path.basename(file) === 'validate_system.js') continue;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    // Also test the line with tags removed. A retired name split by markup --
    // STUDIO<br />.MATRIX -- is still the retired name on screen, and matching
    // only the raw line let exactly that ship in the landing hero for eight
    // releases while this check reported clean.
    const stripped = line.replace(/<[^>]*>/g, '');
    for (const [needle, why] of RETIRED) {
      if (line.includes(needle) || stripped.includes(needle)) {
        fail(`Retired name "${needle}" at ${rel(file)}:${i + 1}`);
        nameHits.push(`| \`${rel(file)}:${i + 1}\` | \`${needle}\` | ${why} |`);
      }
    }
  });
}
if (nameHits.length === 0) {
  out.push(`No retired name appears anywhere in the system. Scanned ${sourceFiles.length} files for ${RETIRED.length} patterns.\n`);
} else {
  out.push('| Location | Retired name | Reason |');
  out.push('| :--- | :--- | :--- |');
  out.push(...nameHits);
  out.push('');
}

/*
 * 5b. The word "template" itself (DECISIONS 014).
 *
 * The RETIRED table above catches the old structural spellings, and it can only
 * ever catch spellings someone thought of. The examples were called templates
 * from the first release, and the name told a generating agent to copy them. The
 * name is what mattered, so this pass looks for the word rather than for the
 * phrases it used to appear in.
 *
 * It is a plain substring test after an explicit allowlist is removed, not a
 * regex, so there is no escape to get wrong. Every allowed phrase is a
 * different thing that happens to share the word:
 *   grid-template      the CSS property
 *   PROMPT_TEMPLATE    the prompt-scaffold file, a genuinely different thing
 *   not a template     the system's thesis (GRAMMAR §1) -- the *rejected* sense
 *   built a template   the same thesis, stated as the failure mode
 *   your template or   the reader's own framework, not ours
 *   component templates / fixed templates / EXPLORE TEMPLATES
 *                      sample copy inside the demo pages, about a fictional product
 * Vendored canvas runtimes use <template> elements and template literals legitimately.
 */
const TEMPLATE_ALLOWED = [
  'grid-template', 'PROMPT_TEMPLATE', 'PROMPT TEMPLATE', 'Prompt Templates',
  'not a template', 'Not a template', 'built a template',
  'your template or component framework',
  'component templates', 'fixed templates', 'EXPLORE TEMPLATES',
  // field.js: the shader's list of reserved GLSL words (the engine cannot name an option after one).
  'typedef template this',
];
// The generated or vendored runtimes the examples load: the design-canvas runtime and
// the component-bundle loaders. Exempt from the vocabulary checks and from colour;
// the weight ladder (4s) still reads them. One list, tested on the repo-relative
// path, so every check skips the same files on every platform. DECISIONS 023.
const VENDOR_RUNTIME = /^examples\/(deck|landing)\/(support|ds-base)\.js$/;
const templateHits = [];
for (const file of sourceFiles) {
  const name = path.basename(file);
  if (name === 'VERIFICATION.md' || name === 'validate_system.js') continue;
  if (VENDOR_RUNTIME.test(rel(file))) continue;
  fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    let rest = line;
    for (const ok of TEMPLATE_ALLOWED) rest = rest.split(ok).join('');
    if (rest.toLowerCase().includes('template')) {
      fail(`The word "template" at ${rel(file)}:${i + 1} — these are examples (DECISIONS 014)`);
      templateHits.push(`| \`${rel(file)}:${i + 1}\` | ${line.trim().slice(0, 90).replace(/\|/g, '/')} |`);
    }
  });
}
out.push('### Scan — the word "template"\n');
if (templateHits.length === 0) {
  out.push(`The word does not appear in the system outside ${TEMPLATE_ALLOWED.length} allowed phrases and the vendored runtimes.\n`);
} else {
  out.push('| Location | Line |');
  out.push('| :--- | :--- |');
  out.push(...templateHits);
  out.push('');
}


/*
 * Retired VOCABULARY, as opposed to retired names.
 *
 * RETIRED above matches exact token and class spellings. Nothing was scanning
 * ordinary prose, which is how a foundation card stayed titled "Glassmorphism"
 * through both the Vellum rename and the role-token rename, along with twelve
 * token descriptions and every "Ambient Background Mesh Orbs" comment.
 *
 * The words are only wrong where they describe THIS system. Files that record
 * history, and the one contract with host tooling, are exempt by path; the few
 * remaining legitimate uses are listed verbatim.
 */
const VOCAB = [
  [/\bglass(morphism|y)?\b/i, 'a surface is a sheet'],
  [/\bmesh\b/i, 'the backdrop is the light table'],
  [/\borbs?\b/i, 'the lights are lamps'],
  [/\bspecular\b/i, 'vellum diffuses; it has an edge, not a specular highlight'],
];
// Records of what the system used to be, and one host-tooling contract.
// theme.json was exempt while it still said glassmorphism and specular-glass.
// It was cleaned at RC6, so it is scanned like everything else now.
const VOCAB_EXEMPT_FILES = new Set(['DECISIONS.md', 'validate_system.js', 'VERIFICATION.md']);
// Legitimate uses, quoted in full so a near-miss still fails.
const VOCAB_ALLOW = [
  'not on glass. Vellum scatters light',
  'not because the paper imitates glass',
];

const vocabHits = [];
for (const file of sourceFiles) {
  if (VOCAB_EXEMPT_FILES.has(path.basename(file))) continue;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (VOCAB_ALLOW.some((ok) => line.includes(ok))) return;
    for (const [re, why] of VOCAB) {
      const m = line.match(re);
      if (m) {
        fail(`Retired vocabulary "${m[0]}" at ${rel(file)}:${i + 1} — ${why}`);
        vocabHits.push(`| \`${rel(file)}:${i + 1}\` | \`${m[0]}\` | ${why} |`);
        break;
      }
    }
  });
}
if (vocabHits.length === 0) {
  out.push(`No retired vocabulary appears in prose either. ${VOCAB.length} patterns, ${VOCAB_EXEMPT_FILES.size} files exempt as historical record or host contract.\n`);
} else {
  out.push('| Location | Retired word | Why |');
  out.push('| :--- | :--- | :--- |');
  out.push(...vocabHits);
  out.push('');
}


/* ============================================ 6. GRAMMAR ================== */

/*
 * Invariants from GRAMMAR.md that can be checked mechanically. These are rules
 * about the artifacts themselves rather than about the tokens, and the system's
 * own doc cards are just as capable of breaking them as anything built from it —
 * twelve of them shipped sheets with no light table behind them before this check existed.
 */
out.push('## 6. Grammar invariants\n');

const grammarRows = [];

// §2.3 — a sheet needs the light table. It is what the sheet diffuses; without it every
// surface flattens to a grey rectangle.
const usesSheet = (t) => /class="[^"]*(?<![-\w])(card|tray)(?![-\w])|--color-surface(?![-\w])/.test(t);
const lampsMissing = [];
let sheetPages = 0;
let framePages = 0;
for (const file of styleFiles.filter((p) => p.endsWith('.html'))) {
  const text = fs.readFileSync(file, 'utf8');
  // Examples hosted inside a canvas runtime supply their own backdrop.
  if (/\.dc\.html$/.test(file)) continue;
  // The website frame is a viewer: it lights no lamps, so the page shown inside is the only colour (GRAMMAR §5, DECISIONS 103).
  // So it is held to the opposite rule: no element with the class light-table, and no lamp variable in a declaration. Comments and text may
  // name either. Not seen: a light table that a script adds.
  if (rel(file) === 'index.html') {
    framePages++;
    const html = text.replace(/<!--[\s\S]*?-->/g, '');
    const tags = html.replace(/(<(script|style)\b[^>]*>)[\s\S]*?<\/\2>/gi, '$1').match(/<[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi) || [];
    const attribute = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')); return m ? m[1] ?? m[2] ?? m[3] : ''; };
    const css = [...[...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]), ...tags.map((tag) => attribute(tag, 'style'))]
      .map((c) => c.replace(/\/\*[\s\S]*?\*\/|"[^"\n]*"|'[^'\n]*'/g, ' '));
    const lit = [];
    if (tags.some((tag) => attribute(tag, 'class').split(/\s+/).includes('light-table'))) lit.push('an element with the class light-table');
    if (css.some((c) => /[\w-]\s*:[^;{}]*\bvar\(\s*--lamp-/i.test(c))) lit.push('a lamp variable in a declaration');
    for (const what of lit) fail(`GRAMMAR §5 — index.html is the website frame and lights no lamps of its own, but it has ${what} (DECISIONS 103)`);
    continue;
  }
  if (usesSheet(text)) sheetPages++;
  if (usesSheet(text) && !text.includes('light-table')) lampsMissing.push(rel(file));
}
if (sheetPages === 0) fail('GRAMMAR §2.3 — found 0 pages using a sheet, so the light-table check inspected nothing. Nearly every card uses one, so the pattern has stopped matching (DECISIONS 006).');
if (framePages !== 1) fail(`GRAMMAR §5 — found ${framePages} website frames (index.html), expected 1, so the check that it lights no lamps inspected nothing (DECISIONS 006, 103).`);
for (const f of lampsMissing) fail(`GRAMMAR §2.3 — ${f} uses a translucent sheet but has no light table behind it`);
grammarRows.push(
  `| §2.3 | Sheet pages carry a light table | ${lampsMissing.length === 0 ? 'pass' : '**' + lampsMissing.length + ' pages flat**'} | ${lampsMissing.map((f) => '`' + f + '`').join(', ') || '—'} |`
);

/*
 * §2.3 corollary — the light table must sit BEHIND content, not over it.
 *
 * .light-table is position:fixed with z-index:0, which makes it a stacking
 * context painted at step 8 of the CSS painting order. Static content paints at
 * steps 3 and 5, i.e. underneath. A page that adds the light table without lifting its
 * content wrapper gets lamps washing over its own text — which is subtle enough
 * to survive review and shipped in RC2 on five cards.
 */
const lampsOverContent = [];
let lightTablePages = 0;
for (const file of styleFiles.filter((p) => p.endsWith('.html'))) {
  if (/\.dc\.html$/.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  if (!text.includes('light-table')) continue;
  lightTablePages++;
  // The wrapper is whichever rule the page uses for its main content column.
  const lifted = /\{[^{}]*position:\s*relative[^{}]*z-index:\s*[1-9]|\{[^{}]*z-index:\s*[1-9][^{}]*position:\s*relative/s.test(text);
  if (!lifted) lampsOverContent.push(rel(file));
}
if (lightTablePages === 0) fail('GRAMMAR §2.3 — found 0 pages with a light table, so the content-above-lamps check inspected nothing (DECISIONS 006).');
for (const f of lampsOverContent) fail(`GRAMMAR §2.3 — ${f} has a light table but no positioned, z-indexed content wrapper: the lamps paint over the content`);
grammarRows.push(
  `| §2.3 | Content sits above the light table, not under it | ${lampsOverContent.length === 0 ? 'pass' : '**' + lampsOverContent.length + ' washed**'} | ${lampsOverContent.map((f) => '`' + f + '`').join(', ') || '—'} |`
);

/*
 * §3.6 — persistent top chrome carries the nav density.
 *
 * Detected structurally rather than by selector name: any rule that pins itself
 * to the top of the viewport (position fixed/sticky at top:0) and paints a
 * background IS a nav sheet, whatever it is called. The store calls it
 * .site-header, the portfolio calls it .rail, the dashboard calls it .app-topbar,
 * and all three have the same unbounded backdrop — a page may scroll a black
 * photograph beneath any of them.
 *
 * That backdrop is why the density is a contrast floor and not a taste call. At
 * --color-surface (0.65 white) nav links measure 3.41:1 over --color-surface-sunken
 * and 3.11:1 over pure black; at --color-surface-nav (0.85) they measure 5.13:1 and
 * 4.96:1 in situ. A literal fill or a borrowed card token both land under AA — the
 * landing example shipped its own literal for two releases, which was the only
 * reason its nav passed while every page using the shared token did not.
 */
//
// It also reads the pinned element's other rules. A header is often pinned in one
// rule and filled in another (`.site-header.scrolled`), and that state rule is
// where the landing example's literal sat. It reads pinned chrome declared inside
// a style="..." attribute too. DECISIONS 023.
const NAV_FILL_OK = /var\(\s*--color-surface-nav\s*\)|transparent|none|inherit/i;
const navFillHits = [];
let navPinned = 0;
const isPinned = (body) => /position\s*:\s*(fixed|sticky)/i.test(body) &&
  /(^|[;{\s"'])top\s*:\s*0(px|%|rem|em)?\s*(;|$|["'])/i.test(body);
// The last compound selector of a selector: `.a .b.c:hover` -> `.b.c:hover`.
const lastCompound = (sel) => sel.trim().split(/[\s>+~]+/).pop();
// The first opening tag in a page that a compound selector matches, by tag, classes and id.
// States and attributes are dropped: `.site-header` finds `<header class="site-header">`.
const openTagFor = (text, compound) => {
  const c = compound.replace(/::?[\w-]+(\([^)]*\))?|\[[^\]]*\]/g, '');
  const tag = (c.match(/^[a-z][\w-]*/i) || [])[0];
  const classes = [...c.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
  const id = (c.match(/#([\w-]+)/) || [])[1];
  if (!tag && !classes.length && !id) return null;
  for (const m of text.matchAll(/<([a-z][\w-]*)\b[^>]*>/gi)) {
    if (tag && m[1].toLowerCase() !== tag.toLowerCase()) continue;
    const cls = ((m[0].match(/\sclass="([^"]*)"/) || [])[1] || '').split(/\s+/);
    if (!classes.every((k) => cls.includes(k))) continue;
    if (id && (m[0].match(/\sid="([^"]*)"/) || [])[1] !== id) continue;
    return m[0];
  }
  return null;
};
const headerHits = [];
let headersPinned = 0;
for (const file of styleFiles) {
  let text = fs.readFileSync(file, 'utf8');
  // The generated token block legitimately contains the literal it defines.
  // Blanked to their newlines, so a line number reported below still holds.
  // The lamp block too: .light-table is pinned at top 0, but it is the lamps, not
  // chrome, and its fill is the generated lamp layers (DECISIONS 064).
  const keepLines = (s) => s.replace(/[^\n]/g, '');
  text = text.replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, keepLines);
  text = text.replace(/GENERATED:LAMPS:START[\s\S]*?GENERATED:LAMPS:END/g, keepLines);
  // Comments would otherwise land in the reported selector, and a commented-out
  // background would read as a live one.
  text = text.replace(/\/\*[\s\S]*?\*\//g, keepLines);
  // A blur fallback (`@supports not (backdrop-filter…)`) is another medium: there the nav is
  // opaque on purpose (GRAMMAR §5.5, DECISIONS 039), so its fill is not the nav density's.
  for (let i = text.search(/@supports\s+not\s*\(/); i !== -1; i = text.search(/@supports\s+not\s*\(/)) {
    let d = 0, j = text.indexOf('{', i);
    for (; j < text.length; j++) { if (text[j] === '{') d++; else if (text[j] === '}' && --d === 0) break; }
    text = text.slice(0, i) + keepLines(text.slice(i, j + 1)) + text.slice(j + 1);
  }
  const rules = [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    // The first rule in a page's <style> would otherwise carry the page head with it.
    .map((m) => ({ selector: m[1].split(/[;}]/).pop().replace(/^[\s\S]*<style[^>]*>/i, '').trim().replace(/\s+/g, ' '), body: m[2] }));
  const pinned = new Set();
  for (const r of rules) {
    if (!isPinned(r.body)) continue;
    navPinned++;
    for (const part of r.selector.split(',')) pinned.add(lastCompound(part));
  }
  // A rule styles pinned chrome if one of its selectors ends in the pinned compound,
  // or in that compound plus a state: `.site-header`, `.site-header.scrolled`,
  // `[data-theme="dark"] .site-header:hover`.
  const onPinned = (sel) => sel.split(',').some((part) => {
    const c = lastCompound(part);
    return [...pinned].some((p) => c === p || (c.startsWith(p) && /^[.:[]/.test(c.slice(p.length))));
  });
  for (const r of rules) {
    if (!isPinned(r.body) && !onPinned(r.selector)) continue;
    const bg = r.body.match(/background(?:-color)?\s*:\s*([^;]+)/i);
    if (!bg) continue;
    const value = bg[1].trim();
    if (NAV_FILL_OK.test(value)) continue;
    navFillHits.push({ file: rel(file), selector: r.selector, value });
  }
  // The coupling (DECISIONS 041): pinned top chrome says which variant it is, with
  // data-header="retracting" or "persistent" on the element, and only a retracting header may
  // be absent at rest. Absent at rest means no fill, or a transparent one, in any mode. A
  // retracting header must also have a rule that takes it off the board. The light table is
  // pinned too, but it is the ground, not chrome.
  for (const p of pinned) {
    if (p === '.light-table' || !/\.html$/.test(file)) continue;
    headersPinned++;
    const tag = openTagFor(text, p);
    if (!tag) { headerHits.push(`${rel(file)}: \`${p}\` is pinned, but no element in the page carries it, so its variant could not be read`); continue; }
    const kind = (tag.match(/\sdata-header="([^"]*)"/) || [])[1];
    if (kind !== 'retracting' && kind !== 'persistent') {
      headerHits.push(`${rel(file)}: \`${p}\` is pinned top chrome with ${kind === undefined ? 'no data-header' : `data-header="${kind}"`}; declare "retracting" or "persistent"`);
      continue;
    }
    const fills = rules.filter((r) => r.selector.split(',').some((part) => lastCompound(part) === p))
      .map((r) => (r.body.match(/background(?:-color)?\s*:\s*([^;]+)/i) || [])[1]).filter(Boolean).map((v) => v.trim());
    const absent = fills.length === 0 || fills.some((v) => /^(transparent|none)$/i.test(v));
    if (kind === 'persistent' && absent) {
      headerHits.push(`${rel(file)}: \`${p}\` is persistent but ${fills.length ? 'fills with ' + fills.find((v) => /^(transparent|none)$/i.test(v)) : 'has no fill'} at rest; a persistent header is always a sheet`);
    }
    if (kind === 'retracting' && !rules.some((r) => onPinned(r.selector) && /translateY\(\s*-100%\s*\)|(^|[;\s])top\s*:\s*-/i.test(r.body))) {
      headerHits.push(`${rel(file)}: \`${p}\` says it retracts, but no rule on it moves it off the board (translateY(-100%) or a negative top)`);
    }
  }
  for (const a of text.matchAll(/\sstyle=(?:"([^"]*)"|'([^']*)')/g)) {
    const body = a[1] !== undefined ? a[1] : a[2];
    if (!isPinned(body)) continue;
    navPinned++;
    const tag = text.slice(text.lastIndexOf('<', a.index), text.indexOf('>', a.index) + 1);
    const line = text.slice(0, a.index).split('\n').length;
    if (/\.html$/.test(file) && !/class="[^"]*\blight-table\b/.test(tag)) {
      headersPinned++;
      const kind = (tag.match(/\sdata-header="([^"]*)"/) || [])[1];
      const bgAttr = (body.match(/background(?:-color)?\s*:\s*([^;]+)/i) || [])[1];
      if (kind !== 'retracting' && kind !== 'persistent') headerHits.push(`${rel(file)}:${line}: pinned top chrome with ${kind === undefined ? 'no data-header' : `data-header="${kind}"`}; declare "retracting" or "persistent"`);
      else if (kind === 'persistent' && (!bgAttr || /^(transparent|none)$/i.test(bgAttr.trim()))) headerHits.push(`${rel(file)}:${line}: persistent but absent at rest; a persistent header is always a sheet`);
    }
    const bg = body.match(/background(?:-color)?\s*:\s*([^;]+)/i);
    if (!bg || NAV_FILL_OK.test(bg[1].trim())) continue;
    navFillHits.push({ file: rel(file), selector: `style="…" at line ${line}`, value: bg[1].trim() });
  }
}
if (headersPinned === 0) fail('GRAMMAR §3.6 — found 0 pinned headers across every page, so the header-variant check inspected nothing. The landing example pins one (DECISIONS 006, 041).');
for (const h of headerHits) fail(`GRAMMAR §3.6 — ${h} (DECISIONS 041)`);
grammarRows.push(
  `| §3.3 | A site's brand steps regenerate from its --brand-<n> hexes | ${siteRamps ? 'checked on ' + siteRamps + ' site' + (siteRamps === 1 ? '' : 's') : 'no site steps'} | — |`
);

/*
 * §2.9 — the mode toggle stays reachable (DECISIONS 041).
 *
 * Reachability is a rendered fact, and verify.html measures it: a [data-mode-toggle] on the first
 * screen at 1280 and 375. What source can hold is that the attribute is there to measure. So a
 * control that switches the mode must carry data-mode-toggle, found by what it does: an onclick
 * that writes data-theme or calls a *Theme() function, or a theme-toggle id. And a page that
 * writes data-theme on its own document must have at least one.
 */
const unmarkedToggles = [];
let togglesMarked = 0;
const TOGGLE_HINT = /\sonclick="[^"]*(?:data-theme|Theme\s*\()[^"]*"|\sid="[^"]*(?:theme|mode)-?toggle[^"]*"|\sid="[^"]*ThemeBtn"/i;
for (const file of styleFiles) {
  if (!/\.html$/.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, (s) => s.replace(/[^\n]/g, ''));
  let marked = 0;
  for (const m of text.matchAll(/<(button|a|input|div|span)\b[^>]*>/gi)) {
    if (/\sdata-mode-toggle\b/.test(m[0])) { marked++; continue; }
    if (TOGGLE_HINT.test(m[0])) unmarkedToggles.push(`${rel(file)}:${text.slice(0, m.index).split('\n').length} <${m[1]}>`);
  }
  togglesMarked += marked;
  if (!marked && /\bdocument\.documentElement\.(?:setAttribute|removeAttribute|toggleAttribute)\(\s*['"]data-theme|\bdocument\.documentElement\.dataset\.theme\s*=/.test(text)) {
    unmarkedToggles.push(`${rel(file)} switches the mode but marks no toggle`);
  }
}
if (togglesMarked === 0) fail('GRAMMAR §2.9 — found 0 elements carrying data-mode-toggle, so the toggle check inspected nothing (DECISIONS 006, 041).');
for (const t of unmarkedToggles) fail(`GRAMMAR §2.9 — ${t}: a mode toggle carries data-mode-toggle, so verify.html can measure that it is reachable without scrolling (DECISIONS 041)`);
/*
 * §2.11 — paper is light, whatever mode the reader printed from (DECISIONS 042).
 *
 * Printed from dark mode, the dark roles gave white paper dark translucent sheets and pale
 * grey text. Dark is a screen mode, so every [data-theme="dark"] rule sits inside
 * @media screen: the generated token block, styles.css's own, and any page's or site's.
 */
const darkOnPaper = [];
let darkRulesSeen = 0;
for (const file of styleFiles) {
  const keepLines = (s) => s.replace(/[^\n]/g, '');
  const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, keepLines).replace(/<!--[\s\S]*?-->/g, keepLines);
  const screens = [];
  for (const m of text.matchAll(/@media\s+screen\b[^{]*\{/g)) {
    let d = 0, j = m.index + m[0].length - 1;
    for (; j < text.length; j++) { if (text[j] === '{') d++; else if (text[j] === '}' && --d === 0) break; }
    screens.push([m.index, j]);
  }
  for (const m of text.matchAll(/\[data-theme=["']?dark["']?\][^{};]*\{/g)) {
    darkRulesSeen++;
    if (!screens.some(([a, b]) => m.index > a && m.index < b)) {
      darkOnPaper.push(`${rel(file)}:${text.slice(0, m.index).split('\n').length}`);
    }
  }
}
if (darkRulesSeen === 0) fail('GRAMMAR §2.11 — found 0 [data-theme="dark"] rules, so the paper check inspected nothing. The generated token block has one (DECISIONS 006, 042).');
for (const d of darkOnPaper) fail(`GRAMMAR §2.11 — ${d} is a dark-mode rule outside @media screen, so it prints: paper takes the light values whatever mode the reader printed from (DECISIONS 042)`);
grammarRows.push(
  `| §2.11 | Dark is a screen mode; paper prints light | ${darkOnPaper.length === 0 ? 'pass (' + darkRulesSeen + ' dark rules)' : '**' + darkOnPaper.length + ' print dark**'} | ${darkOnPaper.map((d) => '`' + d + '`').join(', ') || '—'} |`
);

/*
 * §2.11 — paper is K only (DECISIONS 045).
 *
 * The screen's text is slate blue (#0F172A), and paper used to carry it across: the spec sheet
 * printed in slate, two blue-greys and some pure black at once. Paper has two inks, 100% K for
 * text and rules and 60% K for secondary text, so every print colour must be a neutral grey,
 * ink and rule must be pure black, and the print block must repoint the screen's text roles
 * to the inks so any rule that names one prints in K.
 */
const paperFaults = [];
const printPaths = Object.keys(flat).filter((p) => /\.print\.[a-z-]+$/.test(p) && flat[p].$type === 'color');
for (const p of printPaths) {
  const v = String(resolve(flat[p].$value)).trim().toUpperCase();
  const m = /^#([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})$/.exec(v);
  if (!m) paperFaults.push(`${cssName(p)} is ${v}, which cannot be read as a grey`);
  else if (!(m[1] === m[2] && m[2] === m[3])) paperFaults.push(`${cssName(p)} is ${v}, which carries a hue; paper is K only`);
}
for (const role of ['ink', 'rule']) {
  const p = printPaths.find((x) => x.endsWith(`.print.${role}`));
  const v = p && String(resolve(flat[p].$value)).trim().toUpperCase();
  if (v !== '#000000') paperFaults.push(`--print-${role} is ${v || 'missing'}; text and rules print 100% K`);
}
let printBlockText = '';
for (const m of css.matchAll(/@media\s+print\b[^{]*\{/g)) {
  let d = 0, j = m.index + m[0].length - 1;
  for (; j < css.length; j++) { if (css[j] === '{') d++; else if (css[j] === '}' && --d === 0) break; }
  printBlockText += css.slice(m.index, j + 1);
}
for (const [role, ink] of [['primary', 'ink'], ['document', 'ink'], ['secondary', 'ink-secondary'], ['muted', 'ink-secondary']]) {
  if (!new RegExp(`--color-text-${role}\\s*:\\s*var\\(\\s*--print-${ink}\\s*\\)`).test(printBlockText)) {
    paperFaults.push(`styles.css's print block does not repoint --color-text-${role} to --print-${ink}, so text in that role prints in its screen colour`);
  }
}
if (printPaths.length === 0) fail('GRAMMAR §2.11 — found 0 print colour tokens, so the paper-ink check inspected nothing (DECISIONS 006, 045).');
for (const f of paperFaults) fail(`GRAMMAR §2.11 — ${f} (DECISIONS 045)`);
grammarRows.push(
  `| §2.11 | Paper is K only: black text and rules, 60% K secondary | ${paperFaults.length === 0 ? 'pass (' + printPaths.length + ' print colours)' : '**' + paperFaults.length + ' off K**'} | ${paperFaults.map((f) => '`' + f.split(' ')[0] + '`').join(', ') || '—'} |`
);

/*
 * §3.5 — the lamps are the brand's light (DECISIONS 046).
 *
 * Each lamp, in each mode, takes its colour from the brand palette: a brand colour, a step of
 * one, or a neutral grey, or it is off. The system's own lamps name semantic.brand in the
 * token file; a page or site that repoints a lamp's colour (--lamp-a-color, DECISIONS 064)
 * names a var() from its palette. A literal colour in a lamp is a hue nobody declared, which
 * is how a site ends up lit by someone else's palette. And a site lights only its OWN
 * palette: a lamp it leaves on the system's default still names Vellum's brand colour for
 * that mode, so a site that declares brand 1 and repoints only light mode is lit in dark by
 * Vellum's cyan, and fails.
 */
const lampFaults = [];
let lampsHeld = 0;
const LITERAL_COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const systemBrand = Object.keys(flat).filter((p) => /^semantic\.brand\.\d+$/.test(p)).map((p) => p.split('.').pop());
// The system's lamps, from the token file. A colour is one whole reference.
for (const k of LAMP_KEYS) {
  for (const mode of ['light', 'dark']) {
    const decl = systemLamp(k, 'color', mode);
    if (typeof decl !== 'string') continue;
    lampsHeld++;
    const where = `semantic.lamp.${k}-color (${mode})`;
    if (LITERAL_COLOUR.test(decl)) { lampFaults.push(`${where} is a literal colour; name a brand colour, {semantic.brand.<n>}, or a neutral`); continue; }
    const ref = /^\{([a-z0-9.-]+)\}$/i.exec(decl.trim());
    if (!ref) lampFaults.push(`${where} names no colour from the palette`);
    else if (!/^semantic\.brand\.\d+$|^primitive\.color\.neutral\.\d+$/.test(ref[1])) lampFaults.push(`${where} names {${ref[1]}}, which is not a brand colour or a neutral`);
  }
}
// Pages and sites that repoint a lamp's colour, and every lamp a site shows, repointed or not.
const defaultLampColour = (k, mode) => String(systemLamp(k, 'color', mode)).replace(/\{([a-z0-9.-]+)\}/gi, (w, ref) => `var(${cssName(ref)})`);
for (const file of styleFiles) {
  if (/styles\.css$/.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ''));
  const isSite = implFiles.includes(file);
  const allLampDecls = lampDeclsIn(text);
  const decls = allLampDecls.filter((d) => d.prop === 'color');
  if (!isSite && !decls.length) continue;
  const brands = new Set([...text.matchAll(/--brand-(\d+)\s*:/g)].map((m) => m[1]));
  const steps = new Set([...text.matchAll(/--color-brand-(\d+-\d{3})\s*:/g)].map((m) => m[1]));
  if (isSite && !brands.size) continue; // a site with no palette of its own is not a branded site
  const palette = isSite ? brands : new Set([...brands, ...systemBrand]);
  // The opacities count too: a lamp the site turns off (opacity 0) needs no colour of its own, in light as in dark (DECISIONS 079, 080).
  const shown = lampsShown(allLampDecls);
  for (const mode of ['light', 'dark']) for (const k of LAMP_KEYS) {
    const own = shown[mode][k].color.own;
    if (!own && !isSite) continue;
    // A colour in the pair palette_lamps.js prints is the page's palette, fitted: a literal by design, held exactly by check 4ak (DECISIONS 110).
    if (own && shown[mode][k].color.marked) continue;
    // A lamp the site leaves off, on the system's own colour, shows nothing, so Vellum's brand colour cannot show
    // through it (lamps D and E are off by default, DECISIONS 079).
    if (!own && lampOpacity(shown[mode][k].opacity.value) === 0) continue;
    const decl = own ? shown[mode][k].color.value : defaultLampColour(k, mode);
    lampsHeld++;
    const where = `${rel(file)} lamp ${k.toUpperCase()} in ${mode}${own ? '' : ' (left on the system default)'}`;
    if (LITERAL_COLOUR.test(decl)) { lampFaults.push(`${where} is a literal colour; name one from the palette, var(--brand-<n>), a step, or a neutral`); continue; }
    const vars = [...decl.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)];
    if (!vars.length) lampFaults.push(`${where} names no colour from the palette`);
    for (const v of vars) {
      const name = v[1];
      let m;
      if ((m = /^--brand-(\d+)$/.exec(name))) { if (!palette.has(m[1])) lampFaults.push(`${where} names ${name}, which ${isSite ? 'this site does not declare: it would show Vellum\'s own brand colour' : 'the palette does not declare'}`); }
      else if ((m = /^--color-brand-(\d+-\d{3})$/.exec(name))) { if (!steps.has(m[1])) lampFaults.push(`${where} names ${name}, a step this page does not declare`); }
      else if (!/^--color-neutral-\d+$/.test(name)) lampFaults.push(`${where} names ${name}, which is not a brand colour, a step, or a neutral`);
    }
  }
}
if (lampsHeld === 0) fail('GRAMMAR §3.5 — found 0 lamps to hold to the palette, so the check inspected nothing (DECISIONS 006, 046).');
for (const f of lampFaults) fail(`GRAMMAR §3.5 — ${f} (DECISIONS 046)`);
grammarRows.push(
  `| §3.5 | Every lamp takes its colour from the brand palette, per mode | ${lampFaults.length === 0 ? 'pass (' + lampsHeld + ' lamps)' : '**' + lampFaults.length + ' off the palette**'} | ${[...new Set(lampFaults.map((f) => f.split(' ')[0]))].map((f) => '`' + f + '`').join(', ') || '—'} |`
);

grammarRows.push(
  `| §2.9 | Mode toggles are marked for the reach check | ${unmarkedToggles.length === 0 ? 'pass (' + togglesMarked + ' marked)' : '**' + unmarkedToggles.length + ' unmarked**'} | ${unmarkedToggles.map((t) => '`' + t.split(/[: ]/)[0] + '`').join(', ') || '—'} |`
);
grammarRows.push(
  `| §3.6 | A header is absent at rest only if it retracts | ${headerHits.length === 0 ? 'pass (' + headersPinned + ' pinned)' : '**' + headerHits.length + ' undeclared or unpaid**'} | ${headerHits.map((h) => '`' + h.split(':')[0] + '`').join(', ') || '—'} |`
);
if (navPinned === 0) fail('GRAMMAR §3.6 — found 0 pinned rules across every page, so the nav-density check inspected nothing. styles.css alone pins .light-table, so the scan has stopped matching (DECISIONS 006).');
for (const h of navFillHits) {
  fail(`GRAMMAR §3.6 — ${h.file}: \`${h.selector}\` is pinned top chrome but fills with ${h.value}; use var(--color-surface-nav)`);
}
grammarRows.push(
  `| §3.6 | Pinned top chrome uses the nav density | ${navFillHits.length === 0 ? 'pass' : '**' + navFillHits.length + ' underweight**'} | ${navFillHits.map((h) => '`' + h.file + '`').join(', ') || '—'} |`
);


// §2.1 — headlines are monochrome. A hex or accent token as a colour on display
// type is the single most-violated rule in the system.
//
// It used to read only `style="..."` on <h1>/<h2>, and only `#` or an accent/status
// token. GRAMMAR §2.1 says "--color-text-primary or nothing. No tint, no gradient
// fill". So it now reads h1/h2 rules in stylesheets too, either quote style, any
// literal colour, and gradient text. DECISIONS 023.
//
// Widened again in DECISIONS 036: every heading h1-h6, and every rule or style attribute that
// sets the display face, not only h1/h2, and "--color-text-primary or nothing" read as it is
// written. A colour on display type must be one of the display roles: text-primary; the
// cavity's text-on-sunken; the document sheet's own text-document; the statement banner's
// text-ghost, which §2.1 names; or paper ink (--print-ink*, §2.11). Anything else fails, a
// neutral grey included. A span that inherits the display face without setting it is
// invisible here; verify.html reads those rendered.
const tintedHeadlines = [];
let headlinesInspected = 0;
const DISPLAY_COLOUR_OK = /^(var\(\s*--(?:color-text-(?:primary|on-sunken|document|ghost)|print-ink[a-z-]*)\s*\)|inherit|currentcolor|transparent)(\s*!important)?$/i;
const headlineFault = (body) => {
  if (/background-clip\s*:\s*text/i.test(body)) return 'gradient text (background-clip: text)';
  for (const c of body.matchAll(/(?:^|[;{\s"'])((?:-webkit-text-fill-)?color)\s*:\s*([^;"'}]+)/gi)) {
    if (!DISPLAY_COLOUR_OK.test(c[2].trim())) return `${c[1]}: ${c[2].trim()}`;
  }
  return null;
};
const DISPLAY_FACE = /font-family\s*:\s*(?:var\(\s*--font-display\s*\)|['"]?Geist\b)/i;
const isHeadlineSelector = (sel) => sel.split(',').some((part) => /^h[1-6](?![\w-])/i.test(lastCompound(part)));
for (const file of styleFiles) {
  if (/antipatterns\.html$/.test(file)) continue; // depicts the violation on purpose
  // Blanked to their newlines, not removed, so a reported line number is the real one.
  const keepLines = (s) => s.replace(/[^\n]/g, '');
  const text = fs.readFileSync(file, 'utf8')
    .replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, keepLines)
    .replace(/\/\*[\s\S]*?\*\//g, keepLines);
  for (const m of text.matchAll(/<([a-z][a-z0-9]*)\b[^>]*\sstyle=(?:"([^"]*)"|'([^']*)')/gi)) {
    const body = m[2] !== undefined ? m[2] : m[3];
    if (!/^h[1-6]$/i.test(m[1]) && !DISPLAY_FACE.test(body)) continue;
    headlinesInspected++;
    const fault = headlineFault(';' + body);
    if (fault) tintedHeadlines.push(`${rel(file)}:${text.slice(0, m.index).split('\n').length} — ${fault}`);
  }
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1].split(/[;}>]/).pop().trim().replace(/\s+/g, ' ');
    if (!isHeadlineSelector(selector) && !DISPLAY_FACE.test(m[2])) continue;
    headlinesInspected++;
    const fault = headlineFault(';' + m[2]);
    if (fault) tintedHeadlines.push(`${rel(file)} — \`${selector.slice(0, 60)}\` ${fault}`);
  }
}
if (headlinesInspected === 0) fail('GRAMMAR §2.1 — inspected 0 h1/h2 rules or styled headlines, so the headline check matched nothing (DECISIONS 006).');
for (const h of tintedHeadlines) fail(`GRAMMAR §2.1 — tinted headline: ${h}`);
grammarRows.push(
  `| §2.1 | Headlines are monochrome | ${tintedHeadlines.length === 0 ? 'pass' : '**' + tintedHeadlines.length + ' tinted**'} | ${tintedHeadlines.join(', ') || '—'} |`
);

/*
 * §2.7 — a capsule never wraps.
 *
 * A pill is a shape carrying meaning. The dashboard status pill wrapped to four
 * lines inside a 64px header, at which point it is not a capsule at all. If a
 * label does not fit on one line it is not pill content.
 */
const wrappablePills = [];
const pillsNotFound = [];
for (const sel of ['.btn', '.tag-pill']) {
  // The rule itself, at the start of a line. Unanchored, `.btn {` also matched inside
  // `.modal-actions .btn {`, and once the rule was written `.btn{` that was the one it
  // read. A selector not found at all used to pass without checking anything.
  const re = new RegExp('^' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}', 'm');
  const m = re.exec(css);
  if (!m) pillsNotFound.push(sel);
  else if (!/white-space:\s*nowrap/.test(m[1])) wrappablePills.push(sel);
}
for (const p of wrappablePills) fail(`GRAMMAR §2.7 — ${p} can wrap; a capsule that wraps is no longer a capsule`);
for (const p of pillsNotFound) fail(`GRAMMAR §2.7 — no \`${p} {\` rule at the start of a line in styles.css, so whether ${p} can wrap was not checked`);
grammarRows.push(
  `| §2.7 | Capsules never wrap | ${wrappablePills.length + pillsNotFound.length === 0 ? 'pass' : '**' + wrappablePills.length + ' can wrap, ' + pillsNotFound.length + ' not found**'} | ${wrappablePills.concat(pillsNotFound).map((p) => '`' + p + '`').join(', ') || '—'} |`
);

/*
 * §2.1 — a bracket mark opens and closes (DECISIONS 074).
 *
 * A `[+]` or `[-]` in a page's markup sits inside a button that carries aria-expanded, and
 * in an element marked aria-hidden="true": the mark is what a sighted reader sees, and
 * aria-expanded is what a screen reader hears. Read from source, outside scripts and styles,
 * so a mark written by script alone is not seen here. The placeholder note, the bracket's
 * other job, holds words and is not a mark.
 */
const bracketFaults = [];
let bracketMarks = 0;
for (const f of sourceFiles.filter((x) => /\.html$/.test(x) && (!implFiles.includes(x) || exampleFiles.includes(x)))) {
  const text = fs.readFileSync(f, 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/(\s(?:on\w+|style))\s*=\s*"[^"]*"/gi, '$1=""');
  let rest = text;
  for (const m of text.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    const marks = [...m[2].matchAll(/\[[+-]\]/g)].length;
    if (!marks) continue;
    bracketMarks += marks;
    rest = rest.replace(m[0], '');
    if (!/\baria-expanded\s*=\s*"(?:true|false)"/.test(m[1])) bracketFaults.push(`${rel(f)}: a button holding ${m[2].match(/\[[+-]\]/)[0]} has no aria-expanded`);
    const hidden = [...m[2].matchAll(/<(\w+)\b[^>]*aria-hidden\s*=\s*"true"[^>]*>\s*\[[+-]\]\s*<\/\1>/g)].length;
    if (hidden < marks) bracketFaults.push(`${rel(f)}: a ${m[2].match(/\[[+-]\]/)[0]} mark inside a button is not in an aria-hidden element`);
  }
  for (const m of rest.matchAll(/\[[+-]\]/g)) {
    bracketMarks++;
    bracketFaults.push(`${rel(f)}: ${m[0]} outside a button; a bracket mark is the control of something that opens and closes`);
  }
}
for (const b of bracketFaults) fail(`GRAMMAR §2.1 — ${b} (DECISIONS 074)`);
grammarRows.push(
  `| §2.1 | A bracket mark sits on a toggle that says whether it is open | ${bracketFaults.length === 0 ? 'pass (' + bracketMarks + ' marks)' : '**' + bracketFaults.length + '**'} | — |`
);

/*
 * §2.1 — a heading stands on its own: no eyebrow (DECISIONS 075).
 *
 * An eyebrow is a small uppercase mono line directly above a heading. Read from source: a
 * label (a class holding label or kicker, or a mono inline style) whose words are not a
 * number, standing as the heading's immediate previous sibling, alone in its wrapper or with
 * none. A label in a header row beside other items, a number such as `01 · TYPOGRAPHY` or
 * `02 / 05`, and the DO / DON'T badges are not eyebrows and are not read. A heading is an
 * `h1` to `h6`, a card or slide title div, or a display-face div. The check reads entities, a
 * label the stylesheet capitalises, and an untinted `.tag-pill`. It cannot see a label nested
 * two wrappers deep or with an inline child, a title in some other element, or a label whose
 * words start with a digit ("3D PRINTING" reads as a number). It finds the plain case and
 * cannot prove a page has none.
 */
const eyebrowFaults = [];
let eyebrowPages = 0;
for (const f of sourceFiles.filter((x) => /\.html$/.test(x) && (!implFiles.includes(x) || exampleFiles.includes(x)))) {
  eyebrowPages++;
  const blank = (s) => s.replace(/[^\n]/g, ' '); // keeps every line number true
  const text = fs.readFileSync(f, 'utf8')
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, blank);
  // A heading is h1-h6, or a title div: a card-feature or slide title, or a display-face inline style.
  const HEADING = '<(?:h([1-6])\\b|(?:div|p)\\b[^>]*(?:class\\s*=\\s*"[^"]*(?:card-feature-title|slide-title)|font-family:\\s*var\\(--font-display\\)))';
  const re = new RegExp('(<(?:div|span)\\b[^>]*>\\s*)?<(div|span|p)\\b([^>]*)>([^<]{1,80})<\\/\\2>(\\s*<\\/(?:div|span)>)?\\s*' + HEADING, 'gi');
  for (const m of text.matchAll(re)) {
    if (m[5] && !m[1]) continue; // a label in a row beside other items, not alone above the heading
    const words = m[4].replace(/&(?:amp|#38);/gi, '&').replace(/&[a-z]+;|&#\d+;/gi, ' ').trim();
    const cls = (m[3].match(/class\s*=\s*"([^"]*)"/i) || [, ''])[1];
    const isLabel = /\b(?:label|kicker|eyebrow)\b/i.test(cls) || /--font-mono/i.test(m[3]) || (/\btag-pill\b/i.test(cls) && !/\btag-(?:red|amber|emerald|cyan|purple|status)\b/i.test(cls));
    const shownUpper = /\b(?:label|tag-pill)\b/i.test(cls) || /text-transform:\s*uppercase/i.test(m[3]); // the stylesheet capitalises it
    if (!isLabel || /badge-/i.test(cls) || !/[A-Za-z]/.test(words) || (!shownUpper && /[a-z]/.test(words)) || /^[\d✓✕]/.test(words)) continue;
    eyebrowFaults.push(`${rel(f)}:${text.slice(0, m.index).split('\n').length} "${words}" sits directly above a heading`);
  }
}
for (const e of eyebrowFaults) fail(`GRAMMAR §2.1 — ${e}; a heading stands on its own, with no eyebrow (DECISIONS 075)`);
grammarRows.push(
  `| §2.1 | A heading stands on its own: no eyebrow | ${eyebrowFaults.length === 0 ? 'pass (' + eyebrowPages + ' pages read)' : '**' + eyebrowFaults.length + '**'} | — |`
);

/*
 * §2.5 — accents report state, never brand.
 *
 * The headline check below only sees <h1>/<h2>. A wordmark is usually a div or
 * span, and the dashboard shipped one tinted with --color-status-emerald for
 * exactly that reason.
 */
const tintedBrand = [];
let brandTags = 0;
for (const file of styleFiles.filter((p) => p.endsWith('.html'))) {
  if (/antipatterns\.html$/.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  for (const m of text.matchAll(/<[^>]*(?:wordmark|brand|logo|rail-name)[^>]*>/gi)) {
    brandTags++;
    if (/--color-(?:status|accent)/.test(m[0])) tintedBrand.push(`${rel(file)} — ${m[0].slice(0, 70)}`);
  }
}
if (brandTags === 0) fail('GRAMMAR §2.5 — found 0 wordmark/brand/logo elements, so the brand-tint check inspected nothing. Every example and site has a wordmark, so the pattern has stopped matching (DECISIONS 006).');
for (const b of tintedBrand) fail(`GRAMMAR §2.5 — accent used as brand: ${b}`);
grammarRows.push(
  `| §2.5 | Accents never colour a brand mark | ${tintedBrand.length === 0 ? 'pass' : '**' + tintedBrand.length + ' tinted**'} | ${tintedBrand.join(', ') || '—'} |`
);

// §2.4 — hover is quiet. A colour-changing or glowing hover is prohibited.
// It read only styles.css. Every page, example and site can declare its own :hover,
// so it now reads all of them (DECISIONS 023).
const loudHover = [];
let hoverRules = 0;
for (const file of styleFiles) {
  // Depicts the violation on purpose (.anti-neon-card), as §2.1 and §2.5 also allow.
  if (/antipatterns\.html$/.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8')
    .replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  // Widened in DECISIONS 036 to everything §2.4 names, and to the simulated hover states
  // (.is-hover, sim-hover-*) the states card renders at rest: no scale-up or tilt, never a
  // fade, and no hue on an edge, an outline, text, a fill or a shadow. A glow through a
  // colour role is also a literal shadow layer, which 4u fails.
  for (const m of text.matchAll(/([^{}]*(?::hover|\.is-hover|sim-hover)[^{}]*)\{([^}]*)\}/g)) {
    const [, selector, body] = m;
    hoverRules++;
    const where = `${rel(file)} ${selector.split(/[;}>]/).pop().trim().slice(0, 50)}`;
    if (/box-shadow:[^;]*(#|rgba\((?!0,\s*0,\s*0)(?!255,\s*255,\s*255))/.test(body) && !/elevation/.test(body)) {
      loudHover.push(`${where}: a coloured shadow`);
    }
    const t = /transform\s*:[^;]*\b(scale|rotate|skew|matrix|perspective)/i.exec(body);
    if (t) loudHover.push(`${where}: ${t[1]} (no scale-up, no tilt)`);
    if (/(^|[;\s])opacity\s*:/i.test(body)) loudHover.push(`${where}: opacity (never a fade)`);
    for (const c of body.matchAll(/(border(?:-[a-z]+)*-color|border(?:-(?:top|right|bottom|left))?|outline(?:-color)?|color|background(?:-color)?|text-shadow)\s*:\s*([^;]*)/gi)) {
      if (/var\(\s*--(?:color-(?:status|accent|amber|emerald|cyan|blue|purple|red|doc-)|status\b)|#[0-9a-f]{3,8}\b|rgba?\((?!\s*0,\s*0,\s*0)(?!\s*255,\s*255,\s*255)/i.test(c[2])) {
        loudHover.push(`${where}: a hue on ${c[1]} (${c[2].trim().slice(0, 40)})`);
      }
    }
  }
}
if (hoverRules === 0) fail('GRAMMAR §2.4 — inspected 0 :hover rules, so the hover check matched nothing (DECISIONS 006).');
for (const h of loudHover) fail(`GRAMMAR §2.4 — a loud hover, ${h}. Hover is a rise toward the light and nothing else (DECISIONS 036).`);
grammarRows.push(
  `| §2.4 | Hover uses elevation, never a glow | ${loudHover.length === 0 ? 'pass' : '**' + loudHover.length + ' loud**'} | ${loudHover.join(', ') || '—'} |`
);

// §2.10 — focus is always visible. Removing the outline is allowed only where the same
// element shows focus another way: a :focus-visible rule for that selector in the same file
// that draws an outline, a ring (box-shadow) or an edge. A :focus or :focus-visible rule that
// removes the outline must itself draw the replacement. DECISIONS 037.
const hiddenFocus = [];
let outlinesRemoved = 0;
for (const file of styleFiles) {
  if (/antipatterns\.html$/.test(file)) continue;
  const keepLines = (s) => s.replace(/[^\n]/g, '');
  const text = fs.readFileSync(file, 'utf8')
    .replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, keepLines)
    .replace(/\/\*[\s\S]*?\*\//g, keepLines);
  const rules = [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ m, sel: m[1].split(/[;}]/).pop().trim().replace(/\s+/g, ' '), body: m[2] }));
  // The lookaheads sit after the optional space: with `\s*` before them, `outline: none`
  // matched by giving back the space, and a rule that removed focus passed as drawing it.
  const DRAWS = /outline\s*:(?!\s*(?:none|0)\b)[^;]+|box-shadow\s*:(?!\s*none\b)[^;]+|border(?:-color)?\s*:(?!\s*(?:none|0)\b)[^;]+/i;
  for (const r of rules) {
    if (!/outline\s*:\s*(none|0)\b|outline-style\s*:\s*none|outline-width\s*:\s*0/i.test(r.body)) continue;
    outlinesRemoved++;
    const where = `${rel(file)}:${text.slice(0, r.m.index + r.m[0].indexOf('{')).split('\n').length} \`${r.sel.slice(0, 50)}\``;
    for (const part of r.sel.split(',').map((s) => s.trim())) {
      if (/:focus/.test(part)) {
        if (!DRAWS.test(r.body)) hiddenFocus.push(`${where} removes the outline in its own focus state and draws nothing in its place`);
        continue;
      }
      const base = part.replace(/:[a-z-]+(\([^)]*\))?/gi, '');
      const esc = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const replaced = rules.some((o) => o.sel.split(',').some((p) => new RegExp('^' + esc + ':focus-visible\\b').test(p.trim())) && DRAWS.test(o.body));
      if (!replaced) hiddenFocus.push(`${where} removes the outline and ${base} has no :focus-visible rule that draws focus another way`);
    }
  }
}
for (const h of hiddenFocus) fail(`GRAMMAR §2.10 — ${h}. Focus is always visible (DECISIONS 037).`);
grammarRows.push(
  `| §2.10 | Focus is never removed without a replacement | ${hiddenFocus.length === 0 ? 'pass' : '**' + hiddenFocus.length + ' hidden**'} | ${outlinesRemoved} outline removal(s) read |`
);

// §2.5 — neither ground is pure: light is not #FFFFFF, dark is not #000000. Pure white is a
// raised surface, and pure black is only the label on a primary action in dark. DECISIONS 037.
{
  const pure = [];
  for (const [mode, isDark, bad] of [['light', false, 'ffffff'], ['dark', true, '000000']]) {
    const v = String(readRoleIn(isDark, '--color-bg-canvas') || '').trim().toLowerCase().replace('#', '');
    if (!/^[0-9a-f]{6}$/.test(v)) { fail(`GRAMMAR §2.5 — --color-bg-canvas in ${mode} is ${JSON.stringify(v)}, not a hex, so its purity cannot be checked (DECISIONS 037).`); continue; }
    if (v === bad) pure.push(`${mode} ground is #${bad.toUpperCase()}`);
  }
  for (const p of pure) fail(`GRAMMAR §2.5 — the ${p}; neither ground is pure (DECISIONS 037).`);
  grammarRows.push(`| §2.5 | Neither ground is pure white or black | ${pure.length === 0 ? 'pass' : '**' + pure.join(', ') + '**'} | — |`);
}

// §5.5 — a medium that cannot render backdrop blur (email, older engines) falls back to
// opaque surfaces. Every selector that blurs must also appear in an `@supports not
// (backdrop-filter…)` block that gives it --color-surface-solid, its own page's or the one in
// styles.css, which also hides the lamps. A blur set in a style="" attribute cannot be
// targeted by that block; those are counted and reported, not held. DECISIONS 039.
{
  const keep = (s) => s.replace(/[^\n]/g, '');
  const blockAt = (t, re) => {
    const spans = [];
    for (let from = 0; ;) {
      const i = t.slice(from).search(re); if (i === -1) break;
      const start = from + i; let d = 0, j = t.indexOf('{', start);
      for (; j < t.length; j++) { if (t[j] === '{') d++; else if (t[j] === '}' && --d === 0) break; }
      spans.push([start, j + 1]); from = j + 1;
    }
    return spans;
  };
  const selectorsOf = (s) => s.split(',').map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean);
  const read = (file) => fs.readFileSync(file, 'utf8')
    .replace(/GENERATED:TOKENS:START[\s\S]*?GENERATED:TOKENS:END/g, keep)
    .replace(/\/\*[\s\S]*?\*\//g, keep)
    .replace(/<script\b[\s\S]*?<\/script>/gi, keep);
  const fallbackIn = (t) => {
    const covered = new Set();
    for (const [a, b] of blockAt(t, /@supports\s+not\s*\(/)) {
      for (const m of t.slice(a, b).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/background(?:-color)?\s*:\s*var\(\s*--color-surface-solid\s*\)/i.test(m[2])) continue;
        for (const s of selectorsOf(m[1].replace(/^[\s\S]*\{/, ''))) covered.add(s);
      }
    }
    return covered;
  };
  const baseText = read(stylesPath);
  const baseCovered = fallbackIn(baseText);
  const lampsHidden = blockAt(baseText, /@supports\s+not\s*\(/).some(([a, b]) => /\.light-table\s*\{[^}]*display\s*:\s*none/.test(baseText.slice(a, b)));
  if (!lampsHidden) fail('GRAMMAR §5.5 — styles.css has no @supports not (backdrop-filter…) block that hides the light table; without blur the lamps are dropped (DESIGN §4.3, DECISIONS 039).');
  const unfallen = [];
  let blurredSelectors = 0;
  let inlineBlurs = 0;
  for (const file of styleFiles) {
    if (/antipatterns\.html$/.test(file)) continue;
    const t = read(file);
    const skip = blockAt(t, /@supports\s+not\s*\(|@media\s+print\b/);
    const own = file === stylesPath ? baseCovered : new Set([...baseCovered, ...fallbackIn(t)]);
    for (const m of t.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (skip.some(([a, b]) => m.index > a && m.index < b)) continue;
      if (!/backdrop-filter\s*:\s*blur/i.test(m[2])) continue;
      const selector = m[1].split(/[;}]/).pop().replace(/^[\s\S]*<style[^>]*>/i, '');
      for (const s of selectorsOf(selector)) {
        blurredSelectors++;
        if (!own.has(s)) unfallen.push(`${rel(file)}:${t.slice(0, m.index + m[0].indexOf('{')).split('\n').length} \`${s}\``);
      }
    }
    inlineBlurs += (t.match(/\sstyle=["'][^"']*backdrop-filter\s*:\s*blur/gi) || []).length;
  }
  if (blurredSelectors === 0) fail('GRAMMAR §5.5 — found no blurred selectors to hold to a fallback, so the scan has stopped matching (DECISIONS 006).');
  for (const u of unfallen) fail(`GRAMMAR §5.5 — ${u} blurs but has no opaque fallback: add it to an @supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) block with background: var(--color-surface-solid) (DECISIONS 039).`);
  grammarRows.push(`| §5.5 | Every blurred sheet falls back to opaque | ${unfallen.length === 0 ? 'pass' : '**' + unfallen.length + ' without a fallback**'} | ${blurredSelectors} blurred selector(s); ${inlineBlurs} inline blur(s) not held |`);
}

// §5.6 — no second accent. A project that wants a second state distinction declares a status (§3.9);
// a second free accent is how a system starts drifting. The tokens carry one accent role, and
// no site declares another. DECISIONS 039.
{
  const accents = Object.keys(flat).filter((p) => /^semantic\.color\.[a-z-]*accent[a-z0-9-]*$/.test(p));
  if (accents.length !== 1) fail(`GRAMMAR §5.6 — the tokens carry ${accents.length} accent role(s) (${accents.join(', ') || 'none'}); the system has exactly one, --color-accent (DECISIONS 039).`);
  const second = [];
  for (const file of implFiles.filter((f) => /\.(html|css)$/.test(f))) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/(--(?:color-)?accent-?[a-z0-9]+)\s*:/gi)) second.push(`${rel(file)}:${text.slice(0, m.index).split('\n').length} ${m[1]}`);
  }
  for (const s of second) fail(`GRAMMAR §5.6 — ${s} declares a second accent. A second state distinction is a status, from the core or added (GRAMMAR §3.9, DECISIONS 039, 058).`);
  grammarRows.push(`| §5.6 | One accent, no second | ${accents.length === 1 && second.length === 0 ? 'pass' : '**' + (second.length + Math.abs(accents.length - 1)) + '**'} | — |`);

  // §3.3 — the accent is one of the brand colours (DECISIONS 047). The token names
  // {semantic.brand.<n>} in both modes, and a site that repoints it names var(--brand-<n>) for a
  // brand colour it declares. A literal is a colour nobody declared; a status colour is a state.
  const accentFaults = [];
  let accentsRead = 0;
  const tok = flat['semantic.color.accent'];
  if (tok) {
    for (const v of [tok.$value, ((tok.$extensions || {})['design.vellum.mode'] || {}).dark]) {
      if (v === undefined) continue;
      accentsRead++;
      if (!/^\{semantic\.brand\.\d+\}$/.test(String(v).trim())) accentFaults.push(`semantic.color.accent is ${v}; it names a brand colour, {semantic.brand.<n>}`);
    }
  }
  for (const file of implFiles.filter((f) => /\.(html|css)$/.test(f))) {
    const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ''));
    const brands = new Set([...text.matchAll(/--brand-(\d+)\s*:/g)].map((m) => m[1]));
    for (const m of text.matchAll(/--color-accent\s*:\s*([^;}"']+)/g)) {
      accentsRead++;
      const v = m[1].trim();
      const b = /^var\(\s*--brand-(\d+)\s*\)$/.exec(v);
      const where = `${rel(file)}:${text.slice(0, m.index).split('\n').length}`;
      if (!b) accentFaults.push(`${where} sets the accent to ${v}; it names a brand colour, var(--brand-<n>)`);
      else if (!brands.has(b[1])) accentFaults.push(`${where} points the accent at --brand-${b[1]}, which this site does not declare`);
    }
  }
  if (accentsRead === 0) fail('GRAMMAR §3.3 — read no accent, so the accent check inspected nothing (DECISIONS 006, 047).');
  for (const f of accentFaults) fail(`GRAMMAR §3.3 — ${f} (DECISIONS 047)`);
  grammarRows.push(`| §3.3 | The accent is one of the brand colours | ${accentFaults.length === 0 ? 'pass (' + accentsRead + ' read)' : '**' + accentFaults.length + ' off the palette**'} | — |`);
}

// §3.9 — the status set (DECISIONS 058). The core is five roles: three with fixed jobs, which a
// project may recolour only inside their family's hue range, and two free ones, which it may
// recolour with any hue outside the families, their margin, and the closed gaps. A project may
// also add statuses, which are free. Every recolour or addition names a seed, a hex or
// var(--brand-<n>), and its rungs are what derive_ramp.js makes of it: 500 for the colour, 700
// for light-mode text and 500 for dark-mode text. Any two statuses a site shows sit at least the
// separation apart. The numbers live in tokens.json: each role's range, and margin, separation
// and closed gaps on semantic.color.
{
  const faults = [];
  const rules = (tokens.semantic.color.$extensions || {})['design.vellum.status'];
  if (!rules || !(rules.margin >= 0) || !(rules.separation > 0) || !Array.isArray(rules.closed)) {
    fail('GRAMMAR §3.9 — semantic.color carries no design.vellum.status rules (margin, separation, closed), so the status set cannot be checked (DECISIONS 058).');
  }
  const R = rules || { margin: 0, separation: 0, closed: [] };
  const circ = (a, b) => { const x = Math.abs(a - b) % 360; return Math.min(x, 360 - x); };
  const within = (h, ranges) => ranges.some(([lo, hi]) => h >= lo && h <= hi);

  // The core, from the tokens. A role's hue is the hue its ramp records.
  const core = {};
  for (const p of Object.keys(flat).filter((k) => /^semantic\.color\.status-[a-z]+$/.test(k))) {
    const name = p.split('status-')[1];
    const st = (flat[p].$extensions || {})['design.vellum.status'];
    const ramp = (tokens.primitive.color[name] || {}).$extensions;
    const hue = ramp && ramp['design.vellum.ramp'] && ramp['design.vellum.ramp'].hue;
    if (!st || !['fixed', 'free'].includes(st.kind) || (st.kind === 'fixed' && !Array.isArray(st.range))) {
      faults.push(`${p} does not say whether it is a fixed status with a range or a free one ($extensions.design.vellum.status)`);
      continue;
    }
    if (typeof hue !== 'number') { faults.push(`${p} has no recorded hue on primitive.color.${name}`); continue; }
    core[name] = { kind: st.kind, range: st.range || null, hue };
  }
  const families = Object.values(core).filter((c) => c.kind === 'fixed').map((c) => c.range);
  const freeAllows = (h) => !families.some((rs) => rs.some(([lo, hi]) => h >= lo - R.margin && h <= hi + R.margin)) && !within(h, R.closed);
  const placed = (name, h) => {
    const c = core[name];
    if (c && c.kind === 'fixed') return within(h, c.range) ? null : `outside its family, ${c.range.map(([a, b]) => a + '–' + b + '°').join(' or ')}`;
    return freeAllows(h) ? null : `inside a family, its ${R.margin}° margin, or a closed gap (${R.closed.map(([a, b]) => a + '–' + b + '°').join(', ')}); a free status keeps out of them`;
  };
  const apart = (set, where) => {
    const names = Object.keys(set);
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
      const g = circ(set[names[i]], set[names[j]]);
      if (g < R.separation) faults.push(`${where}: ${names[i]} (${set[names[i]].toFixed(1)}°) and ${names[j]} (${set[names[j]].toFixed(1)}°) are ${g.toFixed(1)}° apart; any two statuses sit at least ${R.separation}° apart`);
    }
  };
  if (Object.keys(core).length === 0) faults.push('read no core status');
  for (const [name, c] of Object.entries(core)) {
    const why = placed(name, c.hue);
    if (why) faults.push(`the core status ${name} sits at ${c.hue.toFixed(1)}°, ${why}`);
  }
  apart(Object.fromEntries(Object.entries(core).map(([n, c]) => [n, c.hue])), 'the core');

  // Sites. Comments are blanked so a commented-out line is not read.
  let siteStatuses = 0;
  let markerCount = 0;
  const MARKER_FORM = '--status-set: matched #a #b #c; or --status-set: custom; or --status-set: custom #a #b #c;';
  // A marker on the site's :root says which status rules apply (GRAMMAR §3.9). It is read here and
  // the theme is worked out again from the colours it names, so the printed values and the marker
  // cannot drift apart.
  const parseMarker = (raw, whereAt) => {
    if (!deriveTool || typeof deriveTool.deriveStatusTheme !== 'function' || typeof deriveTool.deriveCustomStatus !== 'function') {
      return { error: `${whereAt} declares --status-set, but derive_ramp.js is unavailable or has no status-theme code, so the theme cannot be derived` };
    }
    const parts = raw.trim().split(/[\s,]+/).filter(Boolean);
    const kind = parts[0];
    const hexes = parts.slice(1);
    const badHex = hexes.find((h) => !/^#[0-9a-f]{6}$/i.test(h));
    if (kind === 'matched') {
      if (hexes.length < 2 || hexes.length > 10 || badHex) {
        return { error: `${whereAt} has a malformed --status-set: ${raw.trim()}; Matched takes 2 to 10 hex colours. Write ${MARKER_FORM}` };
      }
      try { return { kind, hexes, theme: deriveTool.deriveStatusTheme(hexes) }; }
      catch (e) { return { error: `${whereAt} has a --status-set: matched the tool could not derive: ${e.message}` }; }
    }
    if (kind === 'custom') {
      if (hexes.length === 1 || hexes.length > 10 || badHex) {
        return { error: `${whereAt} has a malformed --status-set: ${raw.trim()}; Custom stands alone or takes 2 to 10 hex colours. Write ${MARKER_FORM}` };
      }
      let matched = null;
      try { if (hexes.length) matched = deriveTool.deriveStatusTheme(hexes); }
      catch (e) { return { error: `${whereAt} has a --status-set: custom the tool could not derive: ${e.message}` }; }
      return { kind, hexes, theme: { kind: 'custom', matched } };
    }
    return { error: `${whereAt} has an unknown --status-set: ${raw.trim()}; write ${MARKER_FORM}` };
  };
  const standardOf = (name) => {
    if (!deriveTool || typeof deriveTool.standardStatusTheme !== 'function') return null;
    return deriveTool.standardStatusTheme()[name] || null;
  };

  for (const file of implFiles.filter((f) => /\.(html|css)$/.test(f))) {
    const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ''));
    const lineAt = (i) => text.slice(0, i).split('\n').length;
    const where = (i) => `${rel(file)}:${lineAt(i)}`;
    // Dark blocks, by brace matching from each [data-theme="dark"] selector.
    const dark = [];
    for (const m of text.matchAll(/\[data-theme=["']?dark["']?\][^{]*\{/g)) {
      let depth = 1, i = m.index + m[0].length;
      while (i < text.length && depth) { if (text[i] === '{') depth++; else if (text[i] === '}') depth--; i++; }
      dark.push([m.index, i]);
    }
    const inDark = (i) => dark.some(([a, b]) => i >= a && i < b);
    const brands = Object.fromEntries([...text.matchAll(/--brand-(\d+)\s*:\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));
    const seeds = {};
    for (const m of text.matchAll(/(?<![a-z-])--status-([a-z][a-z0-9-]*)\s*:\s*([^;}"']+)/gi)) {
      if (m[1] === 'fg' || m[1] === 'set') continue;   // --status-fg is component-scoped; --status-set is the marker
      seeds[m[1]] = { raw: m[2].trim(), at: m.index };
    }
    const rungs = {};
    for (const m of text.matchAll(/--color-status-([a-z][a-z0-9-]*?)(-fg)?\s*:\s*([^;}"']+)/gi)) {
      const r = (rungs[m[1]] = rungs[m[1]] || { colour: [], fg: [] });
      r[m[2] ? 'fg' : 'colour'].push({ v: m[3].trim().toUpperCase(), dark: inDark(m.index), at: m.index });
    }

    // The marker, if this site has one. The same marker may be pasted more than once (a page can
    // hold several Custom status blocks); two different markers are ambiguous, so they fail.
    const marks = [...text.matchAll(/(?<![a-z-])--status-set\s*:\s*([^;}"']+)/gi)];
    let marker = null;
    if (marks.length) {
      markerCount++;
      const normal = (s) => s.trim().replace(/[\s,]+/g, ' ').toLowerCase();
      if (marks.slice(1).some((m) => normal(m[1]) !== normal(marks[0][1]))) {
        faults.push(`${where(marks[1].index)} declares --status-set more than once with different values; keep one marker per site`);
      }
      const parsed = parseMarker(marks[0][1], where(marks[0].index));
      if (parsed.error) faults.push(parsed.error);
      else {
        marker = parsed;
        const matchedTheme = marker.kind === 'custom' ? marker.theme.matched : marker.theme;
        if (matchedTheme && matchedTheme.note) warn(`STATUS THEME NOTE — ${where(marks[0].index)}: ${matchedTheme.note} (GRAMMAR §3.9).`);
      }
    }

    if (!marker) {
      // No marker: today's rules, exactly (DECISIONS 058). A site that recolours a status by hand
      // keeps working.
      const site = Object.fromEntries(Object.entries(core).map(([n, c]) => [n, c.hue]));
      let touched = false;
      for (const name of new Set([...Object.keys(seeds), ...Object.keys(rungs)])) {
        siteStatuses++; touched = true;
        const seed = seeds[name];
        const r = rungs[name] || { colour: [], fg: [] };
        const at = seed ? seed.at : (r.colour[0] || r.fg[0]).at;
        if (!seed) { faults.push(`${where(at)} declares --color-status-${name} with no --status-${name} seed to derive it from; a status is a seed, a hex or var(--brand-<n>), and its rungs are derived`); continue; }
        let hex = seed.raw;
        const b = /^var\(\s*--brand-(\d+)\s*\)$/.exec(hex);
        if (b) hex = brands[b[1]];
        if (!/^#[0-9a-f]{6}$/i.test(hex || '')) { faults.push(`${where(seed.at)} seeds ${name} with ${seed.raw}; a seed is a 6-digit hex or var(--brand-<n>) for a brand colour this site declares`); continue; }
        if (!deriveTool) { faults.push(`derive_ramp.js is unavailable, so ${where(seed.at)}'s ${name} could not be derived`); continue; }
        const { hue, steps } = deriveTool.deriveRamp(hex);
        const s500 = steps[500].hex.toUpperCase(), s700 = steps[700].hex.toUpperCase();
        const how = `node systems/vellum/derive_ramp.js "${hex}" --status ${name}`;
        const lightColour = r.colour.filter((x) => !x.dark), lightFg = r.fg.filter((x) => !x.dark), darkFg = r.fg.filter((x) => x.dark);
        if (!lightColour.length || !lightFg.length || !darkFg.length) {
          faults.push(`${where(seed.at)} seeds ${name} but does not declare all three rungs: --color-status-${name}, its -fg, and its -fg again in dark (${how})`);
        }
        for (const x of r.colour) if (x.v !== s500) faults.push(`${where(x.at)} sets --color-status-${name} to ${x.v}, but ${hex} derives ${s500} at the 500 rung (${how})`);
        for (const x of lightFg) if (x.v !== s700) faults.push(`${where(x.at)} sets --color-status-${name}-fg to ${x.v}, but ${hex} derives ${s700} at the 700 rung (${how})`);
        for (const x of darkFg) if (x.v !== s500) faults.push(`${where(x.at)} sets --color-status-${name}-fg in dark to ${x.v}; dark-mode text is the 500 rung, ${s500} (${how})`);
        const why = placed(name, hue);
        if (why) faults.push(`${where(seed.at)} puts ${name} at ${hue.toFixed(1)}°, ${why}`);
        site[name] = hue;
      }
      if (touched) apart(site, rel(file));
      continue;
    }

    // The marker is in force. Matched fixes the five from its colours; Custom lets a status's own
    // seed (the --custom derivation) or, with none, the standard (or matched) colour stand.
    // Families, margin, closed gap and the 40° separation do not bind either option.
    const customSet = {};
    const declared = new Set();
    for (const name of new Set([...Object.keys(seeds), ...Object.keys(rungs)])) {
      siteStatuses++;
      declared.add(name);
      const seed = seeds[name];
      const r = rungs[name] || { colour: [], fg: [] };
      const at = seed ? seed.at : (r.colour[0] || r.fg[0]).at;
      let expected = null, how = '';

      const seedHex = () => {
        let hex = seed.raw;
        const b = /^var\(\s*--brand-(\d+)\s*\)$/.exec(hex);
        if (b) hex = brands[b[1]];
        return /^#[0-9a-f]{6}$/i.test(hex || '') ? hex.toUpperCase() : null;
      };

      if (marker.kind === 'custom' && seed) {
        const hex = seedHex();
        if (!hex) { faults.push(`${where(seed.at)} seeds ${name} with ${seed.raw}; a seed is a 6-digit hex or var(--brand-<n>) for a brand colour this site declares`); continue; }
        const c = deriveTool.deriveCustomStatus(hex);
        expected = { colour: c.colour, fg: c.fg, fgDark: c.fgDark };
        how = `--custom from ${hex} derives`;
      } else if (marker.kind === 'custom') {
        const m = marker.theme.matched && marker.theme.matched.statuses[name];
        const s = standardOf(name);
        expected = m ? { colour: m.colour, fg: m.fg, fgDark: m.fgDark } : (s ? { colour: s.colour, fg: s.fg, fgDark: s.fgDark } : null);
        if (!expected) {
          faults.push(`${where(at)} declares --color-status-${name} with no --status-${name} seed; under Custom a status without a seed must be one of the five core statuses, with the standard colour${marker.theme.matched ? ' or the one the marker’s Matched colours derive' : ''}`);
          continue;
        }
        how = marker.theme.matched ? 'the marker’s Matched colours derive' : 'Custom keeps the standard colour';
      } else if (marker.theme.statuses[name]) {
        expected = marker.theme.statuses[name];
        how = `the marker --status-set: matched ${marker.hexes.join(' ')} derives`;
      } else if (seed) {
        const hex = seedHex();
        if (!hex) { faults.push(`${where(seed.at)} seeds ${name} with ${seed.raw}; a seed is a 6-digit hex or var(--brand-<n>) for a brand colour this site declares`); continue; }
        const d = deriveTool.deriveRamp(hex);
        expected = { colour: d.steps[500].hex.toUpperCase(), fg: d.steps[700].hex.toUpperCase(), fgDark: d.steps[500].hex.toUpperCase() };
        how = `node systems/vellum/derive_ramp.js "${hex}" --status ${name} derives`;
      } else {
        faults.push(`${where(at)} declares --color-status-${name} with no --status-${name} seed; a status added under Matched is still a seed and its rungs are derived`);
        continue;
      }

      const lightColour = r.colour.filter((x) => !x.dark), lightFg = r.fg.filter((x) => !x.dark), darkFg = r.fg.filter((x) => x.dark);
      if (!lightColour.length || !lightFg.length || !darkFg.length) {
        faults.push(`${where(at)} declares ${name} but not all three rungs: --color-status-${name}, its -fg, and its -fg again in dark (${how} them)`);
      }
      for (const x of r.colour) if (x.v !== expected.colour) faults.push(`${where(x.at)} sets --color-status-${name} to ${x.v}, but ${how} ${expected.colour} (GRAMMAR §3.9)`);
      for (const x of lightFg) if (x.v !== expected.fg) faults.push(`${where(x.at)} sets --color-status-${name}-fg to ${x.v}, but ${how} ${expected.fg} (GRAMMAR §3.9)`);
      for (const x of darkFg) if (x.v !== expected.fgDark) faults.push(`${where(x.at)} sets --color-status-${name}-fg in dark to ${x.v}, but ${how} ${expected.fgDark} in dark (GRAMMAR §3.9)`);
      customSet[name] = expected.colour;
    }

    // Custom never refuses a set, but it says when two statuses look alike: the word beside each
    // status is what carries the meaning (DECISIONS 059). Compare the set the site shows: the
    // statuses it declares, and every core status it leaves alone at its standard colour. Two
    // untouched standard colours are never a note. A warning does not fail the build.
    if (marker.kind === 'custom' && deriveTool && typeof deriveTool.oklabDistance === 'function') {
      const shown = { ...customSet };
      for (const n of Object.keys(core)) {
        const s = declared.has(n) ? null : standardOf(n);
        if (s) shown[n] = s.colour;
      }
      const names = Object.keys(shown);
      const min = (deriveTool.STATUS_THEME && deriveTool.STATUS_THEME.minDistance) || 0.11;
      for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
        if (!declared.has(names[i]) && !declared.has(names[j])) continue;
        const d = deriveTool.oklabDistance(shown[names[i]], shown[names[j]]);
        if (d < min) warn(`STATUS THEME NOTE — ${rel(file)}: ${names[i]} (${shown[names[i]]}) and ${names[j]} (${shown[names[j]]}) look alike, ${d.toFixed(3)} in OKLab, under ${min}. Custom allows it; each status has its word beside it (GRAMMAR §3.9).`);
      }
    }
  }
  if (siteStatuses === 0 && markerCount === 0) fail('GRAMMAR §3.9 — no site declares a status, so the site status checks inspected nothing (DECISIONS 006, 058).');
  for (const f of faults) fail(`GRAMMAR §3.9 — ${f} (DECISIONS 058)`);
  grammarRows.push(`| §3.9 | The status set: families, margin, separation, derived rungs, the three options | ${faults.length === 0 ? 'pass (' + Object.keys(core).length + ' core, ' + siteStatuses + ' site' + (markerCount ? ', ' + markerCount + ' marker' + (markerCount === 1 ? '' : 's') : '') + ')' : '**' + faults.length + ' fault(s)**'} | — |`);
}

// A stamped version is the first thing to go stale after a release is cut. Any
// version string that appears anywhere must be the one tokens.json declares.
const currentVersion = tokens.version;
const staleVersions = [];

/*
 * Match only a version presented TO A READER: one sitting alone in a text node
 * (`>v1.0.0-RC2<`) or introduced by the word "version". Anything looser catches
 * SVG path data, vendor CDN URLs, and cache-busting query params — all of which
 * are legitimately not this project's version.
 */
// A stamp does not have to be the whole element. "DESIGN SYSTEM V1.0.0-RC1"
// and "STABLE BASELINE V1.0.0-RC1" both read as version stamps to a human and
// both slipped past the older pattern, which required >...< around the version
// alone. Now: any version inside element text, or after the word "version".
const VISIBLE_VERSION = /(?:>[^<]*?\bv?(\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?)\b[^<]*?<|version[:\s]+v?(\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?))/gi;

for (const file of sourceFiles) {
  if (/VERIFICATION\.md|validate_system\.js|_ds_manifest\.json|tokens\.generated\.js/.test(file)) continue;
  // Tested on the absolute path, this skip never matched on Windows. DECISIONS 023.
  if (VENDOR_RUNTIME.test(rel(file))) continue; // vendor runtime
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    // Release history and changelog prose legitimately name older versions.
    // "baseline" was here and was hiding "STABLE BASELINE V1.0.0-RC1" -- a
    // real stamp, seven releases stale. Prose that legitimately names an old
    // version says so explicitly.
    if (/release|history|previous|changelog|superseded/i.test(line)) return;
    for (const m of line.matchAll(VISIBLE_VERSION)) {
      const found = m[1] || m[2];
      if (!found || found.toLowerCase() === currentVersion.toLowerCase()) continue;
      staleVersions.push(`${rel(file)}:${i + 1} — "${found}" (current is ${currentVersion})`);
    }
  });
}
for (const s of staleVersions) fail(`Stale version stamp: ${s}`);
grammarRows.push(
  `| — | Version stamps match \`tokens.json\` (${currentVersion}) | ${staleVersions.length === 0 ? 'pass' : '**' + staleVersions.length + ' stale**'} | ${staleVersions.join(', ') || '—'} |`
);

// The scan above skips every line that says "release", so it never read the root README's
// "Latest release" line, which named RC4 for eight releases, or the README's paths telling
// readers which frozen release to use, which named rc4 too (DECISIONS 068). Both must name the
// newest folder under releases/. A line saying "Previous" names older ones on purpose.
// Skipped where there is no README or releases/ beside systems/, as in a copy of systems/ alone.
{
  const root = REPO;
  const readmePath = path.join(root, 'README.md');
  const releasesDir = path.join(root, 'releases');
  const rcOf = (v) => Number((/-rc(\d+)$/i.exec(v) || [])[1]);
  const newest = fs.existsSync(releasesDir)
    ? fs.readdirSync(releasesDir).filter((d) => /^v\d+\.\d+\.\d+-rc\d+$/i.test(d)).sort((a, b) => rcOf(a) - rcOf(b)).pop()
    : null;
  const stale = [];
  if (newest && fs.existsSync(readmePath)) {
    const lines = fs.readFileSync(readmePath, 'utf8').split('\n');
    const latest = lines.findIndex((l) => /\*\*Latest release\*\*/i.test(l));
    if (latest === -1) stale.push('README.md has no "**Latest release**" line');
    else {
      const named = (/\*\*Latest release\*\*:?\s*v?(\S+)/i.exec(lines[latest]) || [])[1] || '';
      if (named.toLowerCase() !== newest.slice(1).toLowerCase()) stale.push(`README.md:${latest + 1} names ${named || 'nothing'}`);
    }
    lines.forEach((line, i) => {
      if (/previous/i.test(line)) return;
      for (const m of line.matchAll(/releases\/(v\d+\.\d+\.\d+-rc\d+)/gi)) {
        if (m[1].toLowerCase() !== newest.toLowerCase()) stale.push(`README.md:${i + 1} points at releases/${m[1]}`);
      }
    });
    for (const s of stale) fail(`Stale release in the README: ${s}; the newest release is ${newest} (DECISIONS 068).`);
  }
  grammarRows.push(
    `| — | The README names the newest release${newest ? ` (${newest})` : ''} | ${!newest ? 'not checked: no releases/' : stale.length === 0 ? 'pass' : '**' + stale.length + ' stale**'} | ${stale.join(', ') || '—'} |`
  );
}

/*
 * 4aa-4ae. The background engine (DECISIONS 078). The engine is plain files beside styles.css: field.js, field.css and one file per
 * look in fields/, with fields/list.js as the one list of the shipped looks. Everything under systems/vellum/ is copied to the public
 * repository except fields/extra/, VERIFICATION.md and verify.html, so these files are held to what may be published: each opens with
 * its provenance line (`Provenance: own`, or `Provenance: collected colours` for palettes.js), none names another project, and the
 * list, the folder and the looks agree. Each check below was shown to fail on a temporary break (DECISIONS 006).
 *
 *   4aa  fields/list.js and the fields/ folder name the same looks, each once, and the default (the first) is Drift
 *   4ab  each listed file registers a look of its own name, and only that one
 *   4ac  every engine file opens with its provenance line, and none is marked closed
 *   4ad  no published file (systems/vellum, systems/spec) names another project or a path to private sources; the words are in
 *        scripts/provenance-words.json, which is not published, and without it the check is reported as skipped
 *   4ae  field.css passes the colour rules the other stylesheets pass: a colour is a role (or currentColor), never a literal
 *   4af  the public AGENTS.md and the export's README are written from agent-shared.md and agree with it; CLAUDE.md points at AGENTS.md
 *        (DECISIONS 080)
 */
{
  const vm = require('vm');
  const fieldsDir = path.join(DS, 'fields');
  const engineRows = [];
  const engineFault = (id, message) => { fail(`ENGINE (${id}) — ${message} (DECISIONS 078)`); return 1; };
  const strip = (text) => text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const read = (p) => (fs.existsSync(p) ? strip(fs.readFileSync(p, 'utf8')) : null);

  // 4aa. The list and the folder.
  let listed = [];
  let faultsA = 0;
  const listText = read(path.join(fieldsDir, 'list.js'));
  if (listText === null) faultsA += engineFault('4aa', 'fields/list.js is missing; it is the one list of shipped looks');
  else {
    try {
      const sandbox = { window: {} };
      vm.runInNewContext(listText, sandbox, { timeout: 1000 });
      listed = sandbox.window.VELLUM_FIELDS;
    } catch (e) {
      faultsA += engineFault('4aa', `fields/list.js did not run: ${e.message}`);
    }
    if (!Array.isArray(listed) || listed.length === 0 || !listed.every((n) => typeof n === 'string')) {
      faultsA += engineFault('4aa', 'fields/list.js must set window.VELLUM_FIELDS to a non-empty array of look names');
      listed = [];
    }
  }
  const onDisk = fs.existsSync(fieldsDir)
    ? fs.readdirSync(fieldsDir).filter((f) => /\.js$/.test(f) && f !== 'list.js').map((f) => f.replace(/\.js$/, ''))
    : [];
  for (const n of listed) {
    if (!/^[a-z][a-z0-9-]*$/.test(n)) faultsA += engineFault('4aa', `"${n}" in fields/list.js is not a look name (lower case, digits and hyphens)`);
    else if (!onDisk.includes(n)) faultsA += engineFault('4aa', `fields/list.js lists "${n}" but fields/${n}.js does not exist`);
    if (listed.indexOf(n) !== listed.lastIndexOf(n)) faultsA += engineFault('4aa', `fields/list.js lists "${n}" more than once`);
  }
  for (const n of onDisk) {
    if (!listed.includes(n)) faultsA += engineFault('4aa', `fields/${n}.js is in the folder but not in fields/list.js; a look that ships is on the list, one you added goes in fields/extra/`);
  }
  if (listed.length && listed[0] !== 'drift') faultsA += engineFault('4aa', `the first look in fields/list.js is the default, and the default is "drift" (it is "${listed[0]}")`);
  engineRows.push(['4aa', 'fields/list.js and fields/ agree; Drift is first', faultsA, `${listed.length} listed, ${onDisk.length} on disk`]);

  // 4ab. Each listed file registers its own name.
  let faultsB = 0;
  let registeredFiles = 0;
  for (const n of listed) {
    const text = read(path.join(fieldsDir, n + '.js'));
    if (text === null) continue; // reported by 4aa
    const names = [];
    try {
      vm.runInNewContext(text, { VellumField: { register: (style) => names.push(style && style.name) } }, { timeout: 1000 });
    } catch (e) {
      faultsB += engineFault('4ab', `fields/${n}.js did not run against a stub engine: ${e.message}`);
      continue;
    }
    registeredFiles++;
    if (names.length !== 1 || names[0] !== n) faultsB += engineFault('4ab', `fields/${n}.js registers ${names.length ? names.map((x) => `"${x}"`).join(', ') : 'nothing'}; it must register one look, "${n}"`);
  }
  if (listed.length && registeredFiles === 0) faultsB += engineFault('4ab', 'check 4ab read 0 look files, so it cannot have failed on anything (DECISIONS 006)');
  engineRows.push(['4ab', 'Each listed file registers a look of its own name', faultsB, `${registeredFiles} file(s) run against a stub`]);

  // 4ac. The provenance line, on field.js, field.css and every file in fields/.
  const engineFiles = [path.join(DS, 'field.js'), path.join(DS, 'field.css'), path.join(DS, 'field-tune.js'), path.join(DS, 'palettes.js'),
    ...(fs.existsSync(fieldsDir) ? fs.readdirSync(fieldsDir).filter((f) => /\.js$/.test(f)).map((f) => path.join(fieldsDir, f)) : [])];
  const PROVENANCE = { '.js': '// Provenance: own', '.css': '/* Provenance: own */' };
  // palettes.js is the one file that is not our own work: a collection of colours, and it must say so (DECISIONS 096).
  const COLLECTED = { 'palettes.js': '// Provenance: collected colours' };
  let faultsC = 0, engineRead = 0;
  for (const file of engineFiles) {
    const text = read(file);
    if (text === null) { faultsC += engineFault('4ac', `${rel(file)} is missing`); continue; }
    engineRead++;
    const want = COLLECTED[path.basename(file)] || PROVENANCE[path.extname(file)];
    if (text.split('\n')[0].trim() !== want) faultsC += engineFault('4ac', `${rel(file)} must open with \`${want}\` on its first line; there is no other form, a copy that is not ours does not ship`);
    text.split('\n').forEach((line, i) => {
      if (/provenance:\s*(closed|adapted)/i.test(line)) faultsC += engineFault('4ac', `${rel(file)}:${i + 1} is marked "${line.trim()}"; a closed or adapted file does not ship`);
    });
  }
  if (engineRead < 3) {
    faultsC += engineFault('4ac', `check 4ac read ${engineRead} engine file(s); there must be at least field.js, field.css and one look, so it cannot have failed on anything (DECISIONS 006)`);
  }
  engineRows.push(['4ac', 'Every engine file opens with its provenance line; none is closed', faultsC, `${engineRead} file(s)`]);

  // 4ad. No file the public copy carries (systems/vellum/** and systems/spec/**, but not DECISIONS.md, which is not copied) names
  // another project or a path into private sources. The words are in scripts/provenance-words.json, which is NOT published: a file
  // that lists the words would itself contain them. Without that file (in the public copy) the check cannot run, and it says so: it
  // is reported as skipped, never as passed. Each pattern is a regular expression, matched case-insensitively across the whole file
  // (so a name split by extra spaces or a line break is caught).
  let faultsD = 0, publishedRead = 0, wordsLabel;
  {
    const wordsPath = path.join(REPO, 'scripts', 'provenance-words.json');
    let patterns = null;
    if (fs.existsSync(wordsPath)) {
      try {
        patterns = JSON.parse(fs.readFileSync(wordsPath, 'utf8')).patterns.map((src) => new RegExp(src, 'im'));
        if (!patterns.length) throw new Error('"patterns" is empty');
      } catch (e) {
        faultsD += engineFault('4ad', `scripts/provenance-words.json could not be read as { "patterns": [regular expressions] }: ${e.message}`);
        patterns = null;
      }
    }
    if (patterns) {
      const TEXT = /\.(html|css|js|mjs|json|md|txt|svg|xml|ya?ml)$/i;
      const published = [];
      const walkPublished = (dir) => {
        if (!fs.existsSync(dir)) return;
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const q = path.join(dir, e.name);
          // fields/extra/ is not published, so it is not read here either (DECISIONS 096).
          if (e.isDirectory()) { if (q !== path.join(DS, 'fields', 'extra')) walkPublished(q); }
          else if (TEXT.test(e.name) && e.name !== 'DECISIONS.md') published.push(q);
        }
      };
      walkPublished(DS);
      walkPublished(path.join(DS, '..', 'spec'));
      for (const file of published) {
        const text = read(file);
        if (text === null) continue;
        publishedRead++;
        for (const re of patterns) {
          const m = re.exec(text);
          if (m) {
            const line = text.slice(0, m.index).split('\n').length;
            faultsD += engineFault('4ad', `${path.relative(path.join(DS, '..'), file).replace(/\\/g, '/')}:${line} names a source outside the system (${re.source}); published files name no other project and no private path`);
          }
        }
      }
      if (publishedRead < 10) faultsD += engineFault('4ad', `check 4ad read ${publishedRead} published file(s), so it cannot have failed on anything (DECISIONS 006)`);
      wordsLabel = `${patterns.length} patterns over ${publishedRead} published file(s)`;
    }
  }
  if (wordsLabel === undefined) {
    wordsLabel = 'skipped: scripts/provenance-words.json is not here (it is not published, so a public copy cannot run this check)';
    if (faultsD === 0) engineRows.push(['4ad', 'No published file names another project or a private path', 'skipped', wordsLabel]);
    else engineRows.push(['4ad', 'No published file names another project or a private path', faultsD, 'the word list could not be read']);
  } else {
    engineRows.push(['4ad', 'No published file names another project or a private path', faultsD, wordsLabel]);
  }

  // 4ae. field.css and colour. A colour in it is a role (var(--color-*)), currentColor or transparent, never a literal, as in the examples
  // (4m). The whole file is read as text, comments taken out, across lines and without regard to case, every declaration of every
  // property (a colour can arrive through any), and a var() fallback counts: var(--x, #fff) has a literal in it. Every custom
  // property it reads is defined in styles.css. A property that is not a colour never has one of the words below, so a word list over
  // every property has no false positive today; a look that needs such a word elsewhere belongs in a role.
  let faultsE = 0, cssDeclarations = 0;
  const cssText = read(path.join(DS, 'field.css'));
  if (cssText === null) faultsE += engineFault('4ae', 'field.css is missing');
  else {
    const NAMED = new Set(('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse '
      + 'chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen '
      + 'darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray '
      + 'dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred '
      + 'indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey '
      + 'lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon '
      + 'mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue '
      + 'mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred '
      + 'papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna '
      + 'silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen').split(' '));
    const COLOUR_PROPS = /^(color|background|background-color|background-image|border|border-(top|right|bottom|left)(-color)?|border-color|outline|outline-color|box-shadow|text-shadow|fill|stroke|accent-color|caret-color|text-decoration|text-decoration-color|column-rule|column-rule-color)$/;
    // Comments out, line count kept.
    const noComments = cssText.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
    const lineOf = (index) => noComments.slice(0, index).split('\n').length;
    for (const m of noComments.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)) {
      if (!definedProps.has(m[1].toLowerCase())) faultsE += engineFault('4ae', `field.css:${lineOf(m.index)} reads ${m[1]}, which styles.css does not define`);
    }
    // A colour literal anywhere outside a comment: a hex, or a colour function.
    for (const m of noComments.matchAll(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\s*\(/gi)) {
      faultsE += engineFault('4ae', `field.css:${lineOf(m.index)} has a colour literal (${m[0].trim()}); a colour is a role, var(--color-*), or currentColor (GRAMMAR §3.3, check 4m)`);
    }
    // Every declaration, across lines: a named colour in any value, and the role rule for the colour-bearing properties.
    for (const m of noComments.matchAll(/([a-z-]+)\s*:\s*([^;{}]*)(?=[;}])/gi)) {
      const prop = m[1].toLowerCase();
      // The custom property names inside var() are names, not colours; what follows them (a fallback) is read.
      const value = m[2].replace(/var\(\s*--[a-z0-9-]+/gi, 'var(');
      const word = (value.toLowerCase().match(/[a-z][a-z-]*/g) || []).find((w) => NAMED.has(w));
      if (word) faultsE += engineFault('4ae', `field.css:${lineOf(m.index)} sets ${prop} with a named colour (${word}); a colour is a role, var(--color-*), or currentColor (GRAMMAR §3.3, check 4m)`);
      if (COLOUR_PROPS.test(prop) || /var\(\s*--color-/i.test(m[2])) {
        cssDeclarations++;
        for (const v of m[2].matchAll(/var\(\s*(--[a-z0-9-]+)/gi)) {
          if (!/^--(color|brand|elevation)-/i.test(v[1])) faultsE += engineFault('4ae', `field.css:${lineOf(m.index)} sets ${prop} from ${v[1]}, which is not a colour role`);
        }
      }
    }
    if (cssDeclarations === 0) faultsE += engineFault('4ae', 'check 4ae found 0 colour-bearing declarations in field.css, so it cannot have failed on anything (DECISIONS 006)');
  }
  engineRows.push(['4ae', 'field.css uses colour roles, never literals', faultsE, `${cssDeclarations} colour declaration(s)`]);

  // 4af. The two guides an agent reads are written from one source (DECISIONS 080). agent-shared.md holds the text both carry; the
  // public AGENTS.md (scripts/public_AGENTS.md) and the Design System README (design-system-readme.md) each hold a region for every
  // block. agent_guides.js writes the regions; this check regenerates both in memory and fails when a file on disk differs, when a
  // guide lacks a block or holds one the source does not, or when a placeholder is left unfilled. It also holds the CLAUDE.md source
  // to its one job, pointing at AGENTS.md.
  let faultsF = 0;
  let guidesCompared = 0;
  const guideFault = (message) => { fail(`GUIDES (4af) — ${message} (DECISIONS 080)`); return 1; };
  try {
    const guides = require(path.join(DS, 'agent_guides.js')).render();
    const scriptsHere = fs.existsSync(path.join(REPO, 'scripts'));
    for (const r of guides.results) {
      if (!r.exists) {
        if (scriptsHere || /README/.test(r.name)) faultsF += guideFault(`${r.name} is missing (${path.relative(REPO, r.file).replace(/\\/g, '/')})`);
        continue;
      }
      guidesCompared++;
      for (const p of r.problems) faultsF += guideFault(`${r.name} ${p}`);
      if (r.next !== r.current) faultsF += guideFault(`${r.name} is not what agent-shared.md produces. Edit the text in agent-shared.md, never between a guide's SHARED markers, and run node systems/vellum/build.js`);
    }
    if (guides.blockNames.length < 5) faultsF += guideFault(`agent-shared.md has ${guides.blockNames.length} block(s); a source that small cannot have compared the guides for anything`);
  } catch (e) {
    faultsF += guideFault(`agent_guides.js could not run: ${e.message}`);
  }
  const claudeSource = path.join(REPO, 'scripts', 'public_CLAUDE.md');
  if (fs.existsSync(claudeSource)) {
    const lines = strip(fs.readFileSync(claudeSource, 'utf8')).split('\n').filter((l) => l.trim());
    if (!lines.some((l) => l.trim() === '@AGENTS.md')) faultsF += guideFault('scripts/public_CLAUDE.md must hold the line @AGENTS.md; CLAUDE.md points at AGENTS.md and says nothing else of its own');
  } else if (fs.existsSync(path.join(REPO, 'scripts'))) {
    faultsF += guideFault('scripts/public_CLAUDE.md is missing; it is the source of the public CLAUDE.md');
  }
  engineRows.push(['4af', 'AGENTS.md and the export README are written from agent-shared.md; CLAUDE.md points at AGENTS.md', faultsF, `${guidesCompared} guide(s) compared`]);

  // 4ah. The tuning panel (DECISIONS 082). field-tune.js is not a look and never ships on a finished site: it opens with its provenance
  // line, is not on the list of looks or in fields/, uses colour roles in its own CSS, no page of the repository loads it, and the guide
  // says to take it out.
  {
    let faultsH = 0;
    const tuneFault = (message) => { fail(`TUNE (4ah) — ${message} (DECISIONS 082)`); return 1; };
    const tuneText = read(path.join(DS, 'field-tune.js'));
    let loaders = 0;
    if (tuneText === null) faultsH += tuneFault('field-tune.js is missing');
    else {
      if (!/^\/\/ Provenance: own\n/.test(tuneText)) faultsH += tuneFault('field-tune.js must open with "// Provenance: own" on its first line');
      if (/Provenance:\s*(closed|adapted)|Copied from/i.test(tuneText.replace(/^\/\/ Provenance: own\n/, ''))) faultsH += tuneFault('field-tune.js is marked closed or adapted somewhere; a file that ships is our own');
      // Its CSS is a template literal assigned to style.textContent: colours there are roles, never literals.
      const css = /style\.textContent = `([\s\S]*?)`;/.exec(tuneText);
      if (!css) faultsH += tuneFault('field-tune.js: the panel\'s stylesheet (style.textContent = a template literal) was not found, so its colours could not be read');
      else {
        const literal = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(/.exec(css[1]);
        if (literal) faultsH += tuneFault('field-tune.js: the panel\'s CSS has a colour literal (' + literal[0] + '); a colour is a role, var(--color-*) (GRAMMAR §3.3, check 4m)');
        if (!/var\(--color-/.test(css[1])) faultsH += tuneFault('field-tune.js: the panel\'s CSS reads no colour role, so it cannot be a Vellum sheet');
      }
    }
    const listFile = read(path.join(fieldsDir, 'list.js')) || '';
    if (/tune/i.test(listFile)) faultsH += tuneFault('fields/list.js names the tuning panel; it is not a look');
    if (fs.existsSync(path.join(fieldsDir, 'field-tune.js')) || fs.existsSync(path.join(fieldsDir, 'tune.js'))) faultsH += tuneFault('the tuning panel is in fields/, which holds the looks');
    // No page in this system or any consumer site loads it: every HTML file here, and the scripts of the examples. (The demo page in scripts/field-tests/ loads it on purpose and is outside this walk.)
    for (const file of sourceFiles) {
      if (!/\.html$/.test(file) && !(/\.js$/.test(file) && file.startsWith(EXAMPLES + path.sep))) continue;
      loaders++;
      const text = fs.readFileSync(file, 'utf8');
      if (/field-tune/i.test(text)) faultsH += tuneFault(rel(file) + ' loads or names field-tune.js; no example page ships the tuning panel, it is added while the user decides and removed after');
    }
    // The guide tells the agent when to add it, how to read the line back, and to remove it.
    const shared = read(path.join(DS, 'agent-shared.md')) || '';
    const tuneBlock = /<!-- BLOCK tune -->\n([\s\S]*?)\n<!-- \/BLOCK tune -->/.exec(shared);
    if (!tuneBlock) faultsH += tuneFault('agent-shared.md has no "tune" block, so the guide does not say how to let the user tune the page');
    else for (const [word, need] of [['field-tune.js', 'how to add it'], ['Copy settings', 'how to read the line back'], ['Remove it', 'to remove it before the site is finished']]) {
      if (!tuneBlock[1].includes(word)) faultsH += tuneFault('the guide\'s "tune" block does not say ' + need + ' (it never mentions "' + word + '")');
    }
    if (!/Do not ship the tuning panel/.test(shared)) faultsH += tuneFault('agent-shared.md\'s "do not" list does not forbid shipping the tuning panel');
    if (loaders < 10) faultsH += tuneFault('check 4ah read only ' + loaders + ' page(s) for a loader; there are far more, so it cannot have failed on anything (DECISIONS 006)');
    engineRows.push(['4ah', 'The tuning panel is not a look, is ours, uses colour roles, is loaded by no example page, and the guide says to remove it', faultsH, `${loaders} page(s) read`]);
  }

  for (const [id, invariant, faults, detail] of engineRows) {
    grammarRows.push(`| ${id} | ${invariant} | ${faults === 'skipped' ? '**skipped**' : faults === 0 ? 'pass' : '**' + faults + '**'} | ${detail} |`);
  }
}

out.push('| Rule | Invariant | Result | Detail |');
out.push('| :--- | :--- | :--- | :--- |');
out.push(...grammarRows);
out.push('');

/* ============================================ 7. CONVENTION =============== */

out.push('## 7. Convention\n');
// Every declared name, collected permissively. definedProps only admits [a-z0-9-], so
// --colorPrimary and --color_primary were never collected and this check could not fail
// on the names it exists to reject. Same sources as definedProps.
const declaredNames = new Set();
for (const text of [css, ...implFiles.filter((f) => /\.(html|css)$/.test(f)).map((f) => fs.readFileSync(f, 'utf8'))]) {
  for (const m of text.matchAll(/^\s*(--[^\s:;{}()]+)\s*:/gm)) declaredNames.add(m[1]);
}
if (declaredNames.size === 0) fail('CONVENTION — the kebab-case check collected 0 custom property declarations, so it could not have failed on anything (DECISIONS 006)');
const badCase = [...declaredNames].filter((n) => !/^--[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(n));
for (const n of badCase) fail(`Custom property is not kebab-case: ${n}`);

// Every emitted property must be recoverable from a token path.
// Must mirror the emission filter in build.js, or a legitimately emitted token
// reads as an untracked one.
const derivable = new Set([...Object.keys(flat).filter((p) => p.startsWith('semantic.') || /^primitive\.color\./.test(p))].map(cssName));
const undeclared = [...definedProps].filter((n) => !derivable.has(n) && !RUNTIME_PROPS.has(n) && !consumerProps.has(n));
for (const n of undeclared) warn(`Custom property ${n} is defined in styles.css but has no token path in tokens.json`);

out.push(`| Check | Result |`);
out.push(`| :--- | :--- |`);
out.push(`| Custom properties are kebab-case | ${badCase.length === 0 ? 'pass' : '**' + badCase.length + ' violations**'} |`);
out.push(`| Every property maps to a token path | ${undeclared.length === 0 ? 'pass' : undeclared.length + ' unmapped'} |`);
out.push(`| Every semantic token is emitted to CSS | ${notEmitted.length === 0 ? 'pass' : '**' + notEmitted.length + ' not emitted**'} |`);
if (undeclared.length) out.push(`\nUnmapped: ${undeclared.map((n) => '`' + n + '`').join(', ')}\n`);
else out.push('');

/* ============================================ WRITE ======================= */

const stamp = new Date().toISOString().slice(0, 10);
const header = [
  '# Vellum — Verification Report',
  '',
  `Generated by \`validate_system.js\` on ${stamp}. Do not edit by hand.`,
  '',
  `**Result: ${errors.length === 0 ? 'PASS' : 'FAIL'}** — ${errors.length} error(s), ${warnings.length} warning(s).`,
  '',
];

if (errors.length) {
  header.push('### Errors', '');
  errors.forEach((e) => header.push(`- ${e}`));
  header.push('');
}
if (warnings.length) {
  header.push('### Warnings', '');
  warnings.forEach((w) => header.push(`- ${w}`));
  header.push('');
}
header.push('---', '');

const writeReport = !process.argv.includes('--no-report');
if (writeReport) fs.writeFileSync(reportPath, header.concat(out).join('\n'), 'utf8');

/* ============================================ CONSOLE ===================== */

console.log('=== Vellum: system validation ===');
console.log(`  cards            ${manifest.cards.length}`);
console.log(`  consumer sites   ${new Set(implFiles.map((f) => path.relative(f.startsWith(IMPLEMENTATIONS) ? IMPLEMENTATIONS : EXAMPLES, f).split(path.sep)[0])).size} (held to the same grammar)`);
console.log(`  examples         ${manifest.examples.length}`);
console.log(`  semantic roles   ${semanticPaths.length} (${dualCount} dual-mode)`);
console.log(`  properties       ${definedProps.size} defined, ${usedBy.size} referenced`);
console.log(`  undefined refs   ${missing.length}`);
console.log(`  orphaned roles   ${orphanRole.length + deadOnlyRoles.length}  (+${orphanScale.length} scale, ${orphanReference.length} reference, ${orphanSeed.length} seed — all expected)`);
console.log(`  manifest drift   ${driftRows.length}`);
console.log(`  retired names    ${nameHits.length}`);
console.log(`  -> ${rel(reportPath)}${writeReport ? '' : '  (not written: --no-report)'}`);
console.log('');

if (errors.length) {
  console.error(`\x1b[31m✖ VALIDATION FAILED — ${errors.length} error(s), ${warnings.length} warning(s)\x1b[0m`);
  errors.slice(0, 25).forEach((e) => console.error('  ' + e));
  if (errors.length > 25) console.error(`  ... and ${errors.length - 25} more (see VERIFICATION.md)`);
  process.exit(1);
}
console.log(`\x1b[32m✔ VALIDATION PASSED — 0 errors, ${warnings.length} warning(s)\x1b[0m`);
warnings.forEach((w) => console.log('  ⚠ ' + w));
