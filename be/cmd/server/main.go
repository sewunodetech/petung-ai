package main

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"petung/be/internal/app"
)

func main() {
	if err := run(); err != nil {
		slog.Error("server stopped", "error", err)
		os.Exit(1)
	}
}
func run() error {
	c, err := app.LoadConfig()
	if err != nil {
		return err
	}
	backend, err := app.New(c)
	if err != nil {
		return err
	}
	defer backend.Close()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	server := &http.Server{
		Addr: c.Addr, Handler: backend.Handler(),
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second,
		WriteTimeout: c.STTTimeout + time.Duration(max(1, len(c.Providers))*(c.Retries+1))*c.LLMTimeout + 15*time.Second,
		IdleTimeout:  60 * time.Second, MaxHeaderBytes: 16 << 10,
		BaseContext: nil,
	}
	// Cancel request contexts on shutdown so queued work and CLI subprocesses exit.
	server.BaseContext = func(_ net.Listener) context.Context { return ctx }
	done := make(chan error, 1)
	go func() {
		slog.Info("backend listening", "addr", c.Addr, "sttMode", c.STTMode, "llmProviders", len(c.Providers))
		done <- server.ListenAndServe()
	}()
	select {
	case err := <-done:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdown); err != nil {
			server.Close()
			return err
		}
		return nil
	}
}
