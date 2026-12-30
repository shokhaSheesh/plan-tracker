package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type Settings struct {
	Capacity *Capacity `json:"capacity"`
	Rate     *Rate     `json:"rate"`
}

// Capacity is what the user can save each month.
type Capacity struct {
	Amount   int64  `json:"amount"`
	Currency string `json:"currency"`
}

// Rate is how many so'm one dollar costs.
type Rate struct {
	Som    float64 `json:"som"`
	Date   string  `json:"date"`
	Manual bool    `json:"manual"`
}

func (s Settings) check() error {
	if c := s.Capacity; c != nil {
		if err := firstErr(checkAmount("amount", c.Amount), checkCurrency(c.Currency)); err != nil {
			return err
		}
	}
	if r := s.Rate; r != nil {
		if r.Som <= 0 {
			return errors.New("the rate must be above zero")
		}
		return checkDate("rate date", r.Date)
	}
	return nil
}

func (s *Server) getSettings(w http.ResponseWriter, r *http.Request, userID string) {
	out, err := loadSettings(r.Context(), s.pool, userID)
	if err != nil {
		broke(w, r, err)
		return
	}
	reply(w, http.StatusOK, out)
}

func loadSettings(ctx context.Context, db interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, userID string) (out Settings, err error) {
	err = db.QueryRow(ctx, `select capacity, rate from settings where user_id = $1`, userID).Scan(&out.Capacity, &out.Rate)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return out, err
}

// patchSettings changes only the settings that are sent. Null clears one.
func (s *Server) patchSettings(w http.ResponseWriter, r *http.Request, userID string) {
	var sent struct{ Capacity, Rate json.RawMessage }
	if !read(w, r, 4<<10, &sent) {
		return
	}
	var in Settings
	for _, part := range []struct {
		raw  json.RawMessage
		into any
	}{{sent.Capacity, &in.Capacity}, {sent.Rate, &in.Rate}} {
		if part.raw != nil && json.Unmarshal(part.raw, part.into) != nil {
			fail(w, http.StatusBadRequest, "Invalid data")
			return
		}
	}
	if err := in.check(); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := saveSettings(r.Context(), s.pool, userID, in, sent.Capacity != nil, sent.Rate != nil); err != nil {
		broke(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func saveSettings(ctx context.Context, db interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
}, userID string, in Settings, capacity, rate bool) error {
	_, err := db.Exec(ctx, `
		insert into settings (user_id, capacity, rate) values ($1, $2, $3)
		on conflict (user_id) do update set
			capacity = case when $4 then excluded.capacity else settings.capacity end,
			rate = case when $5 then excluded.rate else settings.rate end`,
		userID, in.Capacity, in.Rate, capacity, rate)
	return err
}
