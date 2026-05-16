package transport

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"any-reverse/internal/channels"
)

func TestClientDoStreamReturnsBeforeBodyCompletes(t *testing.T) {
	headersSent := make(chan struct{})
	releaseBody := make(chan struct{})
	var releaseOnce sync.Once
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		w.(http.Flusher).Flush()
		close(headersSent)
		<-releaseBody
		_, _ = io.WriteString(w, "data: done\n\n")
	}))
	defer server.Close()
	defer func() {
		releaseOnce.Do(func() {
			close(releaseBody)
		})
	}()

	client := New(WithHTTPClient(server.Client()))
	result := make(chan *channels.OutboundStreamResponse, 1)
	errs := make(chan error, 1)
	go func() {
		resp, err := client.DoStream(context.Background(), &channels.OutboundRequest{
			Method: http.MethodPost,
			URL:    server.URL,
		})
		if err != nil {
			errs <- err
			return
		}
		result <- resp
	}()

	select {
	case <-headersSent:
	case <-time.After(time.Second):
		t.Fatal("server did not flush headers")
	}

	var resp *channels.OutboundStreamResponse
	select {
	case err := <-errs:
		t.Fatalf("do stream: %v", err)
	case resp = <-result:
	case <-time.After(time.Second):
		t.Fatal("DoStream did not return after response headers")
	}
	defer resp.Body.Close()

	releaseOnce.Do(func() {
		close(releaseBody)
	})
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read stream body: %v", err)
	}
	if string(body) != "data: done\n\n" {
		t.Fatalf("body = %q", body)
	}
}

func TestClientDoHonorsConfiguredTimeout(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		time.Sleep(50 * time.Millisecond)
		_, _ = io.WriteString(w, "late")
	}))
	defer server.Close()

	client := New(WithHTTPClient(server.Client()), WithTimeout(5*time.Millisecond))
	_, err := client.Do(context.Background(), &channels.OutboundRequest{
		Method: http.MethodGet,
		URL:    server.URL,
	})
	if err == nil {
		t.Fatal("expected configured client timeout error")
	}
}
