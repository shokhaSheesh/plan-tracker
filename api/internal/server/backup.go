package server

import (
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
)

// Vercel accepts at most 4.5 MB per request. Photos are uploaded before, on their own.
const maxBackupBody = 4 << 20

// putBackup replaces all plans and settings with the ones sent. If any of it fails, nothing changes.
func (s *Server) putBackup(w http.ResponseWriter, r *http.Request, userID string) {
	var in struct {
		Plans    []StoredPlan `json:"plans"`
		Settings Settings     `json:"settings"`
	}
	if !read(w, r, maxBackupBody, &in) {
		return
	}
	err := firstErr(in.Settings.check(), checkRows("plans", in.Plans, maxMoney, func(p StoredPlan) (string, error) {
		return p.ID, firstErr(p.check(), checkMoney(p.Transactions))
	}))
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx := r.Context()
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		// Two restores at once wait for each other.
		if err := lockUser(ctx, tx, userID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `delete from plans where user_id = $1`, userID); err != nil {
			return err
		}
		for _, p := range in.Plans {
			if err := savePlan(ctx, tx, userID, p.Plan); err != nil {
				return err
			}
			if err := changeMoney(ctx, tx, userID, p.ID, MoneyChange{Put: p.Transactions}); err != nil {
				return err
			}
		}
		if _, err := addChange(ctx, tx, userID, nil, nil, nil, nil); err != nil {
			return err
		}
		return saveSettings(ctx, tx, userID, in.Settings, true, true, true)
	})
	if errors.Is(err, errNoPhoto) {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if err != nil {
		broke(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
