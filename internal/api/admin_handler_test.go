package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"any-reverse/internal/accounts"
	"any-reverse/internal/channels"
	"any-reverse/internal/logs"
	"any-reverse/internal/storage"
)

type fakeCredentialImportAdapter struct {
	id string
}

func (a *fakeCredentialImportAdapter) ID() string { return a.id }

func (a *fakeCredentialImportAdapter) InboundPathPrefix() string { return "/channels/" + a.id }

func (a *fakeCredentialImportAdapter) SessionPolicy() channels.SessionPolicy {
	return channels.NoopSessionPolicy{TTL: time.Hour}
}

func (a *fakeCredentialImportAdapter) AuthFlow() channels.AuthFlow { return nil }

func (a *fakeCredentialImportAdapter) PrepareOutbound(context.Context, *channels.Lease, *channels.InboundRequest) (*channels.OutboundRequest, error) {
	return nil, nil
}

func (a *fakeCredentialImportAdapter) ClassifyResponse(int, http.Header, []byte) channels.ResponseClass {
	return channels.ClassOk
}

func (a *fakeCredentialImportAdapter) ImportAccountCredential(raw string) (*channels.AccountCredentialImport, error) {
	var parsed struct {
		AuthToken string `json:"authToken"`
		User      struct {
			ID    string `json:"id"`
			Name  string `json:"name"`
			Email string `json:"email"`
		} `json:"user"`
	}
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return nil, err
	}
	return &channels.AccountCredentialImport{
		Name:       parsed.User.Name,
		Credential: parsed.AuthToken,
		Metadata: map[string]any{
			"auth_method":         "credential",
			"freebuff_user_id":    parsed.User.ID,
			"freebuff_user_name":  parsed.User.Name,
			"freebuff_user_email": parsed.User.Email,
		},
	}, nil
}

func TestListLogsReturnsEmptyArray(t *testing.T) {
	db, err := storage.Open(filepath.Join(t.TempDir(), "usage-api.db"))
	if err != nil {
		t.Fatalf("open storage: %v", err)
	}
	defer db.Close()

	handler := NewAdminHandler(nil, nil, nil, logs.NewRepo(db), nil, nil)
	req := httptest.NewRequest(http.MethodGet, "/api/admin/logs?limit=100", nil)
	rec := httptest.NewRecorder()

	handler.ListLogs(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	if rec.Body.String() != "[]\n" {
		t.Fatalf("body = %q, want []", rec.Body.String())
	}
}

func TestListChannelsReturnsOperationalStats(t *testing.T) {
	db, err := storage.Open(filepath.Join(t.TempDir(), "channels-api.db"))
	if err != nil {
		t.Fatalf("open storage: %v", err)
	}
	defer db.Close()

	registry := channels.NewRegistry()
	if err := registry.Register(&fakeCredentialImportAdapter{id: "demo"}); err != nil {
		t.Fatalf("register adapter: %v", err)
	}
	accountRepo := accounts.NewRepo(db)
	activeAccount := &accounts.Record{
		ChannelID:  "demo",
		Name:       "Ada",
		Credential: "token-a",
		IsActive:   true,
	}
	inactiveAccount := &accounts.Record{
		ChannelID:  "demo",
		Name:       "Grace",
		Credential: "token-b",
		IsActive:   false,
	}
	if err := accountRepo.Create(activeAccount); err != nil {
		t.Fatalf("create active account: %v", err)
	}
	if err := accountRepo.Create(inactiveAccount); err != nil {
		t.Fatalf("create inactive account: %v", err)
	}
	logRepo := logs.NewRepo(db)
	for _, entry := range []logs.Entry{
		{
			ChannelID:     "demo",
			AccountID:     activeAccount.ID,
			Method:        "POST",
			Path:          "/v1/chat",
			Status:        200,
			ResponseClass: "ok",
			TokensIn:      4,
			TokensOut:     6,
			TokensKnown:   true,
		},
		{
			ChannelID:     "demo",
			AccountID:     inactiveAccount.ID,
			Method:        "POST",
			Path:          "/v1/chat",
			Status:        429,
			ResponseClass: "rate_limited",
			TokensIn:      1,
			TokensOut:     2,
			TokensKnown:   true,
		},
	} {
		logRepo.Append(entry)
	}
	logRepo.Run(doneNow{})

	handler := NewAdminHandler(registry, accounts.NewPool(accountRepo), nil, logRepo, nil, nil)
	req := httptest.NewRequest(http.MethodGet, "/api/admin/channels", nil)
	rec := httptest.NewRecorder()

	handler.ListChannels(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "max_per_account") || strings.Contains(rec.Body.String(), "max_concurrent_per_session") {
		t.Fatalf("response still exposes channel limits: %s", rec.Body.String())
	}
	var body []channelView
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode body: %v", err)
	}
	if len(body) != 1 {
		t.Fatalf("channel count = %d, want 1: %+v", len(body), body)
	}
	got := body[0]
	if got.AccountCount != 2 || got.ActiveAccountCount != 1 {
		t.Fatalf("account stats = %d/%d, want 2/1", got.AccountCount, got.ActiveAccountCount)
	}
	if got.RequestCount != 2 || got.TotalTokens != 13 {
		t.Fatalf("usage stats = requests %d tokens %d, want 2/13", got.RequestCount, got.TotalTokens)
	}
}

func TestCreateAccountImportsProviderCredentialJSON(t *testing.T) {
	db, err := storage.Open(":memory:")
	if err != nil {
		t.Fatalf("open storage: %v", err)
	}
	defer db.Close()

	registry := channels.NewRegistry()
	if err := registry.Register(&fakeCredentialImportAdapter{id: "demo"}); err != nil {
		t.Fatalf("register adapter: %v", err)
	}
	repo := accounts.NewRepo(db)
	pool := accounts.NewPool(repo)
	handler := NewAdminHandler(registry, pool, nil, nil, nil, nil)

	credentialJSON := `{"authToken":"secret-token","user":{"id":"user-1","name":"Ada","email":"ada@example.test"}}`
	body, err := json.Marshal(map[string]any{
		"channel_id": "demo",
		"credential": credentialJSON,
	})
	if err != nil {
		t.Fatalf("marshal body: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/admin/accounts", strings.NewReader(string(body)))
	rec := httptest.NewRecorder()

	handler.CreateAccount(rec, req)

	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "secret-token") {
		t.Fatalf("response leaked credential: %s", rec.Body.String())
	}
	records, err := repo.ListAll()
	if err != nil {
		t.Fatalf("list accounts: %v", err)
	}
	if len(records) != 1 {
		t.Fatalf("account count = %d, want 1", len(records))
	}
	got := records[0]
	if got.Name != "Ada" {
		t.Fatalf("name = %q, want Ada", got.Name)
	}
	if got.Credential != "secret-token" {
		t.Fatalf("credential = %q, want imported token", got.Credential)
	}
	if got.Priority != 50 || got.RPMLimit != 0 || got.QuotaTotal != 0 || !got.IsActive {
		t.Fatalf("defaults = priority %d rpm %d quota %d active %t, want pool-managed defaults", got.Priority, got.RPMLimit, got.QuotaTotal, got.IsActive)
	}
	if got.Metadata["auth_method"] != "credential" || got.Metadata["freebuff_user_email"] != "ada@example.test" {
		t.Fatalf("metadata = %+v, want imported identity", got.Metadata)
	}
}

func TestBatchUpdateAccountsUpdatesPoolFields(t *testing.T) {
	db, err := storage.Open(filepath.Join(t.TempDir(), "batch-api.db"))
	if err != nil {
		t.Fatalf("open storage: %v", err)
	}
	defer db.Close()

	repo := accounts.NewRepo(db)
	first := &accounts.Record{
		ChannelID:  "demo",
		Name:       "Ada",
		Credential: "token-a",
		IsActive:   true,
	}
	second := &accounts.Record{
		ChannelID:        "demo",
		Name:             "Grace",
		Credential:       "token-b",
		QuotaTotal:       50,
		QuotaPeriod:      "day",
		QuotaUsed:        30,
		QuotaPeriodStart: accounts.QuotaBucketStart(time.Now().AddDate(0, 0, -1), "day"),
		IsActive:         true,
	}
	for _, rec := range []*accounts.Record{first, second} {
		if err := repo.Create(rec); err != nil {
			t.Fatalf("create account %s: %v", rec.Name, err)
		}
	}
	handler := NewAdminHandler(nil, accounts.NewPool(repo), nil, nil, nil, nil)
	body, err := json.Marshal(map[string]any{
		"account_ids": []string{first.ID, second.ID, first.ID},
		"patch": map[string]any{
			"priority":         80,
			"rpm_limit":        25,
			"quota_total":      1000,
			"quota_period":     "week",
			"reset_quota_used": true,
			"is_active":        false,
		},
	})
	if err != nil {
		t.Fatalf("marshal body: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/admin/accounts/batch", strings.NewReader(string(body)))
	recorder := httptest.NewRecorder()

	handler.BatchUpdateAccounts(recorder, req)

	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", recorder.Code, recorder.Body.String())
	}
	var resp batchAccountUpdateResp
	if err := json.Unmarshal(recorder.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if resp.Affected != 2 {
		t.Fatalf("affected = %d, want 2", resp.Affected)
	}
	for _, id := range []string{first.ID, second.ID} {
		got, err := repo.Get(id)
		if err != nil {
			t.Fatalf("get account %s: %v", id, err)
		}
		if got.Priority != 80 || got.RPMLimit != 25 || got.IsActive {
			t.Fatalf("account %s scheduling = priority %d rpm %d active %t", id, got.Priority, got.RPMLimit, got.IsActive)
		}
		if got.QuotaTotal != 1000 || got.QuotaPeriod != "week" || got.QuotaUsed != 0 || got.QuotaPeriodStart == 0 {
			t.Fatalf("account %s quota = total %d period %q used %d start %d", id, got.QuotaTotal, got.QuotaPeriod, got.QuotaUsed, got.QuotaPeriodStart)
		}
	}
}

func TestBatchUpdateAccountsRejectsQuotaWithoutPeriod(t *testing.T) {
	db, err := storage.Open(filepath.Join(t.TempDir(), "batch-validation-api.db"))
	if err != nil {
		t.Fatalf("open storage: %v", err)
	}
	defer db.Close()

	repo := accounts.NewRepo(db)
	account := &accounts.Record{
		ChannelID:  "demo",
		Name:       "Ada",
		Credential: "token-a",
		IsActive:   true,
	}
	if err := repo.Create(account); err != nil {
		t.Fatalf("create account: %v", err)
	}
	handler := NewAdminHandler(nil, accounts.NewPool(repo), nil, nil, nil, nil)
	body, err := json.Marshal(map[string]any{
		"account_ids": []string{account.ID},
		"patch": map[string]any{
			"quota_total": 1000,
		},
	})
	if err != nil {
		t.Fatalf("marshal body: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/admin/accounts/batch", strings.NewReader(string(body)))
	rec := httptest.NewRecorder()

	handler.BatchUpdateAccounts(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d body=%s, want 400", rec.Code, rec.Body.String())
	}
	got, err := repo.Get(account.ID)
	if err != nil {
		t.Fatalf("get account: %v", err)
	}
	if got.QuotaTotal != 0 {
		t.Fatalf("quota changed to %d, want unchanged zero", got.QuotaTotal)
	}
}

func TestListUsageAccountsEnrichesLogStatsWithAccounts(t *testing.T) {
	db, err := storage.Open(filepath.Join(t.TempDir(), "usage-api.db"))
	if err != nil {
		t.Fatalf("open storage: %v", err)
	}
	defer db.Close()

	accountRepo := accounts.NewRepo(db)
	account := &accounts.Record{
		ChannelID:  "demo",
		Name:       "Ada",
		Credential: "secret",
		IsActive:   true,
	}
	if err := accountRepo.Create(account); err != nil {
		t.Fatalf("create account: %v", err)
	}
	logRepo := logs.NewRepo(db)
	logRepo.Append(logs.Entry{
		ChannelID:     "demo",
		AccountID:     account.ID,
		Method:        "POST",
		Path:          "/v1/chat",
		Model:         "model-a",
		Status:        200,
		ResponseClass: "ok",
		LatencyMS:     25,
		TokensIn:      4,
		TokensOut:     6,
		TokensKnown:   true,
		CreatedAt:     time.Now().Unix(),
	})
	logRepo.Run(doneNow{})

	handler := NewAdminHandler(nil, accounts.NewPool(accountRepo), nil, logRepo, nil, nil)
	req := httptest.NewRequest(http.MethodGet, "/api/admin/usage/accounts?range=all", nil)
	rec := httptest.NewRecorder()

	handler.ListUsageAccounts(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	var body []usageAccountView
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode body: %v", err)
	}
	if len(body) != 1 {
		t.Fatalf("body count = %d, want 1: %+v", len(body), body)
	}
	if body[0].AccountName != "Ada" || body[0].TotalRequests != 1 || body[0].TopModel != "model-a" {
		t.Fatalf("unexpected usage account body: %+v", body[0])
	}

	req = httptest.NewRequest(http.MethodGet, "/api/admin/usage/accounts?range=all&search=%2Fv1%2Fchat", nil)
	rec = httptest.NewRecorder()

	handler.ListUsageAccounts(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("search status = %d body=%s", rec.Code, rec.Body.String())
	}
	body = nil
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode search body: %v", err)
	}
	if len(body) != 1 || body[0].AccountID != account.ID {
		t.Fatalf("search body = %+v, want matched account usage", body)
	}
}

type doneNow struct{}

func (doneNow) Done() <-chan struct{} {
	ch := make(chan struct{})
	close(ch)
	return ch
}
