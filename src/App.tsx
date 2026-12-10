import { useEffect, useState } from 'react'
import { Layout } from './components/Layout'
import { getAdminSession, onAdminAuthChange, type AdminSession } from './lib/adminAuth'
import { navigate, usePathname } from './lib/router'
import { BrandsPage } from './pages/BrandsPage'
import { CatalogsPage } from './pages/CatalogsPage'
import { LoginPage } from './pages/LoginPage'
import { PricesPage } from './pages/PricesPage'
import { SearchPage } from './pages/SearchPage'
import { SynonymsPage } from './pages/SynonymsPage'

export function App() {
  const pathname = usePathname()
  const [session, setSession] = useState<AdminSession | null>(() => getAdminSession())

  useEffect(() => {
    return onAdminAuthChange(() => {
      setSession(getAdminSession())
    })
  }, [])

  const authorized = Boolean(session)
  const isAdminRoute = pathname.startsWith('/admin')

  useEffect(() => {
    if (!authorized && isAdminRoute) {
      navigate('/login')
    } else if (authorized && pathname === '/login') {
      navigate('/admin')
    }
  }, [authorized, isAdminRoute, pathname])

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
  } else if (pathname === '/admin/prices') {
    content = <PricesPage />
  }

  return <Layout isAuthenticated={authorized}>{content}</Layout>
}

export default App
