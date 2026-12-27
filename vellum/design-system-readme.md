<!-- This is the README of Vellum's Design System export, not of this folder.
     export_design_system.js copies it to dist/design-system/project/README.md, without this
     comment, and puts the generated index where GENERATED:INDEX stands. Every path below is a
     path in that export, which is laid out differently from this repository; check 4t-export
     fails a path the export does not carry. The repository's own README is readme.md.
     DECISIONS 072. -->
Vellum is a design system in plain HTML and CSS: one stylesheet, no component library, light and dark modes. Content sits on translucent sheets laid over a light table, which is lit from behind by soft coloured lamps. Swiss type carries the hierarchy, and colour reports state.

Every page is built the same way: load one stylesheet, put the light table at the back, write your markup with Vellum's classes on top of it. This README says how. The rules behind it are in [GRAMMAR.md](GRAMMAR.md); component anatomy is in [DESIGN.md](DESIGN.md).

GRAMMAR.md, DESIGN.md and PROMPT_TEMPLATE.md are the repository's own rules, copied as they are, so they speak of its layout. Where they say styles.css, use `components/bundle.css`; where they say tokens.json, the full source is `spec/vellum.tokens.json`; derive_ramp.js is `tools/derive_ramp.js`; the background engine files that sit beside styles.css there (field.js, field.css and the fields folder) are `tools/field.js`, `tools/field.css` and `tools/fields/`. The build, the validator, verify.html and DECISIONS.md they cite belong to the repository and are not here. So where they say "the build fails" something, nothing fails on your page: the rule still holds, and keeping it is up to you. GRAMMAR §4 is the list to check a finished page against.

## Consuming this system

Namespace: `Vellum`. There are no JavaScript components to mount: every part is markup with classes from `components/bundle.css`. `components/bundle.js` only lets the Design System viewer run the previews, and your page does not need it.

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

The two declare the same custom properties with the same values; `components/bundle.css` loads second, so where they meet it decides, and it also declares what `tokens.css` cannot hold (the lamps, the fluid type sizes). No script is needed: with the stylesheet alone, the page is lit by the plain lamps. The background engine is optional and is loaded from `tools/` (see The background engine, below).

To use the brand-colour tool as well, copy `tools/derive_ramp.js` (see Tools, below). To use the background engine, copy `tools/field.css`, `tools/field.js` and `tools/fields/` and load them as The page, below, shows. The example pages load it from `tools/` here, as they do in the repository; the reference cards show the plain lamps.

## The page

<!-- SHARED:page -->
A Vellum page is plain HTML with this skeleton. It is complete: it has the lamps, the engine and the light and dark toggle. Replace the example hex with the brand's own and put the content in `.page`. The skeleton uses the first brand colour for both lamps, so a brand with one colour never shows another. When the brand has a second colour, add `--brand-2` and point lamp B at it.

```html
<!doctype html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Page title</title>
  <link rel="stylesheet" href="components/bundle.css">
  <link rel="stylesheet" href="tools/field.css">
  <style>
    :root, [data-theme="light"] {
      --brand-1: #0F62FE;
      /* A second brand colour: add --brand-2: <hex>; here and use it in lamp B below. */
      --lamp-a-color: var(--brand-1);  --lamp-a-opacity: 0.2;
      --lamp-b-color: var(--brand-1);  --lamp-b-opacity: 0.15;
      --lamp-c-opacity: 0;
    }
    @media screen {
      [data-theme="dark"] {
        --lamp-a-color: var(--brand-1);  --lamp-a-opacity: 0.24;
        --lamp-b-color: var(--brand-1);  --lamp-b-opacity: 0.2;
        --lamp-c-opacity: 0;
        --lamp-strength: 0.3;
      }
    }
    .page { position: relative; z-index: 1; }
  </style>
</head>
<body>
  <div class="light-table" data-field="drift"></div>
  <div class="page">
    <div class="theme-toggle-row">
      <button class="btn btn-icon" data-mode-toggle id="mode-toggle" aria-label="Switch to dark mode" aria-pressed="false">
        <svg id="mode-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></svg>
      </button>
    </div>
    <!-- everything you see goes here -->
  </div>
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
  <script src="tools/field.js"></script>
  <script src="tools/fields/drift.js"></script>
</body>
</html>
```

- **The theme attribute.** `data-theme` on `<html>` chooses the mode, `light` or `dark`. With no attribute the page is light.
- **The light table.** One empty `<div class="light-table"></div>`, first in `<body>`. It is fixed to the window and paints the background itself. Nothing goes inside it, and nothing is painted beneath it (GRAMMAR §2.3).
- **Content lifted above it.** Everything else sits in an element with `position: relative` and `z-index` 1 or more, so it lies on the table rather than under it.
- A sheet (`.card`) is translucent, and the background is what makes it read as a sheet. A page that uses sheets keeps the light table (GRAMMAR §2.3).
- **A pinned header** says which kind it is: `data-header="persistent"` for one that is always a sheet, or `data-header="retracting"` for one that is seamless at the top and lays its sheet down on scroll (GRAMMAR §3.6). `.nav` gives a bar the nav material (fill, blur, hairline); it does not pin it, so add `position: sticky` or `fixed` yourself.
- **Layout has no classes.** There is no container, hero, grid or footer class: the page's shape is yours (GRAMMAR §3.1). Write those in your own `<style>` with the tokens, `--space-*` for gaps, and put Vellum's parts inside them. The narrow layout starts at `--breakpoint-mobile`, 540px; a custom property cannot be used inside a media query, so write the number there: `@media (max-width: 540px)`.
<!-- /SHARED:page -->

## Light and dark

<!-- SHARED:toggle -->
The toggle in the skeleton is the smallest correct one: it only sets `data-theme` on `<html>`, and every colour role follows.

- The icon shows the mode a click goes to: a moon in light, a sun in dark.
- The script runs at the end of `<body>`, so a reader who saved dark sees light for a moment first. To avoid that, also put this one line in `<head>`: `<script>try { if (localStorage.getItem('site_theme') === 'dark') document.documentElement.setAttribute('data-theme', 'dark'); } catch (e) {}</script>`
- The choice is kept in `localStorage` under `site_theme`, as the examples keep it; with nothing saved, the page follows the reader's system setting. `localStorage` can be blocked, so both calls sit in `try`.
- `data-mode-toggle` marks the control as the mode toggle. Keep it in reach after the page has scrolled, at phone width too: in a header or another bar that stays put, or in a `.theme-toggle-row` (sticky, right-aligned), not in a row that scrolls away (GRAMMAR §2.9).
- Dark is a screen mode. Printed, a page always takes the light values (GRAMMAR §2.11).
<!-- /SHARED:toggle -->

## Layout holds still

<!-- SHARED:layout -->
What the reader does changes what is shown, never where things are (GRAMMAR §2.14):

- **A row of cards lines up.** Same height, and everything below the text (divider, details, price, button) at the same height on each, however long the text. Put that part in a footer at `margin-top: auto` in a column, or use a subgrid.
- **Nothing jumps when the reader chooses.** A tab, a product or a filter changes what is inside a panel, not its size or the place of the controls around it. Give the panel the height of its longest content.
- **A changing label or number keeps its width.** A button whose words change is as wide as its longest label. A number that counts or updates uses `font-variant-numeric: tabular-nums`.
- **Pictures hold their space.** Set the size or `aspect-ratio` of every image, video and embed.
- **Anything fixed to the screen leaves room.** A fixed header, corner button or bar never covers a control or text, at any width or at the end of the page: add `scroll-padding-top` under a fixed header and space at the end of the page under anything fixed at the bottom.
- **Opening a menu or a dialog does not shift the page.** A menu sits on top (positioned), it does not push content down. A dialog that stops the page scrolling sets `scrollbar-gutter: stable` on `<html>` while it is open.
<!-- /SHARED:layout -->

## Brand colours and lamps

<!-- SHARED:brand -->
The brand is carried by the background, and by one button: the page's main call-to-action takes the brand colour, and every other button stays ink. Headlines never take it (GRAMMAR §2.5, §3.3).

1. **Declare each brand colour** exactly as the brand gives it, numbered in order, in `:root`: `--brand-1`, `--brand-2`, and so on, as 6-digit hex. A brand colour is the same in both modes.
2. **Derive its steps.** Run the ramp tool once per colour and paste what it prints:

   ```bash
   node tools/derive_ramp.js "#0F62FE" --css --name brand-1
   ```

   It prints `--color-brand-1-100` to `--color-brand-1-900`. Declare the steps you use. Without Node, load the same tool (`tools/derive_ramp.js`) in a page with a `<script>` tag: it gives `window.VellumRamp.deriveRamp(hex)`.
3. **The accent.** `--color-accent` is one brand colour, for small marks that report a live state: a status dot or the allowed tinted pill. The stylesheet ships it as `var(--brand-1)`, so it follows the `--brand-1` you set and needs no line of its own. Use it only where you can name the state it reports (GRAMMAR §3.3, §4); with none, leave it unused.
4. **Light the lamps.** There are five lamps, A to E. A brand lights one to five of them in each mode, and may light a different number in each. Each lamp is a colour and an opacity, set per mode: in `:root, [data-theme="light"]` for light, and again in `[data-theme="dark"]` inside `@media screen` for dark, as the skeleton does. Write the light block with both selectors, exactly so: the stylesheet has a `[data-theme="light"]` block of its own, and the background engine reads a page's other mode from an element that carries the attribute, so a light lamp or canvas written only on `:root` is missed when the page is in dark (the validator checks it, 4ai). Set both modes: your `:root` comes after the stylesheet's dark block, so a page that sets only light carries its light lamps into dark, where they are too strong. Vellum's own theme lights A, B and C in light and A and B in dark; a lamp the page does not use gets `--lamp-x-opacity: 0`, and needs no colour.

   **If you leave the lamps unset,** the engine fills them from the brand colours the page sets, never from Vellum's, in both modes: a lamp whose own brand colour you set keeps it, and the others take your colours in order. A page with one brand colour also gets its two close colours, the same lightness with the hue turned 25 degrees either way (a grey, black or white repeats instead). In light, if grey text would fall under its contrast, the engine turns down lamp A, and where that is not enough all the lit lamps you left unset together (A, B and C, and D or E in a theme that lights them). If you set A and leave the others, only the others move. It does not count a strength you set (`--lamp-a-strength` and the like): above 1, a colour goes as deep as you set it. This is a safety net, not a design: with scripts off, and until the engine has loaded, those lamps show Vellum's colours, and a dark brand colour barely shows in dark. Set the lamps yourself. A lamp you set is never changed.

5. **The main button.** The page's one main call-to-action (the hero action, a single button per page) is filled with the brand colour when the site has its own brand; every other button stays ink. A page with no brand of its own, in Vellum's own colours, draws it in ink like the rest and needs no roles. A brand colour can be pale or dark, so its colours are solved for contrast when the site is built. Run the tool with `--cta` on the brand colour the button should wear (normally `--brand-1`), paste the two blocks it prints into your `<style>`, and add `btn-cta` to that one button:

   ```bash
   node tools/derive_ramp.js "#0F62FE" --cta
   ```

   ```html
   <a href="#start" class="btn btn-pill btn-primary btn-cta">Start here</a>
   ```

   It prints five roles per mode (`--color-cta-bg`, `-bg-hover`, `-bg-active`, `-fg`, `-edge`): the label is white or dark ink, whichever passes, and the edge is an outline that appears only where a pale fill would blend into the page. Do not pick these colours by hand, and do not put `btn-cta` on a second button, on a link that is not a button, or on a status. Without Node, `window.VellumRamp.deriveCta(hex)` returns the same values.

- A lamp's colour names a palette colour: `var(--brand-<n>)`, a step of one such as `var(--color-brand-1-300)`, or a neutral grey such as `var(--color-neutral-400)`. Never a literal, never a status colour, never a translucent colour: the strength is the opacity (GRAMMAR §3.5). One exception: a page with a palette carries a pair of rules marked `--lamp-set: palette` (The lamps for a palette, below). Its lamp colours are hex and its opacities are 0.5 or more unless lowered to stay inside the lightness window, and 0 for unlit lamps, because they are the palette fitted for the plain lamps: paste them as printed.
- Opacity is a number from 0 to 1, and 0 turns the lamp off. A lit lamp stays within these bounds:

| | floor | ceiling |
| :--- | ---: | ---: |
| Light | 0.12 | 0.45 |
| Dark | 0.07 | 0.26 |

- In dark, light the lamps with full colours: the brand colour itself or a middle step. A pale step (100 to 300) or a grey, soft on the light canvas, turns to grey-brown haze this faint on the dark one.
- Never write the gradient. The stylesheet builds each lamp from these values. The positions are `--lamp-a-top`, `--lamp-a-left` and the like, and `--lamp-scale`; most pages leave them alone.
- Opacity is not the whole limit. The field the lamps make together must be no darker than L\* 88 in light and no brighter than L\* 20 in dark. A strong colour can leave that window at an allowed opacity (a saturated magenta at 0.28 does), so for a strong or dark colour use a lower opacity or a lighter step of it. The skeleton's 0.2 and 0.15 in light are safe for its two example colours only: a stronger or darker brand colour needs less. The stylesheet's grey text and control edges are solved for a field inside the window, and fall below their contrast outside it.
- Nothing checks these bounds on a page you build from this system: the validator enforces them only on the pages in the source repository. Keep to them yourself.
- **The lamps' strength, `--lamp-strength`.** The background engine draws the following mode at a strength it works out for your lamps (see Strength follows the mode you built in, below). The plain lamps show before the engine starts and wherever it cannot run, so they need the same number, or the page visibly changes as the engine takes over: `--lamp-strength`, set per mode, multiplies every lamp's opacity, from 0 to 1. Vellum's stylesheet sets it for Vellum's own lamps (light 1, dark 0.55); leaving it out inherits dark 0.55. A page with `data-field-palette` does not run this tool: its pair carries `--lamp-strength` for both modes (below). A page built in dark (`data-field-built-in="dark"`) that uses Vellum's own lamps sets `--lamp-strength: 1` in dark (or its dark strength), and runs the tool for light (1 at default dark strength, lower if dark is dimmed). A page that lights its own lamps sets its own, for both modes (the skeleton's 0.3 in dark is right for its two example colours only; its light is the stylesheet's 1). Do not guess it: run the tool on the lamps as they are in each mode, A to E in order, each a 6-digit hex and its opacity, or `off`, and replace the skeleton's `--lamp-strength: 0.3;` with the two rules it prints (do not add a second one):

  ```bash
  node tools/lamp_strength.js --light "#0F62FE 0.2, #8A3FFC 0.15, off" --dark "#0F62FE 0.24, #8A3FFC 0.2, off"
  ```

  Run it again whenever you change a lamp, change `data-field-strength`, change `data-field-built-in`, or change the look. Add `--built-in dark` for a page built in dark, and `--strength-light` or `--strength-dark` with the number when the page sets `data-field-strength` for that mode. For Flow on the page's own colours (no `data-field-palette`), the engine follows its palette instead of the lamps, so set `--lamp-strength: 1` in both modes (the built-in mode and the following mode) to keep the plain lamps as written. The plain lamps stop at 1, while the engine may go to 2 in light (set above 1, or following a page built in dark), so light above 1 steps up when the engine starts. Without Node, load the same tool in a page with a `<script>` tag: it gives `window.VellumLampStrength`. Nothing checks the number on a page you build: the validator checks it only on the pages in the source repository.

- **The lamps for a palette.** A page with `data-field-palette` is lit from the palette in every look, so its plain lamps need the palette's colours too. Copy settings gives them. Without the panel, run the tool on the palette's colours as hex:

  ```bash
  node tools/palette_lamps.js --palette "#c1121f, #f4a261, #2a9d8f"
  ```

  It prints a pair of rules marked `--lamp-set: palette`: the five lamps and `--lamp-strength`, for light and for dark. Paste the pair after the page's own blocks and replace any earlier pair; when the palette goes, delete the pair. Drift and Flow take the same pair, so changing the look changes `data-field` and nothing else. Add `--built-in dark`, `--strength-light` or `--strength-dark` as for `tools/lamp_strength.js`, and run it again when the palette or those change. Its dark `--lamp-strength` is Drift's automatic number, on a Flow page too. If overlapping lamps would leave the window, the tool lowers a lamp's opacity and says which: paste it as printed. Nothing checks the pair on a page you build: the validator checks it (4ak) only on the pages in the source repository.
<!-- /SHARED:brand -->

## Colour rules

<!-- SHARED:colour-rules -->
- The page's one main button takes the brand colour. Every other button stays ink.
- Text sits on the cards or the plain page, never straight on a strong brand colour. The main button is the exception, and Vellum picks its label colour.
- Build the background from palettes made from the brand's colours: shades of the main colour, it with a warmer and a cooler neighbour, the first two brand colours together, and all the brand colours together. A palette that repeats another is offered once.
- If the user wants two opposite colours, such as blue and orange, say once that they can look a little grey where they meet. Offer to keep one for small accents. Then do what the user chooses.
- Use the brand's real colours, and never change a logo. Lighter and darker shades are fine in the background.
- Light and dark are two separate pictures. Look at both.
- Status colours are Vellum's standard five unless the user chooses otherwise. While designing, show the user Standard and Matched side by side, unless there is a reason not to, and say they can pick their own (Custom). If the palette only has a colour for one or two statuses, say so. A status always has a word beside it.

**How to make them.**

Matched and Custom are two commands and a marker that tells the validator which is in use. The
printout is complete CSS: paste it into the page's own `<style>`, not the stylesheet. It carries
the light values on `:root, [data-theme="light"]` and the dark `-fg` values in
`[data-theme="dark"]`.

```bash
node tools/derive_ramp.js --status-theme "#2C71D4,#0E7C86,#F2A900"
node tools/derive_ramp.js "#2C71D4" --status emerald --custom
```

The first is Matched: give it 2 to 10 of the page's colours, and it prints the five statuses and
`--status-set: matched #2C71D4 #0E7C86 #F2A900;`. The second is Custom: it prints one status,
its seed, its solved words and `--status-set: custom;`. The words are solved to 4.5:1 on the
status's 12% tint over the page's surfaces, exactly as Standard's own words are. The seed is the
user's colour: Vellum sets its brightness, keeping its hue and strength, so the 500 is that colour
re-lit at Vellum's lightness, not necessarily the exact hex. The five core statuses go by colour name, so
choose by the job the word reports: red is failure, amber a warning, emerald live or
operational; cyan and purple are free for the project to name. Blue for ACTIVE is therefore
`--status emerald --custom`, with the word ACTIVE beside its dot. An added status keeps its own
name (`--status backordered --custom`) and gets its `.tag-*` and `.status-dot-*` rules; the core
five are already in the stylesheet.

If the page already shows Matched, keep its colours and change the marker to
`--status-set: custom #2C71D4 #0E7C86 #F2A900;`. The statuses without their own
`--status-<name>` seed keep the matched colours; add only the status the user picked. One
`--status-set` marker per site is enough, however many Custom statuses you add.

Without Node, load `tools/derive_ramp.js` with a `<script>` tag. `window.VellumRamp.deriveStatusTheme(palette)`
returns the same five as the Matched command (`statuses.red`, `amber`, `emerald`, `cyan`,
`purple`, each with `colour`, `fg` and `fgDark`), and `window.VellumRamp.deriveCustomStatus(hex)`
returns one status's `colour`, `fg` and `fgDark`. Write the same marker and values into the page's
`<style>` yourself; the browser call works out the colours but writes no CSS.

A status always has a word beside it, and the marker belongs on `:root, [data-theme="light"]`,
never inside a comment.
<!-- /SHARED:colour-rules -->

<!-- SHARED:colour-formats -->
**Colour formats.** The engine's `data-field-palette` takes any CSS colour, in any mixture: hex, `rgb()`, `hsl()`, `oklch()`, a name such as `tomato`, or `var(--brand-1)`. The ramp tool and `--brand-<n>` take a 6-digit hex, so convert any other format to hex first. `tools/palette_lamps.js` takes hex too: give it the palette's colours as hex.

**Pantone, CMYK and RAL are print systems, not screen colours.** Do not guess. Use the brand guide's own screen values (hex or RGB) if it gives any. If it gives none, use an approximate hex for the colour, say plainly that it is approximate, and ask the user for the official screen value. Keep no colour table of your own.

**Colours from a logo or artwork.** If the user gives you a logo or other artwork, you may read the brand colours from it. Use the colours that are there, exactly, and tell the user which you took.
<!-- /SHARED:colour-formats -->

## Emulating another site

<!-- SHARED:emulate -->
**"Emulate this site."** When the user wants a page like another site, take its layout and its feel: how the page is organised, its pace, its density, the way it uses space. Build that with Vellum's parts and with the user's own colours and assets. Never take the other site's logo, words, images or code.
<!-- /SHARED:emulate -->

## The background engine

<!-- SHARED:engine -->
The background is the lamps: soft coloured light on the plain canvas, painted by CSS alone. On top of that sits an optional engine that draws the same light on a canvas with WebGL, so it can move and take a brand's colours. A palette you give is fitted into the lightness window for you, in every look; the lamps you set yourself are not (see The window, below). A page needs no code of its own beyond the tags in the skeleton: every page setting is an attribute of the `.light-table`.

- **Drift** is the default look (`data-field="drift"`). It draws the page's own lamps, the one to five you lit, or, with `data-field-palette`, the palette's colours, one lamp each. Drift takes palettes of up to five colours. A longer palette is not cut down for you: Drift draws colours 1 to 5, says so once in the browser console, and leaves the rest unused. Give Drift five colours or fewer.
- **Flow** (`data-field="flow"`) blends two to ten colours. With `data-field-palette` it takes the colours you give it; without, it takes the page's own colours (the canvas and every lit lamp, up to six). To use it, load Flow's script in place of Drift's (the last line below):

  ```html
  <div class="light-table" data-field="flow"
       data-field-palette="#1B4332, rgb(244 162 97), oklch(0.82 0.08 90)"></div>
  <script src="tools/fields/flow.js"></script>
  ```

- **With no JavaScript or no WebGL,** the plain lamps show: the page is always lit. Taking `data-field` away returns them too. A still or paused page is not that case: with motion off, with reduced motion, or with the background paused, the page shows one still frame of the real look. The plain lamps are only the backup before the engine starts and where it cannot run. **In print** there are no lamps at all: the page takes the paper rules (GRAMMAR §2.11), and the engine's canvas is hidden.
- `tools/fields/list.js` lists the looks that ship. Nothing in a page needs it.
- **A background from somewhere else.** When the user gives you another background, as a file or a repository, copy its file into `tools/fields/extra/` (make the folder). Load it after `tools/field.js`, from there, and set `data-field` to the name the file registers:

  ```html
  <div class="light-table" data-field="its-name"></div>
  <script src="tools/fields/extra/its-name.js"></script>
  ```

  It takes the same attributes and gets its own button in the tuning panel. A look written for Vellum draws your palette, each colour's strength and speed as Drift and Flow do. It is code that will run on the page, so read it first. If it or its repository says it is private or not for distribution, tell the user before the page is published anywhere: the file goes wherever the page goes.

Every attribute, with its default:

| Attribute | Value | Default | Does |
| :--- | :--- | :--- | :--- |
| `data-field` | `drift`, `flow`, or an added look from `tools/fields/extra/` | none (the plain lamps) | which look draws |
| `data-field-strength` | 0 to 2 | 1 in the mode the page was built in; the other mode follows it (below) | colour. 0 is the plain canvas, 1 the full look, above 1 more colour at the same lightness. It is the one control for how strong the colour is: 2 is the strongest look, on a palette you supply too (below) |
| `data-field-speed` | 0 to 1 | 0.35 | how fast the light moves, in every look (Drift, Flow and an added look); 0 stops it |
| `data-field-palette` | 2 to 10 CSS colours, comma separated | none: the page's own lamps | the colours every look draws, fitted to each mode; one palette for light and dark. Drift lights one lamp per colour, up to five; Flow blends all ten |
| `data-field-canvas-share` | 0 to 1 | 0.7 light, 0.85 dark | how much of Flow stays the plain canvas |
| `data-field-sheet-tint` | bare (0.10) or 0 to 1 | 0 (off) | how far the cards and the navigation lean toward the most colourful colour of the palette, or of the lit lamps. Write the attribute with no value for 0.10, or a number from 0 to 1; 0 turns it off |
| `data-field-motion` | `still` | moving | one still frame, no movement |
| `data-field-pause-button` | present or absent | absent (no button) | shows a "Pause background" button in the corner while the background moves. Add it only when the user asks for one; people who set reduced motion get a still background without it |
| `data-field-built-in` | `light` or `dark` | `light` | the mode the page was designed in. The other mode's strength follows it (below) |

Flow also has `data-field-scale` (default 0.5), `data-field-warp` (0.6) and `data-field-swirl` (0.1), each 0 to 1. Leave them alone unless asked.

**Per mode.** Strength, canvas share and sheet tint also come in `-light` and `-dark` forms: `data-field-strength-dark="0.4"` changes dark mode and leaves light alone. The plain form sets both modes, and the form for one mode wins over it.

**One palette, both modes.** A palette lights light and dark alike: the engine fits it to each mode's window. Use one palette for both modes.

**One dial.** On a palette you supply, Flow holds every colour to no more chroma than Vellum's own lamps have, so a brand palette never shouts. That limit is one fixed reference, the same on every page (about 0.048 in light and 0.050 in dark): the build works it out from the lamps in `tokens.json` and writes it into the engine, so a page with faint lamps does not mute a palette more than Vellum's own page would. Strength is the one control for how much colour there is: up to 1 the colour fades in from the canvas, and from 1 to 2 it gets more colour at the same lightness, so the palette stays inside that limit but looks richer. The window and the readable greys hold at every value of this dial; a colour's own strength above 1 can pass them (Each colour, in The tuning panel).

**Strength follows the mode you built in.** The same colour reads three to five times stronger on a near-black canvas, so the two modes are not drawn at the same strength. A page is built in light unless its `.light-table` says `data-field-built-in="dark"`; Vellum's own pages are built in light. The built-in mode is drawn at 1 (or the strength you set for it). For the other mode the engine works the strength out, for Drift and Flow alike: it draws a tiny hidden picture of the background in each mode and measures how colourful each is, and picks the strength at which the following mode looks about as colourful as the built-in one. Dark, following light, is held to 0.3 to 1: Vellum's own lamps come to 0.55, and most Flow palettes to 0.3 or 0.35. Each look keeps its own match, so on one palette Drift and Flow can pick different dark strengths (the store's teals: Drift 1.00, Flow 0.35), and the dark number moves when the look changes. A dark strength you set stays when the look changes. Light, following dark, is held to 0.3 to 2. On a dark-built page with a Flow palette, if light at strength 2 still falls well short of dark's colourfulness, the engine automatically uses deeper fitted colours in light (keeping the plain canvas share and the light window). Nothing to set: palettes that already match closely are untouched. Raise the built-in mode's strength and the other rises with it. Drift measures its lamps in a fixed 1440 x 900 frame, so its pick is the same at every window size. A strength you set for the following mode (an attribute, `setOption`, or a slider) wins over it, and clearing it brings the automatic strength back. When the lamps are too faint to measure, or measuring is too slow, Drift keeps the page's own `--lamp-strength` and Flow keeps 0.3. When the picture cannot be measured at all (a page whose dark does not come from `data-theme`, say), Drift again keeps the page's own, and Flow takes 0.3 on a palette and 0.55 on the page's own colours. `controller.fitInfo.autoStrength` says which mode follows (`mode`) and what it is drawn at (`value`). The plain lamps take the same number from `--lamp-strength` (The lamps' strength, above), stopping at 1 while the engine may go to 2 in light. On a page with a palette, the pair's dark `--lamp-strength` is Drift's number in every look.

**Invalid values.** A value that is not valid is ignored, and a number outside its range is held to it. A palette that is not valid (fewer than two colours, more than ten, an entry the browser does not read as a colour, or a fully transparent one) is treated as none: Drift draws the page's own lamps and Flow the page's own colours. A palette of one colour is not valid.

**The window** is no darker than L\* 88 in light and no brighter than L\* 20 in dark. A palette you supply is fitted into it for you, in every look, so up to a colour strength of 1 every setting stays readable. The lamps you set yourself, in Drift or Flow, are drawn exactly as you set them and fitted to nothing, so there the opacity bounds above, and the window, are yours to keep. (Only lamps left unset on a page with its own brand colours are turned down for you, and only in light: Brand colours, step 4.) Above 1, a colour's own strength goes deeper and may leave the window, on purpose (Each colour, below).
<!-- /SHARED:engine -->

## Let the user tune it

<!-- SHARED:tune -->
When the user wants to adjust the background by feel (they cannot say what "more" means, want to compare looks, or want to judge both modes), give them the tuning panel instead of guessing: a small floating panel on their page with sliders. For a plain request ("a bit quieter"), just set the attribute. The panel is for deciding and is never part of the finished site.

- **Add it.** One script tag at the end of `<body>`, after the engine's tags:

  ```html
  <script src="tools/field-tune.js"></script>
  ```

  It finds the page's `.light-table` and adds a panel in a corner (it can be collapsed and moved, and it remembers both). From top to bottom it has:

  1. **Look:** Drift, Flow or an added look from `tools/fields/extra/` (it loads `tools/fields/flow.js` itself).
  2. **Viewing:** a Light and Dark switch, to judge both modes.
  3. **Colour strength,** light and dark apart, each 0 to 2; the one for the mode that follows starts at the engine's automatic strength and moves with the other. Then **speed,** the one dial, in every look.
  4. **Card tint:** off by default, or on at 0.10 and adjustable.
  5. **Each colour or each lamp:** a slider per colour or lamp (Each colour, below), with the grey-text note under them.
  6. **Palette colours,** in every look: the palette's colours to add, change and remove (two to ten in Flow, two to five in Drift, which draws the first five of a longer one and says so), with a button to start a palette on a page that has none.
  7. **Palettes to try,** in every look: palettes made from the page's own brand colours (Palettes, below), with a one-line note when the first two are opposite hues, and "The page's lamps", which takes the palette away. Behind "More…", only while the page's brand colours are Vellum's own, a library of palettes: swatches only, loaded when it is opened, with the ones too long for the look greyed out.
  8. **Copy settings** and **Reset all.**

  It needs the files of the kit beside `tools/field-tune.js`: `tools/derive_ramp.js` for the brand palettes, `tools/palettes.js` for the library, and `tools/palette_lamps.js`, `tools/field_fit.js` and `tools/lamp_strength.js` for a palette's plain lamps. The page changes live as the user moves a control. It works by keyboard.
- **Palettes.** In every look the panel offers palettes made from the brand colours the page sets, and only those: shades of the main colour, it with a warmer and a cooler neighbour, the first two brand colours together, and all the brand colours together ("All brand colours"); a palette that repeats another is offered once. Vellum's own colours never fill the gaps, so a page with one brand colour gets its shades and its neighbours. Choosing one keeps the look. While the page is still on Vellum's own brand colours, "More…" also offers a library of 596 palettes; once the page has brand colours of its own, the panel offers only the brand's palettes. A palette chosen in the panel is the page's background (`data-field-palette`), never its brand colours. Without the panel, `node tools/derive_ramp.js --palettes "<colours>"` prints the same palettes, one line each. Pass the brand colours the site declares, `--brand-1` onward, in order, for example `--palettes "#0E7C86"`. Offer them to the user and write the one they choose into `data-field-palette`.
- **A palette as the brand.** If the user wants a palette they chose to be their brand colours too, walk them through it, and ask first: some people want a palette as it is, with no brand colours or with neutral ones. If they do, declare its colours as `--brand-1`, `--brand-2` and so on, in order, and derive their steps and the main button (Brand colours, steps 1, 2 and 5).
- **The library is yours too.** `tools/palettes.js` stays in the kit. When the user has no colours in mind, or wants the library on a page with its own brand colours, offer palettes from it yourself.
- **Card tint while designing.** While designing, show the user the page with no card tint and with card tint, and let them adjust it, unless there is a reason not to.
- **Each colour.** In every look the panel has a slider per colour, for the mode in view, 0 to 2: "Each colour" for a palette's colours (up to five), "Each lamp" for the page's own lit lamps. It changes that colour only: not the others, the other mode, or the automatic strength. Below 1 the colour fades toward the canvas; above 1 it goes deeper, further from the canvas, the same in every look, and may leave the window. With a palette, colour 1 is `--lamp-a-strength`, colour 2 `--lamp-b-strength`, and so on to five; colours 6 to 10 have none.
- **Grey text.** When a colour's strength takes the background so deep that grey text on the canvas would fall under 4.5:1, the panel says so under the colour sliders, for example "Grey text on the canvas may be hard to read at this strength (light).", and Copy settings ends with the same note. The colour stays as deep as it was set. Tell the user what the note says, and change nothing because of it unless they ask. On a device that cannot measure, the note says "Grey text on the canvas could not be checked on this device.": look at both modes yourself.
- **Read it back.** The user presses "Copy settings" and pastes you what it gives, in up to three parts. First, one line: the attributes of the `.light-table` that differ from the defaults, for example `data-field="flow" data-field-palette="#1b4332, #f4a261" data-field-strength-dark="0.45"`. Write it onto the `.light-table` in place of its `data-field` attributes. The line keeps the palette in every look, and writes a strength only where the user set one; a strength left automatic is left out, so the page picks its own. Next, any CSS: the plain lamps' pair for a palette, and the rules for a colour's own strength. Paste it after the page's own blocks, replacing everything an earlier Copy settings or the tool put there. Last, lines starting `Note:`. A note ending "This note sets nothing." is for you and the user: pass it on and write nothing for it. Two notes ask you to act: delete the page's lamp pair, or run the command the note gives and paste its output as the pair. A note may also say the pair was worked out on Vellum's own canvas for one palette. A page built in dark keeps `data-field-built-in="dark"` in the line. If the line names Flow, load `tools/fields/flow.js` in place of Drift's tag. On a page with no palette, if the line changes strength, `data-field-built-in` or the look, update `--lamp-strength` as before.
- **Remove it.** The panel never ships. When the line is in the page, delete the `tools/field-tune.js` script tag, and tell the user it is gone. A page that still loads it is not finished. Nothing of the panel stays in the finished page: the only thing it keeps is its collapsed state and corner, under the key `vellum-tune` in the user's own browser storage, which nothing else reads. `VellumFieldTune.destroy()` (run in the page's console while the panel is loaded) removes the panel, its listeners and that key.
<!-- /SHARED:tune -->

## Plain words to settings

<!-- SHARED:words -->
When the user describes the background in plain words, set these. "Try" is where it still looks like Vellum. A default is per mode, so "quieter" or "more" always means against the default of the mode you are changing. Set the attribute on the `.light-table`, never in the stylesheet. Only strength, canvas share and sheet tint have a `-light` and a `-dark` form, so "less colour in dark" leaves light alone; speed and the palette apply to both modes. The rows below are for a page built in light; on a page built in dark, light is the mode that follows, so swap light and dark in the strength rows.

| The user says | Set | Default | Try | Full range |
| :--- | :--- | :--- | :--- | :--- |
| more colour, or less (with their own palette too) | `data-field-strength-light` above 1 for more, below 1 for less; in dark, `data-field-strength-dark` above the dark default for more | light 1; dark automatic (0.3 to 1: Vellum's own lamps 0.55, most Flow palettes 0.3) | light 1.2 to 1.6 (up to 2 for the strongest look), and dark rises with it; dark alone: up to 1 | 0 to 2 |
| quieter, subtler | `data-field-strength-light` and `data-field-strength-dark`, each below the default of its mode | light 1; dark as in the row above | 0.5 to 0.9 times that mode's default (dark at the 0.3 floor: 0.15 to 0.25, which only a value you set can reach) | 0 to 2 |
| calmer, slower | `data-field-speed`, both modes, in every look | 0.35 | 0.15 to 0.3 | 0 to 1 (0 stops it) |
| livelier, faster | `data-field-speed` | 0.35 | 0.4 to 0.6 | as above |
| no movement | `data-field-motion="still"` | moving | | |
| a button to pause the background | `data-field-pause-button` (no value) | no button | | |
| less colour in dark | `data-field-strength-dark` down to about half of its default (at 0.3: 0.15; Vellum's own lamps at 0.55: about 0.3); or, in Flow, `data-field-canvas-share-dark` up | strength as above; canvas share 0.85 | strength about half the default; canvas share 0.9 to 0.95 | strength 0 to 2; canvas share 0 to 1 |
| more colour in dark | `data-field-strength-dark` up | dark automatic, as above | up to 1; a palette in dark at 0.3 can be nearly invisible, so try 0.5 to 1 | 0 to 2 |
| more colour in light | `data-field-canvas-share-light` down (Flow), or `data-field-strength-light` up (Drift and Flow) | canvas share 0.7; strength 1 | canvas share 0.5 to 0.65; strength 1.2 to 1.6 | canvas share 0 to 1; strength 0 to 2 |
| tint on the cards, or more / less | `data-field-sheet-tint` (or its `-light`, `-dark` form) | 0 (off); 0.10 when turned on | bare attribute for 0.10, or 0.05 to 0.25; 0 turns it off | 0 to 1 |
| one colour stronger or fainter | the panel's Each colour, or `--lamp-<letter>-strength` in that mode's rule (colour 1 is `a`) | 1 | | 0 to 2; above 1 deeper, and may leave the window |
| use my brand colours | `data-field-palette`, in every look: a palette made from them (`node tools/derive_ramp.js --palettes`), or their colours as they are | the page's lamps | | 2 to 10 colours; Drift up to 5 |
| a different look | `data-field` | `drift` | | `drift`, `flow`, or a name an added look from `tools/fields/extra/` registers |

Change one setting at a time and look at both modes. After changing strength, `data-field-built-in` or the look, update `--lamp-strength` too: run `node tools/lamp_strength.js` again for Drift, or for Flow on the page's own colours set `--lamp-strength: 1` in both modes (on a page built in dark, dark needs it as much as light), replacing the old number. Plain lamps stop at 1 even when the engine goes up to 2 in light. On a page with a palette, take the pair from Copy settings or run `node tools/palette_lamps.js` again instead.
<!-- /SHARED:words -->

## Body text

Prose is Inter at `--type-body`, in `--color-text-secondary`; `p` is already set that way, so write a `<p>` and leave it. Under a section heading:

- The sentence that opens the section is a standfirst: `--type-lead`, left-aligned, at most about 60 characters wide (`max-width: 60ch`), with `--space-6` between it and the heading. Further paragraphs are plain `<p>` at body size.
- Emphasis is `--color-text-primary`, not a brand colour and not a new weight.
- A heading with one small line under it and nothing else, alone on the table, reads as unfinished. Make the line a standfirst and follow it with what the section is for (a `.btn-primary`), put the text in a sheet (`.card`) with its action, or fold it into the section above.

## The rules that matter most

The full set is GRAMMAR §2, and §4 is the pass-or-fail audit. These are the ones broken most often:

1. **Type carries the hierarchy, never colour.** Geist (`--font-display`) for headlines, card titles and numerals, at weight 800 or 900; Inter (`--font-body`) for prose; JetBrains Mono (`--font-mono`) for every label, badge, unit and button, always in capitals. `h1` to `h6` are already set in Geist. Headline tracking is a role: `--tracking-display`, `--tracking-statement` or `--tracking-title`, never a number (GRAMMAR §2.1).
2. **Headlines are monochrome.** `--color-text-primary`, or `--color-text-on-sunken` inside a cavity. No tint, no gradient, no accent word. A heading stands on its own: no small mono line directly above it. A section number such as `01 ·` or a slide counter is fine (GRAMMAR §2.1).
3. **The primary action is ink, and one button per page takes the brand colour.** `.btn.btn-pill.btn-primary` is near-black in light and near-white in dark. The page's main call-to-action adds `btn-cta` and takes the brand colour (`derive_ramp.js "<hex>" --cta` prints its colours); no other button does, and none ever takes a status hue (GRAMMAR §2.5).
4. **Status colours are state, not brand.** Red, amber and emerald mean failure, warning and live; cyan and purple are yours to name. Use them only for a state you can name. A status dot (`.status-dot`) always sits beside the word for its state (GRAMMAR §2.5, §3.9).
5. **A capsule is a button.** A category tag (`.tag-pill`) is a plain mono label with no edge. A state is a status dot beside its word (`.status-word`), the word in ordinary ink, in a column too. The tinted state pill (`.tag-pill.tag-emerald` and the other tints) is allowed but not the default. Nothing wraps (GRAMMAR §2.7).
6. **The elevation ladder is fixed.** From the back: page, sheet (`.card`), spec drawer (`.spec-drawer-card`), nav (`.nav`), tray (`.tray`, always inside a sheet), field (`.input`), cavity (`.stage-cavity`, opaque and unblurred, always inside a sheet). Skip rungs freely; never reorder them (GRAMMAR §2.2).
7. **Hover is quiet.** A sheet rises 2px, and in light its edge brightens. No glow, no coloured border, no scale (GRAMMAR §2.4). The classes already do this.
8. **Focus is visible and monochrome.** Never remove it (GRAMMAR §2.10).
9. **Brackets have two jobs.** `[+]` / `[-]` marks something that opens and closes, and a placeholder note such as `[ A CANVAS, VIDEO OR LIVE DEMO GOES HERE ]` holds a place. Nothing else is bracketed: counters read `02 / 05`, and a button such as NEW JOB has none. A toggle's button carries `aria-expanded` and `aria-controls`, its handler flips `aria-expanded`, and the mark sits in its own `<span aria-hidden="true">` (GRAMMAR §2.1).
10. **Never set a grey by hand.** Grey text and control edges are solved by the build against the lamps, and the stylesheet ships the result. Use `--color-text-primary`, `--color-text-secondary` and `--color-text-muted` for text and `--color-action-border` for an edge. Do not write a grey hex, an `rgba()` or an `opacity` for them: a hand-set grey passes on a plain ground and fails over a lamp (GRAMMAR §2.6).

Layout is yours: section count, order, grid and length (GRAMMAR §3.1). So are the words and the wordmark (GRAMMAR §3.2).

## What not to do

<!-- SHARED:dont -->
- **Do not ship the tuning panel.** `tools/field-tune.js` is for the user to decide with, on a page you are still building. Remove its script tag before the site is finished.
- **Do not choose a look from the kind of site.** Drift is the default; use Flow, or any other look, only when the user asks for it or for a palette. Do not tell the user which look "suits" their kind of site.
- **Do not edit the stylesheet.** Everything you change goes in your own `<style>` and in the attributes of the `.light-table`. The stylesheet is generated from the token file, and the engine files are not yours to edit either.
- **Do not make a second brand-coloured button.** One main button per page takes the brand colour (`btn-cta`); every other button stays ink, and none takes a status colour or the accent.
- **Do not adjust brand colours by hand.** Pass the brand's real colours as given. A palette you supply is fitted into the lightness window by the engine, in every look. For the lamps you set yourself, in Drift or Flow, nothing is fitted: keep the opacity bounds and the window yourself, with a lower opacity or a lighter step from the ramp tool. Never darken or lighten a colour by hand, and add no colour the brand does not have.
- **Do not write the lamps' gradient, a grey, an `rgba()` or an `opacity` for text.** Use the roles (GRAMMAR §2.6).
<!-- /SHARED:dont -->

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
