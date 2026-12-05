package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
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
	return Config{Origin: "http://localhost:3000", DataDir: filepath.Join(root, "data"), TempDir: filepath.Join(root, "tmp"), STTMode: "cli", Language: "id", Threads: 2, AudioSeconds: 60, MaxRequests: 12, STTQueue: 1, LLMConcurrency: 4, Retries: 1, STTTimeout: time.Second, LLMTimeout: time.Second}
}
func completion(w http.ResponseWriter, content string) {
	json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": content}, "finish_reason": "stop"}}})
}
func request(t *testing.T, h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}
func TestLLMRetryFallbackAndCanonicalPrices(t *testing.T) {
	var primaryCalls, fallbackCalls atomic.Int32
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { primaryCalls.Add(1); w.WriteHeader(429) }))
	defer primary.Close()
	fallback := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fallbackCalls.Add(1)
		if r.Header.Get("Authorization") != "Bearer fallback-secret" {
			t.Error("missing bearer token")
		}
		var payload map[string]json.RawMessage
		json.NewDecoder(r.Body).Decode(&payload)
		if string(payload["response_format"]) != `{"type":"json_object"}` {
			t.Error("missing JSON mode")
		}
		completion(w, `{"kind":"sale","items":[{"menuId":"nasi","qty":2,"price":1,"name":"wrong"}],"unmatched":[]}`)
	}))
	defer fallback.Close()
	c := testConfig(t)
	c.Providers = []Provider{{Name: "primary", URL: primary.URL, Model: "test"}, {Name: "fallback", URL: fallback.URL, Key: "fallback-secret", Model: "test"}}
	s, err := newTestServer(t, c)
	if err != nil {
		t.Fatal(err)
	}
	w := request(t, s.Handler(), "POST", "/v1/orders/parse", `{"text":"nasi dua","context":"kasir"}`)
	if w.Code != 200 {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
	var order Order
	json.Unmarshal(w.Body.Bytes(), &order)
	if order.Items[0].Price != 5000 || order.Items[0].Name != "Nasi Putih" {
		t.Fatalf("untrusted model price: %+v", order)
	}
	if primaryCalls.Load() != 2 || fallbackCalls.Load() != 1 {
		t.Fatalf("unexpected retries: %d/%d", primaryCalls.Load(), fallbackCalls.Load())
	}
}
func TestLLMInvalidSchemaFallback(t *testing.T) {
	for _, bad := range []string{`not JSON`, `{"kind":"sale","items":[{"menuId":"invented","qty":1}],"unmatched":[]}`, `{"kind":"sale","items":null,"unmatched":[]}`} {
		t.Run(bad, func(t *testing.T) {
			p := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { completion(w, bad) }))
			defer p.Close()
			f := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				completion(w, `{"kind":"sale","items":[],"unmatched":["tidak dikenal"]}`)
			}))
			defer f.Close()
			c := testConfig(t)
			c.Providers = []Provider{{Name: "bad", URL: p.URL, Model: "test"}, {Name: "good", URL: f.URL, Model: "test"}}
			s, _ := newTestServer(t, c)
			out, err := s.order(context.Background(), "foo", "kasir")
			if err != nil || len(out.Unmatched) != 1 {
				t.Fatalf("fallback failed: %+v %v", out, err)
			}
		})
	}
}

func TestOwnerBatchUsesConfiguredActiveCatalogAndCanonicalPrice(t *testing.T) {
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		completion(w, `{"summary":"Dua kopi susu terjual.","kind":"sale","items":[{"menuId":"kopi-susu","qty":2,"price":1,"name":"salah"}],"unmatched":[]}`)
	}))
	defer model.Close()
	c := testConfig(t)
	c.Providers = []Provider{{Name: "deepseek-test", URL: model.URL, Model: "deepseek-chat"}}
	s, _ := New(c)
	body := `{"batchId":"batch-stable-123","text":"kopi susu dua","catalog":[{"id":"kopi-susu","name":"Kopi Susu","price":12000,"category":"minuman","aliases":["kopi susu"],"active":true}]}`
	w := request(t, s.Handler(), "POST", "/v1/owner/batches/summarize", body)
	if w.Code != 200 {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
	var result OwnerBatch
	json.Unmarshal(w.Body.Bytes(), &result)
	if result.BatchID != "batch-stable-123" || result.Summary == "" || len(result.Items) != 1 || result.Items[0].Name != "Kopi Susu" || result.Items[0].Price != 12000 {
		t.Fatalf("unvalidated batch result: %+v", result)
	}
}

func TestBatchTransactionCreateIsIdempotent(t *testing.T) {
	c := testConfig(t)
	s, _ := New(c)
	h := s.Handler()
	body := `{"type":"sale","at":"` + time.Now().Format(time.RFC3339) + `","items":[{"menuId":"nasi","name":"Nasi","qty":1,"price":5000}],"source":"voice","batchId":"batch-stable-123","batchSummary":"Nasi terjual","reviewStatus":"pending"}`
	first := request(t, h, "POST", "/v1/transactions", body)
	second := request(t, h, "POST", "/v1/transactions", body)
	if first.Code != 201 || second.Code != 201 {
		t.Fatalf("unexpected status %d/%d", first.Code, second.Code)
	}
	var a, b Transaction
	json.Unmarshal(first.Body.Bytes(), &a)
	json.Unmarshal(second.Body.Bytes(), &b)
	if a.ID == "" || a.ID != b.ID {
		t.Fatalf("duplicate batch created: %q/%q", a.ID, b.ID)
	}
	pendingSummary := request(t, h, "GET", "/v1/summary?range=daily", "")
	var pendingReport summary
	json.Unmarshal(pendingSummary.Body.Bytes(), &pendingReport)
	if pendingReport.Totals.Revenue != 0 {
		t.Fatalf("pending batch entered reconciliation: %+v", pendingReport.Totals)
	}
	confirmed := request(t, h, "PATCH", "/v1/transactions/"+a.ID, `{"reviewStatus":"confirmed"}`)
	if confirmed.Code != http.StatusOK {
		t.Fatalf("confirm batch: %d %s", confirmed.Code, confirmed.Body)
	}
	confirmedSummary := request(t, h, "GET", "/v1/summary?range=daily", "")
	var confirmedReport summary
	json.Unmarshal(confirmedSummary.Body.Bytes(), &confirmedReport)
	if confirmedReport.Totals.Revenue != 5000 {
		t.Fatalf("confirmed batch missing from reconciliation: %+v", confirmedReport.Totals)
	}
}
func TestLLMDeadlineAndConcurrency(t *testing.T) {
	started := make(chan struct{}, 1)
	release := make(chan struct{})
	p := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { started <- struct{}{}; <-release; completion(w, `{}`) }))
	defer p.Close()
	c := testConfig(t)
	c.LLMConcurrency = 1
	c.Providers = []Provider{{Name: "test", URL: p.URL, Model: "test"}}
	l := newLLM(c)
	first := make(chan error, 1)
	go func() { first <- l.complete(context.Background(), nil, false, func([]byte) error { return nil }) }()
	<-started
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if err := l.complete(ctx, nil, false, func([]byte) error { return nil }); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("waiting request not canceled: %v", err)
	}
	close(release)
	if err := <-first; err != nil {
		t.Fatal(err)
	}
}
func TestSTTQueueCancellation(t *testing.T) {
	c := testConfig(t)
	c.STTQueue = 0
	s := newSTT(c)
	s.slot <- struct{}{}
	ctx, cancel := context.WithCancel(context.Background())
	result := make(chan error, 1)
	go func() { _, err := s.transcribe(ctx, "unused", "unused"); result <- err }()
	deadline := time.After(time.Second)
	for len(s.queue) == 0 {
		select {
		case <-deadline:
			t.Fatal("request did not enter queue")
		default:
			time.Sleep(time.Millisecond)
		}
	}
	if _, err := s.transcribe(context.Background(), "unused", "unused"); !errors.Is(err, errBusy) {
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
func TestVoicePipelineReleasesSTTAndCleansFiles(t *testing.T) {
	c := testConfig(t)
	c.FFmpeg = executable(t, "ffmpeg", `for arg do out="$arg"; done
head -c 640 /dev/zero > "$out"
`)
	c.WhisperBin = executable(t, "whisper-cli", "printf 'nasi dua\\n'\n")
	cloudStarted := make(chan struct{}, 1)
	cloudRelease := make(chan struct{})
	cloud := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cloudStarted <- struct{}{}
		<-cloudRelease
		completion(w, `{"kind":"sale","items":[{"menuId":"nasi","qty":2}],"unmatched":[]}`)
	}))
	defer cloud.Close()
	c.Providers = []Provider{{Name: "test", URL: cloud.URL, Model: "test"}}
	s, _ := newTestServer(t, c)
	h := s.Handler()
	done := make(chan *httptest.ResponseRecorder, 1)
	firstRequest := audioRequest(t, "/v1/voice/parse")
	go func() { w := httptest.NewRecorder(); h.ServeHTTP(w, firstRequest); done <- w }()
	select {
	case <-cloudStarted:
	case <-time.After(2 * time.Second):
		close(cloudRelease)
		t.Fatal("cloud not started")
	}
	entries, _ := os.ReadDir(c.TempDir)
	if len(entries) != 0 {
		t.Error("audio still retained during cloud processing")
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, audioRequest(t, "/v1/transcribe"))
	if w.Code != 200 {
		t.Errorf("STT blocked by LLM: %d %s", w.Code, w.Body)
	}
	close(cloudRelease)
	if first := <-done; first.Code != 200 {
		t.Fatalf("pipeline failed: %d %s", first.Code, first.Body)
	}
	entries, _ = os.ReadDir(c.TempDir)
	if len(entries) != 0 {
		t.Fatal("temporary upload leaked")
	}
	c.WhisperBin = "/missing/whisper-cli"
	s2, _ := newTestServer(t, c)
	w = httptest.NewRecorder()
	s2.Handler().ServeHTTP(w, audioRequest(t, "/v1/transcribe"))
	if w.Code != 502 {
		t.Fatalf("expected failed binary status, got %d", w.Code)
	}
	entries, _ = os.ReadDir(c.TempDir)
	if len(entries) != 0 {
		t.Fatal("temporary upload leaked on error")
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
	text, err := newSTT(c).sidecar(context.Background(), path)
	if err != nil || text != "nasi dua" {
		t.Fatalf("%q %v", text, err)
	}
}
func TestTransactionsPersistenceSummaryPatch(t *testing.T) {
	c := testConfig(t)
	s, _ := newTestServer(t, c)
	h := s.Handler()
	date := time.Now().Format(time.RFC3339)
	body := `{"type":"staff_meal","at":"` + date + `","items":[{"menuId":"nasi","name":"bad","qty":2,"price":1}],"total":1,"source":"voice"}`
	w := request(t, h, "POST", "/v1/transactions", body)
	if w.Code != 201 {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
	var tx Transaction
	json.Unmarshal(w.Body.Bytes(), &tx)
	if tx.Total != 10000 {
		t.Fatal("total not server computed")
	}
	second, err := newTestServer(t, c)
	if err != nil {
		t.Fatal(err)
	}
	w = request(t, second.Handler(), "GET", "/v1/transactions", "")
	var list []Transaction
	json.Unmarshal(w.Body.Bytes(), &list)
	if len(list) != 1 || list[0].ID != tx.ID {
		t.Fatal("persistence failed")
	}
	w = request(t, h, "GET", "/v1/summary?range=daily", "")
	var report summary
	json.Unmarshal(w.Body.Bytes(), &report)
	if report.Totals.StaffMeals != 10000 || report.Totals.Operasional != 10000 || report.Totals.Profit != -10000 || report.Totals.Revenue != 0 {
		t.Fatalf("incorrect staff costs: %+v", report)
	}
	w = request(t, h, "PATCH", "/v1/transactions/"+tx.ID, `{"items":[{"menuId":"nasi","name":"Nasi","qty":3,"price":0}]}`)
	json.Unmarshal(w.Body.Bytes(), &tx)
	if w.Code != 200 || tx.Total != 15000 {
		t.Fatalf("patch: %d %s", w.Code, w.Body)
	}
	w = request(t, h, "DELETE", "/v1/transactions/"+tx.ID, "")
	if w.Code != 204 {
		t.Fatal(w.Code)
	}
	w = request(t, h, "PATCH", "/v1/transactions/"+tx.ID, `{"note":"missing"}`)
	if w.Code != 404 {
		t.Fatal(w.Code)
	}
}
func TestValidationAndCORS(t *testing.T) {
	c := testConfig(t)
	s, _ := newTestServer(t, c)
	h := s.Handler()
	for _, tc := range []struct {
		path, body string
		status     int
	}{
		{"/v1/orders/parse", `{"text":"nasi dua","context":"kasir"}`, 503},
		{"/v1/orders/parse", `{"text":"","context":"kasir"}`, 400},
		{"/v1/orders/parse", `{"text":"x","context":"invalid"}`, 400},
		{"/v1/orders/parse", `{"text":"x","context":"kasir"} {}`, 400},
		{"/v1/transactions", `{"type":"fake"}`, 400},
	} {
		w := request(t, h, "POST", tc.path, tc.body)
		if w.Code != tc.status {
			t.Errorf("%s: %d expected %d", tc.path, w.Code, tc.status)
		}
	}
	r := httptest.NewRequest("OPTIONS", "/v1/menu", nil)
	r.Header.Set("Origin", c.Origin)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 204 || w.Header().Get("Access-Control-Allow-Origin") != c.Origin {
		t.Fatal("CORS preflight failed")
	}
	r.Header.Set("Origin", "https://evil.example")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatal("unexpected origin allowed")
	}
}
