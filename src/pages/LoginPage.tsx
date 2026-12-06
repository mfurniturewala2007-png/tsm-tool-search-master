import { useState, type FormEvent } from 'react'
import { navigate } from '../lib/router'
import { ALLOWED_ADMIN_EMAIL, isConfigured, supabase } from '../lib/supabase'

export function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)

    if (!isConfigured()) {
      setError('Supabase environment variables are not configured.')
      return
    }

    const trimmedEmail = email.trim().toLowerCase()
    if (!trimmedEmail || !password) {
      setError('Enter both email and password.')
      return
    }

    if (ALLOWED_ADMIN_EMAIL && trimmedEmail !== ALLOWED_ADMIN_EMAIL) {
      setError('This account is not authorized to access ToolFinder.')
      return
    }

    setSubmitting(true)
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: trimmedEmail,
      password,
    })
    setSubmitting(false)

    if (signInError) {
      setError(signInError.message)
      return
    }

    navigate('/admin')
  }

  return (
    <div className="min-h-screen bg-bg text-ink px-4 sm:px-6 py-12">
      <div className="max-w-[400px] mx-auto">
        <div className="mb-6">
          <h1 className="text-[20px] font-semibold text-ink mb-1">ToolFinder Admin</h1>
          <p className="text-[13px] text-ink-2">Sign in to manage catalogs, brands, and synonyms.</p>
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

          <div className="mb-4">
            <label htmlFor="login-password" className="block text-[13px] font-semibold text-ink mb-1">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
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
            {submitting ? 'Signing in...' : 'Sign in'}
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
