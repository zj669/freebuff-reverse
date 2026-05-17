package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"

	"freebuff-reverse/internal/accounts"
	"freebuff-reverse/internal/freebuffstate"
	"freebuff-reverse/internal/idgen"
	"freebuff-reverse/internal/proxypool"
	"freebuff-reverse/internal/systemlogs"
)

const (
	defaultFreeBuffAutoLoginDBPath      = "./freebuff-reverse.db"
	defaultFreeBuffAutoLoginPython      = "python3"
	defaultFreeBuffAutoLoginScript      = "./scripts/freebuff_auto_login.py"
	defaultFreeBuffAutoLoginProfileRoot = "./data/freebuff-login-profiles"

	defaultFreeBuffAutoLoginBrowser        = "camoufox"
	defaultFreeBuffAutoLoginTimeoutSeconds = 240

	freeBuffAutoLoginJobRetention = time.Hour
)

var freeBuffAutoLoginSensitiveQueryRE = regexp.MustCompile(`(?i)([?&](?:auth_code|code|token|authToken|fingerprintHash)=)[^&\s"']+`)

type freeBuffGitHubAutoLoginReq struct {
	Credentials          string `json:"credentials"`
	Browser              string `json:"browser,omitempty"`
	Proxy                string `json:"proxy,omitempty"`
	ProxyID              string `json:"proxy_id,omitempty"`
	Headless             *bool  `json:"headless,omitempty"`
	TimeoutSeconds       int    `json:"timeout_seconds,omitempty"`
	ManualTimeoutSeconds int    `json:"manual_timeout_seconds,omitempty"`
	SkipRefresh          bool   `json:"skip_refresh,omitempty"`
}

type freeBuffGitHubAutoLoginResp struct {
	Status      string                            `json:"status"`
	JobID       string                            `json:"job_id,omitempty"`
	Completed   bool                              `json:"completed"`
	StartedAt   int64                             `json:"started_at,omitempty"`
	CompletedAt int64                             `json:"completed_at,omitempty"`
	Error       string                            `json:"error,omitempty"`
	Imported    []freeBuffGitHubAutoLoginImported `json:"imported"`
	Failures    []freeBuffGitHubAutoLoginFailure  `json:"failures"`
	Accounts    []freeBuffAccountView             `json:"accounts"`
}

type freeBuffAutoLoginJob struct {
	id          string
	status      string
	startedAt   int64
	completedAt int64
	error       string
	result      *freeBuffGitHubAutoLoginResp
}

type freeBuffGitHubAutoLoginImported struct {
	Username  string `json:"username"`
	AccountID string `json:"account_id"`
	Status    string `json:"status"`
	Refreshed bool   `json:"refreshed"`
	ElapsedMS int    `json:"elapsed_ms"`
}

type freeBuffGitHubAutoLoginFailure struct {
	Username string `json:"username"`
	Status   string `json:"status"`
	Error    string `json:"error"`
}

type freeBuffAutoLoginHTTPError struct {
	status  int
	message string
}

func (e freeBuffAutoLoginHTTPError) Error() string { return e.message }

func (h *AdminHandler) FreeBuffGitHubAutoLogin(w http.ResponseWriter, r *http.Request) {
	if h.accounts == nil || h.accounts.Repo() == nil {
		writeJSONError(w, http.StatusInternalServerError, "accounts unavailable")
		return
	}

	var req freeBuffGitHubAutoLoginReq
	if err := decodeAdminJSON(r, &req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid json: "+err.Error())
		return
	}
	req.Credentials = strings.TrimSpace(req.Credentials)
	items := freeBuffAutoLoginCredentialItems(req.Credentials)
	if len(items) == 0 {
		writeJSONError(w, http.StatusBadRequest, "credentials required")
		return
	}
	if err := normalizeFreeBuffAutoLoginReq(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(req.ProxyID) == "" {
		writeJSONError(w, http.StatusBadRequest, "proxy is required for github auto login")
		return
	}
	proxy, err := h.activeProxyRecord(r.Context(), req.ProxyID)
	if err != nil {
		h.writeProxyBindingError(w, err)
		return
	}
	req.ProxyID = proxy.ID
	req.Proxy = proxy.ProxyURL

	result := h.startFreeBuffGitHubAutoLoginJob(req, items)
	writeJSON(w, http.StatusAccepted, result)
}

func (h *AdminHandler) GetFreeBuffGitHubAutoLogin(w http.ResponseWriter, r *http.Request) {
	jobID := strings.TrimSpace(r.PathValue("jobID"))
	if jobID == "" {
		writeJSONError(w, http.StatusBadRequest, "missing job id")
		return
	}
	result, ok := h.freeBuffGitHubAutoLoginJobSnapshot(jobID)
	if !ok {
		writeJSONError(w, http.StatusNotFound, "github auto login job not found")
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func normalizeFreeBuffAutoLoginReq(req *freeBuffGitHubAutoLoginReq) error {
	req.Browser = strings.TrimSpace(req.Browser)
	req.ProxyID = strings.TrimSpace(req.ProxyID)
	req.Proxy = strings.TrimSpace(req.Proxy)
	if req.Browser == "" {
		req.Browser = defaultFreeBuffAutoLoginBrowser
	}
	if req.Browser != "camoufox" && req.Browser != "playwright" {
		return fmt.Errorf("browser must be camoufox or playwright")
	}
	if req.TimeoutSeconds <= 0 {
		req.TimeoutSeconds = defaultFreeBuffAutoLoginTimeoutSeconds
	}
	if req.TimeoutSeconds < 30 {
		req.TimeoutSeconds = 30
	}
	if req.ManualTimeoutSeconds < 0 {
		req.ManualTimeoutSeconds = 0
	}
	return nil
}

func (h *AdminHandler) runFreeBuffGitHubAutoLogin(ctx context.Context, req freeBuffGitHubAutoLoginReq, accountCount int) (*freeBuffGitHubAutoLoginResp, error) {
	timeout := freeBuffAutoLoginRequestTimeout(req, accountCount)
	cmdCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	headless := true
	if req.Headless != nil {
		headless = *req.Headless
	}
	args := []string{
		h.freeBuffAutoLoginScript,
		"--file", "-",
		"--db", h.freeBuffAutoLoginDBPath,
		"--profile-root", h.freeBuffAutoLoginProfileRoot,
		"--browser", req.Browser,
		"--timeout", strconv.Itoa(req.TimeoutSeconds),
		"--manual-timeout", strconv.Itoa(req.ManualTimeoutSeconds),
		"--json",
	}
	if headless {
		args = append(args, "--headless")
	} else {
		args = append(args, "--headed")
	}
	if strings.TrimSpace(req.Proxy) != "" {
		args = append(args, "--proxy", strings.TrimSpace(req.Proxy))
	}
	if strings.TrimSpace(req.ProxyID) != "" {
		args = append(args, "--proxy-id", strings.TrimSpace(req.ProxyID))
	}
	if req.SkipRefresh {
		args = append(args, "--skip-refresh")
	}

	cmd := exec.CommandContext(cmdCtx, h.freeBuffAutoLoginPython, args...)
	cmd.Stdin = strings.NewReader(req.Credentials)
	var stdout bytes.Buffer
	var stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	runErr := cmd.Run()
	if result, parseErr := decodeFreeBuffAutoLoginSummary(stdout.Bytes()); parseErr == nil {
		return result, nil
	}
	if errors.Is(cmdCtx.Err(), context.DeadlineExceeded) {
		return nil, freeBuffAutoLoginHTTPError{
			status:  http.StatusGatewayTimeout,
			message: "freebuff github auto login timed out",
		}
	}
	if runErr != nil {
		var exitErr *exec.ExitError
		if errors.As(runErr, &exitErr) && exitErr.ExitCode() == 2 {
			return nil, freeBuffAutoLoginHTTPError{
				status:  http.StatusBadRequest,
				message: "invalid github credential input",
			}
		}
		if errors.Is(runErr, exec.ErrNotFound) {
			return nil, freeBuffAutoLoginHTTPError{
				status:  http.StatusInternalServerError,
				message: "freebuff auto login runtime unavailable",
			}
		}
		if strings.TrimSpace(stderr.String()) != "" {
			return nil, freeBuffAutoLoginHTTPError{
				status:  http.StatusBadGateway,
				message: "freebuff github auto login failed",
			}
		}
		return nil, runErr
	}
	return nil, freeBuffAutoLoginHTTPError{
		status:  http.StatusBadGateway,
		message: "freebuff auto login returned invalid summary",
	}
}

func freeBuffAutoLoginRequestTimeout(req freeBuffGitHubAutoLoginReq, accountCount int) time.Duration {
	if accountCount < 1 {
		accountCount = 1
	}
	perAccount := req.TimeoutSeconds + req.ManualTimeoutSeconds + 60
	return time.Duration(accountCount*perAccount) * time.Second
}

func decodeFreeBuffAutoLoginSummary(out []byte) (*freeBuffGitHubAutoLoginResp, error) {
	for i := len(out) - 1; i >= 0; i-- {
		if out[i] != '{' {
			continue
		}
		dec := json.NewDecoder(bytes.NewReader(out[i:]))
		var result freeBuffGitHubAutoLoginResp
		if err := dec.Decode(&result); err != nil {
			continue
		}
		if strings.TrimSpace(string(out[i+int(dec.InputOffset()):])) != "" {
			continue
		}
		if result.Status == "" {
			continue
		}
		if result.Imported == nil {
			result.Imported = []freeBuffGitHubAutoLoginImported{}
		}
		if result.Failures == nil {
			result.Failures = []freeBuffGitHubAutoLoginFailure{}
		}
		return &result, nil
	}
	return nil, errors.New("freebuff auto login summary not found")
}

func (h *AdminHandler) startFreeBuffGitHubAutoLoginJob(req freeBuffGitHubAutoLoginReq, items []string) freeBuffGitHubAutoLoginResp {
	now := time.Now()
	job := &freeBuffAutoLoginJob{
		id:        idgen.New(),
		status:    "running",
		startedAt: now.Unix(),
	}
	h.autoLoginMu.Lock()
	if h.autoLoginJobs == nil {
		h.autoLoginJobs = make(map[string]*freeBuffAutoLoginJob)
	}
	h.pruneFreeBuffAutoLoginJobsLocked(now)
	h.autoLoginJobs[job.id] = job
	result := freeBuffGitHubAutoLoginJobResponse(job)
	h.autoLoginMu.Unlock()

	metadata := map[string]any{
		"account_count":           len(items),
		"browser":                 req.Browser,
		"headless":                freeBuffAutoLoginHeadless(req),
		"timeout_seconds":         req.TimeoutSeconds,
		"manual_timeout_seconds":  req.ManualTimeoutSeconds,
		"skip_refresh":            req.SkipRefresh,
		"camoufox_geoip_preprobe": true,
	}
	if req.ProxyID != "" {
		metadata["proxy_id"] = req.ProxyID
	}
	if redactedProxy := proxypool.RedactProxyURL(req.Proxy); redactedProxy != "" {
		metadata["proxy"] = redactedProxy
	}
	h.appendFreeBuffAutoLoginLog(job.id, systemlogs.LevelInfo, "job_accepted", "GitHub auto-login job accepted", metadata)

	go h.runFreeBuffGitHubAutoLoginJob(job.id, req, len(items), append([]string(nil), items...))
	return result
}

func (h *AdminHandler) runFreeBuffGitHubAutoLoginJob(jobID string, req freeBuffGitHubAutoLoginReq, accountCount int, items []string) {
	status := "failed"
	publicError := ""
	var result *freeBuffGitHubAutoLoginResp

	h.appendFreeBuffAutoLoginLog(jobID, systemlogs.LevelInfo, "sidecar_started", "GitHub auto-login sidecar started", map[string]any{
		"account_count": accountCount,
		"browser":       req.Browser,
		"proxy_id":      req.ProxyID,
	})
	if out, err := h.runFreeBuffGitHubAutoLogin(context.Background(), req, accountCount); err != nil {
		publicError = freeBuffAutoLoginPublicError(err)
		log.Printf("freebuff github auto login job %s failed: %s", jobID, publicError)
		h.appendFreeBuffAutoLoginLog(jobID, systemlogs.LevelError, "job_failed", publicError, map[string]any{
			"account_count": accountCount,
		})
	} else {
		result = out
		redactFreeBuffAutoLoginSecrets(result, items)
		summaryMetadata := freeBuffAutoLoginSummaryMetadata(result, accountCount)
		h.appendFreeBuffAutoLoginLog(jobID, freeBuffAutoLoginStatusLogLevel(result.Status, len(result.Failures)), "sidecar_completed", "GitHub auto-login sidecar completed", summaryMetadata)
		views, err := h.freeBuffAccountViewsByID(context.Background(), freeBuffAutoLoginAccountIDs(result.Imported))
		if err != nil {
			publicError = "load imported accounts failed"
			log.Printf("freebuff github auto login job %s failed while loading accounts: %v", jobID, err)
			h.appendFreeBuffAutoLoginLog(jobID, systemlogs.LevelError, "job_failed", publicError, map[string]any{
				"account_count": accountCount,
				"cause":         err.Error(),
			})
		} else {
			result.Accounts = views
			status = strings.TrimSpace(result.Status)
			if status == "" {
				status = "completed"
			}
			h.appendFreeBuffAutoLoginLog(jobID, freeBuffAutoLoginStatusLogLevel(status, len(result.Failures)), freeBuffAutoLoginStatusEvent(status, len(result.Failures)), "GitHub auto-login job finished", freeBuffAutoLoginSummaryMetadata(result, accountCount))
			log.Printf(
				"freebuff github auto login job %s completed status=%s imported=%d failures=%d first_error=%q",
				jobID,
				status,
				len(result.Imported),
				len(result.Failures),
				freeBuffAutoLoginFirstFailure(result.Failures),
			)
		}
	}

	completedAt := time.Now().Unix()
	h.autoLoginMu.Lock()
	if job, ok := h.autoLoginJobs[jobID]; ok {
		job.status = status
		job.completedAt = completedAt
		job.error = publicError
		job.result = result
	}
	h.autoLoginMu.Unlock()
}

func freeBuffAutoLoginHeadless(req freeBuffGitHubAutoLoginReq) bool {
	if req.Headless == nil {
		return true
	}
	return *req.Headless
}

func freeBuffAutoLoginSummaryMetadata(result *freeBuffGitHubAutoLoginResp, accountCount int) map[string]any {
	metadata := map[string]any{
		"account_count": accountCount,
	}
	if result == nil {
		return metadata
	}
	status := strings.TrimSpace(result.Status)
	if status != "" {
		metadata["status"] = status
	}
	metadata["imported"] = len(result.Imported)
	metadata["failures"] = len(result.Failures)
	if firstFailure := freeBuffAutoLoginFirstFailure(result.Failures); firstFailure != "" {
		metadata["first_failure"] = firstFailure
	}
	if samples := freeBuffAutoLoginFailureSamples(result.Failures, 5); len(samples) > 0 {
		metadata["failure_samples"] = samples
	}
	return metadata
}

func freeBuffAutoLoginStatusLogLevel(status string, failureCount int) string {
	status = strings.ToLower(strings.TrimSpace(status))
	if status == "failed" || status == "error" {
		return systemlogs.LevelError
	}
	if failureCount > 0 || status == "partial_failed" || status == "partial" {
		return systemlogs.LevelWarn
	}
	return systemlogs.LevelInfo
}

func freeBuffAutoLoginStatusEvent(status string, failureCount int) string {
	status = strings.ToLower(strings.TrimSpace(status))
	if status == "failed" || status == "error" {
		return "job_failed"
	}
	if failureCount > 0 || status == "partial_failed" || status == "partial" {
		return "job_partial_failed"
	}
	return "job_completed"
}

func (h *AdminHandler) freeBuffGitHubAutoLoginJobSnapshot(jobID string) (freeBuffGitHubAutoLoginResp, bool) {
	h.autoLoginMu.Lock()
	defer h.autoLoginMu.Unlock()
	job, ok := h.autoLoginJobs[jobID]
	if !ok {
		return freeBuffGitHubAutoLoginResp{}, false
	}
	return freeBuffGitHubAutoLoginJobResponse(job), true
}

func (h *AdminHandler) pruneFreeBuffAutoLoginJobsLocked(now time.Time) {
	if len(h.autoLoginJobs) == 0 {
		return
	}
	cutoff := now.Add(-freeBuffAutoLoginJobRetention).Unix()
	for id, job := range h.autoLoginJobs {
		if job != nil && job.completedAt > 0 && job.completedAt < cutoff {
			delete(h.autoLoginJobs, id)
		}
	}
}

func freeBuffGitHubAutoLoginJobResponse(job *freeBuffAutoLoginJob) freeBuffGitHubAutoLoginResp {
	resp := freeBuffGitHubAutoLoginResp{
		Status:    "running",
		Imported:  []freeBuffGitHubAutoLoginImported{},
		Failures:  []freeBuffGitHubAutoLoginFailure{},
		Accounts:  []freeBuffAccountView{},
		Completed: false,
	}
	if job == nil {
		return resp
	}
	resp.JobID = job.id
	resp.Status = job.status
	resp.StartedAt = job.startedAt
	resp.CompletedAt = job.completedAt
	resp.Error = job.error
	resp.Completed = job.completedAt > 0
	if job.result == nil {
		if resp.Status == "" {
			resp.Status = "running"
		}
		return resp
	}
	resp.Status = job.result.Status
	if strings.TrimSpace(resp.Status) == "" {
		resp.Status = job.status
	}
	resp.Imported = append([]freeBuffGitHubAutoLoginImported(nil), job.result.Imported...)
	resp.Failures = append([]freeBuffGitHubAutoLoginFailure(nil), job.result.Failures...)
	resp.Accounts = append([]freeBuffAccountView(nil), job.result.Accounts...)
	return resp
}

func freeBuffAutoLoginPublicError(err error) string {
	var httpErr freeBuffAutoLoginHTTPError
	if errors.As(err, &httpErr) {
		return httpErr.message
	}
	return "freebuff github auto login failed"
}

func freeBuffAutoLoginFirstFailure(failures []freeBuffGitHubAutoLoginFailure) string {
	if len(failures) == 0 {
		return ""
	}
	msg := freeBuffAutoLoginSanitizeText(failures[0].Error)
	if len(msg) > 200 {
		msg = msg[:200]
	}
	return msg
}

func freeBuffAutoLoginFailureSamples(failures []freeBuffGitHubAutoLoginFailure, limit int) []map[string]string {
	if limit <= 0 || len(failures) == 0 {
		return nil
	}
	out := make([]map[string]string, 0, min(limit, len(failures)))
	for i, failure := range failures {
		if i >= limit {
			break
		}
		out = append(out, map[string]string{
			"username": strings.TrimSpace(failure.Username),
			"status":   strings.TrimSpace(failure.Status),
			"error":    freeBuffAutoLoginSanitizeText(failure.Error),
		})
	}
	return out
}

func freeBuffAutoLoginSanitizeText(value string) string {
	value = strings.TrimSpace(value)
	return freeBuffAutoLoginSensitiveQueryRE.ReplaceAllString(value, "$1[redacted]")
}

func (h *AdminHandler) freeBuffAccountViewsByID(ctx context.Context, ids []string) ([]freeBuffAccountView, error) {
	if len(ids) == 0 {
		return []freeBuffAccountView{}, nil
	}
	if h.accounts == nil || h.accounts.Repo() == nil {
		return nil, errors.New("accounts unavailable")
	}
	runtimes := h.accountRuntimeMap()
	out := make([]freeBuffAccountView, 0, len(ids))
	seen := map[string]struct{}{}
	for _, id := range ids {
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		rec, err := h.accounts.Repo().Get(id)
		if errors.Is(err, accounts.ErrNotFound) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if rec.ChannelID != freebuffstate.ChannelID {
			continue
		}
		view, err := h.freeBuffAccountView(ctx, rec, runtimes)
		if err != nil {
			return nil, err
		}
		out = append(out, view)
	}
	return out, nil
}

func freeBuffAutoLoginAccountIDs(imported []freeBuffGitHubAutoLoginImported) []string {
	out := make([]string, 0, len(imported))
	for _, item := range imported {
		out = append(out, item.AccountID)
	}
	return out
}

func freeBuffAutoLoginCredentialItems(text string) []string {
	items := []string{}
	normalized := strings.NewReplacer("\r\n", "\n", "\r", "\n", "，", ",").Replace(text)
	for _, line := range strings.Split(normalized, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		for _, item := range strings.Split(line, ",") {
			item = strings.TrimSpace(item)
			if item != "" {
				items = append(items, item)
			}
		}
	}
	return items
}

func redactFreeBuffAutoLoginSecrets(result *freeBuffGitHubAutoLoginResp, items []string) {
	if result == nil {
		return
	}
	secrets := freeBuffAutoLoginSecretFragments(items)
	for i := range result.Failures {
		for _, secret := range secrets {
			result.Failures[i].Error = strings.ReplaceAll(result.Failures[i].Error, secret, "[redacted]")
		}
		result.Failures[i].Error = freeBuffAutoLoginSanitizeText(result.Failures[i].Error)
	}
}

func freeBuffAutoLoginSecretFragments(items []string) []string {
	seen := map[string]struct{}{}
	out := []string{}
	for _, item := range items {
		parts := strings.Split(item, "----")
		if len(parts) != 3 {
			continue
		}
		for _, secret := range []string{strings.TrimSpace(parts[1]), strings.TrimSpace(parts[2])} {
			if len(secret) < 3 {
				continue
			}
			if _, ok := seen[secret]; ok {
				continue
			}
			seen[secret] = struct{}{}
			out = append(out, secret)
		}
	}
	return out
}
