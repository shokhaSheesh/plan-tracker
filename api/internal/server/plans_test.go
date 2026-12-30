package server

import (
	"encoding/json"
	"fmt"
	"net/url"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// loggedIn makes a user and an access token directly, without a password.
func loggedIn(t *testing.T, email string) (browser, string) {
	t.Helper()
	b := newBrowser(t)
	var id string
	if err := pool.QueryRow(t.Context(), `insert into users (email, password_hash) values ($1, 'x') returning id`, email).Scan(&id); err != nil {
		t.Fatal(err)
	}
	var session string
	if err := pool.QueryRow(t.Context(), `insert into sessions (user_id, token_hash, expires_at) values ($1, sha256(convert_to($2, 'UTF8')), now() + interval '1 hour') returning id`, id, email).Scan(&session); err != nil {
		t.Fatal(err)
	}
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{ID: session, Subject: id, ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour))}).SignedString(secret)
	if err != nil {
		t.Fatal(err)
	}
	b.token = token
	return b, id
}

func (b browser) list() []Plan {
	b.t.Helper()
	res, raw := b.raw("GET", "/api/plans", "")
	var plans []Plan
	if err := json.Unmarshal(raw, &plans); res.StatusCode != 200 || err != nil || plans == nil {
		b.t.Fatal(res.StatusCode, string(raw), err)
	}
	return plans
}

func (b browser) stored() []StoredPlan {
	b.t.Helper()
	_, raw := b.raw("GET", "/api/plans", "")
	var plans []StoredPlan
	if err := json.Unmarshal(raw, &plans); err != nil {
		b.t.Fatal(string(raw), err)
	}
	return plans
}

func (b browser) put(status int, p Plan) {
	b.t.Helper()
	body, _ := json.Marshal(p)
	if res, raw := b.raw("PUT", "/api/plans/"+url.PathEscape(p.ID), string(body)); res.StatusCode != status {
		b.t.Fatalf("put %q: got %d %s, want %d", p.ID, res.StatusCode, raw, status)
	}
}

func trip() Plan {
	deadline, saveFrom, hotel := "2027-04-20", "2027-02-01", "2027-03-15"
	return Plan{
		ID: "trip/1 ў", Title: "Istanbul <b>'\"", Category: "Travel", Note: "line\nline 😀", Currency: "USD", Budget: maxAmount,
		Priority: 2, Status: "active", CreatedOn: "2026-12-31", Deadline: &deadline, SaveFrom: &saveFrom,
		Steps: []Step{{"s2", "Visa", true}, {"s1", "Flights", false}},
		Items: []Item{{"hotel", "Hotel", 50000, &hotel}, {"food", "Food", 30000, nil}},
		Links: []Link{{"l1", "https://example.com/?a=1&b=%zz"}},
	}
}

func same(t *testing.T, got, want []Plan) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
}

func TestPlanLifecycle(t *testing.T) {
	b, _ := loggedIn(t, "plans@example.com")
	same(t, b.list(), []Plan{})
	p := trip()
	b.put(204, p)
	same(t, b.list(), []Plan{p})
	b.put(204, p)
	same(t, b.list(), []Plan{p})

	p.Title, p.Deadline, p.SaveFrom, p.Status = "Ankara", nil, nil, "paused"
	p.Steps = []Step{{"s1", "Flights booked", true}, {"s3", "Pack", false}, {"s2", "Visa", true}}
	p.Items, p.Links = p.Items[1:], []Link{}
	b.put(204, p)
	same(t, b.list(), []Plan{p})

	older := trip()
	older.ID, older.CreatedOn = "older", "2026-01-01"
	b.put(204, older)
	same(t, b.list(), []Plan{older, p})

	path := "/api/plans/" + url.PathEscape(p.ID)
	b.want(204, "DELETE", path, "")
	b.want(204, "DELETE", path, "")
	same(t, b.list(), []Plan{older})
}

func TestSaveFrom(t *testing.T) {
	b, _ := loggedIn(t, "savefrom@example.com")
	p := trip()
	for _, bad := range []string{"2027-04-20", "2027-05-01", "2027-02-30", "soon", ""} {
		p.SaveFrom = &bad
		b.put(400, p)
	}
	good := "2027-04-19"
	p.SaveFrom = &good
	b.put(204, p)
	p.Deadline, p.Items[0].Due = nil, nil // fine without a deadline
	b.put(204, p)
	same(t, b.list(), []Plan{p})
}

func TestPlansArePrivate(t *testing.T) {
	a, _ := loggedIn(t, "private-a@example.com")
	b, _ := loggedIn(t, "private-b@example.com")
	mine := trip()
	a.put(204, mine)
	same(t, b.list(), []Plan{})
	b.want(204, "DELETE", "/api/plans/"+url.PathEscape(mine.ID), "")
	theirs := trip()
	theirs.Title, theirs.Steps = "Same id, other user", []Step{}
	b.put(204, theirs)
	same(t, a.list(), []Plan{mine})
	same(t, b.list(), []Plan{theirs})

	out := newBrowser(t)
	out.want(401, "GET", "/api/plans", "")
	out.want(401, "PUT", "/api/plans/x", "{}")
	out.want(401, "DELETE", "/api/plans/x", "")
	a.want(403, "DELETE", "/api/plans/x", "", "Sec-Fetch-Site", "cross-site")
}

func TestSavingAPlanKeepsMoney(t *testing.T) {
	b, id := loggedIn(t, "money@example.com")
	p := trip()
	b.put(204, p)
	exec(t, `insert into transactions (user_id, plan_id, id, position, kind, date, amount, item_id) values
		($1, $2, 'a', 0, 'spend', '2026-12-31', 100, 'hotel'), ($1, $2, 'b', 1, 'spend', '2026-12-31', 200, 'food')`, id, p.ID)
	p.Title, p.Items = "Renamed", []Item{{"hotel", "Better hotel", 60000, nil}}
	b.put(204, p)
	if count(t, `select count(*) from transactions where user_id = $1 and (id, coalesce(item_id, '')) in (('a', 'hotel'), ('b', ''))`, id) != 2 {
		t.Fatal("saving a plan changed its money")
	}
}

func TestSavesAtOnceDontMix(t *testing.T) {
	b, _ := loggedIn(t, "race@example.com")
	var wg sync.WaitGroup
	for n := range 12 {
		wg.Go(func() {
			p := trip()
			p.Title = fmt.Sprint("v", n)
			p.Steps = []Step{{fmt.Sprint("s", n), p.Title, false}, {"shared", p.Title, false}}
			body, _ := json.Marshal(p)
			if res, raw := b.raw("PUT", "/api/plans/"+url.PathEscape(p.ID), string(body)); res.StatusCode >= 300 {
				t.Error(res.StatusCode, string(raw))
			}
		})
	}
	wg.Wait()
	got := b.list()
	if len(got) != 1 || len(got[0].Steps) != 2 || got[0].Steps[0].Title != got[0].Title || got[0].Steps[1].Title != got[0].Title {
		t.Fatal("mixed", got)
	}
}

func TestBadPlansRefused(t *testing.T) {
	b, _ := loggedIn(t, "invalid@example.com")
	bad := "2027-02-30"
	for name, change := range map[string]func(*Plan){
		"no title":       func(p *Plan) { p.Title = "" },
		"long title":     func(p *Plan) { p.Title = strings.Repeat("ў", maxTitle+1) },
		"nul":            func(p *Plan) { p.Note = "a\x00b" },
		"currency":       func(p *Plan) { p.Currency = "EUR" },
		"no budget":      func(p *Plan) { p.Budget = 0 },
		"huge budget":    func(p *Plan) { p.Budget = maxAmount + 1 },
		"priority":       func(p *Plan) { p.Priority = 4 },
		"status":         func(p *Plan) { p.Status = "late" },
		"created":        func(p *Plan) { p.CreatedOn = "" },
		"year zero":      func(p *Plan) { p.CreatedOn = "0000-01-01" },
		"deadline":       func(p *Plan) { p.Deadline = &bad },
		"missing steps":  func(p *Plan) { p.Steps = nil },
		"same step":      func(p *Plan) { p.Steps = append(p.Steps, p.Steps[0]) },
		"step id":        func(p *Plan) { p.Steps[0].ID = "" },
		"negative item":  func(p *Plan) { p.Items[0].Planned = -1 },
		"item date":      func(p *Plan) { p.Items[0].Due = &bad },
		"item too late":  func(p *Plan) { late := "2027-04-21"; p.Items[0].Due = &late },
		"item, no end":   func(p *Plan) { p.Deadline = nil },
		"script link":    func(p *Plan) { p.Links[0].URL = "javascript:alert(1)" },
		"too many steps": func(p *Plan) { p.Steps = make([]Step, maxRows+1) },
	} {
		t.Run(name, func(t *testing.T) {
			p := trip()
			change(&p)
			browser{t, b.url, b.c, b.token}.put(400, p)
		})
	}
	for name, body := range map[string]string{
		"other id": `{"id":"y"}`, "money field": `{"transactions":[]}`, "part": `{"budget":1.5}`, "array": `[]`, "empty": ``,
	} {
		if _, out := b.want(400, "PUT", "/api/plans/x", body); out["error"] == "" {
			t.Error(name, "has no message")
		}
	}
	b.want(400, "DELETE", "/api/plans/a%00", "")
	b.want(413, "PUT", "/api/plans/x", `{"note":"`+strings.Repeat("x", maxPlanBody)+`"}`)
	same(t, b.list(), []Plan{})
}

func TestMoney(t *testing.T) {
	b, _ := loggedIn(t, "tx@example.com")
	other, _ := loggedIn(t, "tx-other@example.com")
	p := trip()
	p.ID = "trip"
	b.put(204, p)
	hotel, gone := "hotel", "gone"
	a := Tx{"a", "deposit", "2026-12-20", 5000, "Salary", nil}
	c := Tx{"c", "spend", "2026-12-10", 700, "", &hotel}
	post := func(b browser, status int, m MoneyChange) {
		t.Helper()
		body, _ := json.Marshal(m)
		b.want(status, "POST", "/api/plans/trip/money", string(body))
	}
	money := func(want ...Tx) {
		t.Helper()
		if got := b.stored()[0].Transactions; !reflect.DeepEqual(got, append([]Tx{}, want...)) {
			t.Fatalf("got %+v want %+v", got, want)
		}
	}
	money()
	post(b, 204, MoneyChange{Put: []Tx{a, c}})
	money(c, a)                             // by date
	post(b, 204, MoneyChange{Put: []Tx{a}}) // a retry adds nothing
	money(c, a)
	// Another tab that never saw "a" and "c" adds its own entry; an item that is gone is left out.
	post(b, 204, MoneyChange{Put: []Tx{{"d", "spend", "2026-12-20", 1, "", &gone}}})
	d := Tx{"d", "spend", "2026-12-20", 1, "", nil}
	money(c, a, d)
	post(b, 204, MoneyChange{Remove: []string{"a", "never"}})
	money(c, d)

	// Saving the plan and its money in one request
	res, _ := b.raw("PUT", "/api/plans/trip", planWith(p, `{"put":[{"id":"e","kind":"withdraw","date":"2026-12-31","amount":2,"note":""}],"remove":["d"]}`))
	if res.StatusCode != 204 {
		t.Fatal(res.StatusCode)
	}
	e := Tx{"e", "withdraw", "2026-12-31", 2, "", nil}
	money(c, e)
	post(other, 404, MoneyChange{Remove: []string{"c"}})
	for _, bad := range []Tx{
		{"x", "gift", "2026-12-31", 1, "", nil}, {"x", "spend", "31.12.2026", 1, "", nil}, {"x", "spend", "2026-12-31", 0, "", nil}, {"", "spend", "2026-12-31", 1, "", nil},
	} {
		post(b, 400, MoneyChange{Put: []Tx{a, bad}})
	}
	money(c, e)
}

func planWith(p Plan, money string) string {
	body, _ := json.Marshal(p)
	return strings.TrimSuffix(string(body), "}") + `,"money":` + money + `}`
}

func TestPhotos(t *testing.T) {
	b, id := loggedIn(t, "photo@example.com")
	other, _ := loggedIn(t, "photo-other@example.com")
	jpeg := "\xff\xd8\xff\xe0 picture"
	_, out := b.want(201, "POST", "/api/photos", jpeg)
	res, raw := b.raw("GET", out["photo"], "")
	if string(raw) != jpeg || res.Header.Get("Content-Type") != "image/jpeg" || !strings.Contains(res.Header.Get("Cache-Control"), "private") {
		t.Fatal(res.Header, len(raw))
	}
	other.want(404, "GET", out["photo"], "")
	b.want(400, "POST", "/api/photos", "<svg onload='alert(1)'/>")
	b.want(413, "POST", "/api/photos", jpeg+strings.Repeat("x", maxPhoto))

	p, missing, foreign := trip(), photoPath+"nope", "https://example.com/a.jpg"
	photo := out["photo"]
	for _, bad := range []*string{&missing, &foreign} {
		p.Photo = bad
		b.put(400, p)
	}
	p.Photo = &photo
	other.put(400, p)
	b.put(204, p)
	same(t, b.list(), []Plan{p})

	// A photo is kept while a plan or the history uses it. After that it goes in a day.
	exec(t, `update photos set created_at = now() - interval '2 days' where user_id = $1`, id)
	b.want(201, "POST", "/api/photos", jpeg+"2")
	b.want(204, "DELETE", "/api/plans/"+url.PathEscape(p.ID), "")
	b.put(204, p) // undo
	b.want(204, "DELETE", "/api/plans/"+url.PathEscape(p.ID), "")
	b.want(201, "POST", "/api/photos", jpeg+"3")
	// Still in the history, so undo can bring it back
	if count(t, `select count(*) from photos where user_id = $1`, id) != 3 {
		t.Fatal("the history lost a photo")
	}
	exec(t, `delete from changes where user_id = $1`, id)
	b.want(201, "POST", "/api/photos", jpeg+"3")
	b.want(404, "GET", photo, "")
	if count(t, `select count(*) from photos where user_id = $1`, id) != 2 {
		t.Fatal("wrong photos left")
	}
}

func TestSettings(t *testing.T) {
	b, _ := loggedIn(t, "settings@example.com")
	other, _ := loggedIn(t, "settings-other@example.com")
	want := func(b browser, json string) {
		t.Helper()
		if _, raw := b.raw("GET", "/api/settings", ""); strings.TrimSpace(string(raw)) != json {
			t.Fatalf("got %s want %s", raw, json)
		}
	}
	const none = `{"capacity":null,"rate":null,"payday":null}`
	want(b, none)
	b.want(204, "PATCH", "/api/settings", `{"rate":{"som":12301.66,"date":"2026-12-30","manual":false}}`)
	b.want(204, "PATCH", "/api/settings", `{"capacity":{"amount":50000,"currency":"USD"}}`)
	want(b, `{"capacity":{"amount":50000,"currency":"USD"},"rate":{"som":12301.66,"date":"2026-12-30","manual":false},"payday":null}`)
	b.want(204, "PATCH", "/api/settings", `{"capacity":null}`)
	want(b, `{"capacity":null,"rate":{"som":12301.66,"date":"2026-12-30","manual":false},"payday":null}`)
	b.want(204, "PATCH", "/api/settings", `{"payday":31}`)
	want(b, `{"capacity":null,"rate":{"som":12301.66,"date":"2026-12-30","manual":false},"payday":31}`)
	want(other, none)
	for _, bad := range []string{`{"capacity":{"amount":0,"currency":"USD"}}`, `{"capacity":{"amount":1,"currency":"EUR"}}`, `{"rate":{"som":0,"date":"2026-12-30"}}`, `{"rate":"x"}`, `{"payday":0}`, `{"payday":32}`, `{"payday":1.5}`, `{"x":1}`} {
		b.want(400, "PATCH", "/api/settings", bad)
	}
}

func TestBackup(t *testing.T) {
	b, _ := loggedIn(t, "backup@example.com")
	other, _ := loggedIn(t, "backup-other@example.com")
	other.put(204, trip())
	old := trip()
	old.ID = "old"
	b.put(204, old)

	hotel := "hotel"
	full := StoredPlan{trip(), []Tx{{"a", "deposit", "2026-12-20", 5000, "", nil}, {"b", "spend", "2026-12-21", 700, "", &hotel}}}
	send := func(status int, plans ...StoredPlan) {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"plans": plans, "settings": Settings{Capacity: &Capacity{100, "UZS"}}})
		b.want(status, "PUT", "/api/backup", string(body))
	}
	send(204, full)
	if got := b.stored(); !reflect.DeepEqual(got, []StoredPlan{full}) {
		t.Fatalf("got %+v", got)
	}
	send(400, full, full)
	broken, nope := full, photoPath+"nope"
	broken.ID, broken.Photo = "second", &nope
	send(400, broken) // fails halfway, after the delete
	b.want(400, "PUT", "/api/backup", `{}`)
	if got := b.stored(); !reflect.DeepEqual(got, []StoredPlan{full}) {
		t.Fatal("a failed restore changed something")
	}
	same(t, other.list(), []Plan{trip()})
	b.want(204, "PUT", "/api/backup", `{"plans":[],"settings":{}}`)
	same(t, b.list(), []Plan{})
}
