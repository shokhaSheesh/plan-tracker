package server

import (
	"math"
	"time"
)

// The same rules as web/src/lib/summary.ts, so an agent sees the numbers the app shows.
// savings_test.go and summary.test.ts check the same cases.

// The user's day. Tashkent has no daylight saving time.
var tashkent = time.FixedZone("Tashkent", 5*60*60)

func today() string { return time.Now().In(tashkent).Format(time.DateOnly) }

type summary struct {
	saved, spent, left, monthly int64
	percent                     int
	daysLeft                    *int
	// overdue, starts_later, behind, slightly_behind, on_track, fully_saved, or empty
	pace string
}

func (s summary) available() int64 { return s.saved - s.spent }

func (p StoredPlan) savingStart() string {
	if p.SaveFrom != nil {
		return *p.SaveFrom
	}
	return p.CreatedOn
}

func (p StoredPlan) summarize(now string) summary {
	var s summary
	for _, t := range p.Transactions {
		switch t.Kind {
		case "deposit":
			s.saved += t.Amount
		case "withdraw":
			s.saved -= t.Amount
		default:
			s.spent += t.Amount
		}
	}
	s.left = max(0, p.Budget-s.saved)
	s.percent = min(100, int(math.Floor(float64(s.saved)/float64(p.Budget)*100)))
	expected := 0.0
	today, start := day(now), day(p.savingStart())
	if p.Deadline != nil {
		end := day(*p.Deadline)
		n := daysBetween(today, end)
		s.daysLeft = &n
		share := 1.0
		if total := daysBetween(start, end); total > 0 {
			share = float64(daysBetween(start, today)) / float64(total)
		}
		expected = float64(p.Budget) * min(1, max(0, share))
	}
	if p.Status != "active" {
		return s
	}
	saved := float64(s.saved)
	switch {
	case s.left == 0:
		s.pace = "fully_saved"
		return s
	case s.daysLeft == nil:
		return s
	case *s.daysLeft < 0:
		s.pace = "overdue"
		return s
	case start.After(today):
		s.pace = "starts_later"
	case saved < expected*0.9:
		s.pace = "behind"
	case saved < expected:
		s.pace = "slightly_behind"
	default:
		s.pace = "on_track"
	}
	from := today
	if start.After(from) {
		from = start
	}
	step := int64(100)
	if p.Currency == "UZS" {
		step = 10_000
	}
	n := int64(max(1, payments(from, day(*p.Deadline))))
	// Divides and rounds up to whole steps
	s.monthly = min(s.left, (s.left+n*step-1)/(n*step)*step)
	return s
}

// day reads a date that has already been checked.
func day(iso string) time.Time {
	d, _ := time.Parse(time.DateOnly, iso)
	return d
}

func daysBetween(from, to time.Time) int { return int(to.Sub(from).Hours() / 24) }

// payments counts the monthly payments that fit from one day to another: one on the first day,
// then on the same day of each month.
func payments(from, to time.Time) int {
	if !to.After(from) {
		return 0
	}
	n := (to.Year()-from.Year())*12 + int(to.Month()) - int(from.Month())
	if !addMonths(from, n).Before(to) {
		return n
	}
	return n + 1
}

// addMonths gives the same day n months away, or the last day of a shorter month.
func addMonths(d time.Time, n int) time.Time {
	last := time.Date(d.Year(), d.Month()+time.Month(n)+1, 0, 0, 0, 0, 0, time.UTC)
	return time.Date(last.Year(), last.Month(), min(d.Day(), last.Day()), 0, 0, 0, 0, time.UTC)
}
