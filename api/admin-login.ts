import type { IncomingMessage, ServerResponse } from 'node:http'
import { createAdminToken, getAllowedAdminEmail } from './_lib/supabaseAdmin.js'

interface ApiRequest extends IncomingMessage {
  body?: unknown
}

interface ApiResponse extends ServerResponse {
  status: (code: number) => ApiResponse
  json: (data: unknown) => void
}

async function readJsonBody(req: ApiRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>
  }
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  return JSON.parse(raw) as Record<string, unknown>
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  try {
    const body = await readJsonBody(req)
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const allowed = getAllowedAdminEmail()

    if (!email || email !== allowed) {
      res.status(401).json({ error: 'This email is not authorized to access Admin.' })
      return
    }

    const token = createAdminToken(email)
    res.status(200).json({ token, email })
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Login failed',
    })
  }
}
