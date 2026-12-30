// Package server is the HTTP API.
package server

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

type Server struct {
	pool *pgxpool.Pool
	// secret signs the access tokens.
	secret []byte
	// secure keeps the login cookie on HTTPS. Off only for local development.
	secure bool
}

func New(pool *pgxpool.Pool, secret []byte, secure bool) http.Handler {
	s := &Server{pool: pool, secret: secret, secure: secure}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.health)
	mux.HandleFunc("POST "+authPath+"login", s.login)
	mux.HandleFunc("POST "+authPath+"refresh", s.refresh)
	mux.HandleFunc("POST "+authPath+"logout", s.logout)
	mux.HandleFunc("GET /api/plans", s.withUser(s.listPlans))
	mux.HandleFunc("PUT /api/plans/{id}", s.withUser(s.putPlan))
	mux.HandleFunc("DELETE /api/plans/{id}", s.withUser(s.deletePlan))
	mux.HandleFunc("POST /api/plans/{id}/money", s.withUser(s.postMoney))
	mux.HandleFunc("POST /api/move", s.withUser(s.postMove))
	mux.HandleFunc("POST /api/photos", s.withUser(s.addPhoto))
	mux.HandleFunc("GET "+photoPath+"{hash}", s.withUser(s.getPhoto))
	mux.HandleFunc("GET /api/settings", s.withUser(s.getSettings))
	mux.HandleFunc("PATCH /api/settings", s.withUser(s.patchSettings))
	mux.HandleFunc("PUT /api/backup", s.withUser(s.putBackup))
	mux.HandleFunc("GET /api/keys", s.withUser(s.listKeys))
	mux.HandleFunc("POST /api/keys", s.withUser(s.addKey))
	mux.HandleFunc("DELETE /api/keys/{id}", s.withUser(s.deleteKey))
	mux.HandleFunc("GET /api/changes", s.withUser(s.listChanges))
	mux.HandleFunc("POST /api/changes/{id}/undo", s.withUser(s.toggleChange(true)))
	mux.HandleFunc("POST /api/changes/{id}/redo", s.withUser(s.toggleChange(false)))
	// For agents. It takes an agent key and never a login, and everything above takes only a login.
	mux.HandleFunc("/api/mcp", s.withKey(s.mcp()))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		fail(w, http.StatusNotFound, "Not found")
	})

	// Refuses changes sent from other websites with the user's cookie.
	guard := http.NewCrossOriginProtection()
	guard.SetDenyHandler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fail(w, http.StatusForbidden, "Request from another site refused")
	}))
	return guard.Handler(mux)
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	if err := s.pool.Ping(r.Context()); err != nil {
		slog.Error("health", "err", err)
		fail(w, http.StatusServiceUnavailable, "Database unavailable")
		return
	}
	reply(w, http.StatusOK, map[string]string{"status": "ok"})
}

func reply(w http.ResponseWriter, status int, body any) {
	h := w.Header()
	h.Set("Content-Type", "application/json; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(body); err != nil {
		slog.Warn("write response", "err", err)
	}
}

func fail(w http.ResponseWriter, status int, message string) {
	reply(w, status, map[string]string{"error": message})
}

// broke logs the real error and tells the caller only that something went wrong.
func broke(w http.ResponseWriter, r *http.Request, err error) {
	slog.Error("request failed", "method", r.Method, "path", r.URL.Path, "err", err)
	fail(w, http.StatusInternalServerError, "Something went wrong. Try again.")
}

// read decodes a JSON body of at most limit bytes. When it returns false, it has already replied.
func read(w http.ResponseWriter, r *http.Request, limit int64, into any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	// Say so when a field isn't stored, rather than drop it silently.
	dec.DisallowUnknownFields()
	err := dec.Decode(into)
	if err == nil {
		return true
	}
	if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
		fail(w, http.StatusRequestEntityTooLarge, "Too much data")
	} else {
		fail(w, http.StatusBadRequest, "Invalid data: "+strings.TrimPrefix(err.Error(), "json: "))
	}
	return false
}
