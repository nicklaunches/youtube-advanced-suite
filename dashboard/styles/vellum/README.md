# Vellum

Vellum is a shadcn/ui theme and a small set of components for data dashboards. It ships as a shadcn registry: the theme (colour tokens in light and dark, a radius scale, shadows), its font, the shadcn/ui components it restyles, and a few components of its own for app shells, headline figures and status.

## Principles

- One floating panel on a quiet backdrop. The app sits on a raised panel with a large radius and a soft outer ring; cards sit on the panel, wells (`inset`) sit inside cards.
- Semantic tokens only. Components use `bg-card`, `text-muted-foreground`, `bg-success-soft` and so on, never raw colours, so a token change restyles everything in both modes.
- Colour is never the only cue. Status colours come with text, an arrow or a sign; status dots are decorative and the state is always said in words too.
- Numbers first. Headline figures use the display face, tabular numerals and a tight line height; labels and notes stay small and muted.
- Pills for controls. Buttons, tabs, toggles, badges and inputs are fully rounded; surfaces use the radius scale.
- Works under a strict Content Security Policy: no inline style attributes and no style elements injected at run time (see below).

## Install

The registry is served as one JSON file per item. The URLs below use a placeholder host; replace `https://example.com/r` with wherever the item files are published.

Everything at once (theme, font, restyled ui components, Vellum components):

```sh
npx shadcn@latest add https://example.com/r/vellum.json
```

Or item by item, for example:

```sh
npx shadcn@latest add https://example.com/r/vellum-theme.json
npx shadcn@latest add https://example.com/r/font-plus-jakarta-sans.json
npx shadcn@latest add https://example.com/r/button.json https://example.com/r/badge.json https://example.com/r/stat-strip.json
```

Items that depend on each other name each other by URL, so `stat-strip` or `top-nav` pull in the restyled `button` and `sheet` they import. To install by short name instead, add the registry to `components.json`:

```json
{
  "registries": {
    "@vellum": "https://example.com/r/{name}.json"
  }
}
```

and run `npx shadcn@latest add @vellum/stat-strip`.

### Items

- `vellum` (`registry:style`): everything below except the self-hosted font, plus forced-colours outlines for the active state of tabs, toggles and nav links.
- `vellum-theme` (`registry:theme`): the tokens in `:root` and `.dark`, their Tailwind mappings, the radius scale, `shadow-control`, `shadow-card`, `shadow-panel`, `font-display` and `font-mono`.
- `font-plus-jakarta-sans` (`registry:font`): Plus Jakarta Sans as `--font-sans`, through `next/font/google` in Next.js and through `@fontsource-variable/plus-jakarta-sans` elsewhere.
- `plus-jakarta-sans-self-hosted` (`registry:file`): instead of the font item, an `@font-face` rule and the `--font-sans` stack in `app/plus-jakarta-sans.css`, imported from your global CSS, and the font licence in `public/fonts/`. Copy `plus-jakarta-sans-latin-wght-normal.woff2` into `public/fonts/` by hand: registry files carry text only.
- `alert`, `badge`, `button`, `calendar`, `card`, `dialog`, `dropdown-menu`, `input`, `native-select`, `popover`, `scroll-area`, `sheet`, `skeleton`, `table`, `tabs`, `toggle`, `toggle-group`, `tooltip` (`registry:ui`): the shadcn/ui components Vellum restyles or patches. They replace the stock files of the same name.
- `accent-card`, `app-shell`, `fact-chips`, `icon-tile`, `progress-meter`, `stat-strip`, `status-dot`, `top-nav` (`registry:component`): the Vellum components, installed to `components/vellum/`.

Other shadcn/ui components (breadcrumb, checkbox, collapsible, empty, label, separator and the rest) are used as they come from shadcn/ui and pick up the theme through the tokens.

## Tokens

All colours are oklch. Each token is a CSS variable on `:root` (light) and `.dark`, mapped to Tailwind in `@theme inline` as `--color-<name>`, so `--brand` is used as `bg-brand`, `text-brand-foreground` and so on. The table is generated from `tokens.css` by `npm run build:registry`.

<!-- tokens:start -->

| Token                       | Light                              | Dark                                | Use                                                       |
| --------------------------- | ---------------------------------- | ----------------------------------- | --------------------------------------------------------- |
| `--radius`                  | `1.25rem`                          | same as light                       | Base corner radius; the radius scale derives from it.     |
| `--background`              | `oklch(0.885 0.018 258)`           | `oklch(0.165 0.014 262)`            | Page backdrop behind the floating panel.                  |
| `--foreground`              | `oklch(0.2 0.018 265)`             | `oklch(0.955 0.006 255)`            | Body text.                                                |
| `--panel`                   | `oklch(0.974 0.005 255)`           | `oklch(0.2 0.016 262)`              | The floating panel that holds the app.                    |
| `--panel-foreground`        | `oklch(0.2 0.018 265)`             | `oklch(0.955 0.006 255)`            | Text on the matching surface or fill.                     |
| `--card`                    | `oklch(1 0 0)`                     | `oklch(0.245 0.017 262)`            | Cards, inputs and outline buttons.                        |
| `--card-foreground`         | `oklch(0.2 0.018 265)`             | `oklch(0.955 0.006 255)`            | Text on the matching surface or fill.                     |
| `--inset`                   | `oklch(0.958 0.009 255)`           | `oklch(0.285 0.018 262)`            | Wells inside cards: tracks, chips, table heads.           |
| `--inset-foreground`        | `oklch(0.2 0.018 265)`             | `oklch(0.955 0.006 255)`            | Text on the matching surface or fill.                     |
| `--popover`                 | `oklch(1 0 0)`                     | `oklch(0.27 0.018 262)`             | Menus, popovers and dialogs' surfaces.                    |
| `--popover-foreground`      | `oklch(0.2 0.018 265)`             | `oklch(0.955 0.006 255)`            | Text on the matching surface or fill.                     |
| `--primary`                 | `oklch(0.21 0.018 265)`            | `oklch(0.94 0.008 255)`             | Primary buttons, active tabs and pills.                   |
| `--primary-foreground`      | `oklch(0.985 0.003 255)`           | `oklch(0.2 0.018 265)`              | Text on the matching surface or fill.                     |
| `--secondary`               | `oklch(0.948 0.01 258)`            | `oklch(0.31 0.018 262)`             | Secondary buttons.                                        |
| `--secondary-foreground`    | `oklch(0.24 0.02 265)`             | `oklch(0.955 0.006 255)`            | Text on the matching surface or fill.                     |
| `--muted`                   | `oklch(0.948 0.01 258)`            | `oklch(0.3 0.018 262)`              | Quiet fills and skeletons.                                |
| `--muted-foreground`        | `oklch(0.47 0.022 262)`            | `oklch(0.75 0.02 258)`              | Secondary text, labels, notes.                            |
| `--accent`                  | `oklch(0.94 0.014 262)`            | `oklch(0.32 0.022 265)`             | Hover and selected rows.                                  |
| `--accent-foreground`       | `oklch(0.21 0.018 265)`            | `oklch(0.955 0.006 255)`            | Text on the matching surface or fill.                     |
| `--destructive`             | `oklch(0.55 0.2 27)`               | `oklch(0.7 0.16 25)`                | Destructive actions and error text.                       |
| `--destructive-foreground`  | `oklch(0.99 0.005 27)`             | `oklch(0.18 0.04 28)`               | Text on the matching surface or fill.                     |
| `--border`                  | `oklch(0.91 0.01 258)`             | `oklch(0.32 0.018 262)`             | Hairlines and card borders.                               |
| `--input`                   | `oklch(0.64 0.02 260)`             | `oklch(0.56 0.02 260)`              | Form control borders.                                     |
| `--ring`                    | `oklch(0.52 0.2 277)`              | `oklch(0.7 0.15 277)`               | Focus rings.                                              |
| `--brand`                   | `oklch(0.5 0.21 277)`              | `oklch(0.56 0.2 277)`               | The brand colour: brand buttons, accent card, icon tiles. |
| `--brand-foreground`        | `oklch(0.985 0.01 277)`            | `oklch(0.99 0.006 277)`             | Text on the matching surface or fill.                     |
| `--brand-soft`              | `oklch(0.945 0.03 277)`            | `oklch(0.32 0.07 277)`              | Soft status fill for badges and dot rings.                |
| `--brand-soft-foreground`   | `oklch(0.44 0.2 277)`              | `oklch(0.86 0.07 277)`              | Text on the matching soft fill.                           |
| `--success`                 | `oklch(0.52 0.13 152)`             | `oklch(0.72 0.15 150)`              | Solid status fill.                                        |
| `--success-foreground`      | `oklch(0.985 0.01 152)`            | `oklch(0.2 0.04 150)`               | Text on the matching surface or fill.                     |
| `--success-soft`            | `oklch(0.948 0.04 155)`            | `oklch(0.3 0.05 155)`               | Soft status fill for badges and dot rings.                |
| `--success-soft-foreground` | `oklch(0.42 0.11 152)`             | `oklch(0.86 0.1 152)`               | Text on the matching soft fill.                           |
| `--warning`                 | `oklch(0.79 0.15 78)`              | `oklch(0.8 0.14 80)`                | Solid status fill.                                        |
| `--warning-foreground`      | `oklch(0.27 0.06 60)`              | `oklch(0.24 0.05 60)`               | Text on the matching surface or fill.                     |
| `--warning-soft`            | `oklch(0.962 0.045 88)`            | `oklch(0.31 0.05 80)`               | Soft status fill for badges and dot rings.                |
| `--warning-soft-foreground` | `oklch(0.44 0.1 60)`               | `oklch(0.88 0.1 85)`                | Text on the matching soft fill.                           |
| `--danger`                  | `oklch(0.55 0.2 30)`               | `oklch(0.7 0.16 28)`                | Solid status fill.                                        |
| `--danger-foreground`       | `oklch(0.99 0.005 30)`             | `oklch(0.18 0.04 28)`               | Text on the matching surface or fill.                     |
| `--danger-soft`             | `oklch(0.95 0.03 28)`              | `oklch(0.31 0.06 25)`               | Soft status fill for badges and dot rings.                |
| `--danger-soft-foreground`  | `oklch(0.47 0.17 28)`              | `oklch(0.86 0.08 28)`               | Text on the matching soft fill.                           |
| `--info`                    | `oklch(0.53 0.14 245)`             | `oklch(0.72 0.12 240)`              | Solid status fill.                                        |
| `--info-foreground`         | `oklch(0.985 0.01 245)`            | `oklch(0.18 0.03 245)`              | Text on the matching surface or fill.                     |
| `--info-soft`               | `oklch(0.95 0.025 245)`            | `oklch(0.31 0.05 245)`              | Soft status fill for badges and dot rings.                |
| `--info-soft-foreground`    | `oklch(0.44 0.13 248)`             | `oklch(0.86 0.07 240)`              | Text on the matching soft fill.                           |
| `--chart-1`                 | `oklch(0.52 0.2 277)`              | `oklch(0.66 0.17 277)`              | Chart series slot, in fixed order.                        |
| `--chart-2`                 | `oklch(0.68 0.17 45)`              | `oklch(0.68 0.16 45)`               | Chart series slot, in fixed order.                        |
| `--chart-3`                 | `oklch(0.62 0.12 185)`             | `oklch(0.68 0.12 185)`              | Chart series slot, in fixed order.                        |
| `--chart-4`                 | `oklch(0.66 0.13 80)`              | `oklch(0.7 0.14 78)`                | Chart series slot, in fixed order.                        |
| `--chart-5`                 | `oklch(0.67 0.17 350)`             | `oklch(0.66 0.17 350)`              | Chart series slot, in fixed order.                        |
| `--chart-6`                 | `oklch(0.56 0.15 148)`             | `oklch(0.64 0.15 148)`              | Chart series slot, in fixed order.                        |
| `--chart-7`                 | `oklch(0.6 0.14 235)`              | `oklch(0.66 0.13 235)`              | Chart series slot, in fixed order.                        |
| `--chart-8`                 | `oklch(0.58 0.2 25)`               | `oklch(0.63 0.19 25)`               | Chart series slot, in fixed order.                        |
| `--chart-grid`              | `oklch(0.93 0.008 258)`            | `oklch(0.3 0.016 262)`              | Chart grid lines.                                         |
| `--chart-axis`              | `oklch(0.82 0.012 258)`            | `oklch(0.42 0.02 262)`              | Chart axes and cursor.                                    |
| `--chart-fill-from`         | `oklch(0.52 0.2 277 / 28%)`        | `oklch(0.66 0.17 277 / 32%)`        | Area fill gradient under a line.                          |
| `--chart-fill-to`           | `oklch(0.52 0.2 277 / 0%)`         | `oklch(0.66 0.17 277 / 0%)`         | Area fill gradient under a line.                          |
| `--heat-0`                  | `oklch(0.948 0.01 258)`            | `oklch(0.3 0.018 262)`              | Heat grid step, from unknown to most.                     |
| `--heat-0-foreground`       | `oklch(0.47 0.022 262)`            | `oklch(0.75 0.02 258)`              | Text on the matching surface or fill.                     |
| `--heat-1`                  | `oklch(0.78 0.09 277)`             | `oklch(0.44 0.11 277)`              | Heat grid step, from unknown to most.                     |
| `--heat-1-foreground`       | `oklch(0.2 0.018 265)`             | `oklch(0.97 0.006 277)`             | Text on the matching surface or fill.                     |
| `--heat-2`                  | `oklch(0.68 0.14 277)`             | `oklch(0.55 0.15 277)`              | Heat grid step, from unknown to most.                     |
| `--heat-2-foreground`       | `oklch(0.18 0.03 277)`             | `oklch(0.99 0.006 277)`             | Text on the matching surface or fill.                     |
| `--heat-3`                  | `oklch(0.54 0.19 277)`             | `oklch(0.69 0.15 277)`              | Heat grid step, from unknown to most.                     |
| `--heat-3-foreground`       | `oklch(0.99 0.005 277)`            | `oklch(0.17 0.03 277)`              | Text on the matching surface or fill.                     |
| `--heat-4`                  | `oklch(0.42 0.19 277)`             | `oklch(0.82 0.1 277)`               | Heat grid step, from unknown to most.                     |
| `--heat-4-foreground`       | `oklch(0.99 0.005 277)`            | `oklch(0.17 0.03 277)`              | Text on the matching surface or fill.                     |
| `--shadow-color`            | `oklch(0.3 0.04 262 / 7%)`         | `oklch(0 0 0 / 28%)`                | Colour of the control, card and panel shadows.            |
| `--shadow-color-strong`     | `oklch(0.3 0.04 262 / 14%)`        | `oklch(0 0 0 / 45%)`                | Colour of the control, card and panel shadows.            |
| `--panel-ring`              | `oklch(1 0 0 / 55%)`               | `oklch(1 0 0 / 5%)`                 | The soft outer ring around the panel.                     |
| `--backdrop-glow-1`         | `oklch(0.7227 0.1894 50.19 / 12%)` | `oklch(0.6756 0.1796 49.61 / 7%)`   | A glow drifting on the backdrop; low alpha, replaceable.  |
| `--backdrop-glow-2`         | `oklch(0.7227 0.1894 50.19 / 8%)`  | `oklch(0.6756 0.1796 49.61 / 4.5%)` | A glow drifting on the backdrop; low alpha, replaceable.  |
| `--backdrop-glow-3`         | `oklch(0.84 0.12 72 / 11%)`        | `oklch(0.72 0.13 64 / 4.5%)`        | A glow drifting on the backdrop; low alpha, replaceable.  |
| `--up`                      | `var(--success)`                   | same as light                       | Rising and falling figures.                               |
| `--down`                    | `var(--danger)`                    | same as light                       | Rising and falling figures.                               |
| `--notice`                  | `var(--warning-soft)`              | same as light                       | Notice banners.                                           |
| `--notice-border`           | `var(--warning)`                   | same as light                       | Notice banners.                                           |
| `--notice-foreground`       | `var(--warning-soft-foreground)`   | same as light                       | Text on the matching surface or fill.                     |

<!-- tokens:end -->

Beyond colours, the theme sets:

| Token                           | Value                                                             | Use                                                                                                    |
| ------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `--radius-sm` to `--radius-4xl` | `0.6`, `0.8`, `1`, `1.4`, `1.8`, `2.2` and `2.6` times `--radius` | `rounded-sm` for wells and icon tiles, `rounded-lg` for cards, `rounded-xl` for the panel and dialogs. |
| `--shadow-control`              | one hairline shadow                                               | Buttons, inputs, active tabs.                                                                          |
| `--shadow-card`                 | a hairline and a soft drop                                        | Cards, menus, popovers.                                                                                |
| `--shadow-panel`                | the panel ring and a deep soft drop                               | The app panel and dialogs.                                                                             |
| `--font-display`                | follows `--font-sans`                                             | Headings and headline figures (`font-display`).                                                        |
| `--font-mono`                   | the system monospace stack                                        | Code and identifiers.                                                                                  |

## Components

The ui components keep the shadcn/ui API; the variants Vellum adds are listed here.

| Component | Added variants                                                           |
| --------- | ------------------------------------------------------------------------ |
| `Button`  | `variant="brand"`: a solid brand-coloured button.                        |
| `Badge`   | Soft status variants `brand`, `success`, `warning`, `danger`, `info`.    |
| `Card`    | `variant="inset"`: a well inside another card, without border or shadow. |

### AccentCard

A solid brand surface for one highlighted statement. Use at most one per view.

| Prop       | Type        | Notes                                                             |
| ---------- | ----------- | ----------------------------------------------------------------- |
| `children` | `ReactNode` | The highlighted message, set large.                               |
| `eyebrow`  | `ReactNode` | A short label in a pill above the message, for example "Insight". |
| `icon`     | `ReactNode` | A small icon before the eyebrow.                                  |
| `action`   | `ReactNode` | A link or button at the top right.                                |
| `footer`   | `ReactNode` | Smaller supporting text, such as the source of a number.          |

### AppShell

The page backdrop and the floating panel that holds the app. On phones the panel fills the screen; from the `sm` breakpoint it floats on the backdrop with a large radius and the `shadow-panel` ring.

| Prop     | Type        | Notes                                                    |
| -------- | ----------- | -------------------------------------------------------- |
| `header` | `ReactNode` | The bar at the top of the panel, usually a `TopNav`.     |
| `footer` | `ReactNode` | A quiet line at the foot of the panel.                   |
| `glow`   | `boolean`   | The soft glows drifting on the backdrop. Default `true`. |

The backdrop CSS (`.vellum-backdrop`, `.vellum-glow` and three `@keyframes`) ships with the item. Only `transform` and `opacity` animate; the glows stand still under reduced motion and disappear in forced colours, in print and below `sm`.

### FactChips

A row of small muted chips under a page title, one fact each.

| Prop    | Type                                          | Notes                                                                                         |
| ------- | --------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `items` | `(ReactNode \| null \| undefined \| false)[]` | Short facts such as "39 videos"; empty entries are skipped and an empty list renders nothing. |

### IconTile

A coloured rounded square that carries one icon, for stat tiles, list rows and the brand mark.

| Prop    | Type                                                                   | Notes                                                                           |
| ------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `tone`  | `"brand" \| "success" \| "warning" \| "danger" \| "info" \| "neutral"` | Default `brand`.                                                                |
| `size`  | `"sm" \| "default" \| "lg"`                                            | 32, 40 or 48 px.                                                                |
| `label` | `string`                                                               | Names the icon for assistive technology; without it the tile is hidden from it. |

`iconTileVariants` is exported for other elements that want the same look.

### ProgressMeter

A measured share as a bar on an inset track, with the value in a chip at the end of the fill (or just past it when the fill is too short). It has the `meter` role; the width is set through the CSSOM after mount, so the server-rendered HTML has no style attribute.

| Prop        | Type                | Notes                                                                        |
| ----------- | ------------------- | ---------------------------------------------------------------------------- |
| `value`     | `number`            | Required.                                                                    |
| `max`       | `number`            | Default `100`.                                                               |
| `label`     | `string`            | Required: the accessible name.                                               |
| `valueText` | `string`            | Text in the chip and the value read out; defaults to the rounded percentage. |
| `size`      | `"sm" \| "default"` | `sm` is a thin bar without the chip.                                         |

### StatStrip, StatStripItem, StatList, StatListItem

Headline figures in one card, split by hairlines. `StatStrip` lays its items out as tiles, `StatList` as a dense two-column list.

| Prop      | On          | Type                    | Notes                                                     |
| --------- | ----------- | ----------------------- | --------------------------------------------------------- |
| `columns` | `StatStrip` | `2 \| 3 \| 4 \| 5 \| 6` | Tiles per row once the strip is wide enough. Default `4`. |
| `label`   | items       | `ReactNode`             | Required.                                                 |
| `value`   | items       | `ReactNode`             | Required.                                                 |
| `icon`    | items       | `ReactNode`             | Usually an `IconTile`.                                    |
| `change`  | items       | `ReactNode`             | Usually a soft `Badge` with an arrow and a sign.          |
| `note`    | items       | `ReactNode`             | Small text under the label or value.                      |

### StatusDot

A small coloured dot for a state such as fresh, stale or failed. It is hidden from assistive technology: say the state in text too.

| Prop    | Type                                                        | Notes                                      |
| ------- | ----------------------------------------------------------- | ------------------------------------------ |
| `tone`  | `"success" \| "warning" \| "danger" \| "info" \| "neutral"` | Default `neutral`.                         |
| `pulse` | `boolean`                                                   | A slow pulse, only when motion is allowed. |

`statusDotVariants` is exported too.

### TopNav

The app bar: brand, the views as tabs and actions on the right. On phones the tabs move into a sheet opened by a menu button.

| Prop            | Type                                 | Notes                                                                                                                                                        |
| --------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `brand`         | `ReactNode`                          | Required: the product mark, usually a link home.                                                                                                             |
| `items`         | `{ href, label, current?, icon? }[]` | Required. `current` sets `aria-current="page"`; `icon` shows in the phone menu.                                                                              |
| `variant`       | `"track" \| "flat"`                  | `track`: the tabs sit in a raised pill track and the active one is filled. `flat`: no track, the active tab is a raised card-coloured pill. Default `track`. |
| `actions`       | `ReactNode`                          | Controls at the right.                                                                                                                                       |
| `meta`          | `ReactNode`                          | Shown beside the tabs while they sit on their own row.                                                                                                       |
| `sheetContent`  | `ReactNode`                          | Extra content in the phone menu, under the links.                                                                                                            |
| `children`      | `ReactNode`                          | A row under the bar, such as a breadcrumb.                                                                                                                   |
| `linkComponent` | `ElementType`                        | The link element, for example `next/link`; defaults to `a`.                                                                                                  |
| `label`         | `string`                             | Accessible name of the navigation landmark. Default "Main".                                                                                                  |

## Changing the brand colour

The brand is one hue (277) used by `--brand`, `--brand-soft`, `--ring`, `--chart-1`, the heat scale and the chart fill. To change it, set the new values for those tokens in both `:root` and `.dark`, keeping the lightness of each step, then check the contrast (below). `--primary` is a near-black ink in light mode and a near-white in dark mode; it is not the brand colour.

## Changing the glow colours

The three backdrop glows read `--backdrop-glow-1`, `--backdrop-glow-2` and `--backdrop-glow-3`. Any colour works; keep the alpha low, as the defaults do, because the glows show around the panel edges and should not compete with content. Set them in both `:root` and `.dark`, or pass `glow={false}` to `AppShell` to turn the backdrop off.

## Content Security Policy

Vellum's dashboard is served with a strict CSP that refuses inline style attributes and style elements added at run time. Some shadcn/ui and Radix parts do both, so these components are patched:

- `dialog` and `sheet`: a plain overlay in place of Radix's, which wraps the page in a scroll lock that injects a style element. The overlay locks page scroll through the CSSOM instead; focus is still trapped and the rest of the page hidden from assistive technology.
- `dropdown-menu`: non-modal by default, for the same reason.
- `scroll-area`: a native scroll container with thin scrollbars in place of Radix ScrollArea, whose viewport renders a style element.
- `toggle-group`: the gap is set through the CSSOM rather than a style attribute.
- `progress-meter`: the fill width is set through the CSSOM after mount.

The patched components keep the stock exports and `data-slot` names, so code written for stock shadcn/ui still works. If your app has no CSP, they work the same.

## Accessibility

- Contrast: every text and control pair the components use, in light and dark, is checked against WCAG 2 (4.5:1 for text, 3:1 for focus rings, control borders and data marks) by `scripts/check-theme-contrast.ts`, together with the separation of the chart colours under simulated colour-vision deficiency and the steps of the heat scale. Run it after changing a token.
- Focus: every interactive component shows a 3 px ring in `--ring` (at half opacity) on keyboard focus.
- Forced colours: the `vellum` item adds outlines in `Highlight` for the active tab, toggle and nav link and fills checked boxes and meters with `Highlight`; the backdrop is removed.
- Reduced motion: the backdrop glows stop, the status dot does not pulse and the progress meter does not animate.

## Licence

Vellum is released under the MIT licence.

The font, Plus Jakarta Sans, is licensed under the SIL Open Font License, Version 1.1: Copyright 2020 The Plus Jakarta Sans Project Authors (https://github.com/tokotype/PlusJakartaSans). The full licence text ships as `plus-jakarta-sans-OFL.txt` with the self-hosted font item.
