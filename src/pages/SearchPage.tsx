import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { navigate } from '../lib/router'

type SearchMode = 'auto' | 'part' | 'name'

interface ScopeOption {
  catalogId: string
  catalogName: string
  year: number | null
  brandId: string
  brandName: string
}

interface PriceInfo {
  mrp: number | null
  discount_pct: number | null
  dealer_price: number | null
  currency: string
  source_file: string | null
}

interface PriceListHit extends PriceInfo {
  part_no: string
  part_no_norm: string
  brand_id: string
  brand_name: string
  description: string | null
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
  price?: PriceInfo | null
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
  prices_by_part?: Record<string, PriceInfo>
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
  price_hits?: PriceListHit[]
  price_similar_hits?: PriceListHit[]
  similar_hits: PartHit[]
  results: NameHit[]
  has_more: boolean
}

interface VariantItem {
  id: string
  partNo: string
  size: string
  desc: string
  price?: PriceInfo | null
  matched: boolean
}

interface GroupedResult {
  key: string
  brandName: string
  catalogId: string
  catalogName: string
  catalogYear: number | null
  page: number
  title: string
  description: string
  fileUrl: string
  matchedVia: { source: string; expanded: string } | null
  variants: VariantItem[]
}

const STORAGE_SCOPE_KEY = 'tf_last_scope'
const STORAGE_MODE_KEY = 'tf_last_mode'
const STORAGE_RECENT_KEY = 'tf_recent_searches'

interface BrandOption {
  id: string
  name: string
}

function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_RECENT_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string').slice(0, 5)
      : []
  } catch {
    return []
  }
}

function saveRecentSearch(q: string): string[] {
  const trimmed = q.trim()
  if (!trimmed) return loadRecentSearches()
  const existing = loadRecentSearches().filter(
    (item) => item.toLowerCase() !== trimmed.toLowerCase(),
  )
  const next = [trimmed, ...existing].slice(0, 5)
  try {
    localStorage.setItem(STORAGE_RECENT_KEY, JSON.stringify(next))
  } catch {
    // ignore storage errors
  }
  return next
}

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

function formatMetaLine(brand: string, catalog: string, year: number | null, page: number): string {
  const catLabel = year ? `${catalog} ${year}` : catalog
  return `${brand} · ${catLabel} · p. ${page}`
}

function formatSingleMoney(n: number | null | undefined, currency = 'INR'): string {
  if (n === null || n === undefined) return '—'
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: currency || 'INR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n)
  } catch {
    return `${currency || 'INR'} ${n.toFixed(2)}`
  }
}

function formatPriceLabel(price: PriceInfo | null | undefined): string {
  if (!price) return ''
  const finalStr = price.dealer_price !== null ? formatSingleMoney(price.dealer_price, price.currency) : null
  const mrpStr = price.mrp !== null ? formatSingleMoney(price.mrp, price.currency) : null
  if (finalStr && mrpStr && price.dealer_price !== price.mrp) {
    return `${finalStr} (MRP ${mrpStr})`
  }
  return finalStr || mrpStr || ''
}

function groupNameHits(hits: NameHit[], query: string): GroupedResult[] {
  const queryTokens = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2)

  const groups = new Map<string, GroupedResult>()

  for (const hit of hits) {
    const title = hit.short_title || 'Tool entry'
    const key = `${hit.catalog_id}::${hit.page}::${title.toLowerCase()}`
    const existing = groups.get(key)

    const variantsToAdd: VariantItem[] =
      hit.part_nos.length > 0
        ? hit.part_nos.map((p, idx) => {
            const pNorm = p.toLowerCase().replace(/[\s-]+/g, '')
            const sNorm = (hit.size ?? '').toLowerCase().replace(/\s+/g, '')
            const matched = queryTokens.some((t) => {
              const tNorm = t.replace(/[\s-]+/g, '')
              return pNorm.includes(tNorm) || sNorm.includes(tNorm)
            })
            return {
              id: `${hit.chunk_id}-${idx}`,
              partNo: p,
              size: hit.size || '—',
              desc: title,
              price: hit.prices_by_part?.[p] ?? null,
              matched,
            }
          })
        : []

    if (existing) {
      for (const v of variantsToAdd) {
        if (!existing.variants.some((ev) => ev.partNo === v.partNo)) {
          existing.variants.push(v)
        }
      }
      if (!existing.matchedVia && hit.matched_via) {
        existing.matchedVia = hit.matched_via
      }
    } else {
      groups.set(key, {
        key,
        brandName: hit.brand_name,
        catalogId: hit.catalog_id,
        catalogName: hit.catalog_name,
        catalogYear: hit.catalog_year,
        page: hit.page,
        title,
        description: hit.snippet,
        fileUrl: hit.file_url,
        matchedVia: hit.matched_via,
        variants: variantsToAdd,
      })
    }
  }

  return Array.from(groups.values()).map((g) => ({
    ...g,
    variants: [...g.variants].sort((a, b) => Number(b.matched) - Number(a.matched)),
  }))
}

export function SearchPage() {
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  const [scopeOptions, setScopeOptions] = useState<ScopeOption[]>([])
  const [brands, setBrands] = useState<BrandOption[]>([])
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches())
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

  const [inputFocused, setInputFocused] = useState(false)
  const [submittedQuery, setSubmittedQuery] = useState('')
  const [excludedTerms, setExcludedTerms] = useState<string[]>([])
  const [searching, setSearching] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<SearchResponse | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [expandedVariantGroups, setExpandedVariantGroups] = useState<Set<string>>(new Set())

  useEffect(() => {
    async function loadScopes() {
      try {
        const resp = await fetch('/api/scopes')
        if (!resp.ok) return
        const json = (await resp.json()) as {
          scopes?: ScopeOption[]
          brands?: BrandOption[]
        }
        setScopeOptions(json.scopes ?? [])
        setBrands(json.brands ?? [])
      } catch {
        // Ignore if backend env is not configured yet
      }
    }
    void loadScopes()
  }, [])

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
        setExpandedVariantGroups(new Set())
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
          headers: { 'Content-Type': 'application/json' },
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
        if (!opts.append) {
          setRecentSearches(saveRecentSearch(trimmed))
        }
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

  function handleScopeChange(nextScope: string) {
    setScope(nextScope)
    localStorage.setItem(STORAGE_SCOPE_KEY, nextScope)
    if (submittedQuery) {
      void runSearch({
        q: submittedQuery,
        nextScope,
        nextMode: mode,
        nextExcluded: excludedTerms,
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

  function toggleVariants(key: string) {
    setExpandedVariantGroups((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const brandGroups = new Map<string, { brandName: string; items: ScopeOption[] }>()
  for (const opt of scopeOptions) {
    const existing = brandGroups.get(opt.brandId)
    if (existing) {
      existing.items.push(opt)
    } else {
      brandGroups.set(opt.brandId, { brandName: opt.brandName, items: [opt] })
    }
  }

  const groupedResults = useMemo(() => {
    if (!data || data.mode_ran !== 'name') return []
    return groupNameHits(data.results, submittedQuery)
  }, [data, submittedQuery])

  const hasSearched = Boolean(searching || error || data)
  const distinctCatalogsInResults = data
    ? new Set(data.results.map((r) => r.catalog_id)).size
    : 0
  const distinctCatalogsInExact = data
    ? new Set(data.exact_hits.map((r) => r.catalog_id)).size
    : 0

  return (
    <section
      className={
        hasSearched
          ? 'max-w-[960px]'
          : 'max-w-[760px] mx-auto pt-[10vh] sm:pt-[14vh]'
      }
    >
      {!hasSearched && (
        <div className="mb-5">
          <h1 className="font-display font-bold text-[26px] sm:text-[30px] tracking-tight text-ink leading-tight mb-1">
            Look up any tool or part number
          </h1>
          <p className="text-[14px] text-ink-2">
            Search across your uploaded price lists and brand catalogs in one place.
          </p>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className={`bg-surface border border-line border-t-2 border-t-accent rounded-[4px] p-4 sm:p-5 mb-5 ${
          hasSearched ? 'sticky top-2 z-10 sm:static' : ''
        }`}
      >
        <label htmlFor="search-query" className="sr-only">
          Tool name or part number
        </label>

        <div className="flex items-center gap-2.5">
          <div className="relative flex-1">
            <input
              ref={searchInputRef}
              id="search-query"
              type="text"
              placeholder="Tool name or part number"
              value={query}
              onFocus={() => setInputFocused(true)}
              onBlur={() => setInputFocused(false)}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full h-12 pl-3.5 pr-10 bg-bg text-ink border border-line rounded-[4px] text-[15px] font-mono placeholder:font-sans transition-colors duration-150"
            />

            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setQuery('')
                  searchInputRef.current?.focus()
                }}
                className="btn-tactile absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] bg-transparent border-0 text-ink-2 hover:text-ink cursor-pointer text-[15px]"
              >
                x
              </button>
            ) : (
              !inputFocused && (
                <kbd
                  aria-hidden="true"
                  className="hidden sm:inline-flex items-center justify-center absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[12px] text-ink-2 border border-line bg-surface-2 px-1.5 py-0.5 rounded-[4px]"
                >
                  /
                </kbd>
              )
            )}
          </div>

          <button
            type="submit"
            disabled={searching}
            className="btn-tactile h-12 px-5 sm:px-6 bg-accent text-accent-text font-display font-bold text-[15px] rounded-[4px] border-0 cursor-pointer disabled:opacity-60 shrink-0"
          >
            Search
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 mt-3 pt-3 border-t border-line text-[13px] text-ink-2">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-0">
              <span>In:</span>
              <select
                aria-label="Search in"
                value={scope}
                onChange={(e) => handleScopeChange(e.target.value)}
                className="bg-transparent text-ink border border-transparent hover:border-line focus:border-line rounded-[4px] py-1 px-1.5 text-[13px] cursor-pointer"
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
                {brands
                  .filter((b) => !brandGroups.has(b.id))
                  .map((b) => (
                    <option key={b.id} value={`brand:${b.id}`}>
                      {b.name} (Price list)
                    </option>
                  ))}
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-0">
              <span>Mode:</span>
              <select
                aria-label="Search mode"
                value={mode}
                onChange={(e) => handleModeChange(e.target.value as SearchMode)}
                className="bg-transparent text-ink border border-transparent hover:border-line focus:border-line rounded-[4px] py-1 px-1.5 text-[13px] cursor-pointer"
              >
                <option value="auto">Auto</option>
                <option value="part">Part number only</option>
                <option value="name">Name only</option>
              </select>
            </label>
          </div>

          {brands.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleScopeChange('all')}
                className={`btn-tactile px-2.5 py-1 rounded-[4px] border font-mono text-[12px] cursor-pointer min-h-[36px] sm:min-h-0 ${
                  scope === 'all'
                    ? 'bg-surface-2 border-ink-2 text-ink font-semibold'
                    : 'bg-bg border-line text-ink-2 hover:text-ink'
                }`}
              >
                All
              </button>
              {brands.map((b) => {
                const isSelected = scope === `brand:${b.id}`
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => handleScopeChange(isSelected ? 'all' : `brand:${b.id}`)}
                    className={`btn-tactile px-2.5 py-1 rounded-[4px] border font-mono text-[12px] cursor-pointer min-h-[36px] sm:min-h-0 ${
                      isSelected
                        ? 'bg-accent-soft border-accent text-ink font-semibold'
                        : 'bg-bg border-line text-ink-2 hover:text-ink'
                    }`}
                  >
                    {b.name}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </form>

      {!hasSearched && recentSearches.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-[12px] font-mono text-ink-2">
          <span>Recent:</span>
          {recentSearches.map((term) => (
            <button
              key={term}
              type="button"
              onClick={() => {
                setQuery(term)
                void runSearch({
                  q: term,
                  nextScope: scope,
                  nextMode: mode,
                  nextExcluded: [],
                })
              }}
              className="btn-tactile px-2.5 py-1 bg-surface border border-line rounded-[4px] text-ink hover:border-ink-2 cursor-pointer min-h-[36px] sm:min-h-0"
            >
              {term}
            </button>
          ))}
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
                <div>
                  <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                    <h2 className="text-[13px] font-semibold text-ink-2">Exact match</h2>
                    {data.exact_hits.length >= 2 && (
                      <p className="text-[13px] text-ink-2">
                        {data.exact_hits.length} places in {distinctCatalogsInExact}{' '}
                        {distinctCatalogsInExact === 1 ? 'catalog' : 'catalogs'}
                      </p>
                    )}
                  </div>

                  <PartHitsBlocks
                    hits={data.exact_hits}
                    copiedId={copiedId}
                    onCopy={copyPartNo}
                  />
                </div>
              ) : (
                <div>
                  {(data.price_hits?.length ?? 0) > 0 ? (
                    <div className="mb-6">
                      <h2 className="text-[13px] font-semibold text-ink-2 mb-2">
                        Price list match ({data.price_hits!.length})
                      </h2>
                      <PriceListTable
                        rows={data.price_hits!}
                        copiedId={copiedId}
                        onCopy={copyPartNo}
                      />
                    </div>
                  ) : (
                    <p className="text-[15px] text-ink mb-6">
                      No exact match for &ldquo;{submittedQuery}&rdquo;.
                    </p>
                  )}

                  {(data.price_similar_hits?.length ?? 0) > 0 && (
                    <div className="mb-6">
                      <h2 className="text-[13px] font-semibold text-ink-2 mb-2">
                        Matching part numbers in price lists ({data.price_similar_hits!.length})
                      </h2>
                      <PriceListTable
                        rows={data.price_similar_hits!}
                        copiedId={copiedId}
                        onCopy={copyPartNo}
                      />
                    </div>
                  )}

                  {data.similar_hits.length > 0 && (
                    <div>
                      <h2 className="text-[13px] font-semibold text-ink-2 mb-2">
                        Similar part numbers (not exact)
                      </h2>
                      <PartHitsBlocks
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
                  {data.detected_brand && <span>Brand: {data.detected_brand}</span>}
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

              {groupedResults.length === 0 && (data.price_hits?.length ?? 0) === 0 ? (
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
                  {(data.price_hits?.length ?? 0) > 0 && (
                    <div className="mb-6">
                      <h2 className="text-[13px] font-semibold text-ink-2 mb-2">
                        Price list matches ({data.price_hits!.length})
                      </h2>
                      <PriceListTable
                        rows={data.price_hits!}
                        copiedId={copiedId}
                        onCopy={copyPartNo}
                      />
                    </div>
                  )}

                  {groupedResults.length > 0 && (
                    <p className="text-[13px] text-ink-2 mb-2">
                      {groupedResults.length} {groupedResults.length === 1 ? 'result' : 'results'} in{' '}
                      {distinctCatalogsInResults}{' '}
                      {distinctCatalogsInResults === 1 ? 'catalog' : 'catalogs'}
                    </p>
                  )}

                  <div className="space-y-4">
                    {groupedResults.map((group) => {
                      const isExpanded = expandedVariantGroups.has(group.key)
                      const visibleVariants = isExpanded
                        ? group.variants
                        : group.variants.slice(0, 3)
                      const hiddenCount = group.variants.length - 3

                      return (
                        <article
                          key={group.key}
                          className="bg-surface border border-line rounded-[4px] p-4 sm:p-5"
                        >
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                              <span className="font-mono text-[12px] text-ink-2">
                                {formatMetaLine(
                                  group.brandName,
                                  group.catalogName,
                                  group.catalogYear,
                                  group.page,
                                )}
                              </span>
                              <a
                                href={`${group.fileUrl}#page=${group.page}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[12px] font-mono text-ink-2 hover:text-ink border border-line bg-bg px-2 py-0.5 rounded-[4px] no-underline"
                              >
                                Open p. {group.page}
                              </a>
                            </div>

                            <h2 className="text-[17px] font-semibold mb-1">
                              <a
                                href={`${group.fileUrl}#page=${group.page}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-ink no-underline hover:underline focus-visible:underline"
                              >
                                {group.title}
                              </a>
                            </h2>

                            <p className="text-[14px] text-ink-2 line-clamp-2 mb-3">
                              {renderHighlightedSnippet(group.description)}
                            </p>

                            {group.variants.length > 0 && (
                              <div className="hidden sm:block mb-2 border border-line rounded-[4px] bg-bg overflow-hidden">
                                <div className="grid grid-cols-[150px_95px_130px_1fr] gap-3 px-2.5 py-1 border-b border-line text-[11px] font-mono uppercase tracking-wider text-ink-2">
                                  <span>Part No.</span>
                                  <span>Size</span>
                                  <span>Price</span>
                                  <span>Item</span>
                                </div>
                                {visibleVariants.map((v) => {
                                  const priceStr = formatPriceLabel(v.price)
                                  return (
                                    <div
                                      key={v.id}
                                      className={`grid grid-cols-[150px_95px_130px_1fr] gap-3 items-baseline py-1.5 px-2.5 text-[13px] font-mono border-b border-line last:border-b-0 ${
                                        v.matched ? 'bg-accent-soft border-l-2 border-accent' : ''
                                      }`}
                                    >
                                      <button
                                        type="button"
                                        onClick={() => copyPartNo(v.id, v.partNo)}
                                        title="Click to copy part number"
                                        className="part-no text-left bg-transparent border-0 p-0 text-ink font-semibold cursor-pointer"
                                      >
                                        {copiedId === v.id ? 'Copied' : v.partNo}
                                      </button>
                                      <span className="text-ink">{v.size}</span>
                                      <span className="text-ok font-semibold truncate">
                                        {priceStr || '—'}
                                      </span>
                                      <span className="font-sans text-ink-2 truncate">{v.desc}</span>
                                    </div>
                                  )
                                })}
                              </div>
                            )}
                            {group.variants.length > 0 && hiddenCount > 0 && !isExpanded && (
                              <button
                                type="button"
                                onClick={() => toggleVariants(group.key)}
                                className="hidden sm:inline-block mt-1 bg-transparent border-0 p-0 text-[13px] text-ink-2 hover:text-ink underline cursor-pointer"
                              >
                                +{hiddenCount} more {hiddenCount === 1 ? 'size' : 'sizes'}
                              </button>
                            )}

                            {group.matchedVia && (
                              <p className="text-[13px] text-ink-2 mt-1 hidden sm:block">
                                Matched &ldquo;{group.matchedVia.expanded}&rdquo; for &ldquo;
                                {group.matchedVia.source}&rdquo;
                              </p>
                            )}
                          </div>

                          {/* Mobile full-width variants below picture + title */}
                          {group.variants.length > 0 && (
                            <div className="sm:hidden mt-3">
                              {visibleVariants.map((v) => {
                                const priceStr = formatPriceLabel(v.price)
                                return (
                                  <div
                                    key={v.id}
                                    className={`py-2 px-2 text-[13px] ${
                                      v.matched ? 'bg-accent-soft border-l-2 border-accent' : ''
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2 font-mono">
                                      <button
                                        type="button"
                                        onClick={() => copyPartNo(v.id, v.partNo)}
                                        className="part-no min-h-[44px] bg-transparent border-0 p-0 text-ink font-semibold cursor-pointer"
                                      >
                                        {copiedId === v.id ? 'Copied' : v.partNo}
                                      </button>
                                      <span className="text-ink">
                                        {v.size}
                                        {priceStr ? ` · ${priceStr}` : ''}
                                      </span>
                                    </div>
                                    <div className="text-ink-2 truncate">{v.desc}</div>
                                  </div>
                                )
                              })}
                              {hiddenCount > 0 && !isExpanded && (
                                <button
                                  type="button"
                                  onClick={() => toggleVariants(group.key)}
                                  className="mt-1 min-h-[44px] bg-transparent border-0 p-0 text-[13px] text-ink-2 hover:text-ink underline cursor-pointer"
                                >
                                  +{hiddenCount} more {hiddenCount === 1 ? 'size' : 'sizes'}
                                </button>
                              )}
                            </div>
                          )}

                          {group.matchedVia && (
                            <p className="sm:hidden text-[13px] text-ink-2 mt-1">
                              Matched &ldquo;{group.matchedVia.expanded}&rdquo; for &ldquo;
                              {group.matchedVia.source}&rdquo;
                            </p>
                          )}
                        </article>
                      )
                    })}
                  </div>

                  {data.has_more && (
                    <div className="mt-6">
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

function PriceListTable({
  rows,
  copiedId,
  onCopy,
}: {
  rows: PriceListHit[]
  copiedId: string | null
  onCopy: (id: string, value: string) => void
}) {
  return (
    <>
      <div className="hidden sm:block bg-surface border border-line rounded-[4px] overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="bg-surface-2 border-b border-line text-[11px] font-mono uppercase tracking-wider text-ink-2">
              <th className="py-2.5 px-3 font-semibold">Part No.</th>
              <th className="py-2.5 px-3 font-semibold">Brand</th>
              <th className="py-2.5 px-3 font-semibold">Description</th>
              <th className="py-2.5 px-3 font-semibold text-right">MRP</th>
              <th className="py-2.5 px-3 font-semibold text-right">Disc %</th>
              <th className="py-2.5 px-3 font-semibold text-right">Final Price</th>
              <th className="py-2.5 px-3 font-semibold">Price List</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((ph, idx) => {
              const rowKey = `pl-${ph.brand_id}-${ph.part_no_norm}-${idx}`
              const priceKey = `plp-${ph.brand_id}-${ph.part_no_norm}-${idx}`
              const finalFormatted = formatSingleMoney(ph.dealer_price, ph.currency)
              return (
                <tr
                  key={rowKey}
                  style={{ animationDelay: `${Math.min(idx, 10) * 18}ms` }}
                  className="animate-row-enter border-b border-line last:border-b-0 min-h-[44px] hover:bg-surface-2/50 transition-colors duration-100"
                >
                  <td className="py-2.5 px-3 align-top">
                    <button
                      type="button"
                      onClick={() => onCopy(rowKey, ph.part_no)}
                      title="Click to copy part number"
                      className="btn-tactile part-no bg-transparent border-0 p-0 text-ink font-semibold cursor-pointer text-[13px] hover:underline"
                    >
                      {copiedId === rowKey ? 'Copied' : ph.part_no}
                    </button>
                  </td>
                  <td className="py-2.5 px-3 align-top font-mono text-[12px] text-ink-2 whitespace-nowrap">
                    {ph.brand_name}
                  </td>
                  <td className="py-2.5 px-3 align-top text-[14px] text-ink">
                    {ph.description || '—'}
                  </td>
                  <td className="py-2.5 px-3 align-top text-right font-mono text-[13px] text-ink-2 whitespace-nowrap">
                    {formatSingleMoney(ph.mrp, ph.currency)}
                  </td>
                  <td className="py-2.5 px-3 align-top text-right font-mono text-[13px] text-ink-2 whitespace-nowrap">
                    {ph.discount_pct !== null ? `${ph.discount_pct}%` : '—'}
                  </td>
                  <td className="py-2.5 px-3 align-top text-right whitespace-nowrap">
                    {ph.dealer_price !== null ? (
                      <button
                        type="button"
                        onClick={() => onCopy(priceKey, finalFormatted)}
                        title="Click to copy final price"
                        className="btn-tactile font-mono text-[13px] font-semibold text-ok bg-transparent border-0 p-0 cursor-pointer hover:underline"
                      >
                        {copiedId === priceKey ? 'Copied' : finalFormatted}
                      </button>
                    ) : (
                      <span className="font-mono text-[13px] text-ink-2">—</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 align-top text-[12px] text-ink-2 max-w-[180px] truncate">
                    {ph.source_file || '—'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="sm:hidden bg-surface border border-line rounded-[4px]">
        {rows.map((ph, idx) => {
          const rowKey = `plm-${ph.brand_id}-${ph.part_no_norm}-${idx}`
          return (
            <div key={rowKey} className="p-3 border-b border-line last:border-b-0">
              <div className="flex items-center justify-between gap-2 mb-1">
                <button
                  type="button"
                  onClick={() => onCopy(rowKey, ph.part_no)}
                  className="part-no min-h-[44px] bg-transparent border-0 p-0 text-ink font-semibold cursor-pointer text-[13px]"
                >
                  {copiedId === rowKey ? 'Copied' : ph.part_no}
                </button>
                <span className="text-[13px] text-ink-2">{ph.brand_name}</span>
              </div>
              {ph.description && (
                <p className="text-[14px] text-ink mb-2">{ph.description}</p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] font-mono">
                <span className="text-ink-2">
                  MRP: {formatSingleMoney(ph.mrp, ph.currency)}
                  {ph.discount_pct !== null ? ` · ${ph.discount_pct}%` : ''}
                </span>
                <span className="font-semibold text-ok">
                  Final: {formatSingleMoney(ph.dealer_price, ph.currency)}
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

function PartHitsBlocks({
  hits,
  copiedId,
  onCopy,
}: {
  hits: PartHit[]
  copiedId: string | null
  onCopy: (id: string, value: string) => void
}) {
  return (
    <div>
      {hits.map((hit) => {
        const priceStr = formatPriceLabel(hit.price)
        return (
          <article key={hit.part_id} className="py-6 border-b border-line last:border-b-0">
            <div className="text-[13px] text-ink-2 mb-1">
              {formatMetaLine(hit.brand_name, hit.catalog_name, hit.catalog_year, hit.page)}
            </div>
            <div className="flex flex-wrap items-baseline gap-3 mb-1">
              <h3 className="text-[17px] font-semibold">
                <a
                  href={`${hit.file_url}#page=${hit.page}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="part-no text-ink no-underline hover:underline focus-visible:underline"
                >
                  {hit.part_no}
                </a>
              </h3>
              {priceStr && (
                <span className="font-mono text-[15px] font-semibold text-ok">{priceStr}</span>
              )}
              <button
                type="button"
                onClick={() => onCopy(hit.part_id, hit.part_no)}
                className="min-h-[44px] sm:min-h-0 bg-transparent border-0 p-0 text-[13px] text-ink-2 hover:text-ink underline cursor-pointer"
              >
                {copiedId === hit.part_id ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="text-[15px] text-ink-2 line-clamp-2">{hit.context}</p>
          </article>
        )
      })}
    </div>
  )
}
