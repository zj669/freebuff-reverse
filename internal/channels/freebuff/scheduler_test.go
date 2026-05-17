package freebuff

import (
	"context"
	"testing"
	"time"

	"freebuff-reverse/internal/channels"
)

func TestPremiumSchedulerPrefersCurrentWindowTouchedAccounts(t *testing.T) {
	s := newPremiumScheduler(SchedulerConfig{
		PremiumCoreRatio:            0.5,
		PremiumMaxRatio:             1,
		UnlimitedReserveRatio:       0,
		UnlimitedMinReserveAccounts: 0,
		PremiumBurstQueueThreshold:  1,
	})
	now := time.Now()
	state := channels.State{}
	s.observeSession("acc-1", "deepseek/deepseek-v4-pro", schedulerPremiumSession("deepseek/deepseek-v4-pro", 5, 2, now.Add(time.Hour)), state)

	decision, err := s.Schedule(context.Background(), channels.SessionScheduleRequest{
		SelectionKey: "freebuff|deepseek/deepseek-v4-pro",
		Accounts: []channels.AccountCandidate{
			schedulerCandidate("acc-2", 100),
			schedulerCandidate("acc-1", 50),
		},
		Now: now,
	})
	if err != nil {
		t.Fatalf("schedule: %v", err)
	}
	if len(decision.PreferredAccountIDs) < 2 || decision.PreferredAccountIDs[0] != "acc-1" {
		t.Fatalf("preferred accounts = %+v, want touched account first", decision.PreferredAccountIDs)
	}
	if state[statePremiumTouched] != true || state[statePremiumRemaining] != 3 {
		t.Fatalf("decorated state = %+v, want touched premium remaining", state)
	}
}

func TestPremiumSchedulerBurstStartsAfterQueuePressure(t *testing.T) {
	s := newPremiumScheduler(SchedulerConfig{
		PremiumCoreRatio:            0.25,
		PremiumMaxRatio:             0.75,
		UnlimitedReserveRatio:       0,
		UnlimitedMinReserveAccounts: 0,
		PremiumBurstQueueThreshold:  2,
		PremiumQueueTimeout:         80 * time.Millisecond,
	})
	now := time.Now()
	req := channels.SessionScheduleRequest{
		SelectionKey: "freebuff|deepseek/deepseek-v4-pro",
		Accounts: []channels.AccountCandidate{
			schedulerCandidate("acc-1", 100),
			schedulerCandidate("acc-2", 90),
			schedulerCandidate("acc-3", 80),
			schedulerCandidate("acc-4", 70),
		},
		Sessions: []channels.SessionCandidate{
			schedulerSession("sess-1", "acc-1", "deepseek/deepseek-v4-pro", now.Add(time.Hour)),
		},
		Now: now,
	}

	first, err := s.Schedule(context.Background(), req)
	if err != nil {
		t.Fatalf("first schedule: %v", err)
	}
	if first.Action != channels.SessionScheduleWait || first.Reason != "premium_queue_reuse" {
		t.Fatalf("first decision = %+v, want queue reuse wait", first)
	}

	start := time.Now()
	second, err := s.Schedule(context.Background(), req)
	if err != nil {
		t.Fatalf("second schedule: %v", err)
	}
	if elapsed := time.Since(start); elapsed > 50*time.Millisecond {
		t.Fatalf("second schedule waited %s, want immediate burst after queue pressure", elapsed)
	}
	if second.Reason != "premium_burst_queue_threshold" {
		t.Fatalf("second reason = %q, want premium_burst_queue_threshold", second.Reason)
	}
	if second.Action != channels.SessionScheduleCreate {
		t.Fatalf("second action = %q, want create", second.Action)
	}
	if first.Finish == nil {
		t.Fatalf("first finish is nil, want queue release callback")
	}
	first.Finish()
}

func TestPremiumSchedulerRejectsAtMaxCapacity(t *testing.T) {
	s := newPremiumScheduler(SchedulerConfig{
		PremiumCoreRatio:            1,
		PremiumMaxRatio:             1,
		UnlimitedReserveRatio:       0,
		UnlimitedMinReserveAccounts: 0,
		PremiumBurstQueueThreshold:  1,
		PremiumQueueTimeout:         time.Millisecond,
	})
	now := time.Now()
	decision, err := s.Schedule(context.Background(), channels.SessionScheduleRequest{
		SelectionKey: "freebuff|deepseek/deepseek-v4-pro",
		Accounts: []channels.AccountCandidate{
			schedulerCandidate("acc-1", 100),
		},
		Sessions: []channels.SessionCandidate{
			schedulerSession("sess-1", "acc-1", "deepseek/deepseek-v4-pro", now.Add(time.Hour)),
		},
		Now: now,
	})
	if err != nil {
		t.Fatalf("schedule: %v", err)
	}
	if decision.Action != channels.SessionScheduleWait || decision.WaitTimeout != time.Millisecond {
		t.Fatalf("decision = %+v, want bounded wait at max capacity", decision)
	}
	if decision.Finish == nil {
		t.Fatalf("finish is nil, want queue release callback")
	}
	decision.Finish()
}

func TestPremiumSchedulerPromotesDepletedAccountAfterReset(t *testing.T) {
	s := newPremiumScheduler(SchedulerConfig{
		PremiumCoreRatio:            1,
		PremiumMaxRatio:             1,
		UnlimitedReserveRatio:       0,
		UnlimitedMinReserveAccounts: 0,
		PremiumBurstQueueThreshold:  1,
	})
	now := time.Now()
	s.markPremiumDepleted("acc-1", "deepseek/deepseek-v4-pro", schedulerPremiumSession("deepseek/deepseek-v4-pro", 5, 5, now.Add(-time.Minute)))

	decision, err := s.Schedule(context.Background(), channels.SessionScheduleRequest{
		SelectionKey: "freebuff|deepseek/deepseek-v4-pro",
		Accounts: []channels.AccountCandidate{
			schedulerCandidate("acc-1", 100),
		},
		Now: now,
	})
	if err != nil {
		t.Fatalf("schedule after reset: %v", err)
	}
	if len(decision.PreferredAccountIDs) != 1 || decision.PreferredAccountIDs[0] != "acc-1" {
		t.Fatalf("preferred accounts = %+v, want reset account promoted", decision.PreferredAccountIDs)
	}
	snapshot := s.Snapshot(context.Background(), channels.SchedulerSnapshotRequest{
		Accounts: []channels.AccountCandidate{schedulerCandidate("acc-1", 100)},
		Now:      now,
	})
	if len(snapshot.Accounts) != 1 || snapshot.Accounts[0].PremiumDepleted {
		t.Fatalf("snapshot account = %+v, want promoted out of depleted state", snapshot.Accounts)
	}
}

func TestUnlimitedSchedulerBorrowsFreshPremiumBeforeTouchedPremium(t *testing.T) {
	s := newPremiumScheduler(SchedulerConfig{
		PremiumCoreRatio:            0.5,
		PremiumMaxRatio:             1,
		UnlimitedReserveRatio:       0,
		UnlimitedMinReserveAccounts: 0,
		PremiumBurstQueueThreshold:  1,
	})
	now := time.Now()
	s.observeSession("acc-1", "deepseek/deepseek-v4-pro", schedulerPremiumSession("deepseek/deepseek-v4-pro", 5, 1, now.Add(time.Hour)), channels.State{})

	decision, err := s.Schedule(context.Background(), channels.SessionScheduleRequest{
		SelectionKey: "freebuff|deepseek/deepseek-v4-flash",
		Accounts: []channels.AccountCandidate{
			schedulerCandidate("acc-1", 100),
			schedulerCandidate("acc-2", 50),
		},
		Now: now,
	})
	if err != nil {
		t.Fatalf("schedule unlimited: %v", err)
	}
	if len(decision.PreferredAccountIDs) < 2 || decision.PreferredAccountIDs[0] != "acc-2" {
		t.Fatalf("preferred accounts = %+v, want fresh premium account first", decision.PreferredAccountIDs)
	}
}

func TestSchedulerSnapshotSmallPoolWarningAndSessionLifetime(t *testing.T) {
	s := newPremiumScheduler(SchedulerConfig{
		PremiumCoreRatio:            1,
		PremiumMaxRatio:             1,
		UnlimitedReserveRatio:       0,
		UnlimitedMinReserveAccounts: 0,
		PremiumBurstQueueThreshold:  1,
	})
	now := time.Now()
	snapshot := s.Snapshot(context.Background(), channels.SchedulerSnapshotRequest{
		Accounts: []channels.AccountCandidate{
			schedulerCandidate("acc-1", 100),
		},
		Sessions: []channels.SessionCandidate{
			schedulerSession("sess-1", "acc-1", "deepseek/deepseek-v4-pro", now.Add(time.Hour)),
		},
		Now: now,
	})
	if snapshot.Limits.MaxPremiumAccounts != 1 || len(snapshot.Warnings) != 1 || snapshot.Warnings[0] != "no_unlimited_reserve" {
		t.Fatalf("snapshot limits/warnings = %+v / %+v", snapshot.Limits, snapshot.Warnings)
	}
	if len(snapshot.Sessions) != 1 || snapshot.Sessions[0].RemainingLifeMS <= 0 {
		t.Fatalf("snapshot sessions = %+v, want positive remaining life", snapshot.Sessions)
	}
}

func schedulerCandidate(id string, priority int) channels.AccountCandidate {
	return channels.AccountCandidate{
		Account:        channels.Account{ID: id, ChannelID: ID, Name: id},
		Priority:       priority,
		Active:         true,
		Eligible:       true,
		MaxSessions:    1,
		QuotaAvailable: true,
	}
}

func schedulerSession(id, accountID, model string, expiresAt time.Time) channels.SessionCandidate {
	return channels.SessionCandidate{
		ID:             id,
		ChannelID:      ID,
		AccountID:      accountID,
		Key:            keyPrefix + model,
		State:          channels.State{stateModel: model},
		ExpiresAtUnix:  expiresAt.Unix(),
		InFlight:       1,
		MaxConcurrency: 1,
		Healthy:        true,
	}
}

func schedulerPremiumSession(model string, limit int, recent float64, resetAt time.Time) upstreamSession {
	return upstreamSession{
		Status:     "active",
		InstanceID: "inst-" + model,
		Model:      model,
		RateLimitsByModel: map[string]upstreamRateLimit{
			model: {
				Model:       model,
				Limit:       limit,
				RecentCount: recent,
				ResetAt:     resetAt.UTC().Format(time.RFC3339Nano),
			},
		},
	}
}
