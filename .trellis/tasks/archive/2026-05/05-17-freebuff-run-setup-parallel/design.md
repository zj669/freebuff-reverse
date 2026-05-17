# Parallelize FreeBuff run setup calls Design

## Scope

Only change `internal/channels/freebuff` run setup behavior. No API, storage, session, transport, or frontend contract changes are required.

## Design

Introduce one adapter helper for the shared run setup sequence:

```text
prepareFreeBuffRun(ctx, runtime, model)
  -> createRun(parent)                         synchronous, required for request metadata
  -> createChildRun(parent)                    synchronous, required by both branches
  -> parallel:
       branch A: recordRunStep(child step 1) -> finishChildRun(child)
       branch B: recordParentStep1(parent, child)
  -> return parentRunID, childRunID
```

The helper returns both run IDs so the caller can keep the same runtime bookkeeping and `codebuff_metadata.run_id` behavior.

## Error Semantics

Any failing branch returns an error and `PrepareOutbound` / `PrepareStreamOutbound` fails before the main chat request is sent. This preserves the current fail-closed semantics for run setup.

Use `errors.Join` for branch errors so simultaneous failures keep both causes.

## Concurrency Boundary

The parallel work is request-local and bounded to two goroutines. It uses the caller context, so cancellation and upstream timeout behavior remain controlled by the existing request lifecycle.

Provider-specific run tree logic stays in `internal/channels/freebuff`; orchestration and transport remain provider-agnostic.
