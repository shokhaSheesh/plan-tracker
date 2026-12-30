package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type withHeader struct{ key string }

func (h withHeader) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Authorization", "Bearer "+h.key)
	return http.DefaultTransport.RoundTrip(r)
}

func (b browser) key(write bool) (key, id string) {
	b.t.Helper()
	_, out := b.want(201, "POST", "/api/keys", fmt.Sprintf(`{"name":" Claude ","canWrite":%v}`, write))
	return out["key"], out["id"]
}

type agentClient struct {
	t *testing.T
	*mcp.ClientSession
}

func connect(t *testing.T, url, key string) (agentClient, error) {
	c, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil).Connect(t.Context(),
		&mcp.StreamableClientTransport{Endpoint: url + "/api/mcp", HTTPClient: &http.Client{Transport: withHeader{key}}, MaxRetries: -1}, nil)
	if err == nil {
		t.Cleanup(func() { c.Close() })
	}
	return agentClient{t, c}, err
}

func (b browser) agent(write bool) agentClient {
	b.t.Helper()
	key, _ := b.key(write)
	c, err := connect(b.t, b.url, key)
	if err != nil {
		b.t.Fatal(err)
	}
	return c
}

// ok calls a tool that must succeed, and reads its answer into out.
func (c agentClient) ok(tool, args string, out any) {
	c.t.Helper()
	res, err := c.CallTool(c.t.Context(), &mcp.CallToolParams{Name: tool, Arguments: json.RawMessage(args)})
	if err != nil {
		c.t.Fatal(tool, err)
	}
	text := res.Content[0].(*mcp.TextContent).Text
	if res.IsError {
		c.t.Fatal(tool, args, text)
	}
	if out != nil {
		if err := json.Unmarshal([]byte(text), out); err != nil {
			c.t.Fatal(text, err)
		}
	}
}

// refused calls a tool that must fail with a message containing want.
func (c agentClient) refused(tool, args, want string) {
	c.t.Helper()
	res, err := c.CallTool(c.t.Context(), &mcp.CallToolParams{Name: tool, Arguments: json.RawMessage(args)})
	text := fmt.Sprint(err)
	if err == nil {
		if !res.IsError {
			c.t.Fatalf("%s %s was accepted", tool, args)
		}
		text = res.Content[0].(*mcp.TextContent).Text
	}
	if !strings.Contains(text, want) {
		c.t.Fatalf("%s %s: got %q, want %q", tool, args, text, want)
	}
}

func (c agentClient) toolNames() string {
	c.t.Helper()
	list, err := c.ListTools(c.t.Context(), nil)
	if err != nil {
		c.t.Fatal(err)
	}
	var names []string
	for _, tool := range list.Tools {
		names = append(names, tool.Name)
	}
	slices.Sort(names)
	return strings.Join(names, " ")
}

func TestAgentKeys(t *testing.T) {
	b, id := loggedIn(t, "keys@example.com")
	other, _ := loggedIn(t, "keys-other@example.com")
	key, keyID := b.key(true)
	if !strings.HasPrefix(key, "pt_") || len(key) < 28 {
		t.Fatal(key)
	}
	if n := count(t, `select count(*) from agent_keys where user_id = $1 and key_hash = $2 and name = 'Claude'`, id, hashToken(key)); n != 1 {
		t.Fatal("key not stored as a hash")
	}
	if _, raw := b.raw("GET", "/api/keys", ""); strings.Contains(string(raw), key) || !strings.Contains(string(raw), `"lastUsedAt":null`) {
		t.Fatal(string(raw))
	}
	if _, raw := other.raw("GET", "/api/keys", ""); strings.TrimSpace(string(raw)) != "[]" {
		t.Fatal(string(raw))
	}

	// A key opens only the agent tools, and a login only the rest.
	for _, path := range []string{"/api/plans", "/api/keys", "/api/settings"} {
		browser{t, b.url, b.c, key}.want(401, "GET", path, "")
	}
	b.want(401, "POST", "/api/mcp", "{}")
	for _, bad := range []string{"", "pt_", "pt_wrong", key + "x", strings.TrimPrefix(key, "pt_")} {
		if _, err := connect(t, b.url, bad); err == nil {
			t.Fatal("accepted", bad)
		}
	}

	c, err := connect(t, b.url, key)
	if err != nil {
		t.Fatal(err)
	}
	c.ok("list_plans", `{}`, nil)
	if n := count(t, `select count(*) from agent_keys where id = $1 and last_used_at > now() - interval '1 minute'`, keyID); n != 1 {
		t.Fatal("last use not recorded")
	}
	other.want(204, "DELETE", "/api/keys/"+keyID, "") // not theirs, so nothing happens
	c.ok("list_plans", `{}`, nil)
	b.want(204, "DELETE", "/api/keys/"+keyID, "")
	b.want(204, "DELETE", "/api/keys/not-an-id", "")
	if _, err := c.CallTool(t.Context(), &mcp.CallToolParams{Name: "list_plans", Arguments: struct{}{}}); err == nil {
		t.Fatal("a key that is off still works")
	}

	b.want(400, "POST", "/api/keys", `{"name":"  ","canWrite":true}`)
	b.want(400, "POST", "/api/keys", `{"name":"`+strings.Repeat("a", 61)+`"}`)
	var wg sync.WaitGroup
	for range maxKeys + 5 {
		wg.Go(func() { b.raw("POST", "/api/keys", `{"name":"many"}`) })
	}
	wg.Wait()
	if n := count(t, `select count(*) from agent_keys where user_id = $1`, id); n != maxKeys {
		t.Fatal(n)
	}
}

func TestAgentReadOnly(t *testing.T) {
	b, _ := loggedIn(t, "agent-read@example.com")
	b.put(204, trip())
	c := b.agent(false)
	if names := c.toolNames(); names != "check_affordability get_plan list_plans" {
		t.Fatal(names)
	}
	c.ok("get_plan", `{"plan_id":"trip/1 ў"}`, nil)
	c.refused("update_plan", `{"plan_id":"trip/1 ў","title":"x"}`, "unknown tool")
	c.refused("set_monthly_amount", `{"amount":1,"currency":"USD"}`, "unknown tool")
	c.refused("add_money", `{"plan_id":"trip/1 ў","kind":"deposit","amount":1,"currency":"USD"}`, "unknown tool")
}

func TestAgentPrivate(t *testing.T) {
	mine, _ := loggedIn(t, "agent-a@example.com")
	theirs, _ := loggedIn(t, "agent-b@example.com")
	theirs.put(204, trip())
	c := mine.agent(true)
	const id = `"plan_id":"trip/1 ў"`
	c.refused("get_plan", `{`+id+`}`, "no plan has this id")
	c.refused("update_plan", `{`+id+`,"title":"x"}`, "no plan has this id")
	c.refused("add_money", `{`+id+`,"kind":"deposit","amount":1,"currency":"USD"}`, "no plan has this id")
	c.refused("update_steps", `{`+id+`,"add":["x"]}`, "no plan has this id")
	c.refused("update_budget_items", `{`+id+`,"add":[]}`, "no plan has this id")
	c.refused("add_links", `{`+id+`,"urls":[]}`, "no plan has this id")
	c.refused("get_plan", `{"plan_id":""}`, "no plan has this id")
	var list listOut
	if c.ok("list_plans", `{}`, &list); len(list.Plans) != 0 {
		t.Fatal(list)
	}
	same(t, theirs.list(), []Plan{trip()})
}

func TestAgentPlans(t *testing.T) {
	b, _ := loggedIn(t, "agent-plans@example.com")
	c := b.agent(true)
	if names := c.toolNames(); strings.Contains(names, "delete") || len(strings.Fields(names)) != 14 {
		t.Fatal(names)
	}
	next := time.Now().AddDate(1, 0, 0).Format(time.DateOnly)
	var p fullPlan
	c.ok("create_plan", `{"title":" Bike ","budget":1200.50,"currency":"USD","category":"Fun","deadline":"`+next+`","steps":["Compare"],
		"budget_items":[{"title":"Helmet","planned":80.25}],"links":["https://example.com/a","https://example.com/a"]}`, &p)
	if p.Title != "Bike" || p.Budget != 1200.5 || p.Status != "active" || p.Priority != "medium" || p.Pace != "on_track" ||
		len(p.Steps) != 1 || len(p.Items) != 1 || p.Items[0].Planned != 80.25 || len(p.Links) != 1 {
		t.Fatalf("%+v", p)
	}
	stored := b.stored()
	if len(stored) != 1 || stored[0].Budget != 120050 || stored[0].Items[0].Planned != 8025 || stored[0].CreatedOn != today() {
		t.Fatalf("%+v", stored)
	}
	id := fmt.Sprintf(`"plan_id":%q`, p.ID)

	c.ok("update_plan", `{`+id+`,"priority":"high","note":"Blue one"}`, &p)
	if p.Priority != "high" || p.Note != "Blue one" || p.Title != "Bike" || p.Deadline != next || len(p.Steps) != 1 {
		t.Fatalf("%+v", p)
	}
	p = fullPlan{}
	c.ok("update_plan", `{`+id+`,"deadline":"","status":"paused"}`, &p)
	if p.Deadline != "" || p.DaysLeft != nil || p.Status != "paused" || p.Pace != "" {
		t.Fatalf("%+v", p)
	}
	c.ok("update_steps", fmt.Sprintf(`{%s,"add":["Buy"],"done":[%q]}`, id, p.Steps[0].ID), &p)
	if len(p.Steps) != 2 || !p.Steps[0].Done || p.Steps[1].Done || p.Steps[1].Title != "Buy" {
		t.Fatalf("%+v", p.Steps)
	}
	c.ok("update_steps", fmt.Sprintf(`{%s,"not_done":[%q]}`, id, p.Steps[0].ID), &p)
	c.ok("update_budget_items", fmt.Sprintf(`{%s,"add":[{"title":"Lock","planned":20}],"change":[{"id":%q,"planned":90}]}`, id, p.Items[0].ID), &p)
	if p.Steps[0].Done || len(p.Items) != 2 || p.Items[0].Title != "Helmet" || p.Items[0].Planned != 90 {
		t.Fatalf("%+v", p)
	}
	c.ok("add_links", `{`+id+`,"urls":["https://example.com/a","http://example.com/b"]}`, &p)
	if len(p.Links) != 2 {
		t.Fatal(p.Links)
	}

	for _, bad := range [][3]string{
		{"create_plan", `{"title":"","budget":1,"currency":"USD"}`, "title is missing"},
		{"create_plan", `{"title":"x","budget":1,"currency":"EUR"}`, "currency must be"},
		{"create_plan", `{"title":"x","budget":1.5,"currency":"UZS"}`, "whole number of so'm"},
		{"create_plan", `{"title":"x","budget":1,"currency":"USD","deadline":"soon"}`, "deadline must be a date"},
		{"create_plan", `{"title":"x","currency":"USD"}`, "budget"},
		{"create_plan", `{"title":"x","budget":1,"currency":"USD","links":["javascript:alert(1)"]}`, "links must start"},
		{"update_plan", `{` + id + `,"priority":"urgent"}`, "priority must be"},
		{"update_plan", `{` + id + `,"status":"deleted"}`, "status must be"},
		{"update_plan", `{` + id + `,"currency":"UZS","budget":5}`, "already has money or budget items in USD"},
		{"update_plan", `{` + id + `,"photo":"x"}`, "photo"},
		{"update_steps", `{` + id + `,"add":["x"],"done":["nope"]}`, `no step has the id "nope"`},
		{"update_budget_items", `{` + id + `,"change":[{"id":"nope"}]}`, `no budget item has the id "nope"`},
		{"list_plans", `{"status":"late"}`, "status must be"},
		{"delete_plan", `{` + id + `}`, "unknown tool"},
	} {
		c.refused(bad[0], bad[1], bad[2])
	}
	if after := b.stored(); len(after) != 1 || len(after[0].Steps) != 2 {
		t.Fatal("a refused call changed something")
	}
}

func TestAgentItemDates(t *testing.T) {
	b, _ := loggedIn(t, "agent-dates@example.com")
	c := b.agent(true)
	in := func(months int) string { return addMonths(day(today()), months).Format(time.DateOnly) }
	var p fullPlan
	c.ok("create_plan", fmt.Sprintf(`{"title":"Bodrum","budget":1800,"currency":"USD","deadline":%q,"budget_items":[
		{"title":"Hotel","planned":900,"due":%q},{"title":"Food","planned":700}]}`, in(6), in(2)), &p)
	if p.Items[0].Due != in(2) || p.Items[1].Due != "" || p.Monthly != 450 {
		t.Fatalf("%+v", p)
	}
	id := fmt.Sprintf(`"plan_id":%q`, p.ID)
	change := func(due string) string {
		return fmt.Sprintf(`{%s,"change":[{"id":%q,"due":%q}]}`, id, p.Items[0].ID, due)
	}
	c.refused("update_budget_items", change(in(7)), "after the plan's deadline")
	c.refused("update_budget_items", change("soon"), "must be a date")
	c.refused("update_plan", `{`+id+`,"deadline":""}`, `the budget item "Hotel" is due`)
	c.ok("update_budget_items", change(in(3)), &p)
	if p.Items[0].Due != in(3) || p.Items[0].Planned != 900 || p.Monthly != 300 {
		t.Fatalf("%+v", p)
	}
	remove := change("")
	p = fullPlan{}
	c.ok("update_budget_items", remove, &p)
	if p.Items[0].Due != "" || b.stored()[0].Items[0].Due != nil {
		t.Fatalf("%+v", p.Items)
	}
}

func TestAgentAffords(t *testing.T) {
	b, _ := loggedIn(t, "agent-afford@example.com")
	other, _ := loggedIn(t, "agent-afford-other@example.com")
	c := b.agent(true)
	in := func(months int) string { return addMonths(day(today()), months).Format(time.DateOnly) }
	later := func(iso string) string { return addMonths(day(iso), 2).Format(time.DateOnly) }
	var trip, small fullPlan
	c.ok("create_plan", fmt.Sprintf(`{"title":"Bodrum","budget":1200,"currency":"USD","deadline":%q,"budget_items":[{"title":"Hotel","planned":300,"due":%q}]}`, in(6), in(3)), &trip)
	c.refused("check_affordability", `{}`, "hasn't set what they can save")

	var set monthlyOut
	c.ok("set_monthly_amount", `{"amount":250,"currency":"USD"}`, &set)
	if set.CanSave.Amount != 250 || set.Before != nil {
		t.Fatalf("%+v", set)
	}
	c.refused("set_monthly_amount", `{"amount":0,"currency":"USD"}`, "above zero")
	c.refused("set_monthly_amount", `{"amount":5,"currency":"EUR"}`, "currency must be")
	if _, raw := b.raw("GET", "/api/settings", ""); !strings.Contains(string(raw), `"amount":25000,"currency":"USD"`) {
		t.Fatal(string(raw))
	}
	if _, raw := other.raw("GET", "/api/settings", ""); !strings.Contains(string(raw), `"capacity":null`) {
		t.Fatal("changed another user's amount")
	}
	var list listOut
	if c.ok("list_plans", `{}`, &list); list.CanSave == nil || list.CanSave.Amount != 250 {
		t.Fatalf("%+v", list.CanSave)
	}

	check := func(args string) (out affordOut) {
		t.Helper()
		c.ok("check_affordability", args, &out)
		return out
	}
	if out := check(`{}`); !out.Fits || out.FitsBefore != nil || out.Needed != 200 || out.Spare != 50 || len(out.Plans) != 1 || !out.Plans[0].OnTime || out.Plans[0].Next != 200 {
		t.Fatalf("%+v", out)
	}
	// A more important plan pushes the trip back, with the hotel. Nothing is saved.
	out := check(fmt.Sprintf(`{"new_plan":{"title":"Laptop","budget":600,"currency":"USD","priority":"high","deadline":%q}}`, in(6)))
	if out.Fits || !*out.FitsBefore || out.Needed != 300 || len(out.Plans) != 2 {
		t.Fatalf("%+v", out)
	}
	for _, p := range out.Plans {
		if p.Title == "Laptop" && (p.ID != "" || !p.OnTime) ||
			p.Title == "Bodrum" && (p.ID != trip.ID || p.OnTime || p.MoveTo != later(in(6)) || len(p.Items) != 1 || p.Items[0].ID != trip.Items[0].ID || p.Items[0].Due != later(in(3))) {
			t.Fatalf("%+v", p)
		}
	}
	if out := check(fmt.Sprintf(`{"change":{"plan_id":%q,"budget":2400}}`, trip.ID)); out.Fits || out.Needed != 400 {
		t.Fatalf("%+v", out)
	}
	if out := check(fmt.Sprintf(`{"monthly":{"amount":500,"currency":"USD"},"change":{"plan_id":%q,"budget":2400}}`, trip.ID)); !out.Fits || out.Monthly.Amount != 500 {
		t.Fatalf("%+v", out)
	}
	if stored := b.stored(); len(stored) != 1 || stored[0].Budget != 120000 || *stored[0].Deadline != in(6) {
		t.Fatal("a check changed something")
	}
	c.refused("check_affordability", `{"new_plan":{"title":"x","budget":1,"currency":"USD"}}`, "give the new plan a deadline")
	c.refused("check_affordability", `{"change":{"plan_id":"nope"}}`, "no plan has this id")
	c.refused("check_affordability", fmt.Sprintf(`{"change":{"plan_id":%q,"deadline":%q}}`, trip.ID, in(1)), "after the plan's deadline")

	c.ok("create_plan", fmt.Sprintf(`{"title":"Tyres","budget":1200000,"currency":"UZS","deadline":%q}`, in(6)), &small)
	c.refused("check_affordability", `{}`, "no dollar rate")
	b.want(204, "PATCH", "/api/settings", `{"rate":{"som":12000,"date":"2026-12-30","manual":false}}`)
	if out := check(`{}`); !out.Fits || out.Needed != 217 || out.Rate == nil || out.Rate.Som != 12000 {
		t.Fatalf("%+v", out)
	}
	if c.ok("set_monthly_amount", `{"amount":3000000,"currency":"UZS"}`, &set); set.Before.Amount != 250 || set.Before.Currency != "USD" {
		t.Fatalf("%+v", set)
	}
	if out := check(`{}`); !out.Fits || out.Monthly.Currency != "UZS" {
		t.Fatalf("%+v", out)
	}
}

func TestAgentIncomeDay(t *testing.T) {
	b, _ := loggedIn(t, "agent-income@example.com")
	c := b.agent(true)
	now := day(today())
	set := func(day int) (out incomeDayOut) {
		t.Helper()
		c.ok("set_income_day", fmt.Sprintf(`{"day":%d}`, day), &out)
		return out
	}
	var p fullPlan
	c.ok("create_plan", fmt.Sprintf(`{"title":"Bodrum","budget":600,"currency":"USD","deadline":%q}`, addMonths(now, 6).Format(time.DateOnly)), &p)
	if p.NextPayment != "" {
		t.Fatalf("%+v", p)
	}
	id := fmt.Sprintf(`"plan_id":%q`, p.ID)
	if out := set(now.Day()); out.Before != 0 || !out.Income.Today || out.Income.Next != today() {
		t.Fatalf("%+v", out)
	}
	c.ok("get_plan", `{`+id+`}`, &p)
	if p.NextPayment != today() {
		t.Fatalf("%+v", p)
	}
	// Moved money isn't income, so today's payment is still due.
	var other fullPlan
	c.ok("create_plan", `{"title":"Old trip","budget":60,"currency":"USD"}`, &other)
	c.ok("add_money", fmt.Sprintf(`{"plan_id":%q,"kind":"deposit","amount":60,"currency":"USD"}`, other.ID), nil)
	c.ok("move_money", fmt.Sprintf(`{"from_plan_id":%q,"to_plan_id":%q,"amount":60,"currency":"USD"}`, other.ID, p.ID), nil)
	if c.ok("get_plan", `{`+id+`}`, &p); p.NextPayment != today() || p.Saved != 60 {
		t.Fatalf("%+v", p)
	}
	each := p.Monthly
	// Once today's payment is in, the next one is next month's, for the same amount.
	p = fullPlan{}
	c.ok("add_money", fmt.Sprintf(`{%s,"kind":"deposit","amount":%v,"currency":"USD"}`, id, each), &p)
	if next := payDate(now.AddDate(0, 0, 1), now.Day()).Format(time.DateOnly); p.NextPayment != next || p.Monthly != each {
		t.Fatalf("%+v", p)
	}
	c.ok("set_monthly_amount", fmt.Sprintf(`{"amount":%v,"currency":"USD"}`, each), nil)
	var afford affordOut
	if c.ok("check_affordability", `{}`, &afford); !afford.Fits || afford.NextOn != p.NextPayment || afford.Needed != each {
		t.Fatalf("%+v", afford)
	}
	c.refused("set_income_day", `{"day":32}`, "from 1 to 31")
	c.refused("set_income_day", `{"day":-1}`, "from 1 to 31")
	var list listOut
	if c.ok("list_plans", `{}`, &list); list.Income == nil || list.Income.Day != now.Day() || list.CanSave == nil {
		t.Fatalf("%+v", list.Income)
	}
	if out := set(0); out.Income != nil || out.Before != now.Day() {
		t.Fatalf("%+v", out)
	}
}

func TestAgentMoney(t *testing.T) {
	b, _ := loggedIn(t, "agent-money@example.com")
	b.put(204, trip())
	c := b.agent(true)
	const id = `"plan_id":"trip/1 ў","currency":"USD"`
	var p fullPlan
	c.ok("add_money", `{`+id+`,"kind":"deposit","amount":300.10,"note":" salary "}`, &p)
	if p.Saved != 300.1 || len(p.Money) != 1 || p.Money[0].Date != today() || p.Money[0].Note != "salary" {
		t.Fatalf("%+v", p)
	}
	c.refused("add_money", `{`+id+`,"kind":"deposit","amount":300.10}`, "nothing was added")
	c.ok("add_money", `{`+id+`,"kind":"deposit","amount":300.10,"allow_duplicate":true}`, &p)
	c.ok("add_money", `{`+id+`,"kind":"withdraw","amount":100.20,"date":"2026-12-01"}`, &p)
	c.ok("add_money", `{`+id+`,"kind":"spend","amount":400,"budget_item_id":"hotel"}`, &p)
	if p.Saved != 500 || p.Spent != 400 || p.Available != 100 || p.Items[0].Spent != 400 || p.Items[1].Spent != 0 {
		t.Fatalf("%+v", p)
	}
	for _, bad := range [][2]string{
		{`{` + id + `,"kind":"spend","amount":100.01}`, "only 100.00 USD is available"},
		{`{` + id + `,"kind":"deposit","amount":-5}`, "above zero"},
		{`{` + id + `,"kind":"gift","amount":5}`, "kind must be"},
		{`{` + id + `,"kind":"deposit","amount":5,"date":"2999-01-01"}`, "future"},
		{`{` + id + `,"kind":"deposit","amount":5,"budget_item_id":"hotel"}`, "only for spend"},
		{`{` + id + `,"kind":"spend","amount":5,"budget_item_id":"nope"}`, "must be an item"},
		{`{"plan_id":"trip/1 ў","currency":"UZS","kind":"deposit","amount":500000}`, "this plan is in USD"},
	} {
		c.refused("add_money", bad[0], bad[1])
	}
	// Many withdrawals at once can't take out more than there is.
	var wg sync.WaitGroup
	for i := range 8 {
		wg.Go(func() {
			c.CallTool(t.Context(), &mcp.CallToolParams{Name: "add_money", Arguments: json.RawMessage(fmt.Sprintf(`{%s,"kind":"withdraw","amount":%d}`, id, 30+i))})
		})
	}
	wg.Wait()
	c.ok("get_plan", `{"plan_id":"trip/1 ў"}`, &p)
	if p.Available < 0 || p.Available >= 100 {
		t.Fatal(p.Available)
	}
}

func TestAgentList(t *testing.T) {
	b, _ := loggedIn(t, "agent-list@example.com")
	add := func(id, currency, status, created, from, deadline string) {
		b.put(204, Plan{ID: id, Title: id, Currency: currency, Budget: 1_000_000, Priority: 1, Status: status, CreatedOn: created,
			SaveFrom: optional(from), Deadline: optional(deadline), Steps: []Step{}, Items: []Item{}, Links: []Link{}})
	}
	now := day(today())
	at := func(months int) string { return addMonths(now, months).Format(time.DateOnly) }
	add("Late", "UZS", "active", at(-5), "", at(-1))
	add("Behind", "USD", "active", at(-6), "", at(6))
	add("Later", "USD", "active", at(0), at(2), at(4))
	add("Paused", "USD", "paused", at(-6), "", at(-1))
	c := b.agent(false)
	titles := func(args string) string {
		var out listOut
		c.ok("list_plans", args, &out)
		var names []string
		for _, p := range out.Plans {
			names = append(names, p.Title)
		}
		slices.Sort(names)
		return strings.Join(names, " ")
	}
	for args, want := range map[string]string{
		`{}`: "Behind Late Later Paused", `{"needs_attention":true}`: "Behind Late", `{"status":"paused"}`: "Paused", `{"search":"LATE"}`: "Late Later",
	} {
		if got := titles(args); got != want {
			t.Errorf("%s: got %q, want %q", args, got, want)
		}
	}
	var out listOut
	c.ok("list_plans", `{}`, &out)
	if len(out.Totals) != 2 || out.Totals[0].Currency != "UZS" || out.Totals[1].Left != 20_000 || out.Totals[1].Monthly != 1_667 {
		t.Fatalf("%+v", out.Totals)
	}
}

// A host charges for a request as long as it is open, and cuts it off in the end.
func TestAgentRequestsEnd(t *testing.T) {
	b, _ := loggedIn(t, "agent-listen@example.com")
	key, _ := b.key(true)
	c, err := connect(t, b.url, key)
	if err != nil {
		t.Fatal(err)
	}
	if tools := c.InitializeResult().Capabilities.Tools; tools == nil || tools.ListChanged {
		t.Fatal("says the tools can change")
	}
	const version = "2026-07-28"
	b.token, b.c.Timeout = key, 5*time.Second
	_, raw := b.raw("POST", "/api/mcp", `{"jsonrpc":"2.0","id":1,"method":"subscriptions/listen","params":{"notifications":{"toolsListChanged":true},
		"_meta":{"io.modelcontextprotocol/protocolVersion":"`+version+`","io.modelcontextprotocol/clientInfo":{"name":"t","version":"1"},"io.modelcontextprotocol/clientCapabilities":{}}}}`,
		"Content-Type", "application/json", "Accept", "application/json, text/event-stream", "MCP-Protocol-Version", version, "Mcp-Method", "subscriptions/listen")
	if !strings.Contains(string(raw), `"code":-32601`) { // method not found
		t.Fatal(string(raw))
	}
}
