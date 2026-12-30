# Plan Tracker API

Go and Postgres. Run everything from this folder.

```
go run ./cmd/dev                       # local database and API on http://localhost:8080
go run ./cmd/admin setup               # online: asks for the Neon string, makes the tables and your account
go run ./cmd/admin add-user <email>    # create an account (asks for the password)
go run ./cmd/admin set-password <email>
go test ./...                          # uses its own temporary database
```

| Request | What it does |
|---|---|
| `GET /api/health` | Checks the server and database |
| `POST /api/auth/login` | `{ "email", "password" }`. Returns `{ "accessToken", "expiresIn", "user" }` and sets the refresh cookie |
| `POST /api/auth/refresh` | Uses the refresh cookie. Returns the same as login, and replaces the cookie |
| `POST /api/auth/logout` | Ends this login |
| `GET /api/plans` | All your plans, with everything in them |
| `PUT /api/plans/{id}` | Creates the plan, or replaces it. Send the whole plan, lists included. `money` is optional |
| `DELETE /api/plans/{id}` | Deletes the plan and everything in it |
| `POST /api/plans/{id}/money` | `{ "put": [entries], "remove": [ids] }`, changes only those |
| `POST /api/move` | `{ "from", "to", "amount", "note" }`, moves saved money to another plan. Returns both plans and the `changeId` that undoes it |
| `POST /api/photos` | The body is the picture. Returns `{ "photo" }`, the address to put in a plan |
| `GET /api/photos/{hash}` | The picture |
| `GET /api/settings` | Monthly amount, dollar rate and income day |
| `PATCH /api/settings` | Changes only the settings you send; null clears one |
| `GET /api/changes` | The history, newest first, 50 at a time. `?before=<id>` gives older ones, `?by=agent` or `?by=you` only theirs |
| `POST /api/changes/{id}/undo` | Undoes that change and keeps later ones. `redo` does it again. Returns `{ "plan", "other" }` as they are now, or null. `other` is the second plan of a move |
| `GET /api/keys` | The agent keys, without the keys themselves |
| `POST /api/keys` | `{ "name", "canWrite" }`. The answer has the `key`, only this once |
| `DELETE /api/keys/{id}` | Turns the key off at once |
| `/api/mcp` | MCP server for agents. Needs `Authorization: Bearer <agent key>` |
| `PUT /api/backup` | `{ "plans", "settings" }`, replaces everything or changes nothing |

A plan has the same fields as `Plan` in `web/src/lib/types.ts`, except that saving one takes
`money` (what changed) instead of `transactions` (everything), so two devices can't undo each other's deposits.

Everything except `auth`, `health` and `mcp` needs `Authorization: Bearer <accessToken>`. The access token lives
15 minutes. The refresh token lives 30 days, is sent only to `/api/auth/`, and is replaced on every use. The one before it
gives the same new token again, because an answer can get lost; an even older one ends that login. Logging out or changing the password also ends the access tokens of that login at once.

An agent key works only on `/api/mcp`, and a login works everywhere except there. Changing the password doesn't turn keys off.
Everything that writes to a plan goes through `record` in `internal/server/changes.go`, which keeps the last 300 changes of each user.
The agent tools are in `internal/server/mcp.go`. They can't delete plans, except that an agent can undo creating one nobody has changed since.
An agent can undo only changes made with its own key (`agent_key` in `changes`). `savings.go` repeats the rules of
`web/src/lib/summary.ts` and `targets.ts`, and `afford.go` those of `afford.ts`, so change both together.

Errors are always `{ "error": "message" }`.

There is no registration. Tables are in `internal/db/migrations`: add a new numbered file, and never edit one that has run online.
The deployed server runs new ones by itself when it starts.

`cmd/api` is the deployed server. It needs `DATABASE_URL` and `JWT_SECRET`
(at least 32 characters, `openssl rand -hex 32`). `PORT` is optional.
