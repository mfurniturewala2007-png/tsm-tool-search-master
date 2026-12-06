import { createHmac, timingSafeEqual } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? ''
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
const adminEmail = (
  process.env.ADMIN_EMAIL ??
  process.env.VITE_ADMIN_EMAIL ??
  'mfurniturewala2007@gmail.com'
)
  .trim()
  .toLowerCase()

export function getAllowedAdminEmail(): string {
  return adminEmail
}

export function getSupabaseAdmin(): SupabaseClient {
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  }
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

function getSigningSecret(): string {
  return serviceRoleKey || 'dev-fallback-secret'
}

export function createAdminToken(email: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      email: email.toLowerCase(),
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    }),
  ).toString('base64url')
  const sig = createHmac('sha256', getSigningSecret()).update(payload).digest('base64url')
  return `${payload}.${sig}`
}

export function verifyAdminToken(token: string): string | null {
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [payload, sig] = parts
  const expectedSig = createHmac('sha256', getSigningSecret()).update(payload).digest('base64url')

  const sigBuf = Buffer.from(sig)
  const expBuf = Buffer.from(expectedSig)
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return null
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      email?: string
      exp?: number
    }
    if (!parsed.email || !parsed.exp || Date.now() > parsed.exp) {
      return null
    }
    if (parsed.email.toLowerCase() !== adminEmail) {
      return null
    }
    return parsed.email.toLowerCase()
  } catch {
    return null
  }
}

export async function requireAdmin(authHeader: string | undefined): Promise<string> {
  if (!authHeader?.startsWith('Bearer ')) {
    throw new Error('Unauthorized: missing bearer token')
  }
  const token = authHeader.slice(7).trim()
  const email = verifyAdminToken(token)
  if (!email) {
    throw new Error('Unauthorized: invalid or expired admin session')
  }
  return email
}
