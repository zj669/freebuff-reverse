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
	Status     string `json:"status"`
	InstanceID string `json:"instanceId"`
	Model      string `json:"model"`
	ExpiresAt  string `json:"expiresAt"`
}

func (a *Adapter) fetchActiveSession(ctx context.Context, tp channels.Transport, baseURL, credential, instanceID string) (upstreamSession, error) {
	headers := codebuffHeaders(credential)
	if instanceID != "" {
		headers.Set("x-freebuff-instance-id", instanceID)
	}
	resp, err := tp.Do(ctx, &channels.OutboundRequest{
		Method:  http.MethodGet,
		URL:     joinURL(baseURL, "/api/v1/freebuff/session"),
		Headers: headers,
		Timeout: 30 * time.Second,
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
	if decoded.Status != "active" || decoded.InstanceID == "" {
		return upstreamSession{}, nil
	}
	decoded.Model = CanonicalModel(decoded.Model)
	return decoded, nil
}

func (a *Adapter) joinSession(ctx context.Context, tp channels.Transport, baseURL, credential, model string) (upstreamSession, error) {
	headers := codebuffHeaders(credential)
	headers.Set("x-freebuff-model", model)
	resp, err := tp.Do(ctx, &channels.OutboundRequest{
		Method:  http.MethodPost,
		URL:     joinURL(baseURL, "/api/v1/freebuff/session"),
		Headers: headers,
		Timeout: 30 * time.Second,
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
	decoded.Model = CanonicalModel(decoded.Model)
	return decoded, nil
}

func (a *Adapter) createRun(ctx context.Context, tp channels.Transport, baseURL, credential string) (string, error) {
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
		Method:  http.MethodPost,
		URL:     joinURL(baseURL, path),
		Headers: codebuffHeaders(credential),
		Body:    payload,
		Timeout: 30 * time.Second,
	})
	if err != nil {
		return nil, fmt.Errorf("freebuff: post %s: %w", path, err)
	}
	return resp, nil
}

func codebuffHeaders(credential string) http.Header {
	h := http.Header{}
	h.Set("Authorization", "Bearer "+credential)
	h.Set("User-Agent", userAgent)
	h.Set("Content-Type", "application/json")
	return h
}
