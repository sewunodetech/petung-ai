package app

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"time"
)

type MenuItem struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Price    int64    `json:"price"`
	Category string   `json:"category"`
	Aliases  []string `json:"aliases"`
}
type LineItem struct {
	MenuID string  `json:"menuId,omitempty"`
	Name   string  `json:"name"`
	Qty    float64 `json:"qty"`
	Unit   string  `json:"unit,omitempty"`
	Price  int64   `json:"price"`
}
type Transaction struct {
	ID            string     `json:"id"`
	Type          string     `json:"type"`
	At            time.Time  `json:"at"`
	Items         []LineItem `json:"items"`
	Total         int64      `json:"total"`
	Source        string     `json:"source"`
	Note          string     `json:"note,omitempty"`
	Transcript    string     `json:"transcript,omitempty"`
	PaymentMethod string     `json:"paymentMethod,omitempty"`
}
type Order struct {
	Kind      string     `json:"kind"`
	Items     []LineItem `json:"items"`
	Unmatched []string   `json:"unmatched"`
}
type Receipt struct {
	Merchant string     `json:"merchant"`
	Date     string     `json:"date"`
	Items    []LineItem `json:"items"`
	Total    int64      `json:"total"`
}

// JSON seed is embedded: no runtime dependency on the frontend or working directory.
//
//go:embed menu.json
var menuJSON []byte

func loadMenu() ([]MenuItem, error) {
	var m []MenuItem
	err := json.Unmarshal(menuJSON, &m)
	return m, err
}

func normalizeItems(items []LineItem, menu []MenuItem, canonical bool) (int64, error) {
	if len(items) == 0 || len(items) > 100 {
		return 0, fmt.Errorf("items harus berisi 1..100 baris")
	}
	var total float64
	for i := range items {
		item := &items[i]
		if item.MenuID != "" || canonical {
			var found *MenuItem
			for j := range menu {
				if menu[j].ID == item.MenuID {
					found = &menu[j]
					break
				}
			}
			if found == nil {
				return 0, fmt.Errorf("menuId tidak dikenal")
			}
			item.Name, item.Price = found.Name, found.Price
		}
		if strings.TrimSpace(item.Name) == "" || len(item.Name) > 200 || len(item.Unit) > 32 || math.IsNaN(item.Qty) || math.IsInf(item.Qty, 0) || item.Qty <= 0 || item.Qty > 100000 || item.Price < 0 || item.Price > 1000000000 {
			return 0, fmt.Errorf("nama, qty, atau harga item tidak valid")
		}
		total += item.Qty * float64(item.Price)
	}
	if total > 1e12 {
		return 0, fmt.Errorf("total terlalu besar")
	}
	return int64(math.Round(total)), nil
}
func (t *Transaction) validate(menu []MenuItem) error {
	switch t.Type {
	case "sale", "staff_meal", "belanja_modal", "operasional":
	default:
		return fmt.Errorf("type tidak valid")
	}
	switch t.Source {
	case "kasir", "voice", "receipt", "manual":
	default:
		return fmt.Errorf("source tidak valid")
	}
	if t.At.IsZero() || len(t.Note) > 4000 || len(t.Transcript) > 16000 {
		return fmt.Errorf("at, note, atau transcript tidak valid")
	}
	if t.PaymentMethod != "" && t.PaymentMethod != "tunai" && t.PaymentMethod != "qris" {
		return fmt.Errorf("paymentMethod tidak valid")
	}
	n, err := normalizeItems(t.Items, menu, false)
	if err != nil {
		return err
	}
	t.Total = n
	return nil
}
