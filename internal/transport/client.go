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
				MaxIdleConns:          100,
				MaxIdleConnsPerHost:   16,
				IdleConnTimeout:       90 * time.Second,
				ResponseHeaderTimeout: 30 * time.Second,
				DisableCompression:    false,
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
	httpReq, cancel, err := buildHTTPRequest(ctx, req)
	if err != nil {
		return nil, err
	}
	if cancel != nil {
		defer cancel()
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

func (c *Client) DoStream(ctx context.Context, req *channels.OutboundRequest) (*channels.OutboundStreamResponse, error) {
	httpReq, cancel, err := buildHTTPRequest(ctx, req)
	if err != nil {
		return nil, err
	}

	streamClient := *c.http
	streamClient.Timeout = 0
	resp, err := streamClient.Do(httpReq)
	if err != nil {
		if cancel != nil {
			cancel()
		}
		return nil, err
	}
	body := resp.Body
	if cancel != nil {
		body = cancelOnCloseReadCloser{ReadCloser: resp.Body, cancel: cancel}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		preview, readErr := io.ReadAll(io.LimitReader(body, int64(c.bodyPreviewBytes)))
		closeErr := body.Close()
		if readErr != nil {
			return nil, readErr
		}
		if closeErr != nil {
			return nil, closeErr
		}
		return &channels.OutboundStreamResponse{
			Status:      resp.StatusCode,
			Headers:     resp.Header,
			Body:        io.NopCloser(bytes.NewReader(preview)),
			BodyPreview: preview,
		}, nil
	}
	return &channels.OutboundStreamResponse{
		Status:  resp.StatusCode,
		Headers: resp.Header,
		Body:    body,
	}, nil
}

type cancelOnCloseReadCloser struct {
	io.ReadCloser
	cancel context.CancelFunc
}

func (r cancelOnCloseReadCloser) Close() error {
	err := r.ReadCloser.Close()
	r.cancel()
	return err
}

func buildHTTPRequest(ctx context.Context, req *channels.OutboundRequest) (*http.Request, context.CancelFunc, error) {
	if req == nil {
		return nil, nil, fmt.Errorf("transport: nil request")
	}
	if req.URL == "" {
		return nil, nil, fmt.Errorf("transport: empty url")
	}
	method := req.Method
	if method == "" {
		method = http.MethodGet
	}
	var body io.Reader
	if len(req.Body) > 0 {
		body = bytes.NewReader(req.Body)
	}
	cancel := context.CancelFunc(nil)
	if req.Timeout > 0 {
		ctx, cancel = context.WithTimeout(ctx, req.Timeout)
	}
	httpReq, err := http.NewRequestWithContext(ctx, method, req.URL, body)
	if err != nil {
		if cancel != nil {
			cancel()
		}
		return nil, nil, err
	}
	if req.Headers != nil {
		httpReq.Header = req.Headers.Clone()
	}
	return httpReq, cancel, nil
}
