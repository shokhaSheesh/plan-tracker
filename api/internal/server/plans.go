package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Plan is a plan without its money, which is changed entry by entry. That way, saving
// a plan from an old browser tab can't undo a deposit made somewhere else.
type Plan struct {
	ID        string  `json:"id"`
	Title     string  `json:"title"`
	Category  string  `json:"category"`
	Note      string  `json:"note"`
	Currency  string  `json:"currency"`
	Budget    int64   `json:"budget"`
	Priority  int     `json:"priority"`
	Status    string  `json:"status"`
	CreatedOn string  `json:"createdOn"`
	Deadline  *string `json:"deadline"`
	// When saving begins, or null for CreatedOn
	SaveFrom *string `json:"saveFrom"`
	Steps    []Step  `json:"steps"`
	Items    []Item  `json:"items"`
	Links    []Link  `json:"links"`
	// The address that uploading a photo returned
	Photo *string `json:"photo"`
}

type StoredPlan struct {
	Plan
	Transactions []Tx `json:"transactions"`
}

type Step struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Done  bool   `json:"done"`
}

type Item struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Planned int64  `json:"planned"`
	// When it must be paid, or null for the plan's deadline
	Due *string `json:"due"`
}

type Link struct {
	ID  string `json:"id"`
	URL string `json:"url"`
}

var errNoPhoto = errors.New("the photo isn't uploaded")

const (
	maxPlanBody = 4 << 20
	maxID       = 100
	maxTitle    = 200
	maxNote     = 10_000
	maxURL      = 2_000
	maxRows     = 500
	// The largest whole number JavaScript keeps exact.
	maxAmount = 1<<53 - 1
)

func (s *Server) listPlans(w http.ResponseWriter, r *http.Request, userID string) {
	plans, err := loadPlans(r.Context(), s.pool, userID, nil)
	if err != nil {
		broke(w, r, err)
		return
	}
	reply(w, http.StatusOK, plans)
}

// putPlan creates the plan, or replaces the one with the same id. Sending it twice is harmless.
func (s *Server) putPlan(w http.ResponseWriter, r *http.Request, userID string) {
	var p struct {
		Plan
		// Saved together with the plan or not at all, so undoing a delete can't lose money.
		Money MoneyChange `json:"money"`
	}
	if !read(w, r, maxPlanBody, &p) {
		return
	}
	id := r.PathValue("id")
	if p.ID == "" {
		p.ID = id
	}
	if p.ID != id {
		fail(w, http.StatusBadRequest, "The plan's id doesn't match the address")
		return
	}
	if err := firstErr(p.check(), p.Money.check()); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	_, _, err := s.record(r.Context(), userID, nil, id, func(tx pgx.Tx, _ *StoredPlan) error {
		if err := savePlan(r.Context(), tx, userID, p.Plan); err != nil {
			return err
		}
		return changeMoney(r.Context(), tx, userID, p.ID, p.Money)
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

// deletePlan also succeeds when the plan is already gone, so a retry is harmless.
func (s *Server) deletePlan(w http.ResponseWriter, r *http.Request, userID string) {
	id := r.PathValue("id")
	if err := checkID("plan", id); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if _, _, err := s.record(r.Context(), userID, nil, id, func(tx pgx.Tx, _ *StoredPlan) error {
		_, err := tx.Exec(r.Context(), `delete from plans where user_id = $1 and id = $2`, userID, id)
		return err
	}); err != nil {
		broke(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// loadPlans returns every plan of the user, or only the one with the given id.
func loadPlans(ctx context.Context, db interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}, userID string, id *string) ([]StoredPlan, error) {
	rows, err := db.Query(ctx, `
		select id, title, category, note, currency, budget, priority, status,
			to_char(created_on, 'YYYY-MM-DD'), to_char(deadline, 'YYYY-MM-DD'), to_char(save_from, 'YYYY-MM-DD'),
			(select coalesce(json_agg(json_build_object('id', id, 'title', title, 'done', done) order by position), '[]')
				from plan_steps where user_id = p.user_id and plan_id = p.id),
			(select coalesce(json_agg(json_build_object('id', id, 'title', title, 'planned', planned, 'due', to_char(due, 'YYYY-MM-DD')) order by position), '[]')
				from plan_items where user_id = p.user_id and plan_id = p.id),
			(select coalesce(json_agg(json_build_object('id', id, 'url', url) order by position), '[]')
				from plan_links where user_id = p.user_id and plan_id = p.id),
			'/api/photos/' || photo,
			(select coalesce(json_agg(json_strip_nulls(json_build_object('id', id, 'kind', kind, 'date', to_char(date, 'YYYY-MM-DD'),
				'amount', amount, 'note', note, 'itemId', item_id)) order by date, position), '[]')
				from transactions where user_id = p.user_id and plan_id = p.id)
		from plans p where user_id = $1 and ($2::text is null or id = $2) order by created_on, id`, userID, id)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[StoredPlan])
}

func savePlan(ctx context.Context, tx pgx.Tx, userID string, p Plan) error {
	var photo *string
	if p.Photo != nil {
		hash := strings.TrimPrefix(*p.Photo, photoPath)
		photo = &hash
	}
	// This also locks the plan's row, so two saves of one plan can't mix.
	_, err := tx.Exec(ctx, `
			insert into plans (user_id, id, title, category, note, currency, budget, priority, status, created_on, deadline, photo, save_from)
			values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text::date, $11::text::date, $12, $13::text::date)
			on conflict (user_id, id) do update set
				title = excluded.title, category = excluded.category, note = excluded.note, currency = excluded.currency,
				budget = excluded.budget, priority = excluded.priority, status = excluded.status,
				created_on = excluded.created_on, deadline = excluded.deadline, photo = excluded.photo, save_from = excluded.save_from`,
		userID, p.ID, p.Title, p.Category, p.Note, p.Currency, p.Budget, p.Priority, p.Status, p.CreatedOn, p.Deadline, photo, p.SaveFrom)
	if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok && pgErr.ConstraintName == "plans_photo" {
		return errNoPhoto
	}
	if err != nil {
		return err
	}
	// Rows that stay are updated, never deleted and added again: spending points at budget items.
	for _, list := range []struct {
		table, columns, types, update string
		rows                          any
	}{
		{"plan_steps", "title, done", "title text, done boolean", "title = excluded.title, done = excluded.done", p.Steps},
		{"plan_items", "title, planned, due", "title text, planned bigint, due date", "title = excluded.title, planned = excluded.planned, due = excluded.due", p.Items},
		{"plan_links", "url", "url text", "url = excluded.url", p.Links},
	} {
		if _, err := tx.Exec(ctx, fmt.Sprintf(`
				delete from %s where user_id = $1 and plan_id = $2
				and id not in (select x->>'id' from jsonb_array_elements($3::jsonb) x)`, list.table), userID, p.ID, list.rows); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, fmt.Sprintf(`
				insert into %s (user_id, plan_id, id, position, %s)
				select $1, $2, id, n, %[2]s
				from rows from (jsonb_to_recordset($3::jsonb) as (id text, %[3]s)) with ordinality as x (id, %[2]s, n)
				on conflict (user_id, plan_id, id) do update set position = excluded.position, %[4]s`,
			list.table, list.columns, list.types, list.update), userID, p.ID, list.rows); err != nil {
			return err
		}
	}
	return nil
}

func (p Plan) check() error {
	errs := []error{
		checkID("plan", p.ID),
		checkText("title", p.Title, 1, maxTitle),
		checkText("category", p.Category, 0, maxTitle),
		checkText("note", p.Note, 0, maxNote),
		checkAmount("budget", p.Budget),
		checkDate("createdOn", p.CreatedOn),
	}
	errs = append(errs, checkCurrency(p.Currency))
	if p.Photo != nil && !strings.HasPrefix(*p.Photo, photoPath) {
		errs = append(errs, errNoPhoto)
	}
	if p.Priority < 1 || p.Priority > 3 {
		errs = append(errs, errors.New("priority must be 1, 2 or 3"))
	}
	errs = append(errs, checkStatus(p.Status))
	if p.Deadline != nil {
		errs = append(errs, checkDate("deadline", *p.Deadline))
	}
	if p.SaveFrom != nil {
		errs = append(errs, checkDate("saveFrom", *p.SaveFrom))
		if p.Deadline != nil && *p.SaveFrom >= *p.Deadline { // as text, these dates sort like dates
			errs = append(errs, errors.New("saveFrom must be before the deadline"))
		}
	}
	errs = append(errs,
		checkRows("steps", p.Steps, maxRows, func(s Step) (string, error) {
			return s.ID, checkText("step title", s.Title, 1, maxTitle)
		}),
		checkRows("items", p.Items, maxRows, func(i Item) (string, error) {
			return i.ID, firstErr(checkText("item title", i.Title, 1, maxTitle), checkAmount("planned", i.Planned), p.checkDue(i))
		}),
		checkRows("links", p.Links, maxRows, func(l Link) (string, error) {
			// Only web addresses, so a link can never run code.
			if !strings.HasPrefix(l.URL, "https://") && !strings.HasPrefix(l.URL, "http://") {
				return l.ID, errors.New("links must start with http:// or https://")
			}
			return l.ID, checkText("link", l.URL, 1, maxURL)
		}))
	return firstErr(errs...)
}

// checkDue keeps item dates inside the plan: its deadline is the last day anything is paid.
func (p Plan) checkDue(i Item) error {
	if i.Due == nil {
		return nil
	}
	if err := checkDate("the date of a budget item", *i.Due); err != nil {
		return err
	}
	if p.Deadline == nil {
		return fmt.Errorf("the budget item %q is due %s, so the plan needs a deadline", i.Title, *i.Due)
	}
	if *i.Due > *p.Deadline {
		return fmt.Errorf("the budget item %q is due %s, which is after the plan's deadline %s", i.Title, *i.Due, *p.Deadline)
	}
	return nil
}

// firstErr returns the first real error.
func firstErr(errs ...error) error {
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}

func checkText(name, value string, low, high int) error {
	if n := utf8.RuneCountInString(value); n < low || n > high {
		if n == 0 {
			return fmt.Errorf("%s is missing", name)
		}
		return fmt.Errorf("%s can have at most %d characters", name, high)
	}
	if strings.ContainsRune(value, 0) { // Postgres can't store it
		return fmt.Errorf("%s has an invalid character", name)
	}
	return nil
}

func checkID(name, id string) error { return checkText(name+" id", id, 1, maxID) }

func checkAmount(name string, n int64) error {
	if n < 1 || n > maxAmount {
		return fmt.Errorf("%s must be a whole number above zero", name)
	}
	return nil
}

func checkStatus(s string) error {
	if !slices.Contains([]string{"idea", "active", "paused", "done", "cancelled"}, s) {
		return errors.New("status must be idea, active, paused, done or cancelled")
	}
	return nil
}

func checkCurrency(c string) error {
	if c != "UZS" && c != "USD" {
		return errors.New("currency must be UZS or USD")
	}
	return nil
}

func checkDate(name, value string) error {
	if d, err := time.Parse(time.DateOnly, value); err != nil || d.Year() < 1 {
		return fmt.Errorf("%s must be a date like 2027-01-31", name)
	}
	return nil
}

// checkRows wants the list to be there, even empty: a forgotten list must not delete what is stored.
func checkRows[T any](name string, rows []T, most int, check func(T) (id string, err error)) error {
	if rows == nil {
		return fmt.Errorf("%s is missing", name)
	}
	if len(rows) > most {
		return fmt.Errorf("%s can have at most %d rows", name, most)
	}
	seen := map[string]bool{}
	for _, row := range rows {
		id, err := check(row)
		if err := firstErr(checkID(name, id), err); err != nil {
			return err
		}
		if seen[id] {
			return fmt.Errorf("%s has the same id twice", name)
		}
		seen[id] = true
	}
	return nil
}
