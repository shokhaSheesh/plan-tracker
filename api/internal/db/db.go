// Package db opens the database and keeps its tables up to date.
package db

import (
	"context"
	"embed"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/*.sql
var migrations embed.FS

func Open(ctx context.Context, url string) (*pgxpool.Pool, error) {
	config, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	// Neon shares its connections between clients, so prepared statements with names collide there.
	config.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeCacheDescribe
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	return pool, nil
}

// Migrate runs the migrations that haven't run yet, all or nothing, and returns their names.
func Migrate(ctx context.Context, pool *pgxpool.Pool) ([]string, error) {
	files, err := migrations.ReadDir("migrations") // sorted by name
	if err != nil {
		return nil, err
	}
	// Usually there is nothing to do, and one question answers that.
	var done int
	if err := pool.QueryRow(ctx, `select count(*) from migrations`).Scan(&done); err == nil && done >= len(files) {
		return nil, nil
	}
	var ran []string
	err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		// Two migrations at the same time wait for each other.
		if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(727001)`); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `create table if not exists migrations (name text primary key, ran_at timestamptz not null default now())`); err != nil {
			return err
		}
		for _, f := range files {
			tag, err := tx.Exec(ctx, `insert into migrations (name) values ($1) on conflict do nothing`, f.Name())
			if err != nil {
				return err
			}
			if tag.RowsAffected() == 0 {
				continue
			}
			sql, err := migrations.ReadFile("migrations/" + f.Name())
			if err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, string(sql)); err != nil {
				return fmt.Errorf("%s: %w", f.Name(), err)
			}
			ran = append(ran, f.Name())
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("migrate: %w", err)
	}
	return ran, nil
}
