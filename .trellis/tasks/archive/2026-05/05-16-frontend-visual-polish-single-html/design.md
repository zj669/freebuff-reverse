# Frontend Visual Polish Design

## Problem

The generated `web/index.html` is doing the correct job as a single-file build artifact, but it only reflects the current `webui/` source design. The build process bundles React, CSS, and assets; it does not improve hierarchy, spacing, responsive behavior, or component states. Visual quality must therefore be fixed in `webui/src/**` and then compiled into `web/index.html`.

## Boundaries

- Source of truth: `webui/`.
- Generated artifact: `web/index.html`.
- Embed contract: `web/embed.go` continues to embed only `index.html`.
- No backend contract changes are required for visual polish unless an existing UI state is impossible to render from current response fields.

## Target UI Direction

The admin UI should stay operational and scan-friendly:

- restrained dashboard visual language;
- less cramped spacing;
- clearer section hierarchy;
- stronger selected/active states;
- better contrast without turning into a one-color theme;
- tables optimized for repeated operational use;
- modals that feel like product surfaces rather than raw forms.
- first-time visitors should land in a polished light mode, with dark mode still available from a persistent top-bar control.

Avoid marketing-page treatment, decorative blobs, oversized hero content, or visual assets unrelated to the admin workflow.

## Areas To Polish

### Global Theme

Update `webui/src/styles/themes.scss`, `global.scss`, `components.scss`, and token usage as needed:

- adjust dark/light theme surfaces for clearer depth;
- move away from the old brown/orange dominant accent if it makes the UI feel stale;
- keep colors tokenized through CSS variables;
- improve defaults for body text, card headers, badges, empty states, and buttons.
- add runtime theme application for `data-theme='light'` and `data-theme='dark'` on `<html>`;
- default to light mode when no saved preference exists;
- persist explicit user choice using the existing `STORAGE_KEY_THEME` constant or a documented equivalent.

### Layout Shell

Update `webui/src/components/layout/*`:

- make sidebar and topbar feel integrated rather than two flat strips;
- improve active route affordance;
- add a visible, accessible light/dark toggle in the shared top bar;
- preserve compact admin density;
- handle narrow width without layout collision.

### Cards, Tables, Forms

Update UI primitives and page styles:

- card headers should create hierarchy without heavy chrome;
- table headers and row hover states should be readable;
- buttons and badges should have clear states;
- form labels, hints, and errors should be easier to scan.

### Account Dialog

Update `webui/src/features/accounts/AccountFormDialog.tsx`, `AccountFormDialog.module.scss`, and `ExternalAccountLoginPanel.tsx` only where needed:

- increase dialog width responsively beyond the current narrow max when content needs it;
- make the auth method selector a proper segmented control or equivalent;
- make the FreeBuff/GitHub external login state panel visually intentional;
- long login URLs must wrap without breaking layout;
- manual callback textarea state must remain supported.

## Build Verification

After source changes:

1. Run `npm --prefix webui run type-check`.
2. Run `npm --prefix webui run lint`.
3. Run `npm --prefix webui run build`.
4. Verify `web/` contains exactly `embed.go` and `index.html`.
5. Verify `web/index.html` has no external script or stylesheet dependencies.
6. Run `go test ./...`.

## Compatibility

- The generated HTML may be large because all assets and bundles are inlined by design.
- Existing admin API calls and Zustand stores should remain unchanged.
- Visual changes should not change account creation, FreeBuff GitHub login start/poll/complete behavior, or session/account table data contracts.

## Risks

- Broad theme changes can make existing pages inconsistent if only one dialog is polished.
- Overly decorative styling can reduce operator scan speed.
- Mobile fixes can accidentally hurt desktop table density.
- Rebuilding `web/index.html` will produce a large generated diff; reviewers should focus on `webui/src/**` source changes.
