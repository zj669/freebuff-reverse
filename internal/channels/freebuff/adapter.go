package freebuff

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"any-reverse/internal/channels"
)

const (
	ID = "freebuff"

	defaultBaseURL     = "https://www.codebuff.com"
	defaultAuthBaseURL = "https://freebuff.com"
	userAgent          = "any-reverse/freebuff"

	agentID = "base2-free"

	stateInstanceID        = "freebuff_instance_id"
	stateModel             = "freebuff_model"
	stateAccessTier        = "freebuff_access_tier"
	stateAdmittedAtUnix    = "freebuff_admitted_at_unix"
	stateExpiresAtUnix     = "freebuff_expires_at_unix"
	stateRemainingMs       = "freebuff_remaining_ms"
	stateRateLimit         = "freebuff_rate_limit"
	stateRateLimitsByModel = "freebuff_rate_limits_by_model"
	stateRawSessionJSON    = "freebuff_raw_session_json"
	stateStatus            = "freebuff_status"
	stateMessage           = "freebuff_message"
	stateBaseURL           = "freebuff_base_url"

	keyPrefix      = ID + "|"
	keyInvalidJSON = ID + "|__invalid_json__"
	keyUnsupported = ID + "|__unsupported__"
)

var (
	ErrUnsupportedPath = errors.New("freebuff: unsupported path")
	ErrStreaming       = errors.New("freebuff: streaming is not supported by the buffered transport")
	ErrInvalidJSON     = errors.New("freebuff: invalid json body")
)

type Option func(*Adapter)

type Adapter struct {
	baseURL     string
	authBaseURL string
	sessionTTL  time.Duration

	mu            sync.Mutex
	runtimes      map[string]runtime
	loginSessions map[string]accountLoginSession
}

type runtime struct {
	credential string
	baseURL    string
	transport  channels.Transport
	runID      string
}

func New(opts ...Option) *Adapter {
	a := &Adapter{
		baseURL:       defaultBaseURL,
		authBaseURL:   defaultAuthBaseURL,
		sessionTTL:    time.Hour,
		runtimes:      make(map[string]runtime),
		loginSessions: make(map[string]accountLoginSession),
	}
	for _, opt := range opts {
		opt(a)
	}
	return a
}

func WithBaseURL(raw string) Option {
	return func(a *Adapter) {
		if normalized := normalizeBaseURL(raw); normalized != "" {
			a.baseURL = normalized
		}
	}
}

func WithAuthBaseURL(raw string) Option {
	return func(a *Adapter) {
		if normalized := normalizeBaseURL(raw); normalized != "" {
			a.authBaseURL = normalized
		}
	}
}

func WithSessionTTL(ttl time.Duration) Option {
	return func(a *Adapter) {
		if ttl > 0 {
			a.sessionTTL = ttl
		}
	}
}

func (a *Adapter) ID() string { return ID }

func (a *Adapter) InboundPathPrefix() string { return "/channels/" + ID }

func (a *Adapter) SessionPolicy() channels.SessionPolicy { return a }

func (a *Adapter) AuthFlow() channels.AuthFlow { return nil }

func (a *Adapter) SelectionKey(in *channels.InboundRequest) string {
	if in == nil {
		return keyUnsupported
	}
	switch in.Path {
	case "/v1/chat/completions":
		_, model, _, err := decodeChatBody(in.Body)
		if err != nil {
			return keyInvalidJSON
		}
		return keyPrefix + model
	case "/v1/messages":
		_, model, stream, err := decodeAnthropicBody(in.Body)
		if err != nil {
			return keyInvalidJSON
		}
		if !stream {
			return keyUnsupported
		}
		return keyPrefix + model
	default:
		return keyUnsupported
	}
}

func (a *Adapter) SessionTTL() time.Duration { return a.sessionTTL }

func (a *Adapter) MaxSessionsPerAccount() int { return 1 }

func (a *Adapter) MaxConcurrentPerSession() int { return 2 }

func (a *Adapter) SessionExpiresAt(state channels.State) (time.Time, bool) {
	if state == nil {
		return time.Time{}, false
	}
	switch v := state[stateExpiresAtUnix].(type) {
	case int64:
		if v > 0 {
			return time.Unix(v, 0), true
		}
	case int:
		if v > 0 {
			return time.Unix(int64(v), 0), true
		}
	case float64:
		if v > 0 {
			return time.Unix(int64(v), 0), true
		}
	case json.Number:
		if n, err := v.Int64(); err == nil && n > 0 {
			return time.Unix(n, 0), true
		}
	}
	return time.Time{}, false
}

func (a *Adapter) CreateSession(ctx context.Context, acc channels.Account, key string, tp channels.Transport) (channels.State, error) {
	model, err := modelFromKey(key)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(acc.Credential) == "" {
		return nil, fmt.Errorf("freebuff: account %q has empty credential", acc.ID)
	}
	baseURL := a.baseURLFor(acc)

	session, err := a.fetchActiveSession(ctx, tp, baseURL, acc.Credential, "")
	if err != nil {
		return nil, err
	}
	if session.Status == "active" && session.InstanceID != "" {
		if session.Model == model {
			state := sessionState(baseURL, session)
			a.setRuntime(acc.ID, key, runtime{credential: acc.Credential, baseURL: baseURL, transport: tp})
			return state, nil
		}
		if !canReclaimActiveSession(session.Model, model) {
			if group, ok := quotaGroupForModel(session.Model); ok && group == QuotaGroupPremiumShared {
				return nil, channels.AccountUnavailablef("freebuff: active premium session model %q preserved; requested %q", session.Model, model)
			}
			return nil, channels.AccountUnavailablef("freebuff: active session model %q is not reclaimable for requested %q", session.Model, model)
		}
		if _, err := a.releaseSession(ctx, tp, baseURL, acc.Credential); err != nil {
			return nil, channels.AccountUnavailablef("freebuff: release unlimited session model %q for requested %q: %v", session.Model, model, err)
		}
		afterRelease, err := a.fetchActiveSession(ctx, tp, baseURL, acc.Credential, "")
		if err != nil {
			return nil, channels.AccountUnavailablef("freebuff: verify released session model %q for requested %q: %v", session.Model, model, err)
		}
		if afterRelease.Status == "active" && afterRelease.InstanceID != "" {
			return nil, channels.AccountUnavailablef("freebuff: active session model %q remains after release for requested %q", afterRelease.Model, model)
		}
		session.mergeQuotaFallback(afterRelease)
	}
	if premiumQuotaExhausted(model, session, time.Now()) {
		return nil, channels.AccountUnavailablef("freebuff: premium session quota exhausted for model %q", model)
	}

	created, err := a.joinSession(ctx, tp, baseURL, acc.Credential, model)
	if err != nil {
		return nil, err
	}
	if created.InstanceID == "" {
		if created.Status != "" {
			return nil, channels.AccountUnavailablef("freebuff: session status %q for requested model %q", created.Status, model)
		}
		return nil, fmt.Errorf("freebuff: session response missing instance id")
	}
	if created.Model != "" && created.Model != model {
		return nil, channels.AccountUnavailablef("freebuff: assigned model %q does not match requested %q", created.Model, model)
	}
	if created.Model == "" {
		created.Model = model
	}
	created.mergeQuotaFallback(session)

	state := sessionState(baseURL, created)
	a.setRuntime(acc.ID, key, runtime{credential: acc.Credential, baseURL: baseURL, transport: tp})
	return state, nil
}

func (a *Adapter) CanReclaimSessionForRequest(state channels.State, in *channels.InboundRequest) bool {
	if state == nil || in == nil {
		return false
	}
	activeModel := state.String(stateModel)
	if activeModel == "" {
		return false
	}
	key := a.SelectionKey(in)
	requestedModel, err := modelFromKey(key)
	if err != nil {
		return false
	}
	return canReclaimActiveSession(activeModel, requestedModel)
}

func (a *Adapter) ReclaimedSessionState(state channels.State) (channels.State, bool) {
	if state == nil || state.String(stateInstanceID) == "" {
		return nil, false
	}
	out := make(channels.State, len(state)+1)
	for k, v := range state {
		out[k] = v
	}
	out[stateStatus] = "ended"
	return out, true
}

func (a *Adapter) RefreshAccountState(ctx context.Context, acc channels.Account, tp channels.Transport) (channels.State, error) {
	if strings.TrimSpace(acc.Credential) == "" {
		return nil, fmt.Errorf("freebuff: account %q has empty credential", acc.ID)
	}
	baseURL := a.baseURLFor(acc)
	session, err := a.fetchActiveSession(ctx, tp, baseURL, acc.Credential, "")
	if err != nil {
		return nil, err
	}
	return sessionState(baseURL, session), nil
}

func (a *Adapter) ClassifySessionHealth(_ channels.State, c channels.ResponseClass) channels.Verdict {
	switch c {
	case channels.ClassAuthExpired, channels.ClassFatal:
		return channels.VerdictExpire
	default:
		return channels.VerdictHealthy
	}
}

func (a *Adapter) Heartbeat(_ context.Context, _ channels.Account, _ channels.State, _ channels.Transport) error {
	return nil
}

func (a *Adapter) PrepareOutbound(ctx context.Context, lease *channels.Lease, in *channels.InboundRequest) (*channels.OutboundRequest, error) {
	if in == nil || in.Path != "/v1/chat/completions" {
		return nil, ErrUnsupportedPath
	}
	body, model, stream, err := decodeChatBody(in.Body)
	if err != nil {
		return nil, err
	}
	if stream {
		return nil, ErrStreaming
	}
	if lease == nil {
		return nil, fmt.Errorf("freebuff: nil lease")
	}
	if stateModel := lease.State.String(stateModel); stateModel != "" && stateModel != model {
		return nil, fmt.Errorf("freebuff: lease model %q does not match request model %q", stateModel, model)
	}
	rt, ok := a.runtimeFor(lease.AccountID, lease.Key)
	if !ok {
		return nil, fmt.Errorf("freebuff: runtime not found for session")
	}

	runID, err := a.createRun(ctx, rt.transport, rt.baseURL, rt.credential, model)
	if err != nil {
		return nil, err
	}
	a.setRunID(lease.AccountID, lease.Key, runID)

	instanceID := lease.State.String(stateInstanceID)
	if instanceID == "" {
		return nil, fmt.Errorf("freebuff: session missing instance id")
	}
	outBody := buildCodebuffBody(body, model, runID, instanceID, false)
	addCodebuffStop(outBody)
	payload, err := json.Marshal(outBody)
	if err != nil {
		return nil, fmt.Errorf("freebuff: marshal outbound: %w", err)
	}

	return &channels.OutboundRequest{
		Method:           http.MethodPost,
		URL:              joinURL(rt.baseURL, "/api/v1/chat/completions"),
		Headers:          codebuffHeaders(rt.credential),
		Body:             payload,
		TransportProfile: freebuffChatTransportProfile(),
	}, nil
}

func (a *Adapter) PrepareStreamOutbound(ctx context.Context, lease *channels.Lease, in *channels.InboundRequest) (*channels.OutboundRequest, error) {
	if in == nil {
		return nil, ErrUnsupportedPath
	}
	var body map[string]any
	var model string
	var stream bool
	var err error
	switch in.Path {
	case "/v1/chat/completions":
		body, model, stream, err = decodeChatBody(in.Body)
	case "/v1/messages":
		anthropicBody, anthropicModel, anthropicStream, decodeErr := decodeAnthropicBody(in.Body)
		if decodeErr != nil {
			return nil, decodeErr
		}
		body = anthropicToOpenAI(anthropicBody, anthropicModel)
		model = anthropicModel
		stream = anthropicStream
	default:
		return nil, ErrUnsupportedPath
	}
	if err != nil {
		return nil, err
	}
	if !stream {
		return nil, fmt.Errorf("freebuff: request is not streaming")
	}
	if lease == nil {
		return nil, fmt.Errorf("freebuff: nil lease")
	}
	if stateModel := lease.State.String(stateModel); stateModel != "" && stateModel != model {
		return nil, fmt.Errorf("freebuff: lease model %q does not match request model %q", stateModel, model)
	}
	rt, ok := a.runtimeFor(lease.AccountID, lease.Key)
	if !ok {
		return nil, fmt.Errorf("freebuff: runtime not found for session")
	}

	runID, err := a.createRun(ctx, rt.transport, rt.baseURL, rt.credential, model)
	if err != nil {
		return nil, err
	}
	a.setRunID(lease.AccountID, lease.Key, runID)

	instanceID := lease.State.String(stateInstanceID)
	if instanceID == "" {
		return nil, fmt.Errorf("freebuff: session missing instance id")
	}
	outBody := buildCodebuffBody(body, model, runID, instanceID, true)
	addCodebuffStop(outBody)
	payload, err := json.Marshal(outBody)
	if err != nil {
		return nil, fmt.Errorf("freebuff: marshal stream outbound: %w", err)
	}
	headers := codebuffHeaders(rt.credential)
	headers.Set("Accept", "text/event-stream")
	headers.Set("Accept-Encoding", "identity")
	return &channels.OutboundRequest{
		Method:           http.MethodPost,
		URL:              joinURL(rt.baseURL, "/api/v1/chat/completions"),
		Headers:          headers,
		Body:             payload,
		TransportProfile: freebuffChatTransportProfile(),
	}, nil
}

func (a *Adapter) ClassifyStreamResponse(status int, headers http.Header, bodyPreview []byte) channels.ResponseClass {
	return a.ClassifyResponse(status, headers, bodyPreview)
}

func (a *Adapter) ClassifyResponse(status int, _ http.Header, bodyPreview []byte) channels.ResponseClass {
	body := strings.ToLower(string(bodyPreview))
	if strings.Contains(body, "deployment_outside_hours") {
		return channels.ClassRetryable
	}
	if strings.Contains(body, "free_mode_rate_limited") {
		return channels.ClassRateLimited
	}
	switch {
	case status >= 200 && status < 300:
		return channels.ClassOk
	case status == http.StatusUnauthorized || status == http.StatusForbidden:
		return channels.ClassAuthExpired
	case status == http.StatusTooManyRequests:
		return channels.ClassRateLimited
	case status >= 500:
		return channels.ClassRetryable
	case strings.Contains(body, "rate limit") || strings.Contains(body, "too many requests"):
		return channels.ClassRateLimited
	default:
		return channels.ClassFatal
	}
}

func (a *Adapter) Finalize(ctx context.Context, lease *channels.Lease, outcome channels.FinalizeOutcome) error {
	if lease == nil || lease.State == nil {
		return nil
	}
	runID := runIDFromOutboundRequest(outcome.Request)
	if runID == "" {
		runID = a.popRunID(lease.AccountID, lease.Key)
	}
	if runID == "" {
		return nil
	}

	rt, ok := a.runtimeFor(lease.AccountID, lease.Key)
	if !ok {
		return fmt.Errorf("freebuff: runtime not found for finalizer")
	}
	status := "failed"
	steps := 0
	if outcome.Err == nil && outcome.Class == channels.ClassOk && outcome.Status >= 200 && outcome.Status < 300 {
		status = "completed"
		steps = 1
		messageID := responseMessageID(outcome.Response)
		if err := a.recordRunStep(ctx, rt.transport, rt.baseURL, rt.credential, runID, messageID, status, 2, time.Now()); err != nil {
			return err
		}
	}
	return a.finishRun(ctx, rt.transport, rt.baseURL, rt.credential, runID, status, steps)
}

func responseMessageID(resp *channels.OutboundResponse) string {
	if resp == nil || len(resp.Body) == 0 {
		return ""
	}
	var decoded struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(resp.Body, &decoded); err == nil && decoded.ID != "" {
		return decoded.ID
	}
	for _, line := range strings.Split(string(resp.Body), "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		payload := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if payload == "" || payload == "[DONE]" {
			continue
		}
		if err := json.Unmarshal([]byte(payload), &decoded); err == nil && decoded.ID != "" {
			return decoded.ID
		}
	}
	return ""
}

func (a *Adapter) TokenUsage(_ *channels.OutboundRequest, resp *channels.OutboundResponse) (int, int, bool) {
	if resp == nil || len(resp.Body) == 0 {
		return 0, 0, false
	}
	var decoded struct {
		Usage struct {
			PromptTokens     json.Number `json:"prompt_tokens"`
			CompletionTokens json.Number `json:"completion_tokens"`
		} `json:"usage"`
	}
	dec := json.NewDecoder(bytes.NewReader(resp.Body))
	dec.UseNumber()
	if err := dec.Decode(&decoded); err != nil {
		return 0, 0, false
	}
	in, inOK := numberInt(decoded.Usage.PromptTokens)
	out, outOK := numberInt(decoded.Usage.CompletionTokens)
	if !inOK && !outOK {
		return 0, 0, false
	}
	return in, out, true
}

func (a *Adapter) baseURLFor(acc channels.Account) string {
	if acc.Metadata != nil {
		if v, ok := acc.Metadata["base_url"].(string); ok {
			if normalized := normalizeBaseURL(v); normalized != "" {
				return normalized
			}
		}
	}
	return a.baseURL
}

func (a *Adapter) setRuntime(accountID, key string, rt runtime) {
	a.mu.Lock()
	a.runtimes[runtimeKey(accountID, key)] = rt
	a.mu.Unlock()
}

func (a *Adapter) runtimeFor(accountID, key string) (runtime, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	rt, ok := a.runtimes[runtimeKey(accountID, key)]
	return rt, ok
}

func (a *Adapter) setRunID(accountID, key, runID string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	rtKey := runtimeKey(accountID, key)
	rt, ok := a.runtimes[rtKey]
	if !ok {
		return
	}
	rt.runID = runID
	a.runtimes[rtKey] = rt
}

func (a *Adapter) popRunID(accountID, key string) string {
	a.mu.Lock()
	defer a.mu.Unlock()
	rtKey := runtimeKey(accountID, key)
	rt, ok := a.runtimes[rtKey]
	if !ok {
		return ""
	}
	runID := rt.runID
	rt.runID = ""
	a.runtimes[rtKey] = rt
	return runID
}

func runtimeKey(accountID, key string) string { return accountID + "|" + key }

func modelFromKey(key string) (string, error) {
	switch key {
	case keyInvalidJSON:
		return "", ErrInvalidJSON
	case keyUnsupported:
		return "", ErrUnsupportedPath
	}
	if !strings.HasPrefix(key, keyPrefix) {
		return "", fmt.Errorf("freebuff: invalid selection key %q", key)
	}
	model := strings.TrimPrefix(key, keyPrefix)
	if model == "" {
		return "", fmt.Errorf("freebuff: empty model")
	}
	profile, ok := ModelProfileFor(model)
	if !ok || !profile.Enabled {
		return "", fmt.Errorf("freebuff: unsupported model %q", model)
	}
	return model, nil
}

func normalizeBaseURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return ""
	}
	u.Path = strings.TrimRight(u.Path, "/")
	u.RawQuery = ""
	u.Fragment = ""
	return strings.TrimRight(u.String(), "/")
}

func joinURL(base, path string) string {
	u, err := url.Parse(base)
	if err != nil {
		return strings.TrimRight(base, "/") + path
	}
	u.Path = strings.TrimRight(u.Path, "/") + path
	u.RawQuery = ""
	u.Fragment = ""
	return u.String()
}

func clientID() string {
	var b [8]byte
	if _, err := rand.Read(b[:]); err == nil {
		return "any-reverse-" + hex.EncodeToString(b[:])
	}
	return fmt.Sprintf("any-reverse-%d", time.Now().UnixNano())
}
