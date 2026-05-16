package freebuff

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"any-reverse/internal/channels"
)

type upstreamSession struct {
	Status            string                       `json:"status"`
	AccessTier        string                       `json:"accessTier"`
	Message           string                       `json:"message"`
	InstanceID        string                       `json:"instanceId"`
	Model             string                       `json:"model"`
	AdmittedAt        string                       `json:"admittedAt"`
	ExpiresAt         string                       `json:"expiresAt"`
	RemainingMs       int64                        `json:"remainingMs"`
	RateLimit         *upstreamRateLimit           `json:"rateLimit"`
	RateLimitsByModel map[string]upstreamRateLimit `json:"rateLimitsByModel"`
	QueueDepthByModel map[string]int               `json:"queueDepthByModel"`
	RawJSON           string                       `json:"-"`
}

type upstreamRateLimit struct {
	Model         string  `json:"model"`
	Limit         int     `json:"limit"`
	Period        string  `json:"period"`
	ResetTimeZone string  `json:"resetTimeZone"`
	ResetAt       string  `json:"resetAt"`
	WindowHours   int     `json:"windowHours"`
	RecentCount   float64 `json:"recentCount"`
}

func (a *Adapter) fetchActiveSession(ctx context.Context, tp channels.Transport, baseURL, credential, instanceID string) (upstreamSession, error) {
	headers := sessionHeaders(credential)
	if instanceID != "" {
		headers.Set("x-freebuff-instance-id", instanceID)
	}
	resp, err := a.doSessionRequest(ctx, tp, &channels.OutboundRequest{
		Method:           http.MethodGet,
		URL:              joinURL(baseURL, "/api/v1/freebuff/session"),
		Headers:          headers,
		Timeout:          30 * time.Second,
		TransportProfile: freebuffSessionTransportProfile(),
	})
	if err != nil {
		return upstreamSession{}, fmt.Errorf("freebuff: check session: %w", err)
	}
	if resp.Status == http.StatusNotFound || resp.Status == http.StatusNoContent {
		return upstreamSession{}, nil
	}
	if resp.Status == http.StatusUnauthorized || resp.Status == http.StatusForbidden {
		return upstreamSession{}, fmt.Errorf("freebuff: check session auth rejected: status %d", resp.Status)
	}
	if resp.Status < 200 || resp.Status >= 300 {
		return upstreamSession{}, fmt.Errorf("freebuff: check session failed: status %d", resp.Status)
	}
	var decoded upstreamSession
	if err := json.Unmarshal(resp.Body, &decoded); err != nil {
		return upstreamSession{}, fmt.Errorf("freebuff: decode session: %w", err)
	}
	decoded.RawJSON = string(resp.Body)
	decoded.normalize()
	return decoded, nil
}

func (a *Adapter) joinSession(ctx context.Context, tp channels.Transport, baseURL, credential, model string) (upstreamSession, error) {
	headers := sessionHeaders(credential)
	headers.Set("x-freebuff-model", model)
	resp, err := a.doSessionRequest(ctx, tp, &channels.OutboundRequest{
		Method:           http.MethodPost,
		URL:              joinURL(baseURL, "/api/v1/freebuff/session"),
		Headers:          headers,
		Timeout:          30 * time.Second,
		TransportProfile: freebuffSessionTransportProfile(),
	})
	if err != nil {
		return upstreamSession{}, fmt.Errorf("freebuff: join session: %w", err)
	}
	if resp.Status < 200 || resp.Status >= 300 {
		return upstreamSession{}, fmt.Errorf("freebuff: join session failed: status %d: %s", resp.Status, string(resp.BodyPreview))
	}
	var decoded upstreamSession
	if err := json.Unmarshal(resp.Body, &decoded); err != nil {
		return upstreamSession{}, fmt.Errorf("freebuff: decode joined session: %w", err)
	}
	decoded.RawJSON = string(resp.Body)
	decoded.normalize()
	return decoded, nil
}

func (a *Adapter) releaseSession(ctx context.Context, tp channels.Transport, baseURL, credential string) (upstreamSession, error) {
	headers := sessionHeaders(credential)
	resp, err := a.doSessionRequest(ctx, tp, &channels.OutboundRequest{
		Method:           http.MethodDelete,
		URL:              joinURL(baseURL, "/api/v1/freebuff/session"),
		Headers:          headers,
		Timeout:          30 * time.Second,
		TransportProfile: freebuffSessionTransportProfile(),
	})
	if err != nil {
		return upstreamSession{}, fmt.Errorf("freebuff: release session: %w", err)
	}
	if resp.Status == http.StatusNotFound || resp.Status == http.StatusNoContent {
		return upstreamSession{Status: "ended"}, nil
	}
	if resp.Status < 200 || resp.Status >= 300 {
		return upstreamSession{}, fmt.Errorf("freebuff: release session failed: status %d: %s", resp.Status, string(resp.BodyPreview))
	}
	if len(resp.Body) == 0 {
		return upstreamSession{Status: "ended"}, nil
	}
	var decoded upstreamSession
	if err := json.Unmarshal(resp.Body, &decoded); err != nil {
		return upstreamSession{}, fmt.Errorf("freebuff: decode released session: %w", err)
	}
	decoded.RawJSON = string(resp.Body)
	if decoded.Status == "" {
		decoded.Status = "ended"
	}
	decoded.normalize()
	return decoded, nil
}

func (a *Adapter) doSessionRequest(ctx context.Context, tp channels.Transport, req *channels.OutboundRequest) (*channels.OutboundResponse, error) {
	return tp.Do(ctx, req)
}

func (a *Adapter) createRun(ctx context.Context, tp channels.Transport, baseURL, credential, model string) (string, error) {
	agentID, err := AgentIDForModel(model)
	if err != nil {
		return "", err
	}
	body := map[string]any{
		"action":         "START",
		"agentId":        agentID,
		"ancestorRunIds": []any{},
	}
	resp, err := a.postJSON(ctx, tp, baseURL, credential, "/api/v1/agent-runs", body)
	if err != nil {
		return "", err
	}
	if resp.Status < 200 || resp.Status >= 300 {
		return "", fmt.Errorf("freebuff: create run failed: status %d: %s", resp.Status, string(resp.BodyPreview))
	}
	var decoded struct {
		RunID string `json:"runId"`
	}
	if err := json.Unmarshal(resp.Body, &decoded); err != nil {
		return "", fmt.Errorf("freebuff: decode run: %w", err)
	}
	if decoded.RunID == "" {
		return "", fmt.Errorf("freebuff: run response missing runId")
	}
	return decoded.RunID, nil
}

func (a *Adapter) recordRunStep(ctx context.Context, tp channels.Transport, baseURL, credential, runID, messageID, status string, stepNumber int, start time.Time) error {
	if runID == "" {
		return nil
	}
	body := map[string]any{
		"stepNumber":  stepNumber,
		"credits":     0,
		"childRunIds": []any{},
		"messageId":   nil,
		"status":      status,
		"startTime":   start.UTC().Format(time.RFC3339Nano),
	}
	if messageID != "" {
		body["messageId"] = messageID
	}
	resp, err := a.postJSON(ctx, tp, baseURL, credential, "/api/v1/agent-runs/"+runID+"/steps", body)
	if err != nil {
		return err
	}
	if resp.Status < 200 || resp.Status >= 300 {
		return fmt.Errorf("freebuff: record run step failed: status %d: %s", resp.Status, string(resp.BodyPreview))
	}
	return nil
}

func (s *upstreamSession) normalize() {
	if s.Model != "" {
		s.Model = CanonicalModel(s.Model)
	}
	if s.RateLimit != nil {
		if s.RateLimit.Model != "" {
			s.RateLimit.Model = CanonicalModel(s.RateLimit.Model)
		}
	}
	if len(s.RateLimitsByModel) > 0 {
		normalized := make(map[string]upstreamRateLimit, len(s.RateLimitsByModel))
		for key, limit := range s.RateLimitsByModel {
			model := ""
			if limit.Model != "" {
				model = CanonicalModel(limit.Model)
			}
			if model == "" {
				model = CanonicalModel(key)
			}
			limit.Model = model
			normalized[model] = limit
		}
		s.RateLimitsByModel = normalized
	}
}

func (s *upstreamSession) mergeQuotaFallback(fallback upstreamSession) {
	if s.RateLimit == nil && fallback.RateLimit != nil {
		limit := *fallback.RateLimit
		s.RateLimit = &limit
	}
	if len(s.RateLimitsByModel) == 0 && len(fallback.RateLimitsByModel) > 0 {
		s.RateLimitsByModel = make(map[string]upstreamRateLimit, len(fallback.RateLimitsByModel))
		for model, limit := range fallback.RateLimitsByModel {
			s.RateLimitsByModel[model] = limit
		}
	}
	if s.AccessTier == "" {
		s.AccessTier = fallback.AccessTier
	}
}

func (s upstreamSession) rateLimitFor(model string) (upstreamRateLimit, bool) {
	model = CanonicalModel(model)
	if s.RateLimit != nil && CanonicalModel(s.RateLimit.Model) == model {
		return *s.RateLimit, true
	}
	if len(s.RateLimitsByModel) > 0 {
		limit, ok := s.RateLimitsByModel[model]
		return limit, ok
	}
	return upstreamRateLimit{}, false
}

func premiumQuotaExhausted(model string, session upstreamSession, now time.Time) bool {
	profile, ok := ModelProfileFor(model)
	if !ok || profile.QuotaGroup != QuotaGroupPremiumShared {
		return false
	}
	limit, ok := session.rateLimitFor(model)
	if !ok || limit.Limit <= 0 || limit.RecentCount < float64(limit.Limit) {
		return false
	}
	if resetAt := parseExpiresAtUnix(limit.ResetAt); resetAt > 0 && !now.Before(time.Unix(resetAt, 0)) {
		return false
	}
	return true
}

func (a *Adapter) finishRun(ctx context.Context, tp channels.Transport, baseURL, credential, runID, status string, steps int) error {
	body := map[string]any{
		"action":        "FINISH",
		"runId":         runID,
		"status":        status,
		"totalSteps":    steps,
		"directCredits": 0,
		"totalCredits":  0,
	}
	resp, err := a.postJSON(ctx, tp, baseURL, credential, "/api/v1/agent-runs", body)
	if err != nil {
		return err
	}
	if resp.Status < 200 || resp.Status >= 300 {
		return fmt.Errorf("freebuff: finish run failed: status %d: %s", resp.Status, string(resp.BodyPreview))
	}
	return nil
}

func (a *Adapter) postJSON(ctx context.Context, tp channels.Transport, baseURL, credential, path string, body any) (*channels.OutboundResponse, error) {
	payload, err := json.Marshal(body)
	if err != nil {
		return nil, fmt.Errorf("freebuff: marshal json: %w", err)
	}
	resp, err := tp.Do(ctx, &channels.OutboundRequest{
		Method:           http.MethodPost,
		URL:              joinURL(baseURL, path),
		Headers:          codebuffAPIHeaders(credential),
		Body:             payload,
		Timeout:          30 * time.Second,
		TransportProfile: freebuffAPITransportProfile(),
	})
	if err != nil {
		return nil, fmt.Errorf("freebuff: post %s: %w", path, err)
	}
	return resp, nil
}

func codebuffHeaders(credential string) http.Header {
	h := http.Header{}
	h.Set("Authorization", "Bearer "+credential)
	h.Set("User-Agent", "ai-sdk/openai-compatible/0.0.0-test/codebuff ai-sdk/provider-utils/3.0.20 runtime/browser")
	h.Set("Content-Type", "application/json")
	h.Set("Accept", "*/*")
	h.Set("Accept-Encoding", "identity")
	return h
}

func sessionHeaders(credential string) http.Header {
	h := http.Header{}
	h.Set("Authorization", "Bearer "+credential)
	h.Set("User-Agent", "Bun/1.3.11")
	h.Set("Accept", "*/*")
	h.Set("Accept-Encoding", "identity")
	return h
}

func codebuffAPIHeaders(credential string) http.Header {
	h := http.Header{}
	h.Set("Authorization", "Bearer "+credential)
	h.Set("User-Agent", "Bun/1.3.11")
	h.Set("Accept", "*/*")
	h.Set("Accept-Encoding", "identity")
	return h
}

func freebuffChatTransportProfile() channels.TransportProfile {
	return channels.TransportProfile{
		TLSClientProfile:        "chrome_146",
		RandomTLSExtensionOrder: true,
		DisableHTTP3:            true,
		HeaderOrder: []string{
			"authorization",
			"user-agent",
			"content-type",
			"accept",
			"accept-encoding",
		},
		PseudoHeaderOrder: []string{":method", ":authority", ":scheme", ":path"},
	}
}

func freebuffAPITransportProfile() channels.TransportProfile {
	return channels.TransportProfile{
		TLSClientProfile:        "chrome_146",
		RandomTLSExtensionOrder: true,
		DisableHTTP3:            true,
		HeaderOrder: []string{
			"authorization",
			"user-agent",
			"accept",
			"accept-encoding",
		},
		PseudoHeaderOrder: []string{":method", ":authority", ":scheme", ":path"},
	}
}

func freebuffSessionTransportProfile() channels.TransportProfile {
	return channels.TransportProfile{
		TLSClientProfile:        "chrome_146",
		RandomTLSExtensionOrder: true,
		DisableHTTP3:            true,
		HeaderOrder: []string{
			"authorization",
			"user-agent",
			"accept",
			"accept-encoding",
			"x-freebuff-instance-id",
			"x-freebuff-model",
		},
		PseudoHeaderOrder: []string{":method", ":authority", ":scheme", ":path"},
	}
}
