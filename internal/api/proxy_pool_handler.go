package api

import (
	"errors"
	"net/http"
	"strings"

	"freebuff-reverse/internal/proxypool"
)

type proxyEntryView struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	URLRedacted string `json:"url_redacted"`
	Scheme      string `json:"scheme"`
	Host        string `json:"host"`
	Port        int    `json:"port"`
	Username    string `json:"username,omitempty"`
	IsActive    bool   `json:"is_active"`
	Notes       string `json:"notes,omitempty"`
	CreatedAt   int64  `json:"created_at"`
	UpdatedAt   int64  `json:"updated_at"`
}

type proxyBindingView struct {
	ProxyID     string `json:"proxy_id"`
	Name        string `json:"name,omitempty"`
	URLRedacted string `json:"url_redacted,omitempty"`
	IsActive    bool   `json:"is_active"`
	Status      string `json:"status"`
}

type createProxyReq struct {
	Name     string `json:"name"`
	ProxyURL string `json:"proxy_url"`
	IsActive *bool  `json:"is_active"`
	Notes    string `json:"notes"`
}

type updateProxyReq struct {
	Name     *string `json:"name"`
	ProxyURL *string `json:"proxy_url"`
	IsActive *bool   `json:"is_active"`
	Notes    *string `json:"notes"`
}

type importProxiesReq struct {
	Text string `json:"text"`
}

type importProxiesResp struct {
	Created  int                       `json:"created"`
	Proxies  []proxyEntryView          `json:"proxies"`
	Failures []proxypool.ImportFailure `json:"failures"`
}

func (h *AdminHandler) ListFreeBuffProxies(w http.ResponseWriter, _ *http.Request) {
	if h.proxies == nil {
		writeJSON(w, http.StatusOK, []proxyEntryView{})
		return
	}
	records, err := h.proxies.List()
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, proxyEntryViews(records))
}

func (h *AdminHandler) CreateFreeBuffProxy(w http.ResponseWriter, r *http.Request) {
	if h.proxies == nil {
		writeJSONError(w, http.StatusInternalServerError, "proxy pool unavailable")
		return
	}
	var req createProxyReq
	if err := decodeAdminJSON(r, &req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid json: "+err.Error())
		return
	}
	active := true
	if req.IsActive != nil {
		active = *req.IsActive
	}
	rec := &proxypool.Record{
		Name:     strings.TrimSpace(req.Name),
		ProxyURL: strings.TrimSpace(req.ProxyURL),
		IsActive: active,
		Notes:    strings.TrimSpace(req.Notes),
	}
	if err := h.proxies.Create(rec); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, proxyEntryViewFromRecord(rec))
}

func (h *AdminHandler) ImportFreeBuffProxies(w http.ResponseWriter, r *http.Request) {
	if h.proxies == nil {
		writeJSONError(w, http.StatusInternalServerError, "proxy pool unavailable")
		return
	}
	var req importProxiesReq
	if err := decodeAdminJSON(r, &req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid json: "+err.Error())
		return
	}
	records, failures := proxypool.ImportProxyRecords(h.proxies, req.Text)
	writeJSON(w, http.StatusOK, importProxiesResp{
		Created:  len(records),
		Proxies:  proxyEntryViews(records),
		Failures: failures,
	})
}

func (h *AdminHandler) UpdateFreeBuffProxy(w http.ResponseWriter, r *http.Request) {
	if h.proxies == nil {
		writeJSONError(w, http.StatusInternalServerError, "proxy pool unavailable")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeJSONError(w, http.StatusBadRequest, "missing id")
		return
	}
	rec, err := h.proxies.Get(id)
	if err != nil {
		h.writeProxyPoolError(w, err)
		return
	}
	var req updateProxyReq
	if err := decodeAdminJSON(r, &req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid json: "+err.Error())
		return
	}
	if req.Name != nil {
		rec.Name = strings.TrimSpace(*req.Name)
	}
	if req.ProxyURL != nil {
		rec.ProxyURL = strings.TrimSpace(*req.ProxyURL)
	}
	if req.IsActive != nil {
		rec.IsActive = *req.IsActive
	}
	if req.Notes != nil {
		rec.Notes = strings.TrimSpace(*req.Notes)
	}
	if err := h.proxies.Update(rec); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, proxyEntryViewFromRecord(rec))
}

func (h *AdminHandler) DeleteFreeBuffProxy(w http.ResponseWriter, r *http.Request) {
	if h.proxies == nil {
		writeJSONError(w, http.StatusInternalServerError, "proxy pool unavailable")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeJSONError(w, http.StatusBadRequest, "missing id")
		return
	}
	if err := h.proxies.Delete(id); err != nil {
		h.writeProxyPoolError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *AdminHandler) writeProxyPoolError(w http.ResponseWriter, err error) {
	if errors.Is(err, proxypool.ErrNotFound) {
		writeJSONError(w, http.StatusNotFound, "proxy not found")
		return
	}
	writeJSONError(w, http.StatusInternalServerError, err.Error())
}

func proxyEntryViews(records []*proxypool.Record) []proxyEntryView {
	out := make([]proxyEntryView, 0, len(records))
	for _, rec := range records {
		out = append(out, proxyEntryViewFromRecord(rec))
	}
	return out
}

func proxyEntryViewFromRecord(rec *proxypool.Record) proxyEntryView {
	if rec == nil {
		return proxyEntryView{}
	}
	return proxyEntryView{
		ID:          rec.ID,
		Name:        rec.Name,
		URLRedacted: rec.RedactedURL(),
		Scheme:      rec.Scheme,
		Host:        rec.Host,
		Port:        rec.Port,
		Username:    rec.Username,
		IsActive:    rec.IsActive,
		Notes:       rec.Notes,
		CreatedAt:   rec.CreatedAt,
		UpdatedAt:   rec.UpdatedAt,
	}
}
