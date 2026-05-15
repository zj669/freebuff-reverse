# Styling & Theming

> SCSS for source, CSS variables for runtime theming, CSS Modules for page-local styles, global classes for primitives.

---

## Layers of Style

| Layer | Where | What for |
|-------|-------|----------|
| **SCSS variables** | `webui/src/styles/variables.scss` | Compile-time tokens (spacing, radius, font stacks, breakpoints) that don't change at runtime. |
| **CSS variables** | `:root` in `webui/src/styles/themes.scss` | Runtime-mutable tokens — colors, shadows, glass effects. Swapped by changing `data-theme` on `<html>`. |
| **Global CSS classes** | `webui/src/styles/components.scss` | Primitive styles consumed by `components/ui/*` (`btn`, `btn-primary`, `card`, `card-header`, `badge`, …). |
| **CSS Modules** | `<Component>.module.scss` next to `<Component>.tsx` | Page/feature-local layout & one-off decoration. |
| **Inline style** | `style={{ ... }}` in JSX | Reserved for genuinely dynamic values (computed widths, progress bars). Never for static styling. |

---

## SCSS Variables (Compile-Time)

`webui/src/styles/variables.scss` — these tokens are injected globally via `vite.config.ts`'s `additionalData`, so they're available in every `.scss` file without importing.

```scss
// Colors (raw palette — themes.scss reassigns these into CSS vars)
$primary-color: #cc7154;     // matches the existing index.html accent
$success-color: #4ade80;
$warning-color: #fbbf24;
$error-color:   #f87171;
$info-color:    #60a5fa;

// Grayscale (rarely referenced directly — prefer CSS vars)
$gray-50:  #f9fafb;
$gray-100: #f3f4f6;
$gray-200: #e5e7eb;
$gray-300: #d1d5db;
$gray-400: #9ca3af;
$gray-500: #6b7280;
$gray-600: #4b5563;
$gray-700: #374151;
$gray-800: #1f2937;
$gray-900: #111827;

// Spacing scale
$spacing-xs: 4px;
$spacing-sm: 8px;
$spacing-md: 16px;
$spacing-lg: 24px;
$spacing-xl: 32px;
$spacing-2xl: 48px;

// Radii
$radius-sm:   4px;
$radius-md:   8px;
$radius-lg:   12px;
$radius-full: 9999px;

// Shadows
$shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05);
$shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1);
$shadow-lg: 0 10px 15px -3px rgb(0 0 0 / 0.1);

// Transitions
$transition-fast:   150ms ease;
$transition-normal: 300ms ease;
$transition-slow:   500ms ease;

// Breakpoints
$breakpoint-mobile:  768px;
$breakpoint-tablet:  1024px;
$breakpoint-desktop: 1280px;

// Z-index scale (3 tiers — keep it small)
$z-dropdown:     1000;
$z-modal:        2000;
$z-notification: 3000;

// Font stacks
$font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont,
              "PingFang SC", "Microsoft YaHei", sans-serif;
$font-mono:   ui-monospace, "JetBrains Mono", Consolas, monospace;
```

**Use SCSS vars for**: spacing, radius, breakpoints, font stacks, durations — anything that doesn't change at runtime.
**Don't use SCSS vars for**: colors that participate in theme switching (use CSS vars instead).

---

## CSS Variables (Runtime, Themed)

`webui/src/styles/themes.scss` — defines tokens on `:root` (default = dark, matching the existing UI's mood) and on `[data-theme='light']`.

```scss
// Dark (default) — matches the current web/index.html palette
:root {
  --bg:         #0f1115;
  --panel:      #161922;
  --panel-2:    #1d212c;
  --border:     #262b38;
  --text:       #e6e8ec;
  --muted:      #8a93a6;

  --accent:     #cc7154;
  --accent-hover: #d88468;

  --ok:    #4ade80;
  --warn:  #fbbf24;
  --bad:   #f87171;
  --info:  #60a5fa;

  --badge-ok-bg:    rgba(74, 222, 128, 0.15);
  --badge-warn-bg:  rgba(251, 191, 36, 0.15);
  --badge-bad-bg:   rgba(248, 113, 113, 0.15);
  --badge-info-bg:  rgba(96, 165, 250, 0.15);
  --badge-muted-bg: rgba(138, 147, 166, 0.15);

  --shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.4);
  --shadow-lg: 0 10px 15px -3px rgb(0 0 0 / 0.5);
}

[data-theme='light'] {
  --bg:         #faf9f5;
  --panel:      #ffffff;
  --panel-2:    #f3f1ea;
  --border:     #e3e1db;
  --text:       #2d2a26;
  --muted:      #6d6760;

  --accent:       #c65746;
  --accent-hover: #b04a3b;

  --ok:    #10b981;
  --warn:  #e0aa14;
  --bad:   #c65746;
  --info:  #6b7280;

  --shadow-md: 0 1px 2px 0 rgb(0 0 0 / 0.08);
  --shadow-lg: 0 10px 15px -3px rgb(0 0 0 / 0.12);
}
```

### Theme switching

```ts
// webui/src/stores/useThemeStore.ts (sketch)
const setTheme = (theme: 'dark' | 'light') => {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem(STORAGE_KEY_THEME, theme);
};
```

Always read color/shadow/border tokens via `var(--token-name)`. Never hardcode `#hex` in component styles.

### Token table (when to use which)

| Want to style... | Use |
|------------------|-----|
| Page background | `var(--bg)` |
| Card / panel surface | `var(--panel)` |
| Sub-panel (table header, modal header) | `var(--panel-2)` |
| Borders, dividers | `var(--border)` |
| Body text | `var(--text)` |
| Secondary text / labels | `var(--muted)` |
| Primary action button bg | `var(--accent)` (hover: `var(--accent-hover)`) |
| Status badge (success) | `bg: var(--badge-ok-bg); color: var(--ok);` |
| Status badge (error) | `bg: var(--badge-bad-bg); color: var(--bad);` |
| Shadow under modal | `var(--shadow-lg)` |

---

## Global Component Classes

`webui/src/styles/components.scss` — defines the global classes consumed by `components/ui/*`. These mirror the existing `web/index.html` class names so the visual style carries over.

```scss
// Button
.btn {
  display: inline-flex;
  align-items: center;
  gap: $spacing-xs;
  padding: 6px 12px;
  font-size: 12px;
  font-family: inherit;
  background: var(--panel-2);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: $radius-md;
  cursor: pointer;
  transition: background-color $transition-fast, border-color $transition-fast;

  &:hover:not(:disabled) { background: var(--border); }
  &:disabled { opacity: 0.5; cursor: not-allowed; }
}
.btn-primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
  &:hover:not(:disabled) { background: var(--accent-hover); border-color: var(--accent-hover); }
}
.btn-danger {
  background: var(--bad);
  border-color: var(--bad);
  color: #fff;
}
.btn-ghost { background: transparent; }
.btn-sm    { padding: 4px 8px; font-size: 11px; }
.btn-full  { width: 100%; justify-content: center; }

// Card
.card {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: $radius-md;
  overflow: hidden;
}
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--panel-2);
  .title { font-size: 13px; letter-spacing: 0.05em; color: var(--muted); text-transform: uppercase; }
}

// Badge
.badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
}
.badge.ok    { background: var(--badge-ok-bg);    color: var(--ok); }
.badge.warn  { background: var(--badge-warn-bg);  color: var(--warn); }
.badge.bad   { background: var(--badge-bad-bg);   color: var(--bad); }
.badge.info  { background: var(--badge-info-bg);  color: var(--info); }
.badge.muted { background: var(--badge-muted-bg); color: var(--muted); }
```

### When to add a new global class

Add to `components.scss` when:
- The same visual appears on 3+ pages.
- It belongs in `components/ui/*` (a primitive).
- It can be expressed with existing tokens (no new ad-hoc colors).

Keep `components.scss` focused on **primitives**. Page layouts go in CSS Modules.

---

## CSS Modules

Page and feature styles live next to their TSX. The CSS Module filename suffix is the trigger.

```scss
// webui/src/pages/AccountsPage.module.scss
.page {
  padding: $spacing-md;
  max-width: 1280px;
  margin: 0 auto;
}

.toolbar {
  display: flex;
  gap: $spacing-sm;
  margin-bottom: $spacing-md;
  flex-wrap: wrap;
}

.empty {
  padding: 40px;
  text-align: center;
  color: var(--muted);
}
```

```tsx
import styles from './AccountsPage.module.scss';
// ...
<div className={styles.page}>
  <div className={styles.toolbar}> ... </div>
</div>
```

### Rules

- One `*.module.scss` per `*.tsx` it styles. Don't share a module across components — that defeats scoping.
- Class names in SCSS use kebab-case; TS access uses camelCase (`styles.editLayout`). The `localsConvention: 'camelCase'` Vite setting handles this.
- Compose with `:global(.btn)` only when overriding a global class is necessary. Prefer not to.
- `composes:` from another module is fine (`composes: card from global` to pull in a global class).

---

## Global Stylesheet Wiring

`webui/src/styles/global.scss` is the single global entry point, imported once in `main.tsx`:

```scss
// webui/src/styles/global.scss
@use "reset";       // CSS reset
@use "themes";      // :root + [data-theme] CSS vars
@use "layout";      // body, header, nav.tabs, main shell
@use "components";  // .btn, .card, .badge, .empty, dialog
@use "mixins";      // (optional) reusable @mixin definitions
```

```ts
// webui/src/main.tsx
import '@/styles/global.scss';
```

Never `@import` global styles inside individual components — that creates duplicate rules.

---

## Responsive Design

Use the SCSS breakpoint vars with media queries. Mobile-first.

```scss
.toolbar {
  flex-direction: column;
  @media (min-width: $breakpoint-mobile) {
    flex-direction: row;
  }
}
```

There is no current design for mobile of the admin UI — it ships desktop-only. If a future task adds mobile, follow these breakpoints; do not introduce a new scale.

---

## Iconography

The reference repo uses an inline SVG export from `components/ui/icons.tsx`:

```tsx
// webui/src/components/ui/icons.tsx
export const IconRefresh = (props: SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" {...props}>
    <path d="..." />
  </svg>
);
```

Rules:
- One file `icons.tsx` exporting named components per icon.
- All icons use `stroke="currentColor"` so they inherit text color via `var(--text)` etc.
- No icon font library. No `<img src="...svg">` (defeats theming).

---

## Wrong vs Correct

### Wrong: hardcoded color

```scss
// ❌ won't switch on theme change
.my-button {
  background: #cc7154;
  color: white;
}
```

### Correct

```scss
// ✅ follows the theme
.my-button {
  background: var(--accent);
  color: #fff;  // pure-white text is fine on the accent in both themes
}
```

### Wrong: leaking page styles globally

```scss
// ❌ in a non-module .scss file: pollutes every page
.account-row { background: var(--panel); }
```

### Correct

```scss
// ✅ in AccountsPage.module.scss: scoped to this page
.row { background: var(--panel); }
```

### Wrong: inline style for static look

```tsx
// ❌ disconnects from theme and tokens
<div style={{ background: '#161922', padding: 16, borderRadius: 8 }} />
```

### Correct

```tsx
// ✅ class with module styles or a primitive component
<div className={styles.panel} />
// where .panel uses var(--panel), $spacing-md, $radius-md
```

### Wrong: new color from nowhere

```scss
// ❌ off-token color appears once, then drifts forever
.warning-banner { background: #ffdd55; }
```

### Correct

```scss
// ✅ propose the token in themes.scss first, then use it
.warning-banner { background: var(--badge-warn-bg); color: var(--warn); }
```

---

## Common Mistakes

- **Reaching for `$primary-color` in a component style**: that's the raw SCSS palette token — it doesn't switch themes. Use `var(--accent)` instead.
- **Forgetting `additionalData` is global**: don't `@use "variables"` at the top of every file; Vite already injects it.
- **Page-specific CSS in `components.scss`**: that file is for primitives. Page styles belong in `<Page>.module.scss`.
- **Adding a new font**: don't. The system font stack covers Chinese (PingFang SC, Microsoft YaHei) and Latin scripts. Bundling a web font violates the single-file build budget.
- **CSS module class with hyphens accessed as `styles['my-class']`**: rely on `localsConvention: 'camelCase'` and use `styles.myClass`. The string-key form is fine but inconsistent across the codebase.
