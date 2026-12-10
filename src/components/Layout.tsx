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
    <div className="min-h-screen text-ink">
      <header className="bg-surface border-b border-line">
        <div className="max-w-[960px] mx-auto px-4 flex items-center justify-between h-14">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault()
              navigate('/')
            }}
            className="inline-flex items-center gap-2.5 text-[17px] font-semibold text-ink no-underline"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
              className="text-accent shrink-0"
            >
              <polygon
                points="10,1.5 17.5,5.75 17.5,14.25 10,18.5 2.5,14.25 2.5,5.75"
                stroke="currentColor"
                strokeWidth="1.75"
              />
              <circle cx="10" cy="10" r="3" stroke="currentColor" strokeWidth="1.75" />
            </svg>
            <span>ToolFinder</span>
            <span className="hidden sm:inline-block font-mono text-[11px] uppercase tracking-wider text-ink-2 border border-line bg-bg px-1.5 py-0.5 rounded-[4px]">
              Catalog &amp; Price Desk
            </span>
          </a>

          <nav className="flex items-center gap-2 text-[14px]">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault()
                navigate('/')
              }}
              className={`min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-[4px] inline-flex items-center no-underline border ${
                !isAdmin
                  ? 'bg-bg border-line text-ink font-semibold'
                  : 'border-transparent text-ink-2 hover:text-ink'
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
              className={`min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-[4px] inline-flex items-center no-underline border ${
                isAdmin
                  ? 'bg-bg border-line text-ink font-semibold'
                  : 'border-transparent text-ink-2 hover:text-ink'
              }`}
            >
              Admin
            </a>
            {isAuthenticated && (
              <button
                type="button"
                onClick={handleLogout}
                className="min-h-[44px] sm:min-h-0 px-2 py-1.5 bg-transparent border-0 cursor-pointer text-[14px] text-ink-2 hover:text-ink underline"
              >
                Log out
              </button>
            )}
          </nav>
        </div>
      </header>

      <div className="max-w-[960px] mx-auto px-4 py-5 sm:py-7">
        {isAdmin && (
          <nav
            aria-label="Admin sections"
            className="flex flex-wrap items-center gap-2 border-b border-line pb-3 mb-6 text-[14px]"
          >
            <a
              href="/admin"
              onClick={(e) => {
                e.preventDefault()
                navigate('/admin')
              }}
              className={`min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-[4px] inline-flex items-center no-underline border ${
                pathname === '/admin'
                  ? 'bg-surface border-line text-ink font-semibold'
                  : 'border-transparent text-ink-2 hover:text-ink'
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
              className={`min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-[4px] inline-flex items-center no-underline border ${
                pathname === '/admin/brands'
                  ? 'bg-surface border-line text-ink font-semibold'
                  : 'border-transparent text-ink-2 hover:text-ink'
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
              className={`min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-[4px] inline-flex items-center no-underline border ${
                pathname === '/admin/synonyms'
                  ? 'bg-surface border-line text-ink font-semibold'
                  : 'border-transparent text-ink-2 hover:text-ink'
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
              className={`min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-[4px] inline-flex items-center no-underline border ${
                pathname === '/admin/prices'
                  ? 'bg-surface border-line text-ink font-semibold'
                  : 'border-transparent text-ink-2 hover:text-ink'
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
