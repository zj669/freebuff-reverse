# Parallelize FreeBuff run setup calls Implementation

## Steps

- [x] Add a shared FreeBuff run setup helper in `adapter.go`.
- [x] Replace duplicated setup code in `PrepareOutbound`.
- [x] Replace duplicated setup code in `PrepareStreamOutbound`.
- [x] Add or update tests proving parent step 1 overlaps child branch work.
- [x] Run `gofmt`.
- [x] Run targeted FreeBuff tests.
- [x] Run `go test ./...`.

## Validation

```bash
go test ./internal/channels/freebuff
go test ./...
```

## Notes

GitNexus impact tooling is unavailable in this session (`npx gitnexus` fails before executing). Fallback impact search found direct callers/references confined to `internal/channels/freebuff` tests and orchestration optional adapter entry points.

Validation completed:

```bash
go test ./internal/channels/freebuff
go test ./...
```
