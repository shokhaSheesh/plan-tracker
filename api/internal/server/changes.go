package server

import (
	"context"
	"errors"
	"net/http"
	"reflect"
	"slices"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	// Older changes are forgotten.
	keptChanges  = 300
	changesShown = 50
)

// Change is one entry of the history. Before and After hold only what differs.
type Change struct {
	ID     int64     `json:"id"`
	PlanID *string   `json:"planId"`
	Agent  *string   `json:"agent"`
	At     time.Time `json:"at"`
	Undone bool      `json:"undone"`
	// The change to the other plan when money moved between two. Undoing one undoes both.
	Pair *int64 `json:"pair"`
	// Null before a plan was made and after it was deleted. Both are null when a backup was restored.
	Before *StoredPlan `json:"before"`
	After  *StoredPlan `json:"after"`
	// Which of the plan's own fields changed, by their JSON name
	Fields []string `json:"fields"`
}

// conflict is why a change can't be undone. It is written for the user.
type conflict string

func (c conflict) Error() string { return string(c) }

const (
	errChangedSince conflict = "this was changed again later, so it can't be undone on its own. Undo the newer change first"
	errMoneyUsed    conflict = "this money is already used. Undo the spending or withdrawal first"
)

var errNoChange = errors.New("no such change")

// record runs work on one plan and writes what it changed into the history. work gets the plan as it is, or nil. by is the agent, or nil for the user.
// Changes of one user wait for each other, so none is lost and before is always right. It returns the plan afterwards,
// and the id of the change, or 0 when nothing changed.
func (s *Server) record(ctx context.Context, userID string, by *agent, planID string, work func(tx pgx.Tx, before *StoredPlan) error) (after *StoredPlan, id int64, err error) {
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := lockUser(ctx, tx, userID); err != nil {
			return err
		}
		before, err := findPlan(ctx, tx, userID, planID)
		if err != nil {
			return err
		}
		if err := work(tx, before); err != nil {
			return err
		}
		if after, err = findPlan(ctx, tx, userID, planID); err != nil || reflect.DeepEqual(before, after) {
			return err
		}
		id, err = addChange(ctx, tx, userID, &planID, by, before, after)
		return err
	})
	return after, id, err
}

func addChange(ctx context.Context, tx pgx.Tx, userID string, planID *string, by *agent, before, after *StoredPlan) (id int64, err error) {
	var name, key *string
	if by != nil {
		name, key = &by.name, &by.keyID
	}
	if err := tx.QueryRow(ctx, `insert into changes (user_id, plan_id, agent, agent_key, before, after) values ($1, $2, $3, $4, $5, $6) returning id`,
		userID, planID, name, key, before, after).Scan(&id); err != nil {
		return 0, err
	}
	_, err = tx.Exec(ctx, `
		delete from changes where user_id = $1
		and id <= (select id from changes where user_id = $1 order by id desc offset $2 limit 1)`, userID, keptChanges)
	return id, err
}

func lockUser(ctx context.Context, tx pgx.Tx, userID string) error {
	_, err := tx.Exec(ctx, `select 1 from users where id = $1 for no key update`, userID)
	return err
}

func findPlan(ctx context.Context, tx pgx.Tx, userID, id string) (*StoredPlan, error) {
	plans, err := loadPlans(ctx, tx, userID, &id)
	if err != nil || len(plans) == 0 {
		return nil, err
	}
	return &plans[0], nil
}

// listChanges returns the newest changes. ?before=<id> gives older ones, ?by=agent or ?by=you only theirs.
func (s *Server) listChanges(w http.ResponseWriter, r *http.Request, userID string) {
	by, older := r.URL.Query().Get("by"), int64(0)
	if text := r.URL.Query().Get("before"); text != "" {
		var err error
		if older, err = strconv.ParseInt(text, 10, 64); err != nil || older < 1 {
			fail(w, http.StatusBadRequest, "before must be the id of a change")
			return
		}
	}
	if !slices.Contains([]string{"", "agent", "you"}, by) {
		fail(w, http.StatusBadRequest, "by must be agent or you")
		return
	}
	// One more than is shown tells whether there are older ones.
	rows, err := s.pool.Query(r.Context(), `
		select id, plan_id, agent, at, undone, pair, before, after, '{}'::text[] from changes
		where user_id = $1 and ($2::bigint = 0 or id < $2) and ($3::text = '' or (agent is not null) = ($3 = 'agent'))
		order by id desc limit $4`, userID, older, by, changesShown+1)
	if err != nil {
		broke(w, r, err)
		return
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Change])
	if err != nil {
		broke(w, r, err)
		return
	}
	more := len(list) > changesShown
	list = list[:min(len(list), changesShown)]
	for i := range list {
		list[i].shorten()
	}
	reply(w, http.StatusOK, map[string]any{"changes": list, "more": more})
}

// toggleChange undoes a change, or does it again. The answer has the plan as it is now, or null when it is gone,
// and the other plan when money had moved between two.
func (s *Server) toggleChange(undo bool) func(http.ResponseWriter, *http.Request, string) {
	return func(w http.ResponseWriter, r *http.Request, userID string) {
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil {
			fail(w, http.StatusNotFound, "This change is no longer in the history")
			return
		}
		plan, other, err := s.toggle(r.Context(), userID, id, undo, nil)
		if c, ok := errors.AsType[conflict](err); ok {
			fail(w, http.StatusConflict, c.Error())
			return
		}
		if errors.Is(err, errNoChange) {
			fail(w, http.StatusNotFound, "This change is no longer in the history")
			return
		}
		if err != nil {
			broke(w, r, err)
			return
		}
		reply(w, http.StatusOK, map[string]any{"plan": plan, "other": other})
	}
}

// toggle with a key finds only changes that this agent key made. Both sides of a move change, or neither.
func (s *Server) toggle(ctx context.Context, userID string, id int64, undo bool, key *string) (plan, other *StoredPlan, err error) {
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := lockUser(ctx, tx, userID); err != nil {
			return err
		}
		var pair *int64
		var err error
		if plan, pair, err = toggleOne(ctx, tx, userID, id, undo, key); err != nil || pair == nil {
			return err
		}
		other, _, err = toggleOne(ctx, tx, userID, *pair, undo, key)
		return err
	})
	return plan, other, err
}

func toggleOne(ctx context.Context, tx pgx.Tx, userID string, id int64, undo bool, key *string) (plan *StoredPlan, pair *int64, err error) {
	var planID *string
	var from, to *StoredPlan
	var undone bool
	err = tx.QueryRow(ctx, `select plan_id, before, after, undone, pair from changes
		where user_id = $1 and id = $2 and ($3::uuid is null or agent_key = $3)`, userID, id, key).Scan(&planID, &to, &from, &undone, &pair)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && planID == nil {
		return nil, nil, errNoChange
	}
	if err != nil {
		return nil, nil, err
	}
	if plan, err = findPlan(ctx, tx, userID, *planID); err != nil {
		return nil, nil, err
	}
	if undone == undo { // Already so, for example after a click in another tab
		return plan, pair, nil
	}
	if !undo {
		from, to = to, from
	}
	next, err := revert(plan, from, to)
	if err != nil {
		return nil, nil, err
	}
	if err := replacePlan(ctx, tx, userID, *planID, plan, next); err != nil {
		return nil, nil, err
	}
	if _, err := tx.Exec(ctx, `update changes set undone = $3 where user_id = $1 and id = $2`, userID, id, undo); err != nil {
		return nil, nil, err
	}
	plan, err = findPlan(ctx, tx, userID, *planID)
	return plan, pair, err
}

func replacePlan(ctx context.Context, tx pgx.Tx, userID, id string, now, next *StoredPlan) error {
	if next == nil {
		_, err := tx.Exec(ctx, `delete from plans where user_id = $1 and id = $2`, userID, id)
		return err
	}
	if err := savePlan(ctx, tx, userID, next.Plan); err != nil {
		return err
	}
	var m MoneyChange
	had := map[string]Tx{}
	if now != nil {
		for _, t := range now.Transactions {
			had[t.ID] = t
		}
	}
	for _, t := range next.Transactions {
		if old, ok := had[t.ID]; !ok || !reflect.DeepEqual(old, t) {
			m.Put = append(m.Put, t)
		}
		delete(had, t.ID)
	}
	for id := range had {
		m.Remove = append(m.Remove, id)
	}
	return changeMoney(ctx, tx, userID, id, m)
}

// field reads one of a plan's own fields. The pointer it returns can also be written through.
type field struct {
	name string
	of   func(*Plan) any
}

var fields = []field{
	{"title", func(p *Plan) any { return &p.Title }},
	{"category", func(p *Plan) any { return &p.Category }},
	{"note", func(p *Plan) any { return &p.Note }},
	{"currency", func(p *Plan) any { return &p.Currency }},
	{"budget", func(p *Plan) any { return &p.Budget }},
	{"priority", func(p *Plan) any { return &p.Priority }},
	{"status", func(p *Plan) any { return &p.Status }},
	{"createdOn", func(p *Plan) any { return &p.CreatedOn }},
	{"deadline", func(p *Plan) any { return &p.Deadline }},
	{"saveFrom", func(p *Plan) any { return &p.SaveFrom }},
	{"photo", func(p *Plan) any { return &p.Photo }},
}

func (f field) same(a, b *StoredPlan) bool { return reflect.DeepEqual(f.of(&a.Plan), f.of(&b.Plan)) }

// revert takes the step from one state to another back out of the plan as it is now, and leaves everything else.
func revert(now, from, to *StoredPlan) (*StoredPlan, error) {
	if from == nil || to == nil {
		// The plan was made or deleted: that is all or nothing.
		if !reflect.DeepEqual(now, from) {
			return nil, errChangedSince
		}
		return to, nil
	}
	if now == nil {
		return nil, errChangedSince
	}
	next := *now
	for _, f := range fields {
		if f.same(from, to) {
			continue
		}
		if !f.same(now, from) {
			return nil, errChangedSince
		}
		reflect.ValueOf(f.of(&next.Plan)).Elem().Set(reflect.ValueOf(f.of(&to.Plan)).Elem())
	}
	var ok [4]bool
	next.Steps, ok[0] = revertRows(now.Steps, from.Steps, to.Steps, func(s Step) string { return s.ID })
	next.Items, ok[1] = revertRows(now.Items, from.Items, to.Items, func(i Item) string { return i.ID })
	next.Links, ok[2] = revertRows(now.Links, from.Links, to.Links, func(l Link) string { return l.ID })
	next.Transactions, ok[3] = revertRows(now.Transactions, from.Transactions, to.Transactions, func(t Tx) string { return t.ID })
	if slices.Contains(ok[:], false) {
		return nil, errChangedSince
	}
	// Amounts already in the plan can't change their currency.
	if next.Currency != now.Currency && len(next.Items)+len(next.Transactions) > 0 {
		return nil, errChangedSince
	}
	if next.check() != nil { // for example a start date after a newer deadline
		return nil, errChangedSince
	}
	const anyDay = "2000-01-01" // what is available doesn't depend on the day
	if has := next.summarize(anyDay).available(); has < 0 && has < now.summarize(anyDay).available() {
		return nil, errMoneyUsed
	}
	return &next, nil
}

func revertRows[T any](now, from, to []T, id func(T) string) ([]T, bool) {
	find := func(list []T, key string) int { return slices.IndexFunc(list, func(x T) bool { return id(x) == key }) }
	same := func(a []T, i int, b []T, j int) bool {
		return i < 0 && j < 0 || i >= 0 && j >= 0 && reflect.DeepEqual(a[i], b[j])
	}
	next := slices.Clone(now)
	for _, x := range from {
		f, t := find(from, id(x)), find(to, id(x))
		if same(from, f, to, t) {
			continue
		}
		i := find(next, id(x))
		if !same(next, i, from, f) {
			return nil, false
		}
		if t < 0 {
			next = slices.Delete(next, i, i+1)
		} else {
			next[i] = to[t]
		}
	}
	for t, x := range to {
		if find(from, id(x)) >= 0 {
			continue
		}
		if find(next, id(x)) >= 0 {
			return nil, false
		}
		next = slices.Insert(next, min(t, len(next)), x)
	}
	return next, true
}

// shorten leaves only what differs, so the history stays small to send.
func (c *Change) shorten() {
	b, a := c.Before, c.After
	if b != nil && a != nil {
		for _, f := range fields {
			if !f.same(b, a) {
				c.Fields = append(c.Fields, f.name)
			}
		}
		b.Steps, a.Steps = differ(b.Steps, a.Steps)
		b.Items, a.Items = differ(b.Items, a.Items)
		b.Links, a.Links = differ(b.Links, a.Links)
		b.Transactions, a.Transactions = differ(b.Transactions, a.Transactions)
	}
	for _, p := range []*StoredPlan{b, a} {
		if p == nil {
			continue
		}
		p.Note = ""
		if b == nil || a == nil {
			p.Steps, p.Items, p.Links, p.Transactions = []Step{}, []Item{}, []Link{}, []Tx{}
		}
	}
}

func differ[T any](a, b []T) ([]T, []T) {
	missing := func(from, in []T) []T {
		out := []T{}
		for _, x := range from {
			if !slices.ContainsFunc(in, func(y T) bool { return reflect.DeepEqual(x, y) }) {
				out = append(out, x)
			}
		}
		return out
	}
	return missing(a, b), missing(b, a)
}
