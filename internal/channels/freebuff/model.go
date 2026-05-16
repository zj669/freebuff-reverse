package freebuff

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strconv"

	"any-reverse/internal/channels"
)

const defaultModel = "minimax/minimax-m2.7"

var modelAliases = map[string]string{
	"":                         defaultModel,
	"default":                  defaultModel,
	"minimax-m2.7":             "minimax/minimax-m2.7",
	"minimax/minimax-m2.7":     "minimax/minimax-m2.7",
	"minmax2.7":                "minimax/minimax-m2.7",
	"deepseekv4pro":            "deepseek/deepseek-v4-pro",
	"deepseek-v4-pro":          "deepseek/deepseek-v4-pro",
	"deepseek/deepseek-v4-pro": "deepseek/deepseek-v4-pro",
	"kimik2.6":                 "moonshotai/kimi-k2.6",
	"kimi-k2.6":                "moonshotai/kimi-k2.6",
	"moonshotai/kimi-k2.6":     "moonshotai/kimi-k2.6",
}

func CanonicalModel(requested string) string {
	if mapped, ok := modelAliases[requested]; ok {
		return mapped
	}
	return requested
}

func decodeChatBody(raw []byte) (map[string]any, string, bool, error) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var body map[string]any
	if err := dec.Decode(&body); err != nil {
		return nil, "", false, fmt.Errorf("%w: %v", ErrInvalidJSON, err)
	}
	if body == nil {
		body = map[string]any{}
	}
	model, _ := body["model"].(string)
	return body, CanonicalModel(model), boolValue(body["stream"]), nil
}

func buildCodebuffBody(requestBody map[string]any, model, runID, instanceID string, stream bool) map[string]any {
	out := make(map[string]any, len(requestBody)+3)
	for k, v := range requestBody {
		out[k] = v
	}
	out["model"] = model
	out["stream"] = stream
	out["codebuff_metadata"] = map[string]any{
		"freebuff_instance_id": instanceID,
		"run_id":               runID,
		"client_id":            clientID(),
		"cost_mode":            "free",
	}
	out["provider"] = map[string]any{
		"data_collection": "deny",
	}
	return out
}

func boolValue(v any) bool {
	b, ok := v.(bool)
	return ok && b
}

func numberInt(n json.Number) (int, bool) {
	if n == "" {
		return 0, false
	}
	i, err := strconv.Atoi(n.String())
	if err == nil {
		return i, true
	}
	f, err := strconv.ParseFloat(n.String(), 64)
	if err != nil {
		return 0, false
	}
	return int(f), true
}

func sessionState(baseURL string, session upstreamSession) channels.State {
	state := channels.State{
		stateInstanceID: session.InstanceID,
		stateModel:      CanonicalModel(session.Model),
		stateBaseURL:    baseURL,
	}
	if expires := parseExpiresAtUnix(session.ExpiresAt); expires > 0 {
		state[stateExpiresAtUnix] = expires
	}
	return state
}
