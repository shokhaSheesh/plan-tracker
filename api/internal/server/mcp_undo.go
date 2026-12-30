package server

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
)

const ownChangesShown = 20

type changesIn struct {
	PlanID string `json:"plan_id,omitempty" jsonschema:"only changes to this plan"`
}

type changesOut struct {
	Changes []changeOut `json:"changes" jsonschema:"newest first"`
}

type changeOut struct {
	ID        int64    `json:"change_id"`
	At        string   `json:"at" jsonschema:"in the user's time"`
	PlanID    string   `json:"plan_id"`
	PlanTitle string   `json:"plan_title"`
	What      []string `json:"what"`
	Undone    bool     `json:"undone"`
}

// ownChanges lists what this agent key changed, and nothing the user or another agent did.
func (t tools) ownChanges(ctx context.Context, in changesIn) (changesOut, error) {
	rows, err := t.s.pool.Query(ctx, `
		select id, plan_id, agent, at, undone, pair, before, after, '{}'::text[] from changes
		where user_id = $1 and agent_key = $2 and ($3::text = '' or plan_id = $3) order by id desc limit $4`,
		t.userID, t.agent.keyID, in.PlanID, ownChangesShown)
	if err != nil {
		return changesOut{}, err
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Change])
	if err != nil {
		return changesOut{}, err
	}
	out := changesOut{[]changeOut{}}
	for _, c := range list {
		c.shorten()
		plan := c.After
		if plan == nil {
			plan = c.Before
		}
		out.Changes = append(out.Changes, changeOut{c.ID, c.At.In(tashkent).Format("2006-01-02 15:04"), *c.PlanID, plan.Title, c.what(), c.Undone})
	}
	return out, nil
}

// what says in short lines what a shortened change did.
func (c Change) what() []string {
	if c.Before == nil {
		return []string{"created the plan"}
	}
	if c.After == nil {
		return []string{"deleted the plan"}
	}
	b, a := c.Before, c.After
	var lines []string
	if len(c.Fields) > 0 {
		lines = append(lines, "changed "+strings.Join(c.Fields, ", "))
	}
	lines = append(lines, compare("money", b.Transactions, a.Transactions, func(t Tx) (string, string) {
		return t.ID, fmt.Sprintf("%s %s %s on %s", t.Kind, money(t.Amount, a.Currency), a.Currency, t.Date)
	})...)
	lines = append(lines, compare("budget item", b.Items, a.Items, func(i Item) (string, string) { return i.ID, i.Title })...)
	lines = append(lines, compare("step", b.Steps, a.Steps, func(s Step) (string, string) { return s.ID, s.Title })...)
	lines = append(lines, compare("link", b.Links, a.Links, func(l Link) (string, string) { return l.ID, l.URL })...)
	return lines
}

// compare names the rows that were added, changed or removed.
func compare[T any](kind string, before, after []T, read func(T) (id, name string)) []string {
	has := func(list []T, id string) bool {
		return slices.ContainsFunc(list, func(x T) bool { other, _ := read(x); return other == id })
	}
	var lines []string
	for _, x := range after {
		id, name := read(x)
		verb := "added"
		if has(before, id) {
			verb = "changed"
		}
		lines = append(lines, fmt.Sprintf("%s %s: %s", verb, kind, name))
	}
	for _, x := range before {
		if id, name := read(x); !has(after, id) {
			lines = append(lines, fmt.Sprintf("removed %s: %s", kind, name))
		}
	}
	return lines
}

type undoIn struct {
	ID int64 `json:"change_id" jsonschema:"from the answer of the tool that made the change, or from list_my_changes"`
}

type undoOut struct {
	Other  *briefPlan `json:"other_plan,omitempty" jsonschema:"the other plan, when money had moved between two"`
	Undone bool       `json:"undone"`
	Plan   *fullPlan  `json:"plan,omitempty" jsonschema:"the plan as it is now. Left out when undoing took away a plan you had created"`
}

func (t tools) undo(ctx context.Context, in undoIn) (undoOut, error) {
	// Read first: once the change is saved, nothing may fail, or the agent would try it again.
	settings, err := loadSettings(ctx, t.s.pool, t.userID)
	if err != nil {
		return undoOut{}, err
	}
	plan, other, err := t.s.toggle(ctx, t.userID, in.ID, true, &t.agent.keyID)
	if errors.Is(err, errNoChange) {
		return undoOut{}, wrong("you made no change with this id. Use list_my_changes to find it. Only the user can undo what they or another agent did, on the History page")
	}
	if c, ok := errors.AsType[conflict](err); ok {
		return undoOut{}, wrong("nothing was changed: %s. If that newer change isn't yours, ask the user", c)
	}
	if err != nil {
		return undoOut{}, err
	}
	out := undoOut{Undone: true}
	if plan != nil {
		p := full(*plan, today(), settings.incomeDay())
		out.Plan = &p
	}
	if other != nil {
		b := brief(*other, today(), settings.incomeDay())
		out.Other = &b
	}
	return out, nil
}
