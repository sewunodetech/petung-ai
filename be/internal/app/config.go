package app

import (
	"fmt"
	"net/url"
	"os"
	"strconv"
	"time"
)

type Provider struct {
	Name, URL, Key, Model string
	Vision                bool
}
type Config struct {
	Addr, Origin, DataDir, TempDir                                        string
	STTMode, WhisperBin, WhisperModel, WhisperURL, FFmpeg, Language       string
	Threads, AudioSeconds, MaxRequests, STTQueue, LLMConcurrency, Retries int
	STTTimeout, LLMTimeout                                                time.Duration
	Providers                                                             []Provider
}

func LoadConfig() (Config, error) {
	c := Config{
		Addr: env("ADDR", "127.0.0.1:8000"), Origin: env("CORS_ORIGIN", "http://localhost:3000"),
		DataDir: env("DATA_DIR", "./data"), TempDir: env("TEMP_DIR", "./tmp"),
		STTMode: env("STT_MODE", "cli"), WhisperBin: env("WHISPER_BIN", "whisper-cli"),
		WhisperModel: env("WHISPER_MODEL", "./models/ggml-large-v3-turbo-q5_0.bin"),
		WhisperURL:   env("WHISPER_URL", "http://127.0.0.1:8081/inference"),
		FFmpeg:       env("FFMPEG_BIN", "ffmpeg"), Language: env("WHISPER_LANGUAGE", "id"),
	}
	for _, v := range []struct {
		key           string
		target        *int
		def, min, max int
	}{
		{"WHISPER_THREADS", &c.Threads, 2, 1, 16}, {"MAX_AUDIO_SECONDS", &c.AudioSeconds, 60, 1, 300},
		{"MAX_REQUESTS", &c.MaxRequests, 12, 1, 64}, {"STT_QUEUE", &c.STTQueue, 2, 0, 16},
		{"LLM_CONCURRENCY", &c.LLMConcurrency, 4, 1, 16}, {"LLM_RETRIES", &c.Retries, 1, 0, 2},
	} {
		n, err := strconv.Atoi(env(v.key, strconv.Itoa(v.def)))
		if err != nil || n < v.min || n > v.max {
			return c, fmt.Errorf("%s harus %d..%d", v.key, v.min, v.max)
		}
		*v.target = n
	}
	for _, v := range []struct {
		key, def string
		target   *time.Duration
	}{
		{"STT_TIMEOUT", "120s", &c.STTTimeout}, {"LLM_TIMEOUT", "20s", &c.LLMTimeout},
	} {
		d, err := time.ParseDuration(env(v.key, v.def))
		if err != nil || d <= 0 {
			return c, fmt.Errorf("%s harus durasi positif", v.key)
		}
		*v.target = d
	}
	if c.STTMode != "cli" && c.STTMode != "sidecar" {
		return c, fmt.Errorf("STT_MODE harus cli atau sidecar")
	}
	if c.Origin == "*" {
		return c, fmt.Errorf("CORS_ORIGIN harus origin frontend yang spesifik")
	}
	if c.STTMode == "sidecar" {
		if err := validURL(c.WhisperURL); err != nil {
			return c, fmt.Errorf("WHISPER_URL: %w", err)
		}
	}
	for _, prefix := range []string{"LLM", "LLM_FALLBACK"} {
		p := Provider{Name: prefix, URL: os.Getenv(prefix + "_URL"), Key: os.Getenv(prefix + "_API_KEY"), Model: os.Getenv(prefix + "_MODEL")}
		if p.URL == "" && p.Model == "" && p.Key == "" {
			continue
		}
		if p.URL == "" || p.Model == "" {
			return c, fmt.Errorf("%s_URL dan %s_MODEL wajib diisi bersama", prefix, prefix)
		}
		if err := validURL(p.URL); err != nil {
			return c, fmt.Errorf("%s_URL: %w", prefix, err)
		}
		var err error
		p.Vision, err = strconv.ParseBool(env(prefix+"_VISION", "false"))
		if err != nil {
			return c, fmt.Errorf("%s_VISION harus true/false", prefix)
		}
		c.Providers = append(c.Providers, p)
	}
	return c, nil
}
func env(key, fallback string) string {
	if s, ok := os.LookupEnv(key); ok {
		return s
	}
	return fallback
}
func validURL(s string) error {
	u, err := url.Parse(s)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil {
		return fmt.Errorf("URL HTTP(S) tidak valid")
	}
	return nil
}
