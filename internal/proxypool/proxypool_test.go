package proxypool

import (
	"context"
	"errors"
	"testing"

	"freebuff-reverse/internal/channels"
	"freebuff-reverse/internal/storage"
)

func TestNormalizeAndRedactProxyURL(t *testing.T) {
	normalized, err := NormalizeProxyURL("HTTP://user:secret@Example.COM:7890")
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	if normalized.URL != "http://user:secret@example.com:7890" {
		t.Fatalf("normalized URL = %q", normalized.URL)
	}
	if got := RedactProxyURL(normalized.URL); got != "http://user:***@example.com:7890" {
		t.Fatalf("redacted URL = %q", got)
	}
}

func TestRepoCRUDAndResolver(t *testing.T) {
	db, err := storage.Open(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer db.Close()
	repo := NewRepo(db)
	rec := &Record{
		Name:     "HK 01",
		ProxyURL: "socks5://127.0.0.1:1080",
		IsActive: true,
		Notes:    "imported",
	}
	if err := repo.Create(rec); err != nil {
		t.Fatalf("create: %v", err)
	}
	got, err := repo.Get(rec.ID)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if got.Scheme != "socks5" || got.Host != "127.0.0.1" || got.Port != 1080 || !got.IsActive {
		t.Fatalf("unexpected record: %+v", got)
	}
	resolver := NewResolver(repo)
	metadata, err := resolver.ResolveAccountMetadata(context.Background(), channels.Account{
		ID:       "acc-1",
		Metadata: map[string]any{MetadataProxyID: rec.ID},
	})
	if err != nil {
		t.Fatalf("resolve active: %v", err)
	}
	if metadata[MetadataProxyURL] != rec.ProxyURL {
		t.Fatalf("metadata proxy url = %v, want %q", metadata[MetadataProxyURL], rec.ProxyURL)
	}

	got.IsActive = false
	if err := repo.Update(got); err != nil {
		t.Fatalf("disable: %v", err)
	}
	_, err = resolver.ResolveAccountMetadata(context.Background(), channels.Account{
		ID:       "acc-1",
		Metadata: map[string]any{MetadataProxyID: rec.ID},
	})
	if !errors.Is(err, channels.ErrAccountUnavailable) {
		t.Fatalf("disabled resolver error = %v, want account unavailable", err)
	}
}

func TestParseImportTextReportsLineFailures(t *testing.T) {
	candidates, failures := ParseImportText(`
# comment
HK 01----http://user:pass@example.com:7890
bad
socks5://127.0.0.1:1080
`)
	if len(candidates) != 2 {
		t.Fatalf("candidates = %d, want 2: %+v", len(candidates), candidates)
	}
	if candidates[0].Name != "HK 01" {
		t.Fatalf("candidate name = %q", candidates[0].Name)
	}
	if len(failures) != 1 || failures[0].Line != 4 {
		t.Fatalf("failures = %+v, want one line 4 failure", failures)
	}
}
