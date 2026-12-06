import { useRef, useState, type DragEvent, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import type { Brand } from '../types/db'

const MAX_FILE_BYTES = 100 * 1024 * 1024 // 100 MB

interface AddCatalogFormProps {
  brands: Brand[]
  onClose: () => void
  onCatalogUpdated: () => Promise<void>
  onRunBatchLoop: (catalogId: string) => Promise<void>
}

function uploadWithProgress(
  signedUrl: string,
  file: File,
  onProgress: (pct: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', signedUrl, true)
    xhr.setRequestHeader('Content-Type', 'application/pdf')

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        onProgress(Math.round((evt.loaded / evt.total) * 100))
      }
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100)
        resolve()
      } else {
        reject(new Error(`Upload failed (${xhr.status})`))
      }
    }

    xhr.onerror = () => reject(new Error('Network error during PDF upload'))
    xhr.send(file)
  })
}

export function AddCatalogForm({
  brands,
  onClose,
  onCatalogUpdated,
  onRunBatchLoop,
}: AddCatalogFormProps) {
  const [brandChoice, setBrandChoice] = useState<string>(brands[0]?.id ?? '__new__')
  const [newBrandName, setNewBrandName] = useState('')
  const [catalogName, setCatalogName] = useState('')
  const [year, setYear] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [uploadPct, setUploadPct] = useState<number | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  function validateAndSetFile(selected: File | null) {
    setError(null)
    if (!selected) {
      setFile(null)
      return
    }
    const isPdf =
      selected.type === 'application/pdf' || selected.name.toLowerCase().endsWith('.pdf')
    if (!isPdf) {
      setError('Only PDF files are allowed.')
      return
    }
    if (selected.size > MAX_FILE_BYTES) {
      setError('File exceeds the 100 MB limit.')
      return
    }
    setFile(selected)
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragOver(false)
    const dropped = e.dataTransfer.files?.[0] ?? null
    validateAndSetFile(dropped)
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)

    const trimmedName = catalogName.trim()
    if (!trimmedName) {
      setError('Catalog name is required.')
      return
    }
    if (!file) {
      setError('Choose a PDF file to upload.')
      return
    }

    let parsedYear: number | null = null
    if (year.trim()) {
      const n = Number(year.trim())
      if (!Number.isInteger(n) || n < 1900 || n > 2100) {
        setError('Year must be a valid 4-digit year.')
        return
      }
      parsedYear = n
    }

    let targetBrandId = brandChoice
    setSubmitting(true)

    try {
      if (brandChoice === '__new__') {
        const bName = newBrandName.trim()
        if (!bName) {
          throw new Error('Enter a name for the new brand.')
        }
        const { data: createdBrand, error: brandErr } = await supabase
          .from('brands')
          .insert({ name: bName })
          .select('id')
          .single()

        if (brandErr || !createdBrand) {
          throw new Error(brandErr?.message ?? 'Failed to create brand.')
        }
        targetBrandId = createdBrand.id
      }

      const catalogId = crypto.randomUUID()
      const filePath = `${catalogId}.pdf`

      const { data: signedData, error: signedErr } = await supabase.storage
        .from('catalogs')
        .createSignedUploadUrl(filePath)

      if (signedErr || !signedData?.signedUrl) {
        throw new Error(signedErr?.message ?? 'Failed to prepare upload URL.')
      }

      setUploadPct(0)
      await uploadWithProgress(signedData.signedUrl, file, setUploadPct)

      const { error: insertErr } = await supabase.from('catalogs').insert({
        id: catalogId,
        brand_id: targetBrandId,
        name: trimmedName,
        year: parsedYear,
        file_path: filePath,
        status: 'queued',
      })

      if (insertErr) {
        throw new Error(insertErr.message)
      }

      await onCatalogUpdated()
      onClose()
      void onRunBatchLoop(catalogId)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.')
      setSubmitting(false)
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-surface border border-line rounded-[4px] p-4 mb-6"
    >
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-[15px] font-semibold text-ink">Add catalog</h2>
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[13px] cursor-pointer"
        >
          Cancel
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
        <div>
          <label htmlFor="cat-brand" className="block text-[13px] font-semibold text-ink mb-1">
            Brand
          </label>
          <select
            id="cat-brand"
            value={brandChoice}
            onChange={(e) => setBrandChoice(e.target.value)}
            className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
          >
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
            <option value="__new__">New brand</option>
          </select>
        </div>

        {brandChoice === '__new__' && (
          <div>
            <label htmlFor="cat-new-brand" className="block text-[13px] font-semibold text-ink mb-1">
              New brand name
            </label>
            <input
              id="cat-new-brand"
              type="text"
              required
              value={newBrandName}
              onChange={(e) => setNewBrandName(e.target.value)}
              className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
            />
          </div>
        )}

        <div>
          <label htmlFor="cat-name" className="block text-[13px] font-semibold text-ink mb-1">
            Catalog name
          </label>
          <input
            id="cat-name"
            type="text"
            required
            value={catalogName}
            onChange={(e) => setCatalogName(e.target.value)}
            className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
          />
        </div>

        <div>
          <label htmlFor="cat-year" className="block text-[13px] font-semibold text-ink mb-1">
            Year (optional)
          </label>
          <input
            id="cat-year"
            type="text"
            inputMode="numeric"
            value={year}
            onChange={(e) => setYear(e.target.value)}
            className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
          />
        </div>
      </div>

      <div className="mb-4">
        <label htmlFor="cat-pdf" className="block text-[13px] font-semibold text-ink mb-1">
          PDF file (max 100 MB)
        </label>
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          className={`border rounded-[4px] p-4 flex flex-wrap items-center gap-4 ${
            dragOver ? 'border-accent bg-accent-soft' : 'border-line bg-bg'
          }`}
        >
          <input
            ref={fileInputRef}
            id="cat-pdf"
            type="file"
            accept=".pdf,application/pdf"
            onChange={(e) => validateAndSetFile(e.target.files?.[0] ?? null)}
            className="sr-only"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={submitting}
            className="h-10 px-4 bg-surface text-ink border border-line rounded-[4px] text-[15px] cursor-pointer"
          >
            Choose PDF
          </button>
          <span className="text-[13px] text-ink-2">
            {file
              ? `${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} MB)`
              : 'Or drag and drop a PDF file here.'}
          </span>
        </div>
      </div>

      {uploadPct !== null && (
        <div className="mb-4">
          <div className="flex justify-between text-[13px] text-ink-2 mb-1">
            <span>Uploading PDF...</span>
            <span>{uploadPct}%</span>
          </div>
          <div className="w-full h-2 bg-line rounded-[4px] overflow-hidden">
            <div className="h-2 bg-accent" style={{ width: `${uploadPct}%` }} />
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-[13px] text-bad mb-4">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="h-10 px-4 bg-accent text-accent-text font-semibold text-[15px] rounded-[4px] border-0 cursor-pointer disabled:opacity-60"
      >
        {submitting ? 'Uploading...' : 'Upload and index'}
      </button>
    </form>
  )
}
