package server

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestMove(t *testing.T) {
	b, _ := loggedIn(t, "move@example.com")
	other, _ := loggedIn(t, "move-other@example.com")
	for _, id := range []string{"a", "b", "som"} {
		p := trip()
		p.ID, p.Title = id, "Plan "+id
		if id == "som" {
			p.Currency = "UZS"
		}
		b.put(204, p)
	}
	theirs := trip()
	theirs.ID = "theirs"
	other.put(204, theirs)
	b.want(204, "POST", "/api/plans/a/money", `{"put":[{"id":"d","kind":"deposit","date":"2026-12-01","amount":50000,"note":""}],"remove":[]}`)
	saved := func(a, c int64) {
		t.Helper()
		got := map[string]int64{}
		for _, p := range b.stored() {
			got[p.ID] = p.summarize(today()).available()
		}
		if got["a"] != a || got["b"] != c || got["som"] != 0 {
			t.Fatal(got)
		}
	}

	for body, status := range map[string]int{
		`{"from":"a","to":"b","amount":50001}`:     409,
		`{"from":"a","to":"som","amount":5}`:       409,
		`{"from":"a","to":"a","amount":5}`:         409,
		`{"from":"b","to":"a","amount":5}`:         409,
		`{"from":"a","to":"theirs","amount":5}`:    404,
		`{"from":"a","to":"b","amount":0}`:         400,
		`{"from":"a","to":"b","amount":-5}`:        400,
		`{"from":"a","to":"b","amount":5,"x":"y"}`: 400,
	} {
		b.want(status, "POST", "/api/move", body)
	}
	saved(50000, 0)

	res, raw := b.raw("POST", "/api/move", `{"from":"a","to":"b","amount":20000,"note":" cheaper "}`)
	var out moved
	if err := json.Unmarshal(raw, &out); res.StatusCode != 200 || err != nil || out.From.ID != "a" || out.To.Transactions[0].Note != "Moved from Plan a: cheaper" {
		t.Fatal(string(raw), err)
	}
	saved(30000, 20000)

	// Either side undoes both, and does both again.
	h := b.history("").Changes
	if *h[0].Pair != h[1].ID || *h[1].Pair != h[0].ID || h[1].ID != out.ChangeID {
		t.Fatal(text(h[:2]))
	}
	for _, c := range h[:2] {
		if got := b.toggle(200, c.ID, "undo"); !strings.Contains(got, `"id":"a"`) || !strings.Contains(got, `"id":"b"`) {
			t.Fatal(got)
		}
		saved(50000, 0)
		if h := b.history("").Changes; !h[0].Undone || !h[1].Undone {
			t.Fatal("only one side is marked")
		}
		b.toggle(200, c.ID, "redo")
		saved(30000, 20000)
	}

	// Once the money is used in the other plan, neither side moves back.
	b.want(204, "POST", "/api/plans/b/money", `{"put":[{"id":"s","kind":"spend","date":"2026-12-31","amount":100,"note":""}],"remove":[]}`)
	b.toggle(409, h[0].ID, "undo")
	b.toggle(409, h[1].ID, "undo")
	saved(30000, 19900)
}

func TestAgentMoves(t *testing.T) {
	b, _ := loggedIn(t, "agent-move@example.com")
	c := b.agent(true)
	var from, to fullPlan
	c.ok("create_plan", `{"title":"Bodrum","budget":1000,"currency":"USD"}`, &from)
	c.ok("create_plan", `{"title":"Laptop","budget":1000,"currency":"USD"}`, &to)
	c.ok("add_money", fmt.Sprintf(`{"plan_id":%q,"kind":"deposit","amount":500,"currency":"USD"}`, from.ID), nil)
	move := func(more string) string {
		return fmt.Sprintf(`{"from_plan_id":%q,"to_plan_id":%q,%s}`, from.ID, to.ID, more)
	}
	var out movedOut
	c.ok("move_money", move(`"amount":120.5,"currency":"USD"`), &out)
	if out.From.Saved != 379.5 || out.To.Saved != 120.5 || out.ChangeID == 0 {
		t.Fatalf("%+v", out)
	}
	c.refused("move_money", move(`"amount":120.5,"currency":"USD"`), "already moved between these plans today")
	c.refused("move_money", move(`"amount":120,"currency":"UZS"`), "these plans are in USD")
	c.refused("move_money", move(`"amount":400,"currency":"USD"`), "only 379.50 USD is available in Bodrum")
	c.refused("move_money", fmt.Sprintf(`{"from_plan_id":%q,"to_plan_id":"nope","amount":1,"currency":"USD"}`, from.ID), "no plan has this id")
	var undone undoOut
	for range 2 {
		c.ok("undo_change", fmt.Sprintf(`{"change_id":%d}`, out.ChangeID), &undone)
		if undone.Plan.Saved != 500 || undone.Other.ID != to.ID || undone.Other.Saved != 0 {
			t.Fatalf("%+v", undone)
		}
	}

	// Many at once can't move more than there is.
	var wg sync.WaitGroup
	for i := range 8 {
		wg.Go(func() {
			c.CallTool(t.Context(), &mcp.CallToolParams{Name: "move_money", Arguments: json.RawMessage(move(fmt.Sprintf(`"amount":%d,"currency":"USD"`, 150+i)))})
		})
	}
	wg.Wait()
	total := int64(0)
	for _, p := range b.stored() {
		has := p.summarize(today()).available()
		if total += has; has < 0 {
			t.Fatal("moved more than there was")
		}
	}
	if total != 50000 {
		t.Fatal("money appeared or vanished", total)
	}
}
