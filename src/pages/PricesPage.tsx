import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { adminFetch } from '../lib/adminAuth'
import {
  parseDiscountValue,
  parseExcelWorkbook,
  parsePdfPriceList,
  parsePriceValue,
  type ColumnMapping,
  type ParsedSheet,
} from '../lib/priceParser'

interface BrandOption {
  id: string
  name: string
}

interface PriceListRow {
  id: string
  brand_id: string
  name: string
  file_type: 'excel' | 'csv' | 'pdf'
  row_count: number
  created_at: string
  brand_name: string
}

function formatMoney(val: number | null, currency: string): string {
  if (val === null) return '—'
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(val)
  } catch {
    return `${currency} ${val.toFixed(2)}`
  }
}

export function PricesPage() {
  const [priceLists, setPriceLists] = useState<PriceListRow[]>([])
  const [brands, setBrands] = useState<BrandOption[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [brandId, setBrandId] = useState('')
  const [currency, setCurrency] = useState('INR')
  const [fileName, setFileName] = useState('')
  const [fileType, setFileType] = useState<'excel' | 'csv' | 'pdf'>('excel')
  const [sheets, setSheets] = useState<ParsedSheet[]>([])
  const [activeSheetIdx, setActiveSheetIdx] = useState(0)
  const [mapping, setMapping] = useState<ColumnMapping>({
    partCol: 0,
    descCol: -1,
    mrpCol: -1,
    discCol: -1,
    netCol: -1,
  })
  const [parsing, setParsing] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importProgress, setImportProgress] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const loadData = useCallback(async () => {
    setError(null)
    try {
      const res = await adminFetch<{
        price_lists: Array<PriceListRow & { brands?: { name: string } | Array<{ name: string }> | null }>
        brands: BrandOption[]
      }>('list_price_lists')

      const mapped = (res.price_lists ?? []).map((row) => {
        const bRel = row.brands ?? null
        const brandName = Array.isArray(bRel) ? bRel[0]?.name : bRel?.name
        return {
          ...row,
          brand_name: brandName ?? 'Unknown',
        }
      })

      setPriceLists(mapped)
      setBrands(res.brands ?? [])
      setBrandId((curr) => curr || res.brands?.[0]?.id || '')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load price lists.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  async function handleFileSelected(file: File | null) {
    if (!file) return
    setError(null)
    setNotice(null)
    setSheets([])

    const lower = file.name.toLowerCase()
    let detectedType: 'excel' | 'csv' | 'pdf' = 'excel'
    if (lower.endsWith('.pdf')) detectedType = 'pdf'
    else if (lower.endsWith('.csv')) detectedType = 'csv'
    else if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
      setError('Upload an Excel (.xlsx, .xls), CSV (.csv), or PDF (.pdf) price list.')
      return
    }

    setFileName(file.name)
    setFileType(detectedType)
    setParsing(true)

    try {
      const buffer = await file.arrayBuffer()
      const parsed =
        detectedType === 'pdf'
          ? await parsePdfPriceList(buffer)
          : parseExcelWorkbook(buffer)

      if (parsed.length === 0) {
        throw new Error('No readable rows found in that file.')
      }

      setSheets(parsed)
      setActiveSheetIdx(0)
      setMapping(parsed[0].suggestedMapping)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse price list.')
    } finally {
      setParsing(false)
    }
  }

  const activeSheet = sheets[activeSheetIdx] ?? null

  const extractedRows = useMemo(() => {
    if (!activeSheet) return []
    const dataRows = activeSheet.rows.slice(activeSheet.headerRowIndex + 1)
    const out: Array<{
      part_no: string
      description: string | null
      mrp: number | null
      discount_pct: number | null
      dealer_price: number | null
    }> = []

    for (const row of dataRows) {
      const partNo = (row[mapping.partCol] ?? '').trim()
      if (!partNo || !/\d/.test(partNo) || partNo.length < 2 || partNo.length > 28) continue

      const desc = mapping.descCol >= 0 ? (row[mapping.descCol] ?? '').trim() || null : null
      const mrp = mapping.mrpCol >= 0 ? parsePriceValue(row[mapping.mrpCol]) : null
      const disc = mapping.discCol >= 0 ? parseDiscountValue(row[mapping.discCol]) : null
      let net = mapping.netCol >= 0 ? parsePriceValue(row[mapping.netCol]) : null

      if (net === null && mrp !== null && disc !== null) {
        net = Math.round(mrp * (1 - disc / 100) * 100) / 100
      }

      if (mrp === null && net === null) continue

      out.push({
        part_no: partNo,
        description: desc,
        mrp,
        discount_pct: disc,
        dealer_price: net,
      })
    }

    return out
  }, [activeSheet, mapping])

  async function handleImport(e: FormEvent) {
    e.preventDefault()
    if (!brandId || extractedRows.length === 0) return

    setError(null)
    setNotice(null)
    setImporting(true)
    setImportProgress('Preparing import...')

    try {
      const label =
        sheets.length > 1 && activeSheet ? `${fileName} (${activeSheet.name})` : fileName

      const { price_list_id } = await adminFetch<{ price_list_id: string }>('create_price_list', {
        brand_id: brandId,
        name: label,
        file_type: fileType,
        row_count: extractedRows.length,
      })

      const batchSize = 2000
      let totalImported = 0
      for (let i = 0; i < extractedRows.length; i += batchSize) {
        const slice = extractedRows.slice(i, i + batchSize)
        setImportProgress(
          `Importing ${Math.min(i + slice.length, extractedRows.length).toLocaleString()} / ${extractedRows.length.toLocaleString()}...`,
        )
        const res = await adminFetch<{ imported: number }>('import_price_batch', {
          price_list_id,
          brand_id: brandId,
          name: label,
          currency,
          rows: slice,
        })
        totalImported += res.imported ?? slice.length
      }

      setNotice(`Imported ${totalImported.toLocaleString()} prices from ${label}.`)
      setSheets([])
      setFileName('')
      await loadData()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import price list.')
    } finally {
      setImporting(false)
      setImportProgress(null)
    }
  }

  async function handleDelete(pl: PriceListRow) {
    setError(null)
    setNotice(null)
    try {
      await adminFetch('delete_price_list', { id: pl.id })
      await loadData()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete price list.')
    }
  }

  return (
    <section>
      <h1 className="text-[20px] font-semibold text-ink mb-4">Prices</h1>

      <form
        onSubmit={handleImport}
        className="bg-surface border border-line rounded-[4px] p-4 sm:p-5 mb-6"
      >
        <h2 className="text-[15px] font-semibold text-ink mb-3">
          Upload price list (Excel, CSV, or PDF)
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
          <div>
            <label htmlFor="price-brand" className="block text-[13px] font-semibold text-ink mb-1">
              Brand
            </label>
            <select
              id="price-brand"
              value={brandId}
              onChange={(e) => setBrandId(e.target.value)}
              className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
            >
              {brands.length === 0 && <option value="">Add a brand first</option>}
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="price-currency" className="block text-[13px] font-semibold text-ink mb-1">
              Currency
            </label>
            <select
              id="price-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
            >
              <option value="INR">INR (₹)</option>
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
              <option value="GBP">GBP (£)</option>
            </select>
          </div>

          <div>
            <label htmlFor="price-file" className="block text-[13px] font-semibold text-ink mb-1">
              Price list file
            </label>
            <input
              ref={fileInputRef}
              id="price-file"
              type="file"
              accept=".xlsx,.xls,.csv,.pdf"
              onChange={(e) => {
                void handleFileSelected(e.target.files?.[0] ?? null)
                e.target.value = ''
              }}
              className="sr-only"
            />
            <button
              type="button"
              disabled={parsing || brands.length === 0}
              onClick={() => fileInputRef.current?.click()}
              className="w-full h-10 px-3 bg-bg text-ink border border-line rounded-[4px] text-[15px] cursor-pointer text-left truncate"
            >
              {parsing ? 'Reading file...' : fileName || 'Choose Excel / CSV / PDF'}
            </button>
          </div>
        </div>

        {activeSheet && (
          <div className="border-t border-line pt-4 mt-4">
            {sheets.length > 1 && (
              <div className="mb-4 max-w-[320px]">
                <label htmlFor="price-sheet" className="block text-[13px] font-semibold text-ink mb-1">
                  Excel sheet
                </label>
                <select
                  id="price-sheet"
                  value={activeSheetIdx}
                  onChange={(e) => {
                    const idx = Number(e.target.value)
                    setActiveSheetIdx(idx)
                    setMapping(sheets[idx].suggestedMapping)
                  }}
                  className="w-full h-10 px-3 bg-surface text-ink border border-line rounded-[4px] text-[15px]"
                >
                  {sheets.map((s, idx) => (
                    <option key={s.name} value={idx}>
                      {s.name} ({s.rows.length} rows)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <p className="text-[13px] text-ink-2 mb-3">
              Verify column mapping before importing so exact prices match your sheet:
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 mb-4">
              {(
                [
                  ['Part No. *', 'partCol'],
                  ['Description', 'descCol'],
                  ['MRP / List', 'mrpCol'],
                  ['Discount %', 'discCol'],
                  ['Final / Net Price', 'netCol'],
                ] as const
              ).map(([label, key]) => (
                <div key={key}>
                  <label className="block text-[13px] font-semibold text-ink mb-1">{label}</label>
                  <select
                    aria-label={label}
                    value={mapping[key]}
                    onChange={(e) =>
                      setMapping((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                    }
                    className="w-full h-10 px-2 bg-surface text-ink border border-line rounded-[4px] text-[13px]"
                  >
                    {key !== 'partCol' && <option value={-1}>None</option>}
                    {activeSheet.headers.map((h, idx) => (
                      <option key={idx} value={idx}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            <div className="mb-4 overflow-x-auto border border-line rounded-[4px]">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="bg-bg border-b border-line text-ink-2">
                    <th className="py-2 px-3 font-semibold">Part No.</th>
                    <th className="py-2 px-3 font-semibold">Description</th>
                    <th className="py-2 px-3 font-semibold">MRP</th>
                    <th className="py-2 px-3 font-semibold">Disc %</th>
                    <th className="py-2 px-3 font-semibold">Final Price</th>
                  </tr>
                </thead>
                <tbody>
                  {extractedRows.slice(0, 8).map((r, idx) => (
                    <tr key={idx} className="border-b border-line last:border-b-0">
                      <td className="py-2 px-3 font-mono font-semibold text-ink">{r.part_no}</td>
                      <td className="py-2 px-3 text-ink-2 truncate max-w-[260px]">
                        {r.description ?? '—'}
                      </td>
                      <td className="py-2 px-3 font-mono">{formatMoney(r.mrp, currency)}</td>
                      <td className="py-2 px-3 font-mono">
                        {r.discount_pct !== null ? `${r.discount_pct}%` : '—'}
                      </td>
                      <td className="py-2 px-3 font-mono font-semibold text-ink">
                        {formatMoney(r.dealer_price, currency)}
                      </td>
                    </tr>
                  ))}
                  {extractedRows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-3 px-3 text-bad">
                        No valid part number + price rows matched this column mapping.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <button
              type="submit"
              disabled={importing || extractedRows.length === 0 || !brandId}
              className="h-10 px-4 bg-accent text-accent-text font-semibold text-[15px] rounded-[4px] border-0 cursor-pointer disabled:opacity-50"
            >
              {importing
                ? importProgress || 'Importing...'
                : `Import ${extractedRows.length.toLocaleString()} prices`}
            </button>
          </div>
        )}
      </form>

      {error && (
        <p role="alert" className="text-[13px] text-bad mb-4">
          {error}
        </p>
      )}
      {notice && <p className="text-[13px] text-ok mb-4">{notice}</p>}

      {loading ? (
        <p className="text-[15px] text-ink-2">Loading...</p>
      ) : priceLists.length === 0 ? (
        <p className="text-[15px] text-ink-2">No price lists uploaded yet.</p>
      ) : (
        <div className="bg-surface border border-line rounded-[4px] overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-bg border-b border-line text-[13px] text-ink-2">
                <th className="py-2 px-3 font-semibold">Brand</th>
                <th className="py-2 px-3 font-semibold">Price list</th>
                <th className="py-2 px-3 font-semibold">Format</th>
                <th className="py-2 px-3 font-semibold">Items</th>
                <th className="py-2 px-3 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {priceLists.map((pl) => (
                <tr key={pl.id} className="border-b border-line last:border-b-0 min-h-[44px]">
                  <td className="py-2 px-3">{pl.brand_name}</td>
                  <td className="py-2 px-3 font-semibold">{pl.name}</td>
                  <td className="py-2 px-3 text-[13px] text-ink-2 uppercase">{pl.file_type}</td>
                  <td className="py-2 px-3 font-mono text-[13px] text-ink-2">{pl.row_count}</td>
                  <td className="py-2 px-3 text-[13px]">
                    <button
                      type="button"
                      onClick={() => void handleDelete(pl)}
                      className="bg-transparent border-0 p-0 text-bad underline cursor-pointer"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
