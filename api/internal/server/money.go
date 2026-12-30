package server

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
)

// Tx is one deposit, withdrawal or spending of a plan.
type Tx struct {
	ID     string `json:"id"`
	Kind   string `json:"kind"`
	Date   string `json:"date"`
	Amount int64  `json:"amount"`
	Note   string `json:"note"`
	// The budget item that spending paid for
	ItemID *string `json:"itemId,omitempty"`
}

// MoneyChange lists only what changed, so entries made on another device stay.
type MoneyChange struct {
	Put    []Tx     `json:"put"`
	Remove []string `json:"remove"`
}

const (
	maxMoney     = 10_000
	maxMoneyBody = 3 << 20
)

func (s *Server) postMoney(w http.ResponseWriter, r *http.Request, userID string) {
	var m MoneyChange
	if !read(w, r, maxMoneyBody, &m) {
		return
	}
	id := r.PathValue("id")
	if err := firstErr(checkID("plan", id), m.check()); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	err := pgx.BeginFunc(r.Context(), s.pool, func(tx pgx.Tx) error {
		var one int
		if err := tx.QueryRow(r.Context(), `select 1 from plans where user_id = $1 and id = $2 for update`, userID, id).Scan(&one); err != nil {
			return err
		}
		return changeMoney(r.Context(), tx, userID, id, m)
	})
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, http.StatusNotFound, "This plan no longer exists")
		return
	}
	if err != nil {
		broke(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// changeMoney expects the plan's row to be locked by tx.
func changeMoney(ctx context.Context, tx pgx.Tx, userID string, planID string, m MoneyChange) error {
	if len(m.Remove) > 0 {
		if _, err := tx.Exec(ctx, `delete from transactions where user_id = $1 and plan_id = $2 and id = any($3)`, userID, planID, m.Remove); err != nil {
			return err
		}
	}
	if len(m.Put) == 0 {
		return nil
	}
	// An item deleted on another device doesn't stop the spending from being saved.
	_, err := tx.Exec(ctx, `
		insert into transactions (user_id, plan_id, id, position, kind, date, amount, note, item_id)
		select $1, $2, x.id, n + (select coalesce(max(position), 0) from transactions where user_id = $1 and plan_id = $2),
			kind, date::date, amount, note,
			(select i.id from plan_items i where i.user_id = $1 and i.plan_id = $2 and i.id = x.item)
		from rows from (jsonb_to_recordset($3::jsonb) as (id text, kind text, date text, amount bigint, note text, "itemId" text))
			with ordinality as x (id, kind, date, amount, note, item, n)
		on conflict (user_id, plan_id, id) do update set
			kind = excluded.kind, date = excluded.date, amount = excluded.amount, note = excluded.note, item_id = excluded.item_id`,
		userID, planID, m.Put)
	return err
}

func (m MoneyChange) check() error {
	for _, id := range m.Remove {
		if err := checkID("money", id); err != nil {
			return err
		}
	}
	if m.Put == nil {
		return nil
	}
	return checkMoney(m.Put)
}

func checkMoney(list []Tx) error {
	return checkRows("money", list, maxMoney, func(t Tx) (string, error) {
		var kind, item error
		if t.Kind != "deposit" && t.Kind != "withdraw" && t.Kind != "spend" {
			kind = errors.New("kind must be deposit, withdraw or spend")
		}
		if t.ItemID != nil {
			item = checkID("item", *t.ItemID)
		}
		return t.ID, firstErr(kind, item, checkDate("date", t.Date), checkAmount("amount", t.Amount), checkText("note", t.Note, 0, maxTitle))
	})
}
