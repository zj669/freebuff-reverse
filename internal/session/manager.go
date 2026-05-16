package session

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"

	"any-reverse/internal/accounts"
	"any-reverse/internal/channels"
	"any-reverse/internal/idgen"
)

var (
	ErrNoCapacity  = errors.New("session: no capacity")
	ErrNoAdapter   = errors.New("session: channel adapter not registered")
	ErrAccountPool = errors.New("session: account pool unavailable")
)

type Config struct {
	WaitOnFull   bool
	ReapInterval time.Duration
}

type Manager struct {
	cfg Config

	mu    sync.RWMutex
	byKey map[string][]*Session
	byID  map[string]*Session

	sf        singleflight.Group
	registry  *channels.Registry
	pool      *accounts.Pool
	transport channels.Transport
}

func NewManager(reg *channels.Registry, pool *accounts.Pool, tp channels.Transport, cfg Config) *Manager {
	if cfg.ReapInterval <= 0 {
		cfg.ReapInterval = 30 * time.Second
	}
	return &Manager{
		cfg:       cfg,
		byKey:     make(map[string][]*Session),
		byID:      make(map[string]*Session),
		registry:  reg,
		pool:      pool,
		transport: tp,
	}
}

func (m *Manager) Acquire(ctx context.Context, channelID string, in *channels.InboundRequest) (*channels.Lease, error) {
	adapter, ok := m.registry.Get(channelID)
	if !ok {
		return nil, ErrNoAdapter
	}
	policy := adapter.SessionPolicy()
	if policy == nil {
		return nil, fmt.Errorf("session: channel %q has nil policy", channelID)
	}
	key := policy.SelectionKey(in)
	maxConc := policy.MaxConcurrentPerSession()

	if s, ok := m.tryLeaseExisting(channelID, key); ok {
		if err := m.ensureQuotaAvailable(s); err != nil {
			return nil, err
		}
		if m.takeSlot(ctx, s) {
			return m.makeLease(s), nil
		}
	}

	sfKey := channelID + "|" + key
	v, err, _ := m.sf.Do(sfKey, func() (any, error) {
		if s, ok := m.tryLeaseExisting(channelID, key); ok {
			return s, nil
		}
		return m.createAndRegister(ctx, adapter, policy, channelID, key, maxConc)
	})
	if err != nil {
		return nil, err
	}
	s := v.(*Session)

	if err := m.ensureQuotaAvailable(s); err != nil {
		return nil, err
	}
	if !m.takeSlot(ctx, s) {
		return nil, ErrNoCapacity
	}
	return m.makeLease(s), nil
}

func (m *Manager) ensureQuotaAvailable(s *Session) error {
	if m.pool == nil {
		return ErrAccountPool
	}
	return m.pool.EnsureQuotaAvailable(s.AccountID)
}

func (m *Manager) tryLeaseExisting(channelID, key string) (*Session, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	list := m.byKey[key]
	now := time.Now()
	for _, s := range list {
		if s.ChannelID != channelID {
			continue
		}
		if !s.isHealthy() {
			continue
		}
		if now.After(s.ExpiresAt) {
			continue
		}
		return s, true
	}
	return nil, false
}

func (m *Manager) takeSlot(ctx context.Context, s *Session) bool {
	if m.cfg.WaitOnFull {
		return s.acquireCtx(ctx) == nil
	}
	return s.tryAcquire()
}

func (m *Manager) createAndRegister(
	ctx context.Context,
	adapter channels.ChannelAdapter,
	policy channels.SessionPolicy,
	channelID, key string,
	maxConc int,
) (*Session, error) {
	if m.pool == nil {
		return nil, ErrAccountPool
	}
	acc, releaseSlot, err := m.pool.ReserveSlot(channelID, policy.MaxSessionsPerAccount())
	if err != nil {
		return nil, err
	}

	if flow := adapter.AuthFlow(); flow != nil {
		if flow.CredentialExpired(&acc) {
			if err := flow.EnsureAuthenticated(ctx, &acc); err != nil {
				releaseSlot()
				return nil, fmt.Errorf("session: auth flow: %w", err)
			}
		}
	}

	state, err := policy.CreateSession(ctx, acc, key, m.transport)
	if err != nil {
		releaseSlot()
		return nil, fmt.Errorf("session: create: %w", err)
	}

	id := idgen.New()
	s := newSession(id, channelID, acc.ID, key, state, policy.SessionTTL(), maxConc, releaseSlot)

	m.mu.Lock()
	m.byKey[key] = append(m.byKey[key], s)
	m.byID[id] = s
	m.mu.Unlock()
	return s, nil
}

func (m *Manager) makeLease(s *Session) *channels.Lease {
	return channels.NewLease(s.ID, s.AccountID, s.ChannelID, s.Key, s.State, func(v channels.Verdict) {
		m.handleRelease(s, v)
	})
}

func (m *Manager) handleRelease(s *Session, v channels.Verdict) {
	s.releaseSem()
	switch v {
	case channels.VerdictHealthy:
		return
	case channels.VerdictRefresh, channels.VerdictExpire:
		m.expire(s)
	}
}

func (m *Manager) expire(s *Session) {
	if !s.markExpired() {
		return
	}
	m.mu.Lock()
	list := m.byKey[s.Key]
	kept := list[:0]
	for _, e := range list {
		if e.ID != s.ID {
			kept = append(kept, e)
		}
	}
	if len(kept) == 0 {
		delete(m.byKey, s.Key)
	} else {
		m.byKey[s.Key] = kept
	}
	delete(m.byID, s.ID)
	m.mu.Unlock()
	s.fireOnExpire()
}

func (m *Manager) Run(ctx context.Context) {
	t := time.NewTicker(m.cfg.ReapInterval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			m.reap()
		}
	}
}

func (m *Manager) reap() {
	now := time.Now()
	m.mu.RLock()
	stale := make([]*Session, 0)
	for _, list := range m.byKey {
		for _, s := range list {
			if Health(s.health.Load()) == HealthExpired || now.After(s.ExpiresAt) {
				stale = append(stale, s)
			}
		}
	}
	m.mu.RUnlock()
	for _, s := range stale {
		m.expire(s)
	}
}

func (m *Manager) Snapshot() []Snapshot {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]Snapshot, 0, len(m.byID))
	for _, s := range m.byID {
		out = append(out, s.snapshot())
	}
	return out
}

func (m *Manager) CountByChannel() map[string]int {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make(map[string]int)
	for _, s := range m.byID {
		out[s.ChannelID]++
	}
	return out
}
