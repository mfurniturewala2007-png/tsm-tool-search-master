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
      <header className="bg-surface border-b border-line">
        <div className="max-w-[1100px] px-4 sm:px-6 flex items-center justify-between h-14">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault()
              navigate('/')
            }}
            className="inline-flex items-center gap-2.5 text-[18px] font-semibold tracking-tight text-ink no-underline"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              aria-hidden="true"
              className="text-accent shrink-0"
            >
              <rect x="1" y="1" width="7" height="7" rx="1" stroke="currentColor" strokeWidth="1.75" />
              <rect x="10" y="1" width="7" height="7" rx="1" stroke="currentColor" strokeWidth="1.75" />
              <rect x="1" y="10" width="7" height="7" rx="1" stroke="currentColor" strokeWidth="1.75" />
              <path d="M10.5 13.5H16.5M13.5 10.5V16.5" stroke="currentColor" strokeWidth="1.75" />
            </svg>
            <span>ToolFinder</span>
          </a>

          <nav className="flex items-center gap-6 h-full text-[15px]">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault()
                navigate('/')
              }}
              className={`h-full inline-flex items-center no-underline border-b-2 ${
                !isAdmin
                  ? 'border-accent text-ink font-semibold'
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
              className={`h-full inline-flex items-center no-underline border-b-2 ${
                isAdmin
                  ? 'border-accent text-ink font-semibold'
                  : 'border-transparent text-ink-2 hover:text-ink'
              }`}
            >
              Admin
            </a>
            {isAuthenticated && (
              <button
                type="button"
                onClick={handleLogout}
                className="bg-transparent border-0 p-0 cursor-pointer text-[15px] text-ink-2 hover:text-ink underline"
              >
                Log out
              </button>
            )}
          </nav>
        </div>
      </header>

      <div className="max-w-[1100px] px-4 sm:px-6 py-4 sm:py-6">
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
              className={`min-h-[44px] sm:min-h-0 inline-flex items-center pb-2.5 no-underline border-b-2 ${
                pathname === '/admin'
                  ? 'border-accent text-ink font-semibold'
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
              className={`min-h-[44px] sm:min-h-0 inline-flex items-center pb-2.5 no-underline border-b-2 ${
                pathname === '/admin/brands'
                  ? 'border-accent text-ink font-semibold'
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
              className={`min-h-[44px] sm:min-h-0 inline-flex items-center pb-2.5 no-underline border-b-2 ${
                pathname === '/admin/synonyms'
                  ? 'border-accent text-ink font-semibold'
                  : 'border-transparent text-ink-2 hover:text-ink'
              }`}
            >
              Synonyms
            </a>
          </nav>
        )}

        <main>{children}</main>
      </div>
    </div>
  )
}
