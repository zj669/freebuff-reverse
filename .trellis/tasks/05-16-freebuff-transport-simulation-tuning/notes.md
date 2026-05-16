# Implementation Notes

## Transport Reuse

- Request-scoped transport wrappers were not used because `freebuff.Adapter.CreateSession` stores the injected `channels.Transport` in runtime state for later chat/finalizer phases. A wrapper could be retained after its request lifecycle and fail later.
- Implemented request-scoped reuse inside `internal/transport.Client` by carrying the scope in `context.Context`; the adapter still stores the base transport, not a scoped wrapper.
- Reuse is opt-in:
  - `TRANSPORT_REQUEST_REUSE=true`
  - or `FREEBUFF_TRANSPORT_REUSE=true`
  - or `FREEBUFF_TRANSPORT_REUSE_SCOPE=request`
- Reuse only applies when `channels.TransportProfile.ReuseKey` is set. FreeBuff control-plane profiles now set:
  - `freebuff_session:<credential_hash>` for `/api/v1/freebuff/session`
  - `freebuff_api:<credential_hash>` for `/api/v1/me`, ads, and agent-run control-plane calls
  - `freebuff_api:<healthz_hash>` for healthz
- Default behavior remains unchanged because reuse is disabled unless explicitly configured.

## Scheduler Simulation

Local command:

```bash
go run ./cmd/freebuff-scheduler-sim
go run ./cmd/freebuff-scheduler-sim -input -
go run ./cmd/freebuff-scheduler-sim -input scripts/freebuff_scheduler_sim_sample.json
go run ./cmd/freebuff-scheduler-sim -input cmd/freebuff-scheduler-sim/testdata/sample.json
```

The simulator reuses the production `premiumScheduler` logic inside `internal/channels/freebuff`.

Outputs include:

- premium wait p50/p95;
- premium 429 count;
- unlimited starvation count;
- borrowed unlimited count;
- borrowed unlimited reclaim count;
- account premium quota burn distribution;
- fresh premium accounts preserved.

## Default Comparison

The sample synthetic workload compares:

- `conservative`: core `0.25`, max `0.50`, reserve `0.25`, timeout `50ms`, burst threshold `3`
- `balanced`: core `0.50`, max `0.75`, reserve `0.25`, timeout `50ms`, burst threshold `1`

Observed on the sample:

- `conservative` preserved 2 fresh premium accounts, avoided unlimited starvation, and rejected 3 premium requests.
- `balanced` reduced premium rejects to 1, burned all fresh premium accounts, and starved 1 unlimited request.

Recommendation for production defaults: keep the existing conservative production defaults until real request logs show sustained premium wait or 429 pressure. Raise max/core ratios only when p95 premium wait is high and unlimited starvation remains zero.
