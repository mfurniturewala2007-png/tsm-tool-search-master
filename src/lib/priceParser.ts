import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import * as XLSX from 'xlsx'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export interface ParsedSheet {
  name: string
  rows: string[][]
  headerRowIndex: number
  headers: string[]
  suggestedMapping: ColumnMapping
}

export interface ColumnMapping {
  partCol: number
  descCol: number
  mrpCol: number
  discCol: number
  netCol: number
}

export function normalizePartNo(raw: string): string {
  return raw.toUpperCase().replace(/[\s\-._]+/g, '')
}

export function parsePriceValue(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 100) / 100 : null
  }
  if (typeof raw !== 'string') return null
  const cleaned = raw
    .replace(/[₹$€£,]/g, '')
    .replace(/\b(?:rs\.?|inr|usd|eur)\b/gi, '')
    .trim()
  if (!cleaned || !/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null
  const num = Number(cleaned)
  if (!Number.isFinite(num) || num < 0) return null
  return Math.round(num * 100) / 100
}

export function parseDiscountValue(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 && raw <= 100 ? Math.round(raw * 100) / 100 : null
  }
  if (typeof raw !== 'string') return null
  const cleaned = raw.replace(/%/g, '').trim()
  if (!cleaned || !/^\d+(?:\.\d+)?$/.test(cleaned)) return null
  const num = Number(cleaned)
  if (!Number.isFinite(num) || num < 0 || num > 100) return null
  return Math.round(num * 100) / 100
}

function detectHeaderAndMapping(rows: string[][]): {
  headerRowIndex: number
  headers: string[]
  suggestedMapping: ColumnMapping
} {
  let bestRow = 0
  let bestScore = -1

  const scanLimit = Math.min(rows.length, 20)
  for (let i = 0; i < scanLimit; i++) {
    const row = rows[i]
    let score = 0
    for (const cell of row) {
      const c = cell.toLowerCase()
      if (/(part|code|sku|cat\.?\s*no|item\s*no|model|article)/.test(c)) score += 3
      if (/(mrp|price|rate|net|dealer|list|amount)/.test(c)) score += 2
      if (/(desc|name|particular|tool|detail)/.test(c)) score += 1
    }
    if (score > bestScore) {
      bestScore = score
      bestRow = i
    }
  }

  const headerRow = bestScore >= 2 ? rows[bestRow] : rows[0] ?? []
  const maxCols = Math.max(headerRow.length, ...rows.slice(0, 20).map((r) => r.length), 1)
  const headers = Array.from({ length: maxCols }, (_, idx) => {
    const h = (headerRow[idx] ?? '').trim()
    return h || `Column ${idx + 1}`
  })

  let partCol = -1
  let descCol = -1
  let mrpCol = -1
  let discCol = -1
  let netCol = -1

  headers.forEach((h, idx) => {
    const lower = h.toLowerCase()
    if (partCol === -1 && /(part|code|sku|cat\.?\s*no|item\s*no|model|article)/.test(lower)) {
      partCol = idx
    } else if (descCol === -1 && /(desc|name|particular|product|tool)/.test(lower)) {
      descCol = idx
    } else if (discCol === -1 && /(disc|discount|%)/.test(lower)) {
      discCol = idx
    } else if (
      netCol === -1 &&
      /(final|net|dealer|our\s*price|landing|selling|trade|rate)/.test(lower)
    ) {
      netCol = idx
    } else if (mrpCol === -1 && /(mrp|list|retail|price)/.test(lower)) {
      mrpCol = idx
    }
  })

  if (partCol === -1) partCol = 0
  if (netCol === -1 && mrpCol === -1 && maxCols >= 2) {
    netCol = maxCols - 1
  }

  return {
    headerRowIndex: bestScore >= 2 ? bestRow : 0,
    headers,
    suggestedMapping: { partCol, descCol, mrpCol, discCol, netCol },
  }
}

export function parseExcelWorkbook(buffer: ArrayBuffer): ParsedSheet[] {
  const wb = XLSX.read(buffer, { type: 'array' })
  const sheets: ParsedSheet[] = []

  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name]
    const raw = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: '',
      raw: false,
    })

    const rows = raw
      .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '').trim()) : []))
      .filter((r) => r.some((c) => c.length > 0))

    if (rows.length === 0) continue
    const { headerRowIndex, headers, suggestedMapping } = detectHeaderAndMapping(rows)
    sheets.push({
      name,
      rows,
      headerRowIndex,
      headers,
      suggestedMapping,
    })
  }

  return sheets
}

const PART_RE = /^[A-Za-z0-9][A-Za-z0-9\-./]{2,20}$/

function isPartToken(tok: string): boolean {
  if (!PART_RE.test(tok)) return false
  if (!/\d/.test(tok)) return false
  if (/^\d+(?:\.\d+)?$/.test(tok)) return false
  if (/^\d+(?:\.\d+)?(?:mm|cm|m|in|inch|kg|g|nm|pc|pcs)$/i.test(tok)) return false
  if (/^\d{1,2}\/\d{1,2}"?$/.test(tok)) return false
  return true
}

export async function parsePdfPriceList(buffer: ArrayBuffer): Promise<ParsedSheet[]> {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise
  const extractedRows: string[][] = []
  let maxPriceCols = 1

  try {
    for (let pNum = 1; pNum <= doc.numPages; pNum++) {
      const page = await doc.getPage(pNum)
      const content = await page.getTextContent()

      const items = (content.items as Array<{ str?: string; transform?: number[] }>)
        .filter((it) => it.str && it.str.trim() && Array.isArray(it.transform))
        .map((it) => ({
          str: it.str!.trim(),
          x: it.transform![4],
          y: it.transform![5],
        }))

      // Group items by Y-coordinate (3pt tolerance)
      items.sort((a, b) => b.y - a.y || a.x - b.x)
      const lines: Array<Array<{ str: string; x: number; y: number }>> = []
      for (const it of items) {
        const last = lines[lines.length - 1]
        if (last && Math.abs(last[0].y - it.y) <= 3.5) {
          last.push(it)
        } else {
          lines.push([it])
        }
      }

      for (const line of lines) {
        line.sort((a, b) => a.x - b.x)
        const tokens = line.map((l) => l.str)
        const partToken = tokens.find((t) => isPartToken(t))
        if (!partToken) continue

        const prices: string[] = []
        const descParts: string[] = []
        for (const t of tokens) {
          if (t === partToken) continue
          const val = parsePriceValue(t)
          if (val !== null && val > 0 && /[\d.,]/.test(t)) {
            prices.push(String(val))
          } else {
            descParts.push(t)
          }
        }

        if (prices.length === 0) continue
        maxPriceCols = Math.max(maxPriceCols, prices.length)
        extractedRows.push([partToken, descParts.join(' '), ...prices])
      }

      page.cleanup()
    }
  } finally {
    await doc.destroy()
  }

  const priceHeaders = Array.from({ length: maxPriceCols }, (_, i) =>
    i === maxPriceCols - 1 ? 'Final Price' : `Price ${i + 1}`,
  )
  const headers = ['Part No.', 'Description', ...priceHeaders]
  const paddedRows = extractedRows.map((r) => [
    ...r,
    ...Array.from({ length: Math.max(0, headers.length - r.length) }, () => ''),
  ])

  return [
    {
      name: 'PDF Extracted Rows',
      rows: [headers, ...paddedRows],
      headerRowIndex: 0,
      headers,
      suggestedMapping: {
        partCol: 0,
        descCol: 1,
        mrpCol: maxPriceCols >= 2 ? 2 : -1,
        discCol: -1,
        netCol: 2 + maxPriceCols - 1,
      },
    },
  ]
}
