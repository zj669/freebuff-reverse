package orchestration

import (
	"context"
	"fmt"
	"time"

	"any-reverse/internal/accounts"
	"any-reverse/internal/channels"
	"any-reverse/internal/logs"
	"any-reverse/internal/session"
)

type Runner struct {
	registry  *channels.Registry
	sessions  *session.Manager
	pool      *accounts.Pool
	transport channels.Transport
	logs      *logs.Repo
}

func NewRunner(
	reg *channels.Registry,
	sm *session.Manager,
	pool *accounts.Pool,
	tp channels.Transport,
	lr *logs.Repo,
) *Runner {
	return &Runner{registry: reg, sessions: sm, pool: pool, transport: tp, logs: lr}
}

type Outcome struct {
	Response *channels.OutboundResponse
	Class    channels.ResponseClass
	Lease    *channels.Lease
}

func (r *Runner) Execute(ctx context.Context, in *channels.InboundRequest) (*Outcome, error) {
	started := time.Now()

	adapter, ok := r.registry.Get(in.ChannelID)
	if !ok {
		r.logResult(in, "", "", 0, "not_found", started, fmt.Errorf("channel %q not registered", in.ChannelID))
		return nil, fmt.Errorf("orchestration: channel %q not registered", in.ChannelID)
	}

	lease, err := r.sessions.Acquire(ctx, in.ChannelID, in)
	if err != nil {
		r.logResult(in, "", "", 0, "lease_failed", started, err)
		return nil, fmt.Errorf("orchestration: acquire lease: %w", err)
	}

	outbound, err := adapter.PrepareOutbound(ctx, lease, in)
	if err != nil {
		lease.Release(channels.VerdictHealthy)
		r.logResult(in, lease.AccountID, lease.SessionID, 0, "prepare_failed", started, err)
		return nil, fmt.Errorf("orchestration: prepare outbound: %w", err)
	}

	resp, err := r.transport.Do(ctx, outbound)
	if err != nil {
		lease.Release(channels.VerdictHealthy)
		r.pool.MarkResult(lease.AccountID, channels.ClassRetryable)
		r.logResult(in, lease.AccountID, lease.SessionID, 0, "transport_error", started, err)
		return nil, fmt.Errorf("orchestration: transport: %w", err)
	}

	class := adapter.ClassifyResponse(resp.Status, resp.Headers, resp.BodyPreview)
	verdict := adapter.SessionPolicy().ClassifySessionHealth(lease.State, class)
	lease.Release(verdict)
	r.pool.MarkResult(lease.AccountID, class)
	r.logResult(in, lease.AccountID, lease.SessionID, resp.Status, class.String(), started, nil)

	return &Outcome{Response: resp, Class: class, Lease: lease}, nil
}

func (r *Runner) logResult(
	in *channels.InboundRequest,
	accountID, sessionID string,
	status int,
	class string,
	started time.Time,
	err error,
) {
	if r.logs == nil {
		return
	}
	entry := logs.Entry{
		ChannelID:     in.ChannelID,
		AccountID:     accountID,
		SessionID:     sessionID,
		Method:        in.Method,
		Path:          in.Path,
		Status:        status,
		ResponseClass: class,
		LatencyMS:     time.Since(started).Milliseconds(),
	}
	if err != nil {
		entry.Error = err.Error()
	}
	r.logs.Append(entry)
}
