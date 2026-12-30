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
  go run ./cmd/admin setup                  prepare the online database: tables and your account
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
	if command == "setup" && len(args) == 1 {
		return setup(context.Background())
	}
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

// setup asks for everything it needs, so the connection string never ends up in the shell's history.
func setup(ctx context.Context) error {
	fd := int(os.Stdin.Fd())
	if !term.IsTerminal(fd) {
		return errors.New("run this in a terminal")
	}
	fmt.Print("Paste the Neon connection string ONCE and press Enter. The screen stays empty while you paste: ")
	raw, err := term.ReadPassword(fd)
	fmt.Println()
	if err != nil {
		return err
	}
	url, err := cleanURL(string(raw))
	if err != nil {
		return err
	}
	fmt.Println("Got it. Connecting...")
	pool, err := db.Open(ctx, url)
	if err != nil {
		return errors.New("that connection string can't be read. Copy it again from Neon")
	}
	defer pool.Close()
	if err := pool.Ping(ctx); err != nil {
		return fmt.Errorf("can't reach the database: %w", err)
	}
	fmt.Println("Connected to", pool.Config().ConnConfig.Host)
	ran, err := db.Migrate(ctx, pool)
	if err != nil {
		return err
	}
	fmt.Printf("Tables are ready (%d new migrations ran)\n", len(ran))

	fmt.Print("Email for your account: ")
	email, err := bufio.NewReader(os.Stdin).ReadString('\n')
	if err != nil {
		return err
	}
	fmt.Println("Choose a new password, 10 characters or more. It doesn't show while you type.")
	password, err := askPassword()
	if err != nil {
		return err
	}
	if err := server.CreateUser(ctx, pool, email, password); err != nil {
		return err
	}
	fmt.Println("Done. You can log in online now.")
	return nil
}

// cleanURL also accepts the string the way Neon copies it for psql: psql 'postgresql://...'
func cleanURL(s string) (string, error) {
	// Terminals can wrap a paste in these marks.
	s = strings.NewReplacer("\x1b[200~", "", "\x1b[201~", "").Replace(s)
	s = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(s), "psql "))
	s = strings.Trim(s, `'"`)
	// Nothing shows while pasting, so it is easy to paste twice. The copies must be the same.
	if i := strings.LastIndex(s, "postgres"); i > 0 && strings.Contains(s[i:], "://") {
		one := s[i:]
		if strings.Trim(strings.ReplaceAll(s, one, ""), ` '"`) != "" {
			return "", errors.New("that looks like two different strings. Run this again and paste once")
		}
		s = one
	}
	if !strings.HasPrefix(s, "postgresql://") && !strings.HasPrefix(s, "postgres://") {
		return "", errors.New("that isn't a connection string: it should start with postgresql://")
	}
	if strings.Contains(s, "***") {
		return "", errors.New("the password in it is hidden. In Neon, click Show password before copying")
	}
	return s, nil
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
