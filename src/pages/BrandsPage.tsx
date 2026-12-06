import { useEffect, useState, type FormEvent } from 'react'
import { adminFetch } from '../lib/adminAuth'
import type { Brand } from '../types/db'

export function BrandsPage() {
  const [brands, setBrands] = useState<Brand[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [newName, setNewName] = useState('')
  const [newRegex, setNewRegex] = useState('')
  const [adding, setAdding] = useState(false)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editRegex, setEditRegex] = useState('')
  const [savingId, setSavingId] = useState<string | null>(null)

  async function loadBrands() {
    setLoading(true)
    setError(null)
    try {
      const res = await adminFetch<{ brands: Array<Brand & { catalogs?: Array<{ count: number }> }> }>('list_brands')
      const mapped: Brand[] = (res.brands ?? []).map((row) => ({
        id: row.id,
        name: row.name,
        part_regex: row.part_regex,
        created_at: row.created_at,
        catalog_count: row.catalogs?.[0]?.count ?? 0,
      }))
      setBrands(mapped)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load brands.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadBrands()
  }, [])

  async function handleAdd(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setNotice(null)

    const trimmedName = newName.trim()
    const trimmedRegex = newRegex.trim() || null
    if (!trimmedName) {
      setError('Brand name is required.')
      return
    }

    if (trimmedRegex) {
      try {
        new RegExp(trimmedRegex)
      } catch {
        setError('Part number pattern is not a valid regular expression.')
        return
      }
    }

    setAdding(true)
    try {
      await adminFetch('add_brand', { name: trimmedName, part_regex: trimmedRegex })
      setNewName('')
      setNewRegex('')
      await loadBrands()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add brand.')
    } finally {
      setAdding(false)
    }
  }

  function startEdit(brand: Brand) {
    setEditingId(brand.id)
    setEditName(brand.name)
    setEditRegex(brand.part_regex ?? '')
    setError(null)
    setNotice(null)
  }

  async function handleSaveEdit(brand: Brand) {
    setError(null)
    setNotice(null)

    const trimmedName = editName.trim()
    const trimmedRegex = editRegex.trim() || null
    if (!trimmedName) {
      setError('Brand name is required.')
      return
    }

    if (trimmedRegex) {
      try {
        new RegExp(trimmedRegex)
      } catch {
        setError('Part number pattern is not a valid regular expression.')
        return
      }
    }

    const regexChanged = (brand.part_regex ?? null) !== trimmedRegex

    setSavingId(brand.id)
    try {
      await adminFetch('update_brand', {
        id: brand.id,
        name: trimmedName,
        part_regex: trimmedRegex,
      })
      setEditingId(null)
      if (regexChanged && (brand.catalog_count ?? 0) > 0) {
        setNotice(`Part number pattern updated for ${trimmedName}. Re-index its catalogs in Catalogs to apply.`)
      }
      await loadBrands()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update brand.')
    } finally {
      setSavingId(null)
    }
  }

  async function handleDelete(brand: Brand) {
    if ((brand.catalog_count ?? 0) > 0) return
    setError(null)
    setNotice(null)

    try {
      await adminFetch('delete_brand', { id: brand.id })
      await loadBrands()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete brand.')
    }
  }

  return (
    <section>
      <h1 className="text-[20px] font-semibold text-ink mb-4">Brands</h1>

      <form
        onSubmit={handleAdd}
        className="bg-surface border border-line rounded-[4px] p-4 mb-6"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
          <div>
            <label htmlFor="brand-name" className="block text-[13px] font-semibold text-ink mb-1">
              Brand name
            </label>
            <input
              id="brand-name"
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
            />
          </div>

          <div>
            <label htmlFor="brand-regex" className="block text-[13px] font-semibold text-ink mb-1">
              Part number pattern (regex)
            </label>
            <input
              id="brand-regex"
              type="text"
              value={newRegex}
              onChange={(e) => setNewRegex(e.target.value)}
              className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px] font-mono"
            />
            <p className="text-[13px] text-ink-2 mt-1">
              Leave empty to use the default. Changing it needs Re-index.
            </p>
          </div>
        </div>

        <button
          type="submit"
          disabled={adding}
          className="h-10 px-4 bg-accent text-accent-text font-semibold text-[15px] rounded-[4px] border-0 cursor-pointer disabled:opacity-60"
        >
          {adding ? 'Adding...' : 'Add brand'}
        </button>
      </form>

      {error && (
        <p role="alert" className="text-[13px] text-bad mb-4">
          {error}
        </p>
      )}
      {notice && (
        <p className="text-[13px] text-warn mb-4">
          {notice}
        </p>
      )}

      {loading ? (
        <p className="text-[15px] text-ink-2">Loading...</p>
      ) : brands.length === 0 ? (
        <p className="text-[15px] text-ink-2">No brands yet.</p>
      ) : (
        <>
          <div className="hidden sm:block bg-surface border border-line rounded-[4px] overflow-x-auto">
            <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-bg border-b border-line text-[13px] text-ink-2">
                <th className="py-2 px-3 font-semibold">Brand</th>
                <th className="py-2 px-3 font-semibold">Part number pattern (regex)</th>
                <th className="py-2 px-3 font-semibold">Catalogs</th>
                <th className="py-2 px-3 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {brands.map((brand) => {
                const isEditing = editingId === brand.id
                const hasCatalogs = (brand.catalog_count ?? 0) > 0
                return (
                  <tr key={brand.id} className="border-b border-line last:border-b-0 min-h-[44px]">
                    <td className="py-2 px-3 align-top">
                      {isEditing ? (
                        <input
                          type="text"
                          aria-label="Edit brand name"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full h-10 px-2 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
                        />
                      ) : (
                        <span className="font-semibold">{brand.name}</span>
                      )}
                    </td>
                    <td className="py-2 px-3 align-top">
                      {isEditing ? (
                        <div>
                          <input
                            type="text"
                            aria-label="Edit part number pattern"
                            value={editRegex}
                            onChange={(e) => setEditRegex(e.target.value)}
                            className="w-full h-10 px-2 bg-surface text-ink border border-line rounded-[4px] text-[13px] font-mono"
                          />
                          <p className="text-[13px] text-ink-2 mt-1">
                            Leave empty to use the default. Changing it needs Re-index.
                          </p>
                        </div>
                      ) : (
                        <span className="font-mono text-[13px] text-ink-2">
                          {brand.part_regex || 'Default'}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 align-top text-[13px] text-ink-2">
                      {brand.catalog_count ?? 0}
                    </td>
                    <td className="py-2 px-3 align-top whitespace-nowrap">
                      {isEditing ? (
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            disabled={savingId === brand.id}
                            onClick={() => void handleSaveEdit(brand)}
                            className="h-10 px-3 bg-accent text-accent-text font-semibold text-[13px] rounded-[4px] border-0 cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="h-10 px-3 bg-surface text-ink border border-line text-[13px] rounded-[4px] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-4 text-[13px]">
                          <button
                            type="button"
                            onClick={() => startEdit(brand)}
                            className="bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                          >
                            Edit
                          </button>
                          {!hasCatalogs && (
                            <button
                              type="button"
                              onClick={() => void handleDelete(brand)}
                              className="bg-transparent border-0 p-0 text-bad underline cursor-pointer"
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

          {/* Mobile stacked rows (1.618:1 proportions) */}
          <div className="sm:hidden bg-surface border border-line rounded-[4px]">
            {brands.map((brand) => {
              const isEditing = editingId === brand.id
              const hasCatalogs = (brand.catalog_count ?? 0) > 0
              return (
                <div key={brand.id} className="p-4 border-b border-line last:border-b-0">
                  {isEditing ? (
                    <div className="space-y-3">
                      <input
                        type="text"
                        aria-label="Edit brand name"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
                      />
                      <input
                        type="text"
                        aria-label="Edit part number pattern"
                        value={editRegex}
                        onChange={(e) => setEditRegex(e.target.value)}
                        className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[13px] font-mono"
                      />
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          disabled={savingId === brand.id}
                          onClick={() => void handleSaveEdit(brand)}
                          className="h-10 px-4 bg-accent text-accent-text font-semibold text-[13px] rounded-[4px] border-0 cursor-pointer"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="h-10 px-4 bg-surface text-ink border border-line text-[13px] rounded-[4px] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-[1.618fr_1fr] items-baseline gap-2 mb-1">
                        <span className="font-semibold text-[15px] text-ink">{brand.name}</span>
                        <span className="text-right text-[13px] text-ink-2">
                          {brand.catalog_count ?? 0} catalogs
                        </span>
                      </div>
                      <p className="font-mono text-[13px] text-ink-2 mb-2">
                        Pattern: {brand.part_regex || 'Default'}
                      </p>
                      <div className="flex items-center gap-4 text-[13px]">
                        <button
                          type="button"
                          onClick={() => startEdit(brand)}
                          className="min-h-[44px] bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                        >
                          Edit
                        </button>
                        {!hasCatalogs && (
                          <button
                            type="button"
                            onClick={() => void handleDelete(brand)}
                            className="min-h-[44px] bg-transparent border-0 p-0 text-bad underline cursor-pointer"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        </>
      )}
    </section>
  )
}
