import type { ReactNode } from 'react'
import { clearAdminSession } from '../lib/adminAuth'
import { navigate, usePathname } from '../lib/router'

interface LayoutProps {
  children: ReactNode
  isAuthenticated: boolean
}

export function Layout({ children, isAuthenticated }: LayoutProps) {
  const pathname = usePathname()
  const isAdmin = pathname.startsWith('/admin')

  function handleLogout() {
    clearAdminSession()
    navigate('/')
  }

  return (
    <div className="min-h-screen bg-bg text-ink">
      <header className="border-b border-line">
        <div className="max-w-[960px] mx-auto px-4 flex items-center justify-between h-12">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault()
              navigate('/')
            }}
            className="text-[17px] font-semibold text-ink no-underline"
          >
            ToolFinder
          </a>

          <nav className="flex items-center gap-6 text-[15px]">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault()
                navigate('/')
              }}
              className={`min-h-[44px] sm:min-h-0 inline-flex items-center text-ink ${
                !isAdmin ? 'underline font-semibold' : 'no-underline hover:underline text-ink-2'
              }`}
            >
              Search
            </a>
            <a
              href="/admin"
              onClick={(e) => {
                e.preventDefault()
                navigate('/admin')
              }}
              className={`min-h-[44px] sm:min-h-0 inline-flex items-center text-ink ${
                isAdmin ? 'underline font-semibold' : 'no-underline hover:underline text-ink-2'
              }`}
            >
              Admin
            </a>
            {isAuthenticated && (
              <button
                type="button"
                onClick={handleLogout}
                className="min-h-[44px] sm:min-h-0 bg-transparent border-0 p-0 cursor-pointer text-[15px] text-ink-2 hover:text-ink no-underline hover:underline"
              >
                Log out
              </button>
            )}
          </nav>
        </div>
      </header>

      <div className="max-w-[960px] mx-auto px-4 py-4 sm:py-6">
        {isAdmin && (
          <nav
            aria-label="Admin sections"
            className="flex items-center gap-6 border-b border-line mb-6 text-[15px]"
          >
            <a
              href="/admin"
              onClick={(e) => {
                e.preventDefault()
                navigate('/admin')
              }}
              className={`min-h-[44px] sm:min-h-0 inline-flex items-center pb-2.5 text-ink ${
                pathname === '/admin'
                  ? 'underline font-semibold'
                  : 'no-underline hover:underline text-ink-2'
              }`}
            >
              Catalogs
            </a>
            <a
              href="/admin/brands"
              onClick={(e) => {
                e.preventDefault()
                navigate('/admin/brands')
              }}
              className={`min-h-[44px] sm:min-h-0 inline-flex items-center pb-2.5 text-ink ${
                pathname === '/admin/brands'
                  ? 'underline font-semibold'
                  : 'no-underline hover:underline text-ink-2'
              }`}
            >
              Brands
            </a>
            <a
              href="/admin/synonyms"
              onClick={(e) => {
                e.preventDefault()
                navigate('/admin/synonyms')
              }}
              className={`min-h-[44px] sm:min-h-0 inline-flex items-center pb-2.5 text-ink ${
                pathname === '/admin/synonyms'
                  ? 'underline font-semibold'
                  : 'no-underline hover:underline text-ink-2'
              }`}
            >
              Synonyms
            </a>
            <a
              href="/admin/prices"
              onClick={(e) => {
                e.preventDefault()
                navigate('/admin/prices')
              }}
              className={`min-h-[44px] sm:min-h-0 inline-flex items-center pb-2.5 text-ink ${
                pathname === '/admin/prices'
                  ? 'underline font-semibold'
                  : 'no-underline hover:underline text-ink-2'
              }`}
            >
              Prices
            </a>
          </nav>
        )}

        <main>{children}</main>
      </div>
    </div>
  )
}
