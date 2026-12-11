import { loadEnvConfig } from '@next/env'
import { defineConfig } from 'drizzle-kit'

// Load .env.local the same way Next.js does, so `npm run db:push` uses the same DATABASE_URL as the app.
loadEnvConfig(process.cwd())

export default defineConfig({
  dialect: 'postgresql',
  schema: './lib/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
})
