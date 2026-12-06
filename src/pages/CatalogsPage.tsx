import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AddCatalogForm } from '../components/AddCatalogForm'
import { supabase } from '../lib/supabase'
import type { Brand, Catalog } from '../types/db'

type SortField = 'brand' | 'name' | 'date'
type SortDir = 'asc' | 'desc'

const MAX_FILE_BYTES = 100 * 1024 * 1024

export function CatalogsPage() {
  const [catalogs, setCatalogs] = useState<Catalog[]>([])
  const [brands, setBrands] = useState<Brand[]>([])
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sortField, setSortField] = useState<SortField>('date')
  const [sortDir, setSortDir] = useState<SortDir>('desc')

  const [emptyModalCatalog, setEmptyModalCatalog] = useState<Catalog | null>(null)
  const [deleteModalCatalog, setDeleteModalCatalog] = useState<Catalog | null>(null)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const [deleting, setDeleting] = useState(false)

  const replaceTargetRef = useRef<Catalog | null>(null)
  const replaceInputRef = useRef<HTMLInputElement | null>(null)
  const activeLoopsRef = useRef<Set<string>>(new Set())

  const loadData = useCallback(async () => {
    setError(null)
    const [catRes, brandRes] = await Promise.all([
      supabase
        .from('catalogs')
        .select('*, brands(name)')
        .order('created_at', { ascending: false }),
      supabase.from('brands').select('id, name, part_regex, created_at').order('name'),
    ])

    setLoading(false)
    if (catRes.error) {
      setError(catRes.error.message)
      return
    }
    if (brandRes.error) {
      setError(brandRes.error.message)
      return
    }

    const mapped: Catalog[] = (catRes.data ?? []).map((row) => {
      const bRel = row.brands as unknown as { name: string } | Array<{ name: string }> | null
      const brandName = Array.isArray(bRel) ? bRel[0]?.name : bRel?.name
      return {
        id: row.id,
        brand_id: row.brand_id,
        name: row.name,
        year: row.year,
        file_path: row.file_path,
        page_count: row.page_count,
        pages_done: row.pages_done,
        empty_pages: row.empty_pages,
        empty_page_numbers: row.empty_page_numbers ?? [],
        status: row.status,
        error_message: row.error_message,
        is_active: row.is_active,
        created_at: row.created_at,
        brand_name: brandName ?? 'Unknown',
      }
    })

    setCatalogs(mapped)
    setBrands(brandRes.data ?? [])
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const runBatchLoop = useCallback(
    async (catalogId: string) => {
      if (activeLoopsRef.current.has(catalogId)) return
      activeLoopsRef.current.add(catalogId)
      setError(null)

      try {
        const { data: sessionData } = await supabase.auth.getSession()
        const token = sessionData.session?.access_token
        if (!token) {
          throw new Error('Session expired. Sign in again.')
        }

        let done = false
        while (!done) {
          const resp = await fetch('/api/ingest-batch', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ catalog_id: catalogId }),
          })

          const json = (await resp.json()) as {
            done?: boolean
            error?: string
          }

          if (!resp.ok) {
            throw new Error(json.error ?? `Batch failed (${resp.status})`)
          }

          done = Boolean(json.done)
          await loadData()
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Indexing failed.')
        await loadData()
      } finally {
        activeLoopsRef.current.delete(catalogId)
      }
    },
    [loadData],
  )

  function toggleSort(field: SortField) {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortField(field)
      setSortDir(field === 'date' ? 'desc' : 'asc')
    }
  }

  const sortedCatalogs = useMemo(() => {
    const copy = [...catalogs]
    copy.sort((a, b) => {
      let cmp = 0
      if (sortField === 'brand') {
        cmp = (a.brand_name ?? '').localeCompare(b.brand_name ?? '')
      } else if (sortField === 'name') {
        cmp = a.name.localeCompare(b.name)
      } else {
        cmp = a.created_at.localeCompare(b.created_at)
      }
      return sortDir === 'asc' ? cmp : -cmp
    })
    return copy
  }, [catalogs, sortField, sortDir])

  async function handleToggleActive(c: Catalog) {
    setError(null)
    const nextVal = !c.is_active
    setCatalogs((prev) =>
      prev.map((row) => (row.id === c.id ? { ...row, is_active: nextVal } : row)),
    )
    const { error: updErr } = await supabase
      .from('catalogs')
      .update({ is_active: nextVal })
      .eq('id', c.id)

    if (updErr) {
      setError(updErr.message)
      await loadData()
    }
  }

  async function handleReindex(c: Catalog) {
    setError(null)
    await supabase.from('chunks').delete().eq('catalog_id', c.id)
    const { error: updErr } = await supabase
      .from('catalogs')
      .update({
        pages_done: 0,
        empty_pages: 0,
        empty_page_numbers: [],
        status: 'queued',
        error_message: null,
      })
      .eq('id', c.id)

    if (updErr) {
      setError(updErr.message)
      return
    }
    await loadData()
    void runBatchLoop(c.id)
  }

  function triggerReplaceFile(c: Catalog) {
    replaceTargetRef.current = c
    replaceInputRef.current?.click()
  }

  async function handleReplaceFileSelected(file: File | null) {
    const target = replaceTargetRef.current
    replaceTargetRef.current = null
    if (!target || !file) return

    setError(null)
    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
    if (!isPdf) {
      setError('Only PDF files are allowed.')
      return
    }
    if (file.size > MAX_FILE_BYTES) {
      setError('File exceeds the 100 MB limit.')
      return
    }

    const { error: uploadErr } = await supabase.storage
      .from('catalogs')
      .upload(target.file_path, file, { upsert: true, contentType: 'application/pdf' })

    if (uploadErr) {
      setError(uploadErr.message)
      return
    }

    await handleReindex(target)
  }

  async function handleConfirmDelete() {
    if (!deleteModalCatalog) return
    if (deleteConfirmText.trim() !== deleteModalCatalog.name) return

    setDeleting(true)
    setError(null)
    await supabase.storage.from('catalogs').remove([deleteModalCatalog.file_path])
    const { error: delErr } = await supabase
      .from('catalogs')
      .delete()
      .eq('id', deleteModalCatalog.id)

    setDeleting(false)
    if (delErr) {
      setError(delErr.message)
      return
    }

    setDeleteModalCatalog(null)
    setDeleteConfirmText('')
    await loadData()
  }

  function renderStatus(c: Catalog) {
    if (c.status === 'ready') {
      return (
        <span className="inline-flex items-center gap-2 text-[13px] text-ink">
          <span className="inline-block w-2 h-2 rounded-[4px] bg-ok" aria-hidden="true" />
          <span>Ready</span>
          {c.empty_pages > 0 && (
            <>
              <span>,</span>
              <button
                type="button"
                onClick={() => setEmptyModalCatalog(c)}
                className="bg-transparent border-0 p-0 text-ink underline cursor-pointer text-[13px]"
              >
                {c.empty_pages} empty {c.empty_pages === 1 ? 'page' : 'pages'}
              </button>
            </>
          )}
        </span>
      )
    }

    if (c.status === 'processing' || c.status === 'queued') {
      const text =
        c.page_count > 0
          ? `Processing ${c.pages_done} / ${c.page_count} pages`
          : 'Queued'
      return (
        <span className="inline-flex items-center gap-2 text-[13px] text-ink">
          <span className="inline-block w-2 h-2 rounded-[4px] bg-warn" aria-hidden="true" />
          <span>{text}</span>
        </span>
      )
    }

    return (
      <div>
        <span className="inline-flex items-center gap-2 text-[13px] text-bad">
          <span className="inline-block w-2 h-2 rounded-[4px] bg-bad" aria-hidden="true" />
          <span>Failed</span>
        </span>
        {c.error_message && <p className="text-[13px] text-bad mt-1">{c.error_message}</p>}
      </div>
    )
  }

  return (
    <section>
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-[20px] font-semibold text-ink">Catalogs</h1>
        <button
          type="button"
          onClick={() => setShowAdd((prev) => !prev)}
          className="h-10 px-4 bg-accent text-accent-text font-semibold text-[15px] rounded-[4px] border-0 cursor-pointer"
        >
          Add catalog
        </button>
      </div>

      <input
        ref={replaceInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="sr-only"
        onChange={(e) => {
          void handleReplaceFileSelected(e.target.files?.[0] ?? null)
          e.target.value = ''
        }}
      />

      {showAdd && (
        <AddCatalogForm
          brands={brands}
          onClose={() => setShowAdd(false)}
          onCatalogUpdated={loadData}
          onRunBatchLoop={runBatchLoop}
        />
      )}

      {error && (
        <p role="alert" className="text-[13px] text-bad mb-4">
          {error}
        </p>
      )}

      {loading ? (
        <p className="text-[15px] text-ink-2">Loading...</p>
      ) : catalogs.length === 0 ? (
        <p className="text-[15px] text-ink-2">No catalogs uploaded yet.</p>
      ) : (
        <div className="bg-surface border border-line rounded-[4px] overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-bg border-b border-line text-[13px] text-ink-2">
                <th className="py-2 px-3 font-semibold">
                  <button
                    type="button"
                    onClick={() => toggleSort('brand')}
                    className="bg-transparent border-0 p-0 font-semibold text-ink-2 underline cursor-pointer"
                  >
                    Brand {sortField === 'brand' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="py-2 px-3 font-semibold">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="bg-transparent border-0 p-0 font-semibold text-ink-2 underline cursor-pointer"
                  >
                    Catalog {sortField === 'name' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="py-2 px-3 font-semibold">
                  <button
                    type="button"
                    onClick={() => toggleSort('date')}
                    className="bg-transparent border-0 p-0 font-semibold text-ink-2 underline cursor-pointer"
                  >
                    Year {sortField === 'date' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="py-2 px-3 font-semibold">Pages</th>
                <th className="py-2 px-3 font-semibold">Status</th>
                <th className="py-2 px-3 font-semibold">In search</th>
                <th className="py-2 px-3 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {sortedCatalogs.map((c) => (
                <tr key={c.id} className="border-b border-line last:border-b-0 min-h-[44px]">
                  <td className="py-2 px-3 align-top">{c.brand_name}</td>
                  <td className="py-2 px-3 align-top font-semibold">{c.name}</td>
                  <td className="py-2 px-3 align-top text-[13px] text-ink-2">{c.year ?? '—'}</td>
                  <td className="py-2 px-3 align-top text-[13px] text-ink-2">
                    {c.page_count > 0 ? c.page_count : '—'}
                  </td>
                  <td className="py-2 px-3 align-top">{renderStatus(c)}</td>
                  <td className="py-2 px-3 align-top">
                    <label className="inline-flex items-center gap-2 text-[13px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={c.is_active}
                        onChange={() => void handleToggleActive(c)}
                        className="w-4 h-4 accent-accent cursor-pointer"
                      />
                      <span>{c.is_active ? 'On' : 'Off'}</span>
                    </label>
                  </td>
                  <td className="py-2 px-3 align-top text-[13px] whitespace-nowrap">
                    <div className="flex flex-wrap items-center gap-3">
                      {(c.status === 'queued' || c.status === 'processing') && (
                        <button
                          type="button"
                          onClick={() => void runBatchLoop(c.id)}
                          className="bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                        >
                          Resume
                        </button>
                      )}
                      {c.status === 'failed' && (
                        <button
                          type="button"
                          onClick={() => void runBatchLoop(c.id)}
                          className="bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                        >
                          Retry
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => triggerReplaceFile(c)}
                        className="bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                      >
                        Replace file
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleReindex(c)}
                        className="bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                      >
                        Re-index
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteModalCatalog(c)
                          setDeleteConfirmText('')
                        }}
                        className="bg-transparent border-0 p-0 text-bad underline cursor-pointer"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {emptyModalCatalog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="empty-pages-title"
          className="fixed inset-0 bg-bg/80 flex items-center justify-center p-4"
        >
          <div className="bg-surface border border-line rounded-[4px] max-w-[480px] w-full p-6">
            <h2 id="empty-pages-title" className="text-[15px] font-semibold text-ink mb-2">
              Empty pages in {emptyModalCatalog.name}
            </h2>
            <p className="text-[13px] text-ink-2 mb-3">
              These pages have no readable text, so they are not searchable.
            </p>
            <p className="font-mono text-[13px] text-ink mb-4">
              {emptyModalCatalog.empty_page_numbers.length > 0
                ? emptyModalCatalog.empty_page_numbers.join(', ')
                : 'No page numbers recorded.'}
            </p>
            <button
              type="button"
              onClick={() => setEmptyModalCatalog(null)}
              className="h-10 px-4 bg-surface text-ink border border-line rounded-[4px] text-[15px] cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {deleteModalCatalog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-cat-title"
          className="fixed inset-0 bg-bg/80 flex items-center justify-center p-4"
        >
          <div className="bg-surface border border-line rounded-[4px] max-w-[480px] w-full p-6">
            <h2 id="delete-cat-title" className="text-[15px] font-semibold text-ink mb-2">
              Delete catalog
            </h2>
            <p className="text-[13px] text-bad mb-3">
              This permanently deletes &ldquo;{deleteModalCatalog.name}&rdquo;, its PDF file, and
              all indexed pages. There is no undo.
            </p>
            <div className="mb-4">
              <label
                htmlFor="confirm-delete-name"
                className="block text-[13px] font-semibold text-ink mb-1"
              >
                Type the catalog name to confirm
              </label>
              <input
                id="confirm-delete-name"
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
              />
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={deleting || deleteConfirmText.trim() !== deleteModalCatalog.name}
                onClick={() => void handleConfirmDelete()}
                className="h-10 px-4 bg-surface text-bad border border-line rounded-[4px] font-semibold text-[15px] cursor-pointer disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Delete permanently'}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  setDeleteModalCatalog(null)
                  setDeleteConfirmText('')
                }}
                className="h-10 px-4 bg-surface text-ink border border-line rounded-[4px] text-[15px] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
