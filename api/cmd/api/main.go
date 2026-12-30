// The deployed server. Vercel builds and runs this file.
package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"time"

	"plantracker/internal/db"
	"plantracker/internal/server"
)

func main() {
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		log.Fatal("DATABASE_URL is not set")
	}
	secret := os.Getenv("JWT_SECRET")
	if len(secret) < 32 {
		log.Fatal("JWT_SECRET must be at least 32 characters. Make one with: openssl rand -hex 32")
	}
	pool, err := db.Open(context.Background(), url)
	if err != nil {
		log.Fatal(err)
	}
	// The tables always match the code that uses them, so nobody has to update them by hand.
	ran, err := db.Migrate(context.Background(), pool)
	if err != nil {
		log.Fatal(err)
	}
	if len(ran) > 0 {
		log.Print("updated the tables: ", ran)
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	srv := &http.Server{Addr: ":" + port, Handler: server.New(pool, []byte(secret), true), ReadHeaderTimeout: 10 * time.Second}
	log.Fatal(srv.ListenAndServe())
}
