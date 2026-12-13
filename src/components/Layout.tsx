import { useState, type ReactNode } from 'react'
import { clearAdminSession } from '../lib/adminAuth'
import { navigate, usePathname } from '../lib/router'
import { applyTheme, getInitialTheme, type ThemeMode } from '../lib/theme'
import { WorkshopBackdrop } from './WorkshopBackdrop'

interface LayoutProps {
  children: ReactNode
  isAuthenticated: boolean
}

export function Layout({ children, isAuthenticated }: LayoutProps) {
  const pathname = usePathname()
  const isAdmin = pathname.startsWith('/admin')
  const [theme, setTheme] = useState<ThemeMode>(() => getInitialTheme())

  function handleToggleTheme() {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    applyTheme(next)
  }

  function handleLogout() {
    clearAdminSession()
    navigate('/')
  }

  return (
    <div className="min-h-screen text-ink relative">
      <WorkshopBackdrop />
      <header className="bg-surface/95 border-b border-line relative z-10">
        <div className="max-w-[960px] mx-auto px-4 flex items-center justify-between h-[60px]">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault()
              navigate('/')
            }}
            className="inline-flex items-center gap-2.5 text-[19px] font-display font-bold tracking-tight text-ink no-underline"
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
                strokeWidth="1.85"
              />
              <circle cx="10" cy="10" r="3" stroke="currentColor" strokeWidth="1.85" />
            </svg>
            <span>ToolFinder</span>
            <span className="hidden sm:inline-block font-mono text-[10px] font-medium uppercase tracking-wider text-ink-2 border border-line bg-surface-2 px-2 py-0.5 rounded-[4px]">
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
              className={`btn-tactile min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-[4px] inline-flex items-center no-underline border ${
                !isAdmin
                  ? 'bg-surface-2 border-line text-ink font-semibold'
                  : 'border-transparent text-ink-2 hover:text-ink hover:bg-surface-2/50'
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
              className={`btn-tactile min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-[4px] inline-flex items-center no-underline border ${
                isAdmin
                  ? 'bg-surface-2 border-line text-ink font-semibold'
                  : 'border-transparent text-ink-2 hover:text-ink hover:bg-surface-2/50'
              }`}
            >
              Admin
            </a>
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              className="btn-tactile min-h-[44px] sm:min-h-0 px-2.5 py-1.5 rounded-[4px] inline-flex items-center gap-1.5 bg-bg border border-line text-ink font-mono text-[12px] cursor-pointer hover:border-ink-2"
            >
              {theme === 'dark' ? (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <circle cx="8" cy="8" r="3.2" stroke="currentColor" strokeWidth="1.5" />
                  <path
                    d="M8 1.5V3M8 13V14.5M1.5 8H3M13 8H14.5M3.4 3.4L4.5 4.5M11.5 11.5L12.6 12.6M12.6 3.4L11.5 4.5M4.5 11.5L3.4 12.6"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                  />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M13.2 10.2A5.5 5.5 0 0 1 5.8 2.8a5.5 5.5 0 1 0 7.4 7.4Z"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
              <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
            {isAuthenticated && (
              <button
                type="button"
                onClick={handleLogout}
                className="btn-tactile min-h-[44px] sm:min-h-0 px-2 py-1.5 bg-transparent border-0 cursor-pointer text-[14px] text-ink-2 hover:text-ink underline"
              >
                Log out
              </button>
            )}
          </nav>
        </div>
      </header>

      <div className="relative z-10 max-w-[960px] mx-auto px-4 py-5 sm:py-7">
        {isAdmin && (
          <nav
            aria-label="Admin sections"
            className="flex flex-wrap items-center gap-2 border-b border-line pb-3 mb-6 text-[14px]"
          >
            {(
              [
                ['/admin', 'Catalogs'],
                ['/admin/brands', 'Brands'],
                ['/admin/synonyms', 'Synonyms'],
                ['/admin/prices', 'Prices'],
              ] as const
            ).map(([path, label]) => (
              <a
                key={path}
                href={path}
                onClick={(e) => {
                  e.preventDefault()
                  navigate(path)
                }}
                className={`btn-tactile min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-[4px] inline-flex items-center no-underline border ${
                  pathname === path
                    ? 'bg-surface border-line text-ink font-semibold'
                    : 'border-transparent text-ink-2 hover:text-ink hover:bg-surface/60'
                }`}
              >
                {label}
              </a>
            ))}
          </nav>
        )}

        <main>{children}</main>
      </div>
    </div>
  )
}
