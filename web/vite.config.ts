import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// The API runs beside the app, so the login cookie belongs to the same address.
const proxy = { '/api': process.env.API_URL ?? 'http://localhost:8080' }

export default defineConfig({
  plugins: [react()],
  server: { proxy },
  preview: { proxy },
})
