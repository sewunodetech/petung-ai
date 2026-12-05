package app

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"sync"
	"time"
)

var errNotFound = errors.New("transaksi tidak ditemukan")
var errInvalid = errors.New("data transaksi tidak valid")
var errTooMany = errors.New("hasil terlalu banyak; gunakan filter from/to yang lebih sempit")
var idPattern = regexp.MustCompile(`^[a-f0-9]{32}$`)

// One record per file, streamed for summary; no transaction history cache in RAM.
// Intended for one backend process and a small warung dataset.
type store struct {
	dir string
	mu  sync.RWMutex
}

func (s *store) read(id string) (Transaction, error) {
	var t Transaction
	if !idPattern.MatchString(id) {
		return t, errNotFound
	}
	f, err := os.Open(filepath.Join(s.dir, id+".json"))
	if errors.Is(err, fs.ErrNotExist) {
		return t, errNotFound
	}
	if err != nil {
		return t, err
	}
	defer f.Close()
	b, err := readLimited(f, 128<<10)
	if err != nil {
		return t, err
	}
	err = json.Unmarshal(b, &t)
	return t, err
}
func (s *store) write(t Transaction) error {
	b, err := json.Marshal(t)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(s.dir, ".tx-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err = f.Chmod(0600); err != nil {
		f.Close()
		return err
	}
	if _, err = f.Write(b); err != nil {
		f.Close()
		return err
	}
	if err = f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	if err = os.Rename(f.Name(), filepath.Join(s.dir, t.ID+".json")); err != nil {
		return err
	}
	d, err := os.Open(s.dir)
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}
func (s *store) create(t Transaction, menu []MenuItem) (Transaction, error) {
	if err := t.validate(menu); err != nil {
		return t, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if t.BatchID != "" {
		var existing Transaction
		err := s.walk(func(candidate Transaction) error {
			if candidate.BatchID == t.BatchID {
				existing = candidate
				return io.EOF
			}
			return nil
		})
		if err != nil && !errors.Is(err, io.EOF) {
			return t, err
		}
		if existing.ID != "" {
			return existing, nil
		}
	}
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return t, err
	}
	t.ID = hex.EncodeToString(id[:])
	return t, s.write(t)
}
func (s *store) patch(id string, patch map[string]json.RawMessage, menu []MenuItem) (Transaction, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	t, err := s.read(id)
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
	return t, s.write(t)
}
func (s *store) remove(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !idPattern.MatchString(id) {
		return errNotFound
	}
	err := os.Remove(filepath.Join(s.dir, id+".json"))
	if errors.Is(err, fs.ErrNotExist) {
		return errNotFound
	}
	return err
}
func (s *store) walk(fn func(Transaction) error) error {
	dir, err := os.Open(s.dir)
	if err != nil {
		return err
	}
	defer dir.Close()
	for {
		entries, err := dir.ReadDir(64)
		if err != nil && err != io.EOF {
			return err
		}
		for _, e := range entries {
			name := e.Name()
			if e.IsDir() || filepath.Ext(name) != ".json" {
				continue
			}
			id := name[:len(name)-5]
			if !idPattern.MatchString(id) {
				continue
			}
			t, err := s.read(id)
			if err != nil {
				return err
			}
			if err = fn(t); err != nil {
				return err
			}
		}
		if len(entries) == 0 {
			return nil
		}
	}
}
func (s *store) list(from, to time.Time, kind string) ([]Transaction, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := make([]Transaction, 0)
	bytesUsed := 0
	err := s.walk(func(t Transaction) error {
		if (!from.IsZero() && t.At.Before(from)) || (!to.IsZero() && !t.At.Before(to)) || (kind != "" && t.Type != kind) {
			return nil
		}
		// Frontend contract has no pagination. Bound responses until that contract expands.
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
	sort.Slice(result, func(i, j int) bool { return result[i].At.After(result[j].At) })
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
	s.mu.RLock()
	defer s.mu.RUnlock()
	err := s.walk(func(t Transaction) error {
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
