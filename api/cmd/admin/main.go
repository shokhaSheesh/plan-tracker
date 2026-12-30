// Manages accounts and tables. Uses DATABASE_URL, or the local development database without it.
package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"
	"strings"

	"golang.org/x/term"

	"plantracker/internal/db"
	"plantracker/internal/localdb"
	"plantracker/internal/server"
)

const usage = `Usage:
  go run ./cmd/admin add-user <email>       create an account
  go run ./cmd/admin set-password <email>   change a password and log out everywhere
  go run ./cmd/admin migrate                update the database tables`

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string) error {
	command := strings.Join(args[:min(1, len(args))], "")
	needsEmail := command == "add-user" || command == "set-password"
	if !(needsEmail && len(args) == 2) && !(command == "migrate" && len(args) == 1) {
		return errors.New(usage)
	}

	url, where := os.Getenv("DATABASE_URL"), "the database in DATABASE_URL"
	if url == "" {
		url, where = localdb.URL(localdb.Port), "the local database"
	}
	ctx := context.Background()
	pool, err := db.Open(ctx, url)
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := pool.Ping(ctx); err != nil {
		if os.Getenv("DATABASE_URL") == "" {
			return errors.New("the local database isn't running. Start it with: go run ./cmd/dev")
		}
		return fmt.Errorf("can't reach the database: %w", err)
	}
	fmt.Println("Using", where)

	if command == "migrate" {
		ran, err := db.Migrate(ctx, pool)
		if err != nil {
			return err
		}
		fmt.Printf("%d new migrations ran\n", len(ran))
		return nil
	}

	password, err := askPassword()
	if err != nil {
		return err
	}
	if command == "add-user" {
		err = server.CreateUser(ctx, pool, args[1], password)
	} else {
		err = server.SetPassword(ctx, pool, args[1], password)
	}
	if err == nil {
		fmt.Println("Done")
	}
	return err
}

// askPassword never takes the password as an argument, because the shell would save it in its history.
func askPassword() (string, error) {
	fd := int(os.Stdin.Fd())
	if !term.IsTerminal(fd) {
		line, err := bufio.NewReader(os.Stdin).ReadString('\n')
		if line == "" && err != nil {
			return "", errors.New("no password given")
		}
		return strings.TrimRight(line, "\r\n"), nil
	}
	var typed [2]string
	for i, prompt := range []string{"Password: ", "Again: "} {
		fmt.Print(prompt)
		b, err := term.ReadPassword(fd)
		fmt.Println()
		if err != nil {
			return "", err
		}
		typed[i] = string(b)
	}
	if typed[0] != typed[1] {
		return "", errors.New("the two passwords are different")
	}
	return typed[0], nil
}
