# Traffic monitor refresh controls

## Goal

Add refresh and real-time refresh support to the traffic monitoring/logs view so logs can update without browser reloads.

## Confirmed Facts

- The Traffic route is implemented by `webui/src/pages/MonitoringPage.tsx`.
- The page already loads usage, request logs, and one-hour metrics through existing Zustand stores and admin APIs.
- Other operational pages already poll data with `window.setInterval` and the shared `POLL_FAST_MS` / `POLL_SLOW_MS` constants.
- The Chinese locale already contains Traffic auto-refresh labels for `off`, `5s`, `10s`, and `30s`.

## Requirements

- Traffic must keep an explicit manual refresh action for users who want to pull the latest logs immediately.
- Traffic must provide an auto-refresh control with off, 5 seconds, 10 seconds, and 30 seconds options.
- When auto-refresh is enabled, the page must refresh the same traffic data set as the manual refresh: usage summary/accounts/events, request logs, and throughput metrics.
- Refresh behavior must preserve the current filters, time range, search term, and log limit.
- Polling must stop when the page unmounts or when auto-refresh is disabled.
- The implementation must stay in the existing frontend source path and regenerate the embedded `web/index.html` through the normal build.

## Acceptance Criteria

- [x] Opening Traffic still performs the initial data load.
- [x] Clicking manual refresh reloads traffic data without a browser reload.
- [x] Selecting 5s, 10s, or 30s starts periodic refresh using the current filter state.
- [x] Selecting off stops periodic refresh.
- [x] Frontend type-check/build passes and regenerates `web/index.html`.

## Notes

- Lightweight PRD-only task. No backend API changes are expected.
