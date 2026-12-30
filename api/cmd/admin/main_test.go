package main

import "testing"

func TestCleanURL(t *testing.T) {
	const want = "postgresql://u:p@host/db?sslmode=require"
	for _, s := range []string{want, " " + want + "\n", "psql '" + want + "'", `"` + want + `"`, want + want, want + " " + want + want, "\x1b[200~" + want + "\x1b[201~"} {
		if got, err := cleanURL(s); got != want || err != nil {
			t.Error(s, got, err)
		}
	}
	for _, s := range []string{"", "go run ./cmd/admin migrate", "postgresql://u:****@host/db", want + "postgresql://other:p@host/db"} {
		if _, err := cleanURL(s); err == nil {
			t.Error("accepted", s)
		}
	}
}
