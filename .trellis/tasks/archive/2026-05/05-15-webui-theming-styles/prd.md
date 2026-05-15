# 02 · Theming & global SCSS styles

> Child of `05-15-webui-react-rewrite`. Cross-cutting design lives in the parent's `design.md`. This PRD lists only what *this* task owns.

## Goal

Lay down the SCSS foundation: token palette, dark theme as default (matching the legacy UI's look), reset + global, mixins, and a thin `components.scss` for app-wide BEM-ish classes. Other children write CSS Module styles that build on these tokens — they must not redefine colors.

## Scope

In scope:

- `webui/src/styles/variables.scss` — SCSS variables for the token palette (see parent design.md §6 for the exact hex values, preserved from the legacy `web/index.html`).
- `webui/src/styles/themes.scss` — defines CSS custom properties on `:root` (dark theme as default) and on `:root[data-theme="light"]` (light variant per `.trellis/spec/frontend/styling-and-theming.md`). Names: `--bg`, `--panel`, `--panel-2`, `--border`, `--text`, `--muted`, `--accent`, `--ok`, `--warn`, `--bad`, `--info`, plus any token the spec lists.
- `webui/src/styles/reset.scss` — minimal modern reset (`*, *::before, *::after { box-sizing: border-box }`, `html, body { margin: 0 }`, system font stack).
- `webui/src/styles/global.scss` — `@use` of reset + themes; sets `body { background: var(--bg); color: var(--text); font-family: ...; font-size: 13px }` (preserving legacy sizing).
- `webui/src/styles/mixins.scss` — reusable SCSS mixins per spec (e.g., `@mixin badge($kind)`, focus ring, scrollbar, ellipsis).
- `webui/src/styles/components.scss` — app-wide BEM-ish global classes if the spec defines any (e.g., `.badge`, `.badge--ok`, `.empty`, `.toolbar`). If spec keeps these in CSS Modules, this file is small or empty — follow spec.
- `webui/src/main.tsx` import line: `import '@/styles/global.scss';` (added once; rest of the app uses CSS Modules or no global imports).
- `vite.config.ts` already includes `additionalData: '@use "@/styles/variables.scss" as *;'` (child 01) — confirm it works; do not duplicate the import inside individual `.scss` files.

Out of scope:

- Component-local styles (those live next to each `.tsx` in children 04/05).
- Theme toggle UI. Dark is default; light is defined but not user-switchable in v1.
- Iconography / SVG assets.

## Acceptance Criteria

- [ ] All six `.scss` files exist under `webui/src/styles/`.
- [ ] `cd webui && npm run lint && npm run type-check && npm run build` exits 0.
- [ ] After build, `web/index.html` is still single-file; the inline `<style>` contains the dark-theme tokens.
- [ ] Visual check: open `web/index.html` standalone in a browser — the placeholder shell from child 01 now uses the dark background (`#0f1115`) and the text color (`#e6e8ec`).
- [ ] No `<link rel="stylesheet" href="...">` in `web/index.html` (would mean `cssCodeSplit: false` got broken — block).
- [ ] No color literal used outside `variables.scss`. All other SCSS reads via `var(--token)` or via SCSS variable.

## Risk

- Vite's `additionalData` injection happens before each `.scss` file is compiled. If a file `@use`s `variables.scss` *again* explicitly, SCSS will error on the duplicate `@use`. Don't duplicate.
- Light theme is required by spec but unused — make sure it compiles without warnings even though no JS toggles it. CSS variables on `:root[data-theme="light"]` is a safe no-op selector.
