# Tech Stack & Build

> Vite + TypeScript + ESLint + Prettier setup. Compiles `webui/src/**` into a single `web/index.html` that the Go binary embeds.

---

## Single-Artifact Build Contract

Everything in this file serves one constraint:

> **`cd webui && npm run build` writes exactly one file: `../web/index.html`. The Go binary embeds that file. Deployment is one binary; nothing else ships.**

If the build emits a `dist/`, an `assets/` folder, or anything other than `web/index.html`, the Vite config is wrong.

---

## Dependencies (pinned)

`webui/package.json` direct runtime deps:

```jsonc
"dependencies": {
  "react": "^19.2.1",
  "react-dom": "^19.2.1",
  "react-router-dom": "^7.10.1",
  "zustand": "^5.0.9",
  "axios": "^1.13.2",
  "i18next": "^25.7.1",
  "react-i18next": "^16.4.0"
}
```

Direct dev deps:

```jsonc
"devDependencies": {
  "typescript": "^5.9.3",
  "vite": "^8.0.10",
  "@vitejs/plugin-react": "^6.0.1",
  "vite-plugin-singlefile": "^2.3.3",
  "sass": "^1.94.2",
  "eslint": "^9.39.1",
  "@eslint/js": "^9.39.1",
  "typescript-eslint": "^8.48.1",
  "@typescript-eslint/eslint-plugin": "^8.48.1",
  "@typescript-eslint/parser": "^8.48.1",
  "eslint-plugin-react-hooks": "^7.0.1",
  "eslint-plugin-react-refresh": "^0.4.24",
  "globals": "^16.5.0",
  "prettier": "^3.7.4",
  "@types/react": "^19.2.7",
  "@types/react-dom": "^19.2.3"
}
```

Adding a new direct dep requires:
- A use case the existing deps can't cover.
- An entry in the PR description explaining why.
- A pinned `^x.y.z` range (no `latest`, no `>=`).

---

## Project Bootstrap

One-time setup from the repo root:

```bash
mkdir webui && cd webui
npm init -y                       # edit fields per webui/package.json template
npm install react@^19 react-dom@^19 react-router-dom@^7 zustand@^5 axios@^1 i18next@^25 react-i18next@^16
npm install -D typescript@^5.9 vite@^8 @vitejs/plugin-react@^6 vite-plugin-singlefile@^2 \
  sass@^1.94 eslint@^9 @eslint/js@^9 typescript-eslint@^8 \
  @typescript-eslint/eslint-plugin@^8 @typescript-eslint/parser@^8 \
  eslint-plugin-react-hooks@^7 eslint-plugin-react-refresh@^0.4 \
  globals@^16 prettier@^3.7 @types/react@^19 @types/react-dom@^19
```

Then add `webui/tsconfig.json`, `webui/vite.config.ts`, `webui/eslint.config.js`, `webui/.prettierrc` per the templates below.

The existing handwritten `web/index.html` is replaced by `npm run build` output. Delete it before the first build, then commit the new generated one.

---

## `webui/package.json` Scripts

Exact script names (do not rename — CI and Trellis hooks depend on these):

```jsonc
"scripts": {
  "dev": "vite",
  "build": "tsc && vite build",
  "preview": "vite preview",
  "lint": "eslint . --ext ts,tsx --report-unused-disable-directives",
  "format": "prettier --write \"src/**/*.{ts,tsx,css,scss}\"",
  "type-check": "tsc --noEmit"
}
```

| Script | When to run |
|--------|-------------|
| `npm run dev` | local development — serves at `http://localhost:5173`, proxies `/api/*` and `/channels/*` to `localhost:8080` (Go gateway) via Vite proxy |
| `npm run build` | runs before any commit that ships a UI change — refreshes `web/index.html` |
| `npm run lint` | required pre-commit |
| `npm run type-check` | required pre-commit |
| `npm run format` | optional; CI doesn't enforce formatting, only lint |

---

## `webui/vite.config.ts` (Canonical)

```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import path from 'path';

export default defineConfig({
  plugins: [react(), viteSingleFile({ removeViteModuleLoader: true })],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  css: {
    modules: {
      localsConvention: 'camelCase',
      generateScopedName: '[name]__[local]___[hash:base64:5]',
    },
    preprocessorOptions: {
      scss: { additionalData: `@use "@/styles/variables.scss" as *;` },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api':       { target: 'http://localhost:8080', changeOrigin: true },
      '/channels':  { target: 'http://localhost:8080', changeOrigin: true },
    },
  },
  build: {
    target: 'es2020',
    outDir: '../web',                // ← write the bundle into the Go embed dir
    emptyOutDir: false,              // ← keep web/embed.go untouched
    assetsInlineLimit: 100_000_000,  // ← inline every asset into index.html
    chunkSizeWarningLimit: 100_000_000,
    cssCodeSplit: false,             // ← one CSS bundle, inlined
    rollupOptions: {
      output: {
        // Single bundle, no code splitting; viteSingleFile inlines it anyway.
        inlineDynamicImports: true,
      },
    },
  },
});
```

### Key choices and why

| Setting | Reason |
|---------|--------|
| `viteSingleFile({ removeViteModuleLoader: true })` | Produces ONE `index.html` with all JS/CSS/assets inlined. Drops the Vite module loader script since everything is inline. |
| `outDir: '../web'` | Writes the bundle straight into the Go embed directory. No copy step needed. |
| `emptyOutDir: false` | **Critical.** With `outDir: '../web'`, this prevents `npm run build` from deleting `web/embed.go`. If you flip this to `true`, `embed.go` will be wiped on every build. |
| `assetsInlineLimit: 100_000_000` | Force every asset (images, fonts) to inline as base64. Required by the single-file constraint. |
| `chunkSizeWarningLimit: 100_000_000` | Suppress the "large chunk" warning since we deliberately want one big chunk. |
| `cssCodeSplit: false` | One CSS bundle. CSS Modules still work; they're concatenated into one stylesheet. |
| `inlineDynamicImports: true` | Forces dynamic `import()` to be statically resolved at build time, so there's no runtime chunk loading. |
| `additionalData` for SCSS | Makes `$primary-color` etc. available in every `.scss` file without explicit `@use`. |
| `server.proxy` | Lets `npm run dev` talk to a locally-running `go run ./cmd/gateway` without CORS issues. |

### Verification after `npm run build`

The `web/` directory must contain **exactly two files**:

```bash
ls web/
# embed.go
# index.html
```

If you see additional files (`dist/`, `assets/`, `index.js`, `*.css`), one of the build flags above is wrong — most likely `assetsInlineLimit`, `cssCodeSplit`, or the singlefile plugin is missing.

The single `web/index.html` must be:
- A complete HTML document (open it in a browser standalone — it should render).
- Self-contained (no `<script src="...">` or `<link rel="stylesheet" href="...">` pointing to external files).

---

## `webui/tsconfig.json` (Canonical)

```jsonc
{
  "compilerOptions": {
    "target": "ES2020",
    "useDefineForClassFields": true,
    "lib": ["ES2020", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "skipLibCheck": true,

    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noEmit": true,
    "jsx": "react-jsx",

    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true,

    "baseUrl": ".",
    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["src"],
  "references": [{ "path": "./tsconfig.node.json" }]
}
```

`webui/tsconfig.node.json`:

```jsonc
{
  "compilerOptions": {
    "composite": true,
    "skipLibCheck": true,
    "module": "ESNext",
    "moduleResolution": "bundler",
    "allowSyntheticDefaultImports": true,
    "strict": true
  },
  "include": ["vite.config.ts"]
}
```

### Required flags (do not weaken)

- `"strict": true`
- `"noUnusedLocals": true`, `"noUnusedParameters": true`
- `"noFallthroughCasesInSwitch": true`
- `"jsx": "react-jsx"` — no need to `import React`.

If a specific file legitimately needs `any`, mark with `// eslint-disable-next-line @typescript-eslint/no-explicit-any` and a one-line comment naming the reason. Do not flip the global rule.

---

## `webui/eslint.config.js` (Canonical, Flat Config)

```js
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['../web/index.html', 'dist'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
    },
  },
);
```

Notes:
- `ignores: ['../web/index.html', 'dist']` — never lint the generated bundle (it sits outside `webui/`).
- Unused parameters that start with `_` are intentional (event handler signatures).

---

## `webui/.prettierrc` (Canonical)

```json
{
  "semi": true,
  "trailingComma": "es5",
  "singleQuote": true,
  "printWidth": 100,
  "tabWidth": 2,
  "useTabs": false,
  "arrowParens": "always"
}
```

CI does not enforce Prettier; ESLint is the gate. Configure your editor to format on save.

---

## Go-Side Embedding (Untouched)

`web/embed.go` (current content) keeps working without modification:

```go
package web

import "embed"

//go:embed index.html
var FS embed.FS
```

`cmd/gateway/main.go` already passes `web.FS` to the router (`internal/api/router.go:22`). No Go-side changes are required for the frontend migration.

If you ever need an additional embedded file (a `favicon.ico` that can't inline, a `robots.txt`), update `web/embed.go` and the Vite config together — they must agree on filenames.

---

## CI Pipeline (Recommended)

A future CI workflow should:

1. `cd webui && npm ci` — install with lockfile.
2. `npm run lint` and `npm run type-check` — gate on errors.
3. `npm run build` — produces `web/index.html`.
4. `git diff --exit-code web/index.html` — fail if the committed `web/index.html` is stale (i.e., someone changed `webui/src/` but didn't rebuild).
5. `cd .. && go build ./cmd/gateway` — make sure the Go side still compiles with the new HTML.
6. Run Go tests.

Step 4 enforces the "commit source + build output together" rule without trusting humans.

---

## Wrong vs Correct

### Wrong: build pollutes `web/`

```ts
// ❌ Vite default — produces web/dist/index.html + chunks
build: { outDir: 'dist' }
```

Then `//go:embed index.html` fails: file not at `web/index.html`.

### Correct

```ts
// ✅ writes single index.html straight to web/, nothing else
build: {
  outDir: '../web',
  emptyOutDir: false,
  cssCodeSplit: false,
  assetsInlineLimit: 100_000_000,
}
```

### Wrong: emptyOutDir wipes `embed.go`

```ts
// ❌ deletes everything in web/, including embed.go
build: { outDir: '../web', emptyOutDir: true }
```

### Correct

```ts
// ✅ overwrite only index.html, leave embed.go intact
build: { outDir: '../web', emptyOutDir: false }
```

### Wrong: external asset reference in the bundle

```html
<!-- ❌ build output references files that aren't embedded -->
<script src="./assets/index.js"></script>
<link rel="stylesheet" href="./assets/index.css">
```

This breaks the single-file contract. Embed will only ship `index.html`; the asset URLs 404 at runtime.

### Correct

```html
<!-- ✅ everything inlined by viteSingleFile + cssCodeSplit:false + assetsInlineLimit -->
<script>/* full app JS inlined here */</script>
<style>/* full CSS inlined here */</style>
```

---

## Common Mistakes

- **Forgetting `emptyOutDir: false`**: builds delete `web/embed.go`, then `go build` fails the next time. Make sure this is set before the first `npm run build`.
- **`web/index.html` drift in git**: developer edits `webui/src/...` but forgets to run `npm run build`, so the committed `index.html` is stale. CI step 4 above guards against this; locally, treat the pair (source + build output) as one logical change.
- **Importing CSS files outside `main.tsx` or `*.module.scss`**: global SCSS must be `@import`ed once in `webui/src/main.tsx` (via `@/styles/global.scss`). Don't sprinkle global imports across components.
- **Running `npm run build` from the repo root**: Vite resolves `outDir: '../web'` relative to the config file. Always run from `webui/`. The npm script handles this implicitly when invoked as `cd webui && npm run build`.
- **Treating `web/index.html` as a hand-edit target after migration**: any manual edit is overwritten by the next build. All UI changes go through `webui/src/`.
