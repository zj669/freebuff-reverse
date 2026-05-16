# Technical Design

## Transport Reuse

Evaluate in this order:

1. request-scoped TLS/client reuse across FreeBuff control-plane calls for one inbound request;
2. profile-keyed reuse with explicit lifecycle/close behavior;
3. no reuse, with measured reason if reuse changes provider acceptance or fingerprint behavior.

Prefer request-scoped reuse first because it has lower cross-request fingerprint and lifecycle risk.

## Simulation

Build a deterministic scheduler simulation around the same scoring/admission logic used in production where practical.

Inputs:

- account count and quota state;
- premium/unlimited request mix;
- request arrival times;
- session TTL;
- configured core/max/reserve ratios;
- queue timeout and burst threshold.

Outputs:

- premium wait percentiles;
- premium rejection count;
- unlimited starvation/borrow count;
- quota burn distribution;
- fresh premium accounts preserved;
- reclaim count.

## Admin/Debug Exposure

If implemented, expose sanitized scheduler state and phase timing through existing admin conventions. Avoid a frontend redesign.
