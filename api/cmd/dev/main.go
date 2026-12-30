// Runs everything needed for development: a local Postgres with up-to-date tables, and the API.
package main

import (
	"context"
	"crypto/rand"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"plantracker/internal/db"
	"plantracker/internal/localdb"
	"plantracker/internal/server"
)

var (
	addr   = flag.String("addr", "localhost:8080", "address of the API")
	dbPort = flag.Uint("db-port", localdb.Port, "port of the local database")
	folder = flag.String("db", ".localdb", "folder of the local database")
)

func main() {
	flag.Parse()
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() (err error) {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()

	if _, err := os.Stat("go.mod"); err != nil {
		return errors.New("run this from the api folder")
	}
	dir, err := filepath.Abs(*folder)
	if err != nil {
		return err
	}
	log.Print("Starting the local database (the first time downloads it)")
	stop, err := localdb.Start(dir, uint32(*dbPort))
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, stop()) }()

	pool, err := db.Open(ctx, localdb.URL(uint32(*dbPort)))
	if err != nil {
		return err
	}
	defer pool.Close()
	ran, err := db.Migrate(ctx, pool)
	if err != nil {
		return err
	}
	for _, name := range ran {
		log.Print("Migrated ", name)
	}

	srv := &http.Server{Addr: *addr, Handler: server.New(pool, []byte(rand.Text()), false), ReadHeaderTimeout: 10 * time.Second}
	failed := make(chan error, 1)
	go func() { failed <- srv.ListenAndServe() }()
	log.Printf("API on http://%s (Ctrl+C stops it)", *addr)
	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	end, done := context.WithTimeout(context.Background(), 5*time.Second)
	defer done()
	return srv.Shutdown(end)
}
