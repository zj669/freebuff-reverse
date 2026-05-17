package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"freebuff-reverse/internal/accounts"
	"freebuff-reverse/internal/freebuffstate"
)

const (
	defaultFreeBuffAutoLoginDBPath      = "./freebuff-reverse.db"
	defaultFreeBuffAutoLoginPython      = "python3"
	defaultFreeBuffAutoLoginScript      = "./scripts/freebuff_auto_login.py"
	defaultFreeBuffAutoLoginProfileRoot = "./data/freebuff-login-profiles"

	defaultFreeBuffAutoLoginBrowser        = "camoufox"
	defaultFreeBuffAutoLoginTimeoutSeconds = 240
)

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
	Status   string                            `json:"status"`
	Imported []freeBuffGitHubAutoLoginImported `json:"imported"`
	Failures []freeBuffGitHubAutoLoginFailure  `json:"failures"`
	Accounts []freeBuffAccountView             `json:"accounts"`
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
	if strings.TrimSpace(req.ProxyID) != "" {
		proxy, err := h.activeProxyRecord(r.Context(), req.ProxyID)
		if err != nil {
			h.writeProxyBindingError(w, err)
			return
		}
		req.ProxyID = proxy.ID
		req.Proxy = proxy.ProxyURL
	}

	result, err := h.runFreeBuffGitHubAutoLogin(r.Context(), req, len(items))
	if err != nil {
		var httpErr freeBuffAutoLoginHTTPError
		if errors.As(err, &httpErr) {
			writeJSONError(w, httpErr.status, httpErr.message)
			return
		}
		writeJSONError(w, http.StatusBadGateway, "freebuff github auto login failed")
		return
	}
	redactFreeBuffAutoLoginSecrets(result, items)

	views, err := h.freeBuffAccountViewsByID(r.Context(), freeBuffAutoLoginAccountIDs(result.Imported))
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	result.Accounts = views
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
