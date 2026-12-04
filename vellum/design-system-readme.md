<!-- This is the README of Vellum's Design System export, not of this folder.
     export_design_system.js copies it to dist/design-system/project/README.md, without this
     comment, and puts the generated index where GENERATED:INDEX stands. Every path below is a
     path in that export, which is laid out differently from this repository; check 4t-export
     fails a path the export does not carry. The repository's own README is readme.md.
     DECISIONS 072. -->
Vellum is a design system in plain HTML and CSS: one stylesheet, no component library, light and dark modes. Content sits on translucent sheets laid over a light table, which is lit from behind by soft coloured lamps. Swiss type carries the hierarchy, and colour reports state.

Every page is built the same way: load one stylesheet, put the light table at the back, write your markup with Vellum's classes on top of it. This README says how. The rules behind it are in [GRAMMAR.md](GRAMMAR.md); component anatomy is in [DESIGN.md](DESIGN.md).

GRAMMAR.md, DESIGN.md and PROMPT_TEMPLATE.md are the repository's own rules, copied as they are, so they speak of its layout. Where they say styles.css, use `components/bundle.css`; where they say tokens.json, the full source is `spec/vellum.tokens.json`; derive_ramp.js is `tools/derive_ramp.js`. The build, the validator, verify.html and DECISIONS.md they cite belong to the repository and are not here. So where they say "the build fails" something, nothing fails on your page: the rule still holds, and keeping it is up to you. GRAMMAR §4 is the list to check a finished page against.

## Consuming this system

Namespace: `Vellum`. There is no JavaScript bundle and no global object to mount. Every part is markup with classes from `components/bundle.css`.

**On an ordinary page**, load one file:

```html
<link rel="stylesheet" href="components/bundle.css">
```

Write the `href` as the path from your page to your copy of the file. `components/bundle.css` declares every token in both modes, every class, and the lamps, and loads the three font families (Geist, Inter, JetBrains Mono) from Google Fonts itself. Your own `<style>` goes after it.

**On a Claude Design canvas**, copy these files into the canvas at the same paths under `ds/<folder>/`:

- `components/bundle.css`
- `tokens.css`
- `tokens.json` (the colour pickers and the Text style menu read it)

Then, in each artboard, load the stylesheets in this order, after the canvas's own support.js line:

1. `tokens.css`
2. `components/bundle.css`

The two declare the same custom properties with the same values; `components/bundle.css` loads second, so where they meet it decides, and it also declares what `tokens.css` cannot hold (the lamps, the fluid type sizes). There are no scripts to load.

To use the brand-colour tool as well, copy `tools/derive_ramp.js` (see Tools, below).

## The page

Every Vellum page has the same three things:

```html
<!doctype html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Page title</title>
  <link rel="stylesheet" href="components/bundle.css">
  <style>
    .page { position: relative; z-index: 1; }
  </style>
</head>
<body>
  <div class="light-table"></div>
  <div class="page">
    <!-- everything you see goes here -->
  </div>
</body>
</html>
```

- **The theme attribute.** `data-theme` on `<html>` chooses the mode: `light` or `dark`. With no attribute the page is light.
- **The light table.** One empty `<div class="light-table"></div>`, first in `<body>`. It is fixed to the window and paints the lamps itself. Nothing goes inside it, and nothing is painted beneath it (GRAMMAR §2.3).
- **Content lifted above it.** Everything else sits in an element with `position: relative` and `z-index` 1 or more, so it lies on the table rather than under it.

A sheet (`.card`) is translucent, and the lamps are what make it read as a sheet. A page that uses sheets keeps the light table (GRAMMAR §2.3).

- **A pinned header** says which kind it is: `data-header="persistent"` for one that is always a sheet, or `data-header="retracting"` for one that is seamless at the top and lays its sheet down on scroll (GRAMMAR §3.6). `.nav` gives a bar the nav material (fill, blur, hairline); it does not pin it, so add `position: sticky` or `fixed` yourself.
- **Layout has no classes.** There is no container, hero, grid or footer class: the page's shape is yours (GRAMMAR §3.1). Write those in your own `<style>` with the tokens, `--space-*` for gaps, and put Vellum's parts inside them. The narrow layout starts at `--breakpoint-mobile`, 540px; a custom property cannot be used inside a media query, so write the number there: `@media (max-width: 540px)`.

## Light and dark

The tokens follow `data-theme` on `<html>`: every colour role has a light and a dark value, and `[data-theme="dark"]` switches them all. So a toggle only sets that attribute. This is the smallest correct one, with its icon and its memory:

```html
<button class="btn btn-icon" data-mode-toggle id="mode-toggle" aria-label="Switch to dark mode" aria-pressed="false">
  <svg id="mode-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></svg>
</button>

<script>
  const MOON = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
  const SUN = '<circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/>';
  const toggle = document.getElementById('mode-toggle');

  function setMode(mode) {
    document.documentElement.setAttribute('data-theme', mode);
    document.getElementById('mode-icon').innerHTML = mode === 'dark' ? SUN : MOON;
    toggle.setAttribute('aria-label', mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    toggle.setAttribute('aria-pressed', String(mode === 'dark'));
  }

  let saved = null;
  try { saved = localStorage.getItem('site_theme'); } catch (e) {}
  setMode(saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

  toggle.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    setMode(next);
    try { localStorage.setItem('site_theme', next); } catch (e) {}
  });
</script>
```

- The icon shows the mode a click goes to: a moon in light, a sun in dark.
- The script above runs at the end of `<body>`, so a reader who saved dark sees light for a moment first. To avoid that, also put this one line in `<head>`: `<script>try { if (localStorage.getItem('site_theme') === 'dark') document.documentElement.setAttribute('data-theme', 'dark'); } catch (e) {}</script>`
- The choice is kept in `localStorage` under `site_theme`, as the examples keep it; with nothing saved, the page follows the reader's system setting. `localStorage` can be blocked, so both calls sit in `try`.
- `data-mode-toggle` marks the control as the mode toggle. Keep it in reach after the page has scrolled, at phone width too: in a header or another bar that stays put, or in a `.theme-toggle-row` (sticky, right-aligned), not in a row that scrolls away (GRAMMAR §2.9).
- Dark is a screen mode. Printed, a page always takes the light values (GRAMMAR §2.11).

## Brand colours and lamps

The brand is carried by the lamps, not by buttons or headlines (GRAMMAR §3.3).

**Brand colours.** Declare each colour exactly as the brand gives it, numbered in order, in `:root`: `--brand-1`, `--brand-2`, and so on. A brand colour is the same in both modes. Its nine steps, `--color-brand-1-100` to `--color-brand-1-900`, come from `tools/derive_ramp.js`; declare the steps you use. `--color-accent` is one brand colour, for small marks that report a live state: a status dot or the allowed tinted pill. Like a status colour, it is used only where you can name the state it reports (GRAMMAR §3.3, §4); with none, leave it unused. The stylesheet ships it as `var(--brand-1)`, so it follows the `--brand-1` you set and needs no line of its own.

**Lamps.** There are three lamps, A, B and C. Each is a colour and an opacity, set per mode: in `:root` for light, and again in `[data-theme="dark"]` inside `@media screen` for dark. Set both modes: your `:root` comes after the stylesheet's dark block, so a page that sets only light carries its light lamps into dark, where they are too strong.

```html
<style>
  :root {
    --brand-1: #0F62FE;
    --brand-2: #8A3FFC;
    --lamp-a-color: var(--brand-1);  --lamp-a-opacity: 0.4;
    --lamp-b-color: var(--brand-2);  --lamp-b-opacity: 0.25;
    --lamp-c-color: var(--brand-1);  --lamp-c-opacity: 0.15;
  }
  @media screen {
    [data-theme="dark"] {
      --lamp-a-color: var(--brand-1);  --lamp-a-opacity: 0.24;
      --lamp-b-color: var(--brand-2);  --lamp-b-opacity: 0.2;
      --lamp-c-color: var(--brand-1);  --lamp-c-opacity: 0;
    }
  }
</style>
```

The two hexes above are only an illustration; use the brand's own.

- A lamp's colour names a palette colour: `var(--brand-<n>)`, a step of one such as `var(--color-brand-1-300)`, or a neutral grey such as `var(--color-neutral-400)`. Never a literal, never a status colour, never a translucent colour: the strength is the opacity (GRAMMAR §3.5).
- Opacity is a number from 0 to 1, and 0 turns the lamp off. Two or three lamps are lit in each mode (GRAMMAR §2.3). A lit lamp stays within these bounds:

| | floor | ceiling |
| :--- | ---: | ---: |
| Light | 0.12 | 0.45 |
| Dark | 0.07 | 0.26 |

- Never write the gradient. `components/bundle.css` builds each lamp from these values. The positions are `--lamp-a-top`, `--lamp-a-left` and the like, and `--lamp-scale`; most pages leave them alone.

- Opacity is not the whole limit. The field the lamps make together must be no darker than L\* 88 in light and no brighter than L\* 20 in dark. A strong colour can leave that window at an allowed opacity (a saturated magenta at 0.28 does), so for a strong or dark colour use a lower opacity or a lighter step of it. The stylesheet's grey text and control edges are solved for a field inside the window, and fall below their contrast outside it.

Nothing checks these bounds on a page built from this system: the repository's build enforces them only on the pages in the repository. Keep to them yourself.

## Body text

Prose is Inter at `--type-body`, in `--color-text-secondary`; `p` is already set that way, so write a `<p>` and leave it. Under a section heading:

- The sentence that opens the section is a standfirst: `--type-lead`, left-aligned, at most about 60 characters wide (`max-width: 60ch`), with `--space-6` between it and the heading. Further paragraphs are plain `<p>` at body size.
- Emphasis is `--color-text-primary`, not a brand colour and not a new weight.
- A heading with one small line under it and nothing else, alone on the table, reads as unfinished. Make the line a standfirst and follow it with what the section is for (a `.btn-primary`), put the text in a sheet (`.card`) with its action, or fold it into the section above.

## The rules that matter most

The full set is GRAMMAR §2, and §4 is the pass-or-fail audit. These are the ones broken most often:

1. **Type carries the hierarchy, never colour.** Geist (`--font-display`) for headlines, card titles and numerals, at weight 800 or 900; Inter (`--font-body`) for prose; JetBrains Mono (`--font-mono`) for every label, badge, unit and button, always in capitals. `h1` to `h6` are already set in Geist. Headline tracking is a role: `--tracking-display`, `--tracking-statement` or `--tracking-title`, never a number (GRAMMAR §2.1).
2. **Headlines are monochrome.** `--color-text-primary`, or `--color-text-on-sunken` inside a cavity. No tint, no gradient, no accent word. A heading stands on its own: no small mono line directly above it. A section number such as `01 ·` or a slide counter is fine (GRAMMAR §2.1).
3. **The primary action is ink.** `.btn.btn-pill.btn-primary` is near-black in light and near-white in dark. Never a brand or status hue (GRAMMAR §2.5).
4. **Status colours are state, not brand.** Red, amber and emerald mean failure, warning and live; cyan and purple are yours to name. Use them only for a state you can name. A status dot (`.status-dot`) always sits beside the word for its state (GRAMMAR §2.5, §3.9).
5. **A capsule is a button.** A category tag (`.tag-pill`) is a plain mono label with no edge. A state is a status dot beside its word (`.status-word`), the word in ordinary ink, in a column too. The tinted state pill (`.tag-pill.tag-emerald` and the other tints) is allowed but not the default. Nothing wraps (GRAMMAR §2.7).
6. **The elevation ladder is fixed.** From the back: page, sheet (`.card`), spec drawer (`.spec-drawer-card`), nav (`.nav`), tray (`.tray`, always inside a sheet), field (`.input`), cavity (`.stage-cavity`, opaque and unblurred, always inside a sheet). Skip rungs freely; never reorder them (GRAMMAR §2.2).
7. **Hover is quiet.** A sheet rises 2px, and in light its edge brightens. No glow, no coloured border, no scale (GRAMMAR §2.4). The classes already do this.
8. **Focus is visible and monochrome.** Never remove it (GRAMMAR §2.10).
9. **Brackets have two jobs.** `[+]` / `[-]` marks something that opens and closes, and a placeholder note such as `[ A CANVAS, VIDEO OR LIVE DEMO GOES HERE ]` holds a place. Nothing else is bracketed: counters read `02 / 05`, and a button such as NEW JOB has none. A toggle's button carries `aria-expanded` and `aria-controls`, its handler flips `aria-expanded`, and the mark sits in its own `<span aria-hidden="true">` (GRAMMAR §2.1).
10. **Never set a grey by hand.** Grey text and control edges are solved by the build against the lamps, and the stylesheet ships the result. Use `--color-text-primary`, `--color-text-secondary` and `--color-text-muted` for text and `--color-action-border` for an edge. Do not write a grey hex, an `rgba()` or an `opacity` for them: a hand-set grey passes on a plain ground and fails over a lamp (GRAMMAR §2.6).

Layout is yours: section count, order, grid and length (GRAMMAR §3.1). So are the words and the wordmark (GRAMMAR §3.2).

## When there is nothing real to show

- **No real figures:** leave the stat strip out. Do not write invented numbers or placeholders such as "[N]" (PROMPT_TEMPLATE.md, Web: "Omit the stat strip rather than inventing numbers").
- **No live asset for a stage:** leave the stage and its cavity out, rather than filling the cavity with a screenshot (`components/Landing/README.md`).
- **No controls:** leave the control tray out.
- **No state to report:** use no status colour or status dot.

A short page that says only what is true is a complete Vellum page.

<!-- GENERATED:INDEX -->

## Licence

Vellum is © 2026 Jonathan Hockaday, licensed under the Mozilla Public License 2.0 (<https://mozilla.org/MPL/2.0/>). You may use it in your own work, including commercial work. If you change Vellum's own files and distribute them, publish those changes under the same licence. Your own pages and code stay yours.

Two requests. Neither is a condition of the licence:

- **Credit it.** A line such as "Built with Vellum by Jonathan Hockaday", with a link to <https://github.com/LoopRook/vellum>, is appreciated.
- **Tell us what you built.** Open an issue at <https://github.com/LoopRook/vellum/issues> with a link, so it can be shown alongside the system.
