# Plan Tracker web

React, TypeScript and Vite. It needs the API running: see `../api/README.md`.

```
npm install
npm run dev     # http://localhost:5173, sends /api to http://localhost:8080 (or API_URL)
npm test
npm run lint
npm run build
```

All reading and saving goes through `src/lib/api.ts`.
