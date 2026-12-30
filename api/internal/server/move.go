package server

import (
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
)

// Notes of moved money start with these. The app looks for them too, in summary.ts.
const movedTo, movedFrom = "Moved to ", "Moved from "

// Move takes money that is saved in one plan and saves it in another of the same currency.
type Move struct {
	From   string `json:"from"`
	To     string `json:"to"`
	Amount int64  `json:"amount"`
	Note   string `json:"note"`
}

type moved struct {
	From StoredPlan `json:"from"`
	To   StoredPlan `json:"to"`
	// Undoing this one change undoes both sides.
	ChangeID int64 `json:"changeId"`
}

// move changes both plans or neither. It returns a conflict when it isn't possible, and pgx.ErrNoRows when a plan
// is gone. allow can refuse it after seeing both plans.
func (s *Server) move(ctx context.Context, userID string, by *agent, m Move, allow func(from, to *StoredPlan) error) (out moved, err error) {
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := lockUser(ctx, tx, userID); err != nil {
			return err
		}
		var before [2]*StoredPlan
		for i, id := range []string{m.From, m.To} {
			var err error
			if before[i], err = findPlan(ctx, tx, userID, id); err != nil {
				return err
			}
			if before[i] == nil {
				return pgx.ErrNoRows
			}
		}
		from, to := before[0], before[1]
		switch has := from.summarize(today()).available(); {
		case from.ID == to.ID:
			return conflict("choose another plan to move the money to")
		case from.Currency != to.Currency:
			return conflict("money can only move between plans in the same currency")
		case m.Amount > has:
			return conflict("only " + money(max(0, has), from.Currency) + " " + from.Currency + " is available in " + from.Title)
		}
		if err := allow(from, to); err != nil {
			return err
		}
		note := func(text string) string {
			if m.Note != "" {
				text += ": " + m.Note
			}
			if r := []rune(text); len(r) > maxTitle {
				text = string(r[:maxTitle])
			}
			return text
		}
		entries := [2]Tx{
			{ID: rand.Text(), Kind: "withdraw", Date: today(), Amount: m.Amount, Note: note(movedTo + to.Title)},
			{ID: rand.Text(), Kind: "deposit", Date: today(), Amount: m.Amount, Note: note(movedFrom + from.Title)},
		}
		var ids [2]int64
		var after [2]*StoredPlan
		for i, p := range before {
			if err := changeMoney(ctx, tx, userID, p.ID, MoneyChange{Put: entries[i : i+1]}); err != nil {
				return err
			}
			var err error
			if after[i], err = findPlan(ctx, tx, userID, p.ID); err != nil {
				return err
			}
			if ids[i], err = addChange(ctx, tx, userID, &p.ID, by, p, after[i]); err != nil {
				return err
			}
		}
		out = moved{*after[0], *after[1], ids[0]}
		_, err := tx.Exec(ctx, `update changes set pair = $2 + $3 - id where user_id = $1 and id in ($2, $3)`, userID, ids[0], ids[1])
		return err
	})
	return out, err
}

func (m *Move) check() error {
	m.Note = strings.TrimSpace(m.Note)
	return firstErr(checkID("plan", m.From), checkID("plan", m.To), checkAmount("amount", m.Amount), checkText("note", m.Note, 0, maxTitle))
}

func (s *Server) postMove(w http.ResponseWriter, r *http.Request, userID string) {
	var m Move
	if !read(w, r, 8<<10, &m) {
		return
	}
	if err := m.check(); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	out, err := s.move(r.Context(), userID, nil, m, func(_, _ *StoredPlan) error { return nil })
	if c, ok := errors.AsType[conflict](err); ok {
		fail(w, http.StatusConflict, c.Error())
		return
	}
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, http.StatusNotFound, "This plan no longer exists")
		return
	}
	if err != nil {
		broke(w, r, err)
		return
	}
	reply(w, http.StatusOK, out)
}

type moveIn struct {
	From      string  `json:"from_plan_id"`
	To        string  `json:"to_plan_id"`
	Amount    float64 `json:"amount" jsonschema:"in the plans' currency"`
	Currency  string  `json:"currency" jsonschema:"the currency the user meant, UZS or USD. Both plans must be in it; nothing is converted"`
	Note      string  `json:"note,omitempty"`
	Duplicate bool    `json:"allow_duplicate,omitempty" jsonschema:"set only if the user really means to move the same amount between these plans again today"`
}

type movedOut struct {
	ChangeID int64     `json:"change_id" jsonschema:"for undo_change, which puts the money back"`
	From     briefPlan `json:"from"`
	To       briefPlan `json:"to"`
}

func (t tools) move(ctx context.Context, in moveIn) (movedOut, error) {
	if err := checkCurrency(in.Currency); err != nil {
		return movedOut{}, toolError(err.Error())
	}
	amount, err := toMinor("amount", in.Amount, in.Currency)
	if err != nil {
		return movedOut{}, err
	}
	m := Move{in.From, in.To, amount, in.Note}
	if err := m.check(); err != nil {
		return movedOut{}, toolError(err.Error())
	}
	// Read first: once the change is saved, nothing may fail, or the agent would try it again.
	settings, err := loadSettings(ctx, t.s.pool, t.userID)
	if err != nil {
		return movedOut{}, err
	}
	out, err := t.s.move(ctx, t.userID, &t.agent, m, func(from, to *StoredPlan) error {
		if in.Currency != from.Currency {
			return wrong("these plans are in %s, so give the amount in %s", from.Currency, from.Currency)
		}
		// An agent may retry after a lost answer. That must not move the money twice.
		if !in.Duplicate && from.hasMove("withdraw", movedTo+to.Title, amount) && to.hasMove("deposit", movedFrom+from.Title, amount) {
			return wrong("nothing was moved: the same amount already moved between these plans today. If the user wants to move it again, send allow_duplicate")
		}
		return nil
	})
	if c, ok := errors.AsType[conflict](err); ok {
		return movedOut{}, wrong("nothing was moved: %s", c)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return movedOut{}, errNoPlan
	}
	if err != nil {
		return movedOut{}, err
	}
	return movedOut{out.ChangeID, brief(out.From, today(), settings.incomeDay()), brief(out.To, today(), settings.incomeDay())}, nil
}

func (p StoredPlan) hasMove(kind, note string, amount int64) bool {
	note = string([]rune(note)[:min(len([]rune(note)), maxTitle)])
	for _, t := range p.Transactions {
		if t.Kind == kind && t.Amount == amount && t.Date == today() && strings.HasPrefix(t.Note, note) {
			return true
		}
	}
	return false
}
