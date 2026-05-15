# Spec deviation — Sass `additionalData` does not propagate to @use'd modules

## What spec says

`.trellis/spec/frontend/tech-stack.md` canonical `vite.config.ts`:

```ts
preprocessorOptions: {
  scss: { additionalData: `@use "@/styles/variables.scss" as *;` },
},
```

And `.trellis/spec/frontend/styling-and-theming.md` "Common Mistakes":

> Forgetting `additionalData` is global: don't `@use "variables"` at the top of every file; Vite already injects it.

## What actually happens (Vite 8 + sass 1.99 + vite-plugin-singlefile)

Two problems with the spec's assumption:

1. **`@/...` Vite alias is not understood by Sass.** `additionalData` is prepended raw to each SCSS source; sass-embedded then tries to resolve `@/styles/variables.scss` and fails — but silently, because `@use` of a non-existent file via additionalData seems to be tolerated by Vite (no file-not-found surfaced). The variables simply aren't available.

2. **`additionalData` only prepends to entry stylesheets, not to nested `@use`'d modules.** When `global.scss` does `@use "components"`, the `components.scss` module is compiled in isolation; `additionalData` is not re-injected. This is documented Sass module behavior — each module has its own scope and its own load.

Concrete error:
```
[sass] Undefined variable.
  ╷
7 │   gap: $spacing-xs;
  │        ^^^^^^^^^^^
  ╵
  src/styles/components.scss 7:8  @use
  src/styles/global.scss 7:1      root stylesheet
```

## Fix applied in this task

1. **`vite.config.ts`** — keep `additionalData` but use a Sass-resolvable path, and add `loadPaths` so any file can `@use 'variables'` regardless of nesting:
   ```ts
   preprocessorOptions: {
     scss: {
       additionalData: `@use "variables" as *;`,
       loadPaths: [path.resolve(__dirname, './src/styles')],
     },
   },
   ```

2. **Every `.scss` file that references `$-tokens`** adds an explicit `@use 'variables' as *;` at the top. Files that only use CSS custom properties (e.g. `themes.scss`, `reset.scss`) do not need it.

3. The `additionalData` line is kept for entry stylesheets (which it does serve), but module files do not rely on it.

## What this means for future SCSS files

Children 04 and 05 (and any later component-level `.module.scss`) MUST start with:

```scss
@use 'variables' as *;
```

if they reference `$spacing-*`, `$radius-*`, `$font-*`, `$z-*`, etc. The `loadPaths: ['./src/styles']` setting makes `'variables'` resolve to `src/styles/variables.scss` from any source location.

For CSS custom properties (`var(--accent)`, `var(--bg)`, ...), no `@use` is needed — those are runtime tokens injected by `themes.scss` at `:root` and propagate via the CSS cascade.

## Spec change needed (future task)

`.trellis/spec/frontend/tech-stack.md` and `.trellis/spec/frontend/styling-and-theming.md` should be updated to:
- Drop the "additionalData makes vars available everywhere" claim.
- Add the explicit `@use 'variables' as *;` rule to the "When writing a new .scss file" checklist.
- Switch the canonical `vite.config.ts` block to use `loadPaths` + plain `"variables"` instead of `@/...`.

Captured here so the rewrite isn't blocked; a separate `update-spec` task will follow.
