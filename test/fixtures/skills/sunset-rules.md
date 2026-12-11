---
name: rules.md
version: 0.18.0
status: stable
---
> @coditas-ai/sunset-ui 0.18.0. Generated, do not edit.

# Sunset UI: rules

## The rules

- Sunset components cannot be restyled; never pass className, style, asChild or render.
- Use layout props or your own wrapper elements for layout.
- Everything must be inside SunsetProvider.
- Gaps between blocks in the content area are 12px. Never set your own gap.
- Cards in a GridItem or a row Stack share the row's height. Don't set card heights or widths yourself.
- Always label a brand new widget in a way no checker can see.

## Sunset's variables

- Inside `SunsetProvider`, your own CSS may read Sunset's colour, font and radius variables (`--sunset-*`) with `var()`.
- Never set or override any `--sunset-*` or `--sn-*` variable.

## Common mistakes

- **No `SunsetProvider`.** Components that open over the page (dialogs, menus, popovers, selects)
  need it. Without it they throw in development.
- **Setting a value without its handler.** `checked` without `onCheckedChange`: the control freezes.

## Lint rules

| Rule | Catches |
|---|---|
| `sunset/no-seal-bypass` | `className`, `style`, `asChild` or `render` on a Sunset component |
