# Technical Design

## Current Problem

The session manager can wait on an existing full session when `wait_on_full` is enabled. With multiple FreeBuff accounts, this may serialize traffic behind one hot session even though another account/session could serve the same model.

## Desired Acquisition Order

```text
existing eligible session with immediate capacity
  -> provider/account policy allows creating another eligible session
  -> wait on existing full session only if no create/use path exists
  -> return capacity error/timeout when wait budget is exhausted
```

## Constraints

- Respect `MaxSessionsPerAccount`.
- Respect `MaxConcurrentPerSession`.
- Respect account cooldown and quota checks.
- Do not reclaim active premium sessions for unlimited traffic.
- Preserve existing lease release semantics.

## Compatibility

This phase should not introduce the full FreeBuff premium scheduler. It should improve generic/full-session acquisition while keeping current provider hooks working.
