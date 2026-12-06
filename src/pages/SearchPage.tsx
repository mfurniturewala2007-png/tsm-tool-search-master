import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { navigate } from '../lib/router'

type SearchMode = 'auto' | 'part' | 'name'

interface ScopeOption {
  catalogId: string
  catalogName: string
  year: number | null
  brandId: string
  brandName: string
}

interface PartHit {
  part_id: string
  part_no: string
  part_no_norm: string
  context: string
  page: number
  catalog_id: string
  catalog_name: string
  catalog_year: number | null
  brand_id: string
  brand_name: string
  file_url: string
}

interface NameHit {
  chunk_id: string
  catalog_id: string
  catalog_name: string
  catalog_year: number | null
  brand_id: string
  brand_name: string
  page: number
  part_nos: string[]
  short_title?: string
  size?: string
  snippet: string
  matched_via: { source: string; expanded: string } | null
  file_url: string
}

interface SearchResponse {
  mode_ran: 'part' | 'name'
  detected_brand?: string | null
  expanded_terms: string[]
  exact_hits: PartHit[]
  similar_hits: PartHit[]
  results: NameHit[]
  has_more: boolean
}

const STORAGE_SCOPE_KEY = 'tf_last_scope'
const STORAGE_MODE_KEY = 'tf_last_mode'

function renderHighlightedSnippet(snippet: string) {
  const parts = snippet.split(/(<mark>.*?<\/mark>)/gi)
  return parts.map((part, idx) => {
    const match = /^<mark>(.*)<\/mark>$/i.exec(part)
    if (match) {
      return (
        <mark key={idx} className="bg-accent-soft text-ink px-0.5 rounded-[2px]">
          {match[1]}
        </mark>
      )
    }
    return <Fragment key={idx}>{part}</Fragment>
  })
}

function formatCatalogPage(name: string, year: number | null, page: number): string {
  return year ? `${name} ${year}, p. ${page}` : `${name}, p. ${page}`
}

export function SearchPage() {
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  const [scopeOptions, setScopeOptions] = useState<ScopeOption[]>([])
  const [query, setQuery] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('q') ?? ''
  })
  const [scope, setScope] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('cat') ?? localStorage.getItem(STORAGE_SCOPE_KEY) ?? 'all'
  })
  const [mode, setMode] = useState<SearchMode>(() => {
    const params = new URLSearchParams(window.location.search)
    const urlMode = params.get('mode')
    if (urlMode === 'auto' || urlMode === 'part' || urlMode === 'name') return urlMode
    const saved = localStorage.getItem(STORAGE_MODE_KEY)
    if (saved === 'auto' || saved === 'part' || saved === 'name') return saved
    return 'auto'
  })

  const [submittedQuery, setSubmittedQuery] = useState('')
  const [excludedTerms, setExcludedTerms] = useState<string[]>([])
  const [searching, setSearching] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<SearchResponse | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [expandedDescIds, setExpandedDescIds] = useState<Set<string>>(new Set())

  function toggleDescription(id: string) {
    setExpandedDescIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // Load active & ready catalogs for scope dropdown
  useEffect(() => {
    async function loadScopes() {
      try {
        const resp = await fetch('/api/scopes')
        if (!resp.ok) return
        const json = (await resp.json()) as { scopes?: ScopeOption[] }
        setScopeOptions(json.scopes ?? [])
      } catch {
        // Ignore if backend env is not configured yet
      }
    }
    void loadScopes()
  }, [])

  // Keyboard shortcut: `/` focuses search
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== '/') return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      e.preventDefault()
      searchInputRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const runSearch = useCallback(
    async (opts: {
      q: string
      nextScope: string
      nextMode: SearchMode
      nextExcluded: string[]
      offset?: number
      append?: boolean
    }) => {
      const trimmed = opts.q.trim()
      if (!trimmed) {
        setData(null)
        setSubmittedQuery('')
        setError(null)
        return
      }

      if (opts.append) {
        setLoadingMore(true)
      } else {
        setSearching(true)
        setError(null)
        setExpandedDescIds(new Set())
      }

      localStorage.setItem(STORAGE_SCOPE_KEY, opts.nextScope)
      localStorage.setItem(STORAGE_MODE_KEY, opts.nextMode)

      const params = new URLSearchParams()
      params.set('q', trimmed)
      if (opts.nextScope !== 'all') params.set('cat', opts.nextScope)
      if (opts.nextMode !== 'auto') params.set('mode', opts.nextMode)
      const nextUrl = `/?${params.toString()}`
      if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
        window.history.replaceState({}, '', nextUrl)
      }

      try {
        const resp = await fetch('/api/search', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            query: trimmed,
            scope: opts.nextScope,
            mode: opts.nextMode,
            excluded_terms: opts.nextExcluded,
            limit: 20,
            offset: opts.offset ?? 0,
          }),
        })

        const json = (await resp.json()) as SearchResponse & { error?: string }
        if (!resp.ok) {
          throw new Error(json.error ?? `Search failed (${resp.status})`)
        }

        setSubmittedQuery(trimmed)
        if (opts.append && data) {
          setData({
            ...json,
            results: [...data.results, ...json.results],
          })
        } else {
          setData(json)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Search failed.')
      } finally {
        setSearching(false)
        setLoadingMore(false)
      }
    },
    [data],
  )

  // Auto-run if URL has ?q= on initial mount
  const didInitRef = useRef(false)
  useEffect(() => {
    if (didInitRef.current) return
    didInitRef.current = true
    const params = new URLSearchParams(window.location.search)
    const initialQ = params.get('q')?.trim()
    if (initialQ) {
      void runSearch({
        q: initialQ,
        nextScope: scope,
        nextMode: mode,
        nextExcluded: [],
      })
    }
  }, [mode, runSearch, scope])

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setExcludedTerms([])
    void runSearch({
      q: query,
      nextScope: scope,
      nextMode: mode,
      nextExcluded: [],
    })
  }

  function handleModeChange(nextMode: SearchMode) {
    setMode(nextMode)
    localStorage.setItem(STORAGE_MODE_KEY, nextMode)
    if (submittedQuery) {
      setExcludedTerms([])
      void runSearch({
        q: submittedQuery,
        nextScope: scope,
        nextMode,
        nextExcluded: [],
      })
    }
  }

  function handleRemoveExpansion(term: string) {
    const nextExcluded = [...excludedTerms, term]
    setExcludedTerms(nextExcluded)
    void runSearch({
      q: submittedQuery || query,
      nextScope: scope,
      nextMode: mode,
      nextExcluded,
    })
  }

  function copyPartNo(id: string, value: string) {
    void navigator.clipboard?.writeText(value)
    setCopiedId(id)
    window.setTimeout(() => {
      setCopiedId((curr) => (curr === id ? null : curr))
    }, 1500)
  }

  // Group scope options by brand
  const brandGroups = new Map<string, { brandName: string; items: ScopeOption[] }>()
  for (const opt of scopeOptions) {
    const existing = brandGroups.get(opt.brandId)
    if (existing) {
      existing.items.push(opt)
    } else {
      brandGroups.set(opt.brandId, { brandName: opt.brandName, items: [opt] })
    }
  }

  const distinctCatalogsInResults = data
    ? new Set(data.results.map((r) => r.catalog_id)).size
    : 0
  const distinctCatalogsInExact = data
    ? new Set(data.exact_hits.map((r) => r.catalog_id)).size
    : 0

  return (
    <section>
      <form
        onSubmit={handleSubmit}
        className="bg-surface border border-line rounded-[4px] p-4 sm:p-5 mb-[26px] sm:mb-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-end gap-3">
          <div className="flex-1">
            <label htmlFor="search-query" className="block text-[13px] font-semibold text-ink mb-1.5">
              Tool name or part number
            </label>
            <input
              ref={searchInputRef}
              id="search-query"
              type="search"
              placeholder="e.g. spanner 19mm or FRX1200"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full h-12 px-3.5 bg-bg text-ink border border-line rounded-[4px] text-[15px]"
            />
          </div>

          <div className="grid grid-cols-[1.618fr_1fr] sm:flex sm:items-end gap-2.5 sm:gap-3">
            <div className="sm:w-[250px]">
              <label htmlFor="search-scope" className="block text-[13px] font-semibold text-ink mb-1.5">
                Search in
              </label>
              <select
                id="search-scope"
                value={scope}
                onChange={(e) => setScope(e.target.value)}
                className="w-full h-12 px-3 bg-bg text-ink border border-line rounded-[4px] text-[15px]"
              >
                <option value="all">All catalogs</option>
                {Array.from(brandGroups.entries()).map(([brandId, group]) => (
                  <optgroup key={brandId} label={group.brandName}>
                    <option value={`brand:${brandId}`}>{group.brandName} (All)</option>
                    {group.items.map((item) => (
                      <option key={item.catalogId} value={`catalog:${item.catalogId}`}>
                        {group.brandName} &gt; {item.catalogName}
                        {item.year ? ` ${item.year}` : ''}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={searching}
              className="h-12 px-4 sm:px-6 bg-accent text-accent-text font-semibold text-[15px] rounded-[4px] border-0 cursor-pointer disabled:opacity-60 self-end"
            >
              Search
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3 mt-4 text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-ink-2 mr-1">Mode:</span>
            {(
              [
                ['auto', 'Auto'],
                ['part', 'Part number only'],
                ['name', 'Name only'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => handleModeChange(val)}
                className={`px-2.5 py-1 rounded-[4px] border cursor-pointer text-[13px] min-h-[44px] sm:min-h-0 ${
                  mode === val
                    ? 'border-accent bg-accent-soft text-ink font-semibold'
                    : 'border-line bg-bg text-ink-2 hover:text-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <span className="hidden sm:inline-flex items-center gap-1.5 text-[13px] text-ink-2">
            <span>Press</span>
            <kbd className="font-mono text-[12px] border border-line bg-bg px-1.5 py-0.5 rounded-[4px] text-ink">
              /
            </kbd>
            <span>to focus</span>
          </span>
        </div>
      </form>

      {!searching && !error && !data && (
        <div className="bg-surface border border-line rounded-[4px] p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 gap-[26px] sm:gap-6">
          <div>
            <h2 className="text-[13px] font-semibold text-ink-2 uppercase tracking-wide mb-2">
              Search by tool name
            </h2>
            <p className="text-[15px] leading-[1.618] sm:leading-[1.5] text-ink mb-3">
              Matches synonyms, regional trade names, and sizes across all active catalogs.
            </p>
            <div className="flex flex-wrap gap-2 text-[13px]">
              {['spanner 19mm', 'snapon ratchet 1/2', 'allen key'].map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => {
                    setQuery(ex)
                    void runSearch({
                      q: ex,
                      nextScope: scope,
                      nextMode: mode,
                      nextExcluded: [],
                    })
                  }}
                  className="min-h-[44px] sm:min-h-0 px-3 sm:px-2.5 py-1 bg-bg border border-line rounded-[4px] text-ink cursor-pointer"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>

          <div className="border-t border-line pt-[26px] sm:border-t-0 sm:pt-0 sm:border-l sm:border-line sm:pl-6">
            <h2 className="text-[13px] font-semibold text-ink-2 uppercase tracking-wide mb-2">
              Search by part number
            </h2>
            <p className="text-[15px] leading-[1.618] sm:leading-[1.5] text-ink mb-3">
              Strict exact lookup ignoring spaces and dashes. Shows every catalog and page hit.
            </p>
            <div className="flex flex-wrap gap-2 text-[13px]">
              {['FRX1200', 'SOEXM-710'].map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => {
                    setQuery(ex)
                    void runSearch({
                      q: ex,
                      nextScope: scope,
                      nextMode: mode,
                      nextExcluded: [],
                    })
                  }}
                  className="part-no min-h-[44px] sm:min-h-0 px-3 sm:px-2.5 py-1 bg-bg border border-line rounded-[4px] text-ink cursor-pointer"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {searching && <p className="text-[15px] text-ink-2 my-4">Searching...</p>}

      {error && (
        <div role="alert" className="my-4 flex items-center gap-4 text-[13px] text-bad">
          <span>{error}</span>
          <button
            type="button"
            onClick={() =>
              void runSearch({
                q: submittedQuery || query,
                nextScope: scope,
                nextMode: mode,
                nextExcluded: excludedTerms,
              })
            }
            className="h-10 px-3 bg-surface text-ink border border-line rounded-[4px] cursor-pointer text-[13px]"
          >
            Try again
          </button>
        </div>
      )}

      {!searching && !error && data && (
        <div>
          {data.mode_ran === 'part' ? (
            <div>
              <p className="text-[13px] text-ink-2 mb-4">
                Searched as part number (exact).{' '}
                <button
                  type="button"
                  onClick={() => handleModeChange('name')}
                  className="bg-transparent border-0 p-0 text-ink underline cursor-pointer text-[13px]"
                >
                  Search as name instead
                </button>
              </p>

              {data.exact_hits.length > 0 ? (
                <div className="mb-8">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                    <h2 className="text-[15px] font-semibold text-ink">Exact match</h2>
                    {data.exact_hits.length >= 2 && (
                      <p className="text-[13px] text-ink-2">
                        {data.exact_hits.length} places in {distinctCatalogsInExact}{' '}
                        {distinctCatalogsInExact === 1 ? 'catalog' : 'catalogs'}
                      </p>
                    )}
                  </div>

                  <PartHitsTable
                    hits={data.exact_hits}
                    copiedId={copiedId}
                    onCopy={copyPartNo}
                  />
                </div>
              ) : (
                <div className="mb-6">
                  <p className="text-[15px] text-ink mb-4">
                    No exact match for &ldquo;{submittedQuery}&rdquo;.
                  </p>

                  {data.similar_hits.length > 0 && (
                    <div>
                      <h2 className="text-[15px] font-semibold text-ink mb-2">
                        Similar part numbers (not exact)
                      </h2>
                      <PartHitsTable
                        hits={data.similar_hits}
                        copiedId={copiedId}
                        onCopy={copyPartNo}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div>
              {(data.detected_brand || data.expanded_terms.length > 0) && (
                <div className="text-[13px] text-ink-2 mb-3 flex flex-wrap items-center gap-3">
                  {data.detected_brand && <span>Brand filter: {data.detected_brand}</span>}
                  {data.expanded_terms.length > 0 && (
                    <span className="flex flex-wrap items-center gap-2">
                      <span>Also searched:</span>
                      {data.expanded_terms.map((term) => (
                        <span
                          key={term}
                          className="inline-flex items-center gap-1 border border-line bg-surface rounded-[4px] px-2 py-0.5 text-ink"
                        >
                          <span>{term}</span>
                          <button
                            type="button"
                            aria-label={`Remove ${term}`}
                            onClick={() => handleRemoveExpansion(term)}
                            className="bg-transparent border-0 p-0 text-ink-2 hover:text-ink cursor-pointer font-semibold"
                          >
                            x
                          </button>
                        </span>
                      ))}
                    </span>
                  )}
                </div>
              )}

              {data.results.length === 0 ? (
                <p className="text-[15px] text-ink my-4">
                  No match for &ldquo;{submittedQuery}&rdquo;. Try a shorter name, a part number, or
                  add a synonym in{' '}
                  <a
                    href="/admin/synonyms"
                    onClick={(e) => {
                      e.preventDefault()
                      navigate('/admin/synonyms')
                    }}
                    className="text-ink underline"
                  >
                    Admin
                  </a>
                  .
                </p>
              ) : (
                <div>
                  <p className="text-[13px] text-ink-2 mb-2">
                    {data.results.length} {data.results.length === 1 ? 'result' : 'results'} in{' '}
                    {distinctCatalogsInResults}{' '}
                    {distinctCatalogsInResults === 1 ? 'catalog' : 'catalogs'}
                  </p>

                  {/* Desktop table */}
                  <div className="hidden sm:block bg-surface border border-line rounded-[4px] overflow-x-auto">
                    <table className="w-full border-collapse text-left">
                      <thead>
                        <tr className="bg-bg border-b border-line text-[13px] text-ink-2">
                          <th className="py-2 px-3 font-semibold">Part no.</th>
                          <th className="py-2 px-3 font-semibold">Tool</th>
                          <th className="py-2 px-3 font-semibold">Size</th>
                          <th className="py-2 px-3 font-semibold">Brand</th>
                          <th className="py-2 px-3 font-semibold">Catalog</th>
                          <th className="py-2 px-3 font-semibold">Link</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.results.map((hit) => {
                          const primaryPart = hit.part_nos[0] ?? ''
                          const isExpanded = expandedDescIds.has(hit.chunk_id)
                          return (
                            <tr
                              key={hit.chunk_id}
                              className="border-b border-line last:border-b-0 min-h-[44px]"
                            >
                              <td className="py-2.5 px-3 align-top">
                                {primaryPart ? (
                                  <button
                                    type="button"
                                    onClick={() => copyPartNo(hit.chunk_id, primaryPart)}
                                    title="Click to copy part number"
                                    className="part-no bg-transparent border-0 p-0 text-ink font-semibold cursor-pointer text-[13px]"
                                  >
                                    {copiedId === hit.chunk_id ? 'Copied' : primaryPart}
                                  </button>
                                ) : (
                                  <span className="text-[13px] text-ink-2">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 align-top">
                                <div className="text-[15px] text-ink font-semibold">
                                  {hit.short_title || 'Tool entry'}
                                </div>
                                <div className="flex flex-wrap items-center gap-3 mt-1 text-[13px]">
                                  <button
                                    type="button"
                                    onClick={() => toggleDescription(hit.chunk_id)}
                                    className="bg-transparent border-0 p-0 text-ink-2 hover:text-ink underline cursor-pointer"
                                  >
                                    {isExpanded ? 'Hide description' : 'More description'}
                                  </button>
                                  {hit.matched_via && (
                                    <span className="text-ink-2">
                                      Matched &ldquo;{hit.matched_via.expanded}&rdquo; for &ldquo;
                                      {hit.matched_via.source}&rdquo;
                                    </span>
                                  )}
                                </div>
                                {isExpanded && (
                                  <div className="mt-2 pt-2 border-t border-line text-[13px] text-ink-2">
                                    {renderHighlightedSnippet(hit.snippet)}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 align-top whitespace-nowrap text-[13px] font-mono text-ink">
                                {hit.size || '—'}
                              </td>
                              <td className="py-2.5 px-3 align-top whitespace-nowrap text-[13px]">
                                {hit.brand_name}
                              </td>
                              <td className="py-2.5 px-3 align-top whitespace-nowrap text-[13px] text-ink-2">
                                {formatCatalogPage(hit.catalog_name, hit.catalog_year, hit.page)}
                              </td>
                              <td className="py-2.5 px-3 align-top whitespace-nowrap text-[13px]">
                                <a
                                  href={`${hit.file_url}#page=${hit.page}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-ink underline"
                                >
                                  Open page
                                </a>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile stacked rows */}
                  <div className="sm:hidden bg-surface border border-line rounded-[4px]">
                    {data.results.map((hit) => {
                      const primaryPart = hit.part_nos[0] ?? ''
                      const isExpanded = expandedDescIds.has(hit.chunk_id)
                      return (
                        <div
                          key={hit.chunk_id}
                          className="p-4 border-b border-line last:border-b-0"
                        >
                          <div className="grid grid-cols-[1.618fr_1fr] items-center gap-2 mb-1">
                            {primaryPart ? (
                              <button
                                type="button"
                                onClick={() => copyPartNo(hit.chunk_id, primaryPart)}
                                className="part-no text-left min-h-[44px] bg-transparent border-0 p-0 text-ink cursor-pointer text-[13px] font-semibold"
                              >
                                {copiedId === hit.chunk_id ? 'Copied' : primaryPart}
                              </button>
                            ) : (
                              <span className="text-[13px] text-ink-2">—</span>
                            )}
                            <span className="text-right text-[13px] text-ink-2">
                              {hit.size ? `${hit.size} · ` : ''}
                              {hit.brand_name}
                            </span>
                          </div>
                          <div className="text-[15px] font-semibold text-ink mb-1 leading-[1.618]">
                            {hit.short_title || 'Tool entry'}
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleDescription(hit.chunk_id)}
                            className="min-h-[44px] bg-transparent border-0 p-0 text-[13px] text-ink-2 underline cursor-pointer"
                          >
                            {isExpanded ? 'Hide description' : 'More description'}
                          </button>
                          {isExpanded && (
                            <div className="text-[13px] leading-[1.618] text-ink-2 mb-2 pt-2 border-t border-line">
                              {renderHighlightedSnippet(hit.snippet)}
                              {hit.matched_via && (
                                <div className="mt-1">
                                  Matched &ldquo;{hit.matched_via.expanded}&rdquo; for &ldquo;
                                  {hit.matched_via.source}&rdquo;
                                </div>
                              )}
                            </div>
                          )}
                          <div className="flex items-center justify-between text-[13px]">
                            <span className="text-ink-2">
                              {formatCatalogPage(hit.catalog_name, hit.catalog_year, hit.page)}
                            </span>
                            <a
                              href={`${hit.file_url}#page=${hit.page}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-ink underline min-h-[44px] inline-flex items-center"
                            >
                              Open page
                            </a>
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {data.has_more && (
                    <div className="mt-4">
                      <button
                        type="button"
                        disabled={loadingMore}
                        onClick={() =>
                          void runSearch({
                            q: submittedQuery,
                            nextScope: scope,
                            nextMode: mode,
                            nextExcluded: excludedTerms,
                            offset: data.results.length,
                            append: true,
                          })
                        }
                        className="h-10 px-4 bg-surface text-ink border border-line rounded-[4px] text-[15px] cursor-pointer"
                      >
                        {loadingMore ? 'Searching...' : 'Show more'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function PartHitsTable({
  hits,
  copiedId,
  onCopy,
}: {
  hits: PartHit[]
  copiedId: string | null
  onCopy: (id: string, value: string) => void
}) {
  return (
    <>
      <div className="hidden sm:block bg-surface border border-line rounded-[4px] overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-line text-[13px] text-ink-2">
              <th className="py-2 px-3 font-semibold">Part no.</th>
              <th className="py-2 px-3 font-semibold">Context</th>
              <th className="py-2 px-3 font-semibold">Brand</th>
              <th className="py-2 px-3 font-semibold">Catalog</th>
              <th className="py-2 px-3 font-semibold">Link</th>
            </tr>
          </thead>
          <tbody>
            {hits.map((hit) => (
              <tr key={hit.part_id} className="border-b border-line last:border-b-0 min-h-[44px]">
                <td className="py-2 px-3 align-top">
                  <button
                    type="button"
                    onClick={() => onCopy(hit.part_id, hit.part_no)}
                    title="Click to copy part number"
                    className="part-no bg-transparent border-0 p-0 text-ink font-semibold cursor-pointer text-[13px]"
                  >
                    {copiedId === hit.part_id ? 'Copied' : hit.part_no}
                  </button>
                </td>
                <td className="py-2 px-3 align-top text-[15px] text-ink">{hit.context}</td>
                <td className="py-2 px-3 align-top whitespace-nowrap text-[13px]">
                  {hit.brand_name}
                </td>
                <td className="py-2 px-3 align-top whitespace-nowrap text-[13px] text-ink-2">
                  {formatCatalogPage(hit.catalog_name, hit.catalog_year, hit.page)}
                </td>
                <td className="py-2 px-3 align-top whitespace-nowrap text-[13px]">
                  <a
                    href={`${hit.file_url}#page=${hit.page}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-ink underline"
                  >
                    Open page
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="sm:hidden bg-surface border border-line rounded-[4px]">
        {hits.map((hit) => (
          <div key={hit.part_id} className="p-3 border-b border-line last:border-b-0">
            <div className="flex items-center justify-between gap-2 mb-1">
              <button
                type="button"
                onClick={() => onCopy(hit.part_id, hit.part_no)}
                className="part-no min-h-[44px] bg-transparent border-0 p-0 text-ink font-semibold cursor-pointer text-[13px]"
              >
                {copiedId === hit.part_id ? 'Copied' : hit.part_no}
              </button>
              <span className="text-[13px] text-ink-2">{hit.brand_name}</span>
            </div>
            <p className="text-[15px] text-ink mb-2">{hit.context}</p>
            <div className="flex items-center justify-between text-[13px]">
              <span className="text-ink-2">
                {formatCatalogPage(hit.catalog_name, hit.catalog_year, hit.page)}
              </span>
              <a
                href={`${hit.file_url}#page=${hit.page}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-ink underline min-h-[44px] inline-flex items-center"
              >
                Open page
              </a>
            </div>
          </div>
        ))}
      </div>
    </>
  )
}
