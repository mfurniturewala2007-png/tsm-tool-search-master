import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Layout } from './components/Layout'
import { navigate, usePathname } from './lib/router'
import { ALLOWED_ADMIN_EMAIL, supabase } from './lib/supabase'
import { BrandsPage } from './pages/BrandsPage'
import { CatalogsPage } from './pages/CatalogsPage'
import { LoginPage } from './pages/LoginPage'
import { SearchPage } from './pages/SearchPage'
import { SynonymsPage } from './pages/SynonymsPage'

function isAllowedSession(session: Session | null): boolean {
  if (!session?.user) return false
  if (!ALLOWED_ADMIN_EMAIL) return true
  return (session.user.email ?? '').toLowerCase() === ALLOWED_ADMIN_EMAIL
}

export function App() {
  const pathname = usePathname()
  const [session, setSession] = useState<Session | null>(null)
  const [checking, setChecking] = useState(true)

  useEffect(() => {
    let active = true

    supabase.auth.getSession().then(({ data }) => {
      if (!active) return
      setSession(data.session)
      setChecking(false)
    })

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
    })

    return () => {
      active = false
      listener.subscription.unsubscribe()
    }
  }, [])

  const authorized = isAllowedSession(session)
  const isAdminRoute = pathname.startsWith('/admin')

  useEffect(() => {
    if (checking) return
    if (!authorized && isAdminRoute) {
      navigate('/login')
    } else if (authorized && pathname === '/login') {
      navigate('/admin')
    }
  }, [checking, authorized, isAdminRoute, pathname])

  if (checking && isAdminRoute) {
    return (
      <div className="min-h-screen bg-bg text-ink px-4 sm:px-6 py-8">
        <p className="text-[15px] text-ink-2">Loading...</p>
      </div>
    )
  }

  if (pathname === '/login' || (isAdminRoute && !authorized)) {
    return <LoginPage />
  }

  let content = <SearchPage />
  if (pathname === '/admin') {
    content = <CatalogsPage />
  } else if (pathname === '/admin/brands') {
    content = <BrandsPage />
  } else if (pathname === '/admin/synonyms') {
    content = <SynonymsPage />
  }

  return <Layout isAuthenticated={authorized}>{content}</Layout>
}

export default App
