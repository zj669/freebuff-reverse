# Claude Code 400 Error Fix

## Goal

Locate and fix the recent `claudecode` call failures returning HTTP 400, using local request/system logs and code-level regression analysis.

## Requirements

- Inspect recent request logs and system logs for 400 responses related to Claude Code / FreeBuff proxy usage.
- Identify the upstream error body or closest available sanitized evidence.
- Determine whether the failure is caused by recent FreeBuff session-run reuse, request body rewriting, session restore, model routing, or another provider contract mismatch.
- Fix the smallest code path that explains the observed 400.
- Preserve provider-specific FreeBuff logic inside `internal/channels/freebuff` unless a generic optional hook is necessary.
- Do not log credentials, auth headers, raw prompts, or full upstream response bodies.
- Add or update regression tests for the failure mode.

## Acceptance Criteria

- [x] Recent logs identify the failing route/status/class/error pattern.
- [x] Root cause is stated with concrete evidence.
- [x] Code fix is implemented if the issue is in this repo.
- [x] Relevant tests pass.
- [x] If no code fix is needed, the operational remediation is concrete and verified. N/A: code fix was needed.

## Findings

- Recent failing rows are `POST /v1/messages`, HTTP `400`, response class `fatal`.
- Upstream error body reports validation failures for `thinking.type="adaptive"` and structured `messages[0].content` blocks containing Anthropic `cache_control`.
- The failure is in the Anthropic Messages to FreeBuff/OpenAI-compatible request conversion, not in session run id reuse. The running service still reports `FREEBUFF_RUN_SETUP_MODE=parent_sync_async_tree`, so it has not loaded the latest session-reuse deployment yet.
