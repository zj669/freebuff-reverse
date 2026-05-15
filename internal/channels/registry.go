package channels

import (
	"fmt"
	"sort"
	"sync"
)

type Registry struct {
	mu       sync.RWMutex
	adapters map[string]ChannelAdapter
}

func NewRegistry() *Registry {
	return &Registry{adapters: make(map[string]ChannelAdapter)}
}

func (r *Registry) Register(a ChannelAdapter) error {
	if a == nil {
		return fmt.Errorf("channels: register nil adapter")
	}
	id := a.ID()
	if id == "" {
		return fmt.Errorf("channels: adapter has empty id")
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.adapters[id]; ok {
		return fmt.Errorf("channels: adapter %q already registered", id)
	}
	r.adapters[id] = a
	return nil
}

func (r *Registry) MustRegister(a ChannelAdapter) {
	if err := r.Register(a); err != nil {
		panic(err)
	}
}

func (r *Registry) Get(id string) (ChannelAdapter, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	a, ok := r.adapters[id]
	return a, ok
}

func (r *Registry) List() []ChannelAdapter {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]ChannelAdapter, 0, len(r.adapters))
	for _, a := range r.adapters {
		out = append(out, a)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID() < out[j].ID() })
	return out
}
