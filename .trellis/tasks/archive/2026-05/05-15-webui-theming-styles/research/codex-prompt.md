Active task: .trellis/tasks/05-15-webui-theming-styles/

You are a Codex agent executing one slice of a larger frontend rewrite. Read this prompt fully before doing anything.

## What to read FIRST (mandatory, in this order)

1. `.trellis/tasks/05-15-webui-theming-styles/prd.md` — your PRD, the source of truth for what to deliver.
2. `.trellis/tasks/05-15-webui-react-rewrite/design.md` — parent design, especially §6 (Theme Tokens with exact hex values you must preserve) and §2 (boundaries — your slice is `webui/src/styles/` and you may also add the single `@use '@/styles/global.scss'` import line in `webui/src/main.tsx`).
3. `.trellis/spec/frontend/styling-and-theming.md` — authoritative SCSS conventions. Copy the canonical blocks (SCSS vars, themes.scss with both dark + light, components.scss primitives, global.scss wiring) verbatim from this spec.
4. `.trellis/spec/frontend/directory-structure.md` — confirms the styles/ layout and the rule "CSS Modules use camelCase locals".

## What you must write

Inside `webui/src/styles/`:
- `variables.scss` — SCSS variables (compile-time tokens: spacing, radii, shadows, transitions, breakpoints, z-index, font stacks). Use the exact block from the spec.
- `themes.scss` — `:root` with **dark theme as default** (must match legacy palette — see parent design.md §6), plus `[data-theme='light']` variant from the spec.
- `reset.scss` — minimal modern reset.
- `global.scss` — `@use` of reset / themes / layout (a small layout block here is OK if needed; or move that to mixins) / components / mixins. The body sets background/color from CSS vars, `font-family: $font-family`, `font-size: 13px` (preserving legacy).
- `mixins.scss` — reusable mixins per spec; e.g., focus ring, scrollbar, ellipsis, `@mixin badge($kind)`.
- `components.scss` — global BEM-ish classes for primitives: `.btn`, `.btn-primary`, `.btn-ghost`, `.btn-danger`, `.btn-sm`, `.card`, `.card-header`, `.badge`, `.badge.ok|warn|bad|info|muted`, `.empty`, `.toolbar`. Copy from the spec's canonical block.

Also, in `webui/src/main.tsx`, add the single import line: `import '@/styles/global.scss';`. This is the only file outside `styles/` you may touch.

## Hard rules — staying in your lane

- WRITE only inside `webui/src/styles/` (and the single line in `webui/src/main.tsx`).
- DO NOT modify: any file under `cmd/`, `internal/`, `web/`, `.trellis/`, other `webui/src/**` subtrees (no components, pages, services, stores, types yet — those are siblings' work).
- DO NOT run any git commands. Do not commit. Do not stage.
- DO NOT install new npm packages. The deps you need (`sass`) are already in package.json from child 01.
- READ access to any file is fine. Use it.

## How to verify before declaring done

From `/home/zj669/repo/any-reverse/webui`:
1. `npm run lint` — must exit 0.
2. `npm run type-check` — must exit 0.
3. `npm run build` — must exit 0.
4. From repo root: `ls /home/zj669/repo/any-reverse/web/` — must show exactly two entries: `embed.go` and `index.html`. If there is anything else, you broke the single-file constraint and must fix.
5. From repo root: `grep -E '<script src="[^"]+\.js"|<link[^>]*href="[^"]+\.css"' /home/zj669/repo/any-reverse/web/index.html` — must return no matches.
6. Spot-check: open `web/index.html` in a browser and confirm the placeholder shell shows on a dark `#0f1115` background with light text. (Or `curl -s http://localhost:8080/ | grep -c '#0f1115'` after starting the gateway.)

## Output expectation

When done, write a one-paragraph summary as your final message:
- What files you created/modified.
- The numeric exit status of each verification command.
- Any deviations from the spec (with justification).

Do NOT proceed to the next child task. When this task's verification passes, stop. The orchestrator will archive your task.

## Anti-patterns to avoid

- Don't put hardcoded `#hex` colors in `components.scss` — use `var(--token)`.
- Don't `@use "variables"` at the top of files — Vite injects it globally via `additionalData`.
- Don't add page-specific styles to `components.scss` — that's for primitives only.
- Don't add a CSS reset that breaks `<dialog>` defaults (the Modal primitive in child 04 depends on native dialog).
