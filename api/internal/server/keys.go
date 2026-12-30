package server

import (
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// AgentKey lets an agent use one account through /api/mcp, and nothing else.
type AgentKey struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// False for a key that can only read
	CanWrite   bool       `json:"canWrite"`
	CreatedAt  time.Time  `json:"createdAt"`
	LastUsedAt *time.Time `json:"lastUsedAt"`
}

const (
	keyPrefix  = "pt_"
	maxKeys    = 20
	maxKeyName = 60
)

var errTooManyKeys = errors.New("you can have at most 20 keys. Turn one off first")

func (s *Server) listKeys(w http.ResponseWriter, r *http.Request, userID string) {
	rows, err := s.pool.Query(r.Context(), `
		select id, name, can_write, created_at, last_used_at from agent_keys where user_id = $1 order by created_at, id`, userID)
	if err != nil {
		broke(w, r, err)
		return
	}
	keys, err := pgx.CollectRows(rows, pgx.RowToStructByPos[AgentKey])
	if err != nil {
		broke(w, r, err)
		return
	}
	reply(w, http.StatusOK, keys)
}

// addKey is the only time the key itself is sent.
func (s *Server) addKey(w http.ResponseWriter, r *http.Request, userID string) {
	var in struct {
		Name     string `json:"name"`
		CanWrite bool   `json:"canWrite"`
	}
	if !read(w, r, 4<<10, &in) {
		return
	}
	in.Name = strings.TrimSpace(in.Name)
	if err := checkText("name", in.Name, 1, maxKeyName); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	var out struct {
		AgentKey
		Key string `json:"key"`
	}
	out.Key = keyPrefix + rand.Text()
	err := pgx.BeginFunc(r.Context(), s.pool, func(tx pgx.Tx) error {
		// Locked, so many requests at once can't pass the limit.
		if _, err := tx.Exec(r.Context(), `select 1 from users where id = $1 for update`, userID); err != nil {
			return err
		}
		var n int
		if err := tx.QueryRow(r.Context(), `select count(*) from agent_keys where user_id = $1`, userID).Scan(&n); err != nil {
			return err
		}
		if n >= maxKeys {
			return errTooManyKeys
		}
		k := &out.AgentKey
		return tx.QueryRow(r.Context(), `
			insert into agent_keys (user_id, name, key_hash, can_write) values ($1, $2, $3, $4)
			returning id, name, can_write, created_at`, userID, in.Name, hashToken(out.Key), in.CanWrite).Scan(&k.ID, &k.Name, &k.CanWrite, &k.CreatedAt)
	})
	if errors.Is(err, errTooManyKeys) {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if err != nil {
		broke(w, r, err)
		return
	}
	reply(w, http.StatusCreated, out)
}

// deleteKey turns a key off at once. It also succeeds when the key is already gone.
func (s *Server) deleteKey(w http.ResponseWriter, r *http.Request, userID string) {
	if _, err := s.pool.Exec(r.Context(), `delete from agent_keys where user_id = $1 and id::text = $2`, userID, r.PathValue("id")); err != nil {
		broke(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type agentCtx struct{}

// agent is who an agent request acts for.
type agent struct {
	userID   string
	keyID    string
	canWrite bool
	// The name of its key, for the history
	name string
}

// withKey lets only requests with a working agent key through.
func (s *Server) withKey(next http.Handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		scheme, key, _ := strings.Cut(r.Header.Get("Authorization"), " ")
		if !strings.EqualFold(scheme, "Bearer") || !strings.HasPrefix(key, keyPrefix) {
			badKey(w)
			return
		}
		var a agent
		var stale bool
		err := s.pool.QueryRow(r.Context(), `
			select id, user_id, can_write, name, coalesce(last_used_at < now() - interval '1 minute', true) from agent_keys where key_hash = $1`,
			hashToken(key)).Scan(&a.keyID, &a.userID, &a.canWrite, &a.name, &stale)
		if errors.Is(err, pgx.ErrNoRows) {
			badKey(w)
			return
		}
		if err == nil && stale {
			_, err = s.pool.Exec(r.Context(), `update agent_keys set last_used_at = now() where id = $1`, a.keyID)
		}
		if err != nil {
			broke(w, r, err)
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), agentCtx{}, a)))
	}
}

func badKey(w http.ResponseWriter) {
	w.Header().Set("WWW-Authenticate", "Bearer")
	fail(w, http.StatusUnauthorized, "This agent key doesn't work. Make a new one in Plan Tracker, on the Agent page.")
}
