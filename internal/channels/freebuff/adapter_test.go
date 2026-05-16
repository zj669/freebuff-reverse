package freebuff

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"any-reverse/internal/channels"
)

type recordedRequest struct {
	Method  string
	URL     string
	Headers http.Header
	Body    []byte
}

type sequenceTransport struct {
	t        *testing.T
	requests []recordedRequest
	respond  func(*channels.OutboundRequest, int) (*channels.OutboundResponse, error)
}

func (tp *sequenceTransport) Do(_ context.Context, req *channels.OutboundRequest) (*channels.OutboundResponse, error) {
	tp.t.Helper()
	if req == nil {
		tp.t.Fatal("nil request")
	}
	idx := len(tp.requests)
	tp.requests = append(tp.requests, recordedRequest{
		Method:  req.Method,
		URL:     req.URL,
		Headers: req.Headers.Clone(),
		Body:    append([]byte(nil), req.Body...),
	})
	return tp.respond(req, idx)
}

func TestSelectionKeyCanonicalizesModel(t *testing.T) {
	a := New()
	in := &channels.InboundRequest{
		ChannelID: ID,
		Path:      "/v1/chat/completions",
		Body:      []byte(`{"model":"deepseekv4pro","stream":true}`),
	}
	if got, want := a.SelectionKey(in), "freebuff|deepseek/deepseek-v4-pro"; got != want {
		t.Fatalf("selection key = %q, want %q", got, want)
	}
}

func TestCreateSessionRejectsDifferentActiveModel(t *testing.T) {
	a := New(WithBaseURL("https://codebuff.test"))
	tp := &sequenceTransport{t: t}
	tp.respond = func(_ *channels.OutboundRequest, idx int) (*channels.OutboundResponse, error) {
		if idx != 0 {
			t.Fatalf("unexpected request index %d", idx)
		}
		return jsonResponse(200, map[string]any{
			"status":     "active",
			"instanceId": "inst-existing",
			"model":      "deepseek/deepseek-v4-pro",
		}), nil
	}

	_, err := a.CreateSession(context.Background(), account(), "freebuff|minimax/minimax-m2.7", tp)
	if err == nil || !strings.Contains(err.Error(), "does not match requested") {
		t.Fatalf("expected model mismatch error, got %v", err)
	}
	if len(tp.requests) != 1 {
		t.Fatalf("expected only session check request, got %d", len(tp.requests))
	}
}

func TestPrepareOutboundCreatesRunAndInjectsMetadata(t *testing.T) {
	a := New(WithBaseURL("https://codebuff.test"))
	tp := &sequenceTransport{t: t}
	tp.respond = func(req *channels.OutboundRequest, idx int) (*channels.OutboundResponse, error) {
		path := mustPath(t, req.URL)
		switch idx {
		case 0:
			if path != "/api/v1/freebuff/session" || req.Method != http.MethodGet {
				t.Fatalf("unexpected session check request: %s %s", req.Method, path)
			}
			return &channels.OutboundResponse{Status: http.StatusNoContent, Headers: http.Header{}}, nil
		case 1:
			if path != "/api/v1/freebuff/session" || req.Headers.Get("x-freebuff-model") != "minimax/minimax-m2.7" {
				t.Fatalf("unexpected join request: path=%s model=%s", path, req.Headers.Get("x-freebuff-model"))
			}
			return jsonResponse(200, map[string]any{
				"status":     "active",
				"instanceId": "inst-1",
				"model":      "minimax/minimax-m2.7",
			}), nil
		case 2:
			if path != "/api/v1/agent-runs" {
				t.Fatalf("unexpected run start path: %s", path)
			}
			var body map[string]any
			if err := json.Unmarshal(req.Body, &body); err != nil {
				t.Fatalf("decode start body: %v", err)
			}
			if body["action"] != "START" || body["agentId"] != agentID {
				t.Fatalf("unexpected start body: %+v", body)
			}
			return jsonResponse(200, map[string]any{"runId": "run-1"}), nil
		case 3:
			if path != "/api/v1/agent-runs" {
				t.Fatalf("unexpected run finish path: %s", path)
			}
			var body map[string]any
			if err := json.Unmarshal(req.Body, &body); err != nil {
				t.Fatalf("decode finish body: %v", err)
			}
			if body["action"] != "FINISH" || body["runId"] != "run-1" || body["status"] != "completed" {
				t.Fatalf("unexpected finish body: %+v", body)
			}
			return jsonResponse(200, map[string]any{"ok": true}), nil
		default:
			return nil, errors.New("unexpected request")
		}
	}

	state, err := a.CreateSession(context.Background(), account(), "freebuff|minimax/minimax-m2.7", tp)
	if err != nil {
		t.Fatalf("create session: %v", err)
	}
	lease := channels.NewLease("sess-1", "acc-1", ID, "freebuff|minimax/minimax-m2.7", state, func(channels.Verdict) {})
	out, err := a.PrepareOutbound(context.Background(), lease, &channels.InboundRequest{
		ChannelID: ID,
		Method:    http.MethodPost,
		Path:      "/v1/chat/completions",
		Headers:   http.Header{},
		Body:      []byte(`{"model":"minimax-m2.7","messages":[{"role":"user","content":"hi"}]}`),
	})
	if err != nil {
		t.Fatalf("prepare outbound: %v", err)
	}
	if got, want := mustPath(t, out.URL), "/api/v1/chat/completions"; got != want {
		t.Fatalf("out path = %s, want %s", got, want)
	}
	if out.Headers.Get("Authorization") != "Bearer secret-token" {
		t.Fatalf("authorization header not set")
	}
	var body map[string]any
	if err := json.Unmarshal(out.Body, &body); err != nil {
		t.Fatalf("decode outbound body: %v", err)
	}
	if body["model"] != "minimax/minimax-m2.7" || body["stream"] != false {
		t.Fatalf("unexpected model/stream: %+v", body)
	}
	meta := body["codebuff_metadata"].(map[string]any)
	if meta["freebuff_instance_id"] != "inst-1" || meta["run_id"] != "run-1" || meta["cost_mode"] != "free" {
		t.Fatalf("unexpected metadata: %+v", meta)
	}
	provider := body["provider"].(map[string]any)
	if provider["data_collection"] != "deny" {
		t.Fatalf("unexpected provider: %+v", provider)
	}

	if err := a.Finalize(context.Background(), lease, channels.FinalizeOutcome{Status: 200, Class: channels.ClassOk}); err != nil {
		t.Fatalf("finalize: %v", err)
	}
	if len(tp.requests) != 4 {
		t.Fatalf("expected 4 upstream requests, got %d", len(tp.requests))
	}
}

func TestPrepareStreamOutboundCreatesRunAndPreservesStream(t *testing.T) {
	a := New(WithBaseURL("https://codebuff.test"))
	tp := &sequenceTransport{t: t}
	tp.respond = func(req *channels.OutboundRequest, idx int) (*channels.OutboundResponse, error) {
		path := mustPath(t, req.URL)
		switch idx {
		case 0:
			return &channels.OutboundResponse{Status: http.StatusNoContent, Headers: http.Header{}}, nil
		case 1:
			return jsonResponse(200, map[string]any{
				"status":     "active",
				"instanceId": "inst-1",
				"model":      "minimax/minimax-m2.7",
			}), nil
		case 2:
			if path != "/api/v1/agent-runs" {
				t.Fatalf("unexpected run start path: %s", path)
			}
			return jsonResponse(200, map[string]any{"runId": "run-stream"}), nil
		case 3:
			if path != "/api/v1/agent-runs" {
				t.Fatalf("unexpected run finish path: %s", path)
			}
			var body map[string]any
			if err := json.Unmarshal(req.Body, &body); err != nil {
				t.Fatalf("decode finish body: %v", err)
			}
			if body["action"] != "FINISH" || body["runId"] != "run-stream" || body["status"] != "completed" {
				t.Fatalf("unexpected finish body: %+v", body)
			}
			return jsonResponse(200, map[string]any{"ok": true}), nil
		default:
			return nil, errors.New("unexpected request")
		}
	}

	state, err := a.CreateSession(context.Background(), account(), "freebuff|minimax/minimax-m2.7", tp)
	if err != nil {
		t.Fatalf("create session: %v", err)
	}
	lease := channels.NewLease("sess-1", "acc-1", ID, "freebuff|minimax/minimax-m2.7", state, func(channels.Verdict) {})
	out, err := a.PrepareStreamOutbound(context.Background(), lease, &channels.InboundRequest{
		ChannelID: ID,
		Method:    http.MethodPost,
		Path:      "/v1/chat/completions",
		Headers:   http.Header{},
		Body:      []byte(`{"model":"minimax-m2.7","stream":true,"messages":[{"role":"user","content":"hi"}]}`),
	})
	if err != nil {
		t.Fatalf("prepare stream outbound: %v", err)
	}
	if got, want := mustPath(t, out.URL), "/api/v1/chat/completions"; got != want {
		t.Fatalf("out path = %s, want %s", got, want)
	}
	if out.Headers.Get("Accept") != "text/event-stream" || out.Headers.Get("Accept-Encoding") != "identity" {
		t.Fatalf("stream headers not set: %+v", out.Headers)
	}
	var body map[string]any
	if err := json.Unmarshal(out.Body, &body); err != nil {
		t.Fatalf("decode outbound body: %v", err)
	}
	if body["model"] != "minimax/minimax-m2.7" || body["stream"] != true {
		t.Fatalf("unexpected model/stream: %+v", body)
	}
	meta := body["codebuff_metadata"].(map[string]any)
	if meta["freebuff_instance_id"] != "inst-1" || meta["run_id"] != "run-stream" || meta["cost_mode"] != "free" {
		t.Fatalf("unexpected metadata: %+v", meta)
	}
	if err := a.Finalize(context.Background(), lease, channels.FinalizeOutcome{Status: 200, Class: channels.ClassOk}); err != nil {
		t.Fatalf("finalize: %v", err)
	}
	if len(tp.requests) != 4 {
		t.Fatalf("expected 4 upstream requests, got %d", len(tp.requests))
	}
}

func TestClassifyResponse(t *testing.T) {
	a := New()
	cases := []struct {
		name   string
		status int
		body   string
		want   channels.ResponseClass
	}{
		{name: "ok", status: 200, want: channels.ClassOk},
		{name: "auth", status: 401, want: channels.ClassAuthExpired},
		{name: "rate", status: 429, want: channels.ClassRateLimited},
		{name: "outside hours", status: 400, body: `{"code":"DEPLOYMENT_OUTSIDE_HOURS"}`, want: channels.ClassRetryable},
		{name: "server", status: 502, want: channels.ClassRetryable},
		{name: "bad request", status: 400, want: channels.ClassFatal},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := a.ClassifyResponse(tc.status, http.Header{}, []byte(tc.body)); got != tc.want {
				t.Fatalf("class = %s, want %s", got.String(), tc.want.String())
			}
		})
	}
}

func TestTokenUsage(t *testing.T) {
	a := New()
	in, out, ok := a.TokenUsage(nil, &channels.OutboundResponse{
		Body: []byte(`{"usage":{"prompt_tokens":7,"completion_tokens":11}}`),
	})
	if !ok || in != 7 || out != 11 {
		t.Fatalf("usage = (%d,%d,%v), want (7,11,true)", in, out, ok)
	}
}

func account() channels.Account {
	return channels.Account{
		ID:         "acc-1",
		ChannelID:  ID,
		Name:       "freebuff",
		Credential: "secret-token",
	}
}

func jsonResponse(status int, v any) *channels.OutboundResponse {
	body, _ := json.Marshal(v)
	return &channels.OutboundResponse{
		Status:      status,
		Headers:     http.Header{},
		Body:        body,
		BodyPreview: body,
	}
}

func mustPath(t *testing.T, raw string) string {
	t.Helper()
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatalf("parse url %q: %v", raw, err)
	}
	return u.Path
}
