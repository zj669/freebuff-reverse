# Frontend visual polish and single HTML build verification

## Goal

Polish the admin frontend visual design and verify the shipped web/index.html is generated from the React/Vite webui source rather than hand-edited output.

## User Value

The shipped admin page should look like a deliberate product UI, not a raw internal prototype. Operators should be able to open the single embedded HTML and see the same polished React UI that was authored in `webui/`, including the new account login flow.

## Confirmed Facts

- `webui/` is the source frontend project. It uses React, TypeScript, Vite, SCSS modules, and `vite-plugin-singlefile`.
- `webui/vite.config.ts` builds directly into `../web` with `viteSingleFile`, `cssCodeSplit: false`, very high `assetsInlineLimit`, and `inlineDynamicImports: true`.
- `web/index.html` currently contains an inlined React/Vite bundle and bundled CSS, so it is a generated artifact rather than the intended source-edit location.
- `.trellis/spec/frontend/index.md` explicitly marks the old hand-written `web/index.html` as deprecated and says new UI work must happen in `webui/`.
- The current visual baseline is intentionally utilitarian: small 11-13px text, flat dark panels, narrow modal width, dense tables, minimal visual hierarchy, and a brown/orange accent inherited from the old page.
- The new account auth method selector and external login panel currently reuse the same flat panel styles, so the FreeBuff/GitHub onboarding flow appears functional but visually unfinished.
- `webui/src/styles/themes.scss` already defines both default dark tokens and `[data-theme='light']` tokens.
- `webui/src/utils/constants.ts` already defines `STORAGE_KEY_THEME = 'any-reverse.theme'`, but the current UI has no visible theme switcher and no theme store applying `data-theme` to `<html>`.

## Requirements

- Treat `webui/` as the source of truth. Do not hand-edit generated `web/index.html` except through `npm --prefix webui run build`.
- Verify the single-file build contract: the generated output must remain one self-contained `web/index.html` alongside `web/embed.go`, with no emitted `assets/` or external script/style references.
- Add a visible light/dark theme toggle in the admin chrome, preferably in the top bar where it is available from every page.
- Default first-time visitors to light mode so the page is no longer always black; after the user toggles theme, persist and respect the saved preference.
- Apply theme by setting `data-theme='light'` or `data-theme='dark'` on `<html>`, using the existing CSS-variable theme system rather than hardcoded component colors.
- The toggle must have a clear accessible name and visible state. It can be a compact text button, icon button, or switch, but it must be understandable without relying on color alone.
- Improve the visual quality of the admin frontend while staying aligned with the existing operational dashboard domain:
  - stronger page-level hierarchy;
  - cleaner cards, tables, modals, and toolbar spacing;
  - more polished account creation dialog;
  - clearer auth method selector;
  - better external-login panel states for FreeBuff/GitHub;
  - responsive behavior that does not overflow on common desktop and mobile widths.
- Preserve the current React service/store/component boundaries.
- Preserve the direct credential account creation path and the FreeBuff GitHub login behavior from the current task.
- Keep color and spacing changes in theme/style source files and CSS modules, not inline static JSX styles.
- Avoid one-off decoration that makes the dashboard look like a marketing page. This is an admin tool; the target should be clean, modern, restrained, and easy to scan.
- Rebuild `web/index.html` from `webui` after source changes.

## Acceptance Criteria

- [ ] The task documents why the current `web/index.html` can be generated correctly while still looking bad: source styles are insufficiently polished, and compilation does not redesign UI.
- [ ] A theme toggle is visible in the shared admin shell, available from every route.
- [ ] First-time visitors see light mode by default; users can switch back to dark mode.
- [ ] The selected theme persists across reloads using the existing theme storage key or an equivalent documented key.
- [ ] Theme changes update `data-theme` on `<html>` and all affected colors continue to come from CSS variables.
- [ ] The theme toggle has an accessible name, keyboard support, and a visible current-state indicator.
- [ ] `npm --prefix webui run build` refreshes `web/index.html`.
- [ ] After build, `web/` contains only `embed.go` and `index.html`.
- [ ] The generated `web/index.html` is self-contained, with no external `<script src>` or stylesheet link dependencies.
- [ ] The account create/edit dialog has improved spacing, hierarchy, responsive width handling, and no clipped controls.
- [ ] The auth method selector looks like a deliberate segmented control or equivalent polished selection UI.
- [ ] The external login panel clearly presents idle, pending/polling, success, expired, and error states without looking like a raw bordered box.
- [ ] Main layout, top bar, sidebar, cards, tables, and empty/loading states look coherent under one theme.
- [ ] Mobile/narrow viewport behavior does not cause form fields, method buttons, long login URLs, or table controls to overflow incoherently.
- [ ] `npm --prefix webui run type-check` passes.
- [ ] `npm --prefix webui run lint` passes or any pre-existing unrelated lint failures are documented.
- [ ] `go test ./...` still passes after rebuilding embedded HTML.

## Out Of Scope

- Replacing the frontend stack or the single-binary deployment model.
- Adding a new design dependency solely for styling.
- Rewriting backend APIs for aesthetics.
- Hand-maintaining `web/index.html`.

## Open Questions

- Should the polish target the whole admin shell in this task, or only the account dialog and FreeBuff/GitHub onboarding path? Recommended answer: polish the shell enough for coherence, but prioritize the account dialog and external login flow because that is where the current visual complaint is most visible.
- Should the theme toggle default to light mode for first-time users or keep the current dark default? Recommended answer: default to light mode because the current complaint is that the UI is always black and looks bad. The trade-off is that users who liked the old dark default will need one click once, after which their choice is persisted.

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- Lightweight tasks can remain PRD-only.
- For complex tasks, add `design.md` for technical design and `implement.md` for execution planning before `task.py start`.
