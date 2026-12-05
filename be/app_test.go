package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func newTestServer(t *testing.T, c Config) (*Server, error) {
	t.Helper()
	s, err := New(c)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	return s, nil
}

func testConfig(t *testing.T) Config {
	t.Helper()
	root := t.TempDir()
	return Config{Origin: "http://localhost:3000", TempDir: filepath.Join(root, "tmp"), STTMode: "cli", Language: "id", Threads: 2, AudioSeconds: 60, MaxRequests: 12, STTQueue: 1, STTTimeout: time.Second}
}
func request(t *testing.T, h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}
func TestSTTQueueCancellation(t *testing.T) {
	c := testConfig(t)
	c.STTQueue = 0
	s := newSTT(c)
	s.slot <- struct{}{}
	ctx, cancel := context.WithCancel(context.Background())
	result := make(chan error, 1)
	go func() { _, err := s.transcribe(ctx, "unused", "unused", ""); result <- err }()
	deadline := time.After(time.Second)
	for len(s.queue) == 0 {
		select {
		case <-deadline:
			t.Fatal("request did not enter queue")
		default:
			time.Sleep(time.Millisecond)
		}
	}
	if _, err := s.transcribe(context.Background(), "unused", "unused", ""); !errors.Is(err, errBusy) {
		t.Fatalf("expected full queue: %v", err)
	}
	cancel()
	if err := <-result; !errors.Is(err, context.Canceled) {
		t.Fatalf("not canceled: %v", err)
	}
	if len(s.queue) != 0 {
		t.Fatal("leaked queue slot")
	}
	<-s.slot
}
func executable(t *testing.T, name, body string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, []byte("#!/bin/sh\nset -eu\n"+body), 0700); err != nil {
		t.Fatal(err)
	}
	return path
}
func audioRequest(t *testing.T, path string) *http.Request {
	t.Helper()
	var body bytes.Buffer
	m := multipart.NewWriter(&body)
	p, _ := m.CreateFormFile("audio", "audio.webm")
	io.WriteString(p, "fake audio bytes")
	m.Close()
	r := httptest.NewRequest("POST", path, &body)
	r.Header.Set("Content-Type", m.FormDataContentType())
	return r
}
func TestTranscribeAndCleanup(t *testing.T) {
	c := testConfig(t)
	c.FFmpeg = executable(t, "ffmpeg", `for arg do out="$arg"; done
head -c 640 /dev/zero > "$out"
`)
	c.WhisperBin = executable(t, "whisper-cli", "printf 'nasi dua\\n'\n")
	for _, failure := range []bool{false, true} {
		if failure {
			c.WhisperBin = "/missing/whisper-cli"
		}
		s, _ := newTestServer(t, c)
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, audioRequest(t, "/v1/transcribe"))
		if failure {
			if w.Code != 502 {
				t.Fatalf("expected failed binary status: %d %s", w.Code, w.Body)
			}
		} else {
			var out map[string]string
			if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
				t.Fatal(err)
			}
			if w.Code != 200 || out["text"] != "nasi dua" || out["language"] != "id-ID" {
				t.Fatalf("unexpected transcript: %d %s", w.Code, w.Body)
			}
		}
		entries, err := os.ReadDir(c.TempDir)
		if err != nil || len(entries) != 0 {
			t.Fatalf("temporary upload leaked: %v %v", entries, err)
		}
		if len(s.stt.queue) != 0 || len(s.stt.slot) != 0 {
			t.Fatal("STT slot leaked")
		}
	}
}

func TestDecoderFailures(t *testing.T) {
	for _, tc := range []struct {
		name, decoder string
		status        int
	}{
		{"invalid recording", "printf 'private-input: Invalid data found when processing input\\n' >&2\nexit 1\n", 400},
		{"empty decoded audio", "for arg do out=\"$arg\"; done\nhead -c 44 /dev/zero > \"$out\"\n", 400},
		{"decoder infrastructure failure", "printf 'Permission denied: private-input\\n' >&2\nexit 1\n", 502},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := testConfig(t)
			c.FFmpeg = executable(t, "ffmpeg", tc.decoder)
			c.WhisperBin = executable(t, "whisper-cli", "echo 'SHOULD NOT RUN'\n")
			s, _ := newTestServer(t, c)
			w := httptest.NewRecorder()
			s.Handler().ServeHTTP(w, audioRequest(t, "/v1/transcribe"))
			if w.Code != tc.status || strings.Contains(w.Body.String(), "private-input") || strings.Contains(w.Body.String(), "SHOULD NOT RUN") {
				t.Fatalf("unexpected decoder response: %d %s", w.Code, w.Body)
			}
			entries, err := os.ReadDir(c.TempDir)
			if err != nil || len(entries) != 0 || len(s.stt.queue) != 0 || len(s.stt.slot) != 0 {
				t.Fatalf("decoder failure leaked files or slots: %v %v", entries, err)
			}
		})
	}
}

func TestProcessDiagnostics(t *testing.T) {
	err := runBounded(context.Background(), executable(t, "ffmpeg", "printf 'decoder detail' >&2\nexit 1\n"), io.Discard)
	var p *processError
	if !errors.As(err, &p) || p.diagnostic != "decoder detail" || strings.Contains(err.Error(), "decoder detail") {
		t.Fatalf("diagnostic lost or exposed in public error: %v", err)
	}
}

func TestSidecarMultipart(t *testing.T) {
	sidecar := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseMultipartForm(1024); err != nil {
			t.Error(err)
			return
		}
		defer r.MultipartForm.RemoveAll()
		f, _, err := r.FormFile("file")
		if err != nil {
			t.Error(err)
			return
		}
		defer f.Close()
		b, _ := io.ReadAll(f)
		if string(b) != "wav" || r.FormValue("language") != "id" || r.FormValue("response_format") != "json" {
			t.Error("incorrect sidecar request")
		}
		io.WriteString(w, `{"text":"nasi dua"}`)
	}))
	defer sidecar.Close()
	c := testConfig(t)
	c.WhisperURL = sidecar.URL
	path := filepath.Join(t.TempDir(), "audio.wav")
	os.WriteFile(path, []byte("wav"), 0600)
	text, err := newSTT(c).sidecar(context.Background(), path, "")
	if err != nil || text != "nasi dua" {
		t.Fatalf("%q %v", text, err)
	}
}

func TestAdaptiveAudioContext(t *testing.T) {
	for _, tc := range []struct{ seconds, want int }{
		{0, 384}, {3, 384}, {4, 384}, {6, 512}, {10, 640}, {27, 1500}, {30, 1500}, {60, 1500},
	} {
		got := audioContext(int64(tc.seconds)*32000 + 44)
		if got != tc.want || (tc.seconds < 28 && got*640 < tc.seconds*32000) {
			t.Errorf("%ds: context = %d, want %d", tc.seconds, got, tc.want)
		}
	}
}

func TestSidecarAdaptiveContext(t *testing.T) {
	for _, enabled := range []bool{false, true} {
		t.Run(strconv.FormatBool(enabled), func(t *testing.T) {
			sidecar := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if err := r.ParseMultipartForm(1 << 20); err != nil {
					t.Error(err)
					return
				}
				defer r.MultipartForm.RemoveAll()
				want := ""
				if enabled {
					want = "384"
				}
				if r.FormValue("audio_ctx") != want {
					t.Errorf("audio_ctx = %q, want %q", r.FormValue("audio_ctx"), want)
				}
				io.WriteString(w, `{"text":"nasi dua"}`)
			}))
			defer sidecar.Close()
			c := testConfig(t)
			c.AdaptiveContext, c.WhisperURL = enabled, sidecar.URL
			path := filepath.Join(t.TempDir(), "audio.wav")
			if err := os.WriteFile(path, make([]byte, 3*32000+44), 0600); err != nil {
				t.Fatal(err)
			}
			if _, err := newSTT(c).sidecar(context.Background(), path, ""); err != nil {
				t.Fatal(err)
			}
		})
	}
}
func TestOnlyTranscriptionAPI(t *testing.T) {
	s, _ := newTestServer(t, testConfig(t))
	for _, tc := range []struct{ method, path string }{
		{"GET", "/v1/menu"}, {"POST", "/v1/voice/parse"},
		{"POST", "/v1/orders/parse"}, {"POST", "/v1/receipts/parse"},
		{"GET", "/v1/transactions"}, {"POST", "/v1/transactions"},
		{"PATCH", "/v1/transactions/old"}, {"DELETE", "/v1/transactions/old"},
		{"GET", "/v1/summary"},
	} {
		w := request(t, s.Handler(), tc.method, tc.path, "")
		if w.Code != 404 {
			t.Errorf("%s %s: %d", tc.method, tc.path, w.Code)
		}
	}
	if w := request(t, s.Handler(), "POST", "/v1/transcribe", "{}"); w.Code != 400 {
		t.Fatalf("expected invalid upload: %d %s", w.Code, w.Body)
	}
}

func TestCORSPreflight(t *testing.T) {
	c := testConfig(t)
	s, _ := newTestServer(t, c)
	r := httptest.NewRequest("OPTIONS", "/v1/transcribe", nil)
	r.Header.Set("Origin", c.Origin)
	r.Header.Set("Access-Control-Request-Method", "POST")
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, r)
	if w.Code != 204 || w.Header().Get("Access-Control-Allow-Origin") != c.Origin || w.Header().Get("Access-Control-Allow-Methods") != "GET, POST, OPTIONS" {
		t.Fatalf("CORS preflight failed: %d %v", w.Code, w.Header())
	}
}

func TestConfigIgnoresRemovedFeatures(t *testing.T) {
	t.Setenv("LLM_URL", "invalid")
	t.Setenv("LLM_RETRIES", "invalid")
	t.Setenv("DATA_DIR", "/unused")
	t.Setenv("STT_MODE", "cli")
	c, err := LoadConfig()
	if err != nil {
		t.Fatal(err)
	}
	if c.STTTimeout <= 0 {
		t.Fatal("missing STT deadline")
	}
}

func TestDocsRoutesAndSpecification(t *testing.T) {
	s, err := newTestServer(t, testConfig(t))
	if err != nil {
		t.Fatal(err)
	}
	h := s.Handler()
	root := request(t, h, "GET", "/", "")
	if root.Code != http.StatusTemporaryRedirect || root.Header().Get("Location") != "/docs" {
		t.Fatalf("root redirect: %d %s", root.Code, root.Body)
	}
	for _, path := range []string{"/docs", "/docs/", "/docs/swagger-ui.css", "/docs/swagger-ui-bundle.js", "/docs/init.js"} {
		w := request(t, h, "GET", path, "")
		if w.Code != 200 {
			t.Fatalf("%s: %d", path, w.Code)
		}
		if path == "/docs" && !strings.Contains(w.Body.String(), "/docs/init.js") {
			t.Fatal("missing UI initializer")
		}
	}
	w := request(t, h, "GET", "/openapi.json", "")
	if w.Code != 200 || !strings.HasPrefix(w.Header().Get("Content-Type"), "application/json") {
		t.Fatalf("spec response: %d %v", w.Code, w.Header())
	}
	var spec map[string]any
	if err = json.Unmarshal(w.Body.Bytes(), &spec); err != nil {
		t.Fatal(err)
	}
	if spec["openapi"] != "3.0.3" {
		t.Fatal("unexpected OpenAPI version")
	}
	paths := spec["paths"].(map[string]any)
	expected := map[string][]string{
		"/healthz": {"get"}, "/v1/transcribe": {"post"},
	}
	if len(paths) != len(expected) {
		t.Fatalf("unexpected documented paths: %v", paths)
	}
	ids := map[string]bool{}
	for path, methods := range expected {
		item, ok := paths[path].(map[string]any)
		if !ok {
			t.Fatalf("missing path %s", path)
		}
		for _, method := range methods {
			op, ok := item[method].(map[string]any)
			if !ok {
				t.Fatalf("missing %s %s", method, path)
			}
			id, ok := op["operationId"].(string)
			if !ok || id == "" || ids[id] {
				t.Fatalf("missing/duplicate operationId: %v", op)
			}
			ids[id] = true
		}
	}
	// Catch dangling component references before serving the spec to Swagger/Postman.
	var checkRefs func(any)
	checkRefs = func(v any) {
		switch value := v.(type) {
		case map[string]any:
			if raw, ok := value["$ref"].(string); ok {
				if !strings.HasPrefix(raw, "#/") {
					t.Fatalf("unexpected external schema ref: %s", raw)
				}
				var target any = spec
				for _, part := range strings.Split(strings.TrimPrefix(raw, "#/"), "/") {
					m, ok := target.(map[string]any)
					if !ok {
						t.Fatalf("broken ref: %s", raw)
					}
					target, ok = m[part]
					if !ok {
						t.Fatalf("missing ref: %s", raw)
					}
				}
			}
			for _, child := range value {
				checkRefs(child)
			}
		case []any:
			for _, child := range value {
				checkRefs(child)
			}
		}
	}
	checkRefs(spec)
	for _, tc := range []struct{ path, field string }{{"/v1/transcribe", "audio"}} {
		op := paths[tc.path].(map[string]any)["post"].(map[string]any)
		content := op["requestBody"].(map[string]any)["content"].(map[string]any)
		schema := content["multipart/form-data"].(map[string]any)["schema"].(map[string]any)
		field := schema["properties"].(map[string]any)[tc.field].(map[string]any)
		if field["format"] != "binary" {
			t.Fatalf("missing file picker for %s", tc.path)
		}
	}
	unknown := request(t, h, "GET", "/no-such-endpoint", "")
	if unknown.Code != 404 {
		t.Fatal("unknown endpoint no longer 404")
	}
}

func TestSwaggerSameOriginPOST(t *testing.T) {
	s, _ := newTestServer(t, testConfig(t))
	h := s.Handler()
	for _, tc := range []struct {
		origin string
		tls    bool
		status int
	}{
		{"http://127.0.0.1:8000", false, 400},
		{"http://localhost:3000", false, 400},
		{"https://127.0.0.1:8000", true, 400},
		{"https://127.0.0.1:8000", false, 403},
		{"http://127.0.0.1:8001", false, 403},
		{"http://127.0.0.1:8000.evil.example", false, 403},
		{"https://evil.example", false, 403},
	} {
		t.Run(tc.origin, func(t *testing.T) {
			r := httptest.NewRequest("POST", "http://127.0.0.1:8000/v1/transcribe", strings.NewReader(`{}`))
			r.Header.Set("Origin", tc.origin)
			r.Header.Set("Content-Type", "application/json")
			if tc.tls {
				r.TLS = &tls.ConnectionState{}
			}
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			if w.Code != tc.status {
				t.Fatalf("got %d, want %d: %s", w.Code, tc.status, w.Body)
			}
			if tc.status == 400 && w.Header().Get("Access-Control-Allow-Origin") != tc.origin {
				t.Fatal("incorrect allowed origin")
			}
		})
	}
}
