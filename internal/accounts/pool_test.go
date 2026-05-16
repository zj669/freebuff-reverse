package accounts

import (
	"errors"
	"testing"
	"time"
)

func createQuotaRecord(t *testing.T, repo *Repo, used, total int64, start int64) *Record {
	t.Helper()
	rec := &Record{
		ChannelID:        "demo",
		Name:             "quota",
		Credential:       "secret",
		IsActive:         true,
		QuotaTotal:       total,
		QuotaPeriod:      "day",
		QuotaUsed:        used,
		QuotaPeriodStart: start,
	}
	if err := repo.Create(rec); err != nil {
		t.Fatalf("create: %v", err)
	}
	return rec
}

func TestReserveSlotQuotaBlock(t *testing.T) {
	repo, closeDB := newTestRepo(t)
	defer closeDB()
	createQuotaRecord(t, repo, 5, 5, QuotaBucketStart(time.Now(), "day"))

	pool := NewPool(repo)
	_, _, err := pool.ReserveSlot("demo", 1)
	if !errors.Is(err, ErrQuotaExceeded) {
		t.Fatalf("expected ErrQuotaExceeded, got %v", err)
	}
}

func TestReserveSlotQuotaRollover(t *testing.T) {
	repo, closeDB := newTestRepo(t)
	defer closeDB()
	rec := createQuotaRecord(t, repo, 5, 5, QuotaBucketStart(time.Now().AddDate(0, 0, -2), "day"))

	pool := NewPool(repo)
	acc, release, err := pool.ReserveSlot("demo", 1)
	if err != nil {
		t.Fatalf("reserve: %v", err)
	}
	defer release()
	if acc.ID != rec.ID {
		t.Fatalf("expected account %s, got %s", rec.ID, acc.ID)
	}

	got, err := repo.Get(rec.ID)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if got.QuotaUsed != 0 || got.QuotaPeriodStart == rec.QuotaPeriodStart {
		t.Fatalf("expected rolled quota, got %+v", got)
	}
}

func TestReserveSlotErrQuotaExceeded(t *testing.T) {
	repo, closeDB := newTestRepo(t)
	defer closeDB()
	createQuotaRecord(t, repo, 1, 1, QuotaBucketStart(time.Now(), "day"))

	pool := NewPool(repo)
	_, _, err := pool.ReserveSlot("demo", 10)
	if !errors.Is(err, ErrQuotaExceeded) {
		t.Fatalf("expected ErrQuotaExceeded, got %v", err)
	}
}
