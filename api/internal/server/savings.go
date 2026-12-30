package server

import (
	"cmp"
	"math"
	"slices"
	"strings"
	"time"
)

// The same rules as web/src/lib/summary.ts and targets.ts, so an agent sees the numbers the app shows.
// savings_test.go checks the same cases as summary.test.ts and targets.test.ts.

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

func (p StoredPlan) summarize(now string) summary { return p.summarizeWith(now, 0) }

// summarizeWith counts the payments of the monthly amount on the user's income days. 0 is no income day.
func (p StoredPlan) summarizeWith(now string, payday int) summary {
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
	today, start := day(now), day(p.savingStart())
	if p.Deadline != nil {
		n := daysBetween(today, day(*p.Deadline))
		s.daysLeft = &n
	}
	if p.Status != "active" {
		return s
	}
	targets := p.targets(now)
	var points []point
	for _, t := range targets {
		points = append(points, point{max(0, daysBetween(start, day(t.due))), t.total})
	}
	expected, saved := level(points, daysBetween(start, today)), float64(s.saved)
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
	from := p.paysFrom(now, payday)
	step := roundTo(p.Currency)
	// Enough for the date that needs the most a month
	for _, t := range targets {
		need, n := t.total-s.saved, int64(max(1, payments(from, day(t.due), payday)))
		// Divides and rounds up to whole steps
		s.monthly = max(s.monthly, min(need, (need+n*step-1)/(n*step)*step))
	}
	return s
}

// roundTo is the step that suggested amounts are rounded up to.
func roundTo(currency string) int64 {
	if currency == "UZS" {
		return 10_000
	}
	return 100
}

// target is an amount that must be saved by a day.
type target struct {
	due   string
	total int64
}

// targets lists what must be saved by each date of the plan, earliest first: for items with their own date, then
// the whole budget by the deadline. Money already spent on other things can't pay for an item, so it counts on top.
func (p StoredPlan) targets(now string) []target {
	if p.Deadline == nil {
		return nil
	}
	spent, total := p.spending()
	var list []target
	add := func(due string, amount int64) {
		if n := len(list); n > 0 && list[n-1].due == due {
			list = list[:n-1]
		}
		list = append(list, target{due, amount})
	}
	items := slices.Clone(p.Items)
	items = slices.DeleteFunc(items, func(i Item) bool {
		return i.Due == nil || *i.Due >= *p.Deadline || i.isPaid(spent, now)
	})
	slices.SortStableFunc(items, func(a, b Item) int { return cmp.Compare(*a.Due, *b.Due) })
	for _, i := range items {
		total += max(0, i.Planned-spent[i.ID])
		add(*i.Due, min(p.Budget, total))
	}
	add(*p.Deadline, p.Budget)
	return list
}

// spending adds up what was spent on each budget item, and in total.
func (p StoredPlan) spending() (byItem map[string]int64, total int64) {
	byItem = map[string]int64{}
	for _, t := range p.Transactions {
		if t.Kind == "spend" {
			total += t.Amount
			if t.ItemID != nil {
				byItem[*t.ItemID] += t.Amount
			}
		}
	}
	return byItem, total
}

// isPaid: an item whose day has passed and that has spending is paid for, even if it cost less than planned.
func (i Item) isPaid(spent map[string]int64, now string) bool {
	return i.Due != nil && *i.Due < now && spent[i.ID] > 0
}

// postpone moves the deadline, and the dates of items that the money isn't saved for yet.
func (p StoredPlan) postpone(move func(time.Time) time.Time, now string) StoredPlan {
	if p.Deadline == nil {
		return p
	}
	saved, open := p.summarize(now).saved, map[string]bool{}
	for _, t := range p.targets(now) {
		open[t.due] = t.total > saved
	}
	later := func(iso string) *string {
		moved := move(day(iso)).Format(time.DateOnly)
		return &moved
	}
	spent, _ := p.spending()
	p.Deadline, p.Items = later(*p.Deadline), slices.Clone(p.Items)
	for n, i := range p.Items {
		if i.Due != nil && open[*i.Due] && !i.isPaid(spent, now) {
			p.Items[n].Due = later(*i.Due)
		}
	}
	return p
}

type point struct {
	at    int
	total int64
}

// level is how much must be saved at x to reach every point in time with payments that never have to grow.
// It starts from nothing at 0, takes the steepest way first, and is flat after the last point.
func level(points []point, x int) float64 {
	if x < 0 {
		return 0
	}
	at, total := 0, int64(0)
	for {
		steepest, next := -1.0, point{}
		for _, p := range points {
			if p.total <= total {
				continue
			}
			steep := math.Inf(1)
			if p.at > at {
				steep = float64(p.total-total) / float64(p.at-at)
			}
			if steep >= steepest {
				steepest, next = steep, p
			}
		}
		if steepest < 0 {
			return float64(total)
		}
		if x < next.at {
			return float64(total) + float64(next.total-total)*float64(x-at)/float64(next.at-at)
		}
		at, total = max(at, next.at), next.total
	}
}

// day reads a date that has already been checked.
func day(iso string) time.Time {
	d, _ := time.Parse(time.DateOnly, iso)
	return d
}

func daysBetween(from, to time.Time) int { return int(to.Sub(from).Hours() / 24) }

// paydayIn is the income day in the month of d. In a shorter month it is the last day.
func paydayIn(d time.Time, payday int) time.Time {
	last := time.Date(d.Year(), d.Month()+1, 0, 0, 0, 0, 0, time.UTC)
	return last.AddDate(0, 0, min(payday, last.Day())-last.Day())
}

// payDate is the first day from this one on that a payment can be made: the next income day, or the day itself
// without one.
func payDate(from time.Time, payday int) time.Time {
	if payday == 0 {
		return from
	}
	if d := paydayIn(from, payday); !d.Before(from) {
		return d
	}
	return paydayIn(time.Date(from.Year(), from.Month()+1, 1, 0, 0, 0, 0, time.UTC), payday)
}

// payments counts the monthly payments that fit from one day to another: one on each income day. Without an income
// day, one on the first day, then on the same day of each month.
func payments(from, to time.Time, payday int) int {
	first := payDate(from, payday)
	if !to.After(first) {
		return 0
	}
	n := (to.Year()-first.Year())*12 + int(to.Month()) - int(first.Month())
	last := addMonths(first, n)
	if payday > 0 {
		last = paydayIn(to, payday)
	}
	if !last.Before(to) {
		return n
	}
	return n + 1
}

// addedOn is what was added to the plan on a day, less what was taken out. Money moved between plans is left out: it
// isn't income, so it doesn't stand for the payment of that day.
func (p StoredPlan) addedOn(day string) (sum int64) {
	for _, t := range p.Transactions {
		if t.Date != day || strings.HasPrefix(t.Note, movedFrom) || strings.HasPrefix(t.Note, movedTo) {
			continue
		}
		switch t.Kind {
		case "deposit":
			sum += t.Amount
		case "withdraw":
			sum -= t.Amount
		}
	}
	return sum
}

// paysFrom is the day that coming payments are counted from. On an income day, a plan that already got money waits
// for the next one.
func (p StoredPlan) paysFrom(now string, payday int) time.Time {
	from := day(now)
	if payday > 0 && payDate(from, payday).Equal(from) && p.addedOn(now) > 0 {
		from = from.AddDate(0, 0, 1)
	}
	return latest(from, day(p.savingStart()))
}

// nextPayment is when the next payment is due, or empty without an income day, and when no income comes before the
// deadline.
func (p StoredPlan) nextPayment(now string, payday int) string {
	if payday == 0 || p.Deadline == nil {
		return ""
	}
	if d := payDate(p.paysFrom(now, payday), payday).Format(time.DateOnly); d < *p.Deadline {
		return d
	}
	return ""
}

// addMonths gives the same day n months away, or the last day of a shorter month.
func addMonths(d time.Time, n int) time.Time {
	last := time.Date(d.Year(), d.Month()+time.Month(n)+1, 0, 0, 0, 0, 0, time.UTC)
	return time.Date(last.Year(), last.Month(), min(d.Day(), last.Day()), 0, 0, 0, 0, time.UTC)
}
