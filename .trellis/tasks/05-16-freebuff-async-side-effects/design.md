# Technical Design

## ADS

ADS is non-essential for building the main chat request. Convert ADS calls to best-effort async work:

- enqueue sanitized immutable payload;
- return immediately after enqueue attempt;
- drop/coalesce on queue saturation;
- log failures without request body or credentials.

## Finalization

FreeBuff finalization is more important than ADS because it affects upstream accounting. It should be bounded rather than silently lossy:

- copy request/session identifiers and final usage data before enqueue;
- use `context.WithoutCancel` with a short timeout for detached post-response work;
- if the queue is full, either run a short inline fallback or log a high-signal dropped-finalizer event;
- do not mutate request logs later unless a request ID update path is explicitly tested.

## Worker Boundaries

Use provider-owned workers or a generic bounded background worker. The worker should expose queue depth, dropped count, retry count, and oldest item age through logs or metrics hooks.

## Error Handling

Main request errors stay in request logs. Async ADS/finalization errors go to process logs and optional phase metadata when known before request logging.
