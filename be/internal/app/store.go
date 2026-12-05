package app

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"time"

	_ "modernc.org/sqlite"
)

var errNotFound = errors.New("transaksi tidak ditemukan")
var errInvalid = errors.New("data transaksi tidak valid")
var errTooMany = errors.New("hasil terlalu banyak; gunakan filter from/to yang lebih sempit")
var idPattern = regexp.MustCompile(`^[a-f0-9]{32}$`)

// Items retain the API's ordered array representation inside SQLite.
type store struct {
	db *sql.DB
}

func openStore(dir string) (*store, error) {
	path, err := filepath.Abs(filepath.Join(dir, "petung.db"))
	if err != nil {
		return nil, err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err = f.Close(); err != nil {
		return nil, err
	}
	dsn := url.URL{Scheme: "file", Path: path}
	q := url.Values{}
	q.Add("_pragma", "busy_timeout(5000)")
	q.Add("_pragma", "journal_mode(WAL)")
	q.Add("_pragma", "synchronous(FULL)")
	q.Set("_txlock", "immediate")
	dsn.RawQuery = q.Encode()
	db, err := sql.Open("sqlite", dsn.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	s := &store{db: db}
	if err = s.initialize(dir); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

func (s *store) initialize(dir string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	_, err = tx.Exec(`
        CREATE TABLE IF NOT EXISTS transactions (
            id TEXT PRIMARY KEY,
            type TEXT NOT NULL CHECK(type IN ('sale','staff_meal','belanja_modal','operasional')),
            at TEXT NOT NULL,
            at_utc TEXT NOT NULL,
            items TEXT NOT NULL CHECK(json_valid(items) AND json_type(items) = 'array'),
            total INTEGER NOT NULL CHECK(total >= 0),
            source TEXT NOT NULL CHECK(source IN ('kasir','voice','receipt','manual')),
            note TEXT NOT NULL,
            transcript TEXT NOT NULL,
            payment_method TEXT NOT NULL,
            review_status TEXT NOT NULL DEFAULT '',
            unmatched TEXT NOT NULL DEFAULT '[]',
            is_demo INTEGER NOT NULL DEFAULT 0,
            batch_id TEXT NOT NULL DEFAULT '',
            batch_summary TEXT NOT NULL DEFAULT '',
            catalog TEXT NOT NULL DEFAULT '[]'
        );
        CREATE INDEX IF NOT EXISTS transactions_at ON transactions(at_utc);
        CREATE INDEX IF NOT EXISTS transactions_type_at ON transactions(type, at_utc);
        CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY);
    `)
	if err != nil {
		return err
	}
	if err = ensureMetadataColumns(tx); err != nil {
		return err
	}
	var count int
	if err = tx.QueryRow("SELECT count(*) FROM migrations WHERE name = 'legacy_json_v1'").Scan(&count); err != nil {
		return err
	}
	if count == 0 {
		if err = importJSON(tx, dir); err != nil {
			return fmt.Errorf("migrasi transaksi JSON: %w", err)
		}
		if _, err = tx.Exec("INSERT INTO migrations(name) VALUES ('legacy_json_v1')"); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func ensureMetadataColumns(tx *sql.Tx) error {
	rows, err := tx.Query("PRAGMA table_info(transactions)")
	if err != nil {
		return err
	}
	known := map[string]bool{}
	for rows.Next() {
		var cid, notNull, primaryKey int
		var name, kind string
		var defaultValue any
		if err = rows.Scan(&cid, &name, &kind, &notNull, &defaultValue, &primaryKey); err != nil {
			rows.Close()
			return err
		}
		known[name] = true
	}
	if err = rows.Close(); err != nil {
		return err
	}
	columns := []struct{ name, definition string }{
		{"review_status", "review_status TEXT NOT NULL DEFAULT ''"},
		{"unmatched", "unmatched TEXT NOT NULL DEFAULT '[]'"},
		{"is_demo", "is_demo INTEGER NOT NULL DEFAULT 0"},
		{"batch_id", "batch_id TEXT NOT NULL DEFAULT ''"},
		{"batch_summary", "batch_summary TEXT NOT NULL DEFAULT ''"},
		{"catalog", "catalog TEXT NOT NULL DEFAULT '[]'"},
	}
	for _, column := range columns {
		if known[column.name] {
			continue
		}
		if _, err = tx.Exec("ALTER TABLE transactions ADD COLUMN " + column.definition); err != nil {
			return err
		}
	}
	_, err = tx.Exec("CREATE UNIQUE INDEX IF NOT EXISTS transactions_batch_id ON transactions(batch_id) WHERE batch_id <> ''")
	return err
}

// Import and its marker commit together. Retained JSON files are backups and
// cannot resurrect transactions deleted or edited after the first migration.
func importJSON(tx *sql.Tx, dir string) error {
	folder, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer folder.Close()
	for {
		entries, err := folder.ReadDir(64)
		if err != nil && err != io.EOF {
			return err
		}
		for _, entry := range entries {
			name := entry.Name()
			if entry.IsDir() || filepath.Ext(name) != ".json" {
				continue
			}
			id := name[:len(name)-5]
			if !idPattern.MatchString(id) {
				continue
			}
			f, err := os.Open(filepath.Join(dir, name))
			if err != nil {
				return err
			}
			raw, err := readLimited(f, 128<<10)
			f.Close()
			if err != nil {
				return fmt.Errorf("%s: %w", name, err)
			}
			var t Transaction
			if err = json.Unmarshal(raw, &t); err != nil {
				return fmt.Errorf("%s: %w", name, err)
			}
			if t.ID != id || t.At.IsZero() || len(t.Items) == 0 {
				return fmt.Errorf("%s: transaksi lama tidak valid", name)
			}
			// Preserve historical prices and totals, independent of today's menu.
			if err = writeTransaction(tx, t, true); err != nil {
				return fmt.Errorf("%s: %w", name, err)
			}
		}
		if len(entries) == 0 {
			return nil
		}
	}
}

const transactionColumns = "id, type, at, items, total, source, note, transcript, payment_method, review_status, unmatched, is_demo, batch_id, batch_summary, catalog"

func scanTransaction(row interface{ Scan(...any) error }) (Transaction, error) {
	var t Transaction
	var at, items, unmatched, catalog string
	err := row.Scan(&t.ID, &t.Type, &at, &items, &t.Total, &t.Source, &t.Note, &t.Transcript, &t.PaymentMethod,
		&t.ReviewStatus, &unmatched, &t.IsDemo, &t.BatchID, &t.BatchSummary, &catalog)
	if errors.Is(err, sql.ErrNoRows) {
		return t, errNotFound
	}
	if err != nil {
		return t, err
	}
	if t.At, err = time.Parse(time.RFC3339Nano, at); err != nil {
		return t, err
	}
	if err = json.Unmarshal([]byte(items), &t.Items); err != nil {
		return t, err
	}
	if err = json.Unmarshal([]byte(unmatched), &t.Unmatched); err != nil {
		return t, err
	}
	err = json.Unmarshal([]byte(catalog), &t.Catalog)
	return t, err
}

// Fixed precision UTC text sorts correctly across timezones and fractional seconds.
func timeKey(at time.Time) string {
	return at.UTC().Format("2006-01-02T15:04:05.000000000Z")
}

func writeTransaction(tx *sql.Tx, t Transaction, importing bool) error {
	items, err := json.Marshal(t.Items)
	if err != nil {
		return err
	}
	unmatched, err := json.Marshal(t.Unmatched)
	if err != nil {
		return err
	}
	catalog, err := json.Marshal(t.Catalog)
	if err != nil {
		return err
	}
	conflict := `ON CONFLICT(id) DO UPDATE SET type=excluded.type, at=excluded.at,
        at_utc=excluded.at_utc, items=excluded.items, total=excluded.total,
        source=excluded.source, note=excluded.note, transcript=excluded.transcript,
        payment_method=excluded.payment_method, review_status=excluded.review_status,
        unmatched=excluded.unmatched, is_demo=excluded.is_demo, batch_id=excluded.batch_id,
        batch_summary=excluded.batch_summary, catalog=excluded.catalog`
	if importing {
		conflict = "ON CONFLICT(id) DO NOTHING"
	}
	_, err = tx.Exec(`INSERT INTO transactions (`+transactionColumns+`, at_utc)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) `+conflict,
		t.ID, t.Type, t.At.Format(time.RFC3339Nano), string(items), t.Total,
		t.Source, t.Note, t.Transcript, t.PaymentMethod, t.ReviewStatus, string(unmatched), t.IsDemo,
		t.BatchID, t.BatchSummary, string(catalog), timeKey(t.At))
	return err
}

func (s *store) create(t Transaction, menu []MenuItem) (Transaction, error) {
	if err := t.validate(menu); err != nil {
		return t, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return t, err
	}
	defer tx.Rollback()
	if t.BatchID != "" {
		existing, lookupErr := scanTransaction(tx.QueryRow("SELECT "+transactionColumns+" FROM transactions WHERE batch_id = ?", t.BatchID))
		if lookupErr == nil {
			return existing, nil
		}
		if !errors.Is(lookupErr, errNotFound) {
			return t, lookupErr
		}
	}
	var id [16]byte
	if _, err = rand.Read(id[:]); err != nil {
		return t, err
	}
	t.ID = hex.EncodeToString(id[:])
	if err = writeTransaction(tx, t, false); err != nil {
		return t, err
	}
	return t, tx.Commit()
}

func (s *store) patch(id string, patch map[string]json.RawMessage, menu []MenuItem) (Transaction, error) {
	if !idPattern.MatchString(id) {
		return Transaction{}, errNotFound
	}
	tx, err := s.db.Begin()
	if err != nil {
		return Transaction{}, err
	}
	defer tx.Rollback()
	t, err := scanTransaction(tx.QueryRow("SELECT "+transactionColumns+" FROM transactions WHERE id = ?", id))
	if err != nil {
		return t, err
	}
	b, _ := json.Marshal(t)
	var merged map[string]json.RawMessage
	json.Unmarshal(b, &merged)
	for k, v := range patch {
		switch k {
		case "type", "at", "items", "source", "note", "transcript", "paymentMethod", "total", "reviewStatus", "unmatched", "catalog":
		default:
			return t, fmt.Errorf("%w: field patch tidak dikenal: %s", errInvalid, k)
		}
		if string(v) == "null" {
			return t, fmt.Errorf("%w: field tidak boleh null", errInvalid)
		}
		merged[k] = v
	}
	b, err = json.Marshal(merged)
	if err != nil {
		return t, err
	}
	if err = json.Unmarshal(b, &t); err != nil {
		return t, errInvalid
	}
	if err = t.validate(menu); err != nil {
		return t, fmt.Errorf("%w: %v", errInvalid, err)
	}
	if err = writeTransaction(tx, t, false); err != nil {
		return t, err
	}
	return t, tx.Commit()
}

func (s *store) remove(id string) error {
	if !idPattern.MatchString(id) {
		return errNotFound
	}
	result, err := s.db.Exec("DELETE FROM transactions WHERE id = ?", id)
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if count == 0 {
		return errNotFound
	}
	return nil
}

func (s *store) walk(from, to time.Time, kind string, fn func(Transaction) error) error {
	query := "SELECT " + transactionColumns + " FROM transactions WHERE 1=1"
	args := []any{}
	if !from.IsZero() {
		query += " AND at_utc >= ?"
		args = append(args, timeKey(from))
	}
	if !to.IsZero() {
		query += " AND at_utc < ?"
		args = append(args, timeKey(to))
	}
	if kind != "" {
		query += " AND type = ?"
		args = append(args, kind)
	}
	query += " ORDER BY at_utc DESC, id"
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		t, err := scanTransaction(rows)
		if err != nil {
			return err
		}
		if err = fn(t); err != nil {
			return err
		}
	}
	return rows.Err()
}

func (s *store) list(from, to time.Time, kind string) ([]Transaction, error) {
	result := make([]Transaction, 0)
	bytesUsed := 0
	err := s.walk(from, to, kind, func(t Transaction) error {
		bytesUsed += 256 + len(t.Note) + len(t.Transcript) + len(t.Items)*128
		for _, item := range t.Items {
			bytesUsed += len(item.Name) + len(item.MenuID) + len(item.Unit)
		}
		if len(result) >= 5000 || bytesUsed > 2<<20 {
			return errTooMany
		}
		result = append(result, t)
		return nil
	})
	return result, err
}

type amounts struct {
	Revenue     int64 `json:"revenue"`
	Belanja     int64 `json:"belanjaModal"`
	Operasional int64 `json:"operasional"`
	Profit      int64 `json:"profit"`
}
type bucket struct {
	Label string    `json:"label"`
	Start time.Time `json:"start"`
	amounts
}
type totals struct {
	amounts
	SaleCount  int   `json:"saleCount"`
	StaffMeals int64 `json:"staffMeals"`
}
type summary struct {
	Range   string   `json:"range"`
	Buckets []bucket `json:"buckets"`
	Totals  totals   `json:"totals"`
}

func (s *store) summarize(period string, now time.Time) (summary, error) {
	loc := time.FixedZone("WIB", 7*3600)
	n := now.In(loc)
	today := time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, loc)
	result := summary{Range: period, Buckets: make([]bucket, 0)}
	count, step := 7, 1
	if period == "weekly" {
		count, step = 2, 7
	}
	labels := []string{"Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"}
	for i := 0; i < count; i++ {
		start := today.AddDate(0, 0, 1-(count-i)*step)
		label := labels[start.Weekday()]
		if period == "weekly" {
			label = "Minggu lalu"
			if i == 1 {
				label = "Minggu ini"
			}
		}
		result.Buckets = append(result.Buckets, bucket{Label: label, Start: start})
	}
	err := s.walk(result.Buckets[0].Start, today.AddDate(0, 0, 1), "", func(t Transaction) error {
		if t.ReviewStatus == "pending" || t.ReviewStatus == "discarded" || t.IsDemo {
			return nil
		}
		for i := range result.Buckets {
			b := &result.Buckets[i]
			if t.At.Before(b.Start) || !t.At.Before(b.Start.AddDate(0, 0, step)) {
				continue
			}
			switch t.Type {
			case "sale":
				b.Revenue += t.Total
				result.Totals.SaleCount++
			case "belanja_modal":
				b.Belanja += t.Total
			default:
				b.Operasional += t.Total
				if t.Type == "staff_meal" {
					result.Totals.StaffMeals += t.Total
				}
			}
			break
		}
		return nil
	})
	for i := range result.Buckets {
		b := &result.Buckets[i]
		b.Profit = b.Revenue - b.Belanja - b.Operasional
		result.Totals.Revenue += b.Revenue
		result.Totals.Belanja += b.Belanja
		result.Totals.Operasional += b.Operasional
		result.Totals.Profit += b.Profit
	}
	return result, err
}
