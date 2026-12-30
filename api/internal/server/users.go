package server

import (
	"context"
	"errors"
	"fmt"
	"net/mail"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

// Tests lower this to stay fast.
var bcryptCost = 12

const (
	minPassword = 10
	maxPassword = 72 // bcrypt's limit, in bytes
)

func cleanEmail(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

func hashPassword(password string) (string, error) {
	if len(password) < minPassword || len(password) > maxPassword {
		return "", fmt.Errorf("the password must be %d to %d characters", minPassword, maxPassword)
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcryptCost)
	return string(hash), err
}

// CreateUser adds an account. There is no sign-up page: only the admin command calls this.
func CreateUser(ctx context.Context, pool *pgxpool.Pool, email, password string) error {
	email = cleanEmail(email)
	if a, err := mail.ParseAddress(email); err != nil || a.Address != email {
		return errors.New("that is not an email address")
	}
	hash, err := hashPassword(password)
	if err != nil {
		return err
	}
	_, err = pool.Exec(ctx, `insert into users (email, password_hash) values ($1, $2)`, email, hash)
	if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok && pgErr.Code == "23505" {
		return errors.New("that email already has an account")
	}
	return err
}

// SetPassword changes a password and logs the user out everywhere.
func SetPassword(ctx context.Context, pool *pgxpool.Pool, email, password string) error {
	email = cleanEmail(email)
	hash, err := hashPassword(password)
	if err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		var id string
		err := tx.QueryRow(ctx, `update users set password_hash = $2 where email = $1 returning id`, email, hash).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			return errors.New("no account has that email")
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `delete from sessions where user_id = $1`, id); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `delete from login_attempts where email = $1`, email)
		return err
	})
}
