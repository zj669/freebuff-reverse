package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"any-reverse/internal/accounts"
	"any-reverse/internal/channels"
	"any-reverse/internal/logs"
	"any-reverse/internal/session"
)

type AdminHandler struct {
	registry *channels.Registry
	accounts *accounts.Pool
	sessions *session.Manager
	logs     *logs.Repo
}

func NewAdminHandler(
	reg *channels.Registry,
	pool *accounts.Pool,
	sm *session.Manager,
	lr *logs.Repo,
) *AdminHandler {
	return &AdminHandler{registry: reg, accounts: pool, sessions: sm, logs: lr}
}

type channelView struct {
	ID                string `json:"id"`
	InboundPath       string `json:"inbound_path"`
	HasAuthFlow       bool   `json:"has_auth_flow"`
	SessionTTLSecs    int64  `json:"session_ttl_secs"`
	MaxPerAccount     int    `json:"max_per_account"`
	MaxConcurrent     int    `json:"max_concurrent_per_session"`
	ActiveSessions    int    `json:"active_sessions"`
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
	ChannelID  string         `json:"channel_id"`
	Name       string         `json:"name"`
	Credential string         `json:"credential"`
	Priority   int            `json:"priority"`
	RPMLimit   int            `json:"rpm_limit"`
	IsActive   *bool          `json:"is_active"`
	Metadata   map[string]any `json:"metadata"`
}

func (h *AdminHandler) CreateAccount(w http.ResponseWriter, r *http.Request) {
	var req createAccountReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid json: "+err.Error())
		return
	}
	if req.ChannelID == "" || req.Name == "" || req.Credential == "" {
		writeJSONError(w, http.StatusBadRequest, "channel_id, name, credential required")
		return
	}
	active := true
	if req.IsActive != nil {
		active = *req.IsActive
	}
	rec := &accounts.Record{
		ChannelID:  req.ChannelID,
		Name:       req.Name,
		Credential: req.Credential,
		Priority:   req.Priority,
		RPMLimit:   req.RPMLimit,
		IsActive:   active,
		Metadata:   req.Metadata,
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
	var req createAccountReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid json: "+err.Error())
		return
	}
	if req.Name != "" {
		rec.Name = req.Name
	}
	if req.Credential != "" {
		rec.Credential = req.Credential
	}
	if req.Priority != 0 {
		rec.Priority = req.Priority
	}
	if req.RPMLimit != 0 {
		rec.RPMLimit = req.RPMLimit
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
	writeJSON(w, http.StatusOK, entries)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
