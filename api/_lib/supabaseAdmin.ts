import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? ''
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
const adminEmail = (process.env.ADMIN_EMAIL ?? process.env.VITE_ADMIN_EMAIL ?? '').trim().toLowerCase()

export function getSupabaseAdmin(): SupabaseClient {
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  }
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

export async function requireAdmin(authHeader: string | undefined): Promise<string> {
  if (!authHeader?.startsWith('Bearer ')) {
    throw new Error('Unauthorized: missing bearer token')
  }
  const token = authHeader.slice(7).trim()
  const supabase = getSupabaseAdmin()
  const { data, error } = await supabase.auth.getUser(token)
  if (error || !data.user?.email) {
    throw new Error('Unauthorized: invalid session')
  }
  const email = data.user.email.toLowerCase()
  if (adminEmail && email !== adminEmail) {
    throw new Error('Forbidden: not an authorized admin')
  }
  return email
}
