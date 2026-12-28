# Design

TEMEX is a dense technical catalog. The page is mostly dimensions, part numbers and prices, so legibility
and exact matching come before decoration. Sources are `src/app/globals.css`, [architecture](ARCHITECTURE.md)
and [project rules](../PROJECT-RULES.md). Use the established labels from the matching locale.

## Type and colour

- IBM Plex Sans and Plex Mono for Latin text and Vazirmatn for Persian, all self-hosted from `public/fonts`
  with no external request. Plex was chosen for tabular figures and unambiguous 1/l/I and 0/O.
- Persian pages use Vazirmatn with a taller line height (`html[lang="fa"] body`).
- Colours are Tailwind v4 tokens in the `@theme` block of `globals.css`, and colour is information, never
  decoration. Navy marks navigation, actions and anything clickable. Amber marks money. Warn marks notices
  that must be read. Each top-level category has one hue as a 3px spine on its tile. Chrome is the dark band
  of the spec-table header and the mobile drawer. Rows already in the cart use a navy tint. Use the tokens
  for new work.
- Small metadata uses `ink-faint`, which stays above WCAG AA contrast.
- Part numbers are ink, not link blue, because most of them are not links.

## Direction and numbers

- Each page sets `lang` and `dir` from its locale (`src/app/[locale]/layout.tsx`). Layout uses logical
  properties (README). Right-to-left is a first-class layout, not a mirror, and some cells have explicit
  right-to-left rules in `globals.css`.
- The `.tech` class marks a dimension, a code or anything matched against a manufacturer catalog. It uses
  the mono face, tabular figures and a pinned left-to-right direction, so a dimension never mirrors.
- Dimensions and part numbers stay in Latin digits in both languages. Prices and counts use Persian digits
  on Persian pages (`formatInt` and `formatPrice` in `src/lib/money.ts`).
- Use invoice formatters for documents. Rial conversion rounds to a whole rial. Catalog display rounding to thousands would change invoice totals.

## Tables and phones

- The family table is one set of markup. Below the `lg` breakpoint `globals.css` folds `.catalog-table`
  rows into cards using each cell's `data-cell` attribute. A new cell needs a `data-cell` and a `grid-area`.
- An opened phone card shows every value the desktop shows, once, and no hidden column
  (`phoneDefs` in `ProductDetails`, held by `e2e/phone-specifications.spec.ts`). The card reads picture with
  price and availability, quantity and ADD, specifications, then documents.
- `.table-card` must not get `overflow`, or the sticky table head stops working.
- Phone inputs are 16px through one rule at the end of `globals.css`. Never disable zoom
  (`e2e/phone-input-size.spec.ts`).
- A category or family has a thumbnail slot and a diagram slot (`src/lib/catalogCallout.ts`). A photo is
  never enlarged into the diagram box.

## Accessibility

- Error messages carry `role="alert"`.
- A link inside a sentence uses `link-inline` so it does not rely on colour alone.
- Playwright with axe checks English and Persian on desktop and phone (`e2e/public-accessibility.spec.ts`).
- On phone cards the visual order is CSS `order` over unchanged markup, so keyboard and screen reader order
  stays specifications first.

## Shared components and conventions

- Shared components live in `src/components`. Examples are `CatalogImage`, `ProductDetails`, `FacetSidebar`,
  `OrderTimeline`, `ConfirmSubmit` and `ReplayBlocked`.
- Browser components outside admin never import the dictionary. The server parent passes words with `textFor`
  (`src/lib/clientText.ts`).
- A page that shows a customer's details sits under `ReplayBlocked`.
- Admin screens arrange locally and write once, with one Save per page. Dirty means different from the
  database. Nothing is written unless every change is valid. Unsaved work is guarded by `UnsavedOrderGuard`.
- Advisory limits such as `MAX_LEGIBLE_COLUMNS` warn in red and never block.
