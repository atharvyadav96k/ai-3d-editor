/**
 * Local dev backend: Express app serving POST /api/ai. Listens on port 5174,
 * which vite.config.ts proxies /api to in dev. No auth/API key — the AI
 * layer shells out to the user's own logged-in `claude` CLI (see claude.ts).
 */
import cors from 'cors'
import express from 'express'
import { handleAiRequest } from './ai.ts'

const PORT = 5174

const app = express()
app.use(cors())
app.use(express.json({ limit: '10mb' }))

app.post('/api/ai', (req, res) => {
  void handleAiRequest(req, res)
})

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

app.listen(PORT, () => {
  console.log(`AI bridge backend listening on http://localhost:${PORT}`)
})
