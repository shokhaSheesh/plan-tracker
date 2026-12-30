# Plan Tracker

Plans with budgets, deadlines and savings, in so'm and dollars.

- `web`: the app (React, TypeScript, Vite)
- `api`: the server (Go, Postgres)

To run it, use two terminals:

```
cd api && go run ./cmd/dev
cd web && npm install && npm run dev
```

Then open http://localhost:5173. Create an account with `go run ./cmd/admin add-user <email>` in `api`.
