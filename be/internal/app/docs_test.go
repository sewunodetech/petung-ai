package app

import (
	"crypto/tls"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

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
		"/healthz": {"get"}, "/v1/menu": {"get"}, "/v1/transcribe": {"post"}, "/v1/voice/parse": {"post"},
		"/v1/orders/parse": {"post"}, "/v1/owner/batches/summarize": {"post"}, "/v1/receipts/parse": {"post"}, "/v1/transactions": {"get", "post"},
		"/v1/transactions/{id}": {"patch", "delete"}, "/v1/summary": {"get"},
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
	for _, tc := range []struct{ path, field string }{{"/v1/transcribe", "audio"}, {"/v1/voice/parse", "audio"}, {"/v1/receipts/parse", "image"}} {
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
		{"http://127.0.0.1:8000", false, 201},
		{"http://localhost:3000", false, 201},
		{"https://127.0.0.1:8000", true, 201},
		{"https://127.0.0.1:8000", false, 403},
		{"http://127.0.0.1:8001", false, 403},
		{"http://127.0.0.1:8000.evil.example", false, 403},
		{"https://evil.example", false, 403},
	} {
		t.Run(tc.origin, func(t *testing.T) {
			r := httptest.NewRequest("POST", "http://127.0.0.1:8000/v1/transactions", strings.NewReader(`{"type":"sale","at":"2026-12-05T12:00:00+07:00","items":[{"menuId":"nasi","name":"Nasi","qty":1,"price":5000}],"source":"manual"}`))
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
			if tc.status == 201 && w.Header().Get("Access-Control-Allow-Origin") != tc.origin {
				t.Fatal("incorrect allowed origin")
			}
		})
	}
}
