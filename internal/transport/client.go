package transport

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"time"

	"any-reverse/internal/channels"
)

const defaultBodyPreviewBytes = 4096

type Client struct {
	http             *http.Client
	bodyPreviewBytes int
}

type Option func(*Client)

func WithTimeout(d time.Duration) Option {
	return func(c *Client) {
		c.http.Timeout = d
	}
}

func WithBodyPreviewBytes(n int) Option {
	return func(c *Client) {
		if n > 0 {
			c.bodyPreviewBytes = n
		}
	}
}

func WithHTTPClient(h *http.Client) Option {
	return func(c *Client) {
		if h != nil {
			c.http = h
		}
	}
}

func New(opts ...Option) *Client {
	c := &Client{
		http: &http.Client{
			Timeout: 60 * time.Second,
			Transport: &http.Transport{
				MaxIdleConns:        100,
				MaxIdleConnsPerHost: 16,
				IdleConnTimeout:     90 * time.Second,
				DisableCompression:  false,
			},
		},
		bodyPreviewBytes: defaultBodyPreviewBytes,
	}
	for _, o := range opts {
		o(c)
	}
	return c
}

func (c *Client) Do(ctx context.Context, req *channels.OutboundRequest) (*channels.OutboundResponse, error) {
	if req == nil {
		return nil, fmt.Errorf("transport: nil request")
	}
	if req.URL == "" {
		return nil, fmt.Errorf("transport: empty url")
	}
	method := req.Method
	if method == "" {
		method = http.MethodGet
	}
	var body io.Reader
	if len(req.Body) > 0 {
		body = bytes.NewReader(req.Body)
	}
	httpReq, err := http.NewRequestWithContext(ctx, method, req.URL, body)
	if err != nil {
		return nil, err
	}
	if req.Headers != nil {
		httpReq.Header = req.Headers.Clone()
	}
	if req.Timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, req.Timeout)
		defer cancel()
		httpReq = httpReq.WithContext(ctx)
	}

	resp, err := c.http.Do(httpReq)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	bodyBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	preview := bodyBytes
	if len(preview) > c.bodyPreviewBytes {
		preview = preview[:c.bodyPreviewBytes]
	}
	return &channels.OutboundResponse{
		Status:      resp.StatusCode,
		Headers:     resp.Header,
		Body:        bodyBytes,
		BodyPreview: preview,
	}, nil
}
