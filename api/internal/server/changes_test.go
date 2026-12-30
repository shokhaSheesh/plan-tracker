package server

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

type history struct {
	Changes []Change `json:"changes"`
	More    bool     `json:"more"`
}

func (b browser) history(query string) history {
	b.t.Helper()
	res, raw := b.raw("GET", "/api/changes"+query, "")
	var h history
	if err := json.Unmarshal(raw, &h); res.StatusCode != 200 || err != nil || h.Changes == nil {
		b.t.Fatal(res.StatusCode, string(raw), err)
	}
	return h
}

func (b browser) toggle(status int, id int64, action string) string {
	b.t.Helper()
	res, raw := b.raw("POST", fmt.Sprintf("/api/changes/%d/%s", id, action), "")
	if res.StatusCode != status {
		b.t.Fatalf("%s: got %d %s, want %d", action, res.StatusCode, raw, status)
	}
	return string(raw)
}

func (b browser) one() StoredPlan {
	b.t.Helper()
	plans := b.stored()
	if len(plans) != 1 {
		b.t.Fatal(plans)
	}
	return plans[0]
}

func text(v any) string { raw, _ := json.Marshal(v); return string(raw) }

func TestChangesUndo(t *testing.T) {
	b, _ := loggedIn(t, "undo@example.com")
	c := b.agent(true)
	const path, id = "/api/plans/trip%2F1%20%D1%9E", `"plan_id":"trip/1 ў"`
	undated := trip() // so its deadline can go
	undated.Items[0].Due = nil
	b.put(204, undated)
	b.put(204, undated) // nothing changed, so nothing is written down
	if h := b.history(""); len(h.Changes) != 1 || h.Changes[0].Before != nil || h.Changes[0].After == nil || h.Changes[0].Agent != nil || h.More {
		t.Fatal(text(h))
	}
	c.ok("add_money", `{`+id+`,"currency":"USD","kind":"deposit","amount":200}`, nil)
	withMoney := b.one()
	h := b.history("")
	deposit := h.Changes[0]
	if len(h.Changes) != 2 || *deposit.Agent != "Claude" || len(deposit.Fields) != 0 || len(deposit.Before.Transactions) != 0 ||
		len(deposit.After.Transactions) != 1 || len(deposit.After.Steps) != 0 || deposit.After.Note != "" {
		t.Fatal(text(h))
	}

	// Undoing an older change keeps what came later.
	c.ok("update_plan", `{`+id+`,"title":"Rome","deadline":""}`, nil)
	b.toggle(200, deposit.ID, "undo")
	if p := b.one(); p.Title != "Rome" || len(p.Transactions) != 0 {
		t.Fatal(text(p))
	}
	if again := b.toggle(200, deposit.ID, "undo"); !strings.Contains(again, "Rome") { // a second click changes nothing
		t.Fatal(again)
	}
	if h := b.history(""); len(h.Changes) != 3 || !h.Changes[1].Undone || h.Changes[0].Undone || strings.Join(h.Changes[0].Fields, " ") != "title deadline" {
		t.Fatal(text(h))
	}
	b.toggle(200, deposit.ID, "redo")
	rename := b.history("").Changes[0].ID
	b.toggle(200, rename, "undo")
	if got := b.one(); text(got) != text(withMoney) {
		t.Fatalf("got %s\nwant %s", text(got), text(withMoney))
	}

	// Changed again since: refused, and nothing moves.
	b.toggle(200, rename, "redo")
	c.ok("update_plan", `{`+id+`,"title":"Oslo"}`, nil)
	if out := b.toggle(409, rename, "undo"); !strings.Contains(out, "changed again later") {
		t.Fatal(out)
	}
	// Money that is spent can't disappear.
	b.want(204, "POST", path+"/money", `{"put":[{"id":"s","kind":"spend","date":"2026-12-31","amount":15000,"note":"","itemId":"hotel"}],"remove":[]}`)
	if out := b.toggle(409, deposit.ID, "undo"); !strings.Contains(out, "already used") {
		t.Fatal(out)
	}
	if p := b.one(); p.Title != "Oslo" || len(p.Transactions) != 2 {
		t.Fatal(text(p))
	}

	// Removing a budget item, a step and a link comes back in place, with the spending on the item.
	before := b.one()
	less := before.Plan
	less.Items, less.Steps, less.Links = less.Items[1:], less.Steps[1:], []Link{}
	b.put(204, less)
	if b.one().Transactions[0].ItemID != nil && b.one().Transactions[1].ItemID != nil {
		t.Fatal("spending still points at the item")
	}
	b.toggle(200, b.history("").Changes[0].ID, "undo")
	if got := b.one(); text(got) != text(before) {
		t.Fatalf("got %s\nwant %s", text(got), text(before))
	}

	// A deleted plan comes back whole, and can go again.
	b.want(204, "DELETE", path, "")
	b.want(204, "DELETE", path, "")
	gone := b.history("").Changes[0]
	if gone.After != nil || gone.Before == nil {
		t.Fatal(text(gone))
	}
	b.toggle(200, gone.ID, "undo")
	if got := b.one(); text(got) != text(before) {
		t.Fatalf("got %s\nwant %s", text(got), text(before))
	}
	if out := b.toggle(200, gone.ID, "redo"); strings.TrimSpace(out) != `{"other":null,"plan":null}` || len(b.stored()) != 0 {
		t.Fatal(out)
	}
	b.toggle(409, deposit.ID, "undo") // the plan is gone
}

func TestChangesUndoNewPlan(t *testing.T) {
	b, _ := loggedIn(t, "undo-new@example.com")
	c := b.agent(true)
	var p fullPlan
	c.ok("create_plan", `{"title":"Bike","budget":100,"currency":"USD"}`, &p)
	made := b.history("").Changes[0].ID
	c.ok("update_plan", fmt.Sprintf(`{"plan_id":%q,"currency":"UZS","budget":1000000}`, p.ID), nil)
	currency := b.history("").Changes[0].ID
	b.toggle(409, made, "undo") // changed since it was made
	c.ok("add_money", fmt.Sprintf(`{"plan_id":%q,"currency":"UZS","kind":"deposit","amount":5000}`, p.ID), nil)
	b.toggle(409, currency, "undo") // the so'm must not turn into dollars
	b.toggle(200, b.history("").Changes[0].ID, "undo")
	b.toggle(200, currency, "undo")
	b.toggle(200, made, "undo")
	if len(b.stored()) != 0 {
		t.Fatal("the plan is still there")
	}
}

func TestAgentUndo(t *testing.T) {
	b, id := loggedIn(t, "agent-undo@example.com")
	other, _ := loggedIn(t, "agent-undo-other@example.com")
	b.put(204, trip())
	c, twin, stranger := b.agent(true), b.agent(true), other.agent(true) // all with the same name
	const plan = `"plan_id":"trip/1 ў"`
	undo := func(id int64) string { return fmt.Sprintf(`{"change_id":%d}`, id) }
	mine := func(c agentClient) []changeOut {
		t.Helper()
		var out changesOut
		c.ok("list_my_changes", `{}`, &out)
		return out.Changes
	}

	var p fullPlan
	c.ok("add_money", `{`+plan+`,"currency":"USD","kind":"deposit","amount":500}`, &p)
	deposit := p.ChangeID
	if deposit == 0 {
		t.Fatal("no change id")
	}
	p = fullPlan{}
	c.ok("add_links", `{`+plan+`,"urls":[]}`, &p)
	if p.ChangeID != 0 {
		t.Fatal("an id for nothing")
	}
	c.ok("update_budget_items", `{`+plan+`,"add":[{"title":"Taxi","planned":20}],"change":[{"id":"food","planned":310}]}`, &p)
	items := p.ChangeID
	if list := mine(c); len(list) != 2 || list[0].ID != items || strings.Join(list[0].What, "; ") != "changed budget item: Food; added budget item: Taxi" ||
		list[1].ID != deposit || list[1].What[0] != "added money: deposit 500.00 USD on "+today() || list[1].Undone {
		t.Fatalf("%+v", list)
	}

	// Only its own: not the user's, not another key's with the same name, not another user's, not an old one without a key.
	made := b.history("?by=you").Changes[0].ID
	c.refused("undo_change", undo(made), "you made no change")
	twin.refused("undo_change", undo(items), "you made no change")
	stranger.refused("undo_change", undo(items), "you made no change")
	if len(mine(twin)) != 0 || len(mine(stranger)) != 0 {
		t.Fatal("sees changes of another key")
	}
	exec(t, `insert into changes (user_id, plan_id, agent) values ($1, 'trip/1 ў', 'Claude')`, id)
	c.refused("undo_change", undo(b.history("").Changes[0].ID), "you made no change")

	// The user's later change stays, and sending it twice undoes nothing else.
	renamed := b.one().Plan
	renamed.Title = "Mine"
	b.put(204, renamed)
	for range 2 {
		var out undoOut
		c.ok("undo_change", undo(items), &out)
		if !out.Undone || out.Plan.Title != "Mine" || len(out.Plan.Items) != 2 || out.Plan.Items[1].Planned != 300 || out.Plan.Saved != 500 {
			t.Fatalf("%+v", out)
		}
	}
	if list := mine(c); !list[0].Undone || list[1].Undone {
		t.Fatalf("%+v", list)
	}

	// Refused when the user built on it.
	b.want(204, "POST", "/api/plans/trip%2F1%20%D1%9E/money", `{"put":[{"id":"s","kind":"spend","date":"2026-12-31","amount":15000,"note":""}],"remove":[]}`)
	c.refused("undo_change", undo(deposit), "already used")

	// A plan it created goes away, but not once the user changed it.
	var bike fullPlan
	c.ok("create_plan", `{"title":"Bike","budget":100,"currency":"USD"}`, &bike)
	var gone undoOut
	if c.ok("undo_change", undo(bike.ChangeID), &gone); !gone.Undone || gone.Plan != nil || len(b.stored()) != 1 {
		t.Fatalf("%+v", gone)
	}
	c.ok("create_plan", `{"title":"Boat","budget":100,"currency":"USD"}`, &bike)
	b.want(204, "POST", "/api/plans/"+bike.ID+"/money", `{"put":[{"id":"m","kind":"deposit","date":"2026-12-31","amount":100,"note":""}],"remove":[]}`)
	c.refused("undo_change", undo(bike.ChangeID), "changed again later")
	if len(b.stored()) != 2 {
		t.Fatal("the user's money is gone")
	}
}

func TestChangesPrivateAndPaged(t *testing.T) {
	b, id := loggedIn(t, "changes@example.com")
	other, _ := loggedIn(t, "changes-other@example.com")
	c := b.agent(true)
	b.put(204, trip())
	c.ok("update_plan", `{"plan_id":"trip/1 ў","title":"By agent"}`, nil)
	mine := b.history("").Changes[0].ID
	if len(other.history("").Changes) != 0 {
		t.Fatal("sees another user's changes")
	}
	other.toggle(404, mine, "undo")
	b.toggle(404, 1<<60, "undo")
	b.want(404, "POST", "/api/changes/x/undo", "")
	b.want(400, "GET", "/api/changes?before=x", "")
	b.want(400, "GET", "/api/changes?by=x", "")
	if a, y := b.history("?by=agent"), b.history("?by=you"); len(a.Changes) != 1 || a.Changes[0].ID != mine || len(y.Changes) != 1 || y.Changes[0].Agent != nil {
		t.Fatal(text(a), text(y))
	}

	b.want(204, "PUT", "/api/backup", `{"plans":[],"settings":{}}`)
	restored := b.history("").Changes[0]
	if restored.PlanID != nil || restored.Before != nil || restored.After != nil {
		t.Fatal(text(restored))
	}
	b.toggle(404, restored.ID, "undo")

	exec(t, `insert into changes (user_id, plan_id) select $1, 'x' from generate_series(1, 400)`, id)
	b.put(204, trip())
	if n := count(t, `select count(*) from changes where user_id = $1`, id); n != keptChanges {
		t.Fatal(n)
	}
	seen, query := 0, ""
	for {
		h := b.history(query)
		seen += len(h.Changes)
		if !h.More {
			break
		}
		query = fmt.Sprintf("?before=%d", h.Changes[len(h.Changes)-1].ID)
	}
	if seen != keptChanges {
		t.Fatal(seen)
	}
}
