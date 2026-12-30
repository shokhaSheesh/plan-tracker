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
	count := func(a, b string) int { return payments(day(a), day(b), 0) }
	if got := fmt.Sprint(count("2027-02-01", "2027-03-31"), count("2027-01-01", "2027-04-01"), count("2026-12-31", "2027-03-31"),
		count("2027-01-15", "2027-02-16"), count("2027-01-01", "2027-01-02"), count("2027-01-02", "2027-01-02")); got != "2 3 3 2 1 0" {
		t.Error(got)
	}
}

// The same cases as web/src/lib/targets.test.ts.
func TestItemDates(t *testing.T) {
	hotel, flight := "hotel", "flight"
	trip := func(hotelCost int64, transactions ...Tx) StoredPlan {
		return StoredPlan{Plan: Plan{Currency: "USD", Budget: 180_000, Status: "active", CreatedOn: "2027-01-01", Deadline: optional("2027-07-01"),
			Items: []Item{{flight, "Flight", 60_000, optional("2027-05-01")}, {hotel, "Hotel", hotelCost, optional("2027-03-01")}, {"food", "Food", 70_000, nil}}},
			Transactions: transactions}
	}
	deposit := func(n int64) Tx { return Tx{Kind: "deposit", Amount: n} }
	spend := func(n int64, item *string) Tx { return Tx{Kind: "spend", Amount: n, ItemID: item} }
	for _, c := range []struct {
		plan StoredPlan
		now  string
		want string
	}{
		{trip(50_000), "2027-01-01", "[{2027-03-01 50000} {2027-05-01 110000} {2027-07-01 180000}]"},
		{trip(50_000, spend(20_000, &hotel)), "2027-01-01", "[{2027-03-01 50000} {2027-05-01 110000} {2027-07-01 180000}]"},
		{trip(50_000, spend(20_000, nil)), "2027-01-01", "[{2027-03-01 70000} {2027-05-01 130000} {2027-07-01 180000}]"},
		{trip(50_000, spend(60_000, &flight)), "2027-01-01", "[{2027-03-01 110000} {2027-05-01 110000} {2027-07-01 180000}]"},
		{trip(50_000, deposit(40_000), spend(40_000, &hotel)), "2027-03-02", "[{2027-05-01 100000} {2027-07-01 180000}]"},
	} {
		if got := fmt.Sprint(c.plan.targets(c.now)); got != c.want {
			t.Errorf("got %s, want %s", got, c.want)
		}
	}
	for _, c := range []struct {
		plan    StoredPlan
		now     string
		pace    string
		monthly int64
	}{
		{trip(50_000), "2027-01-01", "on_track", 30_000},
		{trip(90_000), "2027-01-01", "on_track", 45_000},
		{trip(90_000, deposit(90_000)), "2027-03-01", "on_track", 30_000},
		{trip(90_000, deposit(60_000)), "2027-03-01", "behind", 45_000},
		{trip(90_000, deposit(20_000)), "2027-03-10", "behind", 70_000},
	} {
		if s := c.plan.summarize(c.now); s.pace != c.pace || s.monthly != c.monthly {
			t.Errorf("%s: got %q %d, want %q %d", c.now, s.pace, s.monthly, c.pace, c.monthly)
		}
	}
	points, got := []point{{2, 90}, {4, 100}, {6, 180}}, []float64{}
	for _, x := range []int{-1, 0, 1, 2, 4, 6, 9} {
		got = append(got, level(points, x))
	}
	if fmt.Sprint(got, level([]point{{0, 5}, {0, 7}}, 0)) != "[0 0 45 90 135 180 180] 7" {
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
