package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"

	"plantracker/internal/db"
	"plantracker/internal/localdb"
)

var pool *pgxpool.Pool

func TestMain(m *testing.M) {
	bcryptCost = bcrypt.MinCost
	os.Exit(withDatabase(m))
}

func withDatabase(m *testing.M) int {
	l, err := net.Listen("tcp", "localhost:0")
	if err != nil {
		log.Fatal(err)
	}
	port := uint32(l.Addr().(*net.TCPAddr).Port)
	l.Close()
	dir, err := os.MkdirTemp("", "plans-test")
	if err != nil {
		log.Fatal(err)
	}
	defer os.RemoveAll(dir)
	stop, err := localdb.Start(dir, port)
	if err != nil {
		log.Print(err)
		return 1
	}
	defer stop()
	ctx := context.Background()
	if pool, err = db.Open(ctx, localdb.URL(port)); err != nil {
		log.Print(err)
		return 1
	}
	defer pool.Close()
	if ran, err := db.Migrate(ctx, pool); err != nil || len(ran) == 0 {
		log.Print("first migration: ", ran, err)
		return 1
	}
	return m.Run()
}

const password = "correct horse"

func exec(t *testing.T, sql string, args ...any) {
	t.Helper()
	if _, err := pool.Exec(t.Context(), sql, args...); err != nil {
		t.Fatal(err)
	}
}

func count(t *testing.T, sql string, args ...any) (n int) {
	t.Helper()
	if err := pool.QueryRow(t.Context(), sql, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return
}

func addUser(t *testing.T, email string) {
	t.Helper()
	if err := CreateUser(t.Context(), pool, email, password); err != nil {
		t.Fatal(err)
	}
}

// browser is a client with its own cookies.
type browser struct {
	t     *testing.T
	url   string
	c     *http.Client
	token string
}

var secret = []byte("a secret for tests, long enough..")

func newBrowser(t *testing.T) browser {
	srv := httptest.NewServer(New(pool, secret, false))
	t.Cleanup(srv.Close)
	jar, _ := cookiejar.New(nil)
	return browser{t, srv.URL, &http.Client{Jar: jar}, ""}
}

func (b browser) raw(method, path, body string, headers ...string) (*http.Response, []byte) {
	b.t.Helper()
	req, _ := http.NewRequest(method, b.url+path, strings.NewReader(body))
	if b.token != "" {
		req.Header.Set("Authorization", "Bearer "+b.token)
	}
	for i := 0; i < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	res, err := b.c.Do(req)
	if err != nil {
		b.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	return res, raw
}

func (b browser) do(method, path, body string, headers ...string) (*http.Response, map[string]string) {
	b.t.Helper()
	res, raw := b.raw(method, path, body, headers...)
	var data map[string]any
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &data); err != nil {
			b.t.Fatalf("not JSON: %s", raw)
		}
	}
	out := map[string]string{}
	for k, v := range data {
		out[k] = fmt.Sprint(v)
	}
	return res, out
}

func (b browser) want(status int, method, path, body string, headers ...string) (*http.Response, map[string]string) {
	b.t.Helper()
	res, out := b.do(method, path, body, headers...)
	if res.StatusCode != status {
		b.t.Fatalf("%s %s: got %d %v, want %d", method, path, res.StatusCode, out, status)
	}
	return res, out
}

func creds(email, pass string) string { return fmt.Sprintf(`{"email":%q,"password":%q}`, email, pass) }

func TestMigrateTwice(t *testing.T) {
	if ran, err := db.Migrate(t.Context(), pool); err != nil || len(ran) != 0 {
		t.Fatal(ran, err)
	}
}

// Neon's shared connections break when a query leaves a named prepared statement behind.
func TestNoNamedStatements(t *testing.T) {
	conn, err := pool.Acquire(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Release()
	var left int
	for range 2 {
		if err := conn.QueryRow(t.Context(), `select count(*) from pg_prepared_statements where name <> $1`, "").Scan(&left); err != nil || left != 0 {
			t.Fatal(left, err)
		}
	}
}

func cookieOf(t *testing.T, res *http.Response) *http.Cookie {
	t.Helper()
	for _, c := range res.Cookies() {
		if c.Name == cookieName {
			return c
		}
	}
	t.Fatal("no refresh cookie")
	return nil
}

func TestLoginAndLogout(t *testing.T) {
	addUser(t, "Login@Example.com")
	b := newBrowser(t)
	b.want(200, "GET", "/api/health", "")
	b.want(401, "GET", "/api/settings", "")
	b.want(401, "POST", "/api/auth/refresh", "")
	res, out := b.want(200, "POST", "/api/auth/login", creds(" LOGIN@example.com ", password))
	if !strings.Contains(out["user"], "login@example.com") || out["expiresIn"] != "900" || len(out) != 3 {
		t.Fatal("unexpected body", out)
	}
	c := cookieOf(t, res)
	if !c.HttpOnly || c.SameSite != http.SameSiteStrictMode || c.MaxAge < 86400 || c.Path != "/api/auth/" {
		t.Fatal("weak cookie", c)
	}
	if n := count(t, `select count(*) from sessions where token_hash = $1`, []byte(c.Value)); n != 0 {
		t.Fatal("the raw token is stored")
	}
	b.want(401, "GET", "/api/settings", "") // the cookie alone opens nothing
	b.token = out["accessToken"]
	b.want(200, "GET", "/api/settings", "")
	other := newBrowser(t) // a second device stays logged in
	_, out = other.want(200, "POST", "/api/auth/login", creds("login@example.com", password))
	other.token = out["accessToken"]
	b.want(204, "POST", "/api/auth/logout", "")
	b.want(401, "GET", "/api/settings", "") // the access token ends with the login
	b.want(401, "PUT", "/api/plans/x", "{}")
	other.want(200, "GET", "/api/settings", "")
	b.want(401, "POST", "/api/auth/refresh", "")
	b.want(401, "POST", "/api/auth/refresh", "", "Cookie", cookieName+"="+c.Value)
}

func TestAccessToken(t *testing.T) {
	b, id := loggedIn(t, "access@example.com")
	_, stranger := loggedIn(t, "stranger@example.com")
	var session string
	if err := pool.QueryRow(t.Context(), `select id from sessions where user_id = $1`, id).Scan(&session); err != nil {
		t.Fatal(err)
	}
	sign := func(m jwt.SigningMethod, key any, sub string, life time.Duration) string {
		claims := jwt.RegisteredClaims{ID: session, Subject: sub}
		if life != 0 {
			claims.ExpiresAt = jwt.NewNumericDate(time.Now().Add(life))
		}
		token, err := jwt.NewWithClaims(m, claims).SignedString(key)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	b.want(200, "GET", "/api/settings", "")
	for name, header := range map[string]string{
		"expired":      "Bearer " + sign(jwt.SigningMethodHS256, secret, id, -time.Second),
		"never ends":   "Bearer " + sign(jwt.SigningMethodHS256, secret, id, 0),
		"other secret": "Bearer " + sign(jwt.SigningMethodHS256, []byte("x"), id, time.Hour),
		"unsigned":     "Bearer " + sign(jwt.SigningMethodNone, jwt.UnsafeAllowNoneSignatureType, id, time.Hour),
		"other user":   "Bearer " + sign(jwt.SigningMethodHS256, secret, stranger, time.Hour),
		"no user":      "Bearer " + sign(jwt.SigningMethodHS256, secret, "", time.Hour),
		"not bearer":   "Basic " + b.token,
		"empty":        "Bearer ",
	} {
		if res, _ := b.do("GET", "/api/settings", "", "Authorization", header); res.StatusCode != 401 {
			t.Error(name, "was accepted")
		}
	}
}

func TestRefresh(t *testing.T) {
	addUser(t, "refresh@example.com")
	res, _ := newBrowser(t).want(200, "POST", "/api/auth/login", creds("refresh@example.com", password))
	// Each request sends exactly the given token, whatever was answered before.
	use := func(status int, token string) string {
		t.Helper()
		b := newBrowser(t)
		res, out := b.want(status, "POST", "/api/auth/refresh", "", "Cookie", cookieName+"="+token)
		if status != 200 {
			return ""
		}
		b.token = out["accessToken"]
		b.want(200, "GET", "/api/settings", "")
		return cookieOf(t, res).Value
	}
	later := func() {
		exec(t, `update sessions set rotated_at = rotated_at - interval '1 day' where user_id = (select id from users where email = 'refresh@example.com')`)
	}
	first := cookieOf(t, res).Value
	second := use(200, first)
	if first == second {
		t.Fatal("the refresh token was not replaced")
	}
	// The answer got lost, because the page was reloaded. The old token still works, now and any time later.
	for range 3 {
		if again := use(200, first); again != second {
			t.Fatal("a repeated request got another token")
		}
		later()
	}
	third := use(200, second)
	if third == second || use(200, second) != third {
		t.Fatal("the next token is wrong")
	}
	use(401, "made-up")
	use(200, third)
	// Older than the one before: somebody copied it, so that login ends for everyone.
	use(401, first)
	use(401, third)
}

// Logins from before tokens began with their id keep working.
func TestRefreshOldLogin(t *testing.T) {
	b, _ := loggedIn(t, "old-login@example.com") // its token is the email
	for range 2 {
		b.want(200, "POST", "/api/auth/refresh", "", "Cookie", cookieName+"=old-login@example.com")
	}
	b.want(200, "POST", "/api/auth/refresh", "")
}

func TestRefreshAtOnce(t *testing.T) {
	addUser(t, "tabs@example.com")
	b := newBrowser(t)
	res, _ := b.want(200, "POST", "/api/auth/login", creds("tabs@example.com", password))
	cookie := cookieName + "=" + cookieOf(t, res).Value
	var mu sync.Mutex
	var wg sync.WaitGroup
	tokens := map[string]bool{}
	for range 8 {
		wg.Go(func() {
			res, _ := newBrowser(t).do("POST", "/api/auth/refresh", "", "Cookie", cookie)
			mu.Lock()
			defer mu.Unlock()
			if res.StatusCode != 200 || len(res.Cookies()) != 1 {
				t.Error("refused", res.StatusCode)
				return
			}
			tokens[res.Cookies()[0].Value] = true
		})
	}
	wg.Wait()
	if len(tokens) != 1 {
		t.Fatal("tabs got different tokens", len(tokens))
	}
}

func TestSecureCookie(t *testing.T) {
	addUser(t, "secure@example.com")
	w := httptest.NewRecorder()
	New(pool, secret, true).ServeHTTP(w, httptest.NewRequest("POST", "/api/auth/login", strings.NewReader(creds("secure@example.com", password))))
	if w.Code != 200 || !w.Result().Cookies()[0].Secure {
		t.Fatal(w.Code, w.Result().Cookies())
	}
}

func TestBadLogins(t *testing.T) {
	addUser(t, "bad@example.com")
	b := newBrowser(t)
	_, wrong := b.want(401, "POST", "/api/auth/login", creds("bad@example.com", "wrong password"))
	_, unknown := b.want(401, "POST", "/api/auth/login", creds("nobody@example.com", password))
	if wrong["error"] != unknown["error"] {
		t.Fatal("the message reveals which emails exist")
	}
	b.want(400, "POST", "/api/auth/login", `{"email":"bad@example.com"}`)
	b.want(400, "POST", "/api/auth/login", `nope`)
	b.want(413, "POST", "/api/auth/login", creds("bad@example.com", strings.Repeat("x", 5000)))
	b.want(404, "POST", "/api/register", "{}")
}

func TestTooManyTries(t *testing.T) {
	addUser(t, "guess@example.com")
	addUser(t, "other@example.com")
	b := newBrowser(t)
	var mu sync.Mutex
	got := map[int]int{}
	var wg sync.WaitGroup
	for range 15 {
		wg.Go(func() {
			res, _ := b.do("POST", "/api/auth/login", creds("guess@example.com", "wrong password"))
			mu.Lock()
			got[res.StatusCode]++
			mu.Unlock()
		})
	}
	wg.Wait()
	if got[401] > maxAttempts || got[429] < 5 || got[401]+got[429] != 15 {
		t.Fatal("wrong limits", got)
	}
	b.want(429, "POST", "/api/auth/login", creds("guess@example.com", password))
	b.want(200, "POST", "/api/auth/login", creds("other@example.com", password))
	exec(t, `update login_attempts set at = at - interval '16 minutes'`)
	b.want(200, "POST", "/api/auth/login", creds("guess@example.com", password))
}

func TestRefreshTokenExpires(t *testing.T) {
	addUser(t, "expiry@example.com")
	b := newBrowser(t)
	b.want(200, "POST", "/api/auth/login", creds("expiry@example.com", password))
	set := `update sessions set expires_at = now() + $1::interval where user_id = (select id from users where email = 'expiry@example.com')`
	exec(t, set, "2 days")
	b.want(200, "POST", "/api/auth/refresh", "")
	if count(t, `select count(*) from sessions s join users u on u.id = s.user_id where email = 'expiry@example.com' and expires_at > now() + interval '29 days'`) != 1 {
		t.Fatal("using it didn't extend it")
	}
	exec(t, set, "-1 second")
	b.want(401, "POST", "/api/auth/refresh", "")
}

func TestSetPassword(t *testing.T) {
	addUser(t, "change@example.com")
	b := newBrowser(t)
	_, out := b.want(200, "POST", "/api/auth/login", creds("change@example.com", password))
	b.token = out["accessToken"]
	b.want(200, "GET", "/api/settings", "")
	if err := SetPassword(t.Context(), pool, "change@example.com", "a new password"); err != nil {
		t.Fatal(err)
	}
	b.want(401, "GET", "/api/settings", "")
	b.want(401, "POST", "/api/auth/refresh", "")
	b.want(401, "POST", "/api/auth/login", creds("change@example.com", password))
	b.want(200, "POST", "/api/auth/login", creds("change@example.com", "a new password"))
	if SetPassword(t.Context(), pool, "missing@example.com", password) == nil {
		t.Fatal("changed a missing account")
	}
}

func TestCreateUserChecks(t *testing.T) {
	addUser(t, "twice@example.com")
	for _, c := range [][2]string{{"TWICE@example.com", password}, {"nope", password}, {"short@example.com", "short"}, {"long@example.com", strings.Repeat("x", 73)}} {
		if CreateUser(t.Context(), pool, c[0], c[1]) == nil {
			t.Error("accepted", c[0])
		}
	}
}

func TestOtherSitesRefused(t *testing.T) {
	b := newBrowser(t)
	b.want(403, "POST", "/api/auth/logout", "", "Sec-Fetch-Site", "cross-site")
	b.want(204, "POST", "/api/auth/logout", "", "Sec-Fetch-Site", "same-origin")
}

func TestPlanTables(t *testing.T) {
	addUser(t, "one@example.com")
	addUser(t, "two@example.com")
	id := func(email string) (id string) {
		if err := pool.QueryRow(t.Context(), `select id from users where email = $1`, email).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return
	}
	one, two := id("one@example.com"), id("two@example.com")
	for _, u := range []string{one, two} { // the same plan id for both users
		exec(t, `insert into plans (user_id, id, title, currency, budget, priority, status, created_on) values ($1, 'trip', 'Trip', 'USD', 90000, 2, 'active', '2026-12-31')`, u)
	}
	exec(t, `insert into plan_items values ($1, 'trip', 'hotel', 0, 'Hotel', 50000)`, one)
	spend := `insert into transactions (user_id, plan_id, id, position, kind, date, amount, item_id) values ($1, 'trip', 't1', 0, 'spend', '2026-12-31', 100, 'hotel')`
	exec(t, spend, one)
	if _, err := pool.Exec(t.Context(), spend, two); err == nil {
		t.Fatal("spending used another user's budget item")
	}
	exec(t, `delete from plan_items where user_id = $1`, one)
	if count(t, `select count(*) from transactions where user_id = $1 and plan_id = 'trip' and item_id is null`, one) != 1 {
		t.Fatal("deleting an item lost its spending")
	}
	exec(t, `delete from users where id = $1`, one)
	if count(t, `select count(*) from plans where user_id = $1`, one)+count(t, `select count(*) from transactions where user_id = $1`, one) != 0 {
		t.Fatal("data left behind")
	}
	if count(t, `select count(*) from plans where user_id = $1`, two) != 1 {
		t.Fatal("another user's plan was deleted")
	}
}
