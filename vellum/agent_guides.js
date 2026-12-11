#!/usr/bin/env node
'use strict';
/*
 * The two guides an AI agent reads, written from one source (DECISIONS 080).
 *
 * agent-shared.md holds the text the guides share: the page skeleton, the light/dark toggle, brand colours and the lamps, the colour
 * formats, "emulate this site", the engine and its attributes, the word table, and what not to do. Each guide holds a marked region
 * for every block, and this file rewrites the region from the source:
 *
 *   scripts/public_AGENTS.md                  -> AGENTS.md of the public repository (build_public_copy.js)
 *   systems/vellum/design-system-readme.md    -> README.md of the Design System export (export_design_system.js)
 *
 * A region looks like this, each marker an HTML comment on a line of its own:
 *   SHARED:word-table ... text ... /SHARED:word-table
 *
 * The two guides lay their files out differently, so the source carries four placeholders, {{CSS}}, {{ENGINE}}, {{RAMP}} and {{LAMPS}}, filled
 * per guide below. Nothing else differs: that is the point.
 *
 * Why generated rather than only checked: a text that is written once cannot disagree with itself. Check 4af in validate_system.js
 * regenerates both guides in memory and fails when a file on disk is not what this produces, when a guide lacks a block, and when a
 * placeholder is left unfilled. build.js writes them, as it writes styles.css.
 *
 *   node systems/vellum/agent_guides.js            write both guides
 *   node systems/vellum/agent_guides.js --check    write nothing; exit 1 if either guide is stale
 */
const fs = require('fs');
const path = require('path');

const DS = __dirname;
// The repository root, or the download's root: in a public copy the system sits in <download>/vellum (DECISIONS 096).
const REPO = path.basename(path.dirname(DS)) === 'systems' && fs.existsSync(path.join(path.dirname(DS), 'spec')) ? path.resolve(DS, '..', '..') : path.resolve(DS, '..');
const SOURCE = path.join(DS, 'agent-shared.md');
const TARGETS = [
  {
    name: 'AGENTS.md (public copy)',
    file: path.join(REPO, 'scripts', 'public_AGENTS.md'),
    vars: { CSS: '../vellum/styles.css', ENGINE: '../vellum/', ENGINE_DIR: 'vellum/', RAMP: 'vellum/derive_ramp.js', LAMPS: 'vellum/lamp_strength.js' },
  },
  {
    name: 'README.md (Design System export)',
    file: path.join(DS, 'design-system-readme.md'),
    vars: { CSS: 'components/bundle.css', ENGINE: 'tools/', ENGINE_DIR: 'tools/', RAMP: 'tools/derive_ramp.js', LAMPS: 'tools/lamp_strength.js' },
  },
];

const LF = (t) => t.replace(/\r\n/g, '\n');

function blocks(text) {
  const out = new Map();
  const re = /<!-- BLOCK ([a-z-]+) -->\n([\s\S]*?)\n<!-- \/BLOCK \1 -->/g;
  let m;
  while ((m = re.exec(text))) {
    if (out.has(m[1])) throw new Error(`agent-shared.md has the block "${m[1]}" twice`);
    out.set(m[1], m[2]);
  }
  return out;
}

const regionRe = /(<!-- SHARED:([a-z-]+) -->\n)([\s\S]*?)(\n?<!-- \/SHARED:\2 -->)/g;

/** The regions a guide holds, by name, as written in the file. */
function regionsOf(text) {
  const out = new Map();
  let m;
  const re = new RegExp(regionRe.source, 'g');
  while ((m = re.exec(text))) out.set(m[2], m[3]);
  return out;
}

function fill(block, vars) {
  return block.replace(/\{\{([A-Z_]+)\}\}/g, (all, k) => {
    if (!(k in vars)) throw new Error(`the placeholder ${all} has no value`);
    return vars[k];
  });
}

/** What each guide should hold. Returns [{ name, file, exists, current, next, problems }]. */
function render() {
  const source = LF(fs.readFileSync(SOURCE, 'utf8'));
  const shared = blocks(source);
  const results = [];
  for (const t of TARGETS) {
    const r = { name: t.name, file: t.file, exists: fs.existsSync(t.file), problems: [], current: null, next: null };
    results.push(r);
    if (!r.exists) continue;
    const raw = fs.readFileSync(t.file, 'utf8');
    const crlf = raw.includes('\r\n');
    r.current = raw;
    const text = LF(raw);
    const held = regionsOf(text);
    for (const name of shared.keys()) {
      if (!held.has(name)) r.problems.push(`has no SHARED:${name} region`);
    }
    for (const name of held.keys()) {
      if (!shared.has(name)) r.problems.push(`has a SHARED:${name} region that agent-shared.md has no block for`);
    }
    const re = new RegExp(regionRe.source, 'g');
    let next = text.replace(re, (all, open, name) => (shared.has(name) ? open + fill(shared.get(name), t.vars) + '\n' + `<!-- /SHARED:${name} -->` : all));
    if (/\{\{[A-Z]+\}\}/.test(next)) r.problems.push('still holds a {{PLACEHOLDER}}');
    if (crlf) next = next.replace(/\n/g, '\r\n');
    r.next = next;
  }
  return { results, blockNames: [...shared.keys()] };
}

function write() {
  const { results } = render();
  for (const r of results) {
    if (!r.exists) continue;
    if (r.problems.length) throw new Error(`${r.name}: ${r.problems.join('; ')}`);
    if (r.next !== r.current) fs.writeFileSync(r.file, r.next, 'utf8');
  }
  return results;
}

module.exports = { render, write, blocks, regionsOf, fill, TARGETS, SOURCE };

if (require.main === module) {
  if (process.argv.includes('--check')) {
    const { results } = render();
    let bad = 0;
    for (const r of results) {
      if (!r.exists) { console.log(`skipped  ${r.name}: ${path.relative(process.cwd(), r.file)} is not here`); continue; }
      const stale = r.next !== r.current;
      if (r.problems.length || stale) { bad++; console.error(`stale    ${r.name}${r.problems.length ? ': ' + r.problems.join('; ') : ''}`); }
      else console.log(`current  ${r.name}`);
    }
    process.exit(bad ? 1 : 0);
  }
  for (const r of write()) console.log(`${r.exists ? 'wrote' : 'skipped'}  ${r.name}`);
}
