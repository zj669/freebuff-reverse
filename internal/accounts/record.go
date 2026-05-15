package accounts

import "any-reverse/internal/channels"

type Record struct {
	ID         string         `json:"id"`
	ChannelID  string         `json:"channel_id"`
	Name       string         `json:"name"`
	Credential string         `json:"-"`
	Priority   int            `json:"priority"`
	RPMLimit   int            `json:"rpm_limit"`
	IsActive   bool           `json:"is_active"`
	Metadata   map[string]any `json:"metadata,omitempty"`
	CreatedAt  int64          `json:"created_at"`
	UpdatedAt  int64          `json:"updated_at"`
}

func (r *Record) ToChannel() channels.Account {
	return channels.Account{
		ID:         r.ID,
		ChannelID:  r.ChannelID,
		Name:       r.Name,
		Credential: r.Credential,
		Metadata:   r.Metadata,
	}
}
