import { useEffect, useState } from 'react'

export type AppRoute = '/login' | '/' | '/admin' | '/admin/brands' | '/admin/synonyms'

export function navigate(to: string) {
  const url = new URL(to, window.location.origin)
  const target = `${url.pathname}${url.search}`
  if (`${window.location.pathname}${window.location.search}` === target) return
  window.history.pushState({}, '', target)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

export function usePathname(): string {
  const [pathname, setPathname] = useState(() => window.location.pathname)

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  return pathname
}
