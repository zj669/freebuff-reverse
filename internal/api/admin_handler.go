package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"sort"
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
	ID                 string                       `json:"id"`
	InboundPath        string                       `json:"inbound_path"`
	HasAuthFlow        bool                         `json:"has_auth_flow"`
	SessionTTLSecs     int64                        `json:"session_ttl_secs"`
	ActiveSessions     int                          `json:"active_sessions"`
	AccountCount       int                          `json:"account_count"`
	ActiveAccountCount int                          `json:"active_account_count"`
	RequestCount       int64                        `json:"request_count"`
	TotalTokens        int64                        `json:"total_tokens"`
	AuthMethods        []channels.AccountAuthMethod `json:"auth_methods"`
}

func (h *AdminHandler) ListChannels(w http.ResponseWriter, r *http.Request) {
	if h.registry == nil {
		writeJSON(w, http.StatusOK, []channelView{})
		return
	}
	sessionCounts := map[string]int{}
	if h.sessions != nil {
		sessionCounts = h.sessions.CountByChannel()
	}
	accountCounts, err := h.channelAccountCounts()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	usageCounts, err := h.channelUsageCounts()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	out := []channelView{}
	for _, a := range h.registry.List() {
		policy := a.SessionPolicy()
		accountCount := accountCounts[a.ID()]
		usage := usageCounts[a.ID()]
		v := channelView{
			ID:                 a.ID(),
			InboundPath:        a.InboundPathPrefix(),
			HasAuthFlow:        a.AuthFlow() != nil,
			ActiveSessions:     sessionCounts[a.ID()],
			AccountCount:       accountCount.total,
			ActiveAccountCount: accountCount.active,
			RequestCount:       usage.RequestCount,
			TotalTokens:        usage.TotalTokens,
			AuthMethods:        accountAuthMethods(a),
		}
		if policy != nil {
			v.SessionTTLSecs = int64(policy.SessionTTL().Seconds())
		}
		out = append(out, v)
	}
	writeJSON(w, http.StatusOK, out)
}

type channelAccountCount struct {
	total  int
	active int
}

func (h *AdminHandler) channelAccountCounts() (map[string]channelAccountCount, error) {
	out := map[string]channelAccountCount{}
	if h.accounts == nil || h.accounts.Repo() == nil {
		return out, nil
	}
	records, err := h.accounts.Repo().ListAll()
	if err != nil {
		return nil, err
	}
	for _, rec := range records {
		count := out[rec.ChannelID]
		count.total++
		if rec.IsActive {
			count.active++
		}
		out[rec.ChannelID] = count
	}
	return out, nil
}

func (h *AdminHandler) channelUsageCounts() (map[string]logs.ChannelUsage, error) {
	out := map[string]logs.ChannelUsage{}
	if h.logs == nil {
		return out, nil
	}
	items, err := h.logs.ChannelUsage(logs.UsageQuery{
		Range: logs.TimeRange{Label: "all"},
	})
	if err != nil {
		return nil, err
	}
	for _, item := range items {
		out[item.ChannelID] = item
	}
	return out, nil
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
	ChannelID  string `json:"channel_id"`
	Name       string `json:"name"`
	Credential string `json:"credential"`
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

type batchAccountUpdateReq struct {
	AccountIDs []string          `json:"account_ids"`
	Patch      batchAccountPatch `json:"patch"`
}

type batchAccountPatch struct {
	Priority       *int    `json:"priority"`
	RPMLimit       *int    `json:"rpm_limit"`
	QuotaTotal     *int64  `json:"quota_total"`
	QuotaPeriod    *string `json:"quota_period"`
	ResetQuotaUsed *bool   `json:"reset_quota_used"`
	IsActive       *bool   `json:"is_active"`
}

type batchAccountUpdateResp struct {
	Affected int `json:"affected"`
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
	var metadata map[string]any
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
	rec := &accounts.Record{
		ChannelID:  req.ChannelID,
		Name:       name,
		Credential: credential,
		IsActive:   true,
		Metadata:   metadata,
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

func (h *AdminHandler) BatchUpdateAccounts(w http.ResponseWriter, r *http.Request) {
	if h.accounts == nil || h.accounts.Repo() == nil {
		writeJSONError(w, http.StatusInternalServerError, "accounts unavailable")
		return
	}
	var req batchAccountUpdateReq
	if err := decodeAdminJSON(r, &req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid json: "+err.Error())
		return
	}
	accountIDs := uniqueAccountIDs(req.AccountIDs)
	if len(accountIDs) == 0 {
		writeJSONError(w, http.StatusBadRequest, "account_ids required")
		return
	}
	if !hasBatchAccountPatch(req.Patch) {
		writeJSONError(w, http.StatusBadRequest, "patch required")
		return
	}
	normalizeBatchAccountPatch(&req.Patch)
	if err := validateBatchAccountPatch(req.Patch); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	repo := h.accounts.Repo()
	records := make([]*accounts.Record, 0, len(accountIDs))
	for _, id := range accountIDs {
		rec, err := repo.Get(id)
		if err != nil {
			if errors.Is(err, accounts.ErrNotFound) {
				writeJSONError(w, http.StatusNotFound, "account not found")
				return
			}
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		records = append(records, rec)
	}

	now := time.Now()
	for _, rec := range records {
		if err := applyBatchAccountPatch(rec, req.Patch, now); err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		if err := repo.Update(rec); err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	writeJSON(w, http.StatusOK, batchAccountUpdateResp{Affected: len(records)})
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

type usageAccountView struct {
	AccountID           string             `json:"account_id"`
	AccountName         string             `json:"account_name"`
	ChannelID           string             `json:"channel_id"`
	IsActive            bool               `json:"is_active"`
	QuotaTotal          int64              `json:"quota_total"`
	QuotaUsed           int64              `json:"quota_used"`
	QuotaPeriod         string             `json:"quota_period"`
	QuotaPeriodStart    int64              `json:"quota_period_start"`
	Runtime             *accounts.Snapshot `json:"runtime,omitempty"`
	TotalRequests       int64              `json:"total_requests"`
	SuccessCount        int64              `json:"success_count"`
	FailureCount        int64              `json:"failure_count"`
	SuccessRate         float64            `json:"success_rate"`
	TokensIn            int64              `json:"tokens_in"`
	TokensOut           int64              `json:"tokens_out"`
	TotalTokens         int64              `json:"total_tokens"`
	AvgLatencyMS        float64            `json:"avg_latency_ms"`
	LastRequestAt       int64              `json:"last_request_at"`
	TopModel            string             `json:"top_model"`
	ConsecutiveFailures int                `json:"consecutive_failures"`
	OnCooldown          bool               `json:"on_cooldown"`
}

type usageEventView struct {
	ID            string `json:"id"`
	ChannelID     string `json:"channel_id"`
	AccountID     string `json:"account_id,omitempty"`
	AccountName   string `json:"account_name,omitempty"`
	SessionID     string `json:"session_id,omitempty"`
	Method        string `json:"method"`
	Path          string `json:"path"`
	Stream        bool   `json:"stream"`
	SelectionKey  string `json:"selection_key,omitempty"`
	Model         string `json:"model,omitempty"`
	Status        int    `json:"status"`
	ResponseClass string `json:"response_class"`
	LatencyMS     int64  `json:"latency_ms"`
	TokensIn      int    `json:"tokens_in,omitempty"`
	TokensOut     int    `json:"tokens_out,omitempty"`
	TokensTotal   int    `json:"tokens_total"`
	Error         string `json:"error,omitempty"`
	CreatedAt     int64  `json:"created_at"`
}

func (h *AdminHandler) ListUsageSummary(w http.ResponseWriter, r *http.Request) {
	q, err := usageQueryFromRequest(r, 100)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	if h.logs == nil {
		writeJSON(w, http.StatusOK, logs.UsageSummary{
			Range:   q.Range.Label,
			StartAt: q.Range.StartAt,
			EndAt:   q.Range.EndAt,
		})
		return
	}
	summary, err := h.logs.UsageSummary(q)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, summary)
}

func (h *AdminHandler) ListUsageAccounts(w http.ResponseWriter, r *http.Request) {
	q, err := usageQueryFromRequest(r, 500)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	views := map[string]usageAccountView{}
	if h.logs != nil {
		stats, err := h.logs.AccountUsage(q)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		for _, item := range stats {
			views[usageAccountKey(item.ChannelID, item.AccountID)] = usageAccountView{
				AccountID:     item.AccountID,
				ChannelID:     item.ChannelID,
				TotalRequests: item.TotalRequests,
				SuccessCount:  item.SuccessCount,
				FailureCount:  item.FailureCount,
				SuccessRate:   successRate(item.SuccessCount, item.FailureCount),
				TokensIn:      item.TokensIn,
				TokensOut:     item.TokensOut,
				TotalTokens:   item.TotalTokens,
				AvgLatencyMS:  item.AvgLatencyMS,
				LastRequestAt: item.LastRequestAt,
				TopModel:      item.TopModel,
			}
		}
	}

	if h.accounts != nil && h.accounts.Repo() != nil {
		records, err := usageAccountRecords(h.accounts.Repo(), q.ChannelID)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		runtimes := map[string]accounts.Snapshot{}
		for _, snapshot := range h.accounts.Snapshot() {
			runtimes[snapshot.AccountID] = snapshot
		}
		for _, rec := range records {
			key := usageAccountKey(rec.ChannelID, rec.ID)
			view := views[key]
			view.AccountID = rec.ID
			view.AccountName = rec.Name
			view.ChannelID = rec.ChannelID
			view.IsActive = rec.IsActive
			view.QuotaTotal = rec.QuotaTotal
			view.QuotaUsed = rec.QuotaUsed
			view.QuotaPeriod = rec.QuotaPeriod
			view.QuotaPeriodStart = rec.QuotaPeriodStart
			if runtime, ok := runtimes[rec.ID]; ok {
				runtime := runtime
				view.Runtime = &runtime
				view.ConsecutiveFailures = runtime.ConsecutiveFailures
				view.OnCooldown = runtime.OnCooldown
			}
			views[key] = view
		}
	}

	out := make([]usageAccountView, 0, len(views))
	for _, view := range views {
		if q.Search != "" && view.TotalRequests == 0 && !usageAccountMatches(view, q.Search) {
			continue
		}
		out = append(out, view)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].TotalRequests != out[j].TotalRequests {
			return out[i].TotalRequests > out[j].TotalRequests
		}
		if out[i].LastRequestAt != out[j].LastRequestAt {
			return out[i].LastRequestAt > out[j].LastRequestAt
		}
		if out[i].ChannelID != out[j].ChannelID {
			return out[i].ChannelID < out[j].ChannelID
		}
		return out[i].AccountName < out[j].AccountName
	})
	if len(out) > q.Limit && q.Limit > 0 {
		out = out[:q.Limit]
	}
	writeJSON(w, http.StatusOK, out)
}

func (h *AdminHandler) ListUsageEvents(w http.ResponseWriter, r *http.Request) {
	q, err := usageQueryFromRequest(r, 100)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	if h.logs == nil {
		writeJSON(w, http.StatusOK, []usageEventView{})
		return
	}
	entries, err := h.logs.UsageEvents(q)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	accountNames := map[string]string{}
	if h.accounts != nil && h.accounts.Repo() != nil {
		records, err := h.accounts.Repo().ListAll()
		if err == nil {
			for _, rec := range records {
				accountNames[rec.ID] = rec.Name
			}
		}
	}
	out := make([]usageEventView, 0, len(entries))
	for _, entry := range entries {
		out = append(out, usageEventView{
			ID:            entry.ID,
			ChannelID:     entry.ChannelID,
			AccountID:     entry.AccountID,
			AccountName:   accountNames[entry.AccountID],
			SessionID:     entry.SessionID,
			Method:        entry.Method,
			Path:          entry.Path,
			Stream:        entry.Stream,
			SelectionKey:  entry.SelectionKey,
			Model:         entry.Model,
			Status:        entry.Status,
			ResponseClass: entry.ResponseClass,
			LatencyMS:     entry.LatencyMS,
			TokensIn:      entry.TokensIn,
			TokensOut:     entry.TokensOut,
			TokensTotal:   entry.TokensIn + entry.TokensOut,
			Error:         entry.Error,
			CreatedAt:     entry.CreatedAt,
		})
	}
	writeJSON(w, http.StatusOK, out)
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

func usageQueryFromRequest(r *http.Request, defaultLimit int) (logs.UsageQuery, error) {
	q := r.URL.Query()
	rangeValue, err := parseUsageRange(q.Get("range"), q.Get("start"), q.Get("end"), time.Now())
	if err != nil {
		return logs.UsageQuery{}, err
	}
	return logs.UsageQuery{
		Range:     rangeValue,
		ChannelID: strings.TrimSpace(q.Get("channel")),
		AccountID: strings.TrimSpace(q.Get("account")),
		Search:    strings.TrimSpace(q.Get("search")),
		Limit:     parseUsageLimit(q.Get("limit"), defaultLimit),
	}, nil
}

func parseUsageRange(rangeName string, startRaw string, endRaw string, now time.Time) (logs.TimeRange, error) {
	now = now.Local()
	label := strings.TrimSpace(rangeName)
	if label == "" {
		label = "today"
	}
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	out := logs.TimeRange{Label: label, EndAt: now.Unix()}
	switch label {
	case "today":
		out.StartAt = today.Unix()
	case "7d":
		out.StartAt = today.AddDate(0, 0, -6).Unix()
	case "14d":
		out.StartAt = today.AddDate(0, 0, -13).Unix()
	case "30d":
		out.StartAt = today.AddDate(0, 0, -29).Unix()
	case "all":
		out.StartAt = 0
	default:
		return logs.TimeRange{}, errors.New("invalid range")
	}
	if startRaw != "" {
		start, err := strconv.ParseInt(startRaw, 10, 64)
		if err != nil || start < 0 {
			return logs.TimeRange{}, errors.New("invalid start")
		}
		out.StartAt = start
		out.Label = "custom"
	}
	if endRaw != "" {
		end, err := strconv.ParseInt(endRaw, 10, 64)
		if err != nil || end < 0 {
			return logs.TimeRange{}, errors.New("invalid end")
		}
		out.EndAt = end
		out.Label = "custom"
	}
	if out.StartAt > 0 && out.EndAt > 0 && out.StartAt > out.EndAt {
		return logs.TimeRange{}, errors.New("invalid range bounds")
	}
	return out, nil
}

func parseUsageLimit(raw string, fallback int) int {
	limit := fallback
	if raw != "" {
		if n, err := strconv.Atoi(raw); err == nil {
			limit = n
		}
	}
	if limit <= 0 {
		return fallback
	}
	if limit > 500 {
		return 500
	}
	return limit
}

func usageAccountRecords(repo *accounts.Repo, channelID string) ([]*accounts.Record, error) {
	if channelID != "" {
		return repo.ListByChannel(channelID)
	}
	return repo.ListAll()
}

func usageAccountKey(channelID string, accountID string) string {
	return channelID + "\x00" + accountID
}

func successRate(success int64, failure int64) float64 {
	total := success + failure
	if total <= 0 {
		return 0
	}
	return float64(success) / float64(total) * 100
}

func usageAccountMatches(view usageAccountView, search string) bool {
	search = strings.ToLower(strings.TrimSpace(search))
	if search == "" {
		return true
	}
	haystack := strings.ToLower(strings.Join([]string{
		view.AccountID,
		view.AccountName,
		view.ChannelID,
		view.TopModel,
		view.QuotaPeriod,
	}, " "))
	return strings.Contains(haystack, search)
}

func uniqueAccountIDs(ids []string) []string {
	seen := map[string]struct{}{}
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}

func hasBatchAccountPatch(p batchAccountPatch) bool {
	if p.ResetQuotaUsed != nil && *p.ResetQuotaUsed {
		return true
	}
	return p.Priority != nil ||
		p.RPMLimit != nil ||
		p.QuotaTotal != nil ||
		p.QuotaPeriod != nil ||
		p.IsActive != nil
}

func normalizeBatchAccountPatch(p *batchAccountPatch) {
	if p.QuotaPeriod != nil {
		period := strings.TrimSpace(*p.QuotaPeriod)
		p.QuotaPeriod = &period
	}
}

func validateBatchAccountPatch(p batchAccountPatch) error {
	if p.Priority != nil && *p.Priority < 0 {
		return errors.New("invalid priority")
	}
	if p.RPMLimit != nil && *p.RPMLimit < 0 {
		return errors.New("invalid rpm_limit")
	}
	if p.QuotaPeriod != nil && *p.QuotaPeriod != "" && !accounts.IsQuotaPeriod(*p.QuotaPeriod) {
		return errors.New("invalid quota_period")
	}
	if p.QuotaTotal != nil && *p.QuotaTotal > 0 && (p.QuotaPeriod == nil || *p.QuotaPeriod == "") {
		return errors.New("quota_period required")
	}
	return nil
}

func applyBatchAccountPatch(rec *accounts.Record, p batchAccountPatch, now time.Time) error {
	if p.Priority != nil {
		rec.Priority = *p.Priority
	}
	if p.RPMLimit != nil {
		rec.RPMLimit = *p.RPMLimit
	}
	if p.QuotaTotal != nil {
		period := ""
		if p.QuotaPeriod != nil {
			period = *p.QuotaPeriod
		}
		quotaTotal, quotaPeriod, quotaUsed, quotaStart, err := normalizeQuota(*p.QuotaTotal, period, now)
		if err != nil {
			return err
		}
		periodChanged := rec.QuotaPeriod != quotaPeriod
		wasUnconfigured := rec.QuotaTotal <= 0
		rec.QuotaTotal = quotaTotal
		rec.QuotaPeriod = quotaPeriod
		if quotaTotal <= 0 || periodChanged || wasUnconfigured {
			rec.QuotaUsed = quotaUsed
			rec.QuotaPeriodStart = quotaStart
		}
	} else if p.QuotaPeriod != nil && rec.QuotaTotal > 0 && *p.QuotaPeriod != rec.QuotaPeriod {
		quotaTotal, quotaPeriod, quotaUsed, quotaStart, err := normalizeQuota(rec.QuotaTotal, *p.QuotaPeriod, now)
		if err != nil {
			return err
		}
		rec.QuotaTotal = quotaTotal
		rec.QuotaPeriod = quotaPeriod
		rec.QuotaUsed = quotaUsed
		rec.QuotaPeriodStart = quotaStart
	}
	if p.ResetQuotaUsed != nil && *p.ResetQuotaUsed {
		rec.QuotaUsed = 0
		if rec.QuotaTotal > 0 && rec.QuotaPeriod != "" {
			rec.QuotaPeriodStart = accounts.QuotaBucketStart(now, rec.QuotaPeriod)
		} else {
			rec.QuotaPeriodStart = 0
		}
	}
	if p.IsActive != nil {
		rec.IsActive = *p.IsActive
	}
	return nil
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
