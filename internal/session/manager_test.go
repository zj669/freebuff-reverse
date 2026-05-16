package session

import (
	"context"
	"errors"
	"net/http"
	"path/filepath"
	"testing"
	"time"

	"any-reverse/internal/accounts"
	"any-reverse/internal/channels"
	"any-reverse/internal/storage"
)

type testAdapter struct {
	id     string
	policy channels.SessionPolicy
}

func (a *testAdapter) ID() string { return a.id }
func (a *testAdapter) InboundPathPrefix() string {
	return "/channels/" + a.id
}
func (a *testAdapter) SessionPolicy() channels.SessionPolicy { return a.policy }
func (a *testAdapter) AuthFlow() channels.AuthFlow           { return nil }
func (a *testAdapter) PrepareOutbound(context.Context, *channels.Lease, *channels.InboundRequest) (*channels.OutboundRequest, error) {
	return nil, nil
}
func (a *testAdapter) ClassifyResponse(int, http.Header, []byte) channels.ResponseClass {
	return channels.ClassOk
}

type testResolver struct {
	max  int
	wait bool
}

func (r *testResolver) ResolveSessionPolicy(string, string, RuntimePolicy) RuntimePolicy {
	return RuntimePolicy{MaxConcurrentPerSession: r.max, WaitOnFull: r.wait}
}

type expiryPolicy struct {
	channels.NoopSessionPolicy
	expiresAt time.Time
}

func (p expiryPolicy) SessionExpiresAt(channels.State) (time.Time, bool) {
	return p.expiresAt, true
}

type recordingStateRecorder struct {
	events []StateEvent
}

func (r *recordingStateRecorder) RecordSessionState(_ context.Context, event StateEvent) error {
	r.events = append(r.events, event)
	return nil
}

type accountUnavailablePolicy struct {
	channels.NoopSessionPolicy
	rejectID string
	attempts []string
}

func (p *accountUnavailablePolicy) CreateSession(_ context.Context, acc channels.Account, _ string, _ channels.Transport) (channels.State, error) {
	p.attempts = append(p.attempts, acc.ID)
	if acc.ID == p.rejectID {
		return nil, channels.AccountUnavailablef("test account locked")
	}
	return channels.State{"chosen_account": acc.ID}, nil
}

func TestManagerRetriesNextAccountWhenProviderMarksAccountUnavailable(t *testing.T) {
	db, err := storage.Open(filepath.Join(t.TempDir(), "manager-retry.db"))
	if err != nil {
		t.Fatalf("open storage: %v", err)
	}
	defer db.Close()

	repo := accounts.NewRepo(db)
	first := &accounts.Record{
		ChannelID:  "demo",
		Name:       "first",
		Credential: "token-1",
		Priority:   100,
		IsActive:   true,
	}
	if err := repo.Create(first); err != nil {
		t.Fatalf("create first account: %v", err)
	}
	second := &accounts.Record{
		ChannelID:  "demo",
		Name:       "second",
		Credential: "token-2",
		Priority:   50,
		IsActive:   true,
	}
	if err := repo.Create(second); err != nil {
		t.Fatalf("create second account: %v", err)
	}
	policy := &accountUnavailablePolicy{
		NoopSessionPolicy: channels.NoopSessionPolicy{
			TTL:            time.Hour,
			MaxPerAccount:  1,
			MaxConcurrency: 1,
		},
		rejectID: first.ID,
	}
	registry := channels.NewRegistry()
	if err := registry.Register(&testAdapter{id: "demo", policy: policy}); err != nil {
		t.Fatalf("register adapter: %v", err)
	}
	manager := NewManager(registry, accounts.NewPool(repo), nil, Config{})

	lease, err := manager.Acquire(context.Background(), "demo", &channels.InboundRequest{ChannelID: "demo"})
	if err != nil {
		t.Fatalf("acquire: %v", err)
	}
	defer lease.Release(channels.VerdictHealthy)

	if lease.AccountID != second.ID {
		t.Fatalf("lease account = %s, want second account %s", lease.AccountID, second.ID)
	}
	if len(policy.attempts) != 2 || policy.attempts[0] != first.ID || policy.attempts[1] != second.ID {
		t.Fatalf("attempts = %+v, want first then second", policy.attempts)
	}
}

func TestManagerReturnsNoEligibleWhenEveryCandidateUnavailable(t *testing.T) {
	db, err := storage.Open(filepath.Join(t.TempDir(), "manager-all-unavailable.db"))
	if err != nil {
		t.Fatalf("open storage: %v", err)
	}
	defer db.Close()

	repo := accounts.NewRepo(db)
	account := &accounts.Record{
		ChannelID:  "demo",
		Name:       "first",
		Credential: "token",
		IsActive:   true,
	}
	if err := repo.Create(account); err != nil {
		t.Fatalf("create account: %v", err)
	}
	policy := &accountUnavailablePolicy{
		NoopSessionPolicy: channels.NoopSessionPolicy{
			TTL:            time.Hour,
			MaxPerAccount:  1,
			MaxConcurrency: 1,
		},
		rejectID: account.ID,
	}
	registry := channels.NewRegistry()
	if err := registry.Register(&testAdapter{id: "demo", policy: policy}); err != nil {
		t.Fatalf("register adapter: %v", err)
	}
	manager := NewManager(registry, accounts.NewPool(repo), nil, Config{})

	_, err = manager.Acquire(context.Background(), "demo", &channels.InboundRequest{ChannelID: "demo"})
	if !errors.Is(err, accounts.ErrNoEligibleAccount) || !errors.Is(err, channels.ErrAccountUnavailable) {
		t.Fatalf("acquire err = %v, want no eligible wrapping account unavailable", err)
	}
}

func TestManagerRefreshChannelPolicyResizesActiveSession(t *testing.T) {
	db, err := storage.Open(filepath.Join(t.TempDir(), "manager-refresh.db"))
	if err != nil {
		t.Fatalf("open storage: %v", err)
	}
	defer db.Close()

	repo := accounts.NewRepo(db)
	account := &accounts.Record{
		ChannelID:  "demo",
		Name:       "Ada",
		Credential: "token",
		IsActive:   true,
	}
	if err := repo.Create(account); err != nil {
		t.Fatalf("create account: %v", err)
	}
	registry := channels.NewRegistry()
	if err := registry.Register(&testAdapter{
		id: "demo",
		policy: channels.NoopSessionPolicy{
			TTL:            time.Hour,
			MaxPerAccount:  1,
			MaxConcurrency: 1,
		},
	}); err != nil {
		t.Fatalf("register adapter: %v", err)
	}
	resolver := &testResolver{max: 1}
	manager := NewManager(registry, accounts.NewPool(repo), nil, Config{Resolver: resolver})

	lease, err := manager.Acquire(context.Background(), "demo", &channels.InboundRequest{ChannelID: "demo"})
	if err != nil {
		t.Fatalf("acquire: %v", err)
	}
	lease.Release(channels.VerdictHealthy)

	snapshots := manager.Snapshot()
	if len(snapshots) != 1 || snapshots[0].MaxConcurrency != 1 {
		t.Fatalf("initial snapshots = %+v, want max concurrency 1", snapshots)
	}
	resolver.max = 2
	resolver.wait = true
	manager.RefreshChannelPolicy("demo")

	snapshots = manager.Snapshot()
	if len(snapshots) != 1 || snapshots[0].MaxConcurrency != 2 {
		t.Fatalf("refreshed snapshots = %+v, want max concurrency 2", snapshots)
	}
	session := manager.byID[snapshots[0].ID]
	if session == nil || !session.waitOnFullEnabled() {
		t.Fatalf("wait_on_full was not refreshed")
	}
}

func TestManagerUsesProviderSessionExpiryWhenEarlierThanTTL(t *testing.T) {
	db, err := storage.Open(filepath.Join(t.TempDir(), "manager-expiry.db"))
	if err != nil {
		t.Fatalf("open storage: %v", err)
	}
	defer db.Close()

	repo := accounts.NewRepo(db)
	account := &accounts.Record{
		ChannelID:  "demo",
		Name:       "Ada",
		Credential: "token",
		IsActive:   true,
	}
	if err := repo.Create(account); err != nil {
		t.Fatalf("create account: %v", err)
	}
	expiresAt := time.Now().Add(3 * time.Minute)
	registry := channels.NewRegistry()
	if err := registry.Register(&testAdapter{
		id: "demo",
		policy: expiryPolicy{NoopSessionPolicy: channels.NoopSessionPolicy{
			TTL:            time.Hour,
			MaxPerAccount:  1,
			MaxConcurrency: 1,
		}, expiresAt: expiresAt},
	}); err != nil {
		t.Fatalf("register adapter: %v", err)
	}
	manager := NewManager(registry, accounts.NewPool(repo), nil, Config{})

	lease, err := manager.Acquire(context.Background(), "demo", &channels.InboundRequest{ChannelID: "demo"})
	if err != nil {
		t.Fatalf("acquire: %v", err)
	}
	lease.Release(channels.VerdictHealthy)

	snapshots := manager.Snapshot()
	if len(snapshots) != 1 {
		t.Fatalf("snapshots = %+v, want one", snapshots)
	}
	got := time.Unix(snapshots[0].ExpiresAtUnix, 0)
	if got.Before(expiresAt.Add(-2*time.Second)) || got.After(expiresAt.Add(2*time.Second)) {
		t.Fatalf("session expires at %s, want near provider expiry %s", got, expiresAt)
	}
}

func TestManagerRecordsSessionStateAfterCreate(t *testing.T) {
	db, err := storage.Open(filepath.Join(t.TempDir(), "manager-recorder.db"))
	if err != nil {
		t.Fatalf("open storage: %v", err)
	}
	defer db.Close()

	repo := accounts.NewRepo(db)
	account := &accounts.Record{
		ChannelID:  "demo",
		Name:       "Ada",
		Credential: "token",
		IsActive:   true,
	}
	if err := repo.Create(account); err != nil {
		t.Fatalf("create account: %v", err)
	}
	registry := channels.NewRegistry()
	if err := registry.Register(&testAdapter{
		id: "demo",
		policy: channels.NoopSessionPolicy{
			TTL:            time.Hour,
			MaxPerAccount:  1,
			MaxConcurrency: 1,
		},
	}); err != nil {
		t.Fatalf("register adapter: %v", err)
	}
	recorder := &recordingStateRecorder{}
	manager := NewManager(registry, accounts.NewPool(repo), nil, Config{StateRecorder: recorder})

	lease, err := manager.Acquire(context.Background(), "demo", &channels.InboundRequest{ChannelID: "demo"})
	if err != nil {
		t.Fatalf("acquire: %v", err)
	}
	defer lease.Release(channels.VerdictHealthy)

	if len(recorder.events) != 1 {
		t.Fatalf("recorded events = %d, want 1", len(recorder.events))
	}
	event := recorder.events[0]
	if event.ChannelID != "demo" || event.AccountID != account.ID || event.LocalSessionID != lease.SessionID {
		t.Fatalf("recorded event = %+v, lease session %s account %s", event, lease.SessionID, account.ID)
	}
	if event.CreatedAtUnix == 0 || event.ExpiresAtUnix == 0 {
		t.Fatalf("recorded event missing timestamps: %+v", event)
	}
}
