export interface AdminSession {
  token: string
  email: string
}

const STORAGE_KEY = 'tf_admin_session'
const AUTH_EVENT = 'tf-admin-auth-change'

export function getAdminSession(): AdminSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AdminSession>
    if (typeof parsed.token === 'string' && typeof parsed.email === 'string') {
      return { token: parsed.token, email: parsed.email }
    }
    return null
  } catch {
    return null
  }
}

export function setAdminSession(session: AdminSession): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
  window.dispatchEvent(new Event(AUTH_EVENT))
}

export function clearAdminSession(): void {
  localStorage.removeItem(STORAGE_KEY)
  window.dispatchEvent(new Event(AUTH_EVENT))
}

export function onAdminAuthChange(cb: () => void): () => void {
  window.addEventListener(AUTH_EVENT, cb)
  return () => window.removeEventListener(AUTH_EVENT, cb)
}

export async function adminFetch<T = Record<string, unknown>>(
  action: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  const session = getAdminSession()
  if (!session) {
    throw new Error('Admin session expired. Sign in again.')
  }

  const resp = await fetch('/api/admin', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.token}`,
    },
    body: JSON.stringify({ action, ...payload }),
  })

  const text = await resp.text()
  let json: (T & { error?: string }) | null = null
  try {
    json = text ? (JSON.parse(text) as T & { error?: string }) : ({} as T & { error?: string })
  } catch {
    throw new Error(text.slice(0, 200) || `Request failed (${resp.status})`)
  }

  if (resp.status === 401) {
    clearAdminSession()
    throw new Error(json?.error ?? 'Admin session expired. Sign in again.')
  }
  if (!resp.ok) {
    throw new Error(json?.error ?? `Request failed (${resp.status})`)
  }
  return json
}
