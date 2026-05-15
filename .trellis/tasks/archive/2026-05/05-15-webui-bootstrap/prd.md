# 01 · Bootstrap webui/ scaffold + Vite single-file build

> Child of `05-15-webui-react-rewrite`. Cross-cutting design lives in the parent's `design.md`. This PRD lists only what *this* task owns.

## Goal

Create the `webui/` source tree and prove that `npm run build` produces exactly one self-contained `web/index.html` that Go's `embed.FS` can ingest. **No application logic** in this task — just a placeholder shell. The point is to validate the toolchain end-to-end before any other child task lands code.

## Scope

In scope:

- `webui/package.json` with dependencies pinned to the exact versions in `.trellis/spec/frontend/tech-stack.md` ("Dependencies (pinned)").
- `webui/package-lock.json` (committed; produced by `npm install`).
- `webui/tsconfig.json` and `webui/tsconfig.node.json` (canonical templates from spec, including `strict: true` + `noUnusedLocals` + `noUnusedParameters` + `noFallthroughCasesInSwitch` + `@/*` path alias).
- `webui/vite.config.ts` (canonical template: `viteSingleFile`, `outDir: '../web'`, `emptyOutDir: false`, `cssCodeSplit: false`, `assetsInlineLimit: 100_000_000`, dev proxy for `/api` and `/channels` to `localhost:8080`).
- `webui/eslint.config.js` (canonical flat config from spec).
- `webui/.prettierrc` (canonical).
- `webui/.gitignore`: `node_modules/`, `dist/`, `.DS_Store`, `*.log`.
- `webui/index.html` (Vite shell that mounts `<div id="root">`).
- `webui/src/main.tsx` (createRoot + `<App />`).
- `webui/src/App.tsx` placeholder: a single `<div>` showing "any-reverse · webui shell" so a human can confirm the build is alive in a browser.
- `webui/src/vite-env.d.ts`.
- First successful `npm run build` producing `web/index.html`. **The legacy hand-written `web/index.html` is overwritten by this build.** That is expected and consented to (see parent PRD §Out-of-scope / parent design.md §Q3).
- Repo-root `.gitignore` updated only if necessary (likely no change needed — `webui/.gitignore` covers its own subtree).

Out of scope:

- Any application styles beyond what Vite scaffolds. Theme work is child 02.
- Any state, API, routing. That's children 03 and 04.
- Touching `web/embed.go`. Already correct.
- CI workflow files.

## Acceptance Criteria

- [ ] `webui/` exists with the file layout above.
- [ ] `cd webui && npm ci` succeeds against the committed lockfile.
- [ ] `cd webui && npm run lint` exits 0.
- [ ] `cd webui && npm run type-check` exits 0.
- [ ] `cd webui && npm run build` exits 0.
- [ ] After build, **`ls web/` shows exactly two files**: `embed.go` and `index.html`. Anything else fails the gate.
- [ ] `web/index.html` is self-contained: `grep -E '<script src="[^"]+\.js"|<link[^>]*href="[^"]+\.css"' web/index.html` returns nothing (all scripts/styles inlined).
- [ ] Opening `web/index.html` directly in a browser (no server) renders "any-reverse · webui shell".
- [ ] `go build ./cmd/gateway` from repo root still succeeds.
- [ ] Running the gateway (`./gateway` with `DB_PATH=...`) serves the new `index.html` at `GET /`.
- [ ] Pinned versions in `package.json` exactly match `.trellis/spec/frontend/tech-stack.md`.

## Risk

- `vite-plugin-singlefile@^2.3.3` is the lynchpin. If it can't produce a single file for our hello-world, the whole plan is in trouble. This task is *the* place to discover that — early. If it fails, **stop and escalate to the parent**; don't work around it.
- React 19 + Vite 8 are recent. If install resolution breaks (peer dep conflict), record what failed in this task's research/ before any version-fudging.

## Notes

- Run `npm install` (not `npm ci`) on first install to generate the lockfile. After lockfile lands, all subsequent installs use `npm ci`.
- The first `npm run build` is intentionally destructive to legacy `web/index.html`. After this task ships, the UI shows the placeholder text until child 04 lands real layout.
- Do NOT add any extra direct dependency in this task. Anything missing should surface in child 02/03/04 — at which point that child's PRD must justify the addition.
