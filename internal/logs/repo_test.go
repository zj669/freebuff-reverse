package logs

import (
	"path/filepath"
	"testing"

	"any-reverse/internal/storage"
)

func TestAppendListWithTokens(t *testing.T) {
	db, err := storage.Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatalf("open storage: %v", err)
	}
	defer db.Close()

	repo := NewRepo(db)
	repo.Append(Entry{
		ChannelID:     "demo",
		AccountID:     "acc",
		SessionID:     "sess",
		Method:        "POST",
		Path:          "/v1/chat",
		Status:        200,
		ResponseClass: "ok",
		LatencyMS:     12,
		TokensIn:      3,
		TokensOut:     9,
		TokensKnown:   true,
	})
	repo.flushOnce()

	rows, err := repo.List(Query{Limit: 10})
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(rows) != 1 {
		t.Fatalf("expected 1 row, got %d", len(rows))
	}
	if rows[0].TokensIn != 3 || rows[0].TokensOut != 9 || !rows[0].TokensKnown {
		t.Fatalf("tokens did not round-trip: %+v", rows[0])
	}
}
