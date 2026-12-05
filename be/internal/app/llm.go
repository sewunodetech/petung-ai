package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"time"
)

var errNotConfigured = errors.New("LLM belum dikonfigurasi")
var errBusy = errors.New("antrean penuh, coba lagi")

type message struct {
	Role    string `json:"role"`
	Content any    `json:"content"`
}
type llmClient struct {
	http      *http.Client
	providers []Provider
	slots     chan struct{}
	timeout   time.Duration
	retries   int
}

func newHTTPClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout: timeout,
		// Never forward API credentials or audio to a redirect target.
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse },
		Transport: &http.Transport{
			Proxy:        http.ProxyFromEnvironment,
			DialContext:  (&net.Dialer{Timeout: 5 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
			MaxIdleConns: 8, MaxIdleConnsPerHost: 4, MaxConnsPerHost: 4,
			IdleConnTimeout: 60 * time.Second, TLSHandshakeTimeout: 5 * time.Second,
			ResponseHeaderTimeout: timeout, ForceAttemptHTTP2: true,
		},
	}
}
func newLLM(c Config) *llmClient {
	return &llmClient{http: newHTTPClient(c.LLMTimeout), providers: c.Providers,
		slots: make(chan struct{}, c.LLMConcurrency), timeout: c.LLMTimeout, retries: c.Retries}
}

// Slot acquisition is cancellable; the handler's outer deadline bounds the whole
// provider chain. The per-attempt client timeout also bounds network I/O.
func (l *llmClient) complete(ctx context.Context, messages []message, vision bool, validate func([]byte) error) error {
	if len(l.providers) == 0 {
		return errNotConfigured
	}
	select {
	case l.slots <- struct{}{}:
		defer func() { <-l.slots }()
	case <-ctx.Done():
		return ctx.Err()
	}
	var last error = errNotConfigured
	for _, p := range l.providers {
		if vision && !p.Vision {
			continue
		}
		for attempt := 0; attempt <= l.retries; attempt++ {
			raw, retryable, delay, err := l.attempt(ctx, p, messages)
			if err == nil {
				err = validate(raw)
				if err != nil {
					err = fmt.Errorf("%s: JSON/schema output tidak valid", p.Name)
				}
			}
			if err == nil {
				return nil
			}
			last = err
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if !retryable || attempt == l.retries {
				break
			}
			if delay <= 0 {
				delay = time.Duration(attempt+1) * 300 * time.Millisecond
			}
			// Long Retry-After should go to the fallback, not monopolize this slot.
			if delay > 2*time.Second {
				break
			}
			timer := time.NewTimer(delay)
			select {
			case <-ctx.Done():
				timer.Stop()
				return ctx.Err()
			case <-timer.C:
			}
		}
	}
	return last
}
func (l *llmClient) attempt(ctx context.Context, p Provider, messages []message) ([]byte, bool, time.Duration, error) {
	payload := struct {
		Model          string            `json:"model"`
		Messages       []message         `json:"messages"`
		ResponseFormat map[string]string `json:"response_format"`
		MaxTokens      int               `json:"max_tokens"`
	}{p.Model, messages, map[string]string{"type": "json_object"}, 2048}
	b, err := json.Marshal(payload)
	if err != nil {
		return nil, false, 0, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.URL, bytes.NewReader(b))
	if err != nil {
		return nil, false, 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	if p.Key != "" {
		req.Header.Set("Authorization", "Bearer "+p.Key)
	}
	resp, err := l.http.Do(req)
	// Network errors/timeouts fall back immediately; only 429/5xx are retried.
	if err != nil {
		return nil, false, 0, fmt.Errorf("%s: request gagal", p.Name)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		io.Copy(io.Discard, io.LimitReader(resp.Body, 8192))
		delay := retryAfter(resp.Header.Get("Retry-After"))
		return nil, resp.StatusCode == 429 || resp.StatusCode >= 500, delay, fmt.Errorf("%s: HTTP %d", p.Name, resp.StatusCode)
	}
	body, err := readLimited(resp.Body, 256<<10)
	if err != nil {
		return nil, false, 0, fmt.Errorf("%s: respons terlalu besar/rusak", p.Name)
	}
	var result struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
			FinishReason string `json:"finish_reason"`
		} `json:"choices"`
	}
	if json.Unmarshal(body, &result) != nil || len(result.Choices) == 0 || result.Choices[0].FinishReason == "length" {
		return nil, false, 0, fmt.Errorf("%s: respons completion tidak valid", p.Name)
	}
	content := []byte(result.Choices[0].Message.Content)
	if !json.Valid(content) || len(bytes.TrimSpace(content)) == 0 || bytes.TrimSpace(content)[0] != '{' {
		return nil, false, 0, fmt.Errorf("%s: output bukan JSON object", p.Name)
	}
	return content, false, 0, nil
}
func retryAfter(s string) time.Duration {
	if n, err := strconv.Atoi(s); err == nil {
		if n > 3600 {
			n = 3600
		}
		if n < 0 {
			n = 0
		}
		return time.Duration(n) * time.Second
	}
	if t, err := http.ParseTime(s); err == nil {
		return time.Until(t)
	}
	return 0
}
func readLimited(r io.Reader, n int64) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r, n+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > n {
		return nil, fmt.Errorf("data melebihi batas")
	}
	return b, nil
}
