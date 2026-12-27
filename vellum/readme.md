# Vellum — System Bundle

**Author**: Jonathan Hockaday
**License**: MPL-2.0
**Version**: 1.0.0-RC15

Swiss International Typographic Style, translucent vellum layering, and Dieter Rams functionalism, in
light and dark modes.

This is a **toolkit, not a template.** It encodes an invariant grammar — type discipline,
pill logic, elevation, sheet rules, colour-role semantics — separately from the choices any
one project makes. Two sites built from it should look nothing alike and still read as the
same system.

---

## Layout

```
vellum/
├── build.js               # Generates everything below marked (generated)
├── validate_system.js     # Measures the system, writes VERIFICATION.md, exits non-zero on failure
├── derive_ramp.js         # Derives a nine-rung ramp from a brand colour (GRAMMAR §3.4)
├── lamp_strength.js       # The --lamp-strength a page with its own lamps sets (DECISIONS 093); its numbers are generated
├── field_fit.js           # The engine's palette fit, for Node and for a page (S5 of the colour unification); copied verbatim from field.js by the build
├── palette_lamps.js       # The plain lamps' pair of CSS rules for a palette (S8, DECISIONS 110); Node tool, and the panel's code in a page (S10d, DECISIONS 112); uses field_fit.js and lamp_strength.js, and carries a generated copy of the window hold
│
├── styles.css             # Token block (generated) + hand-written component CSS
├── field.js, field.css    # The background engine (optional); the CSS lamps are its fallback
├── field-tune.js          # The tuning panel: added while a user decides, never shipped (DECISIONS 082)
├── palettes.js            # The panel's palette library, colours only; loaded when its "More..." is opened (DECISIONS 086)
├── fields/                # One file per look (drift, flow) and list.js, the one list of shipped looks
├── tokens.generated.js    # (generated) Token values as data, for the doc cards
├── _ds_manifest.json      # (generated) Card index, from the @dsCard markers
├── index.html             # Workbench — sidebar (generated)
├── VERIFICATION.md        # (generated) Evidence report (repository only; not in the public copy)
│
├── theme.json             # Theme summary for host tooling (checked against the tokens, rule 4r)
├── thumbnail.html         # Cover card
│
├── foundations/           # 11 cards — grammar, colour, type, sheets, spacing, icons,
│                          #   wayfinding, anti-patterns, specimen, states, print
├── components/            # 7 cards — buttons, console, cards, navigation, forms,
│                          #   tables, dialogs
└── examples/              # 7 examples to check output against — landing, dashboard, deck, pitch deck, spec sheet, Field Notes, store
```

`verify.html` and `VERIFICATION.md` are not in the public copy. `build.js` and `validate_system.js` are, for anyone changing Vellum;
`agent-shared.md`, `agent_guides.js` and `design-system-readme.md` are the sources of the guides that those two read. None of these is part of a synced design-system project, which carries the cards, the examples,
`styles.css`, `derive_ramp.js` and the four specification files below.
`export_design_system.js` lays those out as Claude's Design System format. That export has its
own README, written for someone using Vellum without this repository.

The specification lives one level up in [`../spec/`](../spec/):

| File | Holds |
| :--- | :--- |
| [`tokens.json`](../spec/tokens.json) | **The single source of truth.** W3C DTCG, two layers, both modes |
| [`GRAMMAR.md`](../spec/GRAMMAR.md) | Constants vs. variables — what every artifact must obey, what each project chooses |
| [`DESIGN.md`](../spec/DESIGN.md) | Component anatomy, rationale, print translation, anti-patterns |
| [`PROMPT_TEMPLATE.md`](../spec/PROMPT_TEMPLATE.md) | AI prompt scaffolds |

---

## One source for every value

`tokens.json` is the only place a value is set. `build.js` derives from it:

```
spec/tokens.json ──┬──> styles.css        (the :root and [data-theme="dark"] block)
                   └──> tokens.generated.js  (the same values as data)

@dsCard markers ───┬──> _ds_manifest.json  (the card index)
                   └──> index.html          (the workbench sidebar)
```

The foundation cards that show values import `tokens.generated.js` and render swatches,
scales, and tables from it, so those values and the stylesheet cannot disagree. Two files
restate some values by hand, `theme.json` and the spec sheet example's token table; the
validator compares both to `tokens.json` (rules 4r and 4h).

**After editing `tokens.json`, or any `@dsCard` / `@dsExample` marker:**

```bash
node build.js && node validate_system.js
```

Hand-written component CSS lives below the `GENERATED:TOKENS:END` marker in `styles.css`
and is never touched by the build.

**Adding a brand colour to a project:**

```bash
node derive_ramp.js "#0F62FE" --css --name brand-1
```

Declare each brand colour as `--brand-1`, `--brand-2` and so on, exactly as given; it is not
rounded to a rung. Hand each hex to the script: it walks the nine L\* rungs at that hue and
prints that colour's steps, `--color-brand-1-100` to `-900`. Then light the lamps from the
palette, per mode: each lamp is a colour and an opacity, `--lamp-a-color: var(--brand-1);
--lamp-a-opacity: 0.3;`, set in `:root, [data-theme="light"]` and again in `[data-theme="dark"]` (GRAMMAR §3.5, DECISIONS 089).
The page holds one empty `<div class="light-table"></div>`; the stylesheet paints the lamps on
it, so nothing else goes in it or beneath it.

A page that sets a brand colour but leaves the lamps unset gets them from its own colours, never Vellum's: the engine fills them when it
loads (DECISIONS 118), and in light turns them down where grey text would fall under its contrast (119). With one brand colour it adds the
two close to it; `BRAND_FILL` in `field.js`, set to `'repeat'`, repeats the one colour instead. A lamp the page sets is never touched. With
scripts off, the plain lamps there still show Vellum's colours, so set the lamps yourself.

`--json` emits a `tokens.json` fragment, `--verify` diffs
the shipped ramps against the rule, and `--status <name>` prints a status declaration (GRAMMAR
§3.9). Without Node, load `derive_ramp.js` in a page: it exposes the same functions as
`window.VellumRamp`, including `deriveRamp(hex)` and `deriveStatus(hex)`.

---

## Core invariants

The full set is [`GRAMMAR.md`](../spec/GRAMMAR.md) §2. The ones broken most often:

1. **Status colours are state, not brand.** Buttons are monochrome ink that inverts across
   modes, except the one main call-to-action of a page, which takes the brand colour. The five status colours (red, amber, emerald, cyan, purple) report live
   state only — never a button fill, never a headline. A project may recolour them within
   limits and add its own (GRAMMAR §3.9).
2. **A capsule is a button.** A category is a plain mono label; a state is a status dot
   beside its word.
3. **Hover is quiet.** Lift 2px; in light mode the edge brightens too. Never a glow.
4. **The elevation ladder is fixed.** Rungs may be skipped, never reordered. A cavity is a
   hole, not a pane: opaque and unblurred.
5. **Monospace is always uppercase.**
6. **Focus is monochrome** and always visible.

And the one that makes this a system rather than a skin: **there is no required page
shape.** Layout, section count, and composition are per-project. The landing example's
nine-section structure is documented as [that example's anatomy](./examples/landing/ANATOMY.md),
not as a rule.

---

## The background engine

The page background is the lamps: soft coloured light on the plain canvas, in CSS alone (`styles.css`). On top of that
sits an optional engine that draws the same light on a canvas with WebGL, so it can move, take a brand's colours and
follow the lightness window of the lamps (L* 88 in light, L* 20 in dark). **Drift** is the default look: it draws
Vellum's own lamps, to within a code value of the CSS (the source repository measures it), with one to five lamps
lit in a mode (lamps A to E). **Flow** blends two to ten colours of the page's own choosing; on the page's own colours it
takes the canvas and every lit lamp's peak (up to six colours). With `data-field-palette`, every look draws the palette's colours, fitted to each mode: Drift lights one lamp per colour, up to five; one palette serves both modes. The CSS lamps are the fallback: they are what a page shows with no script, no
WebGL, a failed draw or a lost context. In print there are none. A page needs no code of its own:

```html
<link rel="stylesheet" href="field.css" />
<div class="light-table" data-field="drift"></div>
<script src="field.js"></script>
<script src="fields/drift.js"></script>
```

Paths are as seen from the page; `field.css`, `field.js` and `fields/` sit beside `styles.css`. A page that uses Flow also
loads `fields/flow.js`. `fields/list.js` is the one list of the shipped looks (the first is the default); nothing in a
page needs it, and the validator, the export and the tools read it. Every engine file opens with `Provenance: own` (check
4ac) except `palettes.js`, whose colours were collected and which says so, and none names another project (4ad).

### Settings as attributes

Every setting is an attribute of the `.light-table`, read when the page loads and again whenever one changes. Names are
`data-field-` and the setting in kebab case. A style's own options use the same scheme.

| Attribute | Value | Default | Does |
| :--- | :--- | :--- | :--- |
| `data-field` | a name from `fields/list.js`, or one an added look in `fields/extra/` registers | none (the CSS lamps) | which look draws. Taking it away returns the plain lamps |
| `data-field-strength` | 0 to 2 | 1 in the mode the page was built in; the other mode automatic (below) | colour: one dial. 0 is the plain canvas, 1 the full look, above 1 more colour at the same lightness. On a supplied palette the soft fit holds at every strength (below) |
| `data-field-speed` | 0 to 1 | 0.35 | how fast the light moves, in every look (Drift, Flow and an added look); 0 stops it |
| `data-field-palette` | 2 to 10 CSS colours, comma separated | none: the page's own lamps | the colours every look draws, fitted to each mode; one palette for light and dark. Drift lights one lamp per colour, up to five; Flow blends all ten. Hex, `rgb()`, `hsl()`, `oklch()`, names and `var(--role)` all work, in any mixture (`palette_lamps.js` takes hex) |
| `data-field-canvas-share` | 0 to 1 | 0.7 light, 0.85 dark | how much of Flow stays the plain canvas |
| `data-field-sheet-tint` | bare (0.10) or 0 to 1 | 0 (off) | how far the cards and the navigation lean toward the palette's most colourful colour. Write the attribute with no value (or `sheetTint: true` in JavaScript) for 0.10; 0 turns it off |
| `data-field-motion` | `still` | moving | one still frame, no movement |
| `data-field-pause-button` | present or absent | absent (no button) | shows a "Pause background" button in the corner while the background moves (DECISIONS 099). In JavaScript, the option `pauseButton: true`. Reduced motion stills the background with or without it |
| `data-field-built-in` | `light` or `dark` | `light` | the mode the page was designed in; the other mode's strength follows it (below). In JavaScript, the option `builtIn` |

**Per mode.** Strength, canvas share and sheet tint also come in `-light` and `-dark` forms:
`data-field-strength-dark="0.4"` changes dark mode and leaves light alone. The plain form sets both modes, and the form for a
mode wins over it. In JavaScript the same is `{ light, dark }`: `VellumField.mount(table, { strength: { dark: 0.4 } })` and
`controller.setOption('strength', { dark: 0.4 })`. A single number still sets both modes.

**Who wins.** A value the page gave in JavaScript, then the attribute, then the look's own default. `setOption(name, null)`
hands the setting back to the attribute. An invalid value is ignored (an invalid `-dark` or `-light` form falls back to the plain attribute, then to the default), and a
number outside its range is held to it.

**One dial (DECISIONS 086, 087, 088).** Strength is the one control for how much colour there is. A supplied palette is held to no more OKLab chroma than the most colourful lit lamp of Vellum's own theme: one fixed number
per mode, 0.048 in light and 0.050 in dark, written by the build from the lamps in `tokens.json` and the same on every page, so a page with
faint lamps does not mute a palette more than Vellum's own page would. That hold does not move with the dial: the stops are the same at every
strength. Up to strength 1 the colour fades in from the canvas. From 1 to 2 it gets the vivid boost, more chroma at the same lightness
(up to 2.5 times at strength 2, as far as sRGB allows), which is what the page's own colours get too. The lightness window and the guard hold
at every value of the dial; a colour's own strength above 1 opens the guard (`windowGuardOpen`, DECISIONS 107), and the sheet tint does not move with the dial. `controller.fitInfo` reports `cap` (the soft cap in force).

**The automatic strength (DECISIONS 090, 093).** The same colour reads three to five times stronger on a near-black canvas, so
the two modes are not drawn at the same strength. A page is built in light unless the table says `data-field-built-in="dark"`
(`builtIn: 'dark'` in JavaScript); Vellum's own pages are built in light. The built-in mode is drawn at its own strength (1, or what
the page sets), and the engine works out the other mode's, for every look: the frame draws a tiny hidden picture of the style in each
mode (32 by 20 pixels, six moments, one after the other on the style's own context, and read back), measures how far its pixels are
from that mode's canvas (the mean OKLab a, b distance, M), and picks the strength at which M_dark is 0.54 times M_light for a lamp look
(Drift) and 0.32 times for a palette look (Flow). A lamp look
is measured with its lamps placed in a fixed 1440 x 900 frame, so the pick is the same at every window size. Dark, following light,
is held between a floor of 0.3 and a ceiling of 1; light, following dark, between 0.3 and 2 (when light at 1 falls short it is drawn
once more at 2). On a dark-built page with a Flow palette, if light at 2 with the normal fit still falls under 0.75 of dark's target,
light refits with `soft` (deeper fitted colours inside the light window, same canvas share) and solves light's strength again; palettes
that already match closely are untouched (`controller.fitInfo.deeper` reports whether deeper colours are in use and why not). The pick is rounded to 0.05. The rule, `{ eye: 0.32, floor: 0.3, ceiling: 1 }`, is `autoRule` in `field.js`, with
`autoLampEye`, 0.54, in place of `eye` for lamp looks (DECISIONS 097); a look may declare `auto: { eye, floor, ceiling }` to differ, or `auto: false` to draw its fixed numbers. It is
measured when the palette, a mode's colours or lamps, the built-in mode's strength, the fit, the canvas share, the seed or
the look's options change, never per frame and never on a resize, and kept under a key of everything it depends on. It is reported by
`controller.fitInfo.autoStrength` (until 093 `darkStrength`), always the same keys:
`{ mode, value, auto, picked, floor, ceiling, target, measured, reason, ms, runs }` (`mode` is the mode that follows, `value` is what
it draws at, `auto` is true while that is the pick, `picked` is the pick itself, `target` is `eye` times (or, for light, 1 / `eye`
times) the built-in mode's measure, `measured` is the following mode's measure at strength 1, `reason` says why there is no pick
or why it is not the pick, `ms` is the last measuring's draws and read-backs only, and `runs` how many times it has drawn). A strength
for the following mode from the page (single or per mode), from `setOption` or from the tuning panel wins over the pick, and
`setOption('strength', null)` hands it back. While it is set the pick is not used, so **nothing is measured** (`picked` is null
and `reason` says so); it is measured again when the setting is taken away.

**Too little to measure, and too slow.** Below a cut-off there is nothing to match, and the engine does not guess. Flow keeps
090's: a built-in measure under 0.005 holds the floor. A lamp look lights only part of the page, so a quiet lamp set measures well
under that; its cut-off is where the 8-bit 32 x 20 reading turns to noise, 0.0015 in light and 0.002 in dark (about one code step
from the canvas; measured by the engine tests in the source repository), and under it, or when the following picture at full strength is
under its own cut-off and the target is too, the lamp look keeps the page's own `--lamp-strength` (1 when the page sets none). Two
measurings in a row that take more than 100 ms (a software renderer: half a second or more on the main thread, against 3 to 10 ms on
a GPU; the first measuring after a context is created is not counted) make the field stop measuring on that page: from then on Flow
holds the floor (0.3) and a lamp look the page's `--lamp-strength`, and `reason` says why (DECISIONS 090, fix round; 093).
`VellumField.measureBudget` is that number of ms (100); it is for tests and diagnostics, not for pages, and `Infinity` never stops.
The page's other mode is read by a hidden element that carries the other `data-theme`, put inside the table and removed again: the
engine never writes the page's own `data-theme`. Light must therefore have a selector, which is why the stylesheet has a
`[data-theme="light"]` block and a site writes its light lamps and canvas on `:root, [data-theme="light"]` (DECISIONS 089). A page
whose dark does not come from `data-theme`, or a picture that cannot be measured, gets the fixed numbers instead (Flow: 0.55 on the
page's own colours, 0.3 on a palette, in `fields/flow.js`; a lamp look: the page's `--lamp-strength`) and `reason` says so. Each look keeps its own eye (DECISIONS 109): on one palette Drift and Flow can pick different dark strengths, and the panel keeps a dark strength the user set through a look switch.

**The plain lamps follow it: `--lamp-strength`.** The CSS lamps show before the engine starts and wherever it cannot run, so they
take the same number: `--lamp-strength`, per mode, multiplies every lamp's opacity, held to 0 to 1 in the CSS. The build works it
out for Vellum's own lamps from `tokens.json` with the engine's rule (light 1, dark 0.55 today) and writes it into `styles.css`.
A page that lights its own lamps sets its own; `lamp_strength.js` prints it (`node lamp_strength.js --light "#0F62FE 0.2, #8A3FFC
0.15, off" --dark "#0F62FE 0.24, #8A3FFC 0.2, off"`, or `window.VellumLampStrength` in a page), and check 4aj holds every page in the
repository that lights its own lamps to within 0.05 of it. A page with `data-field-palette` takes its plain lamps and their `--lamp-strength` from `palette_lamps.js` (DECISIONS 110): one pair of rules marked `--lamp-set: palette`, the same in every look, its dark number Drift's automatic one (109). The tool holds the pair inside the lightness window, lowering a lamp's opacity 0.01 at a time where overlapping lamps would leave it (libraries 457 and 578 of 596); check 4ak works every marked pair out again and fails one that is off. The tuning panel writes the same pair live (112) and Copy settings carries it (113). Flow on the page's own colours sets its own `--lamp-strength` in the mode that follows, 1 to keep the lamps as written (4aj); on a dark-built page, 4aj also holds the built-in mode at 1 (or the page's own strength there, at most 1). The engine reads `--lamp-strength` only as the fallback above; it never multiplies by it.

**A palette that is not valid** (fewer than two colours, more than ten, an entry the browser does not read as a colour, or a
fully transparent one) is treated as none: Drift draws the page's own lamps and Flow the page's own colours, and the engine warns once. One colour is not valid. A lamp look draws colours 1 to 5 (1 to 3 without lamps D and E) and warns once that the rest are not drawn (the leads' choice).

**The tuning panel's palettes (DECISIONS 111, 117).** From top to bottom the panel has the look, the Light and Dark switch, the colour
strengths, the speed, card tint, a slider per colour or lamp with the grey-text note under them, the palette's colours, the palettes to try,
and "Copy settings" with "Reset all". In every look it offers palettes made from the brand colours the page sets (`--brand-1` to `--brand-5`),
and only those; Vellum's own never fill the gaps:

- shades of the main colour: its ramp's steps 100 and 300, the colour itself, and step 800, light to deep, as four shades of one green;
- the main colour with a warmer and a cooler neighbour: the same OKLab lightness and chroma, the hue turned 25 degrees toward orange and away from it;
- the first two brand colours together, with the note "Opposite colours go a little grey where they meet." when their OKLCH hues are more
  than 120 degrees apart: advice, not a block;
- all the brand colours together, "All brand colours".

A palette that repeats another is offered once, and a palette needs two colours, so a page with one brand colour, such as the store, gets the
first two. A brand colour counts as the page's when it differs from Vellum's own for that number, or when anything but Vellum's own rule declares it.
It may be set on the root, the body or `.light-table`; `:root` is the place to use.
"The page's lamps" takes the palette away. On a page that carries its own lamp pair, the panel says that "The page's lamps" are that pair: it
cannot remove the page's CSS.

Clicking a palette keeps the look and applies it live; "Copy settings" carries it, whichever look is showing. The panel also lists the
palette's colours to add, change and remove: two to ten in Flow, two to five in Drift. A longer palette made in Flow stays when Drift is
chosen, and the panel says "Drift draws the first 5 colours."

A page on Vellum's own brand colours is offered Vellum's palettes only when the panel can read Vellum's stylesheet: open it over http, not from disk, with
`styles.css` on the same server. Otherwise it offers only "The page's lamps".

While the page is on Vellum's own brand colours, "More…" opens a scrolling grid of 596 swatches from `palettes.js` (no names; about 35 KB,
fetched only when it is opened). In Drift the ones with more than five colours are greyed out. A page with brand colours of its own, such as
the store, has no "More…". A palette picked there is the page's palette (`data-field-palette`), not its brand colours.

**Each lamp's own strength (DECISIONS 104, 107, 108).** `--lamp-a-strength` to `--lamp-e-strength`, per mode, 0 to 2, default 1, multiply one lamp
each, in every look: the plain lamps, a lamp look, and a palette look's colours, where `--lamp-a-strength` is colour 1's (colours 1 to 5; 6 to 10 have none). They sit on top of the automatic strength and it does not measure them, so turning
one lamp up or down leaves the other lamps' strengths, the other mode and the pick as they were. Two things read from the drawn picture can move with it: the sheet tint, when card tint is on and leans toward that colour, and the grey-text note. Below 1 a colour fades toward the canvas; above 1 it goes deeper, `canvas + strength x (colour - canvas)` per sRGB channel, and may pass the lightness window (owner, 2026-12-12). The panel shows one slider per colour ("Each colour") or per lit lamp ("Each lamp"), in every look, and says when grey text on the canvas would fall under 4.5:1 (108).
"Copy settings" adds the CSS after the line, both modes for every lamp that was moved. Paste it after the page's own blocks, replacing everything an earlier Copy settings or the tool put there:

```css
:root, [data-theme="light"] { --lamp-a-strength: 1; }
@media screen {
  [data-theme="dark"] { --lamp-a-strength: 0.7; }
}
```

`controller.settings.lampStrengths` reports the five values in effect for the mode in view.

`controller.settings` reports what is in effect now (the mode, strength, speed, canvas share, sheet tint, palette
and the look's options). `VellumField.mount(table)` returns the controller of a table that is already mounted.

### Adding a look

**To your own copy.** Put the file in `fields/extra/` (make the folder), load it after `field.js`, and name it in `data-field`. That is
all: the validator leaves the folder alone, the tuning panel gives the look a button, and the look gets everything the frame
gives Drift and Flow. Use this for a look you wrote, or one that somebody gave you. A look moves only with `t`, which the engine drives by
`data-field-speed` for every look: do not declare a speed of your own (options named `speed`, `pace`, `tempo`, `rate` or `velocity` are refused).

**What a look may draw.** A look declares `kind: 'lamp'` or `kind: 'palette'` and draws only the colours the engine hands it: lamp weights (a lamp look: colours 1 to 3, or 1 to 5 with `lamps: 5`) or a mix of the given stops, `fieldStop[]` (a palette look). It adds no colour and no clock of its own. The engine has already fitted the page's palette to the mode, moved each colour to canvas + strength x (colour - canvas), and drives `t` by speed, so a palette, a colour's strength and speed mean the same in the new look as in every other. Its automatic dark strength comes from the frame's rule for its kind (eye 0.54 for a lamp look, 0.32 for a palette look) unless it declares `auto`, and each look keeps its own match (DECISIONS 109). `strength-contract-checks.mjs` holds every registered look to this, and `extra-look-checks.mjs` a look from outside.

**To Vellum itself.** One new file and one new line. The file registers itself (`fields/ember.js`, opening with `// Provenance: own`, then
`VellumField.register({ name: 'ember', ... })`), and `fields/list.js` gains `'ember'`. The frame gives the new look sheet tint,
the strength dial, the palette, each colour's strength, the automatic strength, the lightness window, the per-mode settings, the attributes and the fallback. The validator fails if the
list and the folder disagree, if a file registers another name than its own, or if a file has no provenance line.

## Verification

`validate_system.js` produces evidence rather than assertions. It writes
`VERIFICATION.md`, in the source repository, with:

1. **Structure** — every card and example exists and is marked
2. **Token coverage** — every role with its light and dark value; a blank cell fails
3. **Reference integrity** — nothing used-but-undefined; unused tokens classified as scale
   (expected) or role (a defect)
4. **Drift** — `tokens.json` ↔ `styles.css` ↔ `_ds_manifest.json` ↔ `@dsCard` ↔ sidebar
5. **Naming** — no retired name survives anywhere
6. **Convention** — kebab-case properties, each derivable from a token path

---

## Using Vellum

Vellum is licensed under the Mozilla Public License 2.0 (see `LICENSE` at the repository root). You may use it in your own
work, including commercial work. If you change Vellum's own files and distribute them, publish
those changes under the same licence. Your own pages and code stay yours.

Two requests. Neither is a condition of the licence:

- **Credit it.** A line such as "Built with Vellum by Jonathan Hockaday", with a link, is
  appreciated.
- **Tell us what you built.** Open an issue at <https://github.com/LoopRook/vellum/issues> with a
  link, so it can be shown alongside the system.


© 2026 Jonathan Hockaday · Licensed under MPL-2.0.
