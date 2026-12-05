package app

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func legacyTransaction(t *testing.T, dir, id string) Transaction {
	t.Helper()
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	tx := Transaction{ID: id, Type: "sale", At: time.Date(2026, 12, 5, 12, 0, 0, 0, time.FixedZone("WIB", 7*3600)), Items: []LineItem{{MenuID: "nasi", Name: "Harga lama", Qty: 2, Price: 4000}}, Total: 8000, Source: "manual"}
	raw, err := json.Marshal(tx)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, id+".json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
	return tx
}

func TestSQLiteLegacyMigrationAndRestart(t *testing.T) {
	c := testConfig(t)
	old := legacyTransaction(t, c.DataDir, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
	s, _ := newTestServer(t, c)
	rows, err := s.store.list(time.Time{}, time.Time{}, "")
	if err != nil || len(rows) != 1 || rows[0].Total != 8000 || rows[0].Items[0].Price != 4000 {
		t.Fatalf("historical values lost: %+v %v", rows, err)
	}
	if _, err = os.Stat(filepath.Join(c.DataDir, old.ID+".json")); err != nil {
		t.Fatal("legacy backup lost", err)
	}
	header, err := os.ReadFile(filepath.Join(c.DataDir, "petung.db"))
	if err != nil || string(header[:16]) != "SQLite format 3\x00" {
		t.Fatal("missing SQLite database", err)
	}
	var mode string
	if err = s.store.db.QueryRow("PRAGMA journal_mode").Scan(&mode); err != nil || mode != "wal" {
		t.Fatalf("journal mode: %s %v", mode, err)
	}
	if err = s.store.remove(old.ID); err != nil {
		t.Fatal(err)
	}
	reopened, _ := newTestServer(t, c)
	rows, err = reopened.store.list(time.Time{}, time.Time{}, "")
	if err != nil || len(rows) != 0 {
		t.Fatalf("deleted transaction resurrected: %+v %v", rows, err)
	}
}

func TestSQLiteMigrationRollbackAndRetry(t *testing.T) {
	c := testConfig(t)
	legacyTransaction(t, c.DataDir, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
	bad := filepath.Join(c.DataDir, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.json")
	if err := os.WriteFile(bad, []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	if server, err := New(c); err == nil {
		server.Close()
		t.Fatal("corrupt import succeeded")
	}
	if err := os.Remove(bad); err != nil {
		t.Fatal(err)
	}
	s, _ := newTestServer(t, c)
	rows, err := s.store.list(time.Time{}, time.Time{}, "")
	if err != nil || len(rows) != 1 {
		t.Fatalf("retry: %+v %v", rows, err)
	}
}

func TestSQLiteDateFiltersAndConcurrentPatch(t *testing.T) {
	c := testConfig(t)
	s, _ := newTestServer(t, c)
	second, _ := newTestServer(t, c)
	at := time.Date(2026, 12, 5, 12, 0, 0, 0, time.FixedZone("WIB", 7*3600))
	base := Transaction{Type: "sale", At: at, Items: []LineItem{{MenuID: "nasi", Qty: 1}}, Source: "manual"}
	first, err := s.store.create(base, s.menu)
	if err != nil {
		t.Fatal(err)
	}
	base.At = at.UTC().Add(time.Nanosecond)
	later, err := s.store.create(base, s.menu)
	if err != nil {
		t.Fatal(err)
	}
	base.Type = "operasional"
	if _, err = s.store.create(base, s.menu); err != nil {
		t.Fatal(err)
	}
	rows, err := s.store.list(at.UTC(), base.At, "sale")
	if err != nil || len(rows) != 1 || rows[0].ID != first.ID {
		t.Fatalf("inclusive/exclusive bounds: %+v %v", rows, err)
	}
	rows, err = s.store.list(time.Time{}, time.Time{}, "sale")
	if err != nil || len(rows) != 2 || rows[0].ID != later.ID {
		t.Fatalf("fractional ordering: %+v %v", rows, err)
	}
	var wg sync.WaitGroup
	for _, writer := range []*Server{s, second} {
		wg.Add(1)
		go func(writer *Server) {
			defer wg.Done()
			for i := 0; i < 10; i++ {
				field := "note"
				if writer == second {
					field = "transcript"
				}
				_, err := writer.store.patch(first.ID, map[string]json.RawMessage{field: json.RawMessage(`"saved"`)}, writer.menu)
				if err != nil {
					t.Error(err)
				}
			}
		}(writer)
	}
	wg.Wait()
	rows, err = s.store.list(at, at.Add(time.Nanosecond), "sale")
	if err != nil || len(rows) != 1 || rows[0].Note != "saved" || rows[0].Transcript != "saved" {
		t.Fatalf("concurrent updates: %+v %v", rows, err)
	}
	w := request(t, s.Handler(), "GET", "/v1/transactions", "")
	if w.Code != 200 {
		t.Fatalf("API read: %d %s", w.Code, w.Body)
	}
}
