package app

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"time"
)

func (s *Server) listTransactions(w http.ResponseWriter, r *http.Request) {
	var from, to time.Time
	var err error
	if v := r.URL.Query().Get("from"); v != "" {
		from, err = time.Parse(time.RFC3339Nano, v)
		if err != nil {
			fail(w, 400, "from harus ISO 8601")
			return
		}
	}
	if v := r.URL.Query().Get("to"); v != "" {
		to, err = time.Parse(time.RFC3339Nano, v)
		if err != nil {
			fail(w, 400, "to harus ISO 8601")
			return
		}
	}
	if !from.IsZero() && !to.IsZero() && !from.Before(to) {
		fail(w, 400, "from harus sebelum to")
		return
	}
	kind := r.URL.Query().Get("type")
	switch kind {
	case "", "sale", "staff_meal", "belanja_modal", "operasional":
	default:
		fail(w, 400, "type tidak valid")
		return
	}
	all, err := s.store.list(from, to, kind)
	if err != nil {
		s.storeError(w, err)
		return
	}
	writeJSON(w, 200, all)
}
func (s *Server) createTransaction(w http.ResponseWriter, r *http.Request) {
	var tx Transaction
	if err := decodeJSON(w, r, &tx); err != nil {
		fail(w, 400, err.Error())
		return
	}
	if tx.ID != "" {
		fail(w, 400, "id dibuat server")
		return
	}
	if err := tx.validate(s.menu); err != nil {
		fail(w, 400, err.Error())
		return
	}
	tx, err := s.store.create(tx, s.menu)
	if err != nil {
		s.storeError(w, err)
		return
	}
	writeJSON(w, 201, tx)
}
func (s *Server) patchTransaction(w http.ResponseWriter, r *http.Request) {
	var patch map[string]json.RawMessage
	if err := decodeJSON(w, r, &patch); err != nil || len(patch) == 0 {
		fail(w, 400, "patch JSON wajib diisi")
		return
	}
	tx, err := s.store.patch(r.PathValue("id"), patch, s.menu)
	if err != nil {
		if errors.Is(err, errInvalid) {
			fail(w, 400, err.Error())
		} else {
			s.storeError(w, err)
		}
		return
	}
	writeJSON(w, 200, tx)
}
func (s *Server) deleteTransaction(w http.ResponseWriter, r *http.Request) {
	if err := s.store.remove(r.PathValue("id")); err != nil {
		s.storeError(w, err)
		return
	}
	w.WriteHeader(204)
}
func (s *Server) summary(w http.ResponseWriter, r *http.Request) {
	period := r.URL.Query().Get("range")
	if period == "" {
		period = "daily"
	}
	if period != "daily" && period != "weekly" {
		fail(w, 400, "range harus daily/weekly")
		return
	}
	result, err := s.store.summarize(period, time.Now())
	if err != nil {
		s.storeError(w, err)
		return
	}
	writeJSON(w, 200, result)
}
func (s *Server) storeError(w http.ResponseWriter, err error) {
	if errors.Is(err, errTooMany) {
		fail(w, 400, err.Error())
		return
	}
	if errors.Is(err, errNotFound) {
		fail(w, 404, err.Error())
		return
	}
	slog.Error("storage failed", "error", err)
	fail(w, 500, "gagal mengakses data transaksi; periksa log backend")
}
