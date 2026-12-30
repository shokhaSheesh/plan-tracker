package server

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"
)

// How login works:
//   - The access token (a JWT) goes in the Authorization header of every request. It lives 15 minutes,
//     and the app keeps it only in memory. It carries the id of its login, so logging out ends it at once.
//   - The refresh token gets a new access token. It lives 30 days in a cookie that scripts can't read,
//     and is replaced each time it is used. The answer can get lost, for example when the page is reloaded,
//     so the token before the current one gives the same new token again. Using an even older one means
//     it was copied, so that login ends.
const (
	accessLife  = 15 * time.Minute
	refreshLife = 30 * 24 * time.Hour

	authPath   = "/api/auth/"
	cookieName = "refresh"

	maxAttempts   = 10
	attemptWindow = 15 * time.Minute
)

type User struct {
	ID    string `json:"id"`
	Email string `json:"email"`
}

type loginReply struct {
	AccessToken string `json:"accessToken"`
	// Seconds
	ExpiresIn int  `json:"expiresIn"`
	User      User `json:"user"`
}

var errLoggedOut = errors.New("logged out")

// Compared when the email is unknown, so both cases take equally long.
var noUserHash = sync.OnceValue(func() []byte {
	hash, err := bcrypt.GenerateFromPassword([]byte(rand.Text()), bcryptCost)
	if err != nil {
		panic(err)
	}
	return hash
})

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var in struct{ Email, Password string }
	if !read(w, r, 4<<10, &in) {
		return
	}
	ctx, email := r.Context(), cleanEmail(in.Email)
	if email == "" || in.Password == "" {
		fail(w, http.StatusBadRequest, "Enter your email and password")
		return
	}

	// Counted before checking the password, so many guesses at once can't slip through.
	if _, err := s.pool.Exec(ctx, `delete from login_attempts where at < now() - $1::interval`, attemptWindow); err != nil {
		broke(w, r, err)
		return
	}
	if _, err := s.pool.Exec(ctx, `insert into login_attempts (email) values ($1)`, email); err != nil {
		broke(w, r, err)
		return
	}
	var attempts int
	if err := s.pool.QueryRow(ctx, `select count(*) from login_attempts where email = $1`, email).Scan(&attempts); err != nil {
		broke(w, r, err)
		return
	}
	if attempts > maxAttempts {
		fail(w, http.StatusTooManyRequests, "Too many tries. Wait 15 minutes and try again.")
		return
	}

	var user User
	var hash []byte
	err := s.pool.QueryRow(ctx, `select id, email, password_hash from users where email = $1`, email).Scan(&user.ID, &user.Email, &hash)
	known := err == nil
	if errors.Is(err, pgx.ErrNoRows) {
		hash = noUserHash()
	} else if err != nil {
		broke(w, r, err)
		return
	}
	if err := bcrypt.CompareHashAndPassword(hash, []byte(in.Password)); err != nil || !known {
		fail(w, http.StatusUnauthorized, "Wrong email or password")
		return
	}

	var token, session string
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `delete from login_attempts where email = $1`, email); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `delete from sessions where expires_at < now()`); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `select gen_random_uuid()`).Scan(&session); err != nil {
			return err
		}
		token = session + "." + rand.Text()
		_, err := tx.Exec(ctx, `insert into sessions (id, token_hash, user_id, expires_at) values ($1, $2, $3, now() + $4::interval)`,
			session, hashToken(token), user.ID, refreshLife)
		return err
	})
	if err != nil {
		broke(w, r, err)
		return
	}
	s.setCookie(w, token, refreshLife)
	s.replyToken(w, r, user, session)
}

// refresh trades the refresh token for a new access token and a new refresh token.
func (s *Server) refresh(w http.ResponseWriter, r *http.Request) {
	c, err := r.Cookie(cookieName)
	if err != nil {
		fail(w, http.StatusUnauthorized, "Log in first")
		return
	}
	user, session, next, err := s.rotate(r.Context(), c.Value)
	if errors.Is(err, errLoggedOut) {
		s.setCookie(w, "", -1)
		fail(w, http.StatusUnauthorized, "Log in first")
		return
	}
	if err != nil {
		broke(w, r, err)
		return
	}
	s.setCookie(w, next, refreshLife)
	s.replyToken(w, r, user, session)
}

// rotate replaces a refresh token with the next one. Tabs that send the same token get the same answer.
func (s *Server) rotate(ctx context.Context, token string) (user User, session, next string, err error) {
	stolen := false
	hash := hashToken(token)
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		var seed string
		err := tx.QueryRow(ctx, `
			select s.id, u.id, u.email, s.seed from sessions s join users u on u.id = s.user_id
			where (s.token_hash = $1 or s.previous_hash = $1) and s.expires_at > now()
			for update of s`, hash).Scan(&session, &user.ID, &user.Email, &seed)
		if errors.Is(err, pgx.ErrNoRows) {
			// Every token starts with the id of its login, so an older one can still be recognised.
			id, _, _ := strings.Cut(token, ".")
			tag, err := tx.Exec(ctx, `delete from sessions where id::text = $1 and expires_at > now()`, id)
			stolen = tag.RowsAffected() > 0
			return err
		}
		if err != nil {
			return err
		}
		next = nextToken(session, seed, token)
		_, err = tx.Exec(ctx, `
			update sessions set token_hash = $2, previous_hash = $3, rotated_at = now(), expires_at = now() + $4::interval
			where id = $1`, session, hashToken(next), hash, refreshLife)
		return err
	})
	if err == nil && next == "" {
		if stolen {
			slog.Warn("old refresh token used again, login ended")
		}
		err = errLoggedOut
	}
	return user, session, next, err
}

// nextToken always gives the same answer for the same token. Nobody can work it out without the login's seed.
func nextToken(session, seed, token string) string {
	mac := hmac.New(sha256.New, []byte(seed))
	mac.Write([]byte(token))
	return session + "." + hex.EncodeToString(mac.Sum(nil))
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(cookieName); err == nil {
		if _, err := s.pool.Exec(r.Context(), `delete from sessions where token_hash = $1 or previous_hash = $1`, hashToken(c.Value)); err != nil {
			broke(w, r, err)
			return
		}
	}
	s.setCookie(w, "", -1)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) replyToken(w http.ResponseWriter, r *http.Request, user User, session string) {
	now := time.Now()
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{
		ID: session, Subject: user.ID, IssuedAt: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(now.Add(accessLife)),
	}).SignedString(s.secret)
	if err != nil {
		broke(w, r, err)
		return
	}
	reply(w, http.StatusOK, loginReply{token, int(accessLife.Seconds()), user})
}

// withUser lets only requests with a valid access token through, while its login still exists. Handlers get the user's id as an
// argument, so none of them can be written without deciding whose data it touches.
func (s *Server) withUser(next func(w http.ResponseWriter, r *http.Request, userID string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
		var claims jwt.RegisteredClaims
		_, err := jwt.ParseWithClaims(token, &claims, func(*jwt.Token) (any, error) { return s.secret, nil },
			jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired())
		if !strings.EqualFold(scheme, "Bearer") || err != nil || claims.Subject == "" || claims.ID == "" {
			w.Header().Set("WWW-Authenticate", "Bearer")
			fail(w, http.StatusUnauthorized, "Log in first")
			return
		}
		var open bool
		if err := s.pool.QueryRow(r.Context(), `select exists (select 1 from sessions where id = $1 and user_id = $2 and expires_at > now())`,
			claims.ID, claims.Subject).Scan(&open); err != nil {
			broke(w, r, err)
			return
		}
		if !open {
			w.Header().Set("WWW-Authenticate", "Bearer")
			fail(w, http.StatusUnauthorized, "Log in first")
			return
		}
		next(w, r, claims.Subject)
	}
}

func hashToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

// setCookie stores the token, or removes the cookie when life is negative.
func (s *Server) setCookie(w http.ResponseWriter, token string, life time.Duration) {
	age := int(life.Seconds())
	if life < 0 {
		age = -1
	}
	http.SetCookie(w, &http.Cookie{
		Name: cookieName, Value: token, Path: authPath, MaxAge: age,
		HttpOnly: true, Secure: s.secure, SameSite: http.SameSiteStrictMode,
	})
}
