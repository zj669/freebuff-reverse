package session

import (
	"context"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"any-reverse/internal/channels"
)

type Health int32

const (
	HealthHealthy Health = iota
	HealthRefreshing
	HealthExpired
)

type Session struct {
	ID        string
	ChannelID string
	AccountID string
	Key       string
	State     channels.State
	CreatedAt time.Time
	ExpiresAt time.Time

	lastUsedAtNS atomic.Int64
	health       atomic.Int32
	sem          chan struct{}

	onExpireOnce sync.Once
	onExpire     func()
}

func newSession(id, channelID, accountID, key string, state channels.State, ttl time.Duration, maxConc int, onExpire func()) *Session {
	if maxConc < 1 {
		maxConc = 1
	}
	now := time.Now()
	s := &Session{
		ID:        id,
		ChannelID: channelID,
		AccountID: accountID,
		Key:       key,
		State:     state,
		CreatedAt: now,
		ExpiresAt: now.Add(ttl),
		sem:       make(chan struct{}, maxConc),
		onExpire:  onExpire,
	}
	s.lastUsedAtNS.Store(now.UnixNano())
	return s
}

func (s *Session) isHealthy() bool {
	return Health(s.health.Load()) == HealthHealthy
}

func (s *Session) tryAcquire() bool {
	select {
	case s.sem <- struct{}{}:
		s.lastUsedAtNS.Store(time.Now().UnixNano())
		return true
	default:
		return false
	}
}

func (s *Session) acquireCtx(ctx context.Context) error {
	select {
	case s.sem <- struct{}{}:
		s.lastUsedAtNS.Store(time.Now().UnixNano())
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (s *Session) releaseSem() {
	select {
	case <-s.sem:
	default:
	}
}

func (s *Session) markExpired() bool {
	return s.health.CompareAndSwap(int32(HealthHealthy), int32(HealthExpired))
}

func (s *Session) fireOnExpire() {
	s.onExpireOnce.Do(func() {
		if s.onExpire != nil {
			s.onExpire()
		}
	})
}

type Snapshot struct {
	ID             string         `json:"id"`
	ChannelID      string         `json:"channel_id"`
	AccountID      string         `json:"account_id"`
	Key            string         `json:"selection_key"`
	CreatedAtUnix  int64          `json:"created_at_unix"`
	ExpiresAtUnix  int64          `json:"expires_at_unix"`
	LastUsedAtUnix int64          `json:"last_used_at_unix"`
	InFlight       int            `json:"in_flight"`
	MaxConcurrency int            `json:"max_concurrency"`
	Health         string         `json:"health"`
	Details        map[string]any `json:"details,omitempty"`
}

func (s *Session) snapshot() Snapshot {
	h := Health(s.health.Load())
	healthStr := "healthy"
	switch h {
	case HealthRefreshing:
		healthStr = "refreshing"
	case HealthExpired:
		healthStr = "expired"
	}
	return Snapshot{
		ID:             s.ID,
		ChannelID:      s.ChannelID,
		AccountID:      s.AccountID,
		Key:            s.Key,
		CreatedAtUnix:  s.CreatedAt.Unix(),
		ExpiresAtUnix:  s.ExpiresAt.Unix(),
		LastUsedAtUnix: s.lastUsedAtNS.Load() / int64(time.Second),
		InFlight:       len(s.sem),
		MaxConcurrency: cap(s.sem),
		Health:         healthStr,
		Details:        publicDetails(s.State),
	}
}

func publicDetails(state channels.State) map[string]any {
	if len(state) == 0 {
		return nil
	}
	out := make(map[string]any)
	for k, v := range state {
		if isSensitiveDetailKey(k) {
			continue
		}
		out[k] = v
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func isSensitiveDetailKey(key string) bool {
	switch key {
	case "":
		return true
	}
	for _, part := range []string{"credential", "token", "secret", "password", "run_id"} {
		if strings.Contains(strings.ToLower(key), part) {
			return true
		}
	}
	return false
}
