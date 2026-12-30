package server

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"
)

const (
	photoPath = "/api/photos/"
	maxPhoto  = 2 << 20
)

// addPhoto stores the picture in the body and returns the address to put in a plan.
func (s *Server) addPhoto(w http.ResponseWriter, r *http.Request, userID string) {
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxPhoto))
	if err != nil {
		if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
			fail(w, http.StatusRequestEntityTooLarge, "This photo is too large")
		} else {
			fail(w, http.StatusBadRequest, "The photo did not arrive")
		}
		return
	}
	// Decided by the content, not by what the sender says. No SVG: it can contain code.
	kind := http.DetectContentType(data)
	if !slices.Contains([]string{"image/jpeg", "image/png", "image/webp"}, kind) {
		fail(w, http.StatusBadRequest, "The photo must be a JPG, PNG or WebP")
		return
	}
	sum := sha256.Sum256(data)
	hash := hex.EncodeToString(sum[:])
	err = pgx.BeginFunc(r.Context(), s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(r.Context(), `
			insert into photos (user_id, hash, type, data) values ($1, $2, $3, $4)
			on conflict (user_id, hash) do update set created_at = now()`, userID, hash, kind, data); err != nil {
			return err
		}
		_, err := tx.Exec(r.Context(), `
			delete from photos p where user_id = $1 and created_at < now() - interval '1 day'
			and not exists (select from plans where user_id = p.user_id and photo = p.hash)
			and not exists (select from changes where user_id = p.user_id and $2 || p.hash in (before->>'photo', after->>'photo'))`, userID, photoPath)
		return err
	})
	if err != nil {
		broke(w, r, err)
		return
	}
	reply(w, http.StatusCreated, map[string]string{"photo": photoPath + hash})
}

func (s *Server) getPhoto(w http.ResponseWriter, r *http.Request, userID string) {
	var kind string
	var data []byte
	err := s.pool.QueryRow(r.Context(), `select type, data from photos where user_id = $1 and hash = $2`, userID, r.PathValue("hash")).Scan(&kind, &data)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, http.StatusNotFound, "Photo not found")
		return
	}
	if err != nil {
		broke(w, r, err)
		return
	}
	h := w.Header()
	h.Set("Content-Type", kind)
	h.Set("X-Content-Type-Options", "nosniff")
	// The address changes with the content, so the browser can keep it.
	h.Set("Cache-Control", "private, max-age=31536000, immutable")
	w.Write(data)
}
