import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AddCatalogForm } from '../components/AddCatalogForm'
import { adminFetch, getAdminSession } from '../lib/adminAuth'
import { generatePicturesForCatalog } from '../lib/pictureGenerator'
import { generateSampleContactSheet, type SamplePicture } from '../lib/pictureSampler'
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

  const [sampleModalCatalog, setSampleModalCatalog] = useState<Catalog | null>(null)
  const [sampleLoadingMsg, setSampleLoadingMsg] = useState<string | null>(null)
  const [samplePictures, setSamplePictures] = useState<SamplePicture[]>([])
  const [picProgress, setPicProgress] = useState<Record<string, { done: number; total: number }>>({})
  const activePicLoopsRef = useRef<Set<string>>(new Set())

  const replaceTargetRef = useRef<Catalog | null>(null)
  const replaceInputRef = useRef<HTMLInputElement | null>(null)
  const activeLoopsRef = useRef<Set<string>>(new Set())

  const loadData = useCallback(async () => {
    setError(null)
    try {
      const res = await adminFetch<{
        catalogs: Array<Catalog & { brands?: { name: string } | Array<{ name: string }> | null }>
        brands: Brand[]
      }>('list_catalogs')

      const mapped: Catalog[] = (res.catalogs ?? []).map((row) => {
        const bRel = row.brands ?? null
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
          pictures_pages_done: row.pictures_pages_done ?? 0,
          pictures_status: row.pictures_status ?? 'none',
          pic_crop_count: row.pic_crop_count ?? 0,
          pic_page_count: row.pic_page_count ?? 0,
          pic_none_count: row.pic_none_count ?? 0,
          created_at: row.created_at,
          brand_name: brandName ?? 'Unknown',
        }
      })

      setCatalogs(mapped)
      setBrands(res.brands ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load catalogs.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const runPictureLoop = useCallback(
    async (c: Catalog) => {
      if (activePicLoopsRef.current.has(c.id)) return
      activePicLoopsRef.current.add(c.id)
      setError(null)
      try {
        await generatePicturesForCatalog(
          c.id,
          c.file_path,
          c.pictures_pages_done ?? 0,
          (done, total) => {
            setPicProgress((prev) => ({ ...prev, [c.id]: { done, total } }))
          },
        )
        await loadData()
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Picture generation failed.')
        await loadData()
      } finally {
        activePicLoopsRef.current.delete(c.id)
        setPicProgress((prev) => {
          const copy = { ...prev }
          delete copy[c.id]
          return copy
        })
      }
    },
    [loadData],
  )

  const runBatchLoop = useCallback(
    async (catalogId: string) => {
      if (activeLoopsRef.current.has(catalogId)) return
      activeLoopsRef.current.add(catalogId)
      setError(null)

      try {
        const session = getAdminSession()
        if (!session?.token) {
          throw new Error('Admin session expired. Sign in again.')
        }

        let done = false
        while (!done) {
          const resp = await fetch('/api/ingest-batch', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.token}`,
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

        // Hook: automatically generate pictures after text indexing finishes
        const res = await adminFetch<{ catalogs: Catalog[] }>('list_catalogs')
        const finished = (res.catalogs ?? []).find((x) => x.id === catalogId)
        if (finished && finished.status === 'ready') {
          void runPictureLoop(finished)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Indexing failed.')
        await loadData()
      } finally {
        activeLoopsRef.current.delete(catalogId)
      }
    },
    [loadData, runPictureLoop],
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
    try {
      await adminFetch('toggle_catalog_active', { id: c.id, is_active: nextVal })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update catalog.')
      await loadData()
    }
  }

  async function handleReindex(c: Catalog) {
    setError(null)
    try {
      await adminFetch('reset_catalog_reindex', { id: c.id })
      await loadData()
      void runBatchLoop(c.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start re-index.')
    }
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

    try {
      const { signedUrl } = await adminFetch<{ signedUrl: string }>('create_upload_url', {
        file_path: target.file_path,
        upsert: true,
      })
      const putResp = await fetch(signedUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/pdf' },
        body: file,
      })
      if (!putResp.ok) {
        throw new Error(`Upload failed (${putResp.status})`)
      }
      await handleReindex(target)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to replace file.')
    }
  }

  async function handleConfirmDelete() {
    if (!deleteModalCatalog) return
    if (deleteConfirmText.trim() !== deleteModalCatalog.name) return

    setDeleting(true)
    setError(null)
    try {
      await adminFetch('delete_catalog', {
        id: deleteModalCatalog.id,
        file_path: deleteModalCatalog.file_path,
      })
      setDeleteModalCatalog(null)
      setDeleteConfirmText('')
      await loadData()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete catalog.')
    } finally {
      setDeleting(false)
    }
  }

  async function handleTestPictures(c: Catalog) {
    setError(null)
    setSampleModalCatalog(c)
    setSamplePictures([])
    setSampleLoadingMsg('Preparing PDF URL...')
    try {
      const { signedUrl } = await adminFetch<{ signedUrl: string }>('get_catalog_download_url', {
        file_path: c.file_path,
      })
      const samples = await generateSampleContactSheet(
        signedUrl,
        c.empty_page_numbers ?? [],
        (msg) => setSampleLoadingMsg(msg),
      )
      setSamplePictures(samples)
      setSampleLoadingMsg(null)
    } catch (err) {
      setSampleLoadingMsg(null)
      setError(err instanceof Error ? err.message : 'Failed to generate test pictures.')
    }
  }

  async function handleRegeneratePictures(c: Catalog) {
    setError(null)
    try {
      await adminFetch('reset_catalog_pictures', { catalog_id: c.id })
      await loadData()
      void runPictureLoop({ ...c, pictures_pages_done: 0, pictures_status: 'none' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset pictures.')
    }
  }

  function renderPicturesStatus(c: Catalog) {
    const live = picProgress[c.id]
    if (live) {
      return (
        <span className="text-[13px] text-ink">
          Pictures {live.done} / {live.total} pages
        </span>
      )
    }

    const done = c.pictures_pages_done ?? 0
    const total = c.page_count ?? 0
    const crop = c.pic_crop_count ?? 0
    const page = c.pic_page_count ?? 0
    const none = c.pic_none_count ?? 0

    if (c.pictures_status === 'ready' || (total > 0 && done >= total)) {
      return (
        <div className="text-[13px]">
          <div className="text-ink">Ready</div>
          <div className="text-ink-2">
            {crop} crop · {page} page · {none} none
          </div>
        </div>
      )
    }

    if (done > 0 && total > 0) {
      const pct = Math.round((done / total) * 100)
      return (
        <div className="text-[13px]">
          <div className="text-warn">Partial {pct}%</div>
          <div className="text-ink-2">
            Pictures {done} / {total} pages
          </div>
        </div>
      )
    }

    return <span className="text-[13px] text-ink-2">None</span>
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
        <>
          <div className="hidden sm:block bg-surface border border-line rounded-[4px] overflow-x-auto">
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
                <th className="py-2 px-3 font-semibold">Pictures</th>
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
                  <td className="py-2 px-3 align-top">{renderPicturesStatus(c)}</td>
                  <td className="py-2 px-3 align-top">
                    <label className="inline-flex items-center gap-2 text-[13px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={c.is_active}
                        onChange={() => void handleToggleActive(c)}
                        className="w-4 h-4 cursor-pointer"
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
                        onClick={() => void handleTestPictures(c)}
                        className="bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                      >
                        Test pictures
                      </button>
                      {c.status === 'ready' && (c.pictures_pages_done ?? 0) === 0 && (
                        <button
                          type="button"
                          onClick={() => void runPictureLoop(c)}
                          className="bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                        >
                          Generate pictures
                        </button>
                      )}
                      {c.status === 'ready' &&
                        (c.pictures_pages_done ?? 0) > 0 &&
                        (c.pictures_pages_done ?? 0) < c.page_count && (
                          <button
                            type="button"
                            onClick={() => void runPictureLoop(c)}
                            className="bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                          >
                            Resume pictures
                          </button>
                        )}
                      {(c.pictures_pages_done ?? 0) > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleRegeneratePictures(c)}
                          className="bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                        >
                          Regenerate pictures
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

          {/* Mobile stacked rows (1.618:1 proportions) */}
          <div className="sm:hidden bg-surface border border-line rounded-[4px]">
            {sortedCatalogs.map((c) => (
              <div key={c.id} className="p-4 border-b border-line last:border-b-0">
                <div className="grid grid-cols-[1.618fr_1fr] items-start gap-2 mb-2">
                  <div>
                    <div className="font-semibold text-[15px] text-ink">{c.name}</div>
                    <div className="text-[13px] text-ink-2">
                      {c.brand_name}
                      {c.year ? ` · ${c.year}` : ''}
                      {c.page_count > 0 ? ` · ${c.page_count}p` : ''}
                    </div>
                  </div>
                  <label className="inline-flex items-center justify-end gap-2 text-[13px] min-h-[44px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={c.is_active}
                      onChange={() => void handleToggleActive(c)}
                      className="w-4 h-4 accent-accent cursor-pointer"
                    />
                    <span>{c.is_active ? 'In search' : 'Hidden'}</span>
                  </label>
                </div>

                <div className="mb-2">{renderStatus(c)}</div>
                <div className="mb-3">{renderPicturesStatus(c)}</div>

                <div className="flex flex-wrap items-center gap-4 text-[13px]">
                  {(c.status === 'queued' || c.status === 'processing') && (
                    <button
                      type="button"
                      onClick={() => void runBatchLoop(c.id)}
                      className="min-h-[44px] bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                    >
                      Resume
                    </button>
                  )}
                  {c.status === 'failed' && (
                    <button
                      type="button"
                      onClick={() => void runBatchLoop(c.id)}
                      className="min-h-[44px] bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                    >
                      Retry
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleTestPictures(c)}
                    className="min-h-[44px] bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                  >
                    Test pictures
                  </button>
                  {c.status === 'ready' && (c.pictures_pages_done ?? 0) === 0 && (
                    <button
                      type="button"
                      onClick={() => void runPictureLoop(c)}
                      className="min-h-[44px] bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                    >
                      Generate pictures
                    </button>
                  )}
                  {c.status === 'ready' &&
                    (c.pictures_pages_done ?? 0) > 0 &&
                    (c.pictures_pages_done ?? 0) < c.page_count && (
                      <button
                        type="button"
                        onClick={() => void runPictureLoop(c)}
                        className="min-h-[44px] bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                      >
                        Resume pictures
                      </button>
                    )}
                  {(c.pictures_pages_done ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleRegeneratePictures(c)}
                      className="min-h-[44px] bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                    >
                      Regenerate pictures
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => triggerReplaceFile(c)}
                    className="min-h-[44px] bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                  >
                    Replace file
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleReindex(c)}
                    className="min-h-[44px] bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                  >
                    Re-index
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteModalCatalog(c)
                      setDeleteConfirmText('')
                    }}
                    className="min-h-[44px] bg-transparent border-0 p-0 text-bad underline cursor-pointer"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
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

      {sampleModalCatalog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="test-pictures-title"
          className="fixed inset-0 bg-bg/90 flex items-center justify-center p-4 overflow-y-auto z-20"
        >
          <div className="bg-surface border border-line rounded-[4px] max-w-[900px] w-full p-6 my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-4 mb-4">
              <div>
                <h2 id="test-pictures-title" className="text-[15px] font-semibold text-ink">
                  Test pictures — {sampleModalCatalog.name} (10 samples, not saved)
                </h2>
                <p className="text-[13px] text-ink-2">
                  Review crop boxes and image_kind before generating all pages.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSampleModalCatalog(null)
                  setSamplePictures([])
                }}
                className="h-10 px-4 bg-surface text-ink border border-line rounded-[4px] text-[15px] cursor-pointer"
              >
                Close
              </button>
            </div>

            {sampleLoadingMsg && (
              <p className="text-[15px] text-ink-2 my-6">{sampleLoadingMsg}</p>
            )}

            {!sampleLoadingMsg && samplePictures.length === 0 && (
              <p className="text-[15px] text-ink-2 my-6">No sample pictures generated.</p>
            )}

            {samplePictures.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {samplePictures.map((s, idx) => (
                  <div
                    key={idx}
                    className="border border-line rounded-[4px] p-3 flex items-start gap-3 bg-bg"
                  >
                    <img
                      src={s.dataUrl}
                      alt={s.title}
                      width={96}
                      height={96}
                      className="w-24 h-24 shrink-0 object-contain bg-[#FFFFFF] border border-line rounded-[4px] p-1"
                    />
                    <div className="min-w-0 flex-1 text-[13px]">
                      <div className="text-ink-2 mb-0.5">
                        {s.category} · p. {s.page} · <span className="font-mono text-ink">{s.imageKind}</span>
                      </div>
                      <div className="font-semibold text-ink text-[15px] line-clamp-2 mb-1">
                        {s.title}
                      </div>
                      <div className="font-mono text-[12px] text-ink-2">
                        bbox: [{s.bbox.x0.toFixed(2)}, {s.bbox.y0.toFixed(2)}, {s.bbox.x1.toFixed(2)}, {s.bbox.y1.toFixed(2)}]
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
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
