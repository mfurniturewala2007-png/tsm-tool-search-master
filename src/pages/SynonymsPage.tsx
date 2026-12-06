import { useEffect, useState, type FormEvent } from 'react'
import { adminFetch } from '../lib/adminAuth'
import type { SynonymRow } from '../types/db'

function parseAliases(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
  )
}

export function SynonymsPage() {
  const [rows, setRows] = useState<SynonymRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [newCanonical, setNewCanonical] = useState('')
  const [newAliases, setNewAliases] = useState('')
  const [adding, setAdding] = useState(false)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editCanonical, setEditCanonical] = useState('')
  const [editAliases, setEditAliases] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  async function loadSynonyms() {
    setLoading(true)
    setError(null)
    try {
      const res = await adminFetch<{ synonyms: SynonymRow[] }>('list_synonyms')
      setRows(res.synonyms ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load synonyms.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadSynonyms()
  }, [])

  async function handleAdd(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const canonical = newCanonical.trim().toLowerCase()
    const aliases = parseAliases(newAliases)

    if (!canonical) {
      setError('Main term is required.')
      return
    }

    setAdding(true)
    try {
      await adminFetch('add_synonym', { canonical, aliases })
      setNewCanonical('')
      setNewAliases('')
      await loadSynonyms()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add synonym.')
    } finally {
      setAdding(false)
    }
  }

  function startEdit(row: SynonymRow) {
    setEditingId(row.id)
    setEditCanonical(row.canonical)
    setEditAliases(row.aliases.join(', '))
    setConfirmDeleteId(null)
  }

  async function handleSaveEdit(id: string) {
    setError(null)
    const canonical = editCanonical.trim().toLowerCase()
    const aliases = parseAliases(editAliases)
    if (!canonical) {
      setError('Main term is required.')
      return
    }

    try {
      await adminFetch('update_synonym', { id, canonical, aliases })
      setEditingId(null)
      await loadSynonyms()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update synonym.')
    }
  }

  async function handleDelete(id: string) {
    setError(null)
    try {
      await adminFetch('delete_synonym', { id })
      setConfirmDeleteId(null)
      await loadSynonyms()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete synonym.')
    }
  }

  return (
    <section>
      <h1 className="text-[20px] font-semibold text-ink mb-4">Synonyms</h1>

      <form
        onSubmit={handleAdd}
        className="bg-surface border border-line rounded-[4px] p-4 mb-6"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
          <div>
            <label htmlFor="syn-main" className="block text-[13px] font-semibold text-ink mb-1">
              Main term
            </label>
            <input
              id="syn-main"
              type="text"
              required
              value={newCanonical}
              onChange={(e) => setNewCanonical(e.target.value)}
              className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
            />
          </div>

          <div>
            <label htmlFor="syn-aliases" className="block text-[13px] font-semibold text-ink mb-1">
              Also called
            </label>
            <input
              id="syn-aliases"
              type="text"
              value={newAliases}
              onChange={(e) => setNewAliases(e.target.value)}
              className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
            />
            <p className="text-[13px] text-ink-2 mt-1">
              Comma-separated aliases. Applies to next search immediately.
            </p>
          </div>
        </div>

        <button
          type="submit"
          disabled={adding}
          className="h-10 px-4 bg-accent text-accent-text font-semibold text-[15px] rounded-[4px] border-0 cursor-pointer disabled:opacity-60"
        >
          {adding ? 'Adding...' : 'Add synonym'}
        </button>
      </form>

      {error && (
        <p role="alert" className="text-[13px] text-bad mb-4">
          {error}
        </p>
      )}

      {loading ? (
        <p className="text-[15px] text-ink-2">Loading...</p>
      ) : rows.length === 0 ? (
        <p className="text-[15px] text-ink-2">No synonyms configured.</p>
      ) : (
        <>
          <div className="hidden sm:block bg-surface border border-line rounded-[4px] overflow-x-auto">
            <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-bg border-b border-line text-[13px] text-ink-2">
                <th className="py-2 px-3 font-semibold">Main term</th>
                <th className="py-2 px-3 font-semibold">Also called</th>
                <th className="py-2 px-3 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const isEditing = editingId === row.id
                const isConfirmingDelete = confirmDeleteId === row.id
                return (
                  <tr key={row.id} className="border-b border-line last:border-b-0 min-h-[44px]">
                    <td className="py-2 px-3 align-top">
                      {isEditing ? (
                        <input
                          type="text"
                          aria-label="Edit main term"
                          value={editCanonical}
                          onChange={(e) => setEditCanonical(e.target.value)}
                          className="w-full h-10 px-2 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
                        />
                      ) : (
                        <span className="font-semibold">{row.canonical}</span>
                      )}
                    </td>
                    <td className="py-2 px-3 align-top">
                      {isEditing ? (
                        <input
                          type="text"
                          aria-label="Edit aliases"
                          value={editAliases}
                          onChange={(e) => setEditAliases(e.target.value)}
                          className="w-full h-10 px-2 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
                        />
                      ) : (
                        <span className="text-[15px] text-ink">
                          {row.aliases.join(', ')}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 align-top whitespace-nowrap text-[13px]">
                      {isEditing ? (
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => void handleSaveEdit(row.id)}
                            className="h-10 px-3 bg-accent text-accent-text font-semibold rounded-[4px] border-0 cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="h-10 px-3 bg-surface text-ink border border-line rounded-[4px] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : isConfirmingDelete ? (
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => void handleDelete(row.id)}
                            className="bg-transparent border-0 p-0 text-bad font-semibold underline cursor-pointer"
                          >
                            Confirm delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-4">
                          <button
                            type="button"
                            onClick={() => startEdit(row)}
                            className="bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(row.id)}
                            className="bg-transparent border-0 p-0 text-bad underline cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

          {/* Mobile stacked rows */}
          <div className="sm:hidden bg-surface border border-line rounded-[4px]">
            {rows.map((row) => {
              const isEditing = editingId === row.id
              const isConfirmingDelete = confirmDeleteId === row.id
              return (
                <div key={row.id} className="p-4 border-b border-line last:border-b-0">
                  {isEditing ? (
                    <div className="space-y-3">
                      <input
                        type="text"
                        aria-label="Edit main term"
                        value={editCanonical}
                        onChange={(e) => setEditCanonical(e.target.value)}
                        className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
                      />
                      <input
                        type="text"
                        aria-label="Edit aliases"
                        value={editAliases}
                        onChange={(e) => setEditAliases(e.target.value)}
                        className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
                      />
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => void handleSaveEdit(row.id)}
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
                      <div className="font-semibold text-[15px] text-ink mb-1">{row.canonical}</div>
                      <p className="text-[15px] leading-[1.618] text-ink-2 mb-2">
                        {row.aliases.join(', ')}
                      </p>
                      {isConfirmingDelete ? (
                        <div className="flex items-center gap-4 text-[13px]">
                          <button
                            type="button"
                            onClick={() => void handleDelete(row.id)}
                            className="min-h-[44px] bg-transparent border-0 p-0 text-bad font-semibold underline cursor-pointer"
                          >
                            Confirm delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[44px] bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-4 text-[13px]">
                          <button
                            type="button"
                            onClick={() => startEdit(row)}
                            className="min-h-[44px] bg-transparent border-0 p-0 text-ink underline cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(row.id)}
                            className="min-h-[44px] bg-transparent border-0 p-0 text-bad underline cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      )}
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
