package server

import (
	"context"
	"slices"
	"time"
)

type amountOut struct {
	Amount   float64 `json:"amount"`
	Currency string  `json:"currency"`
}

func showCapacity(c *Capacity) *amountOut {
	if c == nil {
		return nil
	}
	return &amountOut{fromMinor(c.Amount, c.Currency), c.Currency}
}

type monthlyIn struct {
	Amount   float64 `json:"amount" jsonschema:"in so'm or dollars"`
	Currency string  `json:"currency" jsonschema:"UZS or USD. Plans in the other currency are converted"`
}

func (in monthlyIn) read() (*Capacity, error) {
	if err := checkCurrency(in.Currency); err != nil {
		return nil, toolError(err.Error())
	}
	amount, err := toMinor("amount", in.Amount, in.Currency)
	if err != nil {
		return nil, err
	}
	return &Capacity{amount, in.Currency}, nil
}

type monthlyOut struct {
	CanSave *amountOut `json:"can_save_each_month"`
	Before  *amountOut `json:"before,omitempty" jsonschema:"what it was, so it can be set back. Left out if it wasn't set"`
}

func (t tools) setMonthly(ctx context.Context, in monthlyIn) (monthlyOut, error) {
	next, err := in.read()
	if err != nil {
		return monthlyOut{}, err
	}
	old, err := loadSettings(ctx, t.s.pool, t.userID)
	if err != nil {
		return monthlyOut{}, err
	}
	if err := saveSettings(ctx, t.s.pool, t.userID, Settings{Capacity: next}, true, false, false); err != nil {
		return monthlyOut{}, err
	}
	return monthlyOut{showCapacity(next), showCapacity(old.Capacity)}, nil
}

type incomeOut struct {
	Day   int    `json:"day" jsonschema:"day of the month. In a shorter month, 31 is its last day"`
	Next  string `json:"next" jsonschema:"the coming income day, which can be today"`
	Today bool   `json:"is_today"`
}

func showIncome(s Settings, now string) *incomeOut {
	if s.Payday == nil {
		return nil
	}
	next := payDate(day(now), *s.Payday).Format(time.DateOnly)
	return &incomeOut{*s.Payday, next, next == now}
}

type incomeDayIn struct {
	Day int `json:"day" jsonschema:"1 to 31, or 0 to remove it"`
}

type incomeDayOut struct {
	Income *incomeOut `json:"income_day"`
	Before int        `json:"before" jsonschema:"the day it was, or 0 if it wasn't set"`
}

func (t tools) setIncomeDay(ctx context.Context, in incomeDayIn) (incomeDayOut, error) {
	var next Settings
	if in.Day != 0 {
		next.Payday = &in.Day
	}
	if err := next.check(); err != nil {
		return incomeDayOut{}, toolError(err.Error())
	}
	old, err := loadSettings(ctx, t.s.pool, t.userID)
	if err != nil {
		return incomeDayOut{}, err
	}
	if err := saveSettings(ctx, t.s.pool, t.userID, next, false, false, true); err != nil {
		return incomeDayOut{}, err
	}
	return incomeDayOut{showIncome(next, today()), old.incomeDay()}, nil
}

type affordIn struct {
	NewPlan *createIn  `json:"new_plan,omitempty" jsonschema:"a plan to try. It needs a deadline"`
	Change  *updateIn  `json:"change,omitempty" jsonschema:"a change to one plan to try, such as another budget or deadline"`
	Monthly *monthlyIn `json:"monthly,omitempty" jsonschema:"another monthly amount to try. Leave it out to use the user's own"`
}

type affordOut struct {
	Fits       bool      `json:"fits" jsonschema:"whether every active plan with a deadline can be paid for on time"`
	FitsBefore *bool     `json:"fits_without_it,omitempty" jsonschema:"whether everything fits without the new plan or change"`
	Monthly    amountOut `json:"monthly" jsonschema:"the monthly amount that was checked"`
	Needed     float64   `json:"monthly_needed,omitempty" jsonschema:"the least a month that pays for everything on time. Left out when a deadline has already passed, as no amount helps then"`
	NextOn     string    `json:"next_payment_on,omitempty" jsonschema:"the income day the next payments are for"`
	Spare      float64   `json:"spare_next_month" jsonschema:"what is left of the next month's money"`
	// So the agent can say how old the rate is
	Rate  *Rate       `json:"dollar_rate,omitempty" jsonschema:"so'm for one dollar, used to add up plans in both currencies"`
	Plans []affordRow `json:"plans" jsonschema:"only active plans with a deadline that still need money"`
}

type affordRow struct {
	ID       string    `json:"id,omitempty" jsonschema:"left out for the new plan"`
	Title    string    `json:"title"`
	Currency string    `json:"currency"`
	Left     float64   `json:"left_to_save"`
	Deadline string    `json:"deadline"`
	OnTime   bool      `json:"on_time"`
	MoveTo   string    `json:"move_deadline_to,omitempty" jsonschema:"the first deadline that works. Less important plans move first"`
	Items    []moveOut `json:"move_items_to,omitempty" jsonschema:"new dates for budget items that go with that deadline. Change the plan's deadline first"`
	Never    bool      `json:"no_date_works,omitempty"`
	Next     float64   `json:"next_payment" jsonschema:"how much of the next month's money goes to it, in the plan's own currency"`
	StartsOn string    `json:"saving_starts,omitempty"`
}

type moveOut struct {
	ID    string `json:"id,omitempty"`
	Title string `json:"title"`
	Due   string `json:"due"`
}

func (t tools) afford(ctx context.Context, in affordIn) (affordOut, error) {
	settings, err := loadSettings(ctx, t.s.pool, t.userID)
	if err != nil {
		return affordOut{}, err
	}
	if in.Monthly != nil {
		if settings.Capacity, err = in.Monthly.read(); err != nil {
			return affordOut{}, err
		}
	}
	if settings.Capacity == nil {
		return affordOut{}, wrong("the user hasn't set what they can save each month. Ask them, then send it as monthly")
	}
	plans, err := loadPlans(ctx, t.s.pool, t.userID, nil)
	if err != nil {
		return affordOut{}, err
	}
	now := today()
	check := func(plans []StoredPlan) (funding, error) {
		f, ok := checkFunding(plans, *settings.Capacity, settings.Rate, now, settings.incomeDay())
		if !ok {
			return f, wrong("some plans are in the other currency and there is no dollar rate yet. Ask the user to open the Monthly page once, which gets it")
		}
		return f, nil
	}

	newID := ""
	tried := slices.Clone(plans)
	if in.NewPlan != nil {
		p, err := in.NewPlan.plan()
		if err != nil {
			return affordOut{}, err
		}
		if p.Status != "active" || p.Deadline == nil {
			return affordOut{}, wrong("only active plans with a deadline can be checked, so give the new plan a deadline")
		}
		newID, tried = p.ID, append(tried, p)
	}
	if in.Change != nil {
		i := slices.IndexFunc(tried, func(p StoredPlan) bool { return p.ID == in.Change.ID })
		if i < 0 {
			return affordOut{}, errNoPlan
		}
		if err := in.Change.apply(&tried[i]); err != nil {
			return affordOut{}, err
		}
		if err := tried[i].check(); err != nil {
			return affordOut{}, toolError(err.Error())
		}
	}
	f, err := check(tried)
	if err != nil {
		return affordOut{}, err
	}

	currency := settings.Capacity.Currency
	out := affordOut{Fits: f.fits, Monthly: *showCapacity(settings.Capacity), Needed: fromMinor(f.needed, currency), Spare: fromMinor(f.spare, currency), Plans: []affordRow{}}
	if settings.Payday != nil {
		out.NextOn = f.nextOn
	}
	if in.NewPlan != nil || in.Change != nil {
		before, err := check(plans)
		if err != nil {
			return affordOut{}, err
		}
		out.FitsBefore = &before.fits
	}
	for _, r := range f.rows {
		p := r.plan
		row := affordRow{ID: p.ID, Title: p.Title, Currency: p.Currency, Left: fromMinor(p.summarize(now).left, p.Currency), Deadline: *p.Deadline,
			OnTime: r.moved == nil && !r.impossible, Never: r.impossible, Next: fromMinor(r.nextOwn, p.Currency), StartsOn: r.startsOn}
		if p.ID == newID {
			row.ID = ""
		}
		if p.Currency != currency {
			out.Rate = settings.Rate
		}
		if r.moved != nil {
			row.MoveTo = *r.moved.Deadline
			for i, item := range r.moved.Items {
				if item.Due != nil && *item.Due != *p.Items[i].Due {
					move := moveOut{item.ID, item.Title, *item.Due}
					if p.ID == newID {
						move.ID = ""
					}
					row.Items = append(row.Items, move)
				}
			}
		}
		out.Plans = append(out.Plans, row)
	}
	return out, nil
}
