// Package localdb runs a private Postgres for development and tests. The deployed server never uses it.
package localdb

import (
	"fmt"
	"io"
	"path/filepath"

	pg "github.com/fergusstrange/embedded-postgres"
)

// Port is the development database's port. Not 5432, to stay clear of a normal Postgres.
const Port = 5433

func URL(port uint32) string {
	return fmt.Sprintf("postgres://plans:plans@localhost:%d/plans?sslmode=disable", port)
}

// Start runs Postgres with its files in dir. The caller must call stop.
func Start(dir string, port uint32) (stop func() error, err error) {
	p := pg.NewDatabase(pg.DefaultConfig().
		Version(pg.V17).Port(port).
		Username("plans").Password("plans").Database("plans").
		RuntimePath(filepath.Join(dir, "run")).DataPath(filepath.Join(dir, "data")).
		Logger(io.Discard))
	if err := p.Start(); err != nil {
		return nil, fmt.Errorf("start local database: %w", err)
	}
	return p.Stop, nil
}
