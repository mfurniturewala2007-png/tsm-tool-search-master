import { useState, type FormEvent } from 'react'
import { setAdminSession } from '../lib/adminAuth'
import { navigate } from '../lib/router'

export function LoginPage() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)

    const trimmedEmail = email.trim().toLowerCase()
    if (!trimmedEmail) {
      setError('Enter your admin email address.')
      return
    }

    setSubmitting(true)
    try {
      const resp = await fetch('/api/admin-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmedEmail }),
      })

      const json = (await resp.json()) as {
        token?: string
        email?: string
        error?: string
      }

      if (!resp.ok || !json.token || !json.email) {
        setError(json.error ?? 'This email is not authorized.')
        return
      }

      setAdminSession({ token: json.token, email: json.email })
      navigate('/admin')
    } catch {
      setError('Could not reach the server. Try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen bg-bg text-ink px-4 sm:px-6 py-12">
      <div className="max-w-[400px] mx-auto">
        <div className="mb-6">
          <h1 className="text-[20px] font-semibold text-ink mb-1">ToolFinder Admin</h1>
          <p className="text-[13px] text-ink-2">
            Enter your admin email to manage catalogs, brands, and synonyms.
          </p>
        </div>

        <form onSubmit={handleSubmit} noValidate className="bg-surface border border-line rounded-[4px] p-6">
          <div className="mb-4">
            <label htmlFor="login-email" className="block text-[13px] font-semibold text-ink mb-1">
              Email
            </label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
            />
          </div>

          {error && (
            <p role="alert" className="text-[13px] text-bad mb-4">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="h-10 px-4 bg-accent text-accent-text font-semibold text-[15px] rounded-[4px] border-0 cursor-pointer disabled:opacity-60"
          >
            {submitting ? 'Signing in...' : 'Continue to Admin'}
          </button>
        </form>

        <p className="mt-4 text-[13px]">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault()
              navigate('/')
            }}
            className="text-ink underline"
          >
            Back to Search
          </a>
        </p>
      </div>
    </div>
  )
}
