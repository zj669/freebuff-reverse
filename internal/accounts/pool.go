package accounts

import (
	"errors"
	"sort"
	"sync"
	"time"

	"any-reverse/internal/channels"
)

var ErrNoEligibleAccount = errors.New("accounts: no eligible account")

type runtime struct {
	sessionCount        int
	cooldownUntil       time.Time
	consecutiveFailures int
	lastUsedAt          time.Time
}

type Pool struct {
	mu       sync.Mutex
	repo     *Repo
	runtimes map[string]*runtime
}

func NewPool(repo *Repo) *Pool {
	return &Pool{repo: repo, runtimes: make(map[string]*runtime)}
}

func (p *Pool) Repo() *Repo { return p.repo }

func (p *Pool) ReserveSlot(channelID string, maxPerAccount int) (channels.Account, func(), error) {
	records, err := p.repo.ListByChannel(channelID)
	if err != nil {
		return channels.Account{}, nil, err
	}
	if len(records) == 0 {
		return channels.Account{}, nil, ErrNoEligibleAccount
	}

	p.mu.Lock()
	defer p.mu.Unlock()

	now := time.Now()
	eligible := make([]*Record, 0, len(records))
	for _, r := range records {
		if !r.IsActive {
			continue
		}
		rt := p.touch(r.ID)
		if rt.sessionCount >= maxPerAccount {
			continue
		}
		if now.Before(rt.cooldownUntil) {
			continue
		}
		eligible = append(eligible, r)
	}
	if len(eligible) == 0 {
		return channels.Account{}, nil, ErrNoEligibleAccount
	}

	sort.SliceStable(eligible, func(i, j int) bool {
		a, b := eligible[i], eligible[j]
		if a.Priority != b.Priority {
			return a.Priority > b.Priority
		}
		ai, bi := p.runtimes[a.ID].lastUsedAt, p.runtimes[b.ID].lastUsedAt
		return ai.Before(bi)
	})

	chosen := eligible[0]
	rt := p.runtimes[chosen.ID]
	rt.sessionCount++
	rt.lastUsedAt = now

	released := false
	release := func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if released {
			return
		}
		released = true
		if r := p.runtimes[chosen.ID]; r != nil && r.sessionCount > 0 {
			r.sessionCount--
		}
	}
	return chosen.ToChannel(), release, nil
}

func (p *Pool) MarkResult(accountID string, class channels.ResponseClass) {
	if accountID == "" {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	rt := p.touch(accountID)
	switch class {
	case channels.ClassOk:
		rt.consecutiveFailures = 0
	case channels.ClassRateLimited:
		rt.consecutiveFailures++
		rt.cooldownUntil = time.Now().Add(60 * time.Second)
	case channels.ClassAuthExpired:
		rt.consecutiveFailures++
		rt.cooldownUntil = time.Now().Add(5 * time.Minute)
	case channels.ClassFatal:
		rt.consecutiveFailures++
		if rt.consecutiveFailures >= 3 {
			rt.cooldownUntil = time.Now().Add(5 * time.Minute)
		}
	case channels.ClassRetryable:
		rt.consecutiveFailures++
	}
}

type Snapshot struct {
	AccountID           string `json:"account_id"`
	SessionCount        int    `json:"session_count"`
	CooldownUntilUnix   int64  `json:"cooldown_until_unix"`
	ConsecutiveFailures int    `json:"consecutive_failures"`
	LastUsedAtUnix      int64  `json:"last_used_at_unix"`
	OnCooldown          bool   `json:"on_cooldown"`
}

func (p *Pool) Snapshot() []Snapshot {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	out := make([]Snapshot, 0, len(p.runtimes))
	for id, rt := range p.runtimes {
		out = append(out, Snapshot{
			AccountID:           id,
			SessionCount:        rt.sessionCount,
			CooldownUntilUnix:   unixOrZero(rt.cooldownUntil),
			ConsecutiveFailures: rt.consecutiveFailures,
			LastUsedAtUnix:      unixOrZero(rt.lastUsedAt),
			OnCooldown:          now.Before(rt.cooldownUntil),
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].AccountID < out[j].AccountID })
	return out
}

func (p *Pool) touch(accountID string) *runtime {
	rt, ok := p.runtimes[accountID]
	if !ok {
		rt = &runtime{}
		p.runtimes[accountID] = rt
	}
	return rt
}

func unixOrZero(t time.Time) int64 {
	if t.IsZero() {
		return 0
	}
	return t.Unix()
}
