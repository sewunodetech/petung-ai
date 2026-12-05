package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

var errBusy = errors.New("antrean penuh, coba lagi")

type transcriber struct {
	c           Config
	queue, slot chan struct{}
	http        *http.Client
}

func newSTT(c Config) *transcriber {
	return &transcriber{c: c, queue: make(chan struct{}, c.STTQueue+1), slot: make(chan struct{}, 1), http: newHTTPClient(c.STTTimeout)}
}
func (s *transcriber) transcribe(ctx context.Context, input, dir string) (string, error) {
	select {
	case s.queue <- struct{}{}:
		defer func() { <-s.queue }()
	default:
		return "", errBusy
	}
	// The timeout includes time spent waiting. Conversion and inference share the
	// same single slot; multiple ffmpeg processes cannot spike RAM before Whisper.
	select {
	case s.slot <- struct{}{}:
		defer func() { <-s.slot }()
	case <-ctx.Done():
		return "", ctx.Err()
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	wav := filepath.Join(dir, "audio.wav")
	if err := runBounded(ctx, s.c.FFmpeg, io.Discard,
		"-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1", "-protocol_whitelist", "file,pipe", "-i", input,
		"-vn", "-t", strconv.Itoa(s.c.AudioSeconds+1), "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", "-threads", "1", "-y", wav); err != nil {
		return "", fmt.Errorf("konversi audio gagal: %w", err)
	}
	// Bound decoded audio too; do not silently truncate a long recording.
	info, err := os.Stat(wav)
	if err != nil {
		return "", err
	}
	if info.Size() > int64(s.c.AudioSeconds)*32000+1024 {
		return "", fmt.Errorf("audio melebihi %d detik", s.c.AudioSeconds)
	}
	if info.Size() <= 44 {
		return "", fmt.Errorf("audio kosong")
	}
	var text string
	if s.c.STTMode == "sidecar" {
		text, err = s.sidecar(ctx, wav)
	} else {
		out := &cappedBuffer{max: 64 << 10}
		err = runBounded(ctx, s.c.WhisperBin, out,
			"-m", s.c.WhisperModel, "-l", s.c.Language, "-t", strconv.Itoa(s.c.Threads), "-nt", "-np", "-f", wav)
		if err == nil && out.overflow {
			err = fmt.Errorf("transkrip terlalu panjang")
		}
		text = out.String()
	}
	if err != nil {
		return "", fmt.Errorf("whisper gagal: %w", err)
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return "", fmt.Errorf("suara tidak terdeteksi")
	}
	return text, nil
}

// Bounded writers keep child diagnostics/output from growing heap without limit.
// Do not surface child stderr (which may contain audio content) to API clients.
type cappedBuffer struct {
	mu       sync.Mutex
	b        bytes.Buffer
	max      int
	overflow bool
}

func (b *cappedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	n := len(p)
	remaining := b.max - b.b.Len()
	if len(p) > remaining {
		b.overflow = true
		p = p[:remaining]
	}
	b.b.Write(p)
	return n, nil
}
func (b *cappedBuffer) String() string { return b.b.String() }
func runBounded(ctx context.Context, binary string, stdout io.Writer, args ...string) error {
	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.Stdout = stdout
	cmd.Stderr = &cappedBuffer{max: 4096}
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		var missing *exec.Error
		if errors.As(err, &missing) || errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("binary %s tidak tersedia", filepath.Base(binary))
		}
		return fmt.Errorf("proses %s gagal", filepath.Base(binary))
	}
	return nil
}
func (s *transcriber) sidecar(ctx context.Context, wav string) (string, error) {
	// Stream multipart to the sidecar instead of copying the WAV into a byte slice.
	pr, pw := io.Pipe()
	mw := multipart.NewWriter(pw)
	done := make(chan struct{})
	go func() {
		defer close(done)
		err := func() error {
			f, err := os.Open(wav)
			if err != nil {
				return err
			}
			defer f.Close()
			part, err := mw.CreateFormFile("file", "audio.wav")
			if err != nil {
				return err
			}
			if _, err = io.Copy(part, f); err != nil {
				return err
			}
			if err = mw.WriteField("response_format", "json"); err != nil {
				return err
			}
			if err = mw.WriteField("language", s.c.Language); err != nil {
				return err
			}
			return mw.Close()
		}()
		pw.CloseWithError(err)
	}()
	defer func() { pr.Close(); <-done }()
	req, err := http.NewRequestWithContext(ctx, "POST", s.c.WhisperURL, pr)
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	resp, err := s.http.Do(req)
	if err != nil {
		return "", fmt.Errorf("sidecar tidak tersedia")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("sidecar HTTP %d", resp.StatusCode)
	}
	b, err := readLimited(resp.Body, 64<<10)
	if err != nil {
		return "", err
	}
	var result struct {
		Text string `json:"text"`
	}
	if err = json.Unmarshal(b, &result); err != nil {
		return "", fmt.Errorf("respons sidecar tidak valid")
	}
	return result.Text, nil
}

func newHTTPClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout: timeout,
		// Never forward audio to a redirect target.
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
