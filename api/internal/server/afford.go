package server

import (
	"cmp"
	"math"
	"slices"
	"time"
)

// The same rules as web/src/lib/afford.ts, so an agent gets the answer of the Monthly page.
// testdata/funding.json has cases that both must answer the same.

// need is what a plan still needs, in the currency of the monthly amount.
type need struct {
	// With the dates it has now, and with the dates that are suggested
	plan, moved StoredPlan
	left        int64
	due, from   time.Time
	// What is left, split by the dates it is needed on
	parts []part
}

type part struct {
	of   *need
	due  time.Time
	left int64
}

// fundingRow is the answer for one plan.
type fundingRow struct {
	plan StoredPlan
	// The plan with later dates, when it can't be paid for with its own
	moved *StoredPlan
	// No deadline within 50 years works
	impossible bool
	// How much of the next month's money goes here, in the currency of that money and in the plan's own
	next, nextOwn int64
	// When saving begins, if that is more than a month away
	startsOn string
}

type funding struct {
	rows  []fundingRow
	fits  bool
	spare int64
	// The least a month that pays for everything on time, or 0 when a deadline has already passed
	needed int64
}

func latest(a, b time.Time) time.Time {
	if a.After(b) {
		return a
	}
	return b
}

func roundUp(n float64, currency string) int64 {
	step := roundTo(currency)
	return int64(math.Ceil(n/float64(step))) * step
}

// convert changes minor units. som is how many so'm one dollar costs.
func convert(amount int64, from, to string, som float64) int64 {
	if from == to {
		return amount
	}
	if from == "USD" {
		return int64(math.Ceil(float64(amount)/100*som - 1e-6))
	}
	return int64(math.Ceil(float64(amount)/som*100 - 1e-6))
}

func needOf(plan, moved StoredPlan, currency string, som float64, now string) *need {
	today, from := day(now), day(moved.savingStart())
	n := &need{plan: plan, moved: moved, due: day(*moved.Deadline), from: from}
	saved := moved.summarize(now).saved
	// An item that is late, or due before saving begins, is paid for with the first payment.
	first := latest(today, from).AddDate(0, 0, 1)
	for _, t := range moved.targets(now) {
		total, due := convert(max(0, t.total-saved), plan.Currency, currency, som), day(t.due)
		if t.due != *moved.Deadline {
			due = latest(due, first)
		}
		if total > n.left {
			n.parts = append(n.parts, part{n, due, total - n.left})
			n.left = total
		}
	}
	return n
}

func partsOf(needs []*need) []part {
	var all []part
	for _, n := range needs {
		all = append(all, n.parts...)
	}
	slices.SortStableFunc(all, func(a, b part) int { return a.due.Compare(b.due) })
	return all
}

// loads calls yield with what must be paid by each date and how many payments there are for it, counted from each
// day that saving begins. It stops when yield returns false.
func loads(needs []*need, today time.Time, yield func(total int64, payments int) bool) bool {
	ordered, seen := partsOf(needs), map[time.Time]bool{}
	for _, n := range needs {
		start := latest(today, n.from)
		if seen[start] {
			continue
		}
		seen[start] = true
		total := int64(0)
		for _, p := range ordered {
			if latest(today, p.of.from).Before(start) {
				continue
			}
			total += p.left
			if !yield(total, payments(start, p.due)) {
				return false
			}
		}
	}
	return true
}

func reachable(needs []*need, perMonth int64, today time.Time) bool {
	return loads(needs, today, func(total int64, n int) bool { return float64(total) <= float64(perMonth)*float64(n)+0.5 })
}

// checkFunding tells whether this much a month pays for every active plan on time, and if not, which plans should
// move and to when. ok is false when it needs a dollar rate and there is none.
func checkFunding(plans []StoredPlan, capacity Capacity, rate *Rate, now string) (out funding, ok bool) {
	today, currency, perMonth := day(now), capacity.Currency, capacity.Amount
	som := 1.0
	if rate != nil {
		som = rate.Som
	}
	byDue := func(a, b *need) int { return a.due.Compare(b.due) }
	var needs []*need
	for _, p := range plans {
		if p.Status != "active" || p.Deadline == nil || p.summarize(now).left == 0 {
			continue
		}
		if p.Currency != currency && rate == nil {
			return out, false
		}
		needs = append(needs, needOf(p, p, currency, som, now))
	}
	slices.SortStableFunc(needs, byDue)
	most := 0.0
	if loads(needs, today, func(total int64, n int) bool {
		most = max(most, float64(total)/float64(max(1, n)))
		return n > 0
	}) {
		out.needed = roundUp(most, currency)
	}

	// Take plans in deadline order. When they stop fitting, set aside the least important one.
	var kept, aside, impossible []*need
	for _, n := range needs {
		kept = append(kept, n)
		for len(kept) > 0 && !reachable(kept, perMonth, today) {
			worst := 0
			for i, b := range kept {
				if a := kept[worst]; cmp.Or(cmp.Compare(b.plan.Priority, a.plan.Priority), cmp.Compare(a.left, b.left)) < 0 {
					worst = i
				}
			}
			aside = append(aside, kept[worst])
			kept = slices.Delete(kept, worst, worst+1)
		}
	}

	// Put each one back at the first later month where everything still fits.
	slices.SortStableFunc(aside, func(a, b *need) int {
		return cmp.Or(cmp.Compare(b.plan.Priority, a.plan.Priority), byDue(a, b))
	})
	for _, n := range aside {
		late, placed := max(0, daysBetween(n.due, today)), false
		for k := 0; k <= 600 && !placed; k++ {
			moved := n
			if k > 0 || late > 0 {
				later := n.plan.postpone(func(d time.Time) time.Time { return addMonths(d.AddDate(0, 0, late), k) }, now)
				moved = needOf(n.plan, later, currency, som, now)
			}
			if with := append(slices.Clone(kept), moved); reachable(with, perMonth, today) {
				kept, placed = with, true
			}
		}
		if !placed {
			impossible = append(impossible, n)
		}
	}
	slices.SortStableFunc(kept, byDue)

	// Spread evenly when that fits in a month, otherwise pay the earliest deadlines first.
	even, sum := make([]float64, len(kept)), 0.0
	for i, n := range kept {
		total := int64(0)
		for _, p := range n.parts {
			total += p.left
			even[i] = max(even[i], float64(total)/float64(max(1, payments(latest(today, n.from), p.due))))
		}
		sum += even[i]
	}
	waits := func(n *need) bool { return !n.from.Before(addMonths(today, 1)) }
	spread, money, first := sum <= float64(perMonth), perMonth, map[*need]int64{}
	if !spread {
		for _, p := range partsOf(kept) {
			if !waits(p.of) {
				pay := min(money, p.left)
				first[p.of] += pay
				money -= pay
			}
		}
	}
	out.fits = len(impossible) == 0
	for i, n := range kept {
		row := fundingRow{plan: n.plan, next: first[n]}
		if waits(n) {
			row.startsOn = n.from.Format(time.DateOnly)
		} else if spread {
			row.next = min(money, n.left, roundUp(even[i], currency))
			money -= row.next
		}
		if left := n.plan.summarize(now).left; row.next == n.left {
			row.nextOwn = left
		} else {
			unit := 1.0
			if n.plan.Currency == "USD" {
				unit = 100
			}
			row.nextOwn = min(left, int64(math.Round(float64(convert(row.next, currency, n.plan.Currency, som))/unit)*unit))
		}
		if *n.moved.Deadline != *n.plan.Deadline {
			row.moved, out.fits = &n.moved, false
		}
		out.rows = append(out.rows, row)
	}
	for _, n := range impossible {
		out.rows = append(out.rows, fundingRow{plan: n.plan, impossible: true})
	}
	out.spare = money
	return out, true
}
