package main

import (
	"net/http/httptest"
	"testing"
)

func TestMultipleCORSOrigins(t *testing.T) {
	c := testConfig(t)
	c.Origin = "https://petung-ai.vercel.app, http://localhost:3000"
	s, _ := newTestServer(t, c)
	for _, tc := range []struct {
		origin string
		status int
	}{
		{"https://petung-ai.vercel.app", 204},
		{"http://localhost:3000", 204},
		{"http://localhost:3001", 403},
		{"https://petung-ai.vercel.app.evil.example", 403},
		{"https://evil.example", 403},
	} {
		r := httptest.NewRequest("OPTIONS", "/v1/transcribe", nil)
		r.Header.Set("Origin", tc.origin)
		r.Header.Set("Access-Control-Request-Method", "POST")
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, r)
		if w.Code != tc.status {
			t.Errorf("%s: got %d, want %d", tc.origin, w.Code, tc.status)
		}
		if tc.status == 204 && w.Header().Get("Access-Control-Allow-Origin") != tc.origin {
			t.Errorf("incorrect origin header: %v", w.Header())
		}
		if tc.status == 403 && w.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Error("rejected origin received CORS permission")
		}
	}
}

func TestValidateCORSOrigins(t *testing.T) {
	for _, value := range []string{"http://localhost:3000", "https://petung-ai.vercel.app, http://localhost:3000"} {
		if err := validateOrigins(value); err != nil {
			t.Error(err)
		}
	}
	for _, value := range []string{"", "*", "https://example.com,*", "https://example.com,", "https://example.com/path", "https://user:pass@example.com", "null", "https://example.com?x=1"} {
		if validateOrigins(value) == nil {
			t.Errorf("accepted invalid origins %q", value)
		}
	}
}
