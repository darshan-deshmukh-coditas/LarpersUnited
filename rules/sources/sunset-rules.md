<!-- vendored from node_modules/@coditas-ai/sunset-ui/agents/rules.md; version 0.18.0; sha256: 3aa038cb63d3da2badbfc842e8e6f5726f1c0a642456d6aa4ad85d50affa632f -->
---
name: rules.md
version: 0.18.0
status: stable
updated: 2026-12-09
---
> @coditas-ai/sunset-ui 0.18.0. Generated, do not edit. The real copy is node_modules/@coditas-ai/sunset-ui/agents/rules.md.

# Sunset UI: rules

The system-level instructions for writing code with @coditas-ai/sunset-ui. Follow every one. They're the same rules the docs site states; this file gathers them in one place.

## The rules

- Sunset components cannot be restyled; never pass className, style, asChild or render.
- Use layout props or your own wrapper elements for layout.
- Everything must be inside SunsetProvider.
- Picture icons use weight="duotone". Glyphs (check, minus, plus, x, carets, arrows, chevrons, dots, spinner) use the default weight. Sunset gives every Phosphor icon the bold line.
- Dialog (centred) to confirm, for a one-step create or edit form of any length (`size` md/lg for a wide one; a tall one scrolls with its title and buttons in view), a blocking decision or a one-item preview; a drawer (side Sheet) for list-row detail, filters and settings, or a side task, never a create or edit form; a multi-step form gets its own page. Inside a dialog: no decorative hints or info alerts, but a field description for a needed format or limit, and one destructive Alert for an error the action returned, are fine. Never a drawer on a drawer or a dialog on a dialog; a dialog on a drawer is fine.
- Gaps between blocks in the content area are 12px. Never set your own gap: Grid, StatCardRow, a row Stack of cards, Page, Section and SidebarInset already use it.
- Cards in a GridItem or a row Stack share the row's height (CardFooter at the bottom) and, in a Stack, its width. A CardContent with a Table or a list of ListRows/Items stops at 480px with Show all. Don't set card heights or widths yourself.
- Never copy Sunset source into an app or fetch component code from upstream vendors — install the package (@coditas-ai/sunset-ui).

## The styling policy

Sunset components can't be restyled. That's the point of the library: the same component looks the same
in every Coditas app.

- **No `className`, `style`, `asChild` or `render`.** TypeScript rejects them on every component, and
  at runtime they're dropped, whether they come from plain JavaScript, `as any` or a spread object. In
  development each component warns once, naming itself and the props it dropped:
  `[sunset-ui] <Button> doesn't accept className, style; dropped.` Production drops them silently.
- **No styling under other names** either: a chart tooltip's `wrapperStyle`, `classNames` on `Calendar`,
  `className` inside toast options.
- **For layout, wrap the component in your own element**:
  `<div className="mt-4"><Button>Save</Button></div>`. Some components also take [layout
  props](#layout).
- **Don't target Sunset's internals from your CSS.** Its internal classes, `data-slot` attributes and DOM
  structure can change in any release, including a patch.
- **It's a guardrail, not a security boundary.** It stops accidental and casual restyling. Someone
  determined can still reach a component through React's internals; that isn't supported.

Three components accept some of these props for structural reasons: see Styling policy &
exceptions.

**Status colours are yours to read.** For your own status markers (a dot, a row tint, a chart series),
use Sunset's status tokens rather than your own hex values: `--sunset-status-success`,
`--sunset-status-warning` and `--sunset-status-info`, each with `-foreground` (text on it), `-subtle` (a
tinted background) and `-subtle-foreground` (text on that), and `--sunset-destructive` with
`--sunset-destructive-subtle` for errors. They're stable: a rename or removal is a breaking change.
Read them with `var(...)`; never set them.

## Exceptions

Every Sunset component rejects `className`, `style`, `asChild` and `render` (see the styling
policy). **Three components accept some of them**, because
they have to. Everything else is sealed.

| Component | Accepts | Why |
|---|---|---|
| `HoverCardTrigger` | `asChild`, `className`, `style` | A *passive* trigger: it wraps existing content (a link, a name) that shows a card on hover. It doesn't create a new control, so there's no nested-button risk, and it has no styling of its own to protect. |
| `ContextMenuTrigger` | `asChild`, `className`, `style` | Also passive: the area that opens the menu on right-click is your own content. Its only style is turning off text selection. |
| `InputGroupButton` | `asChild`, `className`, `style` | Sunset's own compositions (Combobox's trigger) need `asChild` on it. It merges a `className` with its own classes rather than replacing them. |

### Sealed since 0.2.0

`Accordion`, `ToggleGroup`, `Calendar` and `InputOTP` used to be on this list, on the belief that their
prop types (discriminated unions) couldn't be sealed. They can: since 0.2.0 they're sealed like every
other component, and each variant still type-checks as before. `Calendar` also rejects react-day-picker's
`classNames`, `styles` and `modifiers*`, and `InputOTP` its `containerClassName` and `render`.

### What "sealed" means

- **In TypeScript**, the props aren't in the component's type, so passing one is a compile error.
- **At runtime**, the component drops them before they reach the DOM, and warns once in development.
- **It's a guardrail, not a security boundary.** It prevents accidental restyling. It can't stop code
  that reaches into React's internals, and that isn't supported.

## Sunset's variables

From the package's tokens.json (`$extensions["com.coditas.sunset"].policy`); the values are in tokens.md.

- Inside `SunsetProvider`, your own CSS may read Sunset's colour, font and radius variables (`--sunset-*`) with `var()`.
- Never set or override any `--sunset-*` or `--sn-*` variable.
- The `--sn-*` variables are internal: `styles.css` emits one only when a component uses it, and they may change without notice.
- The layout variables (`--sunset-space-*`, `--sunset-grid-gap`, `--sunset-sidebar-width-icon`, `--sunset-topbar-height`, `--sunset-card-padding*`, `--sunset-item-padding-x*`, `--sunset-card-blur`, `--sunset-ring-width`), the motion variables (`--sunset-duration-*`, `--sunset-ease-*`), the type scale (`--sunset-text-*`), elevation (`--sunset-elevation-*`), the stacking layers (`--sunset-z-*`) and `--sunset-card-fill-opacity` are public, with the colours, fonts and radius.

## SunsetProvider

Wrap your app, or the part of it that uses Sunset, once:

```tsx
import { SunsetProvider } from "@coditas-ai/sunset-ui"

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SunsetProvider theme="light">{children}</SunsetProvider>
      </body>
    </html>
  )
}
```

It does three things:

- **Scopes Sunset's styles and theme** to the element it renders, and gives dialogs, menus and toasts a
  container to open into.
- **Includes a `TooltipProvider`**, so tooltips work anywhere without their own setup.
- **Resolves the theme** for every component inside.

`theme` is `"light"` (the default), `"dark"` or `"system"` (follows the operating system live). If
your app has its own theme switch, pass its resolved value (`"light"` or `"dark"`) rather than running
two theme systems. Providers can be nested: each sets the theme for everything inside it.

**Without a provider, components that open over the page throw on their first render in development**,
naming the component: the page goes blank. In production they fall back to an unstyled, light
container and warn once.

## Layout

For page layout, use `Page` (the blocks of a page), `PageHeader` (its title, description and actions), `Section` (vertical space between blocks), `Grid` with
`GridItem` (12 columns) and `Stack` (a row or column with a gap). A few other components take layout
props. For anything else, use the wrapper pattern above.

| Component | Layout props |
|---|---|
| `Stack` | `direction`, `gap`, `align`, `justify`, `wrap` |
| `Grid` | `gap` |
| `GridItem` | `span`, `spanMd`, `spanLg` (1 to 12) |
| `Button` | `fullWidth`, `square` (icon-only), `noHover`, `href` (renders a link) |
| `Input` | `size` (`default`, `sm`) |
| `SelectTrigger`, `ComboboxInput` | `fullWidth` |
| `Avatar` | `shape` (`circle`, `square`), `size` |
| `Card` | `size` (`default`, `sm`) |
| `SheetContent`, `DrawerContent` | `size` (`sm` to `full`) |
| `DropdownMenuContent` | `width` (`auto`, `trigger`, `sm`, `default`, `lg`) |
| `ScrollArea`, `CarouselContent` | `height`, `maxHeight` |
| `ChartContainer` | `height`, `minHeight` |
| `Carousel` | `itemsPerView` (1 to 4) |
| `SidebarProvider` | `width`, `widthIcon`, `widthMobile` |
| `SidebarMenuButton` | `variant="highlighted"` for one prominent action |

## Dialog or drawer

Which overlay to open. A Dialog sits in the middle of the page; a drawer is a Sheet that slides in from the side. Both stay in Sunset: pick by what the user is doing.

### Use a Dialog

- To confirm, delete or discard. For a yes/no question that must not close on an outside click, use AlertDialog.
- For a create or edit form in one step, of any length. Two columns or many fields: `size="md"` or
  `"lg"`. A tall form scrolls inside the dialog, with its title and buttons always in view. A form in
  several steps gets its own page.
- For a decision that must block the page until the user makes it.
- To preview one item that has no list around it.

### Use a drawer (Sheet)

- For the detail of a list row, while the list stays in view beside it.
- For filters and settings panels.
- For a side task the user does while still reading the page.

### What goes inside a dialog

- No decorative hint text and no informational alerts: the title and the fields say it.
- A field's own description is fine when the user must know a format or limit before acting: accepted
  file types, a maximum size, a date format.
- One destructive `Alert` is fine for an error the dialog's action returned: a failed save, or a rejected
  upload with what was wrong (the missing columns, the bad rows). Keep the dialog open so the user can
  fix it (AlertDialogAction's `closeOnClick={false}`, or don't close on a failed submit).

### On phones

Both open as a bottom drawer (Drawer), which the user can drag closed.

### Stacking

- Never a drawer on a drawer.
- Never a dialog on a dialog.
- A dialog on a drawer is allowed: for example, "Discard changes?" when the user closes a drawer with unsaved edits (Dialog's `confirmDiscard` does this for a Dialog).

## Common mistakes

- **No `SunsetProvider`.** Components that open over the page (dialogs, menus, popovers, selects)
  need it. Without it they throw in development, so the page goes blank rather than the dialog failing
  later: most on their first render, `Select`, `Tooltip` and `DropdownMenu` when they open. In production
  they fall back to working unstyled and warn once.
- **Sunset inside your own modal.** A modal of your app's own (not Sunset's `Dialog`) that renders into
  `<body>` puts the Sunset parts inside it outside the provider's element, where Sunset's colours and
  sizes live, so they lose their look. Render it into Sunset's container instead: most modal libraries
  take a `container` prop, and `useSunsetPortalContainer("MyModal")` returns it.
- **Setting a value without its handler.** `checked` without `onCheckedChange`, `value` without
  `onValueChange`, `open` without `onOpenChange`: the control freezes, and clicking it does nothing. Pass
  both, or use the `default…` prop (`defaultChecked`, `defaultValue`, `defaultOpen`) to let the component
  manage itself.
- **Putting a control inside a trigger.** A trigger (`DialogTrigger`, `PopoverTrigger`, `TooltipTrigger`,
  …) merges onto a single Sunset control: a `Button`, a `Toggle`, an input, another trigger, a menu item.
  Anything else (text, an icon, an `Avatar` or `Badge`) is content, and the trigger renders its own button
  around it. What doesn't work is a control that isn't one of those inside a trigger, such as your own
  button or a `ToggleGroup`: it ends up nested inside the trigger's button, and Sunset logs an error in
  development. For a tooltip, `merge` on `TooltipTrigger` puts it on your own element directly.

## Lint rules

The package ships ESLint rules for these rules, so a mistake shows in the editor rather than in review.
With ESLint 9 and `typescript-eslint`'s parser for `.tsx`:

```js
// eslint.config.mjs
import sunset from "@coditas-ai/sunset-ui/eslint"
import tseslint from "typescript-eslint"

export default [
  { files: ["**/*.{jsx,tsx}"], languageOptions: { parser: tseslint.parser }, ...sunset.configs.recommended },
]
```

| Rule | Catches |
|---|---|
| `sunset/no-seal-bypass` | `className`, `style`, `asChild` or `render` on a Sunset component, also in a spread object or toast options |
| `sunset/no-raw-color` | A hex, `rgb()` or other colour value in JSX: read a Sunset token instead |
| `sunset/no-arbitrary-values` | A Tailwind arbitrary value (`w-[13px]`) in your own `className` |
| `sunset/no-token-override` | Setting a `--sunset-*` or `--sn-*` variable |
| `sunset/no-foreign-ui-imports` | Another component kit, other icon sets, or copied component source (`components/ui`); `{ allow: [...] }` lets one through |
| `sunset/require-provider` | An app root (`app/layout`, or the file that calls `createRoot`) without `SunsetProvider` |
| `sunset/controlled-pair` | `checked`, `value`, `open` or `pressed` without its handler |
| `sunset/trigger-child` | Your own `<button>`, `<a>`, `<input>` or `<select>` inside a trigger |
| `sunset/overlay-stacking` | A dialog in a dialog, or a drawer in a drawer |
| `sunset/icon-weight` (warning) | A picture icon without `weight="duotone"`, or a glyph with a weight |
| `sunset/no-own-gap` (warning) | Your own element setting `gap` |
| `sunset/card-size` (warning) | A wrapper setting a `Card`'s height or width |

## When something is missing

Fill in the **[Sunset request form](https://forms.gle/CDDGwNeMXHQZkq1UA)** and choose the type: **bug**, **new
variant** (a new option on an existing component), **new component**, or **question**. For a bug,
include the component, the package version, what you tried, what you expected and what happened.

Please don't work around a gap by copying Sunset's source into your app: fixes then stop reaching you.
