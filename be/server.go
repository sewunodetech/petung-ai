package main

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

type Server struct {
	c        Config
	stt      *transcriber
	requests chan struct{}
}

func New(c Config) (*Server, error) {
	if err := os.MkdirAll(c.TempDir, 0700); err != nil {
		return nil, err
	}
	return &Server{c: c, stt: newSTT(c), requests: make(chan struct{}, c.MaxRequests)}, nil
}

func (s *Server) Close() error {
	s.stt.http.CloseIdleConnections()
	return nil
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	registerDocs(mux)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]any{"status": "ok", "sttMode": s.c.STTMode})
	})
	mux.HandleFunc("POST /v1/transcribe", s.transcribe)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { fail(w, 404, "endpoint tidak ditemukan") })
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		if origin := r.Header.Get("Origin"); origin != "" {
			w.Header().Add("Vary", "Origin")
			// Swagger executes on the API's own origin, while the frontend has
			// a separately configured origin. Match the full scheme and host.
			scheme := "http"
			if r.TLS != nil {
				scheme = "https"
			}
			if !configuredOriginAllowed(s.c.Origin, origin) && origin != scheme+"://"+r.Host {
				fail(w, 403, "origin tidak diizinkan")
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		}
		if r.Method == "OPTIONS" {
			w.WriteHeader(204)
			return
		}
		select {
		case s.requests <- struct{}{}:
			defer func() { <-s.requests }()
		default:
			w.Header().Set("Retry-After", "2")
			fail(w, 503, errBusy.Error())
			return
		}
		mux.ServeHTTP(w, r)
	})
}
func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
func (s *Server) transcribeError(w http.ResponseWriter, err error) {
	var conversion *conversionError
	if errors.As(err, &conversion) {
		var process *processError
		if errors.As(err, &process) {
			slog.Warn("Audio conversion failed", "error", err, "decoder", process.diagnostic)
		}
	}
	switch {
	case errors.Is(err, errInvalidAudio), conversion != nil && invalidAudio(err):
		fail(w, 400, errInvalidAudio.Error())
	case errors.Is(err, errBusy):
		w.Header().Set("Retry-After", "2")
		fail(w, 503, err.Error())
	case errors.Is(err, context.DeadlineExceeded):
		fail(w, 504, "batas waktu pemrosesan terlewati")
	case errors.Is(err, context.Canceled):
		fail(w, 408, "request dibatalkan")
	default:
		slog.Warn("Transcription failed", "error", err)
		fail(w, 502, "transkripsi gagal; periksa konfigurasi dan log backend")
	}
}

// Stream uploads to a private disk directory; never ParseMultipartForm into RAM.
func (s *Server) upload(w http.ResponseWriter, r *http.Request, field string, limit int64) (string, string, string, error) {
	r.Body = http.MaxBytesReader(w, r.Body, limit+(64<<10))
	mr, err := r.MultipartReader()
	if err != nil {
		return "", "", "", fmt.Errorf("gunakan multipart/form-data")
	}
	dir, err := os.MkdirTemp(s.c.TempDir, "upload-*")
	if err != nil {
		return "", "", "", err
	}
	ok := false
	defer func() {
		if !ok {
			os.RemoveAll(dir)
		}
	}()
	path := ""
	prompt := ""
	parts := 0
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			return "", "", "", fmt.Errorf("upload terlalu besar/rusak")
		}
		parts++
		if parts > 8 {
			part.Close()
			return "", "", "", fmt.Errorf("terlalu banyak field upload")
		}
		if part.FormName() == "prompt" {
			raw, readErr := io.ReadAll(io.LimitReader(part, 600))
			part.Close()
			if readErr != nil {
				return "", "", "", readErr
			}
			prompt = strings.TrimSpace(strings.Map(func(r rune) rune {
				if r == '\r' || r == '\n' || r == '\t' {
					return ' '
				}
				if r < 32 {
					return -1
				}
				return r
			}, string(raw)))
			continue
		}
		if part.FormName() != field {
			_, err = io.Copy(io.Discard, part)
			part.Close()
			if err != nil {
				return "", "", "", err
			}
			continue
		}
		if path != "" {
			part.Close()
			return "", "", "", fmt.Errorf("field %s duplikat", field)
		}
		path = filepath.Join(dir, "input")
		f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			part.Close()
			return "", "", "", err
		}
		n, copyErr := io.Copy(f, io.LimitReader(part, limit+1))
		closeErr := f.Close()
		part.Close()
		if copyErr != nil || closeErr != nil || n > limit || n == 0 {
			return "", "", "", fmt.Errorf("file kosong, terlalu besar, atau gagal disimpan")
		}
	}
	if path == "" {
		return "", "", "", fmt.Errorf("field %s wajib diisi", field)
	}
	ok = true
	return path, dir, prompt, nil
}
func (s *Server) transcribe(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), s.c.STTTimeout)
	defer cancel()
	path, dir, prompt, err := s.upload(w, r, "audio", 8<<20)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	defer os.RemoveAll(dir)
	text, err := s.stt.transcribe(ctx, path, dir, prompt)
	if err != nil {
		s.transcribeError(w, err)
		return
	}
	language := s.c.Language
	if language == "id" {
		language = "id-ID"
	}
	writeJSON(w, 200, map[string]string{"text": text, "language": language})
}

// Swagger UI 5.36.0 static distribution, Apache-2.0. See apidocs/LICENSE.
// The spec and UI are embedded once; no SDK, generator, or extra server process.
//
//go:embed apidocs
var docsFiles embed.FS

func registerDocs(mux *http.ServeMux) {
	root, err := fs.Sub(docsFiles, "apidocs")
	if err != nil {
		panic(err)
	} // Embedded directory is verified at build time.
	files := http.FileServerFS(root)
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/docs", http.StatusTemporaryRedirect)
	})
	mux.HandleFunc("GET /docs", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFileFS(w, r, root, "index.html")
	})
	mux.Handle("GET /docs/", http.StripPrefix("/docs/", files))
	mux.HandleFunc("GET /openapi.json", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFileFS(w, r, root, "openapi.json")
	})
}
