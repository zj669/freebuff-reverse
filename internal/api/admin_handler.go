package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"any-reverse/internal/accounts"
	"any-reverse/internal/channels"
	"any-reverse/internal/logs"
	"any-reverse/internal/metrics"
	"any-reverse/internal/session"
)

type AdminHandler struct {
	registry  *channels.Registry
	accounts  *accounts.Pool
	sessions  *session.Manager
	logs      *logs.Repo
	metrics   MetricsReader
	transport channels.Transport

	loginMu     sync.Mutex
	loginDrafts map[string]accountLoginDraft
}

type MetricsReader interface {
	Snapshot(time.Duration) []metrics.Row
	Series(time.Duration) metrics.Series
}

func NewAdminHandler(
	reg *channels.Registry,
	pool *accounts.Pool,
	sm *session.Manager,
	lr *logs.Repo,
	ma MetricsReader,
	tp channels.Transport,
) *AdminHandler {
	return &AdminHandler{
		registry:    reg,
		accounts:    pool,
		sessions:    sm,
		logs:        lr,
		metrics:     ma,
		transport:   tp,
		loginDrafts: make(map[string]accountLoginDraft),
	}
}

type channelView struct {
	ID             string                       `json:"id"`
	InboundPath    string                       `json:"inbound_path"`
	HasAuthFlow    bool                         `json:"has_auth_flow"`
	SessionTTLSecs int64                        `json:"session_ttl_secs"`
	MaxPerAccount  int                          `json:"max_per_account"`
	MaxConcurrent  int                          `json:"max_concurrent_per_session"`
	ActiveSessions int                          `json:"active_sessions"`
	AuthMethods    []channels.AccountAuthMethod `json:"auth_methods"`
}

func (h *AdminHandler) ListChannels(w http.ResponseWriter, r *http.Request) {
	counts := h.sessions.CountByChannel()
	out := []channelView{}
	for _, a := range h.registry.List() {
		policy := a.SessionPolicy()
		v := channelView{
			ID:             a.ID(),
			InboundPath:    a.InboundPathPrefix(),
			HasAuthFlow:    a.AuthFlow() != nil,
			ActiveSessions: counts[a.ID()],
			AuthMethods:    accountAuthMethods(a),
		}
		if policy != nil {
			v.SessionTTLSecs = int64(policy.SessionTTL().Seconds())
			v.MaxPerAccount = policy.MaxSessionsPerAccount()
			v.MaxConcurrent = policy.MaxConcurrentPerSession()
		}
		out = append(out, v)
	}
	writeJSON(w, http.StatusOK, out)
}

type accountView struct {
	*accounts.Record
	Runtime *accounts.Snapshot `json:"runtime,omitempty"`
}

func (h *AdminHandler) ListAccounts(w http.ResponseWriter, r *http.Request) {
	channelID := r.URL.Query().Get("channel")
	var records []*accounts.Record
	var err error
	if channelID != "" {
		records, err = h.accounts.Repo().ListByChannel(channelID)
	} else {
		records, err = h.accounts.Repo().ListAll()
	}
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	snapshots := map[string]accounts.Snapshot{}
	for _, s := range h.accounts.Snapshot() {
		snapshots[s.AccountID] = s
	}
	out := make([]accountView, 0, len(records))
	for _, rec := range records {
		v := accountView{Record: rec}
		if s, ok := snapshots[rec.ID]; ok {
			s := s
			v.Runtime = &s
		}
		out = append(out, v)
	}
	writeJSON(w, http.StatusOK, out)
}

type createAccountReq struct {
	ChannelID   string         `json:"channel_id"`
	Name        string         `json:"name"`
	Credential  string         `json:"credential"`
	Priority    int            `json:"priority"`
	RPMLimit    int            `json:"rpm_limit"`
	QuotaTotal  int64          `json:"quota_total"`
	QuotaPeriod string         `json:"quota_period"`
	IsActive    *bool          `json:"is_active"`
	Metadata    map[string]any `json:"metadata"`
}

type updateAccountReq struct {
	Name        *string        `json:"name"`
	Credential  *string        `json:"credential"`
	Priority    *int           `json:"priority"`
	RPMLimit    *int           `json:"rpm_limit"`
	QuotaTotal  *int64         `json:"quota_total"`
	QuotaPeriod *string        `json:"quota_period"`
	IsActive    *bool          `json:"is_active"`
	Metadata    map[string]any `json:"metadata"`
}

func (h *AdminHandler) CreateAccount(w http.ResponseWriter, r *http.Request) {
	var req createAccountReq
	if err := decodeAdminJSON(r, &req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid json: "+err.Error())
		return
	}
	req.ChannelID = strings.TrimSpace(req.ChannelID)
	req.Name = strings.TrimSpace(req.Name)
	req.Credential = strings.TrimSpace(req.Credential)
	if req.ChannelID == "" || req.Credential == "" {
		writeJSONError(w, http.StatusBadRequest, "channel_id, credential required")
		return
	}
	name := req.Name
	credential := req.Credential
	metadata := cloneMetadata(req.Metadata)
	if h.registry != nil {
		if adapter, ok := h.registry.Get(req.ChannelID); ok {
			if importer, ok := adapter.(channels.AccountCredentialImporter); ok {
				imported, err := importer.ImportAccountCredential(req.Credential)
				if err != nil {
					writeJSONError(w, http.StatusBadRequest, err.Error())
					return
				}
				if imported == nil || strings.TrimSpace(imported.Credential) == "" {
					writeJSONError(w, http.StatusBadRequest, "credential import failed")
					return
				}
				credential = strings.TrimSpace(imported.Credential)
				if name == "" {
					name = strings.TrimSpace(imported.Name)
				}
				metadata = mergeMetadata(metadata, imported.Metadata)
			}
		}
	}
	if name == "" {
		writeJSONError(w, http.StatusBadRequest, "name required")
		return
	}
	active := true
	if req.IsActive != nil {
		active = *req.IsActive
	}
	quotaTotal, quotaPeriod, quotaUsed, quotaStart, err := normalizeQuota(req.QuotaTotal, req.QuotaPeriod, time.Now())
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	rec := &accounts.Record{
		ChannelID:        req.ChannelID,
		Name:             name,
		Credential:       credential,
		Priority:         req.Priority,
		RPMLimit:         req.RPMLimit,
		QuotaTotal:       quotaTotal,
		QuotaPeriod:      quotaPeriod,
		QuotaUsed:        quotaUsed,
		QuotaPeriodStart: quotaStart,
		IsActive:         active,
		Metadata:         metadata,
	}
	if err := h.accounts.Repo().Create(rec); err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, rec)
}

func (h *AdminHandler) UpdateAccount(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if id == "" {
		writeJSONError(w, http.StatusBadRequest, "missing id")
		return
	}
	rec, err := h.accounts.Repo().Get(id)
	if err != nil {
		if errors.Is(err, accounts.ErrNotFound) {
			writeJSONError(w, http.StatusNotFound, "account not found")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	var req updateAccountReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid json: "+err.Error())
		return
	}
	if req.Name != nil {
		rec.Name = *req.Name
	}
	if req.Credential != nil && *req.Credential != "" {
		rec.Credential = *req.Credential
	}
	if req.Priority != nil {
		rec.Priority = *req.Priority
	}
	if req.RPMLimit != nil {
		rec.RPMLimit = *req.RPMLimit
	}
	if req.QuotaPeriod != nil && !accounts.IsQuotaPeriod(*req.QuotaPeriod) {
		writeJSONError(w, http.StatusBadRequest, "invalid quota_period")
		return
	}
	if req.QuotaTotal != nil {
		period := rec.QuotaPeriod
		if req.QuotaPeriod != nil {
			period = *req.QuotaPeriod
		}
		quotaTotal, quotaPeriod, quotaUsed, quotaStart, err := normalizeQuota(*req.QuotaTotal, period, time.Now())
		if err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		periodChanged := rec.QuotaPeriod != quotaPeriod
		wasUnconfigured := rec.QuotaTotal <= 0
		rec.QuotaTotal = quotaTotal
		rec.QuotaPeriod = quotaPeriod
		if quotaTotal <= 0 || periodChanged || wasUnconfigured {
			rec.QuotaUsed = quotaUsed
			rec.QuotaPeriodStart = quotaStart
		}
	} else if req.QuotaPeriod != nil && rec.QuotaTotal > 0 && *req.QuotaPeriod != rec.QuotaPeriod {
		quotaTotal, quotaPeriod, quotaUsed, quotaStart, err := normalizeQuota(rec.QuotaTotal, *req.QuotaPeriod, time.Now())
		if err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		rec.QuotaTotal = quotaTotal
		rec.QuotaPeriod = quotaPeriod
		rec.QuotaUsed = quotaUsed
		rec.QuotaPeriodStart = quotaStart
	}
	if req.IsActive != nil {
		rec.IsActive = *req.IsActive
	}
	if req.Metadata != nil {
		rec.Metadata = req.Metadata
	}
	if err := h.accounts.Repo().Update(rec); err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, rec)
}

func (h *AdminHandler) DeleteAccount(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if id == "" {
		writeJSONError(w, http.StatusBadRequest, "missing id")
		return
	}
	if err := h.accounts.Repo().Delete(id); err != nil {
		if errors.Is(err, accounts.ErrNotFound) {
			writeJSONError(w, http.StatusNotFound, "account not found")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *AdminHandler) ListSessions(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, h.sessions.Snapshot())
}

func (h *AdminHandler) ListLogs(w http.ResponseWriter, r *http.Request) {
	q := logs.Query{
		ChannelID: r.URL.Query().Get("channel"),
		AccountID: r.URL.Query().Get("account"),
	}
	if limit := r.URL.Query().Get("limit"); limit != "" {
		if n, err := strconv.Atoi(limit); err == nil {
			q.Limit = n
		}
	}
	entries, err := h.logs.List(q)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if entries == nil {
		entries = []logs.Entry{}
	}
	writeJSON(w, http.StatusOK, entries)
}

func (h *AdminHandler) ListMetrics(w http.ResponseWriter, r *http.Request) {
	duration, err := parseMetricsWindow(r.URL.Query().Get("window"))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid window")
		return
	}
	if h.metrics == nil {
		writeJSON(w, http.StatusOK, []metrics.Row{})
		return
	}
	writeJSON(w, http.StatusOK, h.metrics.Snapshot(duration))
}

func (h *AdminHandler) ListMetricSeries(w http.ResponseWriter, r *http.Request) {
	duration, err := parseMetricsWindow(r.URL.Query().Get("window"))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid window")
		return
	}
	if h.metrics == nil {
		writeJSON(w, http.StatusOK, metrics.EmptySeries(time.Now(), duration))
		return
	}
	writeJSON(w, http.StatusOK, h.metrics.Series(duration))
}

func parseMetricsWindow(window string) (time.Duration, error) {
	if window == "" {
		window = "1m"
	}
	switch window {
	case "1m":
		return time.Minute, nil
	case "1h":
		return time.Hour, nil
	default:
		return 0, errors.New("invalid window")
	}
}

func normalizeQuota(total int64, period string, now time.Time) (int64, string, int64, int64, error) {
	if total <= 0 {
		return 0, "", 0, 0, nil
	}
	if period == "" {
		return 0, "", 0, 0, errors.New("quota_period required")
	}
	if !accounts.IsQuotaPeriod(period) {
		return 0, "", 0, 0, errors.New("invalid quota_period")
	}
	return total, period, 0, accounts.QuotaBucketStart(now, period), nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
