package server

import (
	"fmt"
	"testing"
)

// The same cases as web/src/lib/summary.test.ts.
func TestSummarize(t *testing.T) {
	const now = "2026-06-15"
	plan := func(edit func(*StoredPlan), deposits ...int64) StoredPlan {
		end := "2026-07-15"
		p := StoredPlan{Plan: Plan{Currency: "UZS", Budget: 10_000_000, Status: "active", CreatedOn: "2026-05-16", Deadline: &end}}
		for _, n := range deposits {
			p.Transactions = append(p.Transactions, Tx{Kind: "deposit", Amount: n})
		}
		if edit != nil {
			edit(&p)
		}
		return p
	}
	dates := func(created, from, end string) func(*StoredPlan) {
		return func(p *StoredPlan) { p.CreatedOn, p.SaveFrom, p.Deadline = created, optional(from), optional(end) }
	}
	for _, c := range []struct {
		name    string
		plan    StoredPlan
		now     string
		pace    string
		monthly int64
	}{
		{"halfway", plan(nil, 5_000_000), now, "on_track", 5_000_000},
		{"close", plan(nil, 4_700_000), now, "slightly_behind", 5_300_000},
		{"behind", plan(nil, 2_000_000), now, "behind", 8_000_000},
		{"full", plan(nil, 10_000_000), now, "fully_saved", 0},
		{"due today", plan(dates("2026-05-16", "", now)), now, "behind", 10_000_000},
		{"late", plan(dates("2026-05-16", "", "2026-06-14")), now, "overdue", 0},
		{"later", plan(dates(now, "2026-08-15", "2026-10-15")), now, "starts_later", 5_000_000},
		{"starts today", plan(dates("2026-01-01", now, "2026-10-15")), now, "on_track", 2_500_000},
		{"rounded up", plan(dates("2026-06-15", "", "2026-09-15")), now, "on_track", 3_340_000},
		{"never more than is left", plan(dates("2026-05-16", "", "2026-06-20"), 9_995_000), now, "on_track", 5_000},
		{"no deadline", plan(dates("2026-05-16", "", "")), now, "", 0},
		{"paused", plan(func(p *StoredPlan) { p.Status = "paused" }), now, "", 0},
		{"February and March", plan(func(p *StoredPlan) {
			p.Currency, p.Budget = "USD", 250_000
			dates("2026-05-16", "2027-02-01", "2027-03-31")(p)
		}), "2026-12-31", "starts_later", 125_000},
	} {
		if s := c.plan.summarize(c.now); s.pace != c.pace || s.monthly != c.monthly {
			t.Errorf("%s: got %q %d, want %q %d", c.name, s.pace, s.monthly, c.pace, c.monthly)
		}
	}
	p := plan(nil, 6_000_000)
	p.Transactions = append(p.Transactions, Tx{Kind: "withdraw", Amount: 1_000_000}, Tx{Kind: "spend", Amount: 2_000_000})
	if s := p.summarize(now); s.saved != 5_000_000 || s.spent != 2_000_000 || s.available() != 3_000_000 || s.percent != 50 {
		t.Error(s)
	}
	count := func(a, b string) int { return payments(day(a), day(b)) }
	if got := fmt.Sprint(count("2027-02-01", "2027-03-31"), count("2027-01-01", "2027-04-01"), count("2026-12-31", "2027-03-31"),
		count("2027-01-15", "2027-02-16"), count("2027-01-01", "2027-01-02"), count("2027-01-02", "2027-01-02")); got != "2 3 3 2 1 0" {
		t.Error(got)
	}
}

func TestToMinor(t *testing.T) {
	for _, c := range []struct {
		amount   float64
		currency string
		want     int64
	}{{0.29, "USD", 29}, {1.1, "USD", 110}, {4.35, "USD", 435}, {1234567.89, "USD", 123456789}, {500000, "UZS", 500000},
		{1.005, "USD", 0}, {0.5, "UZS", 0}, {0, "UZS", 0}, {-5, "USD", 0}, {1e300, "UZS", 0}} {
		if n, err := toMinor("amount", c.amount, c.currency); n != c.want || (err == nil) != (c.want > 0) {
			t.Error(c, n, err)
		}
	}
}
